import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { FormLeadAssignment, type FormAssignmentValue } from "@/components/forms/FormLeadAssignment";

const OPTIONS = {
  managers: [{ id: "m1", name: "Rohit Kumar", email: "r@x.com", role: { key: "manager", name: "Manager" } }],
  agents: [
    { id: "a1", name: "Aman Verma", email: "a@x.com", role: { key: "sales", name: "Sales" } },
    { id: "a2", name: "Neha Shah", email: "n@x.com", role: { key: "sales", name: "Sales" } },
    { id: "a3", name: "Pooja Joshi", email: "p@x.com", role: { key: "telecaller", name: "Telecaller" } },
  ],
};

function mockOptions() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      new Response(JSON.stringify(OPTIONS), { status: 200, headers: { "content-type": "application/json" } }),
    ),
  );
}

let latest: FormAssignmentValue | undefined;
function Harness({ initial }: { initial?: FormAssignmentValue }) {
  const [value, setValue] = useState(initial);
  return (
    <FormLeadAssignment
      value={value}
      onChange={(next) => {
        latest = next;
        setValue(next);
      }}
    />
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  latest = undefined;
});

describe("FormLeadAssignment", () => {
  it("says leads go to the org admin when no manager is picked", async () => {
    mockOptions();
    render(<Harness />);
    expect(await screen.findByText("No manager (org admin)")).toBeTruthy();
    expect(screen.getByText("Any CRM user")).toBeTruthy();
  });

  it("picks a manager and several agents", async () => {
    mockOptions();
    render(<Harness />);
    fireEvent.click(await screen.findByText("No manager (org admin)"));
    fireEvent.click(screen.getByText("Rohit Kumar"));
    expect(latest).toEqual({ managerId: "m1", agentIds: [] });

    fireEvent.click(screen.getByText("Any CRM user"));
    fireEvent.click(screen.getByText("Aman Verma"));
    fireEvent.click(screen.getByText("Pooja Joshi"));
    expect(latest).toEqual({ managerId: "m1", agentIds: ["a1", "a3"] });
    expect(screen.getByText("2 selected · active users only")).toBeTruthy();
    expect(screen.getByText("Telecaller")).toBeTruthy();
  });

  it("shows two agents as chips and the rest as +N, and removes one with its x", async () => {
    mockOptions();
    render(<Harness initial={{ managerId: "m1", agentIds: ["a1", "a2", "a3"] }} />);
    expect(await screen.findByText("+1")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Remove Aman Verma"));
    expect(latest).toEqual({ managerId: "m1", agentIds: ["a2", "a3"] });
  });

  it("searches agents by name", async () => {
    mockOptions();
    render(<Harness />);
    fireEvent.click(await screen.findByText("Any CRM user"));
    fireEvent.change(screen.getByPlaceholderText("Search sales or telecaller users"), {
      target: { value: "neha" },
    });
    await waitFor(() => expect(screen.queryByText("Aman Verma")).toBeNull());
    expect(screen.getByText("Neha Shah")).toBeTruthy();
  });
});
