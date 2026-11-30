/**
 * The page the headless renderer opens. It exposes two calls, and the renderer drives them
 * one frame at a time. See packages/renderer.
 */
import type { Timeline } from "@theatre/director";
import {
  CAPTION_FONT_FILES,
  drawOverlay,
  loadCaptionFonts,
  type CaptionFontFile,
} from "./captions";
import { Theatre } from "./theatre";

export interface RenderPageApi {
  load(timeline: Timeline): Promise<{ frameCount: number; gpu: string }>;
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
let captions: { timeline: Timeline; context: CanvasRenderingContext2D } | undefined;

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
  async load(timeline) {
    const canvas = document.querySelector("canvas")!;
    [canvas.width, canvas.height] = timeline.resolution;
    const overlay = document.createElement("canvas");
    [overlay.width, overlay.height] = timeline.resolution;
    // Captions are read back for every frame, which is faster without the graphics card.
    const context = overlay.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("Could not create a canvas for the captions");
    captions = { timeline, context };
    if (timeline.captions.length > 0 || timeline.titles.length > 0) {
      const urls = CAPTION_FONT_FILES.map((file) => [file, `/fonts/${file}`]);
      await loadCaptionFonts(Object.fromEntries(urls) as Record<CaptionFontFile, string>);
    }
    theatre = await Theatre.load({ canvas, timeline, humanoidUrl: "/humanoid.glb" });
    socket = await connect();
    return {
      frameCount: theatre.clock.frameCount,
      gpu: theatre.engine.getGlInfo().renderer,
    };
  },

  async capture(frame) {
    if (!theatre || !socket || !captions) throw new Error("capture() called before load()");
    const { engine } = theatre;
    theatre.renderFrame(frame);
    const pixels = await engine.readPixels(0, 0, engine.getRenderWidth(), engine.getRenderHeight());
    const bytes = new Uint8Array(
      pixels.buffer as ArrayBuffer,
      pixels.byteOffset,
      pixels.byteLength,
    );
    addOverlay(bytes, captions, theatre.clock.timeOf(frame));
    await send(socket, bytes);
  },
};

/** Draws the words and fades over a frame's pixels, whose rows start at the bottom. */
function addOverlay(
  pixels: Uint8Array,
  { timeline, context }: { timeline: Timeline; context: CanvasRenderingContext2D },
  time: number,
): void {
  const [width, height] = timeline.resolution;
  context.clearRect(0, 0, width, height);
  const strip = drawOverlay(context, timeline, time);
  if (!strip) return;
  const { data } = context.getImageData(0, strip.top, width, strip.height);
  for (let y = 0; y < strip.height; y++) {
    const row = (height - 1 - (strip.top + y)) * width * 4;
    for (let x = 0; x < width * 4; x += 4) {
      const from = y * width * 4 + x;
      const alpha = data[from + 3]!;
      if (alpha === 0) continue;
      for (let c = 0; c < 3; c++) {
        const to = row + x + c;
        pixels[to] = Math.round((data[from + c]! * alpha + pixels[to]! * (255 - alpha)) / 255);
      }
    }
  }
}
