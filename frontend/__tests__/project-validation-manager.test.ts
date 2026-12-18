import { describe, expect, it } from "vitest";
import { allMissing, projectRequirements } from "@/lib/project-validation";

describe("project required-field rules — Project manager", () => {
  it("never requires a manager, whether or not the org has managers", () => {
    const base = { name: "P", projectType: "Apartments", currency: "INR", status: "active", priceMin: "1", address: "A", city: "C", managerId: "" };
    expect(allMissing(projectRequirements({ ...base, noManagers: false }))).toEqual([]);
    expect(allMissing(projectRequirements({ ...base, noManagers: true }))).toEqual([]);
  });
});
