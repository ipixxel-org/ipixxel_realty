import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

class NoopIntersectionObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() { return []; }
  root = null;
  rootMargin = "";
  thresholds = [];
}
vi.stubGlobal("IntersectionObserver", NoopIntersectionObserver);

vi.mock("next/navigation", () => ({
  useParams: () => ({ unitId: "unit-1" }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ accessToken: "t", user: { org_id: "org-1" }, hasPermission: () => true }),
}));

const ADMIN = { id: "admin-1", name: "Rakesh Kumar Nayak" };
const cand = (id: string, name: string, key: string, roleName = key) => ({
  id, name, firstName: name, lastName: null, email: `${id}@x.test`, role: { key, name: roleName }, projects: [],
});
const MANAGERS = [cand("mgr-1", "Milu Nayak", "manager", "Manager"), cand("mgr-2", "Ripan Nayak", "manager", "Manager")];
const AGENTS = [
  cand("ag-1", "Dilu Nayak", "telecaller", "Telecaller"),
  cand("ag-2", "Subham Nayak", "sales", "Sales"),
  cand("ag-3", "pranab test", "org_a1c222fc_xyz", "xyz"),
];

const api = vi.hoisted(() => ({
  unit: {} as Record<string, unknown>,
  updateStandaloneUnit: vi.fn(),
}));
vi.mock("@/lib/api", async (orig) => ({
  ...(await orig<typeof import("@/lib/api")>()),
  getStandaloneUnit: vi.fn(async () => api.unit),
  updateStandaloneUnit: api.updateStandaloneUnit,
  getOrgCatalogOptions: vi.fn(async () => [
    { id: "c1", orgId: "org-1", category: "unit_type", label: "2 BHK", sortOrder: 0, createdAt: "", updatedAt: "" },
  ]),
  getProjectManagerCandidates: vi.fn(async () => ({ data: MANAGERS, total: 2, defaultOwner: ADMIN })),
  getProjectSalesAgentCandidates: vi.fn(async () => ({ data: AGENTS, total: 3 })),
}));

const { default: StandaloneUnitPage } = await import("@/app/org/units/[unitId]/page");

function unit(over: Record<string, unknown> = {}) {
  return {
    id: "unit-1", orgId: "org-1", projectId: null, currency: null, configuration: "2 BHK", variantLabel: null,
    unitNo: "A-101", tower: null, floor: null, facing: null, parking: null, price: null, pricePerArea: null,
    areaUnit: null, area: null, customFields: {}, addressLine: null, ownerName: null, notes: null,
    floorPlanUrl: null, galleryUrls: [], status: "available", managerId: null, manager: null, salesAgentIds: [],
    createdById: null, updatedById: null, createdBy: null, updatedBy: null, createdAt: "", updatedAt: "",
    ...over,
  };
}

async function openEdit() {
  render(<StandaloneUnitPage />);
  fireEvent.click(await screen.findByRole("button", { name: /Edit/ }));
  await screen.findByRole("radiogroup", { name: "Manager" });
}

beforeEach(() => {
  api.updateStandaloneUnit.mockReset();
  api.updateStandaloneUnit.mockImplementation(async (_id: string, body: Record<string, unknown>) => unit(body));
});

describe("standalone unit — Team & access, same as a project", () => {
  it("offers only Managers as manager cards, and every non-admin agent incl. custom roles", async () => {
    api.unit = unit();
    await openEdit();
    expect(screen.getByRole("radio", { name: /Milu Nayak/ })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Ripan Nayak/ })).toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: /Rakesh/ })).toBeNull();
    expect(screen.getByRole("checkbox", { name: /pranab test/ })).toHaveTextContent("xyz");
    expect(screen.getByRole("checkbox", { name: /Dilu Nayak/ })).toHaveTextContent("Telecaller");
  });

  it("names the admin when nothing is picked, and hides the note once a manager or agent is", async () => {
    api.unit = unit();
    await openEdit();
    expect(screen.getByRole("status")).toHaveTextContent("this unit will be assigned to Rakesh Kumar Nayak (Admin)");
    fireEvent.click(screen.getByRole("radio", { name: /Milu Nayak/ }));
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: /Milu Nayak/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /pranab test/ }));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("shows an auto-assigned admin as no manager, and saves the picks", async () => {
    api.unit = unit({ managerId: ADMIN.id, manager: { id: ADMIN.id, name: ADMIN.name } });
    await openEdit();
    expect(screen.queryByRole("radio", { name: /Rakesh/ })).toBeNull();
    expect(screen.getAllByRole("radio").every((r) => r.getAttribute("aria-checked") === "false")).toBe(true);
    expect(screen.getByRole("status")).toHaveTextContent("Rakesh Kumar Nayak (Admin)");

    fireEvent.click(screen.getByRole("checkbox", { name: /pranab test/ }));
    fireEvent.click(screen.getByRole("button", { name: /Save changes/ }));
    await waitFor(() => expect(api.updateStandaloneUnit).toHaveBeenCalled());
    expect(api.updateStandaloneUnit.mock.calls[0][1]).toMatchObject({ managerId: null, salesAgentIds: ["ag-3"] });
  });

  it("keeps a real current manager selected and saved", async () => {
    api.unit = unit({ managerId: "mgr-2", manager: { id: "mgr-2", name: "Ripan Nayak" }, salesAgentIds: ["ag-1"] });
    await openEdit();
    expect(screen.getByRole("radio", { name: /Ripan Nayak/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Save changes/ }));
    await waitFor(() => expect(api.updateStandaloneUnit).toHaveBeenCalled());
    expect(api.updateStandaloneUnit.mock.calls[0][1]).toMatchObject({ managerId: "mgr-2", salesAgentIds: ["ag-1"] });
  });
});
