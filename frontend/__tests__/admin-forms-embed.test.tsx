import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import SuperAdminFormsPage from "@/app/admin-console/forms/page";
import { newFormDefinition } from "@/lib/openpage/forms-store";
import type { BackedForm } from "@/lib/openpage/forms-backend";

const ensureFormLibrary = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() }, Toaster: () => null }));
vi.mock("@/lib/openpage/forms-backend", () => ({
  ensureFormLibrary,
  createFormDef: vi.fn(),
  deleteFormDef: vi.fn(),
  duplicateFormDef: vi.fn(),
}));

const ROW_ID = "0b6f3c52-7a0e-4b53-9a55-6f7f0c1d2e3f";
const form = {
  ...newFormDefinition(undefined, "Site visit"),
  id: "form-site-visit",
  embed: { id: "emb-site-visit", allowExternal: true },
  backendId: ROW_ID,
} as BackedForm;

let writeText: ReturnType<typeof vi.fn>;

beforeEach(() => {
  ensureFormLibrary.mockResolvedValue([form]);
  // jsdom has no IntersectionObserver; the page's Reveal wrapper uses it.
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  // Any API call here would be the website (domain) flow, which Super Admin doesn't use.
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("no API calls expected")));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function openEmbed() {
  render(<SuperAdminFormsPage />);
  fireEvent.click(await screen.findByTitle("Get Embed Code"));
  return screen.getByRole("dialog");
}

describe("Super Admin forms → Embed", () => {
  it("shows the code tabs, with no website to add or verify", async () => {
    const dialog = await openEmbed();
    for (const tab of ["HTML Script Tag", "iFrame Code", "React Shortcode", "Embed ID Only"]) {
      expect(within(dialog).getByRole("button", { name: tab })).toBeInTheDocument();
    }
    expect(within(dialog).queryByLabelText("Website domain")).toBeNull();
    expect(within(dialog).queryByText(/External website/)).toBeNull();
    expect(within(dialog).queryByText(/Add website/)).toBeNull();
    expect(within(dialog).getByText(new RegExp(`data-form="${ROW_ID}"`))).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("switches tabs and copies the code shown", async () => {
    const dialog = await openEmbed();
    fireEvent.click(within(dialog).getByRole("button", { name: "iFrame Code" }));
    expect(within(dialog).getByText(new RegExp(`/embed/form/${ROW_ID}`))).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "React Shortcode" }));
    expect(within(dialog).getByText(`[prestate-form id="${ROW_ID}"]`)).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Embed ID Only" }));
    expect(within(dialog).getByText("emb-site-visit")).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: /Copy Code/ }));
    expect(writeText).toHaveBeenCalledWith("emb-site-visit");
    expect(within(dialog).getByRole("button", { name: /Copied/ })).toBeInTheDocument();
  });
});
