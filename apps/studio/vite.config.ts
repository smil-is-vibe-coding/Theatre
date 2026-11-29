import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  // Scripts and assets live at the repo root, outside this app.
  server: {
    fs: { allow: [fileURLToPath(new URL("../..", import.meta.url))] },
    // The Go server. In production it serves the studio too, so there is nothing to proxy.
    proxy: { "/api": "http://127.0.0.1:8787" },
  },
  // Pre-bundling would break the relative paths Babylon uses to load shaders on demand.
  optimizeDeps: { exclude: ["@babylonjs/core", "@babylonjs/loaders"] },
  build: { chunkSizeWarningLimit: 2000 },
});
