import {
  legacyFromTiers,
  parseStoredTiers,
  resolveAutoTemperature,
  resolveTemperatureTier,
  temperatureRulesError,
  temperatureTiersError,
  tiersFromLegacy,
} from './lead-temperature-rules.util';

describe('resolveAutoTemperature', () => {
  const rules = { hotFrom: 2, warmFrom: 4, coldFrom: 6 };

  it('picks the highest threshold reached', () => {
    expect(resolveAutoTemperature(1, rules)).toBeNull();
    expect(resolveAutoTemperature(2, rules)).toBe('hot');
    expect(resolveAutoTemperature(3, rules)).toBe('hot');
    expect(resolveAutoTemperature(4, rules)).toBe('warm');
    expect(resolveAutoTemperature(5, rules)).toBe('warm');
    expect(resolveAutoTemperature(6, rules)).toBe('cold');
    expect(resolveAutoTemperature(40, rules)).toBe('cold');
  });

  it('works in any order, e.g. more updates = hotter', () => {
    const rising = { hotFrom: 5, warmFrom: 3, coldFrom: 1 };
    expect(resolveAutoTemperature(1, rising)).toBe('cold');
    expect(resolveAutoTemperature(3, rising)).toBe('warm');
    expect(resolveAutoTemperature(7, rising)).toBe('hot');
  });

  it('skips temperatures that are switched off', () => {
    expect(resolveAutoTemperature(9, { hotFrom: 2, warmFrom: null, coldFrom: null })).toBe('hot');
  });

  it('returns null with no rule or no updates', () => {
    expect(resolveAutoTemperature(3, null)).toBeNull();
    expect(resolveAutoTemperature(0, rules)).toBeNull();
    expect(resolveAutoTemperature(3, { hotFrom: null, warmFrom: null, coldFrom: null })).toBeNull();
  });
});

describe('temperatureRulesError', () => {
  it('rejects two temperatures on the same number', () => {
    expect(temperatureRulesError({ hotFrom: 2, warmFrom: 2, coldFrom: null })).toMatch(/different/);
  });

  it('accepts distinct or blank thresholds', () => {
    expect(temperatureRulesError({ hotFrom: 2, warmFrom: 4, coldFrom: 6 })).toBeNull();
    expect(temperatureRulesError({ hotFrom: null, warmFrom: null, coldFrom: null })).toBeNull();
  });
});

describe('tiers (builder-defined options)', () => {
  const tier = (id: string, from: number | null, to: number | null) => ({
    id,
    label: id.toUpperCase(),
    icon: null,
    iconUrl: null,
    from,
    to,
  });

  it('derives ranges from the legacy thresholds, same result as before', () => {
    const tiers = tiersFromLegacy({ hotFrom: 2, warmFrom: 4, coldFrom: 6 });
    expect(tiers.map((t) => [t.id, t.from, t.to])).toEqual([
      ['hot', 2, 3],
      ['warm', 4, 5],
      ['cold', 6, null],
    ]);
    for (const n of [1, 2, 3, 4, 5, 6, 40]) {
      expect(resolveTemperatureTier(n, tiers)?.id ?? null).toBe(
        resolveAutoTemperature(n, { hotFrom: 2, warmFrom: 4, coldFrom: 6 }),
      );
    }
    expect(tiersFromLegacy(null).every((t) => t.from === null)).toBe(true);
  });

  it('resolves explicit ranges, with gaps and an open top', () => {
    const tiers = [tier('hot', 2, 6), tier('vip', 10, null)];
    expect(resolveTemperatureTier(1, tiers)).toBeNull();
    expect(resolveTemperatureTier(2, tiers)?.id).toBe('hot');
    expect(resolveTemperatureTier(6, tiers)?.id).toBe('hot');
    expect(resolveTemperatureTier(8, tiers)).toBeNull();
    expect(resolveTemperatureTier(99, tiers)?.id).toBe('vip');
    expect(resolveTemperatureTier(0, tiers)).toBeNull();
  });

  it('rejects overlaps, reversed ranges, blank labels and duplicate ids', () => {
    expect(temperatureTiersError([tier('a', 2, 6), tier('b', 6, 9)])).toMatch(/overlap/);
    expect(temperatureTiersError([tier('a', 2, null), tier('b', 9, 12)])).toMatch(/overlap/);
    expect(temperatureTiersError([tier('a', 6, 2)])).toMatch(/less than/);
    expect(temperatureTiersError([{ ...tier('a', 1, 2), label: ' ' }])).toMatch(/label/);
    expect(temperatureTiersError([tier('a', 1, 2), tier('a', 3, 4)])).toMatch(/id/);
    expect(temperatureTiersError([tier('a', null, 4)])).toMatch(/from/);
    expect(temperatureTiersError([{ ...tier('a', 1, 2), iconUrl: 'javascript:x' }])).toMatch(/logo/);
  });

  it('accepts valid tiers and unused (blank) options', () => {
    expect(temperatureTiersError([tier('hot', 2, 6), tier('warm', 7, 9), tier('x', null, null)])).toBeNull();
  });

  it('keeps the legacy columns in step and drops malformed stored rows', () => {
    expect(legacyFromTiers([tier('hot', 2, 6), tier('vip', 7, null)])).toEqual({
      hotFrom: 2,
      warmFrom: null,
      coldFrom: null,
    });
    expect(parseStoredTiers(null)).toBeNull();
    expect(parseStoredTiers([{ id: 1 }, tier('ok', 1, 2)])).toEqual([tier('ok', 1, 2)]);
  });
});
