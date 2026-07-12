/// <reference types="vitest" />
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";

// Vitest config (F3.15). Mirrors the Vite path alias so tests resolve "@/..."
// exactly like the app. The jsdom environment gives us a DOM for RTL; the setup
// file wires jest-dom matchers + a clean IntersectionObserver/mock globals.
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  test: {
    globals: true,
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    css: false,
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
    exclude: ["node_modules", "dist"],
    // Use the vmThreads pool so each test file runs in its own VM worker.
    // On this Windows/jsdom environment, mounting many React roots across files
    // in a single shared process (forks/singleFork) deadlocks jsdom teardown;
    // per-file VM isolation avoids the shared-root accumulation entirely.
    pool: "vmThreads",
    testTimeout: 15_000,
    hookTimeout: 15_000,
    coverage: {
      provider: "v8",
      reporter: ["text", "html"],
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.{test,spec}.{ts,tsx}", "src/test/**", "src/main.tsx", "src/vite-env.d.ts"],
    },
  },
});
