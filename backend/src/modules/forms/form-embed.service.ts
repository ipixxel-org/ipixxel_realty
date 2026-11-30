import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { FormEmbedDomain } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import {
  DIRECT_PARENT,
  SELF_PARENT,
  embedOrigins,
  normalizeOrigin,
  placementOf,
  resolveEmbedRef,
  signEmbedToken,
} from '../../common/utils/form-embed.util';
import {
  checkVerificationFile,
  parseEmbedDomain,
  verificationFile,
  type HostCheckFailure,
} from './embed-domain-verifier';
import type { EmbedSessionDto } from './dto/form-embed.dto';

const MAX_DOMAINS_PER_FORM = 20;
const VERIFY_COOLDOWN_MS = 10_000;

// When neither abc.com nor www.abc.com has the file, report the failure that
// helps most: the one closest to working.
const FAILURE_PRIORITY: HostCheckFailure[] = [
  'mismatch',
  'not_found',
  'redirect',
  'unreachable',
  'not_public',
  'dns',
];

function failureMessage(
  reason: HostCheckFailure,
  domain: string,
  fileName: string,
): string {
  const url = `https://${domain}/${fileName}`;
  switch (reason) {
    case 'mismatch':
      return `We opened ${url}, but it isn't the verification file. Upload the downloaded file without changing it, and make sure the address shows only its text.`;
    case 'not_found':
      return `The file wasn't found at ${url}. Upload it to your website's root folder, then try again.`;
    case 'redirect':
      return `${url} redirects to another address. The file must open directly, without a redirect.`;
    case 'unreachable':
      return `We couldn't open ${url}. Check that the website is online and has a valid HTTPS certificate.`;
    case 'not_public':
      return `${domain} doesn't point to a public website.`;
    case 'dns':
      return `We couldn't find ${domain}. Check the spelling and the domain's DNS settings.`;
  }
}

/**
 * Outside websites a form may be embedded on, and the public checks an
 * embedded form goes through. `owner` is the caller's orgId, or null for the
 * Super Admin console — every query is scoped by it, as in FormsService.
 */
@Injectable()
export class FormEmbedService {
  constructor(private readonly prisma: PrismaService) {}

  /** Overridden in tests: the real check refuses local addresses. */
  protected checkHost(host: string, token: string) {
    return checkVerificationFile(host, token);
  }

  // --- Owner side ---

  async list(owner: string | null, formId: string) {
    await this.assertForm(owner, formId);
    const rows = await this.prisma.formEmbedDomain.findMany({
      where: { formId, orgId: owner },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((row) => this.toView(row));
  }

  async add(owner: string | null, formId: string, input: string) {
    await this.assertForm(owner, formId);
    const parsed = parseEmbedDomain(input);
    if ('error' in parsed) throw new BadRequestException(parsed.error);
    const { domain } = parsed;

    const count = await this.prisma.formEmbedDomain.count({
      where: { formId },
    });
    if (count >= MAX_DOMAINS_PER_FORM) {
      throw new BadRequestException(
        `A form can have up to ${MAX_DOMAINS_PER_FORM} websites. Remove one to add another.`,
      );
    }

    // Same owner + domain = same file, so it only has to be uploaded once.
    // Never shared between owners: each must prove control of the site itself.
    const sibling = await this.prisma.formEmbedDomain.findFirst({
      where: { orgId: owner, domain },
      orderBy: { createdAt: 'asc' },
      select: { token: true },
    });
    try {
      const row = await this.prisma.formEmbedDomain.create({
        data: {
          formId,
          orgId: owner,
          domain,
          token: sibling?.token ?? randomBytes(32).toString('hex'),
        },
      });
      return this.toView(row);
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') {
        throw new ConflictException(`${domain} is already added to this form.`);
      }
      throw e;
    }
  }

  async file(owner: string | null, formId: string, domainId: string) {
    const row = await this.getRow(owner, formId, domainId);
    return verificationFile(row.token);
  }

  async verify(owner: string | null, formId: string, domainId: string) {
    const row = await this.getRow(owner, formId, domainId);

    // Claimed in one update, so parallel clicks can't get past the limit.
    const now = new Date();
    const claimed = await this.prisma.formEmbedDomain.updateMany({
      where: {
        id: row.id,
        OR: [
          { lastCheckedAt: null },
          {
            lastCheckedAt: { lt: new Date(now.getTime() - VERIFY_COOLDOWN_MS) },
          },
        ],
      },
      data: { lastCheckedAt: now },
    });
    if (claimed.count === 0) {
      throw new HttpException(
        'Please wait a few seconds before checking again.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const hosts = [row.domain, `www.${row.domain}`];
    const checks = await Promise.all(
      hosts.map((host) => this.checkHost(host, row.token)),
    );
    const verifiedHosts = hosts.filter((_, i) => checks[i].ok);

    if (verifiedHosts.length === 0) {
      // An already verified website stays verified: a short outage during
      // "Check again" must not stop its leads. Removing it is explicit.
      const reasons = checks.flatMap((c) => (c.ok ? [] : [c.reason]));
      const reason =
        FAILURE_PRIORITY.find((r) => reasons.includes(r)) ?? 'unreachable';
      const at = hosts[checks.findIndex((c) => !c.ok && c.reason === reason)];
      throw new BadRequestException(
        failureMessage(
          reason,
          at ?? row.domain,
          verificationFile(row.token).fileName,
        ),
      );
    }

    // updateMany: the website may have been removed during the download.
    const saved = await this.prisma.formEmbedDomain.updateMany({
      where: { id: row.id, formId, orgId: owner },
      data: { verifiedHosts, verifiedAt: new Date() },
    });
    if (saved.count === 0) throw new NotFoundException('Website not found');
    return this.toView(await this.getRow(owner, formId, domainId));
  }

  async remove(owner: string | null, formId: string, domainId: string) {
    const row = await this.getRow(owner, formId, domainId);
    await this.prisma.formEmbedDomain.deleteMany({
      where: { id: row.id, formId, orgId: owner },
    });
    return { deleted: true };
  }

  // --- Public side ---

  /**
   * Origins for the embed page's frame-ancestors header ('self' is always
   * added by the frontend). Empty for a form we can't identify, so nothing
   * outside can frame it.
   */
  async framePolicy(ref: string): Promise<{ frameAncestors: string[] }> {
    const resolved = await resolveEmbedRef(this.prisma, ref);
    if (resolved.status !== 'found') return { frameAncestors: [] };
    const { internal, external } = await embedOrigins(
      this.prisma,
      resolved.form,
      resolved.kind,
    );
    return { frameAncestors: [...internal, ...external] };
  }

  /**
   * Opens a form for one view: its definition plus a short-lived token to
   * submit it with. The parent origin is reported by the browser, so this
   * only adds to the frame-ancestors header, which the browser enforces.
   * `requestOrigin` is the request's own Origin header (the embed page).
   */
  async openSession(
    ref: string,
    dto: EmbedSessionDto,
    requestOrigin: string | undefined,
  ) {
    const resolved = await resolveEmbedRef(this.prisma, ref);
    if (resolved.status === 'not_found') {
      throw new NotFoundException('Form not found');
    }
    if (resolved.status !== 'found') throw this.notAvailable();

    const { form, kind } = resolved;
    const parent = this.parentOf(dto, requestOrigin);
    if (
      !parent ||
      !placementOf(parent, await embedOrigins(this.prisma, form, kind))
    ) {
      throw this.notAvailable();
    }
    return {
      form,
      token: signEmbedToken({ formId: form.id, kind, parent }),
    };
  }

  private parentOf(
    dto: EmbedSessionDto,
    requestOrigin: string | undefined,
  ): string | null {
    if (!dto.framed) return DIRECT_PARENT;
    const parent = normalizeOrigin(dto.parentOrigin);
    if (parent && parent === normalizeOrigin(requestOrigin)) return SELF_PARENT;
    return parent;
  }

  private notAvailable() {
    return new ForbiddenException('This form is not available on this page.');
  }

  // --- Helpers ---

  private async assertForm(owner: string | null, formId: string) {
    const form = await this.prisma.leadForm.findFirst({
      where: { id: formId, orgId: owner },
      select: { id: true },
    });
    if (!form) throw new NotFoundException('Form not found');
  }

  private async getRow(
    owner: string | null,
    formId: string,
    domainId: string,
  ): Promise<FormEmbedDomain> {
    await this.assertForm(owner, formId);
    const row = await this.prisma.formEmbedDomain.findFirst({
      where: { id: domainId, formId, orgId: owner },
    });
    if (!row) throw new NotFoundException('Website not found');
    return row;
  }

  /** Never includes the token; only the file download does. */
  private toView(row: FormEmbedDomain) {
    return {
      id: row.id,
      domain: row.domain,
      fileName: verificationFile(row.token).fileName,
      verified: row.verifiedAt !== null && row.verifiedHosts.length > 0,
      verifiedHosts: row.verifiedHosts,
      verifiedAt: row.verifiedAt,
      lastCheckedAt: row.lastCheckedAt,
    };
  }
}
