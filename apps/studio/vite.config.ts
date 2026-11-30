import { createRequire } from "node:module";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The HD voices' engine is inside a package that doesn't share its files, so find its folder.
const require = createRequire(import.meta.url);
const transformers = dirname(require.resolve("@huggingface/transformers"));

export default defineConfig({
  resolve: { alias: { "@ort": transformers } },
  plugins: [react()],
  // Scripts and assets live at the repo root, outside this app.
  server: {
    fs: { allow: [fileURLToPath(new URL("../..", import.meta.url))] },
    // The Go server. In production it serves the studio too, so there is nothing to proxy.
    proxy: { "/api": "http://127.0.0.1:8787" },
  },
  // Pre-bundling would break the relative paths Babylon uses to load shaders on demand. It would
  // also replace the addresses of the voice engine's files (@ort) with their contents.
  optimizeDeps: { exclude: ["@babylonjs/core", "@babylonjs/loaders", "@ort"] },
  // The voice worker loads some of its code only when it's needed.
  worker: { format: "es" },
  build: { chunkSizeWarningLimit: 2000 },
});
