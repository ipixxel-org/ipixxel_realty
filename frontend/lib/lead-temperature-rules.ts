import type { LeadTemperatureRules, LeadTemperatureTier } from "./api";

// --- Builder-defined options (label, emoji/logo, from–to range) -------------

export const MAX_TEMPERATURE_TIERS = 20;

/** Pill colours for the built-ins; custom options use the neutral look. */
export const TIER_COLORS: Record<string, { bg: string; color: string; border: string }> = {
  hot: { bg: "#fef2f2", color: "#b91c1c", border: "#fecaca" },
  warm: { bg: "#fffbeb", color: "#b45309", border: "#fde68a" },
  cold: { bg: "#eff6ff", color: "#1d4ed8", border: "#bfdbfe" },
};
export const NEUTRAL_TIER_COLORS = { bg: "#f8fafc", color: "#334155", border: "#e2e8f0" };

/** Predefined icons for lead types (Settings > Lead configuration). */
export const LEAD_TYPE_ICONS: readonly string[] = [
  "🔥", "🌤️", "❄️", "⭐", "💎", "🚀",
  "👍", "👎", "🤝", "💰", "🏠", "🎯",
  "⚡", "🌱", "⏳", "📞", "✅", "❌",
  "🚫", "❓", "🕒", "📅", "🏆", "👀",
];

/**
 * Uploaded lead type icons are shown in a small square (16–18 px), so they
 * must be (nearly) square: a wide logo shrinks to a thin unreadable strip.
 */
export const LEAD_TYPE_ICON_MIN_PX = 64;
export const LEAD_TYPE_ICON_HINT = `Square image, ${LEAD_TYPE_ICON_MIN_PX}×${LEAD_TYPE_ICON_MIN_PX} px or larger`;
const MAX_ICON_ASPECT = 1.25;

/**
 * null when an uploaded icon of this size is fine, else a message. Unknown
 * size (0) passes. Vector (SVG) icons scale without blur: shape only.
 */
export function leadTypeIconSizeError(
  width: number,
  height: number,
  opts: { vector?: boolean } = {},
): string | null {
  if (!width || !height) return null;
  const ratio = Math.max(width, height) / Math.min(width, height);
  if (ratio > MAX_ICON_ASPECT) {
    return `Icons must be square — this image is ${width}×${height} px. Use a square image, e.g. 128×128 px.`;
  }
  if (!opts.vector && Math.min(width, height) < LEAD_TYPE_ICON_MIN_PX) {
    return `Icon is too small (${width}×${height} px). Use at least ${LEAD_TYPE_ICON_MIN_PX}×${LEAD_TYPE_ICON_MIN_PX} px.`;
  }
  return null;
}

/**
 * Width × height of an SVG from its own markup (width/height attributes, else
 * the viewBox). Browsers report a default 300×150 for some SVGs, so the
 * rendered size can't be trusted. [0, 0] when it can't be told.
 */
export function svgDimensions(markup: string): [number, number] {
  const tag = markup.match(/<svg\b[^>]*>/i)?.[0] ?? "";
  // Only plain numbers (or px): "100%" / "2em" can't be measured here.
  const width = tag.match(/\swidth\s*=\s*["']\s*([\d.]+)(?:px)?\s*["']/i);
  const height = tag.match(/\sheight\s*=\s*["']\s*([\d.]+)(?:px)?\s*["']/i);
  const w = width ? Number(width[1]) : 0;
  const h = height ? Number(height[1]) : 0;
  if (w > 0 && h > 0) return [w, h];
  const vb = tag.match(/viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i);
  if (vb) return [Number(vb[1]), Number(vb[2])];
  return [0, 0];
}

/** Label shown for a lead with no lead type picked yet. */
export const NEW_LEAD_TYPE_LABEL = "New";

export function tierColors(id: string | null | undefined) {
  return (id && TIER_COLORS[id]) || NEUTRAL_TIER_COLORS;
}

export function newTierId(): string {
  return `t_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** Plain-words preview: ["2–6 updates → 🔥 Hot Lead", "10+ updates → VIP"]. */
export function describeTemperatureTiers(tiers: LeadTemperatureTier[]): string[] {
  const plural = (n: number) => (n === 1 ? "update" : "updates");
  return tiers
    .filter((t): t is LeadTemperatureTier & { from: number } => t.from != null && t.from > 0)
    .sort((a, b) => a.from - b.from)
    .map((t) => {
      const range =
        t.to == null
          ? `${t.from}+ ${plural(t.from)}`
          : t.to === t.from
            ? `${t.from} ${plural(t.from)}`
            : `${t.from}–${t.to} updates`;
      const icon = t.iconUrl ? "" : t.icon ? `${t.icon} ` : "";
      return `${range} → ${icon}${t.label.trim()}`;
    });
}

/** null when the drafted options are valid, else a message for the form. */
export function temperatureTiersError(tiers: LeadTemperatureTier[]): string | null {
  if (tiers.length > MAX_TEMPERATURE_TIERS) return `At most ${MAX_TEMPERATURE_TIERS} options.`;
  const bad = (v: number | null) => v != null && (!Number.isInteger(v) || v < 1 || v > 1000);
  for (const t of tiers) {
    const name = t.label.trim() || "An option";
    if (!t.label.trim()) return "Every option needs a label.";
    if (t.label.trim().length > 40) return "Keep labels to 40 characters.";
    if (bad(t.from) || bad(t.to)) return "Use whole numbers from 1 to 1000.";
    if (t.from == null && t.to != null) return `${name}: set the "from" number too.`;
    if (t.from != null && t.to != null && t.to < t.from) {
      return `${name}: "to" must not be less than "from".`;
    }
  }
  const ranges = tiers
    .filter((t) => t.from != null)
    .map((t) => ({ label: t.label.trim(), from: t.from as number, to: t.to ?? Infinity }))
    .sort((a, b) => a.from - b.from);
  for (let i = 1; i < ranges.length; i++) {
    if (ranges[i].from <= ranges[i - 1].to) {
      return `${ranges[i - 1].label} and ${ranges[i].label} overlap — ranges must not share a number.`;
    }
  }
  return null;
}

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
