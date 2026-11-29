import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["**/dist/**", "**/node_modules/**", "out/**", "apps/api/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // The script format and the director must survive a renderer swap (PLAN.md section 4).
    files: ["packages/schema/**/*.ts", "packages/director/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", { patterns: ["@babylonjs/*", "@theatre/engine*"] }],
    },
  },
  {
    rules: {
      // `_` marks a value that is only there to be skipped.
      "@typescript-eslint/no-unused-vars": [
        "error",
        { varsIgnorePattern: "^_$", argsIgnorePattern: "^_$" },
      ],
    },
  },
  {
    // Anything the engine draws must be a function of script time, never of wall clock or chance.
    files: [
      "packages/engine/src/**/*.ts",
      "packages/director/src/**/*.ts",
      "packages/audio/src/**/*.ts",
    ],
    rules: {
      "no-restricted-properties": [
        "error",
        { object: "Math", property: "random", message: "Use a seeded generator." },
        { object: "Date", property: "now", message: "Use the frame clock." },
        { object: "performance", property: "now", message: "Use the frame clock." },
      ],
    },
  },
);
