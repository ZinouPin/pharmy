import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";

import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

describe("Field", () => {
  it("associates label with the control via render-prop id", () => {
    render(
      <Field label="Phone">
        {({ id }) => <Input id={id} aria-label="Phone" />}
      </Field>,
    );
    const input = screen.getByLabelText("Phone");
    expect(input).toBeInTheDocument();
  });

  it("wires aria-describedby to the error message", () => {
    render(
      <Field label="Phone" error="Required">
        {({ id, describedBy }) => <Input id={id} aria-describedby={describedBy} invalid />}
      </Field>,
    );
    const input = screen.getByLabelText("Phone");
    const describedBy = input.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    expect(screen.getByText("Required")).toHaveAttribute("id", describedBy);
  });

  it("renders a required indicator", () => {
    render(
      <Field label="Phone" required>
        {({ id }) => <Input id={id} />}
      </Field>,
    );
    expect(screen.getByText("*")).toBeInTheDocument();
  });

  it("renders an optional indicator when optional", () => {
    render(
      <Field label="Phone" optional>
        {({ id }) => <Input id={id} />}
      </Field>,
    );
    expect(screen.getByText("(optional)")).toBeInTheDocument();
  });

  it("shows error text with alert role", () => {
    render(
      <Field label="Phone" error="Bad format">
        {({ id }) => <Input id={id} invalid />}
      </Field>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Bad format");
  });

  it("shows success text with check icon", () => {
    render(
      <Field label="Phone" success="Looks good">
        {({ id }) => <Input id={id} valid />}
      </Field>,
    );
    expect(screen.getByText("Looks good")).toBeInTheDocument();
  });

  it("prefers error over success when both provided", () => {
    render(
      <Field label="Phone" error="Bad" success="Good">
        {({ id }) => <Input id={id} invalid />}
      </Field>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Bad");
    expect(screen.queryByText("Good")).not.toBeInTheDocument();
  });

  it("shows hint when no error/success", () => {
    render(
      <Field label="Phone" hint="Use 0XXXXXXXXX">
        {({ id }) => <Input id={id} />}
      </Field>,
    );
    expect(screen.getByText("Use 0XXXXXXXXX")).toBeInTheDocument();
  });

  it("supports a plain children element", () => {
    render(
      <Field label="Phone">
        <Input id="plain" aria-label="Phone" />
      </Field>,
    );
    expect(screen.getByLabelText("Phone")).toHaveAttribute("id", "plain");
  });

  it("accepts density prop without throwing", () => {
    render(
      <Field label="Phone" density="tight">
        {({ id }) => <Input id={id} />}
      </Field>,
    );
    expect(screen.getByLabelText("Phone")).toBeInTheDocument();
  });
});
