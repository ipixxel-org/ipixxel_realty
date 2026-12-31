import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider, useAuth } from "@/lib/auth-context";
import { reloadPage } from "@/lib/session";
import { apiFetch, getProfile } from "@/lib/api";

vi.mock("@/lib/api", () => ({ apiFetch: vi.fn(), getProfile: vi.fn() }));
vi.mock("@/lib/session", async (original) => ({
  ...(await original<typeof import("@/lib/session")>()),
  reloadPage: vi.fn(),
}));

const token = (sub: string, role: string) =>
  `h.${btoa(JSON.stringify({ sub, orgId: "org-1", roles: [role] }))}.s`;
const person = (id: string, first_name: string, roleLabel: string) => ({
  id, first_name, last_name: "Nayak", org_id: "org-1", email: `${id}@x.test`, onboarding_step: "completed",
  role: "team_member", roleLabel, permissions: {}, organisation: null, roleKeys: [],
});
const milu = person("milu", "Milu", "Manager");
const subham = person("subham", "Subham", "Sales");

function signIn(user: object, sub: string, role: string) {
  localStorage.setItem("be.user", JSON.stringify(user));
  localStorage.setItem("be.access_token", token(sub, role));
  localStorage.setItem("be.refresh_token", "r");
}
const storedUser = () => JSON.parse(localStorage.getItem("be.user")!);
function Header() {
  const { user } = useAuth();
  return <p>{user ? `${user.first_name} ${user.roleLabel}` : "none"}</p>;
}
const open = () => render(<AuthProvider><Header /></AuthProvider>);

describe("two accounts in one browser", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    vi.mocked(apiFetch).mockResolvedValue({ permissions: { crm: { view: true } }, role: "sales" });
  });

  it("reloads the old tab, and keeps the new account's name, when another tab signs in", async () => {
    signIn(milu, "milu", "manager");
    open();
    await waitFor(() => expect(storedUser().permissions.crm).toBeDefined());
    expect(reloadPage).not.toHaveBeenCalled();

    signIn(subham, "subham", "sales");
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(reloadPage).toHaveBeenCalled();
    expect(storedUser().first_name).toBe("Subham");

    vi.mocked(reloadPage).mockClear();
    act(() => { window.dispatchEvent(new StorageEvent("storage", { key: "be.access_token" })); });
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  it("does not save the old name when the switch happens while permissions load", async () => {
    let finish!: (v: unknown) => void;
    vi.mocked(apiFetch).mockReturnValue(new Promise((r) => { finish = r; }));
    signIn(milu, "milu", "manager");
    open();
    await waitFor(() => expect(apiFetch).toHaveBeenCalled());
    signIn(subham, "subham", "sales");
    await act(async () => { finish({ permissions: { crm: { view: true } }, role: "sales" }); });
    expect(storedUser().first_name).toBe("Subham");
  });

  it("corrects a name already mixed up", async () => {
    const { id, first_name, last_name, org_id, email, onboarding_step } = subham;
    vi.mocked(getProfile).mockResolvedValue({
      user: { id, first_name, last_name, org_id, email, onboarding_step }, organisation: null,
    } as never);
    signIn({ ...milu, roleLabel: "Sales" }, "subham", "sales");
    open();
    expect(await screen.findByText("Subham Sales")).toBeInTheDocument();
    expect(storedUser()).toMatchObject({ id: "subham", first_name: "Subham" });
    expect(reloadPage).not.toHaveBeenCalled();
  });

  it("leaves a normal session alone", async () => {
    signIn(subham, "subham", "sales");
    open();
    await waitFor(() => expect(storedUser().permissions.crm).toBeDefined());
    act(() => { window.dispatchEvent(new StorageEvent("storage", { key: "be.access_token" })); });
    expect(screen.getByText("Subham Sales")).toBeInTheDocument();
    expect(getProfile).not.toHaveBeenCalled();
    expect(reloadPage).not.toHaveBeenCalled();
  });
});
