import type { CrmAssignee } from "./types";

/**
 * An Assigned To option's text: the name and the person's role, so it's
 * clear who is Sales, Telecaller or Manager ("Aman Verma (Sales)"). The org
 * admin keeps its "(orgadmin)" tag.
 */
export function assigneeOptionLabel(a: Pick<CrmAssignee, "name" | "role">): string {
  if (a.role?.key === "admin") return `${a.name} (orgadmin)`;
  const role = a.role?.name?.trim();
  return role ? `${a.name} (${role})` : a.name;
}
