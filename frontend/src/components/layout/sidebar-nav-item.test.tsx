import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import { I18nProvider } from "@/i18n";
import type { NavItem } from "@/lib/domain";
import { SidebarNavItem } from "@/components/layout/sidebar-nav-item";

const item: NavItem = { labelKey: "nav.home", to: "/patient/dashboard", icon: "home" };

function renderItem(path: string, badge: number | null = null) {
  return render(
    <I18nProvider>
      <MemoryRouter initialEntries={[path]}>
        <SidebarNavItem item={item} badge={badge} />
      </MemoryRouter>
    </I18nProvider>,
  );
}

describe("SidebarNavItem", () => {
  it("marks the active route with aria-current and the accent bar", () => {
    const { container } = renderItem("/patient/dashboard");
    const link = screen.getByRole("link", { name: /home/i });
    expect(link).toHaveAttribute("aria-current", "page");
    expect(link.className).toMatch(/from-primary\/15/);
    // Accent bar visible: the only opacity-100 scale-y-100 decorative span.
    const accent = container.querySelector("span.opacity-100");
    expect(accent).toBeInTheDocument();
    expect(accent?.className).toMatch(/start-0/);
  });

  it("renders inactive without active treatment", () => {
    const { container } = renderItem("/patient/requests");
    const link = screen.getByRole("link", { name: /home/i });
    expect(link).not.toHaveAttribute("aria-current");
    expect(link.className).not.toMatch(/from-primary\/15/);
    expect(container.querySelector("span.opacity-100")).toBeNull();
  });

  it("renders the badge, capped at 9+", () => {
    renderItem("/patient/dashboard", 3);
    expect(screen.getByText("3")).toBeInTheDocument();
  });

  it("caps large badges at 9+", () => {
    renderItem("/patient/dashboard", 42);
    expect(screen.getByText("9+")).toBeInTheDocument();
  });

  it("renders no badge when null", () => {
    const { container } = renderItem("/patient/dashboard", null);
    expect(container.querySelector(".bg-danger")).toBeNull();
  });
});
