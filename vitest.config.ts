import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "unit",
          include: ["{packages,tools}/**/*.test.ts"],
          exclude: ["**/node_modules/**", "**/*.render.test.ts"],
        },
      },
      {
        test: {
          name: "render",
          include: ["packages/**/*.render.test.ts"],
          exclude: ["**/node_modules/**"],
          testTimeout: 300_000,
        },
      },
    ],
  },
});
