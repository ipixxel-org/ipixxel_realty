// Leads left behind when their project, standalone unit or Form Builder form
// is deleted.
//
// Only the owner changes: every such lead (won, follow-up, … alike) goes to
// the org admin, and remembers the deleted name. Its status, lead type
// (temperature), next action, notes and history are never touched.

import type { Prisma } from '@prisma/client';
import { EXCLUDED_ROLE_KEYS } from './lead-assignee.util';
import { ASSIGNED_EVENT_PREFIX } from './lead-scope.util';

// Keeps each statement well under Postgres' bind-parameter limit.
const BATCH = 1000;

/** Interactive-transaction limits for a delete that may move many leads. */
export const DELETE_TX_OPTIONS = { maxWait: 10_000, timeout: 60_000 };

export interface DeletedLeadMarker {
  /** The deleted project's name, or the deleted standalone unit's label. */
  deletedProjectName?: string | null;
  /** Whether deletedProjectName is a standalone unit's. */
  deletedSourceIsUnit?: boolean;
  deletedFormName?: string | null;
}

/**
 * Whether the lead's project / form is gone, so nobody's team owns it. A lead
 * since linked to another project follows that project instead.
 */
export function isDeletedSourceLead(
  lead: DeletedLeadMarker & { projectId?: string | null },
): boolean {
  return !lead.projectId && !!(lead.deletedProjectName || lead.deletedFormName);
}

/**
 * Moves the leads to the org's first active admin (the default owner of new
 * leads), marks them, and logs it on each timeline. Runs in the caller's
 * transaction, BEFORE the project / form row is deleted. With no active admin
 * the leads keep their assignee.
 */
export async function moveLeadsToOrgAdminTx(
  tx: Prisma.TransactionClient,
  args: {
    orgId: string;
    leads: Array<{ id: string; assignedToId: string | null }>;
    mark: DeletedLeadMarker;
    /** Timeline text: 'Project "Saritha" deleted'. */
    reason: string;
    actorId?: string;
  },
): Promise<void> {
  const { orgId, leads, mark, reason, actorId } = args;
  if (leads.length === 0) return;
  const admin = await tx.user.findFirst({
    where: {
      orgId,
      status: 'active',
      userRoles: { some: { role: { key: 'admin' } } },
    },
    orderBy: { createdAt: 'asc' },
    select: { id: true, firstName: true, lastName: true, email: true },
  });
  const adminName = admin
    ? [admin.firstName, admin.lastName].filter(Boolean).join(' ') || admin.email
    : null;

  for (let i = 0; i < leads.length; i += BATCH) {
    const batch = leads.slice(i, i + BATCH);
    await tx.lead.updateMany({
      where: { orgId, id: { in: batch.map((l) => l.id) } },
      data: { ...mark, ...(admin ? { assignedToId: admin.id } : {}) },
    });
    await tx.activityEvent.createMany({
      data: batch.map((l) => ({
        orgId,
        agentId: actorId ?? null,
        leadId: l.id,
        type: 'status_updated' as const,
        text:
          admin && l.assignedToId !== admin.id
            ? `${ASSIGNED_EVENT_PREFIX}${adminName} · ${reason}`
            : reason,
      })),
    });
  }
}

/**
 * Who a deleted project's / form's lead can be given to: every active,
 * unpaused user with an active role, except admins and managers. Unlike
 * listLeadAssignableUsers it does not require lead (crm) view permission.
 */
export async function listDeletedSourceAssignees(
  prisma: Pick<Prisma.TransactionClient, 'user'>,
  orgId: string,
): Promise<
  Array<{ id: string; name: string; role: { key: string; name: string } }>
> {
  const users = await prisma.user.findMany({
    where: { orgId, status: 'active', billingPausedAt: null },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      email: true,
      userRoles: {
        select: { role: { select: { key: true, name: true, status: true } } },
      },
    },
    orderBy: { createdAt: 'asc' },
  });
  return users.flatMap((u) => {
    // Admin / manager is judged on any role, disabled ones included.
    if (u.userRoles.some((ur) => EXCLUDED_ROLE_KEYS.has(ur.role.key)))
      return [];
    const role = u.userRoles.find((ur) => ur.role.status === 'active')?.role;
    if (!role) return [];
    return [
      {
        id: u.id,
        name: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email,
        role: { key: role.key, name: role.name },
      },
    ];
  });
}
