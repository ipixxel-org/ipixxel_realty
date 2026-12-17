import { createHash, randomBytes } from 'node:crypto';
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
import { publicFormContent } from '../../common/utils/form-assignment.util';
import type { EmbedSessionDto, UpdateEmbedDomainDto } from './dto/form-embed.dto';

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
 * The secret in a form's verification file. It includes the form and domain,
 * so every form has its own file, even when two forms use the same website.
 */
function fileSecret(
  row: Pick<FormEmbedDomain, 'formId' | 'domain' | 'token'>,
): string {
  return createHash('sha256')
    .update(`${row.formId}:${row.domain}:${row.token}`)
    .digest('hex');
}

/**
 * The one outside website a form may be embedded on, and the public checks an
 * embedded form goes through. A website can be deleted (to add another one)
 * only until it's verified; after that it goes when the form is deleted.
 * `owner` is the caller's orgId, or null for the Super Admin console — every
 * query is scoped by it, as in FormsService.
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

  /** Each form's website, for the forms list. */
  async listAll(owner: string | null) {
    const rows = await this.prisma.formEmbedDomain.findMany({
      where: { orgId: owner },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((row) => ({
      formId: row.formId,
      domain: row.domain,
      projectName: row.projectName,
      verified: this.isVerified(row),
    }));
  }

  /**
   * Adds the form's website. With `useVerified`, the website must already be
   * verified for another of the same owner's forms: this form then gets it
   * verified straight away, for the same addresses, with no new file. The
   * owner proved it owns the website once, and nothing else changes.
   */
  async add(
    owner: string | null,
    formId: string,
    input: string,
    {
      useVerified = false,
      projectName,
    }: { useVerified?: boolean; projectName?: string } = {},
  ) {
    await this.assertForm(owner, formId);
    const parsed = parseEmbedDomain(input);
    if ('error' in parsed) throw new BadRequestException(parsed.error);
    const { domain } = parsed;

    const row = await this.prisma.$transaction(async (tx) => {
      // Locks the form, so two requests at once can't each add a website.
      await tx.$queryRaw`SELECT "id" FROM "templates"."lead_forms" WHERE "id" = ${formId} FOR UPDATE`;
      const existing = await tx.formEmbedDomain.findFirst({
        where: { formId },
        select: { domain: true },
      });
      if (existing) {
        throw new ConflictException(
          `This form already has a website (${existing.domain}). Each form can have only one, so use another form for ${domain}.`,
        );
      }
      const reused = useVerified
        ? await tx.formEmbedDomain.findFirst({
            // Same owner only: never another organisation's verification.
            where: { orgId: owner, domain, verifiedAt: { not: null } },
            orderBy: { verifiedAt: 'asc' },
            select: { verifiedHosts: true },
          })
        : null;
      if (useVerified && !reused?.verifiedHosts.length) {
        throw new BadRequestException(
          `${domain} isn't verified for any of your other forms yet. Untick the box, then add the website and verify it with the file.`,
        );
      }
      return tx.formEmbedDomain.create({
        data: {
          formId,
          orgId: owner,
          domain,
          projectName: projectName?.trim() || null,
          token: randomBytes(32).toString('hex'),
          ...(reused
            ? { verifiedHosts: reused.verifiedHosts, verifiedAt: new Date() }
            : {}),
        },
      });
    });
    return this.toView(row);
  }

  async file(owner: string | null, formId: string, domainId: string) {
    const row = await this.getRow(owner, formId, domainId);
    return verificationFile(fileSecret(row));
  }

  async verify(owner: string | null, formId: string, domainId: string) {
    const row = await this.getRow(owner, formId, domainId);

    // Verified once, for good: checking again could only drop a working
    // address. A click from an old open tab just gets the current state.
    if (this.isVerified(row)) return this.toView(row);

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

    const secret = fileSecret(row);
    const hosts = [row.domain, `www.${row.domain}`];
    const checks = await Promise.all(
      hosts.map((host) => this.checkHost(host, secret)),
    );
    const verifiedHosts = hosts.filter((_, i) => checks[i].ok);

    if (verifiedHosts.length === 0) {
      const reasons = checks.flatMap((c) => (c.ok ? [] : [c.reason]));
      const reason =
        FAILURE_PRIORITY.find((r) => reasons.includes(r)) ?? 'unreachable';
      const at = hosts[checks.findIndex((c) => !c.ok && c.reason === reason)];
      throw new BadRequestException(
        failureMessage(
          reason,
          at ?? row.domain,
          verificationFile(secret).fileName,
        ),
      );
    }

    // updateMany: the form may have been deleted during the download.
    const saved = await this.prisma.formEmbedDomain.updateMany({
      where: { id: row.id, formId, orgId: owner },
      data: { verifiedHosts, verifiedAt: new Date() },
    });
    if (saved.count === 0) throw new NotFoundException('Website not found');
    return this.toView(await this.getRow(owner, formId, domainId));
  }

  /** Deletes a website that isn't verified yet, so another can be added. */
  async remove(owner: string | null, formId: string, domainId: string) {
    await this.getRow(owner, formId, domainId);
    // Checked in the delete itself: it may be verified at the same moment.
    const deleted = await this.prisma.formEmbedDomain.deleteMany({
      where: { id: domainId, formId, orgId: owner, verifiedAt: null },
    });
    if (deleted.count === 0) {
      // Not found if it was deleted meanwhile; otherwise it's verified.
      await this.getRow(owner, formId, domainId);
      throw new ConflictException(
        "This website is already verified, so it can't be deleted.",
      );
    }
    return { deleted: true };
  }

  /** Updates the editable project name on an embed domain. */
  async update(
    owner: string | null,
    formId: string,
    domainId: string,
    dto: UpdateEmbedDomainDto,
  ) {
    await this.getRow(owner, formId, domainId);
    const updated = await this.prisma.formEmbedDomain.updateMany({
      where: { id: domainId, formId, orgId: owner },
      data: {
        // Blank clears it: Lead Center then shows "External page (form name)".
        projectName: dto.projectName?.trim() || null,
      },
    });
    if (updated.count === 0) throw new NotFoundException('Website not found');
    return this.toView(await this.getRow(owner, formId, domainId));
  }

  // --- Public side ---

  /**
   * Origins for the embed page's frame-ancestors header ('self' is always
   * added by the frontend). Empty for a form we can't identify, so nothing
   * outside can frame it. `anyOrigin` (platform forms only) means any
   * website may frame it.
   */
  async framePolicy(
    ref: string,
  ): Promise<{ frameAncestors: string[]; anyOrigin?: true }> {
    const resolved = await resolveEmbedRef(this.prisma, ref);
    if (resolved.status !== 'found') return { frameAncestors: [] };
    const { internal, external, anyOrigin } = await embedOrigins(
      this.prisma,
      resolved.form,
      resolved.kind,
    );
    const frameAncestors = [...internal, ...external];
    return anyOrigin ? { frameAncestors, anyOrigin: true } : { frameAncestors };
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
      form: { ...form, content: publicFormContent(form.content) },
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

  private isVerified(row: FormEmbedDomain) {
    return row.verifiedAt !== null && row.verifiedHosts.length > 0;
  }

  /** Never includes the secret; only the file download does. */
  private toView(row: FormEmbedDomain) {
    return {
      id: row.id,
      domain: row.domain,
      projectName: row.projectName,
      fileName: verificationFile(fileSecret(row)).fileName,
      verified: this.isVerified(row),
      verifiedHosts: row.verifiedHosts,
      verifiedAt: row.verifiedAt,
      lastCheckedAt: row.lastCheckedAt,
    };
  }
}
