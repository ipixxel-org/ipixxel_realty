import {
  resolveAutoTemperature,
  temperatureRulesError,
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
