import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../database/prisma.service';
import { MANAGER_ROLE_KEYS } from './form-assignment.util';

/** How a reassignment's timeline entry starts (LeadsService assign / update). */
export const ASSIGNED_EVENT_PREFIX = 'Assigned to ';

// NOTE: this is a hard-coded role-key check. A custom role that an org grants
// org-wide lead access to will NOT be recognised here — it only matches the
// built-in `super_admin` / `admin` keys. If that ever needs to work, this has
// to resolve effective `crm` permissions (see computeEffectivePermissions in
// permissions.util.ts) instead of matching keys.
export function canSeeAllLeads(roles: string[] | undefined): boolean {
  const keys = roles ?? [];
  return (
    keys.includes('super_admin') ||
    keys.includes('admin') ||
    keys.includes('organisation_admin') ||
    keys.includes('org_admin') ||
    keys.includes('owner')
  );
}

function landingPageIdOf(
  marketing: Prisma.JsonValue | null | undefined,
): string | null {
  const id = (marketing as Record<string, unknown> | null | undefined)
    ?.landingPageId;
  return typeof id === 'string' && id.length > 0 ? id : null;
}

/** A lead captured by an external form or about a standalone unit. */
export function hasLeadSource(data: Prisma.JsonValue | null | undefined): boolean {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  const d = data as Record<string, unknown>;
  return (
    (typeof d.embedFormId === 'string' && d.embedFormId.length > 0) ||
    (typeof d.unitId === 'string' && d.unitId.length > 0)
  );
}

/**
 * A deleted project's leads belong to the org admin: a new project reusing
 * its name or landing page, or the external form they came through, must not
 * bring them into its manager's Lead Center. (The marker stays when the lead is
 * linked to another project, whose manager sees it through its projectId.)
 */
const NOT_LEFT_BY_DELETED_PROJECT = { deletedProjectName: null };

/**
 * The OR clauses that define which leads a non-admin user may see.
 *
 * Two tiers of project-derived visibility:
 *   - Projects the user MANAGES (`project.managerId`)  → every lead on the
 *     project, assigned or not.
 *   - Projects the user is a SALES AGENT on (`project_sales_agents`) → only
 *     leads with NO individual assignee. An explicit `assignedToId` on a lead
 *     overrides project-level visibility, so once a lead is assigned to someone
 *     else the project's other agents no longer see it.
 *
 * Plus the user's own directly-assigned leads, always.
 *
 * Nothing is materialised onto `Lead.assignedToId` — adding or removing a
 * project agent takes effect immediately across that project's unassigned
 * leads because visibility is resolved here at query time.
 */
export async function actorLeadOrClauses(
  prisma: Pick<PrismaService, 'project' | 'projectSalesAgent'> &
    Partial<Pick<PrismaService, 'unit' | 'leadForm' | 'activityEvent'>>,
  orgId: string,
  actorId: string,
  /** The actor's role keys. A Manager also keeps the leads they handed off. */
  roles?: string[],
): Promise<Prisma.LeadWhereInput[]> {
  const [managed, salesLinks] = await Promise.all([
    prisma.project.findMany({
      where: { orgId, managerId: actorId },
      select: { id: true, name: true, marketing: true },
    }),
    prisma.projectSalesAgent.findMany({
      where: { userId: actorId, project: { orgId } },
      select: {
        projectId: true,
        project: { select: { name: true, marketing: true } },
      },
    }),
  ]);

  const managedProjectIds = managed.map((p) => p.id);
  const managedLandingPageIds = managed
    .map((p) => landingPageIdOf(p.marketing))
    .filter((id): id is string => id !== null);
  const managedProjectNames = managed
    .map((p) => p.name)
    .filter((n): n is string => typeof n === 'string' && n.length > 0);

  const salesProjectIds = salesLinks.map((l) => l.projectId);
  const salesLandingPageIds = salesLinks
    .map((l) => landingPageIdOf(l.project?.marketing))
    .filter((id): id is string => id !== null);
  const salesProjectNames = salesLinks
    .map((l) => l.project?.name)
    .filter((n): n is string => typeof n === 'string' && n.length > 0);

  const orClauses: Prisma.LeadWhereInput[] = [
    { assignedToId: actorId },
  ];

  // Managed projects — everything.
  if (managedProjectIds.length > 0) {
    orClauses.push({ projectId: { in: managedProjectIds } });
  }
  if (managedLandingPageIds.length > 0) {
    orClauses.push({
      landingPageId: { in: managedLandingPageIds },
      ...NOT_LEFT_BY_DELETED_PROJECT,
    });
  }
  for (const name of managedProjectNames) {
    orClauses.push({
      data: { path: ['project'], equals: name },
      ...NOT_LEFT_BY_DELETED_PROJECT,
    });
  }

  // Sales-agent projects — only leads with no individual assignee.
  if (salesProjectIds.length > 0) {
    orClauses.push({ assignedToId: null, projectId: { in: salesProjectIds } });
  }
  if (salesLandingPageIds.length > 0) {
    orClauses.push({
      assignedToId: null,
      landingPageId: { in: salesLandingPageIds },
    });
  }
  for (const name of salesProjectNames) {
    orClauses.push({
      assignedToId: null,
      data: { path: ['project'], equals: name },
    });
  }

  // Standalone units and external (Form Builder) forms the user manages:
  // every lead on them, as for a managed project. Resolved at query time, so
  // when a unit / form gets another Manager (or none) the old Manager stops
  // seeing its leads at once and the new one sees all of them.
  const [managedUnits, managedForms] = await Promise.all([
    prisma.unit?.findMany
      ? prisma.unit.findMany({
          where: { orgId, projectId: null, managerId: actorId },
          select: { id: true },
        })
      : Promise.resolve([] as { id: string }[]),
    prisma.leadForm?.findMany
      ? prisma.leadForm.findMany({
          where: {
            orgId,
            content: { path: ['assignment', 'managerId'], equals: actorId },
          },
          select: { id: true },
        })
      : Promise.resolve([] as { id: string }[]),
  ]);
  for (const u of managedUnits ?? []) {
    orClauses.push({ projectId: null, data: { path: ['unitId'], equals: u.id } });
  }
  for (const f of managedForms ?? []) {
    orClauses.push({
      projectId: null,
      data: { path: ['embedFormId'], equals: f.id },
      ...NOT_LEFT_BY_DELETED_PROJECT,
    });
  }

  // A Manager who hands a lead to an agent keeps it, but only a lead with no
  // project / unit / form behind it (a manual lead). A lead that has one is
  // visible to whoever manages that project / unit / form NOW (clauses
  // above), so once the Manager is removed from it, or it moves to another
  // Manager, its leads (old and new, handed-off ones included) leave the old
  // Manager's Lead Center. Both reassign paths log "Assigned to …".
  if (
    prisma.activityEvent?.findMany &&
    roles?.some((r) => (MANAGER_ROLE_KEYS as readonly string[]).includes(r))
  ) {
    const handedOff = await prisma.activityEvent.findMany({
      where: {
        orgId,
        agentId: actorId,
        leadId: { not: null },
        text: { startsWith: ASSIGNED_EVENT_PREFIX },
      },
      distinct: ['leadId'],
      select: {
        lead: {
          select: {
            id: true,
            projectId: true,
            landingPageId: true,
            data: true,
            deletedProjectName: true,
          },
        },
      },
    });
    const manualLeadIds = (handedOff ?? [])
      .map((e) => e.lead)
      .filter(
        (l): l is NonNullable<typeof l> =>
          !!l &&
          !l.projectId &&
          !l.landingPageId &&
          // A deleted project's lead has no project either, but isn't manual.
          !l.deletedProjectName &&
          !hasLeadSource(l.data),
      )
      .map((l) => l.id);
    if (manualLeadIds.length > 0) {
      orClauses.push({ id: { in: manualLeadIds } });
    }
  }

  return orClauses;
}
