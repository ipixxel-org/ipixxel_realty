import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { FormDesigner } from "@/components/superadmin/forms/FormDesigner";
import { DynamicLeadForm } from "@/components/openpage/dynamic-lead-form";
import type { FormDefinition } from "@/lib/openpage/forms-store";
import type { FormLeadField } from "@/lib/openpage/types";

const field = (id: string, label: string, width?: FormLeadField["width"]) =>
  ({ id, label, type: "text", required: false, ...(width ? { width } : {}) }) as FormLeadField;

const makeForm = (fields: FormLeadField[]) => ({ id: "f1", name: "Quote", fields }) as unknown as FormDefinition;

let latest: FormDefinition;
function Harness({ initial }: { initial: FormDefinition }) {
  const [form, setForm] = useState(initial);
  const change = (next: FormDefinition) => {
    latest = next;
    setForm(next);
  };
  return <FormDesigner form={form} onChange={change} onSave={() => {}} />;
}

const widthSelect = () => screen.getByLabelText("Field Width") as HTMLSelectElement;
const optionValues = () => Array.from(widthSelect().options).map((o) => o.value);

afterEach(cleanup);

describe("Form Builder field width", () => {
  it("shows an old field with no width as Full and leaves the canvas as it was", () => {
    const { container } = render(<Harness initial={makeForm([field("a", "City"), field("b", "Budget")])} />);
    expect(widthSelect().value).toBe("full");
    expect(optionValues()).toEqual(["full", "half"]);
    expect(container.querySelector(".fb-canvas-rows")).toBeNull();
  });

  it("saves Half on the selected field only, and can go back to Full", () => {
    const { container } = render(<Harness initial={makeForm([field("a", "City"), field("b", "Budget")])} />);
    fireEvent.change(widthSelect(), { target: { value: "half" } });
    expect(latest.fields!.map((f) => f.width)).toEqual(["half", undefined]);
    expect(container.querySelectorAll(".fb-canvas-rows .is-half")).toHaveLength(1);

    fireEvent.change(widthSelect(), { target: { value: "full" } });
    expect(latest.fields![0].width).toBe("full");
    expect(container.querySelector(".fb-canvas-rows")).toBeNull();
  });

  it("keeps the Custom CSS box working, apart from the width", () => {
    render(<Harness initial={makeForm([field("a", "City", "half")])} />);
    fireEvent.change(screen.getByPlaceholderText("e.g. col-span-2 or w-1/2"), { target: { value: "my-class" } });
    expect(latest.fields![0]).toMatchObject({ width: "half", cssClass: "my-class" });
  });

  it("still shows One third for a field that already has it", () => {
    render(<Harness initial={makeForm([field("a", "City", "third")])} />);
    expect(widthSelect().value).toBe("third");
  });

  it("gives Half fields half a line on the live form", () => {
    const { container } = render(
      <DynamicLeadForm form={makeForm([field("a", "City", "half"), field("b", "Budget")])} live={false} place="admin-preview" />,
    );
    const boxes = Array.from(container.querySelectorAll<HTMLElement>("form.prestate-form > div"));
    expect(boxes[0].style.width).toContain("50%");
    expect(boxes[1].style.width).toBe("100%");
  });
});
