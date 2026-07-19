import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { PasswordInput } from "@/components/ui/password-input";

describe("PasswordInput", () => {
  it("renders as type=password by default", () => {
    render(<PasswordInput aria-label="Password" />);
    expect(screen.getByLabelText("Password")).toHaveAttribute("type", "password");
  });

  it("toggles to text when the show button is clicked", async () => {
    const user = userEvent.setup();
    render(<PasswordInput aria-label="Password" />);
    const input = screen.getByLabelText("Password");
    const btn = screen.getByRole("button", { name: /show password/i });

    await user.click(btn);
    expect(input).toHaveAttribute("type", "text");
    expect(screen.getByRole("button", { name: /hide password/i })).toBeInTheDocument();
  });

  it("toggles back to password on second click", async () => {
    const user = userEvent.setup();
    render(<PasswordInput aria-label="Password" />);
    const input = screen.getByLabelText("Password");

    await user.click(screen.getByRole("button", { name: /show password/i }));
    await user.click(screen.getByRole("button", { name: /hide password/i }));
    expect(input).toHaveAttribute("type", "password");
  });

  it("does not render a toggle when showToggle is false", () => {
    render(<PasswordInput aria-label="Password" showToggle={false} />);
    expect(screen.queryByRole("button", { name: /password/i })).not.toBeInTheDocument();
  });

  it("honors controlled visible prop", () => {
    render(<PasswordInput aria-label="Password" visible={true} onVisibleChange={() => undefined} />);
    expect(screen.getByLabelText("Password")).toHaveAttribute("type", "text");
  });

  it("calls onVisibleChange on toggle", async () => {
    const user = userEvent.setup();
    const onVisibleChange = vi.fn();
    render(<PasswordInput aria-label="Password" onVisibleChange={onVisibleChange} />);
    await user.click(screen.getByRole("button", { name: /show password/i }));
    expect(onVisibleChange).toHaveBeenCalledWith(true);
  });

  it("the toggle button is keyboard reachable", async () => {
    const user = userEvent.setup();
    render(<PasswordInput aria-label="Password" />);
    await user.tab();
    expect(screen.getByLabelText("Password")).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("button", { name: /show password/i })).toHaveFocus();
  });

  it("is disabled alongside the input", () => {
    render(<PasswordInput aria-label="Password" disabled />);
    expect(screen.getByRole("button", { name: /show password/i })).toBeDisabled();
  });

  it("spreads name/onChange/ref for react-hook-form compatibility", () => {
    const ref = vi.fn();
    const onChange = vi.fn();
    render(<PasswordInput ref={ref} name="password" aria-label="Password" onChange={onChange} />);
    const input = screen.getByLabelText("Password");
    expect(input).toHaveAttribute("name", "password");
    fireEvent.change(input, { target: { value: "abc" } });
    expect(onChange).toHaveBeenCalled();
    expect(ref).toHaveBeenCalled();
  });
});
