// Finds leads left behind by a project / standalone unit / external form that
// was deleted BEFORE deletes moved leads to the org admin (see deleted-source-leads.util).
// Used once, by prisma/backfill-deleted-source-leads.ts.
//
// A lead's "project" text is not proof on its own: many forms store their own
// name there. A lead only counts when its project / unit is known to be gone.

export interface OldLead {
  projectId: string | null;
  landingPageId: string | null;
  formName: string | null;
  data: unknown;
}

/** One organisation's inventory, live and deleted. Names are lower-cased keys. */
export interface OrgInventory {
  liveProjectIds: Set<string>;
  liveProjectNames: Set<string>;
  /** Landing pages a live project uses (Project.marketing.landingPageId). */
  liveProjectPageIds: Set<string>;
  liveUnitIds: Set<string>;
  liveUnitLabels: Set<string>;
  /** Existing forms among those the leads came from. */
  liveFormIds: Set<string>;
  formNames: Set<string>;
  /** Deleted project id -> name, from the audit log. */
  goneProjects: Map<string, string>;
  /** Deleted standalone unit id -> label, from the audit log. */
  goneUnits: Map<string, string>;
  /** Project unit id -> its project's id, from the audit log. */
  projectOfUnit: Map<string, string>;
  /** Landing page id -> the project / unit it is linked to. */
  pageBindings: Map<string, { kind: 'project' | 'unit'; id: string }>;
}

export type OldLeadResult =
  | { result: 'move'; name: string; isUnit: boolean }
  /** From an external website's form that was deleted; `name` is the form's. */
  | { result: 'move-form'; name: string }
  /** Has a live project / unit / form, or never had one (a manual lead). */
  | { result: 'keep' }
  /** May have had a project, but nothing proves it was deleted. */
  | { result: 'unsure'; text: string };

const key = (s: string) => s.trim().toLowerCase();

function findByName(map: Map<string, string>, name: string): string | null {
  for (const value of map.values()) if (key(value) === key(name)) return value;
  return null;
}

export function classifyOldLead(lead: OldLead, org: OrgInventory): OldLeadResult {
  if (lead.projectId) return { result: 'keep' };
  const data =
    lead.data && typeof lead.data === 'object' && !Array.isArray(lead.data)
      ? (lead.data as Record<string, unknown>)
      : {};
  const str = (k: string) => (typeof data[k] === 'string' ? data[k].trim() : '');
  const unitId = str('unitId');
  const formId = str('embedFormId');
  const text = str('project');
  const isFormName =
    !!text &&
    (org.formNames.has(key(text)) ||
      (!!lead.formName && key(lead.formName) === key(text)));
  const project = (id: string): OldLeadResult => ({
    result: 'move',
    // The name captured with the lead is newer than the audit log's, which
    // is the one the project was created with.
    name: (!isFormName && text) || org.goneProjects.get(id) || 'Project',
    isUnit: false,
  });
  const unit = (id: string): OldLeadResult => ({
    result: 'move',
    name: org.goneUnits.get(id) || (!isFormName && text) || 'Unit',
    isUnit: true,
  });

  // 1. The unit saved on the lead.
  if (unitId) {
    if (org.liveUnitIds.has(unitId)) return { result: 'keep' };
    if (org.goneUnits.has(unitId)) return unit(unitId);
    const owner = org.projectOfUnit.get(unitId);
    if (owner && !org.liveProjectIds.has(owner)) return project(owner);
  }

  // 2. It belongs to something that still exists.
  const binding = lead.landingPageId
    ? org.pageBindings.get(lead.landingPageId)
    : undefined;
  if (
    text &&
    (org.liveProjectNames.has(key(text)) || org.liveUnitLabels.has(key(text)))
  ) {
    return { result: 'keep' };
  }

  // 3. The name saved on the lead is a deleted project's / unit's.
  if (text && !(formId && isFormName)) {
    const goneProject = findByName(org.goneProjects, text);
    if (goneProject) return { result: 'move', name: goneProject, isUnit: false };
    const goneUnit = findByName(org.goneUnits, text);
    if (goneUnit) return { result: 'move', name: goneUnit, isUnit: true };
  }
  if (formId) {
    if (org.liveFormIds.has(formId)) return { result: 'keep' };
    // The form is gone. Only external leads read "Name (External) (Deleted)";
    // one from a page hosted here is just reported.
    const name = lead.formName?.trim() || 'Form';
    return data.captureChannel === 'hosted_form'
      ? { result: 'unsure', text: name }
      : { result: 'move-form', name };
  }

  // 4. Its landing page.
  if (lead.landingPageId && org.liveProjectPageIds.has(lead.landingPageId)) {
    return { result: 'keep' };
  }
  if (binding?.kind === 'project') {
    return org.liveProjectIds.has(binding.id)
      ? { result: 'keep' }
      : project(binding.id);
  }
  if (binding?.kind === 'unit') {
    return org.liveUnitIds.has(binding.id)
      ? { result: 'keep' }
      : unit(binding.id);
  }

  // A CSV import always had a project or unit; a captured lead may have.
  if (unitId || lead.formName === 'CSV import' || (text && !isFormName)) {
    return { result: 'unsure', text: text || lead.formName || 'unit' };
  }
  return { result: 'keep' };
}
