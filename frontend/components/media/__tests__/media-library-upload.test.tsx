/**
 * Media Library uploads: the org portal and the Super Admin console share one
 * view, and each must only ever call its own API.
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui/toast";
import { MediaLibraryView } from "../media-library-view";

const auth = vi.hoisted(() => ({ hasPermission: vi.fn() }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => auth }));

const api = vi.hoisted(() => {
  const names = [
    "bulkDeleteAdminMedia", "bulkDeleteOrgMedia", "createAdminMediaUploadUrl", "createOrgMediaUploadUrl",
    "deleteAdminMedia", "deleteOrgMedia", "getAdminMedia", "getAdminMediaStats", "getOrgMedia", "getOrgMediaStats",
    "registerAdminMedia", "registerOrgMedia", "updateAdminMedia", "updateOrgMedia",
  ] as const;
  return Object.fromEntries(names.map((n) => [n, vi.fn()])) as Record<(typeof names)[number], ReturnType<typeof vi.fn>>;
});
vi.mock("@/lib/api", () => api);

const files = [
  new File(["a"], "photo.png", { type: "image/png" }),
  new File(["b"], "brochure.pdf", { type: "application/pdf" }),
  new File(["c"], "tour.mp4", { type: "video/mp4" }),
];

const put = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  auth.hasPermission.mockReturnValue(true);
  const list = { items: [], meta: { total: 0, page: 1, limit: 24, totalPages: 1 } };
  const stats = { totalFiles: 0, totalBytes: 0, totalFormatted: "0 B", categoryBreakdown: {}, folders: [] };
  const signed = { uploadUrl: "https://storage.test/put", publicUrl: "https://cdn.test/f", key: "k", category: "image" };
  for (const fn of [api.getAdminMedia, api.getOrgMedia]) fn.mockResolvedValue(list);
  for (const fn of [api.getAdminMediaStats, api.getOrgMediaStats]) fn.mockResolvedValue(stats);
  for (const fn of [api.createAdminMediaUploadUrl, api.createOrgMediaUploadUrl]) fn.mockResolvedValue(signed);
  for (const fn of [api.registerAdminMedia, api.registerOrgMedia]) fn.mockResolvedValue({});
  put.mockResolvedValue({ ok: true });
  vi.stubGlobal("fetch", put);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const show = (mode: "org" | "admin") => render(<ToastProvider><MediaLibraryView mode={mode} /></ToastProvider>);

describe("Media Library upload", () => {
  it.each([
    ["admin", "Upload Assets", api.createAdminMediaUploadUrl, api.registerAdminMedia, api.createOrgMediaUploadUrl, api.registerOrgMedia],
    ["admin", "Upload Now", api.createAdminMediaUploadUrl, api.registerAdminMedia, api.createOrgMediaUploadUrl, api.registerOrgMedia],
    ["org", "Upload Assets", api.createOrgMediaUploadUrl, api.registerOrgMedia, api.createAdminMediaUploadUrl, api.registerAdminMedia],
    ["org", "Upload Now", api.createOrgMediaUploadUrl, api.registerOrgMedia, api.createAdminMediaUploadUrl, api.registerAdminMedia],
  ] as const)("%s: %s uploads an image, document and video through its own API", async (mode, label, sign, register, otherSign, otherRegister) => {
    show(mode);
    fireEvent.click(await screen.findByRole("button", { name: label }));
    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files } });
    await waitFor(() => expect(register).toHaveBeenCalledTimes(3));
    expect(sign.mock.calls.map(([input]) => input.contentType)).toEqual(["image/png", "application/pdf", "video/mp4"]);
    expect(put).toHaveBeenCalledTimes(3);
    expect(otherSign).not.toHaveBeenCalled();
    expect(otherRegister).not.toHaveBeenCalled();
    expect(await screen.findByText("Upload complete")).toBeInTheDocument();
  });

  it("hides upload from a Platform Team member the API would refuse", async () => {
    auth.hasPermission.mockReturnValue(false);
    show("admin");
    await screen.findByText("No Media Assets Found");
    expect(screen.queryByRole("button", { name: /Upload/ })).toBeNull();
    expect(auth.hasPermission).toHaveBeenCalledWith("admin_templates", "add");
  });

  it("org upload buttons do not depend on console permissions", async () => {
    auth.hasPermission.mockReturnValue(false);
    show("org");
    await screen.findByText("No Media Assets Found");
    expect(screen.getAllByRole("button", { name: /Upload/ })).toHaveLength(2);
  });
});
