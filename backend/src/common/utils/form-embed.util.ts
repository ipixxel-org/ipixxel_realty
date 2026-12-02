import { createHmac, timingSafeEqual } from 'node:crypto';
import { ForbiddenException } from '@nestjs/common';
import type { PrismaService } from '../../database/prisma.service';
import {
  getPlatformBaseDomains,
  isValidSubdomain,
  subdomainHost,
} from './domain.util';

/**
 * Who may show a lead form in an iframe, and who may submit it. Shared by the
 * public forms API (frame policy + session) and the public lead endpoint.
 *
 *   - 'form'   ref = LeadForm.id, made by the server. The only kind that can
 *              be embedded on an outside (verified) website.
 *   - 'legacy' ref = content.embed.id / content.id. Those live in JSON the
 *              client edits, and the sample forms repeat them in every org, so
 *              they only resolve when exactly one row matches and never open
 *              the form to outside websites.
 *
 * Platform (Super Admin) forms, with no organisation, work on any website,
 * whatever the ref, as they did before website verification existed.
 */
export type EmbedRefKind = 'form' | 'legacy';

export interface EmbedForm {
  id: string;
  orgId: string | null;
  name: string;
  content: unknown;
  createdAt: Date;
  updatedAt: Date;
}

export type EmbedResolution =
  | { status: 'found'; kind: EmbedRefKind; form: EmbedForm }
  | { status: 'not_found' | 'ambiguous' };

type EmbedDb = Pick<
  PrismaService,
  'leadForm' | 'formEmbedDomain' | 'organisation'
>;

const FORM_SELECT = {
  id: true,
  orgId: true,
  name: true,
  content: true,
  createdAt: true,
  updatedAt: true,
} as const;

export async function resolveEmbedRef(
  db: EmbedDb,
  rawRef: string,
): Promise<EmbedResolution> {
  const ref = rawRef.trim();
  if (!ref || ref.length > 200) return { status: 'not_found' };

  const byId = await db.leadForm.findUnique({
    where: { id: ref },
    select: FORM_SELECT,
  });
  if (byId) return { status: 'found', kind: 'form', form: byId };

  const matches = await db.leadForm.findMany({
    where: {
      OR: [
        { content: { path: ['embed', 'id'], equals: ref } },
        { content: { path: ['id'], equals: ref } },
      ],
    },
    select: FORM_SELECT,
    take: 2,
  });
  if (matches.length === 1) {
    return { status: 'found', kind: 'legacy', form: matches[0] };
  }
  return { status: matches.length ? 'ambiguous' : 'not_found' };
}

// --- Allowed parent origins ---

/** "https://Abc.com/x" -> "https://abc.com"; null for anything but http(s). */
export function normalizeOrigin(
  input: string | null | undefined,
): string | null {
  if (!input) return null;
  try {
    const url = new URL(input);
    return url.protocol === 'https:' || url.protocol === 'http:'
      ? url.origin
      : null;
  } catch {
    return null;
  }
}

const HOST_RE =
  /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** An https origin for a plain hostname; null if it could break the header. */
function httpsOrigin(host: string | null | undefined): string | null {
  const h = host?.trim().toLowerCase();
  return h && HOST_RE.test(h) ? `https://${h}` : null;
}

export interface EmbedOrigins {
  /** The platform and the owner's own platform-hosted sites. */
  internal: string[];
  /** Verified outside websites. */
  external: string[];
  /** Any website may show it: platform (Super Admin) forms. */
  anyOrigin: boolean;
}

export async function embedOrigins(
  db: EmbedDb,
  form: Pick<EmbedForm, 'id' | 'orgId'>,
  kind: EmbedRefKind,
): Promise<EmbedOrigins> {
  const anyOrigin = form.orgId === null;
  const internal = new Set<string>();
  const add = (origin: string | null) => {
    if (!origin) return;
    if (origin.startsWith('https://') || process.env.NODE_ENV !== 'production')
      internal.add(origin);
  };

  const frontend = normalizeOrigin(process.env.FRONTEND_URL);
  add(frontend);
  for (const base of getPlatformBaseDomains()) {
    add(httpsOrigin(base));
    add(httpsOrigin(`www.${base}`));
  }

  if (form.orgId) {
    const org = await db.organisation.findUnique({
      where: { id: form.orgId },
      select: {
        subdomain: true,
        subdomainStatus: true,
        customDomain: true,
        customDomainStatus: true,
      },
    });
    if (
      org?.subdomain &&
      org.subdomainStatus === 'active' &&
      isValidSubdomain(org.subdomain)
    ) {
      const host = subdomainHost(org.subdomain);
      if (host.endsWith('.localhost')) {
        // Local dev only: same port as the local frontend.
        const port = frontend ? new URL(frontend).port : '';
        add(`http://${host}${port ? `:${port}` : ''}`);
      } else {
        add(httpsOrigin(host));
      }
    }
    if (org?.customDomain && org.customDomainStatus === 'connected') {
      add(httpsOrigin(org.customDomain));
      add(httpsOrigin(`www.${org.customDomain}`));
    }
  }

  const external = new Set<string>();
  if (kind === 'form') {
    const rows = await db.formEmbedDomain.findMany({
      // orgId too: a row must belong to the form's current owner.
      where: {
        formId: form.id,
        orgId: form.orgId,
        verifiedAt: { not: null },
      },
      select: { verifiedHosts: true },
    });
    for (const host of rows.flatMap((r) => r.verifiedHosts)) {
      const origin = httpsOrigin(host);
      if (origin && !internal.has(origin)) external.add(origin);
    }
  }
  return { internal: [...internal], external: [...external], anyOrigin };
}

// --- Where one form view is shown ---

/** Opened on its own, not in an iframe. */
export const DIRECT_PARENT = 'direct';
/** Framed by a page on the same host that serves the form. */
export const SELF_PARENT = 'self';

export type EmbedPlacement = 'internal' | 'external';

export function placementOf(
  parent: string,
  origins: EmbedOrigins,
): EmbedPlacement | null {
  if (parent === DIRECT_PARENT || parent === SELF_PARENT) return 'internal';
  if (origins.internal.includes(parent)) return 'internal';
  if (origins.external.includes(parent)) return 'external';
  // Any real website (not "null" or other junk) for platform forms.
  return origins.anyOrigin && normalizeOrigin(parent) === parent
    ? 'external'
    : null;
}

// --- Submission token ---

const TOKEN_PURPOSE = 'form-embed-submit';
export const EMBED_TOKEN_TTL_SECONDS = 10 * 60;

export interface EmbedTokenClaims {
  formId: string;
  kind: EmbedRefKind;
  /** DIRECT_PARENT, SELF_PARENT or an origin. */
  parent: string;
}

function tokenSignature(payload: string): Buffer {
  const secret = process.env.JWT_SECRET?.trim();
  if (!secret) {
    throw new Error('JWT_SECRET is required to sign form embed tokens');
  }
  return createHmac('sha256', `${TOKEN_PURPOSE}:${secret}`)
    .update(payload)
    .digest();
}

export function signEmbedToken(
  claims: EmbedTokenClaims,
  nowMs = Date.now(),
): string {
  const payload = Buffer.from(
    JSON.stringify({
      p: TOKEN_PURPOSE,
      f: claims.formId,
      k: claims.kind,
      o: claims.parent,
      e: Math.floor(nowMs / 1000) + EMBED_TOKEN_TTL_SECONDS,
    }),
  ).toString('base64url');
  return `${payload}.${tokenSignature(payload).toString('base64url')}`;
}

export function verifyEmbedToken(
  token: string | null | undefined,
  nowMs = Date.now(),
): EmbedTokenClaims | null {
  if (typeof token !== 'string' || token.length > 2000) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const given = Buffer.from(parts[1], 'base64url');
  const expected = tokenSignature(parts[0]);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return null;
  }
  try {
    const c = JSON.parse(
      Buffer.from(parts[0], 'base64url').toString('utf8'),
    ) as Record<string, unknown>;
    if (
      c.p !== TOKEN_PURPOSE ||
      typeof c.f !== 'string' ||
      (c.k !== 'form' && c.k !== 'legacy') ||
      typeof c.o !== 'string' ||
      typeof c.e !== 'number' ||
      c.e < Math.floor(nowMs / 1000)
    ) {
      return null;
    }
    return { formId: c.f, kind: c.k, parent: c.o };
  } catch {
    return null;
  }
}

// --- Lead submission ---

/** Standalone embeds submit with the page reference `embed_<ref>`. */
export const EMBED_PAGE_PREFIX = 'embed_';

export interface AuthorizedEmbed {
  form: EmbedForm;
  placement: EmbedPlacement;
  /** The verified outside host, when placement is 'external'. */
  host: string | null;
  /** That website's origin ("https://abc.com"), when placement is 'external'. */
  origin: string | null;
}

/**
 * The form an `embed_<ref>` submission belongs to, or 403. Everything is
 * checked again here, not only the token, so removing a website or deleting
 * the form takes effect at once. The error never says which check failed.
 */
export async function authorizeEmbedSubmission(
  db: EmbedDb,
  pageRef: string,
  token: string | null | undefined,
): Promise<AuthorizedEmbed> {
  const denied = () =>
    new ForbiddenException(
      'This form cannot be submitted from here. Please reload the page and try again.',
    );

  const claims = verifyEmbedToken(token);
  if (!claims) throw denied();

  const resolved = await resolveEmbedRef(
    db,
    pageRef.trim().slice(EMBED_PAGE_PREFIX.length),
  );
  if (
    resolved.status !== 'found' ||
    resolved.form.id !== claims.formId ||
    resolved.kind !== claims.kind
  ) {
    throw denied();
  }

  const origins = await embedOrigins(db, resolved.form, resolved.kind);
  const placement = placementOf(claims.parent, origins);
  if (!placement) throw denied();

  return {
    form: resolved.form,
    placement,
    host: placement === 'external' ? new URL(claims.parent).hostname : null,
    origin: placement === 'external' ? new URL(claims.parent).origin : null,
  };
}
