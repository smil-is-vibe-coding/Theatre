import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  // Scripts and assets live at the repo root, outside this app.
  server: { fs: { allow: [fileURLToPath(new URL("../..", import.meta.url))] } },
  // Pre-bundling would break the relative paths Babylon uses to load shaders on demand.
  optimizeDeps: { exclude: ["@babylonjs/core", "@babylonjs/loaders"] },
  build: { chunkSizeWarningLimit: 2000 },
});
