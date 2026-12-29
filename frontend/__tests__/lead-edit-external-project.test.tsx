import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "lead-1" }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));
// Lead Center pills the member holds; everything unless a test narrows it.
const perms = vi.hoisted(() => ({ admin: true, allowed: null as string[] | null }));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({
    user: { id: "u1" },
    isLoading: false,
    hasPermission: (_m: string, a: string) => perms.allowed === null || perms.allowed.includes(a),
  }),
}));
vi.mock("@/lib/session", () => ({ isOrgAdmin: () => perms.admin }));

const lead = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock("@/lib/api", async (orig) => ({
  ...(await orig<typeof import("@/lib/api")>()),
  getCrmLead: vi.fn(async () => lead.current),
  apiFetch: vi.fn(async (path: string) =>
    path.startsWith("/org/units")
      ? { data: [{ id: "u1", configuration: "1 BHK", unitNo: "A-190" }] }
      : { data: [{ id: "p1", name: "Sobha One", managerId: null, manager: null }] },
  ),
  updateCrmLead: vi.fn(async () => ({})),
  getCrmAssignableUsers: vi.fn(async () => ({ data: [] })),
  getLeadTemperatureOptions: vi.fn(async () => []),
  getOrgCatalogOptions: vi.fn(async () => []),
}));

import { updateCrmLead } from "@/lib/api";
import OrgLeadEditPage from "@/app/org/leads/[id]/edit/page";

function makeLead(over: Record<string, unknown>) {
  return {
    id: "lead-1",
    status: "new",
    data: { fullName: "Asha", phone: "9876543210" },
    projectId: null,
    project: null,
    formName: "Get Price",
    embedProjectName: "Saritha Serena",
    externalEmbed: true,
    tags: [],
    configurations: [],
    ...over,
  };
}

const projectSelect = () => screen.getByLabelText<HTMLSelectElement>("Project or standalone unit");

describe("Lead edit: Project or standalone unit", () => {
  it("shows an external lead's project as Project name (External)", async () => {
    lead.current = makeLead({});
    render(<OrgLeadEditPage />);
    await waitFor(() => expect(projectSelect().selectedOptions[0]?.textContent).toBe("Saritha Serena (External)"));
    expect(projectSelect().value).toBe("");
  });

  it("falls back to External (form name) without a project name", async () => {
    lead.current = makeLead({ embedProjectName: null });
    render(<OrgLeadEditPage />);
    await waitFor(() => expect(projectSelect().selectedOptions[0]?.textContent).toBe("External (Get Price)"));
  });

  it("keeps No project for other leads, and a linked project as is", async () => {
    lead.current = makeLead({ externalEmbed: false });
    const { unmount } = render(<OrgLeadEditPage />);
    await waitFor(() => expect(projectSelect().selectedOptions[0]?.textContent).toBe("No project"));
    unmount();
    lead.current = makeLead({ projectId: "p1", project: { id: "p1", name: "Sobha One" } });
    render(<OrgLeadEditPage />);
    await waitFor(() => expect(projectSelect().selectedOptions[0]?.textContent).toBe("Sobha One"));
  });

  const save = async () => {
    vi.mocked(updateCrmLead).mockClear();
    fireEvent.click(screen.getAllByRole("button", { name: /save changes/i })[0]);
    await waitFor(() => expect(updateCrmLead).toHaveBeenCalled());
    return vi.mocked(updateCrmLead).mock.calls[0][1];
  };

  it("moves a project lead to a standalone unit", async () => {
    lead.current = makeLead({ projectId: "p1", project: { id: "p1", name: "Sobha One" } });
    render(<OrgLeadEditPage />);
    await screen.findByRole("option", { name: "1 BHK · A-190" });
    fireEvent.change(projectSelect(), { target: { value: "unit:u1" } });
    expect(await save()).toMatchObject({ projectId: null, unitId: "u1", assignedToId: null });
  });

  it("shows a lead's unit, and moves it to a project", async () => {
    lead.current = makeLead({ externalEmbed: false, standaloneUnit: { id: "u1", label: "1 BHK · A-190" } });
    render(<OrgLeadEditPage />);
    await waitFor(() => expect(projectSelect().selectedOptions[0]?.textContent).toBe("1 BHK · A-190"));
    await screen.findByRole("option", { name: "Sobha One" });
    fireEvent.change(projectSelect(), { target: { value: "project:p1" } });
    expect(await save()).toMatchObject({ projectId: "p1", unitId: null });
  });

  it("does not send the unit when it was not changed", async () => {
    lead.current = makeLead({ projectId: "p1", project: { id: "p1", name: "Sobha One" } });
    render(<OrgLeadEditPage />);
    await screen.findByRole("option", { name: "Sobha One" });
    expect(await save()).not.toHaveProperty("unitId");
  });
});

describe("Lead edit: Lead Center > Status", () => {
  const statusSelect = () => screen.getByText("Pipeline status").parentElement!.querySelector("select")!;

  it("locks the pipeline status for a member with Edit but not Status", async () => {
    perms.admin = false;
    perms.allowed = ["view", "edit"];
    try {
      lead.current = makeLead({ externalEmbed: false });
      render(<OrgLeadEditPage />);
      await waitFor(() => expect(statusSelect()).toBeDisabled());
    } finally {
      perms.admin = true;
      perms.allowed = null;
    }
  });

  it("leaves it open with Status", async () => {
    perms.admin = false;
    perms.allowed = ["view", "edit", "status"];
    try {
      lead.current = makeLead({ externalEmbed: false });
      render(<OrgLeadEditPage />);
      await waitFor(() => expect(statusSelect()).not.toBeDisabled());
    } finally {
      perms.admin = true;
      perms.allowed = null;
    }
  });
});
