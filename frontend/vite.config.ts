import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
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
