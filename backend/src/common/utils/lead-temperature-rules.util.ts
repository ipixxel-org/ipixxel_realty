/**
 * Org rule: lead temperature from how many times the contact resubmitted a
 * form (the lead's Audit updates = submissionCount - 1).
 *
 * Each threshold is "from this many updates"; null = that temperature is not
 * used. The highest threshold the lead has reached wins:
 *   hot 2 / warm 4 / cold 6  →  0–1 none, 2–3 Hot, 4–5 Warm, 6+ Cold.
 */

export type LeadTemperatureKey = 'hot' | 'warm' | 'cold';

export interface LeadTemperatureRules {
  hotFrom: number | null;
  warmFrom: number | null;
  coldFrom: number | null;
}

export const EMPTY_TEMPERATURE_RULES: LeadTemperatureRules = {
  hotFrom: null,
  warmFrom: null,
  coldFrom: null,
};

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
