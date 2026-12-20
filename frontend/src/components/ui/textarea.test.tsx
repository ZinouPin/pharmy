import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

import { Textarea } from "@/components/ui/textarea";

describe("Textarea", () => {
  it("renders with forwarded id", () => {
    render(<Textarea id="desc" aria-label="Description" />);
    expect(screen.getByLabelText("Description")).toHaveAttribute("id", "desc");
  });

  it("forwards ref", () => {
    const ref = vi.fn();
    render(<Textarea ref={ref} aria-label="x" />);
    expect(ref).toHaveBeenCalled();
  });

  it("sets aria-invalid when invalid", () => {
    render(<Textarea invalid aria-label="x" />);
    expect(screen.getByLabelText("x")).toHaveAttribute("aria-invalid", "true");
  });

  it("applies size classes", () => {
    const { rerender } = render(<Textarea size="sm" aria-label="x" />);
    expect(screen.getByLabelText("x").className).toContain("px-3");
    rerender(<Textarea size="lg" aria-label="x" />);
    expect(screen.getByLabelText("x").className).toContain("px-5");
  });

  it("renders startIcon inside a span", () => {
    const { container } = render(
      <Textarea aria-label="x" startIcon={<span data-testid="s">*</span>} />,
    );
    expect(container.querySelector('[data-testid="s"]')).toBeInTheDocument();
  });

  it("disables when disabled", () => {
    render(<Textarea disabled aria-label="x" />);
    expect(screen.getByLabelText("x")).toBeDisabled();
  });
});
