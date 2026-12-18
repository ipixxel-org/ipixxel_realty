"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { currencyPrefix } from "@/lib/money";
import { GalleryUpload, MediaUpload } from "@/components/org/media-upload";
import { makeSpecRow, type SpecRow } from "@/lib/specifications";
import { RowListEditor } from "@/components/org/row-list-editor";
import type { FieldDef } from "@/lib/field-template";
import type {
  OrgCatalogCategory,
  OrgCatalogOption,
  ProjectAssigneeCandidate,
} from "@/lib/types";

// Shared field controls for the project create wizard, the project edit page,
// and both unit-creation entry points (the [id]/units modal and
// all-units/create), so they render identical inputs.

/**
 * Short "when" for the units list's authorship cell — "12 Mar 2026". Shared so
 * the project units table and the all-units table read identically.
 */
export function formatUpdatedAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

/**
 * `Project.possession` for display.
 *
 * The field is deliberately free text ("Dec 2027"), but the create wizard's
 * `<input type="month">` writes the raw ISO "YYYY-MM" it produces, so stored
 * values are a mix. Only that exact shape is reformatted — "2026-09" reads as
 * "Sep 2026"; anything a human typed is left exactly as they typed it.
 */
// Spelled out rather than derived from toLocaleDateString: both en-IN and
// en-GB render September as "Sept", which reads oddly next to the three-letter
// months people type by hand ("Dec 2027"), and short-month output varies with
// the runtime's ICU data. A fixed table can't drift.
const SHORT_MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
] as const;

export function formatPossession(value: string | null | undefined): string {
  const text = (value ?? "").trim();
  if (!text) return "—";
  const m = /^(d{4})-(0[1-9]|1[0-2])$/.exec(text);
  if (!m) return text;
  const [, year, month] = m;
  return `${SHORT_MONTHS[Number(month) - 1]} ${year}`;
}

/**
 * "Already assigned: Skyline Heights (Manager), Palm Residency (Sales agent)",
 * or `null` when the person isn't on any project yet. The one wording every
 * project-assignment picker uses, so the Project manager dropdown and the
 * sales-agent cards describe existing assignments identically.
 */
export function alreadyAssignedLabel(
  projects: ProjectAssigneeCandidate["projects"],
  max = 2,
): string | null {
  if (projects.length === 0) return null;
  const shown = projects.slice(0, max).map((p) => `${p.name} (${p.role})`);
  const more = projects.length - shown.length;
  return `Already assigned: ${shown.join(", ")}${more > 0 ? ` +${more} more` : ""}`;
}


/** A person's display name — first + last, falling back to their email. */
export function personLabel(u: {
  firstName: string | null;
  lastName: string | null;
  email: string;
}): string {
  return [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email;
}

/**
 * The Project manager picker — single-select cards in the same style as the
 * sales-agent cards, each showing who the person is and whether they already
 * manage or work on a project. (A native `<select>` can't lay that out: the
 * assignment text ran into one unreadable line.) Click the chosen card again
 * to clear it.
 */
export function ManagerPicker({
  managers,
  value,
  onChange,
  current,
  loaded = true,
  noun = "project",
}: {
  managers: ProjectAssigneeCandidate[];
  value: string;
  onChange: (id: string) => void;
  /** What's being assigned, for the no-managers note. */
  noun?: "project" | "unit";
  /** The project's existing manager — kept selectable even if the list no longer includes them. */
  current?: { id: string; name: string } | null;
  /** False while the manager list is still loading. */
  loaded?: boolean;
}) {
  if (!loaded) return <div className="hint">Loading managers…</div>;
  const extra = current && !managers.some((m) => m.id === current.id) ? current : null;
  const autoNote = managers.length === 0 ? <NoManagersNote noun={noun} /> : null;
  if (managers.length === 0 && !extra) return autoNote;
  const pick = (id: string) => onChange(value === id ? "" : id);
  const cards: { id: string; name: string; role: string; assigned: string | null; title?: string }[] = [
    ...managers.map((u) => ({
      id: u.id,
      name: personLabel(u),
      role: u.role?.name ?? "Manager",
      assigned: alreadyAssignedLabel(u.projects),
      title: alreadyAssignedLabel(u.projects, Infinity) ?? undefined,
    })),
    ...(extra ? [{ id: extra.id, name: extra.name, role: "Current manager", assigned: null }] : []),
  ];
  return (
    <>
    {autoNote}
    <div className="opts project-assignee-options" role="radiogroup" aria-label={noun === "unit" ? "Manager" : "Project manager"}>
      {cards.map((c) => {
        const on = value === c.id;
        return (
          <span
            key={c.id}
            role="radio"
            aria-checked={on}
            tabIndex={0}
            title={c.title}
            className={`opt rad project-assignee-option ${on ? "on" : ""}`}
            onClick={() => pick(c.id)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                pick(c.id);
              }
            }}
          >
            <span className="b">{on ? "●" : ""}</span>
            <span className="project-assignee-meta">
              <b>{c.name}</b>
              <small className="project-assignee-role">{c.role}</small>
              {c.assigned ? (
                <small className="project-assignee-projects">{c.assigned}</small>
              ) : c.id !== extra?.id ? (
                <small className="project-assignee-free">Not assigned to a project yet</small>
              ) : null}
            </span>
          </span>
        );
      })}
    </div>
    </>
  );
}

/**
 * Team & access: with no Project manager and no sales agent picked, the
 * project — and every lead it gets — goes to the org admin (LeadsService
 * .resolveDefaultAssigneeId). Says who, by name. Hidden once a manager or an
 * agent is picked, and when the org has no managers at all (NoManagersNote
 * already says the admin is auto-assigned).
 */
export function ProjectOwnerNote({
  managerId,
  agentCount,
  hasManagers,
  owner,
  noun = "project",
}: {
  managerId: string;
  agentCount: number;
  hasManagers: boolean;
  owner: { id: string; name: string } | null | undefined;
  noun?: "project" | "unit";
}) {
  if (managerId || agentCount > 0 || !hasManagers) return null;
  return (
    <div className="form-alert ok" role="status" style={{ fontSize: 13, marginTop: 10 }}>
      {owner ? (
        <>
          No manager or sales agent selected — this {noun} will be assigned to <b>{owner.name}</b> (Admin).
        </>
      ) : (
        <>No manager or sales agent selected — this {noun} will be assigned to the organisation admin.</>
      )}
    </div>
  );
}

/**
 * Sales-agent cards in the same style as a project's Team & access: name,
 * role, and the projects the person is already on. Toggle to add / remove.
 * Used by the standalone-unit forms; the candidates are the project rule's
 * (getProjectSalesAgentCandidates — anyone active except Admins / Managers).
 */
export function SalesAgentPicker({
  agents,
  value,
  onChange,
  loaded = true,
}: {
  agents: ProjectAssigneeCandidate[];
  value: string[];
  onChange: (ids: string[]) => void;
  /** False while the list is still loading. */
  loaded?: boolean;
}) {
  if (!loaded) return <div className="hint">Loading agents…</div>;
  if (agents.length === 0) {
    return <div className="hint">No assignable users in your organisation yet — add them under Users.</div>;
  }
  return (
    <div className="opts project-assignee-options">
      {agents.map((u) => {
        const on = value.includes(u.id);
        const toggle = () => onChange(on ? value.filter((x) => x !== u.id) : [...value, u.id]);
        const assigned = alreadyAssignedLabel(u.projects);
        return (
          <span
            key={u.id}
            role="checkbox"
            aria-checked={on}
            tabIndex={0}
            title={alreadyAssignedLabel(u.projects, Infinity) ?? undefined}
            className={`opt project-assignee-option ${on ? "on" : ""}`}
            onClick={toggle}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                toggle();
              }
            }}
          >
            <span className="b">{on ? "✓" : ""}</span>
            <span className="project-assignee-meta">
              <b>{u.name}</b>
              <small className="project-assignee-role">{u.role?.name ?? "No role"}</small>
              {assigned ? <small className="project-assignee-projects">{assigned}</small> : null}
            </span>
          </span>
        );
      })}
    </div>
  );
}

/**
 * Shown in place of a manager pick when the organisation has no Manager at
 * all (a small agency run by one admin): the server then auto-assigns the
 * org admin (ProjectsService.resolveManagerId), so nothing blocks on it.
 */
export function NoManagersNote({ noun }: { noun: "project" | "unit" }) {
  return (
    <div className="form-alert ok" style={{ fontSize: 13, marginBottom: 10 }}>
      No managers in your organisation yet — this {noun} will be auto-assigned
      to the organisation admin. Add a manager under{" "}
      <Link className="brand-link" href="/org/users">Users</Link> to assign one instead.
    </div>
  );
}

/**
 * Derived price per unit area — price ÷ the project's `area`-role figure, in
 * the project's area unit ("sqft" | "acre"). Never stored; the server derives
 * the same figure the same way (ProjectsService.pricePerArea).
 *
 * Returns "" (not "0", not an error) when the price or the area is missing,
 * so the field degrades to blank rather than lying.
 */
export function areaPricePerAreaLabel(
  price: number | null | undefined,
  area: number | null | undefined,
  areaUnit: string | null | undefined,
  currency = "INR",
): string {
  if (!price || !area) return "";
  const sym = currencyPrefix(currency).trim() || "₹";
  // Two decimal places, not rounded to a whole unit: this is derived, never
  // stored, so nothing forces it to be an integer the way the price itself
  // is — and in real estate 2.50 vs. 2.72 per unit area is a real difference
  // at project scale, not noise to round away.
  const value = (Math.round((price / area) * 100) / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${sym}${value} / ${areaUnit || "sqft"}`;
}

const CATALOG_NOUNS: Record<OrgCatalogCategory, string> = {
  unit_variant: "unit variants",
  project_type: "project types",
  unit_type: "unit configurations",
  connectivity: "connectivity options",
  amenity: "amenities",
  price_includes: "price-inclusion options",
  payment_plan: "payment plans",
  facing: "facing options",
  parking: "parking options",
  // Lead-only requirement lists — not surfaced by the project form, but the
  // record must stay exhaustive over OrgCatalogCategory.
  lead_purpose: "lead purpose options",
  lead_financing: "lead financing options",
  lead_loan_status: "lead loan-status options",
  lead_timeline_to_buy: "lead timeline options",
  lead_preferred_floor: "lead preferred-floor options",
  lead_tag: "lead tags",
};

/**
 * A text money field with a static currency adornment kept OUT of the value
 * (so `parseAmount` always sees clean digits) instead of a "₹ …" placeholder.
 */
export function MoneyInput({
  value,
  onChange,
  placeholder,
  currency = "INR",
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  currency?: string;
}) {
  const sym = currencyPrefix(currency).trim() || "₹";
  return (
    <div style={{ position: "relative" }}>
      <span
        style={{
          position: "absolute",
          left: 12,
          top: "50%",
          transform: "translateY(-50%)",
          color: "var(--muted)",
          fontSize: 13,
          pointerEvents: "none",
        }}
      >
        {sym}
      </span>
      <input
        className="inp"
        style={{ paddingLeft: sym.length > 1 ? 46 : 24 }}
        inputMode="numeric"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

/**
 * Renders one catalog-backed option list (project type / unit config /
 * connectivity / amenity / price inclusions / payment plan). No hardcoded
 * fallback: while unloaded it shows a spinner line, and an empty catalog shows
 * an empty-state linking to Settings rather than silently substituting a
 * default list.
 */
export function CatalogOptions({
  category,
  options,
  loaded,
  error,
  single = false,
  isSelected,
  onToggle,
  emptyAction,
}: {
  category: OrgCatalogCategory;
  options: OrgCatalogOption[];
  loaded: boolean;
  error: string | null;
  single?: boolean;
  isSelected: (label: string) => boolean;
  onToggle: (label: string) => void;
  /** Shown beside the "nothing configured" message, e.g. a one-click starter set. */
  emptyAction?: ReactNode;
}) {
  if (error) {
    return <div className="hint" style={{ color: "var(--rose)" }}>{error}</div>;
  }
  if (!loaded) {
    return <div className="hint">Loading options…</div>;
  }
  if (options.length === 0) {
    return (
      <div
        style={{
          border: "1.5px dashed var(--line-2)",
          borderRadius: 12,
          padding: "14px 16px",
          background: "var(--surface-2)",
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: "4px 10px",
          fontSize: 13,
          color: "var(--muted)",
        }}
      >
        <span>No {CATALOG_NOUNS[category]} configured yet.</span>
        <a className="brand-link" href="/org/settings?section=catalogs" target="_blank" rel="noreferrer">
          Add them in Settings →
        </a>
        {emptyAction}
      </div>
    );
  }
  return (
    <div className="opts" data-single={single || undefined}>
      {options.map((o) => {
        const on = isSelected(o.label);
        return (
          <span
            key={o.id}
            className={`opt ${single ? "rad " : ""}${on ? "on" : ""}`}
            onClick={() => onToggle(o.label)}
          >
            <span className="b">{on ? (single ? "●" : "✓") : ""}</span>{o.label}
          </span>
        );
      })}
    </div>
  );
}

/**
 * The project's build-quality specifications — a dynamic list of
 * label/value rows plus a free "Additional notes" textarea, shared by the
 * create wizard and the project edit page so both read and write the same
 * shape.
 *
 * Rows are side-by-side (label input, then value input) and every row is
 * deletable, including the four the wizard pre-fills — the labels are the
 * user's to choose, not a fixed schema. "+ Add specification" appends an
 * empty row with both halves free text.
 */
export function SpecificationRows({
  rows,
  onChange,
  notes,
  onNotesChange,
}: {
  rows: SpecRow[];
  onChange: (rows: SpecRow[]) => void;
  notes: string;
  onNotesChange: (notes: string) => void;
}) {
  return (
    <>
      <RowListEditor<SpecRow>
        rows={rows}
        getKey={(r) => r.key}
        onChange={onChange}
        makeRow={makeSpecRow}
        addLabel="+ Add specification"
        emptyText="No specifications yet — add the first row below."
        removeLabel={(r) => `Remove ${r.label || "this specification"}`}
        renderCells={(row, update) => (
          <>
            <input
              className="inp"
              aria-label="Specification name"
              placeholder="e.g. Flooring"
              value={row.label}
              maxLength={120}
              onChange={(e) => update({ label: e.target.value })}
            />
            <input
              className="inp"
              aria-label={`Value for ${row.label || "this specification"}`}
              placeholder="e.g. Vitrified tiles / marble in living"
              value={row.value}
              onChange={(e) => update({ value: e.target.value })}
            />
          </>
        )}
      />
      <div className="field mb-0 mt-14">
        <label>Additional notes</label>
        <textarea
          className="inp"
          rows={2}
          placeholder="Green-building certified, seismic zone-III compliant structure…"
          value={notes}
          onChange={(e) => onNotesChange(e.target.value)}
        />
      </div>
    </>
  );
}

/**
 * Group (tower / block / sector…) field. A combobox over the group names
 * already used by the project's other units, plus free entry — no cap.
 * `otherTowers` must exclude the unit being edited, so renaming the sole
 * holder of a name stays possible.
 */
export function TowerCombobox({
  value,
  onChange,
  otherTowers,
  disabled,
  listId = "tower-options",
  noun = "Tower",
}: {
  value: string;
  onChange: (v: string) => void;
  otherTowers: string[];
  disabled?: boolean;
  listId?: string;
  /** What the project calls a group — "Tower" by default, or "Sector", "Phase"…. */
  noun?: string;
}) {
  const word = noun.toLowerCase();

  return (
    <>
      <input
        className="inp"
        list={listId}
        placeholder={otherTowers.length ? `e.g. ${noun} B` : `e.g. ${noun} A`}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
      <datalist id={listId}>
        {otherTowers.map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>
      <div className="hint">
        {otherTowers.length > 0
          ? `${otherTowers.length} distinct ${word}${otherTowers.length === 1 ? "" : "s"} in use — type a new one or pick an existing.`
          : `e.g. ${noun} A. Free text — no ${word} limit.`}
      </div>
    </>
  );
}

/**
 * The unit's "Configuration" field — a strict dropdown of the org's
 * `unit_type` catalog labels (Settings → Project Catalogs). No free typing.
 * A value already on the unit that isn't in the current catalog stays
 * selectable so editing a legacy row never silently renames it.
 *
 * `catalog` is the already-sorted `unit_type` option list, `null` while it
 * loads. `error` is a load error, if any.
 */
export function ConfigurationSelect({
  catalog,
  error,
  value,
  onChange,
  disabled,
}: {
  catalog: OrgCatalogOption[] | null;
  error: string | null;
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  if (error) {
    return <div className="hint text-rose">{error}</div>;
  }
  if (catalog === null) {
    return <div className="hint">Loading configurations…</div>;
  }
  const labels = catalog.map((o) => o.label);
  const options =
    value && !labels.includes(value) ? [...labels, value] : labels;

  if (options.length === 0) {
    if (disabled) {
      return (
        <select className="inp" value="" disabled>
          <option value="">Pick a project first</option>
        </select>
      );
    }
    return (
      <div className="hint">
        No configurations in your catalog.{" "}
        <Link className="brand-link" href="/org/settings?section=catalogs">
          Add them in Settings →
        </Link>
      </div>
    );
  }
  return (
    <select
      className="inp"
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">Select a configuration…</option>
      {options.map((label) => (
        <option key={label} value={label}>
          {label}
        </option>
      ))}
    </select>
  );
}

/**
 * One editable row of the "Size & price per configuration" table. Strings
 * throughout because it is bound straight to number inputs; the caller parses
 * on save. `key` is a stable client-side identity — for the create wizard a
 * counter, for the edit page the `UnitType` id. `area`/`price` are staged
 * under those fixed keys and mapped onto the template's actual area-/
 * price-role field keys by the caller when saving; `extra` holds any other
 * defaultable field (e.g. Built-up Area), keyed by that field's own template
 * key (see UnitType.fieldDefaults).
 */
export interface ConfigSizePriceRow {
  key: string | number;
  name: string;
  area: string;
  price: string;
  extra: Record<string, string>;
  totalUnits: string;
}

/**
 * Area / price / planned units — plus any other fields the caller wants
 * defaulted per configuration (e.g. Built-up Area for apartments) — one row
 * per configuration the project offers. Column headers use the project's own
 * field labels (and the area field's display unit), so an org that renames a
 * field sees that name here too, not a hardcoded term.
 *
 * Shared verbatim by the create wizard's Step 2 and the project edit form so
 * the same information is captured the same way in both places — divergent
 * copies of this form are what made unit types confusing to begin with.
 *
 * Every field is optional: an empty row just means that configuration won't
 * prefill anything when a unit is added. The component is presentational —
 * it owns no state and does no saving; the caller supplies the rows and
 * receives patches. Renders nothing if the template has neither an area- nor
 * a price-role field, and no extra fields — there's nothing to default then.
 */
export function ConfigSizePriceTable({
  configurations,
  rows,
  onChange,
  hint,
  currency = "INR",
  areaField,
  priceField,
  extraFields = [],
}: {
  /** Labels currently selected, in display order. */
  configurations: string[];
  rows: ConfigSizePriceRow[];
  onChange: (key: string | number, patch: Partial<ConfigSizePriceRow>) => void;
  hint?: React.ReactNode;
  currency?: string;
  /** The template's `area`-role field, if any — supplies the column label/unit. */
  areaField?: FieldDef | null;
  /** The template's `price`-role field, if any — supplies the column label. */
  priceField?: FieldDef | null;
  /** Other defaultable fields (e.g. Built-up Area) — one column each, by their own template key. */
  extraFields?: FieldDef[];
}) {
  if (configurations.length === 0 || (!areaField && !priceField && extraFields.length === 0)) return null;
  return (
    <div className="field">
      <label>Defaults per configuration</label>
      {hint ? <div className="hint" style={{ marginBottom: 10 }}>{hint}</div> : null}
      <div className="ut-rows">
        <div className="ut-row ut-head">
          <span>Configuration</span>
          {areaField ? <span>{areaField.label}{areaField.unit ? ` (${areaField.unit})` : ""}</span> : null}
          {extraFields.map((f) => (
            <span key={f.key}>{f.label}{f.unit ? ` (${f.unit})` : ""}</span>
          ))}
          {priceField ? <span>{priceField.label} ({currencyPrefix(currency).trim() || "₹"})</span> : null}
          <span>Planned units</span>
        </div>
        {configurations.map((label) => {
          const row = rows.find((r) => r.name === label);
          if (!row) return null;
          return (
            <div className="ut-row" key={row.key}>
              <span className="ut-name">{label}</span>
              {areaField ? (
                <input className="inp" type="number" min={0} placeholder="1,000"
                  aria-label={`${areaField.label} for ${label}`}
                  value={row.area}
                  onChange={(e) => onChange(row.key, { area: e.target.value })} />
              ) : null}
              {extraFields.map((f) => (
                <input className="inp" key={f.key} type="number" min={0} placeholder="1,200"
                  aria-label={`${f.label} for ${label}`}
                  value={row.extra[f.key] ?? ""}
                  onChange={(e) => onChange(row.key, { extra: { ...row.extra, [f.key]: e.target.value } })} />
              ))}
              {priceField ? (
                <input className="inp" type="number" min={0} placeholder={currency === "INR" ? "64,00,000" : "640,000"}
                  aria-label={`${priceField.label} for ${label}`}
                  value={row.price}
                  onChange={(e) => onChange(row.key, { price: e.target.value })} />
              ) : null}
              <input className="inp" type="number" min={0} placeholder="0"
                aria-label={`Planned units for ${label}`}
                value={row.totalUnits}
                onChange={(e) => onChange(row.key, { totalUnits: e.target.value })} />
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * A catalog-backed single-value unit attribute — facing, parking, or the unit
 * variant. One implementation for all three and for both unit-creation entry
 * points, so they can't drift into different controls again (facing was a
 * `<select>` on one page and chips on the other).
 *
 * Always optional: "—" clears it. A value already saved on the unit stays
 * selectable even after it's dropped from the catalog, so editing a unit can
 * never silently rename it — matching ConfigurationSelect.
 */
export function UnitAttributeSelect({
  options,
  loaded,
  error,
  value,
  onChange,
  disabled,
  placeholder = "Not set",
  emptyHint,
  settingsHref = "/org/settings?section=catalogs",
}: {
  options: OrgCatalogOption[];
  loaded: boolean;
  error: string | null;
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  placeholder?: string;
  /** Shown instead of the control when the catalog has no options at all. */
  emptyHint?: string;
  /** Settings deep-link for the empty state — defaults to Project Catalogs. */
  settingsHref?: string;
}) {
  if (error) return <div className="hint text-rose">{error}</div>;
  if (!loaded) return <div className="hint">Loading options…</div>;

  const labels = options.map((o) => o.label);
  // Keep a legacy / removed value pickable so an edit never drops it.
  const all = value && !labels.includes(value) ? [...labels, value] : labels;

  if (all.length === 0) {
    return (
      <div className="hint">
        {emptyHint ?? "Nothing configured yet."}{" "}
        <Link className="brand-link" href={settingsHref}>
          Add them in Settings →
        </Link>
      </div>
    );
  }
  return (
    <select
      className="inp"
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">{placeholder}</option>
      {all.map((label) => (
        <option key={label} value={label}>
          {label}
        </option>
      ))}
    </select>
  );
}

/**
 * The "prefilled from the unit type" note under an area/price field.
 * Disappears the moment the user edits that field — see `useUnitTypePrefill`.
 */
export function PrefillNote({ configuration }: { configuration: string }) {
  return (
    <div className="hint" style={{ color: "var(--brand)" }}>
      Prefilled from the “{configuration}” unit type — edit freely.
    </div>
  );
}

/** Floor plan + photos block for a unit — identical on both create paths. */
export function UnitMediaFields({
  floorPlanUrl,
  galleryUrls,
  onFloorPlanChange,
  onGalleryChange,
  ctx,
  showFloorPlan = true,
  floorPlanLabel = "Floor plan",
}: {
  floorPlanUrl: string;
  galleryUrls: string[];
  onFloorPlanChange: (v: string) => void;
  onGalleryChange: (v: string[]) => void;
  ctx?: { projectId?: string; unitTypeId?: string };
  showFloorPlan?: boolean;
  floorPlanLabel?: string;
}) {
  return (
    <div className={showFloorPlan ? "grid g2" : "grid g1"}>
      {showFloorPlan ? (
        <MediaUpload
          field="floorPlan"
          label={floorPlanLabel}
          value={floorPlanUrl || null}
          onChange={(u) => onFloorPlanChange(u ?? "")}
          ctx={ctx}
        />
      ) : null}
      <div className="field">
        <label>Photos</label>
        <GalleryUpload
          value={galleryUrls}
          onChange={onGalleryChange}
          ctx={ctx}
        />
      </div>
    </div>
  );
}
