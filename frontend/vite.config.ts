import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import criticalCss from "vite-plugin-critical-css";

// The critical CSS plugin uses Puppeteer (headless Chrome). Skip in CI/Docker
// where Chrome is not available — the runtime env (Dockerfile) sets CI=true.
const isCI = process.env.CI === "true";

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    // Override @fontsource's font-display: swap → optional to prevent layout
    // shifts from web font swapping (CLS ~0.105 from Inter text reflow).
    {
      name: "font-display-optional",
      enforce: "pre",
      transform(code, id) {
        if (id.includes("@fontsource") && id.endsWith(".css")) {
          return code.replace(/font-display:\s*swap/g, "font-display: optional");
        }
      },
    },
    react(),
    // Extract and inline above-the-fold CSS, defer the full stylesheet
    // asynchronously via <link rel="preload">. Eliminates render-blocking
    // CSS (saves ~180ms on LCP). Build-only — no-op in dev mode.
    // Skipped in CI/Docker where headless Chrome is not available.
    ...(isCI
      ? []
      : [
          criticalCss({
            dimensions: [
              { width: 375, height: 812 },   // mobile
              { width: 1300, height: 900 },  // desktop
            ],
            inline: true,
            deferStylesheets: false,
            timeout: 30000,
            logListings: true,
          }),
          // Convert the render-blocking <link rel="stylesheet"> to a
          // non-blocking <link media="print"> + onload="this.media='all'".
          // The critical CSS is already inlined above; this loads the full
          // stylesheet asynchronously without blocking first paint.
          {
            name: "defer-stylesheet",
            enforce: "post",
            transformIndexHtml(html: string) {
              return html.replace(
                /<link rel="stylesheet" crossorigin href="([^"]+\.css)">/g,
                (_match, href: string) =>
                  `<link rel="stylesheet" href="${href}" media="print" onload="this.media='all'" />` +
                  `<noscript><link rel="stylesheet" href="${href}" /></noscript>`,
              );
            },
          },
        // Strip modulepreload hints for heavy vendor chunks that are ONLY
        // needed on deep dynamic imports (Three.js for the landing page scene,
        // Radix UI for auth pages). Preloading a 945 KB three-vendor chunk on
        // every page load defeats the dynamic-import strategy — the browser
        // downloads and parses it before the JS engine even calls import().
        // The real import() still works; we just remove the <link> hint so
        // the browser doesn't fetch it proactively.
        {
          name: "strip-vendor-preloads",
          enforce: "post",
          transformIndexHtml(html: string) {
            const strip = ["three-vendor", "radix-vendor"];
            return html.replace(
              new RegExp(
                `<link rel="modulepreload"[^>]*href="[^"]*(${strip.join("|")})[^"]*"[^>]*>`,
                "g",
              ),
              "",
            );
          },
        },
        ]),
  ],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  optimizeDeps: {
    // Don't transpile dependencies in dev — all targeted browsers already
    // support ES2020+ natively. This avoids ~28 KiB of unnecessary
    // polyfill/transform overhead in pre-bundled deps (notably zod).
    esbuild: { target: "esnext" },
  },
  esbuild: {
    // Strip license comments from output (saves a few KB across vendor chunks).
    legalComments: "none",
    // Mark `console.log` / `console.debug` as side-effect-free so esbuild
    // tree-shakes them out of production minified output. `console.error`
    // and `console.warn` are intentionally kept — they're used by the
    // ErrorBoundary and the lazy-Sentry wrapper for legitimate diagnostics.
    // Dev mode is unaffected (this only applies during minification).
    pure: ["console.log", "console.debug"],
  },
  build: {
    // Don't transpile Baseline features — every browser we support (Chrome
    // 80+, Firefox 72+, Safari 13.1+, Edge 80+) natively handles ES2020+
    // syntax. Unnecessary transpilation wastes ~28 KiB in zod alone.
    target: "esnext",
    // Split heavy vendor libraries into their own chunks so the initial
    // bundle (app shell + auth) stays lean, and lazy route chunks stay small.
    rollupOptions: {
      output: {
        manualChunks: {
          "react-vendor": ["react", "react-dom", "react-router-dom"],
          "query-vendor": ["@tanstack/react-query", "@tanstack/react-query-devtools"],
          "form-vendor": ["react-hook-form", "@hookform/resolvers", "zod"],
          "radix-vendor": [
            "@radix-ui/react-dialog",
            "@radix-ui/react-dropdown-menu",
            "@radix-ui/react-label",
            "@radix-ui/react-tabs",
            "@radix-ui/react-tooltip",
          ],
          icons: ["lucide-react"],
          "three-vendor": ["three", "@react-three/fiber", "@react-three/drei", "@react-three/postprocessing"],
          "motion-vendor": ["framer-motion"],
        },
      },
    },
    // Lazy routes produce several chunks; 500kB is a sensible advisory ceiling
    // for a single chunk after manualChunks splitting.
    chunkSizeWarningLimit: 500,
  },
  server: {
    port: 3000,
    allowedHosts: true,
    // Dev proxy: the SPA talks to "/api/*"; Vite forwards to the FastAPI backend.
    // The backend (Phase 16) has no /api prefix, so we rewrite it away and let
    // the frontend treat everything under a single API base.
    proxy: {
      "/api": {
        target: "http://localhost:8000",
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api/, ""),
      },
      // Public infra probes (no auth, no /api prefix). The dedicated healthClient
      // hits /health/* with absolute paths; this forwards them to the backend in
      // dev. In production the frontend + API share an origin so this is unused.
      "/health": {
        target: "http://localhost:8000",
        changeOrigin: true,
      },
    },
  },
});
