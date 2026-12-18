/**
 * Required-field rules for a project, shared by the create wizard and the
 * project edit page.
 *
 * This is the single source of truth for "which fields must a project have,
 * and which step owns each one". Both pages import it rather than keeping
 * their own copy, so the two can't drift apart the way they had.
 *
 * The rules mirror the red asterisks in the UI. "Developer / channel partner"
 * carries an asterisk but is deliberately absent: it's a read-only mirror of
 * the organisation name, fetched async and not fixable from either page, so
 * blocking on it would only ever fire on a slow request.
 */

export interface RequiredField {
  /** Matches the field's inline error anchor, so summary and field agree. */
  id: string;
  /** Human label, as shown next to the input. */
  label: string;
  /** The inline message shown under the field when it's empty. */
  error: string;
  filled: boolean;
}

/** A required field plus the step that owns it. */
export interface MissingField extends RequiredField {
  step: number;
}

/** The raw values the rules read. Both pages hold these as form state. */
export interface ProjectRequiredValues {
  name: string;
  projectType: string;
  currency: string;
  status: string;
  priceMin: string;
  address: string;
  city: string;
  managerId: string;
  /**
   * True once the manager list has loaded empty — a small agency with no
   * Manager. The project is then auto-assigned to the org admin server-side.
   * (The manager pick is optional either way; kept so callers stay unchanged.)
   */
  noManagers?: boolean;
}

/** The wizard's steps, in order. The rail and the step headers both read this. */
export const PROJECT_STEPS = [
  { label: "Project basics", sub: "Name, type, RERA" },
  { label: "Inventory & config", sub: "Unit types & sizes" },
  { label: "Pricing & payment", sub: "Price, plans, offers" },
  { label: "Location", sub: "Address & connectivity" },
  { label: "Amenities & specs", sub: "Features & finishes" },
  { label: "Marketing & leads", sub: "Sources, budget, AI" },
  { label: "Team & access", sub: "Manager, agents" },
  { label: "Documents & media", sub: "Brochure, photos" },
  { label: "Review & launch", sub: "Confirm & publish" },
] as const;

/**
 * Every required field, grouped by the 0-indexed step that owns it. Steps with
 * no required fields simply have no entry.
 */
export function projectRequirements(
  v: ProjectRequiredValues,
  /**
   * Fields the project's own type adds, by step — today the required project
   * fields of its template, on Inventory & config. The base rules above hold
   * for every layout, so a tower project is validated exactly as before.
   */
  extra: Record<number, RequiredField[]> = {},
): Record<number, RequiredField[]> {
  const base: Record<number, RequiredField[]> = {
    0: [
      { id: "name", label: "Project name", error: "Project name is required.", filled: !!v.name.trim() },
      { id: "projectType", label: "Project type", error: "Pick a project type.", filled: !!v.projectType },
      // RERA registration no. is deliberately NOT required (small developers
      // often have none yet) — it stays a plain optional field on both forms
      // and is optional in CreateProjectDto too.
      // Status is required: a project's lifecycle state is an explicit choice,
      // and CreateProjectDto requires it as well.
      { id: "status", label: "Status", error: "Pick a status.", filled: !!v.status },
      // Lives here, not on the Pricing step, so it's locked in before Step 2
      // (Inventory & config) asks for the first unit-type price — every
      // price entered anywhere in the wizard is denominated in this.
      { id: "currency", label: "Currency", error: "Pick a currency before entering any prices.", filled: !!v.currency },
    ],
    2: [
      { id: "priceMin", label: "Price range — from", error: "Enter the starting price.", filled: !!v.priceMin.trim() },
    ],
    3: [
      { id: "address", label: "Full address", error: "Full address is required.", filled: !!v.address.trim() },
      { id: "city", label: "City", error: "City is required.", filled: !!v.city.trim() },
    ],
    // Step 7 (Team & access): a Project manager is optional. With none, the
    // project and its leads go to the org admin, and the form says so.
  };
  for (const [step, fields] of Object.entries(extra)) {
    if (fields.length === 0) continue;
    base[Number(step)] = [...(base[Number(step)] ?? []), ...fields];
  }
  return base;
}

/** The unfilled required fields on one step. */
export function missingOn(
  requirements: Record<number, RequiredField[]>,
  step: number,
): RequiredField[] {
  return (requirements[step] ?? []).filter((f) => !f.filled);
}

/** Every unfilled required field across the whole form, in step order. */
export function allMissing(
  requirements: Record<number, RequiredField[]>,
): MissingField[] {
  return Object.keys(requirements)
    .map(Number)
    .sort((a, b) => a - b)
    .flatMap((step) => missingOn(requirements, step).map((f) => ({ ...f, step })));
}

/**
 * How one step should read in the step rail.
 *
 * - `current`  — the step being shown.
 * - `complete` — moved past, and it passes its own required-field check.
 * - `incomplete` — moved past while still missing something. This is the case
 *   a plain "everything behind me is done" rule got wrong: bypassing a step
 *   via "Go to X anyway" used to leave a green tick on a step that was never
 *   filled in. It earns an alert icon instead.
 * - `upcoming` — not reached yet; shows its plain number.
 *
 * Derived from live values, so completing a bypassed step later flips it from
 * `incomplete` to `complete` on its own.
 */
export type StepStatus = "current" | "complete" | "incomplete" | "upcoming";

export function stepStatus(
  index: number,
  currentStep: number,
  requirements: Record<number, RequiredField[]>,
): StepStatus {
  if (index === currentStep) return "current";
  if (index > currentStep) return "upcoming";
  return missingOn(requirements, index).length === 0 ? "complete" : "incomplete";
}

/** The rail button's class and glyph for a step status. */
export function stepIndicator(
  status: StepStatus,
  index: number,
): { className: string; glyph: string } {
  switch (status) {
    case "current":
      return { className: "on", glyph: String(index + 1) };
    case "complete":
      return { className: "done", glyph: "✓" };
    case "incomplete":
      return { className: "warn", glyph: "!" };
    default:
      return { className: "", glyph: String(index + 1) };
  }
}
