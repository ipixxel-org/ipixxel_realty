import type { LeadTemperatureRules } from "./api";

// Org rule (Settings > Project Catalogs): lead temperature from how many times
// the contact resubmitted a form (its Audit updates). Each threshold is "from
// this many updates"; null = not used; the highest threshold reached wins.

export const TEMPERATURE_RULE_ROWS: Array<{
  key: keyof LeadTemperatureRules;
  icon: string;
  label: string;
}> = [
  { key: "hotFrom", icon: "🔥", label: "Hot Lead" },
  { key: "warmFrom", icon: "🌤️", label: "Warm Lead" },
  { key: "coldFrom", icon: "❄️", label: "Cold Lead" },
];

/** Plain-words preview: ["2–3 updates → 🔥 Hot Lead", "4–5 updates → …", "6+ updates → …"]. */
export function describeTemperatureRules(rules: LeadTemperatureRules): string[] {
  const set = TEMPERATURE_RULE_ROWS.map((r) => ({ ...r, from: rules[r.key] }))
    .filter((r): r is typeof r & { from: number } => r.from != null && r.from > 0)
    .sort((a, b) => a.from - b.from);
  const plural = (n: number) => (n === 1 ? "update" : "updates");
  return set.map((r, i) => {
    const next = set[i + 1];
    const range = !next
      ? `${r.from}+ ${plural(r.from)}`
      : next.from - 1 === r.from
        ? `${r.from} ${plural(r.from)}`
        : `${r.from}–${next.from - 1} updates`;
    return `${range} → ${r.icon} ${r.label}`;
  });
}

/** null when the drafted thresholds are valid, else a message for the form. */
export function temperatureRulesError(rules: LeadTemperatureRules): string | null {
  const values = Object.values(rules).filter((v): v is number => v != null);
  if (values.some((v) => !Number.isInteger(v) || v < 1 || v > 1000)) {
    return "Use whole numbers from 1 to 1000.";
  }
  if (new Set(values).size !== values.length) {
    return "Each temperature needs a different number of updates.";
  }
  return null;
}
