import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Search, Check } from "lucide-react";

import { Input } from "@/components/ui/input";

describe("Input", () => {
  it("renders a control with the forwarded id", () => {
    render(<Input id="phone" aria-label="Phone" />);
    expect(screen.getByLabelText("Phone")).toHaveAttribute("id", "phone");
  });

  it("forwards ref to the underlying input", () => {
    const ref = vi.fn();
    render(<Input ref={ref} aria-label="x" />);
    expect(ref).toHaveBeenCalled();
  });

  it("applies size classes for sm/md/lg", () => {
    const { rerender } = render(<Input size="sm" aria-label="x" />);
    expect(screen.getByLabelText("x").className).toContain("h-9");
    rerender(<Input size="lg" aria-label="x" />);
    expect(screen.getByLabelText("x").className).toContain("h-14");
    rerender(<Input size="md" aria-label="x" />);
    expect(screen.getByLabelText("x").className).toContain("h-12");
  });

  it("sets aria-invalid when invalid is true", () => {
    render(<Input invalid aria-label="x" />);
    expect(screen.getByLabelText("x")).toHaveAttribute("aria-invalid", "true");
  });

  it("renders startIcon and endIcon inside spans", () => {
    const { container } = render(
      <Input aria-label="x" startIcon={<Search data-testid="s" />} endIcon={<Check data-testid="e" />} />,
    );
    expect(container.querySelector('[data-testid="s"]')).toBeInTheDocument();
    expect(container.querySelector('[data-testid="e"]')).toBeInTheDocument();
  });

  it("shows a spinner in the end slot when loading", () => {
    const { container } = render(<Input aria-label="x" loading endIcon={<Check data-testid="e" />} />);
    expect(container.querySelector('[role="status"]')).toBeInTheDocument();
    expect(container.querySelector('[data-testid="e"]')).not.toBeInTheDocument();
  });

  it("supports deprecated leftAdornment/rightAdornment aliases", () => {
    const { container } = render(
      <Input aria-label="x" leftAdornment={<Search data-testid="s" />} rightAdornment={<Check data-testid="e" />} />,
    );
    expect(container.querySelector('[data-testid="s"]')).toBeInTheDocument();
    expect(container.querySelector('[data-testid="e"]')).toBeInTheDocument();
  });

  it("fires the interactive endIcon click handler", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <Input
        aria-label="x"
        endIcon={
          <button type="button" data-testid="clear" onClick={onClick}>
            x
          </button>
        }
      />,
    );
    await user.click(screen.getByTestId("clear"));
    expect(onClick).toHaveBeenCalled();
    expect(screen.getByLabelText("x")).toBeInTheDocument();
  });

  it("does not break when used without adornments", () => {
    render(<Input aria-label="x" placeholder="type" />);
    expect(screen.getByPlaceholderText("type")).toBeInTheDocument();
  });

  it("disables interaction when disabled", () => {
    render(<Input disabled aria-label="x" />);
    expect(screen.getByLabelText("x")).toBeDisabled();
  });
});
