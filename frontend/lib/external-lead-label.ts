import type { CrmLead } from "./types";

/**
 * Project label for a lead whose project or external form was deleted:
 * "Saritha Serena (Deleted)", or "Saritha Serena (External) (Deleted)" for an
 * external form. Null when nothing was deleted.
 */
export function deletedProjectLabel(
  lead: Pick<
    CrmLead,
    "project" | "deletedProjectName" | "deletedFormName" | "externalEmbed" | "embedProjectName" | "formName"
  >,
): string | null {
  if (lead.project) return null;
  if (lead.deletedProjectName) return `${lead.deletedProjectName} (Deleted)`;
  if (lead.deletedFormName && lead.externalEmbed) return `${externalProjectLabel(lead)} (Deleted)`;
  return null;
}

/**
 * Project label for a lead from a form on an external website: the project
 * name set in the form's Embed code ("Saritha Serena (External)"), or the
 * form name when none is set ("External (Get Price)").
 */
export function externalProjectLabel(lead: Pick<CrmLead, "embedProjectName" | "formName">): string {
  const name = lead.embedProjectName?.trim();
  if (name) return `${name} (External)`;
  const form = lead.formName?.trim();
  return form ? `External (${form})` : "External";
}
