import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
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
    // Emit modern JS — optional chaining, nullish coalescing, async/await,
    // and class fields stay native instead of being transpiled down. Safe
    // for Chrome 80+ / Firefox 72+ / Safari 13.1+ / Edge 80+ (covers any
    // phone updated in the last ~5 years, which is the same set Vite's
    // default `'modules'` target effectively reaches).
    target: "es2020",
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
            "@radix-ui/react-slot",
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
