import {
  Injectable,
  NotFoundException,
  BadRequestException,
  OnModuleInit,
  Optional,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import type { CreateLeadDto } from './dto/create-lead.dto';
import type { CreateManualLeadDto } from './dto/create-manual-lead.dto';
import type { AssignLeadDto } from './dto/assign-lead.dto';
import type { ListLeadsQueryDto } from './dto/list-leads-query.dto';
import type { CreateLeadNoteDto } from './dto/create-lead-note.dto';
import type { UpdateLeadNextActionDto } from './dto/update-lead-next-action.dto';
import type { UpdateLeadDto } from './dto/update-lead.dto';
import type { ImportLeadsDto } from './dto/import-leads.dto';
import type { JwtPayload } from '../../common/types/jwt-payload.interface';
import {
  leadContactFromData,
  normalizeLeadData,
  withLeadUnitId,
} from '../../common/utils/lead-data.util';
import {
  attributionToPrismaData,
  resolveAttribution,
} from '../../common/utils/lead-attribution.util';
import { isValidLoosePhone } from '../../common/utils/phone.util';
import { diffLeadData } from '../../common/utils/lead-submission-diff.util';
import {
  parseStoredTiers,
  resolveTemperatureTier,
  tiersFromLegacy,
  type LeadTemperatureKey,
  type LeadTemperatureTier,
} from '../../common/utils/lead-temperature-rules.util';
import {
  actorLeadOrClauses,
  ASSIGNED_EVENT_PREFIX,
  canSeeAllLeads,
} from '../../common/utils/lead-scope.util';
import { listLeadAssignableUsers } from '../../common/utils/lead-assignee.util';
import {
  AGENT_ROLE_KEYS,
  MANAGER_ROLE_KEYS,
  formAssignmentOf,
  isFormAgent,
  leadEmbedFormId,
} from '../../common/utils/form-assignment.util';
import {
  isDeletedSourceLead,
  listDeletedSourceAssignees,
} from '../../common/utils/deleted-source-leads.util';
import { planLockedError } from '../../common/utils/plan-lock.util';
import {
  authorizeEmbedSubmission,
  EMBED_PAGE_PREFIX,
} from '../../common/utils/form-embed.util';
import { GoogleSheetsService } from '../marketing/google-sheets.service';

/** The unit a lead is about — stored as `data.unitId` (Lead has no column). */
function leadUnitId(data: unknown): string | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const unitId = normalizeLeadData(data as Record<string, unknown>).unitId;
  return typeof unitId === 'string' && unitId ? unitId : null;
}

/** Sentinel org id for Super Admin template captures (Lead.orgId has no FK). */
export const PLATFORM_LEAD_ORG_ID = 'platform';

// Per-row rules for CSV lead import.
const LEAD_IMPORT_NAME_MAX = 120;
const LEAD_IMPORT_EMAIL_MAX = 254;
const LEAD_IMPORT_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Why a CSV import row must be skipped, or null when it can be saved. All
 * three fields are required.
 */
function importRowError(row: {
  name: string;
  phone: string;
  email: string;
}): string | null {
  const missing = [
    !row.name && 'Name',
    !row.phone && 'Phone',
    !row.email && 'Email',
  ].filter(Boolean);
  if (missing.length > 0) return `Missing ${missing.join(', ')}`;
  if (row.name.length > LEAD_IMPORT_NAME_MAX) {
    return `Name is longer than ${LEAD_IMPORT_NAME_MAX} characters`;
  }
  if (!isValidLoosePhone(row.phone)) {
    return 'Invalid phone number (7–15 digits)';
  }
  if (
    row.email.length > LEAD_IMPORT_EMAIL_MAX ||
    !LEAD_IMPORT_EMAIL_REGEX.test(row.email)
  ) {
    return 'Invalid email address';
  }
  return null;
}

export type LeadImportResult = {
  total: number;
  created: number;
  failed: number;
  /** One entry per skipped row; `row` is the 1-based line in the CSV. */
  errors: { row: number; reason: string }[];
};

type ResolvedPublicPage = {
  id: string;
  orgId: string;
  status: string;
  content?: unknown;
  publishedContent?: unknown;
};

/**
 * Captured by a Form Builder embed placed on an outside site. New leads carry
 * `captureChannel` ('hosted_form' = one of our own pages or a direct link);
 * older ones are recognised by the embed iframe URL.
 */
/**
 * A form embedded on an outside website: the website itself (its Landing Page
 * URL), and the page on it the form is on (its Referrer). The page is what the
 * browser reported, kept only when it's on that same website; otherwise the
 * website's home page. Never the embed iframe's own address.
 */
export function externalEmbedUrls(
  origin: string,
  reported: unknown,
): { site: string; page: string } {
  let page = `${origin}/`;
  if (typeof reported === 'string' && reported.length <= 2000) {
    try {
      const url = new URL(reported.trim());
      if (url.origin === origin) {
        url.hash = '';
        page = url.href;
      }
    } catch {
      /* not a URL: the home page */
    }
  }
  return { site: origin, page };
}

/**
 * Lead Center's External Page column: the outside page an embedded form was
 * on. Older leads only have the website (their landing URL is the embed's
 * own address, so it's never used).
 */
function externalEmbedPage(
  data: unknown,
  referrer?: string | null,
): string | null {
  const d =
    data && typeof data === 'object' && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : {};
  for (const value of [referrer, d.referrer]) {
    if (typeof value === 'string' && /^https?:\/\//i.test(value.trim())) {
      return value.trim();
    }
  }
  return typeof d.embedHost === 'string' && d.embedHost
    ? `https://${d.embedHost}/`
    : null;
}

function isExternalEmbedLead(data: unknown, landingPageUrl?: string | null): boolean {
  const d =
    data && typeof data === 'object' && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : {};
  if (d.captureChannel === 'hosted_form') return false;
  if (d.captureChannel === 'external_embed' || typeof d.embedFormId === 'string') {
    return true;
  }
  const urls = [landingPageUrl, d.landing_page_url, d.landingPageUrl];
  return urls.some((u) => typeof u === 'string' && u.includes('/embed/form/'));
}

/** Fields needed to render an activity/call actor. */
const ACTOR_SELECT = {
  select: { id: true, firstName: true, lastName: true, email: true },
} as const;

type ActorRow = {
  id: string;
  firstName: string | null;
  lastName: string | null;
  email: string;
} | null;

/** Actor for the activity feed. `null` (no user) renders as "System". */
function toActor(user: ActorRow): { id: string; name: string } | null {
  if (!user) return null;
  return {
    id: user.id,
    name:
      [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email,
  };
}

type ActivityRow = {
  id: string;
  type: string;
  text: string;
  createdAt: Date;
  agent?: ActorRow;
};

/** Shape an ActivityEvent row (with `agent` selected) for the API. */
function toActivity(row: ActivityRow) {
  return {
    id: row.id,
    type: row.type,
    text: row.text,
    createdAt: row.createdAt,
    actor: toActor(row.agent ?? null),
  };
}

/** Lead Center "All Lead Type" filter value for leads with no type picked. */
export const NEW_LEAD_TYPE_FILTER = '__new';

/** Someone a lead can be assigned to from the CRM list, with their role. */
type AssigneeOption = {
  id: string;
  name: string;
  role: { key: string; name: string } | null;
};

const ASSIGNEE_ROLE_SELECT = {
  userRoles: {
    where: { role: { status: 'active' as const } },
    select: { role: { select: { key: true, name: true } } },
  },
};

/**
 * The role shown beside a name in the Assigned To dropdown ("Sales",
 * "Telecaller", "Manager"). Prefers one of `preferred`, then a sales-side
 * role, then whatever role the user has.
 */
function assigneeRole(
  userRoles: Array<{ role: { key: string; name: string } }> | undefined,
  preferred: readonly string[] = [],
): { key: string; name: string } | null {
  const list = userRoles ?? [];
  const order = [...preferred, 'manager', 'sales', 'telecaller'];
  for (const key of order) {
    const hit = list.find((ur) => ur.role.key === key);
    if (hit) return { key: hit.role.key, name: hit.role.name };
  }
  return list[0] ? { key: list[0].role.key, name: list[0].role.name } : null;
}

@Injectable()
export class LeadsService implements OnModuleInit {
  private readonly logger = new Logger(LeadsService.name);
  private readonly publicLeadRateLimit = new Map<
    string,
    { count: number; resetAt: number }
  >();

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly googleSheets?: GoogleSheetsService,
  ) {}

  async onModuleInit() {
    try {
      const platformLeads = await this.prisma.lead.findMany({
        where: { orgId: PLATFORM_LEAD_ORG_ID },
        select: { id: true, landingPageId: true, projectId: true },
      });
      if (platformLeads.length > 0) {
        for (const l of platformLeads) {
          let targetOrgId: string | null = null;
          if (l.landingPageId && !l.landingPageId.startsWith('embed_')) {
            const lp = await this.prisma.landingPage.findUnique({
              where: { id: l.landingPageId },
              select: { orgId: true },
            });
            if (lp?.orgId) targetOrgId = lp.orgId;
          } else if (l.projectId) {
            const prj = await this.prisma.project.findUnique({
              where: { id: l.projectId },
              select: { orgId: true },
            });
            if (prj?.orgId) targetOrgId = prj.orgId;
          }
          if (targetOrgId) {
            await this.prisma.lead.update({
              where: { id: l.id },
              data: { orgId: targetOrgId },
            });
            await this.prisma.activityEvent.updateMany({
              where: { leadId: l.id, orgId: PLATFORM_LEAD_ORG_ID },
              data: { orgId: targetOrgId },
            });
          }
        }
      }
    } catch {
      // Safe fallback on module init
    }
  }

  private async verifyTurnstileToken(token?: string, clientIp?: string): Promise<boolean> {
    const secretKey = process.env.TURNSTILE_SECRET_KEY?.trim();
    if (!secretKey) return true;
    if (!token) return false;

    try {
      const formData = new URLSearchParams();
      formData.append('secret', secretKey);
      formData.append('response', token);
      if (clientIp && clientIp !== 'unknown') formData.append('remoteip', clientIp);

      const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        body: formData,
      });
      const data = (await res.json()) as { success?: boolean };
      return Boolean(data.success);
    } catch (err: unknown) {
      this.logger.warn(`Turnstile verify network error: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }

  /**
   * Public capture path: an anonymous visitor submits a form. We resolve the
   * owning org from the landing page id, slug, and/or project id rather than
   * trusting a client-supplied orgId.
   */
  async createFromPublic(dto: CreateLeadDto, clientIp?: string) {
    if (dto.hp) {
      return { id: 'filtered', ok: true };
    }

    if (process.env.TURNSTILE_SECRET_KEY) {
      const token = dto.turnstileToken || dto.captchaToken;
      const isValid = await this.verifyTurnstileToken(token, clientIp);
      if (!isValid) {
        throw new BadRequestException('Security challenge verification failed. Please refresh and try again.');
      }
    }

    if (clientIp) {
      const now = Date.now();
      const entry = this.publicLeadRateLimit.get(clientIp);
      if (entry && entry.resetAt > now) {
        if (entry.count >= 20) {
          throw new BadRequestException(
            'Too many requests. Please wait a moment before submitting again.',
          );
        }
        entry.count++;
      } else {
        this.publicLeadRateLimit.set(clientIp, {
          count: 1,
          resetAt: now + 60 * 1000,
        });
      }

      if (this.publicLeadRateLimit.size > 2000) {
        for (const [ip, item] of this.publicLeadRateLimit.entries()) {
          if (item.resetAt <= now) this.publicLeadRateLimit.delete(ip);
        }
      }
    }

    if (!dto.landingPageId && !dto.projectId && !dto.slug) {
      throw new NotFoundException(
        'landingPageId, slug, or projectId is required to attribute the lead',
      );
    }

    let orgId: string | null = null;
    let projectName: string | null = null;

    let resolvedLandingPageId = dto.landingPageId ?? null;

    // Standalone Form Builder embeds post a synthetic `embed_<ref>` page
    // reference. It must come with a valid token for that form or it's a 403:
    // it never falls through to the slug, project or unit below. The org is
    // always the form's own.
    const submittedRef = (dto.landingPageId || dto.slug)?.trim();
    const embed = submittedRef?.startsWith(EMBED_PAGE_PREFIX)
      ? await authorizeEmbedSubmission(this.prisma, submittedRef, dto.embedToken)
      : null;
    const embedForm = embed?.form ?? null;
    if (embedForm) {
      orgId = embedForm.orgId ?? PLATFORM_LEAD_ORG_ID;
      resolvedLandingPageId = null;
      if (!dto.formName?.trim()) dto.formName = embedForm.name;
    } else {
      const pageRef = dto.landingPageId || dto.slug;
      if (pageRef) {
        const page = await this.resolvePublicLandingPage(pageRef, dto.slug);
        if (page) {
          orgId = page.orgId;
          resolvedLandingPageId = page.id;

          // Auto-extract propertyBinding from the landing page if not explicitly supplied
          // A live page's binding comes from the version visitors see.
          const pageContent = (page.status === 'published' && page.publishedContent
            ? page.publishedContent
            : page.content) as {
            config?: {
              propertyBinding?: {
                kind?: string;
                projectId?: string;
                unitId?: string;
              };
            };
          } | null;
          const binding = pageContent?.config?.propertyBinding;
          if (binding?.kind === "project" && binding.projectId && !dto.projectId) {
            dto.projectId = binding.projectId;
          } else if (binding?.kind === "unit" && binding.unitId && !dto.unitId) {
            dto.unitId = binding.unitId;
          }
        } else if (!dto.projectId && !dto.unitId) {
          throw new NotFoundException('Landing page not found');
        }
      }
    }

    if (dto.projectId) {
      const project = await this.prisma.project.findUnique({
        where: { id: dto.projectId },
        select: { orgId: true, status: true, name: true },
      });
      if (!project) {
        throw new NotFoundException('Project not found');
      }
      if (project.status !== 'active') {
        throw new BadRequestException('Project is not available for website enquiries');
      }
      // Platform template captures may bind a project later — then the project
      // org wins. Otherwise (and always for an embedded form) they must match.
      if (
        orgId &&
        (embedForm || orgId !== PLATFORM_LEAD_ORG_ID) &&
        project.orgId !== orgId
      ) {
        throw new BadRequestException(
          'Project and landing page must belong to the same organisation',
        );
      }
      orgId = project.orgId;
      projectName = project.name;
    }

    if (dto.unitId) {
      const unit = await this.prisma.unit.findUnique({
        where: { id: dto.unitId },
        select: { id: true, projectId: true, orgId: true, unitNo: true, configuration: true },
      });
      if (!unit) {
        throw new BadRequestException('Selected unit not found');
      }
      if (unit.projectId) {
        if (dto.projectId && unit.projectId !== dto.projectId) {
          throw new BadRequestException('Selected unit does not belong to the selected project');
        }
        if (!dto.projectId) {
          dto.projectId = unit.projectId;
        }
      } else {
        if (dto.projectId) {
          throw new BadRequestException('Selected standalone unit does not belong to a project');
        }
      }
      if (orgId && orgId !== unit.orgId) {
        throw new BadRequestException('Selected unit belongs to another organisation');
      }
      if (!orgId) {
        orgId = unit.orgId;
      }
    }

    if (!orgId || orgId === PLATFORM_LEAD_ORG_ID) {
      orgId = PLATFORM_LEAD_ORG_ID;
    }

    if (!orgId) {
      throw new NotFoundException('Unable to resolve organisation');
    }
    const resolvedOrgId = orgId;

    const projectId =
      dto.projectId ??
      (await this.resolveProjectId(resolvedOrgId, resolvedLandingPageId, dto.data));

    const data = normalizeLeadData(dto.data ?? {}, {
      unitId: dto.unitId,
      projectName,
    });
    // Tag Form Builder embeds: dedupe stays per-form, and Lead Center labels
    // the ones from a builder's own (third-party) site. Only ever set here,
    // never taken from the submitted data.
    delete data.embedFormId;
    delete data.captureChannel;
    delete data.embedHost;
    if (embed) {
      data.embedFormId = embed.form.id;
      data.captureChannel =
        embed.placement === 'external' ? 'external_embed' : 'hosted_form';
      if (embed.host) data.embedHost = embed.host;
      if (embed.origin) {
        const { site, page } = externalEmbedUrls(embed.origin, data.referrer);
        delete data.landingPageUrl;
        delete data['Landing Page URL'];
        delete data.Referrer;
        data.landing_page_url = site;
        data.referrer = page;
      }
    }

    // Promote UTM / ad params from the form blob onto structured columns so
    // Lead Center attribution and reporting stay filterable.
    // Do not force platform:'website' — UTM / referrer / source infer via
    // Integration Engine attribution (fbclid → meta, gclid → google_ads, etc.).
    const attribution = resolveAttribution(data as Record<string, unknown>, {
      source: dto.source ?? 'website',
      landingPageUrl:
        typeof (data as Record<string, unknown>).landingPageUrl === 'string'
          ? String((data as Record<string, unknown>).landingPageUrl)
          : typeof (data as Record<string, unknown>).landing_page_url ===
              'string'
            ? String((data as Record<string, unknown>).landing_page_url)
            : null,
      referrer:
        typeof (data as Record<string, unknown>).referrer === 'string'
          ? String((data as Record<string, unknown>).referrer)
          : null,
    });

    const existing = await this.findExistingLead(resolvedOrgId, projectId, data);
    if (existing) {
      if (resolvedLandingPageId) {
        this.prisma.trackingEvent.create({
          data: {
            orgId: resolvedOrgId,
            landingPageId: resolvedLandingPageId,
            eventType: 'lead_submit',
            metadata: { leadId: existing.id, formName: dto.formName, source: dto.source } as Prisma.InputJsonValue,
          },
        }).catch(() => {});
      }
      const attrData = attributionToPrismaData(attribution);
      // Preserve original first-touch on duplicate merges.
      delete attrData.firstTouchSource;
      // Record what this repeat changed (compared on the same normalised
      // shape the lead stores) before the captured data is overwritten.
      const changes = diffLeadData(
        existing.data && typeof existing.data === 'object' && !Array.isArray(existing.data)
          ? normalizeLeadData(existing.data as Record<string, unknown>)
          : {},
        data as Record<string, unknown>,
      );
      const formName = dto.formName ?? existing.formName;
      const source = attribution.source ?? dto.source ?? existing.source;
      return this.prisma.$transaction(async (tx) => {
        const updated = await tx.lead.update({
          where: { id: existing.id },
          data: {
            data: data as Prisma.InputJsonValue,
            landingPageId: resolvedLandingPageId ?? existing.landingPageId,
            projectId: projectId ?? existing.projectId,
            formName,
            source,
            ...attrData,
            submissionCount: { increment: 1 },
            lastSubmittedAt: new Date(),
          },
        });
        await tx.leadSubmission.create({
          data: {
            leadId: existing.id,
            orgId: resolvedOrgId,
            changes: changes as unknown as Prisma.InputJsonValue,
            formName: formName ?? null,
            source: source ?? null,
            landingPageUrl: attribution.landingPageUrl ?? null,
          },
        });
        return updated;
      });
    }

    // An embed-form lead with no project goes to the form's Manager, if it
    // has an active one; otherwise (and for every other lead) the usual
    // default. A project lead always follows the project's team.
    const formManagerId =
      embedForm && !projectId
        ? await this.activeFormManagerId(resolvedOrgId, embedForm.content)
        : null;
    const assignedToId =
      formManagerId ??
      (await this.resolveDefaultAssigneeId(
        resolvedOrgId,
        projectId,
        leadUnitId(data),
      ));

    // For external embed submissions, carry the embed domain's project name
    // so Lead Center can show it instead of just the form name.
    const embedProjectName = embedForm
      ? (
          await this.prisma.formEmbedDomain.findFirst({
            where: { formId: embedForm.id },
            select: { projectName: true },
          })
        )?.projectName ?? null
      : null;

    const lead = await this.prisma.lead.create({
      data: {
        orgId: resolvedOrgId,
        landingPageId: resolvedLandingPageId,
        projectId,
        formName: dto.formName ?? null,
        embedProjectName,
        source: attribution.source ?? dto.source ?? 'website',
        data: data as Prisma.InputJsonValue,
        configurations: [],
        tags: [],
        ...attributionToPrismaData(attribution),
        ...(assignedToId ? { assignedToId } : {}),
      },
    });

    if (this.googleSheets) {
      void this.googleSheets
        .appendLeadRow(resolvedOrgId, lead, projectId ?? undefined)
        .catch(() => {});
    }

    if (resolvedLandingPageId && (this.prisma as any).trackingEvent?.create) {
      (this.prisma as any).trackingEvent.create({
        data: {
          orgId: resolvedOrgId,
          landingPageId: resolvedLandingPageId,
          eventType: 'lead_submit',
          metadata: { leadId: lead.id, formName: dto.formName, source: dto.source } as Prisma.InputJsonValue,
        },
      }).catch(() => {});
    }

    // Always record the capture on the timeline. It's an automated event, so
    // there is no actor — `agentId: null` renders as "System". (Previously this
    // row was only written when a round-robin assignee existed, and was then
    // mis-attributed to that assignee.)
    await this.prisma.activityEvent.create({
      data: {
        orgId: resolvedOrgId,
        agentId: null,
        leadId: lead.id,
        type: 'status_updated',
        text: assignedToId
          ? 'Lead captured from website and assigned automatically'
          : 'Lead captured from website',
      },
    });

    return lead;
  }

  async createFromCrm(orgId: string, actor: JwtPayload, dto: CreateManualLeadDto) {
    let unitId: string | undefined;
    if (dto.unitId) {
      const unit = await this.prisma.unit.findFirst({
        where: { id: dto.unitId, orgId, projectId: null },
        select: { id: true },
      });
      if (!unit) throw new NotFoundException('Standalone unit not found');
      unitId = unit.id;
    }

    const data = normalizeLeadData(dto.data ?? {}, { unitId });
    const contact = leadContactFromData(data);
    if (!contact.fullName && !contact.phone && !contact.email) {
      throw new BadRequestException('Enter a name, phone, or email for the lead');
    }

    if (dto.projectId) {
      const project = await this.prisma.project.findFirst({
        where: { id: dto.projectId, orgId },
        select: { id: true },
      });
      if (!project) throw new NotFoundException('Project not found');
    }

    if (dto.assignedToId) {
      const assignee = await this.prisma.user.findFirst({
        where: { id: dto.assignedToId, orgId },
        select: { id: true, billingPausedAt: true },
      });
      if (!assignee) {
        throw new NotFoundException('Assignee not found in this organisation');
      }
      if (assignee.billingPausedAt) throw planLockedError('user_paused');
    }

    const assignedToId =
      dto.assignedToId ??
      (await this.resolveDefaultAssigneeId(
        orgId,
        dto.projectId ?? null,
        unitId,
      ));

    const lead = await this.insertCrmLead(orgId, actor, {
      projectId: dto.projectId ?? null,
      formName: dto.formName ?? 'Manual lead',
      source: dto.source ?? 'crm',
      data,
      assignedToId,
      activityText: assignedToId
        ? 'Lead created in CRM and assigned'
        : 'Lead created in CRM',
    });

    return this.toListItem(lead);
  }

  /**
   * Bulk-create leads from CSV rows into one project or one standalone unit,
   * picked for the whole file in the import dialog. Each row is validated
   * independently — Name, Phone and Email are all required and email/phone
   * must be well-formed. Invalid rows are skipped (never written) and reported
   * with their line number; valid rows go through the same insert path as a
   * manual CRM lead. Project leads follow the project's round-robin setting;
   * standalone-unit leads are always left unassigned.
   */
  async importFromCsv(
    orgId: string,
    actor: JwtPayload,
    dto: ImportLeadsDto,
  ): Promise<LeadImportResult> {
    if (!!dto.projectId === !!dto.unitId) {
      throw new BadRequestException(
        'Select a project or a standalone unit to import these leads into',
      );
    }
    if (dto.projectId) {
      const project = await this.prisma.project.findFirst({
        where: { id: dto.projectId, orgId },
        select: { id: true },
      });
      if (!project) throw new NotFoundException('Project not found');
    }
    if (dto.unitId) {
      const unit = await this.prisma.unit.findFirst({
        where: { id: dto.unitId, orgId, projectId: null },
        select: { id: true },
      });
      if (!unit) throw new NotFoundException('Standalone unit not found');
    }
    const projectId = dto.projectId ?? null;

    const errors: LeadImportResult['errors'] = [];
    let created = 0;

    for (const [index, row] of dto.rows.entries()) {
      // Header is line 1, so the first data row is line 2 unless the client
      // sent the real line number (it skips blank lines).
      const rowNumber = row.rowNumber ?? index + 2;
      const name = (row.name ?? '').trim();
      const phone = (row.phone ?? '').trim();
      const email = (row.email ?? '').trim();

      const reason = importRowError({ name, phone, email });
      if (reason) {
        errors.push({ row: rowNumber, reason });
        continue;
      }

      try {
        const assignedToId = await this.resolveDefaultAssigneeId(
          orgId,
          projectId,
          dto.unitId ?? null,
        );
        await this.insertCrmLead(orgId, actor, {
          projectId,
          formName: 'CSV import',
          source: 'crm',
          data: normalizeLeadData(
            { fullName: name, name, phone, email },
            { unitId: dto.unitId },
          ),
          assignedToId,
          activityText: assignedToId
            ? 'Lead imported from CSV and assigned'
            : 'Lead imported from CSV',
        });
        created += 1;
      } catch {
        errors.push({
          row: rowNumber,
          reason: 'Could not be saved — please try again',
        });
      }
    }

    return {
      total: dto.rows.length,
      created,
      failed: dto.rows.length - created,
      errors,
    };
  }

  /**
   * Shared write path for CRM-created leads (manual form and CSV import). The
   * lead and its activity event are written in one transaction so a failure
   * never leaves a lead without its creation event (or reports a saved lead
   * as failed during an import).
   */
  private async insertCrmLead(
    orgId: string,
    actor: JwtPayload,
    input: {
      projectId: string | null;
      formName: string;
      source: string;
      data: Record<string, unknown>;
      assignedToId: string | null;
      activityText: string;
    },
  ) {
    const created = await this.prisma.$transaction(async (tx) => {
      const lead = await tx.lead.create({
        data: {
          orgId,
          projectId: input.projectId,
          formName: input.formName,
          source: input.source,
          data: input.data as Prisma.InputJsonValue,
          configurations: [],
          tags: [],
          assignedToId: input.assignedToId,
        },
        include: {
          assignedTo: {
            select: { id: true, firstName: true, lastName: true, email: true },
          },
          project: { select: { id: true, name: true } },
        },
      });

      await tx.activityEvent.create({
        data: {
          orgId,
          agentId: actor.sub,
          leadId: lead.id,
          type: 'status_updated',
          text: input.activityText,
        },
      });

      return lead;
    });

    if (this.googleSheets) {
      void this.googleSheets
        .appendLeadRow(orgId, created, created.projectId ?? undefined)
        .catch(() => {});
    }

    return created;
  }

  /**
   * Public forms may send a landing-page id, a page slug, a Super Admin
   * template id (published/draft live or preview), or a template id that an
   * org has already published as a landing page.
   */
  private async resolvePublicLandingPage(
    ref: string,
    fallbackSlug?: string,
  ): Promise<ResolvedPublicPage | null> {
    const select = { id: true, orgId: true, status: true, content: true, publishedContent: true } as const;

    // 1. Direct match by landing page UUID
    const byId = await this.prisma.landingPage.findUnique({
      where: { id: ref },
      select,
    });
    if (byId) return byId;

    // Build candidate slugs for insensitive and path matching
    const rawCandidates = [ref, fallbackSlug]
      .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      .map((s) => s.trim().toLowerCase());

    const slugVariants: string[] = [];
    for (const c of rawCandidates) {
      const clean = c.replace(/^\/p\//, '').replace(/^\//, '').replace(/\/+$/, '');
      const base = clean.replace(/(\/|-)?thank-you$/, '');
      const hyphenated = base.replace(/\s+/g, '-');
      slugVariants.push(clean, base, hyphenated, `${base}-thank-you`, `${hyphenated}-thank-you`);
    }
    const uniqueSlugs = Array.from(new Set(slugVariants.filter(Boolean)));

    // 2. Look for published landing page matching candidate slugs
    if (uniqueSlugs.length > 0) {
      const bySlug = await this.prisma.landingPage.findFirst({
        where: {
          OR: [
            ...uniqueSlugs.map((s) => ({ slug: { equals: s, mode: 'insensitive' as const } })),
            ...uniqueSlugs.map((s) => ({
              pageType: 'thank_you' as const,
              parent: { slug: { equals: s, mode: 'insensitive' as const } },
            })),
          ],
          status: 'published',
        },
        orderBy: { publishedAt: 'desc' },
        select,
      });
      if (bySlug) return bySlug;

      // 3. Draft landing page matching candidate slugs (allow testing/preview captures)
      const byDraftSlug = await this.prisma.landingPage.findFirst({
        where: {
          OR: uniqueSlugs.map((s) => ({ slug: { equals: s, mode: 'insensitive' as const } })),
        },
        orderBy: { updatedAt: 'desc' },
        select,
      });
      if (byDraftSlug) return byDraftSlug;
    }

    // 4. Organisation landing page cloned from this sourceTemplateId
    const bySourceTemplate = await this.prisma.landingPage.findFirst({
      where: {
        OR: [
          { sourceTemplateId: ref },
          ...uniqueSlugs.map((s) => ({ sourceTemplateId: s })),
          ...uniqueSlugs.map((s) => ({
            sourceTemplate: { slug: { equals: s, mode: 'insensitive' as const } },
          })),
        ],
        status: 'published',
      },
      orderBy: { publishedAt: 'desc' },
      select,
    });
    if (bySourceTemplate) return bySourceTemplate;

    const bySourceTemplateDraft = await this.prisma.landingPage.findFirst({
      where: {
        OR: [
          { sourceTemplateId: ref },
          ...uniqueSlugs.map((s) => ({ sourceTemplateId: s })),
          ...uniqueSlugs.map((s) => ({
            sourceTemplate: { slug: { equals: s, mode: 'insensitive' as const } },
          })),
        ],
      },
      orderBy: { updatedAt: 'desc' },
      select,
    });
    if (bySourceTemplateDraft) return bySourceTemplateDraft;

    // 5. Super Admin template lookup
    const template =
      (await this.prisma.template.findUnique?.({
        where: { id: ref },
        select: { id: true, status: true },
      })) ??
      (this.prisma.template.findFirst
        ? await this.prisma.template.findFirst({
            where: {
              OR: [
                { id: ref },
                ...uniqueSlugs.map((s) => ({ slug: { equals: s, mode: 'insensitive' as const } })),
              ],
            },
            select: { id: true, status: true },
          })
        : null);
    if (template) {
      // Check if any organisation has created a landing page from this template
      const orgPage = await this.prisma.landingPage.findFirst({
        where: { sourceTemplateId: template.id },
        orderBy: { updatedAt: 'desc' },
        select,
      });
      if (orgPage) return orgPage;

      // Attribute to the primary active organisation instead of black hole 'platform'
      const defaultOrg = (this.prisma as any).organisation?.findFirst
        ? await (this.prisma as any).organisation.findFirst({
            where: { status: 'active' },
            orderBy: { createdAt: 'asc' },
            select: { id: true },
          })
        : null;
      return {
        id: template.id,
        orgId: defaultOrg?.id ?? PLATFORM_LEAD_ORG_ID,
        status: template.status,
      };
    }

    return null;
  }

  /** Map a captured lead onto a project via linked landing page or form data. */
  private async resolveProjectId(
    orgId: string,
    landingPageId?: string | null,
    data?: Record<string, unknown>,
  ): Promise<string | null> {
    if (landingPageId) {
      const linked = await this.prisma.project.findFirst({
        where: {
          orgId,
          marketing: { path: ['landingPageId'], equals: landingPageId },
        },
        select: { id: true },
      });
      if (linked) return linked.id;
    }

    const normalized = normalizeLeadData(data ?? {});
    const projectName =
      typeof normalized.project === 'string' ? normalized.project.trim() : '';
    if (projectName) {
      const byName = await this.prisma.project.findFirst({
        where: { orgId, name: { equals: projectName, mode: 'insensitive' } },
        select: { id: true },
      });
      if (byName) return byName.id;
    }

    return null;
  }

  private async findExistingLead(
    orgId: string,
    projectId: string | null,
    data: Record<string, unknown>,
  ) {
    const contact = leadContactFromData(data);
    const or: Prisma.LeadWhereInput[] = [];
    if (contact.phone) {
      or.push({ data: { path: ['phone'], equals: contact.phone } });
    }
    if (contact.email) {
      or.push({ data: { path: ['email'], equals: contact.email } });
    }
    if (or.length === 0) return null;

    // Only merge a repeat enquiry about the SAME thing: same project, or for a
    // project-less capture the same standalone unit. (Previously a project-less
    // capture dropped the project filter and merged into ANY recent lead with
    // that phone/email — a standalone-unit enquiry overwrote a project lead.)
    const unitId = leadUnitId(data);
    const embedFormId =
      typeof data.embedFormId === 'string' && data.embedFormId ? data.embedFormId : null;
    const scope: Prisma.LeadWhereInput[] = projectId
      ? [{ projectId }]
      : [
          { projectId: null },
          ...(unitId ? [{ data: { path: ['unitId'], equals: unitId } }] : []),
          // A project-less embed capture only merges into a lead from the SAME
          // embedded form — not into any other project-less lead in the org.
          ...(embedFormId && !unitId
            ? [{ data: { path: ['embedFormId'], equals: embedFormId } }]
            : []),
        ];

    // No time window and no name check: any repeat submission with the same
    // phone or email (in the same scope) updates that lead — a changed name,
    // email or requirement is logged in its resubmission audit trail
    // (LeadSubmission) and counted on submissionCount. The most recently
    // active matching lead wins.
    const [match] = await this.prisma.lead.findMany({
      where: {
        orgId,
        AND: [...scope, { OR: or }],
      },
      orderBy: [{ lastSubmittedAt: 'desc' }, { createdAt: 'desc' }],
      take: 1,
    });
    return match ?? null;
  }

  /**
   * Default assignee for a new lead when none is explicitly provided.
   *   - If a project is given and it has a manager, use the project manager.
   *   - Otherwise fall back to the org's admin user.
   *   - Otherwise null (stays unassigned).
   * Managers and admins are excluded from the per-project sales-agent list
   * (EXCLUDED_ROLE_KEYS in lead-assignee.util.ts), so they appear only as the
   * default owner — they can still reassign to any sales agent/telecaller later.
   */
  private async resolveDefaultAssigneeId(
    orgId: string,
    projectId: string | null,
    /** A standalone unit (no project): its own manager, like a project's. */
    unitId?: string | null,
  ): Promise<string | null> {
    if (projectId) {
      const project = await this.prisma.project.findFirst({
        where: { id: projectId, orgId },
        select: { managerId: true },
      });
      if (project?.managerId) return project.managerId;
    } else if (unitId) {
      const unit = await this.prisma.unit.findFirst({
        where: { id: unitId, orgId, projectId: null },
        select: { managerId: true },
      });
      if (unit?.managerId) return unit.managerId;
    }
    const admin = await this.prisma.user.findFirst({
      where: {
        orgId,
        status: 'active',
        userRoles: { some: { role: { key: 'admin' } } },
      },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    return admin?.id ?? null;
  }

  /** The form's Manager, only while active, unpaused and in this org. */
  private async activeFormManagerId(
    orgId: string,
    formContent: unknown,
  ): Promise<string | null> {
    const { managerId } = formAssignmentOf(formContent);
    if (!managerId) return null;
    const manager = await this.prisma.user.findFirst({
      where: {
        id: managerId,
        orgId,
        status: 'active',
        billingPausedAt: null,
        userRoles: {
          some: {
            role: { status: 'active', key: { in: [...MANAGER_ROLE_KEYS] } },
          },
        },
      },
      select: { id: true },
    });
    return manager?.id ?? null;
  }

  /**
   * The team of each embed form (its Manager first, then its Agents), for
   * leads with no project: the people such a lead can be assigned to from
   * the CRM list. A form with no active Agents maps to an empty list, as a
   * project with no sales agents does: the dropdown then shows only the
   * lead's current assignee, never the org-wide list.
   */
  private async formAgentsByForm(
    orgId: string,
    formIds: Array<string | null>,
  ): Promise<Map<string, AssigneeOption[]>> {
    const map = new Map<string, AssigneeOption[]>();
    const ids = [...new Set(formIds.filter((id): id is string => !!id))];
    if (ids.length === 0) return map;
    const forms = await this.prisma.leadForm.findMany({
      where: { id: { in: ids }, orgId },
      select: { id: true, content: true },
    });
    const teamByForm = new Map(
      forms.map((f) => [f.id, formAssignmentOf(f.content)]),
    );
    for (const formId of teamByForm.keys()) map.set(formId, []);
    const allIds = [
      ...new Set(
        [...teamByForm.values()].flatMap((t) => [
          ...(t.managerId ? [t.managerId] : []),
          ...t.agentIds,
        ]),
      ),
    ];
    if (allIds.length === 0) return map;
    const users = await this.prisma.user.findMany({
      where: { id: { in: allIds }, orgId, status: 'active', billingPausedAt: null },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        ...ASSIGNEE_ROLE_SELECT,
      },
    });
    const byId = new Map(users.map((u) => [u.id, u]));
    // Only someone still holding the right role is offered: the Manager role
    // for the Manager; for Agents, any active non-Admin / non-Manager role
    // (custom roles included — isFormAgent, as the form's picker offers).
    const pick = (id: string, keys: readonly string[]) => {
      const u = byId.get(id);
      const roleKeys = u?.userRoles?.map((ur) => ur.role.key) ?? [];
      const eligible =
        keys === AGENT_ROLE_KEYS
          ? isFormAgent(roleKeys)
          : roleKeys.some((k) => keys.includes(k));
      if (!u || !eligible) return [];
      return [
        {
          id: u.id,
          name: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email,
          role: assigneeRole(u.userRoles, keys),
        },
      ];
    };
    for (const [formId, team] of teamByForm) {
      const agents = team.agentIds.flatMap((id) => pick(id, AGENT_ROLE_KEYS));
      // No Agents: stays an empty list (only the current assignee is shown).
      // Agents only, as for project leads: the Manager stays in the dropdown
      // while they are the lead's assignee (the client keeps the current
      // assignee listed), and drops out once an Agent takes it.
      map.set(formId, agents);
    }
    return map;
  }

  /**
   * The Manager over each lead's Agent, by lead id: the project's manager for
   * project (internal) leads, the form's Manager for external embed-form
   * leads. Only for leads assigned to an Agent — not when the assignee is
   * that Manager or an org admin — so Lead Center shows "Name (Manager)"
   * under the Agent's name.
   */
  private async assigneeManagersByLead(
    orgId: string,
    leads: Array<{
      id: string;
      projectId?: string | null;
      data: unknown;
      deletedProjectName?: string | null;
      assignedToId?: string | null;
      assignedTo?: {
        id: string;
        userRoles?: Array<{ role: { key: string } }>;
      } | null;
    }>,
  ): Promise<Map<string, { id: string; name: string }>> {
    const result = new Map<string, { id: string; name: string }>();
    const isAgentAssignee = (roles?: Array<{ role: { key: string } }>) =>
      !(roles ?? []).some(
        (r) =>
          r.role.key === 'admin' ||
          (MANAGER_ROLE_KEYS as readonly string[]).includes(r.role.key),
      );
    const candidates = leads.filter(
      (l) =>
        l.assignedTo &&
        isAgentAssignee(l.assignedTo.userRoles),
    );
    if (candidates.length === 0) return result;

    const projectIds = [
      ...new Set(
        candidates.map((l) => l.projectId).filter((id): id is string => !!id),
      ),
    ];
    const formIds = [
      ...new Set(
        candidates
          .filter((l) => !l.projectId)
          .map((l) => leadEmbedFormId(l.data))
          .filter((id): id is string => !!id),
      ),
    ];
    // Standalone-unit leads (no project): the unit's own manager.
    const unitIds = [
      ...new Set(
        candidates
          .filter((l) => !l.projectId)
          .map((l) => leadUnitId(l.data))
          .filter((id): id is string => !!id),
      ),
    ];
    const [projects, forms, units] = await Promise.all([
      projectIds.length
        ? this.prisma.project.findMany({
            where: { id: { in: projectIds }, orgId },
            select: { id: true, managerId: true },
          })
        : [],
      formIds.length
        ? this.prisma.leadForm.findMany({
            where: { id: { in: formIds }, orgId },
            select: { id: true, content: true },
          })
        : [],
      unitIds.length
        ? this.prisma.unit.findMany({
            where: { id: { in: unitIds }, orgId, projectId: null },
            select: { id: true, managerId: true },
          })
        : [],
    ]);
    const managerByUnit = new Map<string, string | null>(
      (units ?? []).map((u) => [u.id, u.managerId ?? null] as const),
    );
    const managerByProject = new Map<string, string | null>(
      (projects ?? []).map((p) => [p.id, p.managerId ?? null] as const),
    );
    const managerByForm = new Map<string, string | null>(
      (forms ?? []).map(
        (f) => [f.id, formAssignmentOf(f.content).managerId ?? null] as const,
      ),
    );
    const managerIdFor = (l: (typeof candidates)[number]) =>
      l.projectId
        ? (managerByProject.get(l.projectId) ?? null)
        : // A deleted project's lead isn't its form's: no form Manager over it.
          ((l.deletedProjectName
            ? null
            : managerByForm.get(leadEmbedFormId(l.data) ?? '')) ??
          managerByUnit.get(leadUnitId(l.data) ?? '') ??
          null);

    const managerIds = [
      ...new Set(
        candidates.map(managerIdFor).filter((id): id is string => !!id),
      ),
    ];
    if (managerIds.length === 0) return result;
    const users = await this.prisma.user.findMany({
      where: { id: { in: managerIds }, orgId },
      select: { id: true, firstName: true, lastName: true, email: true },
    });
    const nameById = new Map(
      (users ?? []).map((u) => [
        u.id,
        [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email,
      ]),
    );
    for (const l of candidates) {
      const managerId = managerIdFor(l);
      const name = managerId ? nameById.get(managerId) : undefined;
      // The Agent is the Manager themselves: nothing to add.
      if (!managerId || !name || managerId === l.assignedTo?.id) continue;
      result.set(l.id, { id: managerId, name });
    }
    return result;
  }

  /**
   * The current project name of each embed form's website (Embed code >
   * "Project name for Lead Center"), so renaming it updates every lead from
   * that form, old ones included. A form with a website but no name maps to
   * null; a form with no website is left out.
   */
  private async embedProjectNamesByForm(
    orgId: string,
    formIds: Array<string | null>,
  ): Promise<Map<string, string | null>> {
    const map = new Map<string, string | null>();
    const ids = [...new Set(formIds.filter((id): id is string => !!id))];
    if (ids.length === 0) return map;
    const rows = await this.prisma.formEmbedDomain.findMany({
      where: { formId: { in: ids }, orgId },
      select: { formId: true, projectName: true },
    });
    for (const row of rows) map.set(row.formId, row.projectName?.trim() || null);
    return map;
  }

  /**
   * An external lead's project name: its website's current one; the name
   * saved on the lead only once the website is gone.
   */
  private embedProjectNameFor(
    lead: { data: unknown; embedProjectName?: string | null },
    names: Map<string, string | null>,
  ): string | null {
    const formId = leadEmbedFormId(lead.data);
    if (formId && names.has(formId)) return names.get(formId) ?? null;
    return lead.embedProjectName ?? null;
  }

  private async nextRoundRobinAssignee(
    orgId: string,
    projectId: string | null,
  ): Promise<string | null> {
    if (!projectId) return null;
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, orgId },
      select: { marketing: true },
    });
    const marketing =
      project?.marketing && typeof project.marketing === 'object'
        ? (project.marketing as Record<string, unknown>)
        : {};
    if (marketing.roundRobinEnabled !== true) return null;

    const agents = await this.prisma.projectSalesAgent.findMany({
      // Paused users (billing v2) get no new leads.
      where: {
        projectId,
        user: { orgId, status: 'active', billingPausedAt: null },
      },
      select: { userId: true },
      orderBy: { assignedAt: 'asc' },
    });
    if (agents.length === 0) return null;

    const last =
      typeof marketing.roundRobinIndex === 'number' ? marketing.roundRobinIndex : -1;
    const next = (last + 1) % agents.length;
    await this.prisma.project.update({
      where: { id: projectId },
      data: {
        marketing: { ...marketing, roundRobinIndex: next } as Prisma.InputJsonValue,
      },
    });
    return agents[next].userId;
  }

  private async projectLeadMatch(
    orgId: string,
    projectId: string,
  ): Promise<Prisma.LeadWhereInput[]> {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, orgId },
      select: { name: true, marketing: true },
    });
    const match: Prisma.LeadWhereInput[] = [{ projectId }];
    const landingPageId =
      project?.marketing &&
      typeof (project.marketing as Record<string, unknown>).landingPageId ===
        'string'
        ? ((project.marketing as Record<string, unknown>).landingPageId as string)
        : null;
    if (landingPageId) {
      match.push({ landingPageId });
    }
    if (project?.name) {
      match.push({ data: { path: ['project'], equals: project.name } });
    }
    return match;
  }

  /**
   * Gate a single lead behind the same visibility rule `list()` uses — by
   * re-running the scope clauses as a real query rather than re-checking the
   * loaded row in memory, so the by-id path can never drift from the list
   * path. A lead the caller may not see 404s (same as a non-existent id).
   */
  private async assertCanAccessLead(
    orgId: string,
    leadId: string,
    actor: JwtPayload,
  ) {
    if (canSeeAllLeads(actor.roles)) return;
    const scope = await actorLeadOrClauses(this.prisma, orgId, actor.sub, actor.roles);
    const visible = await this.prisma.lead.count({
      where: { id: leadId, orgId, OR: scope },
    });
    if (visible === 0) {
      throw new NotFoundException('Lead not found');
    }
  }

  private async buildListWhere(
    orgId: string,
    actor: JwtPayload,
    query: ListLeadsQueryDto,
  ): Promise<Prisma.LeadWhereInput> {
    const and: Prisma.LeadWhereInput[] = [{ orgId }];

    if (query.projectId) {
      and.push({ OR: await this.projectLeadMatch(orgId, query.projectId) });
    }
    if (query.status) and.push({ status: query.status as never });
    if (query.source) and.push({ source: query.source });
    if (query.assignedToId) and.push({ assignedToId: query.assignedToId });
    if (query.temperature) {
      and.push(await this.temperatureLeadMatch(orgId, query.temperature));
    }
    // Billing v2: leads whose assignee is paused by the plan.
    if (query.needsReassign) {
      and.push({ assignedTo: { billingPausedAt: { not: null } } });
    }

    if (query.search) {
      const s = query.search.trim();
      if (s) {
        and.push({
          OR: [
            { formName: { contains: s, mode: 'insensitive' } },
            { source: { contains: s, mode: 'insensitive' } },
            { data: { path: ['fullName'], string_contains: s } },
            { data: { path: ['name'], string_contains: s } },
            { data: { path: ['Name'], string_contains: s } },
            { data: { path: ['Full Name'], string_contains: s } },
            { data: { path: ['phone'], string_contains: s } },
            { data: { path: ['Phone'], string_contains: s } },
            { data: { path: ['email'], string_contains: s } },
          ],
        });
      }
    }

    if (!canSeeAllLeads(actor.roles ?? [])) {
      and.push({ OR: await actorLeadOrClauses(this.prisma, orgId, actor.sub, actor.roles) });
    }

    return and.length === 1 ? { orgId } : { AND: and };
  }

  /**
   * Org-scoped list for the CRM/lead inbox. Admins see every lead in the org;
   * other roles are restricted to assigned leads or projects they manage/are on.
   */
  async list(orgId: string, actor: JwtPayload, query: ListLeadsQueryDto = {}) {
    const where = await this.buildListWhere(orgId, actor, query);
    const page = query.page ?? 1;
    const limit = Math.min(query.limit ?? 20, 100);
    const skip = (page - 1) * limit;

    const kpiWhere = query.status
      ? await this.buildListWhere(orgId, actor, { ...query, status: undefined })
      : where;

    const [leads, total, kpiTotal, unassigned, byStatus] = await Promise.all([
      this.prisma.lead.findMany({
        where,
        // Newest activity first: a known contact resubmitting a form bumps
        // lastSubmittedAt, so the updated lead rises to the top like a new one.
        orderBy: [{ lastSubmittedAt: 'desc' }, { createdAt: 'desc' }],
        skip,
        take: limit,
        include: {
          assignedTo: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
              billingPausedAt: true,
              userRoles: {
                select: { role: { select: { key: true, name: true } } },
                take: 1,
              },
            },
          },
          project: {
            select: { id: true, name: true },
          },
        },
      }),
      this.prisma.lead.count({ where }),
      this.prisma.lead.count({ where: kpiWhere }),
      this.prisma.lead.count({
        where: { AND: [kpiWhere, { assignedToId: null }] },
      }),
      this.prisma.lead.groupBy({
        by: ['status'],
        where: kpiWhere,
        _count: { _all: true },
      }),
    ]);
    // Billing v2: leads whose assignee is paused ("Needs reassigning").
    const needsReassign = await this.prisma.lead.count({
      where: {
        AND: [kpiWhere, { assignedTo: { billingPausedAt: { not: null } } }],
      },
    });

    const statusCount = (status: string) =>
      byStatus.find((row) => row.status === status)?._count._all ?? 0;

    const [teams, projectAgents, unitAgents, unitLabels, formAgents, embedNames, assigneeManagers, deletedSourceAgents] = await Promise.all([
      this.projectTeamsByProject(
        leads.filter((l) => !l.assignedToId).map((l) => l.projectId),
      ),
      this.projectAgentsByProject(
        orgId,
        leads.map((l) => l.projectId),
      ),
      this.standaloneUnitAgentsByUnit(
        orgId,
        leads.filter((l) => !l.projectId).map((l) => leadUnitId(l.data)),
      ),
      this.standaloneUnitLabels(
        orgId,
        leads.filter((l) => !l.projectId).map((l) => leadUnitId(l.data)),
      ),
      this.formAgentsByForm(
        orgId,
        leads.filter((l) => !l.projectId).map((l) => leadEmbedFormId(l.data)),
      ),
      this.embedProjectNamesByForm(
        orgId,
        leads.map((l) => leadEmbedFormId(l.data)),
      ),
      this.assigneeManagersByLead(orgId, leads),
      leads.some(isDeletedSourceLead)
        ? listDeletedSourceAssignees(this.prisma, orgId)
        : [],
    ]);

    return {
      data: leads.map((lead) => ({
        ...this.toListItem(lead),
        embedProjectName: this.embedProjectNameFor(lead, embedNames),
        standaloneUnit: this.standaloneUnitFor(lead, unitLabels),
        projectTeam: this.projectTeamFor(lead, teams),
        assigneeManager: assigneeManagers.get(lead.id) ?? null,
        // Its project / form was deleted: any active non-manager user. Once
        // moved to a standalone unit, a deleted project's lead has its team.
        assignableAgents:
          isDeletedSourceLead(lead) &&
          !(lead.deletedProjectName && this.standaloneUnitFor(lead, unitLabels))
          ? deletedSourceAgents
          : this.assignableAgentsFor(
              lead,
              projectAgents,
              unitAgents,
              formAgents,
            ),
      })),
      total,
      page,
      limit,
      stats: {
        total: kpiTotal,
        unassigned,
        new: statusCount('new'),
        followUp: statusCount('follow_up'),
        siteVisit: statusCount('site_visit'),
        won: statusCount('won'),
        needsReassign,
      },
    };
  }

  /**
   * Resubmission audit trail for the lead detail "Audit" panel: every repeat
   * public form submission (newest first) with the fields it changed, then the
   * first submission (the lead's creation). `updates` = number of repeats.
   * Same visibility gate as getById.
   */
  async getSubmissionHistory(orgId: string, leadId: string, actor: JwtPayload) {
    const lead = await this.prisma.lead.findFirst({
      where: { id: leadId, orgId },
      select: { id: true, createdAt: true, formName: true, source: true },
    });
    if (!lead) throw new NotFoundException('Lead not found');
    await this.assertCanAccessLead(orgId, leadId, actor);

    const rows = await this.prisma.leadSubmission.findMany({
      where: { leadId, orgId },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });

    return {
      updates: rows.length,
      entries: [
        ...rows.map((row) => ({
          id: row.id,
          kind: 'updated' as const,
          at: row.createdAt,
          formName: row.formName,
          source: row.source,
          changes: Array.isArray(row.changes) ? row.changes : [],
        })),
        {
          id: `created-${lead.id}`,
          kind: 'created' as const,
          at: lead.createdAt,
          formName: lead.formName,
          source: lead.source,
          changes: [],
        },
      ],
    };
  }

  /**
   * The caller has looked at the lead's Audit panel: remember how many
   * resubmissions they have now seen, so their red badge clears until the
   * next one. Per user — other team members keep their own badge.
   */
  async markAuditSeen(orgId: string, leadId: string, actor: JwtPayload) {
    const lead = await this.prisma.lead.findFirst({
      where: { id: leadId, orgId },
      select: { id: true, submissionCount: true },
    });
    if (!lead) throw new NotFoundException('Lead not found');
    await this.assertCanAccessLead(orgId, leadId, actor);

    const seenCount = Math.max(0, (lead.submissionCount ?? 1) - 1);
    await this.prisma.leadAuditView.upsert({
      where: { userId_leadId: { userId: actor.sub, leadId } },
      create: { userId: actor.sub, leadId, seenCount, seenAt: new Date() },
      update: { seenCount, seenAt: new Date() },
    });
    return { auditUnseen: 0 };
  }

  /**
   * The org's lead types (Settings > Lead configuration): saved tiers, else the
   * three built-ins (Hot / Warm / Cold) so telecallers always have options.
   */
  private async orgTemperatureTiers(orgId: string): Promise<LeadTemperatureTier[]> {
    try {
      const rules = await this.prisma.orgLeadTemperatureRule.findUnique({
        where: { orgId },
        select: { hotFrom: true, warmFrom: true, coldFrom: true, tiers: true },
      });
      return parseStoredTiers(rules?.tiers) ?? tiersFromLegacy(rules ?? null);
    } catch {
      return tiersFromLegacy(null);
    }
  }

  /**
   * Lead types a telecaller can pick (lead type dropdowns) and filter by
   * (Lead Center "All Lead Type"). Every configured option, in order.
   */
  async listTemperatureOptions(orgId: string) {
    const tiers = await this.orgTemperatureTiers(orgId);
    return tiers
      .map((t) => ({
        id: t.id,
        label: t.label,
        icon: t.icon,
        iconUrl: t.iconUrl,
        from: t.from,
        to: t.to,
      }));
  }

  /**
   * List filter for one lead type: the type the telecaller picked
   * (lead.temperature). NEW_LEAD_TYPE_FILTER = not picked yet.
   */
  private async temperatureLeadMatch(
    _orgId: string,
    tierId: string,
  ): Promise<Prisma.LeadWhereInput> {
    if (tierId === NEW_LEAD_TYPE_FILTER) {
      return { OR: [{ temperature: null }, { temperature: '' }] };
    }
    return { temperature: tierId };
  }

  /**
   * Temperature from the org's "Audit updates" rule (Settings > Project
   * Catalogs), shown beside the lead's own temperature — never written to it.
   * Null when no rule matches; never fails the lead page.
   */
  private async autoTemperatureFor(
    orgId: string,
    submissionCount: number | null | undefined,
  ): Promise<{
    autoTemperature: LeadTemperatureKey | null;
    autoTemperatureTier: { id: string; label: string; icon: string | null; iconUrl: string | null } | null;
  }> {
    const none = { autoTemperature: null, autoTemperatureTier: null };
    const updates = Math.max(0, (submissionCount ?? 1) - 1);
    if (updates === 0) return none;
    try {
      const rules = await this.prisma.orgLeadTemperatureRule.findUnique({
        where: { orgId },
        select: { hotFrom: true, warmFrom: true, coldFrom: true, tiers: true },
      });
      if (!rules) return none;
      const tiers = parseStoredTiers(rules.tiers) ?? tiersFromLegacy(rules);
      const tier = resolveTemperatureTier(updates, tiers);
      if (!tier) return none;
      const key = (['hot', 'warm', 'cold'] as const).find((k) => k === tier.id) ?? null;
      return {
        autoTemperature: key,
        autoTemperatureTier: {
          id: tier.id,
          label: tier.label,
          icon: tier.icon,
          iconUrl: tier.iconUrl,
        },
      };
    } catch {
      return none;
    }
  }

  /**
   * Resubmissions this user has not looked at yet (the Audit button badge).
   * Never fails the lead page: if the marker can't be read, every update
   * counts as unseen.
   */
  private async auditUnseenCount(
    leadId: string,
    userId: string,
    submissionCount: number | null | undefined,
  ): Promise<number> {
    const updates = Math.max(0, (submissionCount ?? 1) - 1);
    if (updates === 0) return 0;
    try {
      const view = await this.prisma.leadAuditView.findUnique({
        where: { userId_leadId: { userId, leadId } },
        select: { seenCount: true },
      });
      return Math.max(0, updates - (view?.seenCount ?? 0));
    } catch {
      return updates;
    }
  }

  async getById(orgId: string, leadId: string, actor: JwtPayload) {
    const lead = await this.prisma.lead.findFirst({
      where: { id: leadId, orgId },
      include: {
        assignedTo: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            userRoles: {
              select: { role: { select: { key: true, name: true } } },
              take: 1,
            },
          },
        },
        project: { select: { id: true, name: true } },
        activities: {
          orderBy: { createdAt: 'desc' },
          take: 50,
          select: {
            id: true,
            type: true,
            text: true,
            createdAt: true,
            agent: ACTOR_SELECT,
          },
        },
        callLogs: {
          orderBy: { createdAt: 'desc' },
          take: 20,
          select: {
            id: true,
            direction: true,
            outcome: true,
            durationSeconds: true,
            createdAt: true,
            agent: ACTOR_SELECT,
          },
        },
      },
    });
    if (!lead) throw new NotFoundException('Lead not found');
    await this.assertCanAccessLead(orgId, leadId, actor);

    const [teams, unitLabels, auditUnseen, autoTemperature, embedNames, assigneeManagers] = await Promise.all([
      this.projectTeamsByProject([lead.assignedToId ? null : lead.projectId]),
      this.standaloneUnitLabels(orgId, [lead.projectId ? null : leadUnitId(lead.data)]),
      this.auditUnseenCount(leadId, actor.sub, lead.submissionCount),
      this.autoTemperatureFor(orgId, lead.submissionCount),
      this.embedProjectNamesByForm(orgId, [leadEmbedFormId(lead.data)]),
      this.assigneeManagersByLead(orgId, [lead]),
    ]);

    return {
      ...this.toListItem(lead),
      embedProjectName: this.embedProjectNameFor(lead, embedNames),
      ...this.leadEditFields(lead),
      auditUnseen,
      ...autoTemperature,
      standaloneUnit: this.standaloneUnitFor(lead, unitLabels),
      projectTeam: this.projectTeamFor(lead, teams),
      assigneeManager: assigneeManagers.get(lead.id) ?? null,
      activities: lead.activities.map(toActivity),
      callLogs: lead.callLogs.map((call) => ({
        id: call.id,
        direction: call.direction,
        outcome: call.outcome,
        durationSeconds: call.durationSeconds,
        createdAt: call.createdAt,
        actor: toActor(call.agent ?? null),
      })),
      nextAction: lead.nextActionType
        ? {
            type: lead.nextActionType,
            scheduledAt: lead.nextActionAt,
            note: lead.nextActionNote,
            reminderAt: lead.reminderAt,
          }
        : null,
    };
  }

  /**
   * The structured CRM edit-form columns, shaped for the API. BigInt budgets
   * become plain numbers (rupee amounts are well within Number range).
   */
  private leadEditFields(lead: {
    altName: string | null;
    altPhone: string | null;
    whatsapp: string | null;
    city: string | null;
    budgetMin: bigint | null;
    budgetMax: bigint | null;
    configurations: string[];
    purpose: string | null;
    financing: string | null;
    loanStatus: string | null;
    timelineToBuy: string | null;
    preferredFloor: string | null;
    facing: string | null;
    parking: string | null;
    requirementNotes: string | null;
    campaign: string | null;
    medium?: string | null;
    campaignId?: string | null;
    adSet?: string | null;
    adSetId?: string | null;
    ad?: string | null;
    adId?: string | null;
    utmSource: string | null;
    utmMedium: string | null;
    utmCampaign: string | null;
    utmTerm?: string | null;
    utmContent?: string | null;
    landingPageUrl?: string | null;
    landingPage?: string | null;
    platform?: string | null;
    referrer?: string | null;
    firstTouchSource?: string | null;
    lastTouchSource?: string | null;
    fbclid?: string | null;
    gclid?: string | null;
    temperature: string | null;
    tags: string[];
    consentWhatsapp: boolean;
    consentCall: boolean;
    consentEmail: boolean;
  }) {
    return {
      altName: lead.altName,
      altPhone: lead.altPhone,
      whatsapp: lead.whatsapp,
      city: lead.city,
      budgetMin: lead.budgetMin == null ? null : Number(lead.budgetMin),
      budgetMax: lead.budgetMax == null ? null : Number(lead.budgetMax),
      configurations: lead.configurations,
      purpose: lead.purpose,
      financing: lead.financing,
      loanStatus: lead.loanStatus,
      timelineToBuy: lead.timelineToBuy,
      preferredFloor: lead.preferredFloor,
      facing: lead.facing,
      parking: lead.parking,
      requirementNotes: lead.requirementNotes,
      campaign: lead.campaign,
      medium: lead.medium ?? null,
      campaignId: lead.campaignId ?? null,
      adSet: lead.adSet ?? null,
      adSetId: lead.adSetId ?? null,
      ad: lead.ad ?? null,
      adId: lead.adId ?? null,
      utmSource: lead.utmSource,
      utmMedium: lead.utmMedium,
      utmCampaign: lead.utmCampaign,
      utmTerm: lead.utmTerm ?? null,
      utmContent: lead.utmContent ?? null,
      landingPageUrl: lead.landingPageUrl ?? null,
      landingPage: lead.landingPage ?? null,
      platform: lead.platform ?? null,
      referrer: lead.referrer ?? null,
      firstTouchSource: lead.firstTouchSource ?? null,
      lastTouchSource: lead.lastTouchSource ?? null,
      fbclid: lead.fbclid ?? null,
      gclid: lead.gclid ?? null,
      temperature: lead.temperature,
      tags: lead.tags,
      consentWhatsapp: lead.consentWhatsapp,
      consentCall: lead.consentCall,
      consentEmail: lead.consentEmail,
    };
  }

  /**
   * Full lead edit form (lead edit page). Writes the structured columns and
   * merges contact name/phone/email back into the capture `data` blob. Pipeline
   * `status` is intentionally not handled here — it keeps its note-required path
   * in `assign`. An activity entry is written, attributed to the editor, so the
   * change shows up (correctly attributed) on the timeline.
   */
  async update(
    orgId: string,
    leadId: string,
    actor: JwtPayload,
    dto: UpdateLeadDto,
  ) {
    const existing = await this.prisma.lead.findFirst({
      where: { id: leadId, orgId },
    });
    if (!existing) throw new NotFoundException('Lead not found');
    await this.assertCanAccessLead(orgId, leadId, actor);

    if (dto.projectId) {
      const project = await this.prisma.project.findFirst({
        where: { id: dto.projectId, orgId },
        select: { id: true },
      });
      if (!project) throw new NotFoundException('Project not found');
    }

    if (dto.unitId) {
      if (dto.projectId) {
        throw new BadRequestException(
          'Select a project or a standalone unit, not both',
        );
      }
      const unit = await this.prisma.unit.findFirst({
        where: { id: dto.unitId, orgId, projectId: null },
        select: { id: true },
      });
      if (!unit) throw new NotFoundException('Standalone unit not found');
      // A standalone unit replaces whatever project the lead had.
      dto.projectId = null;
    }

    let assignee: {
      id: string;
      firstName: string | null;
      lastName: string | null;
      email: string;
    } | null = null;
    if (dto.assignedToId != null) {
      assignee = await this.prisma.user.findFirst({
        where: { id: dto.assignedToId, orgId },
        select: { id: true, firstName: true, lastName: true, email: true },
      });
      if (!assignee) {
        throw new NotFoundException('Assignee not found in this organisation');
      }
    }

    // Merge contact fields into the raw capture blob without disturbing other
    // submitted values.
    const currentData =
      existing.data && typeof existing.data === 'object'
        ? (existing.data as Record<string, unknown>)
        : {};
    let data = currentData;
    if (dto.contact) {
      const merged = { ...currentData };
      if (dto.contact.fullName !== undefined) {
        merged.fullName = dto.contact.fullName;
        merged.name = dto.contact.fullName;
      }
      if (dto.contact.phone !== undefined) {
        merged.phone = dto.contact.phone;
        merged.phoneNumber = dto.contact.phone;
      }
      if (dto.contact.email !== undefined) merged.email = dto.contact.email;
      data = normalizeLeadData(merged);
    }
    if (dto.unitId !== undefined) data = withLeadUnitId(data, dto.unitId);

    // "Sent" = present with a value (null clears). Not just an own property:
    // with target ES2022+ class fields, the DTO instance owns every declared
    // field as `undefined` even when the client left it out — treating those
    // as sent wiped every other column on a partial PATCH ({ temperature }).
    const has = <K extends keyof UpdateLeadDto>(key: K): boolean =>
      Object.prototype.hasOwnProperty.call(dto, key) === true &&
      dto[key] !== undefined;
    const bignum = (v: number | null | undefined) =>
      v == null ? null : BigInt(Math.trunc(v));

    // When the project is set or cleared and the caller did not explicitly
    // pick an assignee, default to the project's manager — else the org admin
    // — so the lead is never left dangling as "Unassigned" after a project
    // change. Clearing the project (null) falls back to the org admin.
    if (has('projectId') && dto.assignedToId == null) {
      dto.assignedToId = await this.resolveDefaultAssigneeId(
        orgId,
        dto.projectId ?? null,
        leadUnitId(data),
      );
      // Named in the timeline entry below.
      if (dto.assignedToId && dto.assignedToId !== existing.assignedToId) {
        assignee = await this.prisma.user.findFirst({
          where: { id: dto.assignedToId, orgId },
          select: { id: true, firstName: true, lastName: true, email: true },
        });
      }
    }

    const updated = await this.prisma.lead.update({
      where: { id: leadId },
      data: {
        ...(dto.contact || has('unitId')
          ? { data: data as Prisma.InputJsonValue }
          : {}),
        ...(has('altName') ? { altName: dto.altName ?? null } : {}),
        ...(has('altPhone') ? { altPhone: dto.altPhone ?? null } : {}),
        ...(has('whatsapp') ? { whatsapp: dto.whatsapp ?? null } : {}),
        ...(has('city') ? { city: dto.city ?? null } : {}),
        ...(has('tags') ? { tags: dto.tags ?? [] } : {}),
        ...(has('configurations')
          ? { configurations: dto.configurations ?? [] }
          : {}),
        ...(has('budgetMin') ? { budgetMin: bignum(dto.budgetMin) } : {}),
        ...(has('budgetMax') ? { budgetMax: bignum(dto.budgetMax) } : {}),
        ...(has('purpose') ? { purpose: dto.purpose ?? null } : {}),
        ...(has('financing') ? { financing: dto.financing ?? null } : {}),
        ...(has('loanStatus') ? { loanStatus: dto.loanStatus ?? null } : {}),
        ...(has('timelineToBuy')
          ? { timelineToBuy: dto.timelineToBuy ?? null }
          : {}),
        ...(has('preferredFloor')
          ? { preferredFloor: dto.preferredFloor ?? null }
          : {}),
        ...(has('facing') ? { facing: dto.facing ?? null } : {}),
        ...(has('parking') ? { parking: dto.parking ?? null } : {}),
        ...(has('requirementNotes')
          ? { requirementNotes: dto.requirementNotes ?? null }
          : {}),
        ...(has('projectId') ? { projectId: dto.projectId ?? null } : {}),
        ...(has('source') ? { source: dto.source ?? null } : {}),
        ...(has('campaign') ? { campaign: dto.campaign ?? null } : {}),
        ...(has('medium') ? { medium: dto.medium ?? null } : {}),
        ...(has('campaignId') ? { campaignId: dto.campaignId ?? null } : {}),
        ...(has('adSet') ? { adSet: dto.adSet ?? null } : {}),
        ...(has('adSetId') ? { adSetId: dto.adSetId ?? null } : {}),
        ...(has('ad') ? { ad: dto.ad ?? null } : {}),
        ...(has('adId') ? { adId: dto.adId ?? null } : {}),
        ...(has('utmSource') ? { utmSource: dto.utmSource ?? null } : {}),
        ...(has('utmMedium') ? { utmMedium: dto.utmMedium ?? null } : {}),
        ...(has('utmCampaign') ? { utmCampaign: dto.utmCampaign ?? null } : {}),
        ...(has('utmTerm') ? { utmTerm: dto.utmTerm ?? null } : {}),
        ...(has('utmContent') ? { utmContent: dto.utmContent ?? null } : {}),
        ...(has('landingPageUrl')
          ? { landingPageUrl: dto.landingPageUrl ?? null }
          : {}),
        ...(has('fbclid') ? { fbclid: dto.fbclid ?? null } : {}),
        ...(has('gclid') ? { gclid: dto.gclid ?? null } : {}),
        ...(has('temperature') ? { temperature: dto.temperature ?? null } : {}),
        ...(has('assignedToId')
          ? { assignedToId: dto.assignedToId ?? null }
          : {}),
        ...(has('consentWhatsapp')
          ? { consentWhatsapp: dto.consentWhatsapp ?? false }
          : {}),
        ...(has('consentCall')
          ? { consentCall: dto.consentCall ?? false }
          : {}),
        ...(has('consentEmail')
          ? { consentEmail: dto.consentEmail ?? false }
          : {}),
      },
    });

    // One timeline entry for the edit, plus a distinct assignment line when the
    // owner actually changed (mirrors `assign`'s wording).
    const parts: string[] = [];
    if (
      has('assignedToId') &&
      (dto.assignedToId ?? null) !== existing.assignedToId
    ) {
      const name = assignee
        ? [assignee.firstName, assignee.lastName].filter(Boolean).join(' ') ||
          assignee.email
        : 'Unassigned';
      parts.push(`${ASSIGNED_EVENT_PREFIX}${name}`);
    }
    if (
      has('temperature') &&
      (dto.temperature || null) !== (existing.temperature || null)
    ) {
      const next = dto.temperature || null;
      const label = next
        ? (await this.orgTemperatureTiers(orgId)).find((t) => t.id === next)?.label ?? next
        : 'New';
      parts.push(`Lead type set to ${label}`);
    }
    const onlyType = (Object.keys(dto) as Array<keyof UpdateLeadDto>).every(
      (k) => k === 'temperature' || !has(k),
    );
    if (!onlyType || parts.length === 0) parts.push('Lead details updated');
    await this.prisma.activityEvent.create({
      data: {
        orgId,
        agentId: actor.sub,
        leadId,
        type: 'status_updated',
        text: parts.join(' · '),
      },
    });

    return this.getById(orgId, updated.id, actor);
  }

  async addNote(
    orgId: string,
    leadId: string,
    actor: JwtPayload,
    dto: CreateLeadNoteDto,
  ) {
    await this.getById(orgId, leadId, actor);
    const text = dto.text.trim();
    if (!text) throw new BadRequestException('Note cannot be empty');
    const activity = await this.prisma.activityEvent.create({
      data: { orgId, agentId: actor.sub, leadId, type: 'note_added', text },
      select: {
        id: true,
        type: true,
        text: true,
        createdAt: true,
        agent: ACTOR_SELECT,
      },
    });
    return toActivity(activity);
  }

  async updateNextAction(
    orgId: string,
    leadId: string,
    actor: JwtPayload,
    dto: UpdateLeadNextActionDto,
  ) {
    await this.getById(orgId, leadId, actor);
    const current = await this.prisma.lead.findFirst({
      where: { id: leadId, orgId },
      select: { nextActionAt: true },
    });
    const scheduledAt = new Date(dto.scheduledAt);
    const reminderAt = dto.reminderAt ? new Date(dto.reminderAt) : null;
    if (Number.isNaN(scheduledAt.getTime()) || (reminderAt && Number.isNaN(reminderAt.getTime()))) {
      throw new BadRequestException('Invalid action or reminder date');
    }
    const updated = await this.prisma.lead.update({
      where: { id: leadId },
      data: {
        nextActionType: dto.actionType,
        nextActionAt: scheduledAt,
        nextActionNote: dto.note?.trim() || null,
        reminderAt,
      },
      select: { nextActionType: true, nextActionAt: true, nextActionNote: true, reminderAt: true },
    });
    const kind = dto.actionType === 'site_visit' ? 'Site visit' : 'Follow-up';
    const verb = current?.nextActionAt ? 'updated' : 'scheduled';
    const note = dto.note?.trim();
    const activity = await this.prisma.activityEvent.create({
      data: {
        orgId,
        agentId: actor.sub,
        leadId,
        type: dto.actionType === 'site_visit' ? 'site_visit_booked' : 'status_updated',
        text: `Next action ${verb}: ${kind} on ${scheduledAt.toLocaleString('en-IN')}${note ? ` — ${note}` : ''}${reminderAt ? ` · reminder ${reminderAt.toLocaleString('en-IN')}` : ''}`,
      },
      select: {
        id: true,
        type: true,
        text: true,
        createdAt: true,
        agent: ACTOR_SELECT,
      },
    });

    return {
      type: updated.nextActionType,
      scheduledAt: updated.nextActionAt,
      note: updated.nextActionNote,
      reminderAt: updated.reminderAt,
      activity: toActivity(activity),
    };
  }

  /**
   * (Re)assign a lead to an org member and optionally move its CRM stage.
   * Caller must already be able to see the lead.
   */
  async assign(orgId: string, leadId: string, dto: AssignLeadDto, actor: JwtPayload) {
    const lead = await this.prisma.lead.findFirst({
      where: { id: leadId, orgId },
    });
    if (!lead) {
      throw new NotFoundException('Lead not found');
    }
    await this.assertCanAccessLead(orgId, leadId, actor);

    if (dto.assignedToId != null) {
      const assignee = await this.prisma.user.findFirst({
        where: { id: dto.assignedToId, orgId },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          billingPausedAt: true,
        },
      });
      if (!assignee) {
        throw new NotFoundException('Assignee not found in this organisation');
      }
      if (assignee.billingPausedAt) throw planLockedError('user_paused');
    }

    if (dto.status && dto.status !== lead.status && !dto.note?.trim()) {
      throw new BadRequestException('A note is required when changing pipeline status');
    }

    const updated = await this.prisma.lead.update({
      where: { id: leadId },
      data: {
        assignedToId: dto.assignedToId ?? null,
        ...(dto.status ? { status: dto.status as never } : {}),
      },
      include: {
        assignedTo: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            userRoles: {
              select: { role: { select: { key: true, name: true } } },
              take: 1,
            },
          },
        },
        project: { select: { id: true, name: true } },
      },
    });

    const assigneeName = updated.assignedTo
      ? [updated.assignedTo.firstName, updated.assignedTo.lastName]
          .filter(Boolean)
          .join(' ') || updated.assignedTo.email
      : 'Unassigned';
    const parts: string[] = [];
    if (lead.assignedToId !== updated.assignedToId) {
      parts.push(`${ASSIGNED_EVENT_PREFIX}${assigneeName}`);
    }
    if (dto.status && dto.status !== lead.status) {
      parts.push(
        `Status changed from ${lead.status.replaceAll('_', ' ')} to ${dto.status.replaceAll('_', ' ')} — ${dto.note!.trim()}`,
      );
    }
    let activity: ReturnType<typeof toActivity> | null = null;
    if (parts.length > 0) {
      const row = await this.prisma.activityEvent.create({
        data: {
          orgId,
          agentId: actor.sub,
          leadId,
          type: 'status_updated',
          text: parts.join(' · '),
        },
        select: {
          id: true,
          type: true,
          text: true,
          createdAt: true,
          agent: ACTOR_SELECT,
        },
      });
      activity = toActivity(row);
    }

    // The Agent's Manager for the new assignee, so Lead Center's row updates.
    const assigneeManagers = await this.assigneeManagersByLead(orgId, [updated]);
    return {
      ...this.toListItem(updated),
      assigneeManager: assigneeManagers.get(updated.id) ?? null,
      activity,
    };
  }

  /**
   * Org members eligible to hold a lead — one shared rule (permission-based)
   * used by this picker and the project Sales Agent picker alike. See
   * listLeadAssignableUsers.
   */
  async listAssignableUsers(orgId: string) {
    const data = await listLeadAssignableUsers(this.prisma, orgId);
    return { data, total: data.length };
  }

  /**
   * Sales-agent roster for a set of projects. Used to show "Project team" on a
   * lead that has a project but no individual assignee — those agents can all
   * see it, nobody owns it. Purely derived, never written to Lead.assignedToId.
   */
  private async projectTeamsByProject(
    projectIds: Array<string | null | undefined>,
  ): Promise<Map<string, { count: number; names: string[] }>> {
    const map = new Map<string, { count: number; names: string[] }>();
    const ids = [...new Set(projectIds.filter((id): id is string => !!id))];
    if (ids.length === 0) return map;
    const rows = await this.prisma.projectSalesAgent.findMany({
      where: { projectId: { in: ids } },
      select: {
        projectId: true,
        user: { select: { firstName: true, lastName: true, email: true } },
      },
      orderBy: { assignedAt: 'asc' },
    });
    for (const row of rows) {
      const name =
        [row.user.firstName, row.user.lastName].filter(Boolean).join(' ') ||
        row.user.email;
      const entry = map.get(row.projectId) ?? { count: 0, names: [] };
      entry.count += 1;
      entry.names.push(name);
      map.set(row.projectId, entry);
    }
    return map;
  }

  /**
   * Active sales agents per project — the people a project lead can be
   * assigned to from the CRM list. Leads without a project aren't looked up
   * here; they fall back to the org-wide assignable list.
   */
  private async projectAgentsByProject(
    orgId: string,
    projectIds: Array<string | null | undefined>,
  ): Promise<Map<string, AssigneeOption[]>> {
    const map = new Map<string, AssigneeOption[]>();
    const ids = [...new Set(projectIds.filter((id): id is string => !!id))];
    if (ids.length === 0) return map;
    const rows = await this.prisma.projectSalesAgent.findMany({
      where: {
        projectId: { in: ids },
        user: { orgId, status: 'active', billingPausedAt: null },
      },
      select: {
        projectId: true,
        user: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            ...ASSIGNEE_ROLE_SELECT,
          },
        },
      },
      orderBy: { assignedAt: 'asc' },
    });
    for (const id of ids) map.set(id, []);
    for (const row of rows) {
      map.get(row.projectId)?.push({
        id: row.user.id,
        name:
          [row.user.firstName, row.user.lastName].filter(Boolean).join(' ') ||
          row.user.email,
        role: assigneeRole(row.user.userRoles),
      });
    }
    return map;
  }

  /**
   * A standalone unit's own team (UnitSalesAgent), for leads on units with no
   * project. Units with nobody on the team are left out of the map.
   */
  /** Display labels ("Villas · C-209") for standalone units, by unit id. */
  private async standaloneUnitLabels(
    orgId: string,
    unitIds: Array<string | null>,
  ): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    const ids = [...new Set(unitIds.filter((id): id is string => !!id))];
    if (ids.length === 0) return map;
    const units = await this.prisma.unit.findMany({
      where: { id: { in: ids }, orgId, projectId: null },
      select: { id: true, unitNo: true, configuration: true },
    });
    for (const u of units) {
      map.set(u.id, [u.configuration, u.unitNo].filter(Boolean).join(' · '));
    }
    return map;
  }

  private standaloneUnitFor(
    lead: { projectId: string | null; data: unknown },
    labels: Map<string, string>,
  ): { id: string; label: string } | null {
    if (lead.projectId) return null;
    const unitId = leadUnitId(lead.data);
    const label = unitId ? labels.get(unitId) : undefined;
    return unitId && label ? { id: unitId, label } : null;
  }

  private async standaloneUnitAgentsByUnit(
    orgId: string,
    unitIds: Array<string | null>,
  ): Promise<Map<string, AssigneeOption[]>> {
    const map = new Map<string, AssigneeOption[]>();
    const ids = [...new Set(unitIds.filter((id): id is string => !!id))];
    if (ids.length === 0) return map;
    // Every standalone unit starts with an empty team, as a project with no
    // sales agents does: its leads' dropdown shows only the current assignee
    // (never the org-wide list) once all agents are removed.
    const units = await this.prisma.unit.findMany({
      where: { id: { in: ids }, orgId, projectId: null },
      select: { id: true },
    });
    for (const u of units ?? []) map.set(u.id, []);
    const rows = await this.prisma.unitSalesAgent.findMany({
      where: {
        unitId: { in: ids },
        unit: { orgId, projectId: null },
        user: { orgId, status: 'active', billingPausedAt: null },
      },
      select: {
        unitId: true,
        user: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            ...ASSIGNEE_ROLE_SELECT,
          },
        },
      },
      orderBy: { assignedAt: 'asc' },
    });
    for (const row of rows) {
      const list = map.get(row.unitId) ?? [];
      list.push({
        id: row.user.id,
        name:
          [row.user.firstName, row.user.lastName].filter(Boolean).join(' ') ||
          row.user.email,
        role: assigneeRole(row.user.userRoles),
      });
      map.set(row.unitId, list);
    }
    return map;
  }

  /**
   * Who a lead can be assigned to from the CRM list: its project's sales
   * agents, or a standalone unit's team. Null means "no restriction" — the
   * client offers the org-wide assignable list (no project, or a standalone
   * unit with nobody on its team).
   */
  private assignableAgentsFor(
    lead: { projectId?: string | null; data: unknown },
    projectAgents: Map<string, AssigneeOption[]>,
    unitAgents: Map<string, AssigneeOption[]>,
    formAgents: Map<string, AssigneeOption[]> = new Map(),
  ): AssigneeOption[] | null {
    if (lead.projectId) return projectAgents.get(lead.projectId) ?? [];
    // External embed-form lead: the form's Agents, when it has any.
    const formId = leadEmbedFormId(lead.data);
    const agents = formId ? formAgents.get(formId) : undefined;
    if (agents && agents.length > 0) return agents;
    // Standalone unit: its team; an empty list when it has no agents (as a
    // project with none), so the dropdown shows only the current assignee.
    const unitId = leadUnitId(lead.data);
    const unitTeam = unitId ? unitAgents.get(unitId) : undefined;
    if (unitTeam) return unitTeam;
    // A form with no Agents: likewise only the current assignee.
    if (agents) return [];
    // No project, unit or form (a manual lead): the org-wide list.
    return null;
  }

  /** `projectTeam` for one lead, or null when it has an owner / no project. */
  private projectTeamFor(
    lead: { assignedToId?: string | null; projectId?: string | null },
    teams: Map<string, { count: number; names: string[] }>,
  ): { count: number; names: string[] } | null {
    if (lead.assignedToId || !lead.projectId) return null;
    return teams.get(lead.projectId) ?? null;
  }

  private toListItem(lead: {
    id: string;
    orgId: string;
    landingPageId?: string | null;
    projectId?: string | null;
    project?: { id: string; name: string } | null;
    formName: string | null;
    embedProjectName: string | null;
    deletedProjectName?: string | null;
    deletedFormName?: string | null;
    deletedSourceIsUnit?: boolean;
    source: string | null;
    platform?: string | null;
    medium?: string | null;
    campaign?: string | null;
    campaignId?: string | null;
    adSet?: string | null;
    ad?: string | null;
    utmSource?: string | null;
    utmMedium?: string | null;
    utmCampaign?: string | null;
    landingPageUrl?: string | null;
    referrer?: string | null;
    data: unknown;
    status: string;
    assignedTo?: {
      id: string;
      firstName: string | null;
      lastName: string | null;
      email: string;
      billingPausedAt?: Date | null;
      userRoles?: Array<{ role: { key: string; name: string } }>;
    } | null;
    createdAt: Date;
    submissionCount?: number | null;
    lastSubmittedAt?: Date | null;
    temperature?: string | null;
  }) {
    const data =
      lead.data && typeof lead.data === 'object' && !Array.isArray(lead.data)
        ? normalizeLeadData(lead.data as Record<string, unknown>)
        : lead.data;
    const externalEmbed = isExternalEmbedLead(data, lead.landingPageUrl);

    return {
      id: lead.id,
      orgId: lead.orgId,
      landingPageId: lead.landingPageId ?? null,
      projectId: lead.projectId ?? null,
      project: lead.project ?? null,
      formName: lead.formName,
      embedProjectName: lead.embedProjectName ?? null,
      // Only while the lead has no project of its own.
      deletedProjectName: lead.projectId ? null : (lead.deletedProjectName ?? null),
      deletedFormName: lead.projectId ? null : (lead.deletedFormName ?? null),
      deletedSourceIsUnit: !lead.projectId && !!lead.deletedSourceIsUnit,
      source: lead.source,
      platform: lead.platform ?? null,
      medium: lead.medium ?? null,
      campaign: lead.campaign ?? null,
      campaignId: lead.campaignId ?? null,
      adSet: lead.adSet ?? null,
      ad: lead.ad ?? null,
      utmSource: lead.utmSource ?? null,
      utmMedium: lead.utmMedium ?? null,
      utmCampaign: lead.utmCampaign ?? null,
      landingPageUrl: lead.landingPageUrl ?? null,
      externalEmbed,
      externalPage: externalEmbed
        ? externalEmbedPage(data, lead.referrer)
        : null,
      data,
      status: lead.status,
      assignedTo: lead.assignedTo
        ? {
            id: lead.assignedTo.id,
            name:
              [lead.assignedTo.firstName, lead.assignedTo.lastName]
                .filter(Boolean)
                .join(' ') || lead.assignedTo.email,
            role: lead.assignedTo.userRoles?.[0]?.role ?? null,
            // Billing v2: the assignee is paused — the lead needs reassigning.
            ...(lead.assignedTo.billingPausedAt ? { paused: true } : {}),
          }
        : null,
      createdAt: lead.createdAt,
      // Public form submissions so far (1 = never resubmitted) and when the
      // latest one landed.
      submissionCount: lead.submissionCount ?? 1,
      lastSubmittedAt: lead.lastSubmittedAt ?? lead.createdAt,
      // Lead type (Settings > Lead configuration option id) the telecaller
      // picked; null = "New" (not picked yet).
      temperature: lead.temperature ?? null,
    };
  }
}
