import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { IconButton } from "@/components/ui/icon-button";

describe("IconButton", () => {
  it("requires an aria-label", () => {
    // @ts-expect-error - aria-label is required
    render(<IconButton>x</IconButton>);
    expect(screen.getByRole("button")).toBeInTheDocument();
  });

  it("renders with accessible name", () => {
    render(
      <IconButton aria-label="Close">
        <span>x</span>
      </IconButton>,
    );
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
  });

  it("is clickable", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <IconButton aria-label="Close" onClick={onClick}>
        <span>x</span>
      </IconButton>,
    );
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(onClick).toHaveBeenCalled();
  });

  it("is keyboard-activatable via Enter and Space", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <IconButton aria-label="Close" onClick={onClick}>
        <span>x</span>
      </IconButton>,
    );
    await user.tab();
    await user.keyboard("{Enter}");
    await user.keyboard(" ");
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it("is disabled when disabled", () => {
    render(
      <IconButton aria-label="Close" disabled>
        <span>x</span>
      </IconButton>,
    );
    expect(screen.getByRole("button", { name: "Close" })).toBeDisabled();
  });

  it("applies size classes", () => {
    const { rerender } = render(
      <IconButton aria-label="x" size="sm">
        <span>y</span>
      </IconButton>,
    );
    expect(screen.getByRole("button")).toHaveClass("h-8");
    rerender(
      <IconButton aria-label="x" size="lg">
        <span>y</span>
      </IconButton>,
    );
    expect(screen.getByRole("button")).toHaveClass("h-10");
  });
});
