import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import { TermsPage } from "@/pages/legal/TermsPage";

function renderTerms(hash = "") {
  if (hash) window.location.hash = hash;
  return render(
    <MemoryRouter>
      <TermsPage />
    </MemoryRouter>,
  );
}

describe("TermsPage", () => {
  it("renders correctly with charter title and chapters", () => {
    renderTerms();
    expect(screen.getByText("النظام الأساسي لتطبيق Pharmy")).toBeInTheDocument();
    expect(screen.getAllByText("الباب الأول: التعاريف والأحكام العامة").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("الباب العاشر: الملكية الفكرية").length).toBeGreaterThanOrEqual(1);
  });

  it("renders all 107 articles with anchors", () => {
    renderTerms();
    const article1 = document.getElementById("article-1");
    const article50 = document.getElementById("article-50");
    const article107 = document.getElementById("article-107");
    expect(article1).not.toBeNull();
    expect(article50).not.toBeNull();
    expect(article107).not.toBeNull();
    expect(article1?.textContent).toContain("المادة 1");
    expect(article107?.textContent).toContain("المادة 107");
  });

  it("has 107 article elements", () => {
    renderTerms();
    const articles = document.querySelectorAll('[id^="article-"]');
    expect(articles.length).toBe(107);
  });

  it("renders with lang=ar and dir=rtl", () => {
    const { container } = renderTerms();
    const root = container.firstChild as HTMLElement;
    expect(root.getAttribute("lang")).toBe("ar");
    expect(root.getAttribute("dir")).toBe("rtl");
  });

  it("supports direct hash link #article-37", () => {
    renderTerms("#article-37");
    const el = document.getElementById("article-37");
    expect(el).not.toBeNull();
    expect(el?.textContent).toContain("المادة 37");
  });
});
