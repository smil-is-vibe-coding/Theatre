import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { CAPTION_FONT_FILES } from "@theatre/engine/captions";
import { build } from "esbuild";
import { WebSocketServer } from "ws";

const ENTRY = fileURLToPath(new URL("../../engine/src/renderPage.ts", import.meta.url));
const HUMANOID = new URL("../../../assets/shared/rigs/humanoid.glb", import.meta.url);

// The fonts belong to the engine, so look for them from there.
const engineRequire = createRequire(ENTRY);

const HTML = `<!doctype html>
<meta charset="utf-8">
<link rel="icon" href="data:,">
<style>body { margin: 0 } canvas { display: block }</style>
<canvas></canvas>
<script type="module" src="/renderPage.js"></script>`;

export interface PageServer {
  url: string;
  close(): Promise<void>;
}

/**
 * Bundles the engine's render page, serves it locally, and receives the frames it sends.
 * Frames use a WebSocket: Chromium takes over a second to POST one 1080p frame.
 */
export async function startPageServer(
  onFrame: (pixels: Buffer) => Promise<void>,
): Promise<PageServer> {
  const bundle = await build({
    entryPoints: [ENTRY],
    bundle: true,
    splitting: true, // Babylon loads its shaders on demand
    format: "esm",
    target: "es2022",
    outdir: "/",
    write: false,
    logLevel: "error",
  });

  const files = new Map<string, { type: string; body: string | Uint8Array }>([
    ["/", { type: "text/html", body: HTML }],
    ["/humanoid.glb", { type: "model/gltf-binary", body: await readFile(HUMANOID) }],
  ]);
  for (const file of CAPTION_FONT_FILES) {
    const font = engineRequire.resolve(`@fontsource/poppins/files/${file}`);
    files.set(`/fonts/${file}`, { type: "font/woff2", body: await readFile(font) });
  }
  for (const { path, contents } of bundle.outputFiles) {
    files.set(path, { type: "text/javascript", body: contents });
  }

  const server = createServer((request, response) => {
    const file = files.get(request.url ?? "/");
    if (file) response.writeHead(200, { "content-type": file.type }).end(file.body);
    else response.writeHead(404).end();
  });

  const sockets = new WebSocketServer({ server, path: "/frames", perMessageDeflate: false });
  sockets.on("connection", (socket) => {
    socket.on("message", async (data) => {
      try {
        await onFrame(data as Buffer);
        // The page waits for this before drawing the next frame.
        socket.send("ok");
      } catch {
        socket.close(1011, "Frame rejected"); // the renderer already has the error
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    close: () =>
      new Promise((resolve) => {
        for (const socket of sockets.clients) socket.terminate();
        sockets.close();
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
