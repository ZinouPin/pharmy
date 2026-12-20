import { useEffect } from "react";

import { TERMS_CHAPTERS } from "@/pages/legal/termsData";

export function TermsPage() {
  useEffect(() => {
    if (window.location.hash) {
      const id = window.location.hash.slice(1);
      const el = document.getElementById(id);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, []);

  return (
    <div lang="ar" dir="rtl" className="min-h-screen bg-background">
      <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-10">
        {/* Header */}
        <div className="mb-8 text-center">
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
            النظام الأساسي لتطبيق Pharmy
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">سياسة الخصوصية وشروط الاستخدام — 10 أبواب / 107 مادة</p>
          <p className="mt-1 text-xs text-muted-foreground">النسخة 2026-08-28 — النص العربي هو المرجع عند التعارض (المادة 35)</p>
        </div>

        {/* Table of contents */}
        <nav aria-label="جدول المحتويات" className="mb-8 rounded-card border border-border bg-card p-4">
          <h2 className="mb-3 text-sm font-semibold">جدول المحتويات</h2>
          <ol className="space-y-1 text-sm">
            {TERMS_CHAPTERS.map((ch) => (
              <li key={ch.number}>
                <a href={`#chapter-${ch.number}`} className="text-primary hover:underline">
                  {ch.title}
                </a>
                <span className="text-muted-foreground"> — المواد {ch.articles[0].number}–{ch.articles[ch.articles.length - 1].number}</span>
              </li>
            ))}
          </ol>
        </nav>

        {/* Chapters */}
        <div className="space-y-10">
          {TERMS_CHAPTERS.map((chapter) => (
            <section key={chapter.number} id={`chapter-${chapter.number}`} className="scroll-mt-20">
              <h2 className="border-b border-border pb-2 text-lg font-bold text-primary sm:text-xl">
                {chapter.title}
              </h2>
              {chapter.subtitle ? (
                <p className="mt-2 text-sm text-muted-foreground">{chapter.subtitle}</p>
              ) : null}
              <div className="mt-4 space-y-6">
                {chapter.articles.map((article) => (
                  <article
                    key={article.number}
                    id={`article-${article.number}`}
                    className="scroll-mt-20 rounded-card border border-border bg-card p-4 sm:p-5"
                  >
                    <h3 className="text-sm font-semibold sm:text-base">{article.title}</h3>
                    <p className="mt-2 whitespace-pre-line text-sm leading-7 text-foreground/90">
                      {article.body}
                    </p>
                  </article>
                ))}
              </div>
            </section>
          ))}
        </div>

        <div className="mt-10 flex justify-center">
          <a href="/" className="text-sm font-medium text-primary hover:underline">
            العودة إلى الصفحة الرئيسية
          </a>
        </div>
      </div>
    </div>
  );
}
