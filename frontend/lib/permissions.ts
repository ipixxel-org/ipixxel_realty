import type { PermissionAction, Permissions, UserRole } from "./types";

export const MODULES = {
  dashboard: "dashboard",
  organisations: "organisations",
  users: "users",
  sales_agents: "sales_agents",
  crm: "crm",
  forms: "forms",
  projects: "projects",
  websites: "websites",
  domains: "domains",
  calling: "calling",
  whatsapp: "whatsapp",
  teams: "teams", // [DISABLED-TEAMS] no longer in the catalog
  team_chat: "team_chat",
  reports: "reports",
  billing: "billing",
  integrations: "integrations",
  settings: "settings",
  modules: "modules",
  templates: "templates",
  properties: "properties",
  notifications: "notifications",
  organisation: "organisation",
  team: "team",
  landing: "landing",
  profile: "profile",
} as const;

export type ModuleKey = keyof typeof MODULES;

// Pills stored in a spare action column — mirrors PROJECT_UNIT_ACTIONS /
// SETTINGS_ACTIONS / SUPPORT_ACTIONS in the backend's permissions.util.ts, so
// call sites read as the button they gate.
export const PROJECT_UNIT_ACTIONS = {
  add: "approve",
  edit: "activate",
  delete: "deactivate",
} as const satisfies Record<string, PermissionAction>;

/** Projects > Add lead — mirrors PROJECT_LEAD_ACTION in the backend. */
export const PROJECT_LEAD_ACTION = "add_lead" satisfies PermissionAction;

/**
 * Lead Center pills split off Edit — mirrors LEAD_CENTER_ACTIONS in the
 * backend: Assign = the Assigned To dropdown, Status = status and lead type.
 */
/** Lead Forms > Embed code: the form's </> popup (mirrors the backend). */
export const FORM_EMBED_ACTION = "embed" satisfies PermissionAction;

export const LEAD_CENTER_ACTIONS = {
  assign: "assign",
  status: "status",
} as const satisfies Record<string, PermissionAction>;

export const SETTINGS_ACTIONS = {
  editProfile: "edit",
  editEmail: "approve",
  editPipeline: "activate",
  // The member's own profile (Settings > My profile), not the organisation's.
  viewMyProfile: "add",
  editMyProfile: "deactivate",
} as const satisfies Record<string, PermissionAction>;

/**
 * Role-matrix pill rules, shared by Super Admin > Organisation roles and the
 * org's Roles & Permissions. Every action normally needs the module's View:
 * granting one grants View, and removing View removes them all. The Settings
 * "My profile" pills are the exception — they gate the member's own profile
 * page, not the Settings page, so they neither need nor clear Settings View.
 * "My profile: Edit" still needs "My profile: View".
 */
const VIEW_INDEPENDENT_COLUMNS: Record<string, readonly string[]> = {
  settings: ["canAdd", "canDeactivate"], // My profile: View / Edit
  // Billing's hidden switches (see SHOWN_COLUMNS) keep their stored value when View goes off.
  billing: ["canAdd", "canDelete", "canApprove"],
};

/**
 * Role editors show only these switches for a module; the rest are hidden but
 * stored values are kept and sent back unchanged. Billing: the backend checks
 * only View and Edit (Add / Delete / Approve grant nothing for billing).
 */
const SHOWN_COLUMNS: Record<string, readonly string[]> = {
  billing: ["canView", "canEdit"],
};

/** A switch the role editors don't show for this module (its stored value is kept). */
export function isHiddenColumn(moduleKey: string, column: string): boolean {
  const shown = SHOWN_COLUMNS[moduleKey];
  return !!shown && !shown.includes(column);
}

/** Editor copy that overrides the catalog's: a module description, pill labels and tooltips. */
export const ROLE_EDITOR_COPY: Record<string, { description?: string; labels?: Record<string, string>; tips?: Record<string, string> }> = {
  billing: {
    description: "Plan, usage, invoices, payments, requests and coupons",
    labels: { canView: "View", canEdit: "Manage" },
    tips: {
      canView: "See the plan, usage, invoices, payments, requests and coupons",
      canEdit: "Pay, renew, change plan, move to Basic, keep the current plan, choose what stays, withdraw requests",
    },
  },
};
const REQUIRED_COLUMN: Record<string, Record<string, string>> = {
  settings: { canDeactivate: "canAdd" }, // My profile: Edit needs My profile: View
};

// Pills merged into one (mirrors linkedActions in the backend): the pill
// also sets these columns. Lead Forms "Create / Duplicate / Edit".
const LINKED_COLUMNS: Record<string, Record<string, readonly string[]>> = {
  forms: { canAdd: ["canEdit"] },
};

export function applyPermissionToggle<T extends object>(
  moduleKey: string,
  row: T,
  column: string,
  enabled: boolean,
  allColumns: readonly string[],
): T {
  const independent = VIEW_INDEPENDENT_COLUMNS[moduleKey] ?? [];
  const required = REQUIRED_COLUMN[moduleKey] ?? {};
  const next: Record<string, unknown> = { ...row, [column]: enabled };
  if (enabled) {
    if (column !== "canView" && !independent.includes(column)) next.canView = true;
    if (required[column]) next[required[column]] = true;
  } else {
    if (column === "canView") {
      for (const col of allColumns) if (!independent.includes(col)) next[col] = false;
    }
    for (const [dependent, needs] of Object.entries(required)) {
      if (needs === column) next[dependent] = false;
    }
  }
  // Linked columns follow their pill (after the View rules above).
  for (const [pill, followers] of Object.entries(LINKED_COLUMNS[moduleKey] ?? {})) {
    for (const col of followers) next[col] = next[pill];
  }
  return next as T;
}

export const SUPPORT_ACTIONS = {
  raiseTicket: "add",
  reply: "edit",
} as const satisfies Record<string, PermissionAction>;

export function allPermissions(): Permissions {
  const perms: Permissions = {};
  for (const mod of Object.values(MODULES)) {
    perms[mod] = { view: true, add: true, edit: true, delete: true };
  }
  return perms;
}

export function can(
  permissions: Permissions | undefined,
  module: string,
  action: PermissionAction = "view",
) {
  if (!permissions) return false;
  return permissions[module]?.[action] === true;
}

export function hasAny(permissions: Permissions | undefined, module: string) {
  if (!permissions) return false;
  const perms = permissions[module];
  if (!perms) return false;
  return (
    perms.view === true ||
    perms.add === true ||
    perms.edit === true ||
    perms.delete === true
  );
}

export function roleForScope(scope: "platform" | "organisation" | "team"): UserRole {
  if (scope === "platform") return "super_admin";
  if (scope === "organisation") return "organisation_admin";
  return "team_member";
}