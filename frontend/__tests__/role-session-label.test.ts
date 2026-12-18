import { describe, expect, it } from "vitest";
import { isBuiltInRoleKey, labelForRoleKey, sessionRoleFromKeys } from "@/lib/role-session";

describe("role labels in the header", () => {
  it("drops the org id from a custom role's key", () => {
    expect(labelForRoleKey("org_a1c222fc_xyz")).toBe("Xyz");
    expect(labelForRoleKey("org_a1c222fc_site_visit_team")).toBe("Site Visit Team");
    expect(sessionRoleFromKeys(["org_a1c222fc_xyz"], "a1c222fc-c49e", "completed")).toEqual({
      role: "team_member",
      roleLabel: "Xyz",
    });
  });

  it("keeps the built-in labels", () => {
    expect(labelForRoleKey("sales")).toBe("Sales");
    expect(labelForRoleKey("telecaller")).toBe("Telecaller");
    expect(labelForRoleKey("manager")).toBe("Manager");
    expect(labelForRoleKey(null)).toBe("Team Member");
    expect(sessionRoleFromKeys(["admin"], "o", "completed").roleLabel).toBe("Organisation Admin");
    expect(isBuiltInRoleKey("sales")).toBe(true);
    expect(isBuiltInRoleKey("org_a1c222fc_xyz")).toBe(false);
  });
});
