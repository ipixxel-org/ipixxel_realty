import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import OrgFormEditorPage from "@/app/org/forms/[id]/page";
import SuperAdminFormEditorPage from "@/app/admin-console/forms/[id]/page";
import { FormSavedNotice } from "@/components/forms/FormNotice";
import { newFormDefinition } from "@/lib/openpage/forms-store";

const push = vi.hoisted(() => vi.fn());
const sonner = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
const getFormDef = vi.hoisted(() => vi.fn());
const saveFormDef = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push }),
  useParams: () => ({ id: "row-1" }),
}));
vi.mock("sonner", () => ({ toast: sonner, Toaster: () => null }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ hasPermission: () => true }) }));
vi.mock("@/lib/openpage/forms-backend", () => ({ getFormDef, saveFormDef }));

const form = { ...newFormDefinition(undefined, "Site visit"), backendId: "row-1" };

beforeEach(() => {
  window.sessionStorage.clear();
  vi.clearAllMocks();
  getFormDef.mockResolvedValue(form);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe.each([
  ["org", OrgFormEditorPage, "/org/forms", "Back to Lead Forms"],
  ["admin", SuperAdminFormEditorPage, "/admin-console/forms", "Back to Forms"],
] as const)("saving a form (%s)", (scope, Page, listHref, backLabel) => {
  const openEditor = async () => {
    const view = render(
      <Suspense>
        <Page />
      </Suspense>,
    );
    await screen.findByRole("button", { name: "Save Form" });
    return view;
  };
  const clickSave = () => fireEvent.click(screen.getByRole("button", { name: "Save Form" }));

  it("goes to the list only once it's saved, and shows the message there once", async () => {
    let finish!: (saved: typeof form) => void;
    saveFormDef.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await openEditor();
    expect(screen.getByRole("link", { name: backLabel })).toHaveAttribute("href", listHref);

    clickSave();
    const button = await screen.findByRole("button", { name: "Saving…" });
    expect(saveFormDef).toHaveBeenCalledWith(scope, "row-1", form);
    expect(push).not.toHaveBeenCalled();
    expect(sonner.success).not.toHaveBeenCalled();

    await act(async () => finish(form));
    expect(push).toHaveBeenCalledExactlyOnceWith(listHref);
    expect(button).toBeDisabled();
    cleanup();

    render(<FormSavedNotice scope={scope} />);
    const notice = await screen.findByRole("status");
    expect(notice).toHaveTextContent("Form saved successfully");
    expect(notice).toHaveTextContent("Your changes to “Site visit” are saved.");
    fireEvent.click(screen.getByRole("button", { name: "Close message" }));
    expect(screen.queryByRole("status")).toBeNull();
    cleanup();

    render(<FormSavedNotice scope={scope} />);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("stays in the editor and says why if saving fails, then can save again", async () => {
    saveFormDef.mockRejectedValueOnce(new Error("Server is down")).mockResolvedValueOnce(form);
    await openEditor();
    fireEvent.change(screen.getByPlaceholderText("Untitled Form"), { target: { value: "My edit" } });
    clickSave();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Form not saved");
    expect(alert).toHaveTextContent("Server is down");
    expect(push).not.toHaveBeenCalled();
    expect(sonner.success).not.toHaveBeenCalled();
    expect(screen.getByPlaceholderText("Untitled Form")).toHaveValue("My edit");

    clickSave();
    await waitFor(() => expect(push).toHaveBeenCalledExactlyOnceWith(listHref));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("doesn't redirect someone who left during the save", async () => {
    let finish!: (saved: typeof form) => void;
    saveFormDef.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const { unmount } = await openEditor();
    clickSave();
    unmount();
    await act(async () => finish(form));
    expect(push).not.toHaveBeenCalled();
    expect(window.sessionStorage).toHaveLength(0);
  });
});

describe("saved message", () => {
  it("closes by itself, and isn't shown on the other console's list", async () => {
    vi.useFakeTimers();
    window.sessionStorage.setItem("forms:org:saved", JSON.stringify({ message: "Saved." }));
    render(<FormSavedNotice scope="admin" />);
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(screen.queryByRole("status")).toBeNull();
    cleanup();

    render(<FormSavedNotice scope="org" />);
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(screen.getByRole("status")).toHaveTextContent("Saved.");
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(screen.queryByRole("status")).toBeNull();
  });
});
