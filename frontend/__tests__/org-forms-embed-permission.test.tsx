import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Lead Forms > Embed code: the </> button (grid card and table row) and the
// popup behind it show only for members who hold it.

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/org/forms",
}));

const perms = vi.hoisted(() => ({ allowed: [] as string[] }));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({
    user: { id: "u1" },
    isLoading: false,
    hasPermission: (m: string, a: string) => m === "forms" && perms.allowed.includes(a),
  }),
}));

vi.mock("@/lib/openpage/forms-backend", () => ({
  ensureFormLibrary: vi.fn(async () => [
    { id: "f1", backendId: "form-1", name: "Get Price", fields: [], enabled: true },
  ]),
  createFormDef: vi.fn(),
  duplicateFormDef: vi.fn(),
  deleteFormDef: vi.fn(),
}));
vi.mock("@/components/forms/FormWebsite", () => ({
  useFormWebsites: () => ({ websites: {}, reload: vi.fn() }),
  FormWebsiteLabel: () => null,
}));
vi.mock("@/components/forms/FormPages", () => ({
  useFormPages: () => ({}),
  FormPagesLabel: () => null,
}));
vi.mock("@/components/forms/EmbedCodePanel", () => ({
  EmbedCodePanel: ({ canEdit }: { canEdit: boolean }) => (
    <div data-testid="embed-panel">{canEdit ? "can set up" : "read only"}</div>
  ),
}));

import OrgFormsPage from "@/app/org/forms/page";

async function renderWith(allowed: string[]) {
  perms.allowed = allowed;
  render(<OrgFormsPage />);
  await waitFor(() => expect(screen.getAllByText("Get Price").length).toBeGreaterThan(0));
}

describe("Lead Forms > Embed code", () => {
  beforeEach(() => {
    // jsdom has no IntersectionObserver; the page's Reveal wrapper uses it.
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });

  it("hides the embed button without Embed code, even with Edit", async () => {
    await renderWith(["view", "add", "edit", "delete"]);
    expect(screen.queryByTitle("Get Embed Code")).toBeNull();
  });

  it("shows it with Embed code, and the popup can set up a website", async () => {
    await renderWith(["view", "embed"]);
    fireEvent.click(screen.getByTitle("Get Embed Code"));
    expect(await screen.findByTestId("embed-panel")).toHaveTextContent("can set up");
  });

  it("table view follows the same rule", async () => {
    await renderWith(["view", "edit", "embed"]);
    fireEvent.click(screen.getByTitle(/table|list/i));
    expect(await screen.findByTitle("Embed Code")).toBeInTheDocument();
    cleanup();

    await renderWith(["view", "edit"]);
    fireEvent.click(screen.getByTitle(/table|list/i));
    expect(screen.queryByTitle("Embed Code")).toBeNull();
  });
});
