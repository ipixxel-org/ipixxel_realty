import { createHash } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import * as https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { domainToASCII } from 'node:url';
import {
  getPlatformBaseDomains,
  isValidDomain,
  normalizeDomain,
} from '../../common/utils/domain.util';

/**
 * Proves control of an outside website: the owner uploads a TXT file to its
 * root and we download it. The host is typed in by a user, so this must never
 * reach our own network (SSRF): HTTPS on 443 only, a fixed path, no redirects,
 * every DNS answer must be public, and the connection is pinned to the answers
 * that were checked (so DNS can't change in between).
 */
export const VERIFY_TIMEOUT_MS = 5_000;
export const VERIFY_MAX_BYTES = 4 * 1024;

export function verificationFile(token: string): {
  fileName: string;
  content: string;
} {
  // A hash, so the file name alone doesn't reveal the token.
  const id = createHash('sha256').update(token).digest('hex').slice(0, 16);
  return {
    fileName: `bigestate-verify-${id}.txt`,
    content: `bigestate-site-verification=${token}`,
  };
}

// --- Domain input ---

const LOCAL_SUFFIXES = [
  'localhost',
  'local',
  'internal',
  'lan',
  'home.arpa',
  'test',
  'example',
  'invalid',
];

const isUnder = (host: string, base: string) =>
  host === base || host.endsWith(`.${base}`);

/** The clean domain (no scheme, www, port or path), or why it's refused. */
export function parseEmbedDomain(
  input: string,
): { domain: string } | { error: string } {
  const invalid = {
    error: 'Enter a valid website domain, for example abc.com.',
  };
  const typed = normalizeDomain(input).replace(/\.$/, '');
  // Non-English domains are stored in their DNS (punycode) form.
  const domain = domainToASCII(typed);
  if (!domain || isIP(domain) || !isValidDomain(domain)) return invalid;
  // A real top-level domain starts with a letter; this also refuses numeric
  // and hex spellings of an IP address (127.1, 0x7f.1).
  if (!/^[a-z][a-z0-9-]*$/.test(domain.split('.').pop() ?? '')) return invalid;
  if (LOCAL_SUFFIXES.some((s) => isUnder(domain, s))) return invalid;

  const platform = [...getPlatformBaseDomains(), 'ipixxel.org', 'ipixxel.ae'];
  for (const url of [
    process.env.FRONTEND_URL,
    process.env.PUBLIC_BACKEND_URL,
  ]) {
    if (url) platform.push(normalizeDomain(url));
  }
  if (platform.some((base) => base && isUnder(domain, base))) {
    return {
      error:
        "This is one of our own domains, so it doesn't need verifying. Enter your external website's domain.",
    };
  }
  return { domain };
}

// --- Public address check ---

const BLOCKED_V4 = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  BLOCKED_V4.addSubnet(net, prefix, 'ipv4');
}

// Only global unicast is public; these ranges inside it are special (some
// carry an IPv4 address, which could be a private one).
const GLOBAL_V6 = new BlockList();
GLOBAL_V6.addSubnet('2000::', 3, 'ipv6');
const BLOCKED_V6 = new BlockList();
for (const [net, prefix] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
] as const) {
  BLOCKED_V6.addSubnet(net, prefix, 'ipv6');
}

export function isPublicAddress(address: string): boolean {
  switch (isIP(address)) {
    case 4:
      return !BLOCKED_V4.check(address, 'ipv4');
    case 6:
      return (
        GLOBAL_V6.check(address, 'ipv6') && !BLOCKED_V6.check(address, 'ipv6')
      );
    default:
      return false;
  }
}

// --- Download ---

export interface ResolvedAddress {
  address: string;
  family: number;
}

/** What went wrong, safe to show: never the response itself. */
export type HostCheckFailure =
  'dns' | 'not_public' | 'unreachable' | 'redirect' | 'not_found' | 'mismatch';

export type HostCheck = { ok: true } | { ok: false; reason: HostCheckFailure };

export interface VerifierDeps {
  resolve: (host: string) => Promise<ResolvedAddress[]>;
  request: typeof https.request;
  timeoutMs: number;
}

const DEFAULT_DEPS: VerifierDeps = {
  resolve: (host) => dnsLookup(host, { all: true, verbatim: true }),
  request: https.request,
  timeoutMs: VERIFY_TIMEOUT_MS,
};

function download(
  host: string,
  path: string,
  addresses: ResolvedAddress[],
  deps: VerifierDeps,
  signal: AbortSignal,
): Promise<{ status: number; body: string | null }> {
  // IPv4 first: not every server has IPv6. Only used for a single answer.
  const ordered = [...addresses].sort((a, b) => a.family - b.family);
  return new Promise((resolve, reject) => {
    const req = deps.request(
      {
        host,
        servername: host,
        port: 443,
        path,
        method: 'GET',
        agent: false,
        signal,
        rejectUnauthorized: true,
        headers: {
          Accept: 'text/plain',
          'Accept-Encoding': 'identity',
          'User-Agent': 'BigEstate-Site-Verification',
        },
        // Pin to the checked addresses instead of resolving again.
        lookup: (_host, options, callback) => {
          if (options.all) callback(null, ordered);
          else callback(null, ordered[0].address, ordered[0].family);
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status !== 200) {
          res.destroy();
          resolve({ status, body: null });
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > VERIFY_MAX_BYTES) {
            // Far bigger than our file, so it can't be it.
            resolve({ status, body: null });
            res.destroy();
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () =>
          resolve({ status, body: Buffer.concat(chunks).toString('utf8') }),
        );
        res.on('error', reject);
        res.on('close', () => reject(new Error('Connection closed early')));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

/** Does exactly this host serve the verification file for `token`? */
export async function checkVerificationFile(
  host: string,
  token: string,
  overrides: Partial<VerifierDeps> = {},
): Promise<HostCheck> {
  const deps = { ...DEFAULT_DEPS, ...overrides };
  const { fileName, content } = verificationFile(token);

  // One deadline for DNS and the download together.
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error('Timed out'));
    }, deps.timeoutMs);
  });

  const run = async (): Promise<HostCheck> => {
    let addresses: ResolvedAddress[];
    try {
      addresses = await deps.resolve(host);
    } catch {
      return { ok: false, reason: 'dns' };
    }
    if (addresses.length === 0) return { ok: false, reason: 'dns' };
    if (!addresses.every((a) => isPublicAddress(a.address))) {
      return { ok: false, reason: 'not_public' };
    }
    if (controller.signal.aborted) return { ok: false, reason: 'unreachable' };

    const { status, body } = await download(
      host,
      `/${fileName}`,
      addresses,
      deps,
      controller.signal,
    );
    if (status >= 300 && status < 400) return { ok: false, reason: 'redirect' };
    if (status !== 200) return { ok: false, reason: 'not_found' };
    if (body === null) return { ok: false, reason: 'mismatch' };
    return body.replace(/^\uFEFF/, '').trim() === content
      ? { ok: true }
      : { ok: false, reason: 'mismatch' };
  };

  try {
    return await Promise.race([run(), deadline]);
  } catch {
    return { ok: false, reason: 'unreachable' };
  } finally {
    clearTimeout(timer);
  }
}
