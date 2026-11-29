/**
 * The page the headless renderer opens. It exposes two calls, and the renderer drives them
 * one frame at a time. See packages/renderer.
 */
import type { DemoScript } from "@theatre/schema";
import { Theatre } from "./theatre";

export interface RenderPageApi {
  load(script: DemoScript): Promise<{ frameCount: number; gpu: string }>;
  /** Draws a frame and sends its raw RGBA pixels, bottom row first. */
  capture(frame: number): Promise<void>;
}

declare global {
  interface Window {
    theatre: RenderPageApi;
  }
}

let theatre: Theatre | undefined;
let socket: WebSocket | undefined;

function connect(): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://${location.host}/frames`);
    ws.onopen = () => resolve(ws);
    ws.onerror = () => reject(new Error("Could not connect to the renderer"));
  });
}

/** Resolves once the renderer has accepted the frame. */
function send(ws: WebSocket, pixels: Uint8Array<ArrayBuffer>): Promise<void> {
  return new Promise((resolve, reject) => {
    ws.onmessage = () => resolve();
    ws.onclose = (event) => reject(new Error(event.reason || "The renderer disconnected"));
    ws.send(pixels);
  });
}

window.theatre = {
  async load(script) {
    const canvas = document.querySelector("canvas")!;
    [canvas.width, canvas.height] = script.meta.resolution;
    theatre = await Theatre.load({ canvas, script, humanoidUrl: "/humanoid.glb" });
    socket = await connect();
    return {
      frameCount: theatre.clock.frameCount,
      gpu: theatre.engine.getGlInfo().renderer,
    };
  },

  async capture(frame) {
    if (!theatre || !socket) throw new Error("capture() called before load()");
    const { engine } = theatre;
    theatre.renderFrame(frame);
    const pixels = await engine.readPixels(0, 0, engine.getRenderWidth(), engine.getRenderHeight());
    await send(
      socket,
      new Uint8Array(pixels.buffer as ArrayBuffer, pixels.byteOffset, pixels.byteLength),
    );
  },
};
