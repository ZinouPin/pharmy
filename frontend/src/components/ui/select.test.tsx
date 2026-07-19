import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { Search } from "lucide-react";

import { Select } from "@/components/ui/select";

describe("Select", () => {
  it("renders native select with options", () => {
    render(
      <Select aria-label="Sort">
        <option value="a">A</option>
        <option value="b">B</option>
      </Select>,
    );
    const sel = screen.getByLabelText("Sort");
    expect(sel.tagName).toBe("SELECT");
    expect(sel.querySelectorAll("option")).toHaveLength(2);
  });

  it("forwards ref", () => {
    const ref = vi.fn();
    render(
      <Select ref={ref} aria-label="x">
        <option value="a">A</option>
      </Select>,
    );
    expect(ref).toHaveBeenCalled();
  });

  it("sets aria-invalid when invalid", () => {
    render(
      <Select invalid aria-label="x">
        <option value="a">A</option>
      </Select>,
    );
    expect(screen.getByLabelText("x")).toHaveAttribute("aria-invalid", "true");
  });

  it("renders a leading chevron adornment", () => {
    const { container } = render(
      <Select aria-label="x">
        <option value="a">A</option>
      </Select>,
    );
    // chevron is an svg with aria-hidden inside the relative wrapper
    expect(container.querySelector("svg[aria-hidden]")).toBeInTheDocument();
  });

  it("renders a startIcon positioned absolutely", () => {
    const { container } = render(
      <Select aria-label="x" startIcon={<Search data-testid="s" />}>
        <option value="a">A</option>
      </Select>,
    );
    expect(container.querySelector('[data-testid="s"]')).toBeInTheDocument();
  });

  it("applies size classes", () => {
    const { rerender } = render(
      <Select size="sm" aria-label="x">
        <option value="a">A</option>
      </Select>,
    );
    expect(screen.getByLabelText("x").className).toContain("h-9");
    rerender(
      <Select size="lg" aria-label="x">
        <option value="a">A</option>
      </Select>,
    );
    expect(screen.getByLabelText("x").className).toContain("h-14");
  });
});
