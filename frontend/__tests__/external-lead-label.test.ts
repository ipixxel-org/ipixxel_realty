import { describe, expect, it } from "vitest";
import { externalProjectLabel } from "@/lib/external-lead-label";
import { assigneeOptionLabel } from "@/lib/assignee-label";

describe("externalProjectLabel", () => {
  it("shows the project name set for the external website", () => {
    expect(externalProjectLabel({ embedProjectName: "Saritha Serena", formName: "Get Price" })).toBe(
      "Saritha Serena (External page)",
    );
  });

  it("falls back to the form name when no project name is set", () => {
    expect(externalProjectLabel({ embedProjectName: null, formName: "Get Price" })).toBe("External page (Get Price)");
    expect(externalProjectLabel({ embedProjectName: "  ", formName: "Get Price" })).toBe("External page (Get Price)");
  });

  it("says just External page with neither", () => {
    expect(externalProjectLabel({ embedProjectName: null, formName: null })).toBe("External page");
  });
});

describe("assigneeOptionLabel", () => {
  it("shows who is Sales, Telecaller or Manager", () => {
    expect(assigneeOptionLabel({ name: "Aman Verma", role: { key: "sales", name: "Sales" } })).toBe("Aman Verma (Sales)");
    expect(assigneeOptionLabel({ name: "Pooja Joshi", role: { key: "telecaller", name: "Telecaller" } })).toBe(
      "Pooja Joshi (Telecaller)",
    );
    expect(assigneeOptionLabel({ name: "Ripan Nayak", role: { key: "manager", name: "Manager" } })).toBe(
      "Ripan Nayak (Manager)",
    );
  });

  it("keeps the org admin tag, and a bare name without a role", () => {
    expect(assigneeOptionLabel({ name: "Rakesh", role: { key: "admin", name: "Admin" } })).toBe("Rakesh (orgadmin)");
    expect(assigneeOptionLabel({ name: "Kiran", role: null })).toBe("Kiran");
  });
});
