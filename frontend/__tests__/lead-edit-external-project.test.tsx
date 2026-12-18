import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "lead-1" }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: { id: "u1" }, isLoading: false, hasPermission: () => true }),
}));
vi.mock("@/lib/session", () => ({ isOrgAdmin: () => true }));

const lead = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock("@/lib/api", async (orig) => ({
  ...(await orig<typeof import("@/lib/api")>()),
  getCrmLead: vi.fn(async () => lead.current),
  apiFetch: vi.fn(async () => ({ data: [{ id: "p1", name: "Sobha One", managerId: null, manager: null }] })),
  getCrmAssignableUsers: vi.fn(async () => ({ data: [] })),
  getLeadTemperatureOptions: vi.fn(async () => []),
  getOrgCatalogOptions: vi.fn(async () => []),
}));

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

const projectSelect = () => screen.getByText("Project of interest").parentElement!.querySelector("select")!;

describe("Lead edit: Project of interest", () => {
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
});
