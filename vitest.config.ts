import { defineConfig } from "vitest/config";

// Separate from vite.config.ts on purpose: that file loads Figma Make plugins.
export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
