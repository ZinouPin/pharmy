import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";

import { FieldGroup } from "@/components/ui/field-group";
import { Input } from "@/components/ui/input";

describe("FieldGroup", () => {
  const fields = [
    {
      label: "Name",
      required: true,
      control: ({ id, describedBy }: any) => <Input id={id} aria-describedby={describedBy} aria-label="Name" />,
    },
    {
      label: "Phone",
      control: ({ id, describedBy }: any) => <Input id={id} aria-describedby={describedBy} aria-label="Phone" />,
    },
  ];

  it("renders one Field per entry", () => {
    render(<FieldGroup fields={fields} />);
    expect(screen.getByLabelText("Name")).toBeInTheDocument();
    expect(screen.getByLabelText("Phone")).toBeInTheDocument();
  });

  it("renders required markers per field", () => {
    render(<FieldGroup fields={fields} />);
    // only Name is required → one "*"
    expect(screen.getAllByText("*")).toHaveLength(1);
  });

  it("wires error per field", () => {
    render(
      <FieldGroup
        fields={[
          {
            label: "Name",
            error: "Required",
            control: ({ id, describedBy }: any) => (
              <Input id={id} aria-describedby={describedBy} invalid aria-label="Name" />
            ),
          },
        ]}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Required");
  });

  it("applies gap classes", () => {
    const { container, rerender } = render(<FieldGroup fields={fields} gap="tight" />);
    expect(container.firstChild).toHaveClass("gap-3");
    rerender(<FieldGroup fields={fields} gap="comfortable" />);
    expect(container.firstChild).toHaveClass("gap-4");
  });
});
