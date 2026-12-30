import { describe, expect, it } from "vitest";
import { deletedProjectLabel, externalProjectLabel } from "@/lib/external-lead-label";
import { assigneeOptionLabel } from "@/lib/assignee-label";

describe("externalProjectLabel", () => {
  it("shows the project name set for the external website", () => {
    expect(externalProjectLabel({ embedProjectName: "Saritha Serena", formName: "Get Price" })).toBe(
      "Saritha Serena (External)",
    );
  });

  it("falls back to the form name when no project name is set", () => {
    expect(externalProjectLabel({ embedProjectName: null, formName: "Get Price" })).toBe("External (Get Price)");
    expect(externalProjectLabel({ embedProjectName: "  ", formName: "Get Price" })).toBe("External (Get Price)");
  });

  it("says just External with neither", () => {
    expect(externalProjectLabel({ embedProjectName: null, formName: null })).toBe("External");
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

describe("deletedProjectLabel", () => {
  const base = { project: null, embedProjectName: null, formName: "Get Price" };
  it("adds (Deleted) to a deleted project's name", () => {
    expect(deletedProjectLabel({ ...base, deletedProjectName: "Saritha" })).toBe("Saritha (Deleted)");
  });
  it("adds (Deleted) to an external lead whose form was deleted", () => {
    expect(
      deletedProjectLabel({ ...base, embedProjectName: "Sobha", externalEmbed: true, deletedFormName: "Get Price" }),
    ).toBe("Sobha (External) (Deleted)");
  });
  it("is null for every other lead, or once linked to another project", () => {
    expect(deletedProjectLabel(base)).toBeNull();
    expect(
      deletedProjectLabel({ ...base, project: { id: "p2", name: "Sobha" }, deletedProjectName: "Saritha" }),
    ).toBeNull();
  });
});
