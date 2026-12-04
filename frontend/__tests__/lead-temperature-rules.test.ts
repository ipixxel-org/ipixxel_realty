import { describe, expect, it } from "vitest";
import { describeTemperatureRules, temperatureRulesError } from "@/lib/lead-temperature-rules";

describe("describeTemperatureRules", () => {
  it("explains the user's example: hot 2, warm 4, cold 6", () => {
    expect(describeTemperatureRules({ hotFrom: 2, warmFrom: 4, coldFrom: 6 })).toEqual([
      "2–3 updates → 🔥 Hot Lead",
      "4–5 updates → 🌤️ Warm Lead",
      "6+ updates → ❄️ Cold Lead",
    ]);
  });

  it("orders by number, whatever temperature it is", () => {
    expect(describeTemperatureRules({ hotFrom: 5, warmFrom: 2, coldFrom: 1 })).toEqual([
      "1 update → ❄️ Cold Lead",
      "2–4 updates → 🌤️ Warm Lead",
      "5+ updates → 🔥 Hot Lead",
    ]);
  });

  it("skips blank temperatures, and is empty when none is set", () => {
    expect(describeTemperatureRules({ hotFrom: 3, warmFrom: null, coldFrom: null })).toEqual([
      "3+ updates → 🔥 Hot Lead",
    ]);
    expect(describeTemperatureRules({ hotFrom: null, warmFrom: null, coldFrom: null })).toEqual([]);
  });
});

describe("temperatureRulesError", () => {
  it("rejects repeats, decimals and out-of-range numbers", () => {
    expect(temperatureRulesError({ hotFrom: 2, warmFrom: 2, coldFrom: null })).toMatch(/different/);
    expect(temperatureRulesError({ hotFrom: 1.5, warmFrom: null, coldFrom: null })).toMatch(/whole/);
    expect(temperatureRulesError({ hotFrom: 0, warmFrom: null, coldFrom: null })).toMatch(/whole/);
  });

  it("accepts valid or blank values", () => {
    expect(temperatureRulesError({ hotFrom: 2, warmFrom: 4, coldFrom: 6 })).toBeNull();
    expect(temperatureRulesError({ hotFrom: null, warmFrom: null, coldFrom: null })).toBeNull();
  });
});
