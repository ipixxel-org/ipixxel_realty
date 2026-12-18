// Lead assignment for external (Form Builder embed) leads.
//
// Each form may name a Manager and Agents, stored in its content JSON as
// `assignment: { managerId, agentIds }`. They apply ONLY to a lead from an
// embed form with no project: a lead with a project always follows the
// project's team, so the internal flow is unchanged.
//
//   - New lead: goes to the form's Manager; with no (active) Manager it falls
//     back to the org admin, as before.
//   - Lead Center: the Assigned To dropdown offers the form's Agents; with no
//     Agents it offers the org-wide list, as before.
//   - Agents: any active user who isn't an Admin or Manager (isFormAgent).
//
// Safety rule: a removed, disabled or paused user is simply skipped, never an
// error, so a submitted lead is never lost.

import { EXCLUDED_ROLE_KEYS } from './lead-assignee.util';

export const MANAGER_ROLE_KEYS = ['manager'] as const;
/** The built-in agent roles, listed first in role labels (see assigneeRole). */
export const AGENT_ROLE_KEYS = ['sales', 'telecaller'] as const;

/**
 * Who can be a form's Agent: anyone holding an active role that isn't Super
 * admin / Admin / Manager — the same rule as a project's sales agents
 * (ProjectsService.hasExcludedAgentRole), so custom roles made under Roles &
 * permissions ("xyz") qualify on external forms just as on projects.
 * `activeRoleKeys`: the keys of the user's ACTIVE roles only.
 */
export function isFormAgent(activeRoleKeys: readonly string[]): boolean {
  return (
    activeRoleKeys.length > 0 &&
    !activeRoleKeys.some((k) => EXCLUDED_ROLE_KEYS.has(k))
  );
}

const MAX_AGENTS = 200;

export interface FormAssignment {
  managerId: string | null;
  agentIds: string[];
}

/** The form's Manager / Agents from its content JSON; tolerant of any shape. */
export function formAssignmentOf(content: unknown): FormAssignment {
  const raw =
    content && typeof content === 'object' && !Array.isArray(content)
      ? (content as Record<string, unknown>).assignment
      : undefined;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { managerId: null, agentIds: [] };
  }
  const a = raw as Record<string, unknown>;
  const managerId =
    typeof a.managerId === 'string' && a.managerId.trim()
      ? a.managerId.trim()
      : null;
  const agentIds = Array.isArray(a.agentIds)
    ? [
        ...new Set(
          a.agentIds
            .filter((id): id is string => typeof id === 'string')
            .map((id) => id.trim())
            .filter(Boolean),
        ),
      ].slice(0, MAX_AGENTS)
    : [];
  return { managerId, agentIds };
}

/**
 * The form content as served to anonymous visitors: without the assignment,
 * so staff user ids never leave the org.
 */
export function publicFormContent<T>(content: T): T {
  if (!content || typeof content !== 'object' || Array.isArray(content)) {
    return content;
  }
  if (!('assignment' in (content as Record<string, unknown>))) return content;
  const rest = { ...(content as Record<string, unknown>) };
  delete rest.assignment;
  return rest as T;
}

/** The embed form id a lead was captured by, from its data blob. */
export function leadEmbedFormId(data: unknown): string | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const id = (data as Record<string, unknown>).embedFormId;
  return typeof id === 'string' && id ? id : null;
}
