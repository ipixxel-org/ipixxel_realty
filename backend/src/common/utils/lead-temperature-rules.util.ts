/**
 * Org rule: lead temperature from how many times the contact resubmitted a
 * form (the lead's Audit updates = submissionCount - 1).
 *
 * Two shapes, both supported:
 *
 * 1. Legacy thresholds (hotFrom / warmFrom / coldFrom): each is "from this
 *    many updates"; null = not used; the highest threshold reached wins:
 *      hot 2 / warm 4 / cold 6  →  0–1 none, 2–3 Hot, 4–5 Warm, 6+ Cold.
 *
 * 2. Tiers (builder-defined): any number of options, each with its own label,
 *    emoji or uploaded logo, and an explicit range "from N to M updates"
 *    (to = null → "N and more"). Ranges may not overlap. When an org has saved
 *    tiers they win; otherwise tiers are derived from the legacy thresholds.
 */

export type LeadTemperatureKey = 'hot' | 'warm' | 'cold';

export interface LeadTemperatureRules {
  hotFrom: number | null;
  warmFrom: number | null;
  coldFrom: number | null;
}

export interface LeadTemperatureTier {
  /** Stable id: 'hot' | 'warm' | 'cold' for the built-ins, anything else for custom. */
  id: string;
  label: string;
  /** Emoji shown when there is no logo. */
  icon: string | null;
  /** Uploaded logo (Media Library public URL); wins over the emoji. */
  iconUrl: string | null;
  /** Inclusive range of Audit updates; from null = this option is not used. */
  from: number | null;
  /** Inclusive upper bound; null = "from and more". */
  to: number | null;
}

export interface LeadTemperatureSettings extends LeadTemperatureRules {
  tiers: LeadTemperatureTier[];
}

export const EMPTY_TEMPERATURE_RULES: LeadTemperatureRules = {
  hotFrom: null,
  warmFrom: null,
  coldFrom: null,
};

export const BUILTIN_TIERS: ReadonlyArray<Omit<LeadTemperatureTier, 'from' | 'to'>> = [
  { id: 'hot', label: 'Hot Lead', icon: '🔥', iconUrl: null },
  { id: 'warm', label: 'Warm Lead', icon: '🌤️', iconUrl: null },
  { id: 'cold', label: 'Cold Lead', icon: '❄️', iconUrl: null },
];

export const MAX_TEMPERATURE_TIERS = 20;
export const MAX_TEMPERATURE_UPDATES = 1000;

export function resolveAutoTemperature(
  updates: number,
  rules: LeadTemperatureRules | null | undefined,
): LeadTemperatureKey | null {
  if (!rules || !Number.isFinite(updates) || updates < 1) return null;
  const candidates: Array<[LeadTemperatureKey, number | null]> = [
    ['hot', rules.hotFrom],
    ['warm', rules.warmFrom],
    ['cold', rules.coldFrom],
  ];
  let best: { key: LeadTemperatureKey; from: number } | null = null;
  for (const [key, from] of candidates) {
    if (from == null || from < 1 || updates < from) continue;
    if (!best || from > best.from) best = { key, from };
  }
  return best?.key ?? null;
}

/** null when valid, else a message: thresholds must be distinct when set. */
export function temperatureRulesError(rules: LeadTemperatureRules): string | null {
  const set = [rules.hotFrom, rules.warmFrom, rules.coldFrom].filter(
    (v): v is number => v != null,
  );
  if (new Set(set).size !== set.length) {
    return 'Each temperature needs a different number of updates.';
  }
  return null;
}

/**
 * The legacy thresholds as tiers with explicit ranges (same result as
 * resolveAutoTemperature). Always returns the three built-ins, in order.
 */
export function tiersFromLegacy(
  rules: LeadTemperatureRules | null | undefined,
): LeadTemperatureTier[] {
  const r = rules ?? EMPTY_TEMPERATURE_RULES;
  const fromOf: Record<string, number | null> = {
    hot: r.hotFrom,
    warm: r.warmFrom,
    cold: r.coldFrom,
  };
  const used = Object.values(fromOf)
    .filter((v): v is number => v != null && v >= 1)
    .sort((a, b) => a - b);
  return BUILTIN_TIERS.map((b) => {
    const from = fromOf[b.id];
    if (from == null || from < 1) return { ...b, from: null, to: null };
    const next = used.find((v) => v > from);
    return { ...b, from, to: next == null ? null : next - 1 };
  });
}

/** Parse the stored JSON column; anything malformed is dropped. */
export function parseStoredTiers(raw: unknown): LeadTemperatureTier[] | null {
  if (!Array.isArray(raw)) return null;
  const out: LeadTemperatureTier[] = [];
  for (const t of raw) {
    if (!t || typeof t !== 'object') continue;
    const o = t as Record<string, unknown>;
    if (typeof o.id !== 'string' || typeof o.label !== 'string') continue;
    const num = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) ? v : null);
    out.push({
      id: o.id,
      label: o.label,
      icon: typeof o.icon === 'string' && o.icon ? o.icon : null,
      iconUrl: typeof o.iconUrl === 'string' && o.iconUrl ? o.iconUrl : null,
      from: num(o.from),
      to: num(o.to),
    });
  }
  return out;
}

/** The tier whose range holds this many updates, or null. */
export function resolveTemperatureTier(
  updates: number,
  tiers: LeadTemperatureTier[] | null | undefined,
): LeadTemperatureTier | null {
  if (!tiers || !Number.isFinite(updates) || updates < 1) return null;
  for (const t of tiers) {
    if (t.from == null || t.from < 1) continue;
    if (updates >= t.from && (t.to == null || updates <= t.to)) return t;
  }
  return null;
}

/** null when the tiers are valid, else a message. */
export function temperatureTiersError(tiers: LeadTemperatureTier[]): string | null {
  if (tiers.length > MAX_TEMPERATURE_TIERS) {
    return `At most ${MAX_TEMPERATURE_TIERS} options.`;
  }
  const ids = new Set<string>();
  for (const t of tiers) {
    if (!t.id || ids.has(t.id)) return 'Each option needs its own id.';
    ids.add(t.id);
    if (!t.label.trim()) return 'Every option needs a label.';
    if (t.label.trim().length > 40) return 'Keep labels to 40 characters.';
    if (t.iconUrl && !/^https?:\/\//i.test(t.iconUrl)) return 'The logo must be an uploaded image.';
    const bad = (v: number | null) =>
      v != null && (!Number.isInteger(v) || v < 1 || v > MAX_TEMPERATURE_UPDATES);
    if (bad(t.from) || bad(t.to)) {
      return `Use whole numbers from 1 to ${MAX_TEMPERATURE_UPDATES}.`;
    }
    if (t.from == null && t.to != null) return `${t.label.trim()}: set the "from" number too.`;
    if (t.from != null && t.to != null && t.to < t.from) {
      return `${t.label.trim()}: "to" must not be less than "from".`;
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

/** Legacy columns kept in step with the built-in tiers (older readers). */
export function legacyFromTiers(tiers: LeadTemperatureTier[]): LeadTemperatureRules {
  const fromOf = (id: string) => tiers.find((t) => t.id === id)?.from ?? null;
  return { hotFrom: fromOf('hot'), warmFrom: fromOf('warm'), coldFrom: fromOf('cold') };
}
