import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { FormPagesLabel, useFormPages } from "@/components/forms/FormPages";
import type { FormPage } from "@/lib/types";

const page = (name: string, kind: FormPage["kind"], status: FormPage["status"] = "published"): FormPage => ({
  id: name,
  name,
  kind,
  status,
});

function mockApi(status: number, body: unknown) {
  const fetchMock = vi.fn(
    async (url: RequestInfo | URL) =>
      new Response(JSON.stringify(url ? body : null), { status, headers: { "content-type": "application/json" } }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function List({ enabled = true }: { enabled?: boolean }) {
  const pages = useFormPages(enabled);
  return (
    <>
      {["f1", "f2", "f3"].map((id) => (
        <div key={id} data-testid={id}>
          <FormPagesLabel pages={pages} formId={id} formName={`Form ${id}`} />
        </div>
      ))}
    </>
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("landing pages shown on each form", () => {
  it("counts each type, and lists only that type's names in its popup", async () => {
    const fetchMock = mockApi(200, [
      {
        formId: "f1",
        pages: [
          page("Project A", "project"),
          page("Project B", "project", "draft"),
          page("Project C", "project"),
          page("Villa 1", "unit"),
          page("Villa 2", "unit"),
        ],
      },
      { formId: "f2", pages: [page("Unlinked", "other")] },
    ]);
    render(<List />);
    const first = within(await screen.findByTestId("f1"));
    const projects = await first.findByRole("button", { name: "3 project landing pages" });
    const units = first.getByRole("button", { name: "2 standalone unit landing pages" });
    expect(first.getAllByRole("button")).toEqual([projects, units]);
    expect(String(fetchMock.mock.calls[0][0])).toBe("/api/org/forms/page-usage");

    fireEvent.click(units);
    let popup = within(screen.getByRole("dialog"));
    expect(popup.getByText("2 standalone unit landing pages")).toBeInTheDocument();
    expect(popup.getByText("Using “Form f1”")).toBeInTheDocument();
    expect(popup.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "Villa 1Published",
      "Villa 2Published",
    ]);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(projects);
    popup = within(screen.getByRole("dialog"));
    expect(popup.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "Project APublished",
      "Project BDraft",
      "Project CPublished",
    ]);
    fireEvent.keyDown(document, { key: "Escape" });

    // Pages with no project or unit still count; unused forms say so.
    expect(within(screen.getByTestId("f2")).getByRole("button", { name: "1 other landing page" })).toBeInTheDocument();
    expect(screen.getByTestId("f3")).toHaveTextContent("No landing pages");
    expect(within(screen.getByTestId("f3")).queryByRole("button")).toBeNull();
  });

  it("says nothing if loading fails, and doesn't load without access", async () => {
    const failed = mockApi(500, { message: "x" });
    render(<List />);
    await act(async () => {});
    expect(failed).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("f1")).toBeEmptyDOMElement();
    cleanup();

    const unused = mockApi(200, []);
    render(<List enabled={false} />);
    await act(async () => {});
    expect(unused).not.toHaveBeenCalled();
    expect(screen.getByTestId("f1")).toBeEmptyDOMElement();
  });
});
