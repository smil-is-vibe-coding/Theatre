import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import type {} from "@theatre/engine/renderPage"; // types window.theatre
import type { Timeline } from "@theatre/director";
import { chromium } from "playwright";
import { Mp4Encoder } from "./encoder";
import { startPageServer } from "./pageServer";

/**
 * Software rendering gives the same pixels on every run and needs no GPU. Hardware is much
 * faster, but its pixels can differ between machines and drivers.
 */
const GL_FLAGS = {
  software: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  hardware: ["--enable-gpu", "--ignore-gpu-blocklist"],
};

export interface RenderOptions {
  /** Where to write the MP4. Leave out to only hash the frames. */
  outFile?: string;
  /** Use the GPU if Chromium can reach one. Default: false. */
  gpu?: boolean;
  onProgress?: (done: number, total: number) => void;
}

export interface RenderResult {
  /** SHA-256 of each frame's raw pixels, before video compression. */
  frameHashes: string[];
  /** One hash covering every frame in order. */
  digest: string;
  /** The graphics driver Chromium used. */
  gpu: string;
}

/** Renders a compiled script. It is plain data, so it can be handed to the browser as is. */
export async function renderTimeline(
  timeline: Timeline,
  { outFile, gpu = false, onProgress }: RenderOptions = {},
): Promise<RenderResult> {
  const [width, height] = timeline.resolution;
  const frameHashes: string[] = [];
  let encoder: Mp4Encoder | undefined;
  let frameError: unknown;

  const server = await startPageServer(async (pixels) => {
    try {
      if (pixels.length !== width * height * 4) {
        throw new Error(`Got a ${pixels.length} byte frame, expected ${width}x${height} RGBA`);
      }
      frameHashes.push(createHash("sha256").update(pixels).digest("hex"));
      await encoder?.write(pixels);
    } catch (error) {
      frameError = error;
      throw error;
    }
  });

  try {
    const browser = await chromium.launch({ args: GL_FLAGS[gpu ? "hardware" : "software"] });
    try {
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
      const pageErrors: string[] = [];
      page.on("pageerror", (error) => pageErrors.push(error.message));
      page.on("console", (message) => {
        if (message.type() === "error") pageErrors.push(message.text());
      });

      try {
        await page.goto(server.url);
        await page.waitForFunction(() => "theatre" in window);
        const info = await page.evaluate((s) => window.theatre.load(s), timeline);

        if (outFile) {
          await mkdir(dirname(outFile), { recursive: true });
          encoder = new Mp4Encoder(outFile, { width, height, fps: timeline.fps });
        }
        for (let frame = 0; frame < info.frameCount; frame++) {
          await page.evaluate((f) => window.theatre.capture(f), frame);
          onProgress?.(frame + 1, info.frameCount);
        }
        // A shader that fails to compile only logs an error, and its mesh goes missing.
        if (pageErrors.length > 0) throw new Error("The page reported errors");
        await encoder?.finish();

        const digest = createHash("sha256").update(frameHashes.join("\n")).digest("hex");
        return { frameHashes, digest, gpu: info.gpu };
      } catch (error) {
        await encoder?.abort();
        if (frameError) throw frameError;
        if (pageErrors.length === 0) throw error;
        throw new Error(`Render failed in the browser:\n${pageErrors.join("\n")}`, {
          cause: error,
        });
      }
    } finally {
      await browser.close();
    }
  } finally {
    await server.close();
  }
}
