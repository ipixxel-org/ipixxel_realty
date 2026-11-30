import { EventEmitter } from 'node:events';
import type * as https from 'node:https';
import {
  checkVerificationFile,
  isPublicAddress,
  parseEmbedDomain,
  VERIFY_MAX_BYTES,
  verificationFile,
  type ResolvedAddress,
} from './embed-domain-verifier';

const TOKEN = 'a'.repeat(64);
const PUBLIC: ResolvedAddress = { address: '93.184.216.34', family: 4 };

type Options = https.RequestOptions & {
  lookup: (
    host: string,
    options: { all?: boolean },
    cb: (err: Error | null, address: unknown, family?: number) => void,
  ) => void;
};

/** A fake https.request answering with `status` and `chunks` (null = hang). */
function fakeRequest(status: number, chunks: string[] | null) {
  const calls: Options[] = [];
  const request = ((options: Options, onResponse: (res: unknown) => void) => {
    calls.push(options);
    const req = Object.assign(new EventEmitter(), {
      end: () => {
        if (chunks === null) return;
        let destroyed = false;
        const res = Object.assign(new EventEmitter(), {
          statusCode: status,
          destroy: () => {
            destroyed = true;
          },
        });
        setImmediate(() => {
          onResponse(res);
          for (const chunk of chunks) {
            if (!destroyed) res.emit('data', Buffer.from(chunk));
          }
          if (!destroyed) res.emit('end');
          res.emit('close');
        });
      },
    });
    return req;
  }) as unknown as typeof https.request;
  return { request, calls };
}

const run = (
  status: number,
  chunks: string[] | null,
  addresses: ResolvedAddress[] = [PUBLIC],
) => {
  const fake = fakeRequest(status, chunks);
  return {
    calls: fake.calls,
    result: checkVerificationFile('abc.com', TOKEN, {
      resolve: () => Promise.resolve(addresses),
      request: fake.request,
      timeoutMs: 50,
    }),
  };
};

describe('verificationFile', () => {
  it('is stable per token and keeps the token out of the file name', () => {
    const file = verificationFile(TOKEN);
    expect(file).toEqual(verificationFile(TOKEN));
    expect(file.fileName).toMatch(/^bigestate-verify-[0-9a-f]{16}\.txt$/);
    expect(file.fileName).not.toContain(TOKEN.slice(0, 16));
    expect(file.content).toContain(TOKEN);
    expect(verificationFile('b'.repeat(64)).fileName).not.toBe(file.fileName);
  });
});

describe('parseEmbedDomain', () => {
  it.each([
    ['abc.com', 'abc.com'],
    ['https://www.ABC.com/contact?x=1', 'abc.com'],
    ['shop.abc.co.in', 'shop.abc.co.in'],
    ['abc.com.', 'abc.com'],
    ['münchen.de', 'xn--mnchen-3ya.de'],
  ])('accepts %s', (input, domain) => {
    expect(parseEmbedDomain(input)).toEqual({ domain });
  });

  it.each([
    '',
    'abc',
    'localhost',
    'printer.local',
    'db.internal',
    'x.localhost',
    '127.0.0.1',
    '10.0.0.5',
    '127.1',
    '0x7f.1',
    '[::1]',
    'user@abc.com',
    'abc.com; script-src *',
    '*.abc.com',
  ])('refuses %s', (input) => {
    expect(parseEmbedDomain(input)).toHaveProperty('error');
  });

  it('refuses platform domains and their subdomains', () => {
    expect(parseEmbedDomain('ipixxel.ae')).toHaveProperty('error');
    expect(parseEmbedDomain('builder.ipixxel.ae')).toHaveProperty('error');
    // Only a real subdomain, not a lookalike ending.
    expect(parseEmbedDomain('notipixxel.ae')).toEqual({
      domain: 'notipixxel.ae',
    });
  });
});

describe('isPublicAddress', () => {
  it.each(['93.184.216.34', '8.8.8.8', '172.32.0.1', '2606:4700:4700::1111'])(
    'allows %s',
    (address) => expect(isPublicAddress(address)).toBe(true),
  );

  it.each([
    '0.0.0.0',
    '10.1.2.3',
    '100.64.0.1',
    '127.0.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '198.18.0.1',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
    '64:ff9b::7f00:1',
    'fc00::1',
    'fd12::1',
    'fe80::1',
    'ff02::1',
    '2001:db8::1',
    '2002:7f00:1::',
    'not-an-ip',
  ])('blocks %s', (address) => expect(isPublicAddress(address)).toBe(false));
});

describe('checkVerificationFile', () => {
  const { fileName, content } = verificationFile(TOKEN);

  it('accepts the exact file', async () => {
    await expect(run(200, [content]).result).resolves.toEqual({ ok: true });
  });

  it('ignores a BOM and surrounding whitespace, and joins chunks', async () => {
    await expect(
      run(200, ['\uFEFF', content.slice(0, 10), `${content.slice(10)}\r\n`])
        .result,
    ).resolves.toEqual({ ok: true });
  });

  it.each([
    ['another token', verificationFile('b'.repeat(64)).content],
    ['an HTML page served with status 200', '<!doctype html><html></html>'],
    ['a page that only contains the token', `<p>${content}</p>`],
    ['an empty file', ''],
  ])('refuses %s', async (_name, body) => {
    await expect(run(200, [body]).result).resolves.toEqual({
      ok: false,
      reason: 'mismatch',
    });
  });

  it('refuses a file over the size limit, even if it starts correctly', async () => {
    await expect(
      run(200, [content, ' '.repeat(VERIFY_MAX_BYTES)]).result,
    ).resolves.toEqual({ ok: false, reason: 'mismatch' });
  });

  it.each([
    [301, 'redirect'],
    [302, 'redirect'],
    [404, 'not_found'],
    [500, 'not_found'],
  ])('does not accept status %i', async (status, reason) => {
    const { result, calls } = run(status, [content]);
    await expect(result).resolves.toEqual({ ok: false, reason });
    expect(calls).toHaveLength(1); // redirects are never followed
  });

  it('times out', async () => {
    const { result, calls } = run(200, null);
    await expect(result).resolves.toEqual({ ok: false, reason: 'unreachable' });
    expect(calls[0].signal?.aborted).toBe(true);
  });

  it('counts slow DNS towards the same timeout', async () => {
    const { request, calls } = fakeRequest(200, [content]);
    await expect(
      checkVerificationFile('abc.com', TOKEN, {
        resolve: () => new Promise(() => {}),
        request,
        timeoutMs: 20,
      }),
    ).resolves.toEqual({ ok: false, reason: 'unreachable' });
    expect(calls).toHaveLength(0);
  });

  it('reports a DNS failure', async () => {
    const { request } = fakeRequest(200, [content]);
    await expect(
      checkVerificationFile('abc.com', TOKEN, {
        resolve: () => Promise.reject(new Error('ENOTFOUND')),
        request,
      }),
    ).resolves.toEqual({ ok: false, reason: 'dns' });
  });

  it.each([
    ['private IPv4', [{ address: '10.0.0.1', family: 4 }]],
    ['private IPv6', [{ address: 'fd00::1', family: 6 }]],
    [
      'a mix of public and private',
      [PUBLIC, { address: '169.254.169.254', family: 4 }],
    ],
  ])('never connects when DNS returns %s', async (_name, addresses) => {
    const { result, calls } = run(200, [content], addresses);
    await expect(result).resolves.toEqual({ ok: false, reason: 'not_public' });
    expect(calls).toHaveLength(0);
  });

  it('only uses HTTPS on 443 and the fixed path, pinned to the checked address', async () => {
    let lookups = 0;
    const { request, calls } = fakeRequest(200, [content]);
    await checkVerificationFile('abc.com', TOKEN, {
      // DNS rebinding: a second lookup would return a private address.
      resolve: () =>
        Promise.resolve(
          lookups++ === 0 ? [PUBLIC] : [{ address: '127.0.0.1', family: 4 }],
        ),
      request,
    });

    const options = calls[0];
    expect(options).toMatchObject({
      host: 'abc.com',
      servername: 'abc.com',
      port: 443,
      path: `/${fileName}`,
      method: 'GET',
      rejectUnauthorized: true,
    });
    const one = jest.fn();
    options.lookup('abc.com', {}, one);
    expect(one).toHaveBeenCalledWith(null, PUBLIC.address, 4);
    const all = jest.fn();
    options.lookup('abc.com', { all: true }, all);
    expect(all).toHaveBeenCalledWith(null, [PUBLIC]);
    expect(lookups).toBe(1);
  });
});
