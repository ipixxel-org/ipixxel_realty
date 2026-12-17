import type { CrmLead } from "./types";

/**
 * Project label for a lead from a form on an external website: the project
 * name set in the form's Embed code ("Saritha Serena (External page)"), or
 * the form name when none is set ("External page (Get Price)").
 */
export function externalProjectLabel(lead: Pick<CrmLead, "embedProjectName" | "formName">): string {
  const name = lead.embedProjectName?.trim();
  if (name) return `${name} (External page)`;
  const form = lead.formName?.trim();
  return form ? `External page (${form})` : "External page";
}
