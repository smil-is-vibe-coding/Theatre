/** Bundles the script checker for the Go server. Run with `pnpm build:compiler`. */
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

await build({
  entryPoints: [path("entry.ts")],
  outfile: path("../../apps/api/internal/compiler/compiler.js"),
  bundle: true,
  minify: true,
  format: "iife",
  target: "es2017", // goja, the Go JavaScript engine, doesn't support all of the newest syntax
  logLevel: "warning",
});
