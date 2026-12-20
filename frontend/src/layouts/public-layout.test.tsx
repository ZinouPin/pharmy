import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import { I18nProvider } from "@/i18n";
import { PublicLayout } from "@/layouts/public-layout";

function renderLayout() {
  return render(
    <I18nProvider>
      <MemoryRouter>
        <PublicLayout />
      </MemoryRouter>
    </I18nProvider>,
  );
}

describe("PublicLayout footer reclamation", () => {
  it("opens a dialog with both complaint phone numbers", () => {
    renderLayout();
    fireEvent.click(screen.getByRole("button", { name: /reclamation/i }));
    expect(screen.getByText("0549427466")).toBeInTheDocument();
    expect(screen.getByText("0674558798")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "0549427466" })).toHaveAttribute(
      "href",
      "tel:0549427466",
    );
    expect(screen.getByRole("link", { name: "0674558798" })).toHaveAttribute(
      "href",
      "tel:0674558798",
    );
  });
});
