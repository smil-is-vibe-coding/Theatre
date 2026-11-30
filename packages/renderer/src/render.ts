import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { encodeWav, mixTimeline, type Voices } from "@theatre/audio";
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
  /** The recorded lines. Any that are missing are silent. */
  voices?: Voices;
  /** Use the GPU if Chromium can reach one. Default: false. */
  gpu?: boolean;
  onProgress?: (done: number, total: number) => void;
}

export interface RenderResult {
  /** SHA-256 of each frame's raw pixels, before video compression. */
  frameHashes: string[];
  /** SHA-256 of the soundtrack, before compression. */
  audioHash: string;
  /** One hash covering every frame in order, and the soundtrack. */
  digest: string;
  /** The graphics driver Chromium used. */
  gpu: string;
}

/** Renders a compiled script. It is plain data, so it can be handed to the browser as is. */
export async function renderTimeline(
  timeline: Timeline,
  { outFile, voices, gpu = false, onProgress }: RenderOptions = {},
): Promise<RenderResult> {
  const [width, height] = timeline.resolution;
  const frameHashes: string[] = [];
  let encoder: Mp4Encoder | undefined;
  let frameError: unknown;
  const wav = encodeWav(mixTimeline(timeline, voices));
  const audioHash = createHash("sha256").update(wav).digest("hex");
  let temporary: string | undefined;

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
      // A shader that fails to compile only logs an error. The page would then wait for it
      // forever, or leave out its mesh, so any error stops the render.
      const failure = new Promise<never>((_, reject) => {
        const fail = (message: string) => {
          pageErrors.push(message);
          // Babylon logs the details just after the first error, so give them time to arrive.
          setTimeout(() => reject(new Error("The page reported an error")), 250);
        };
        page.on("pageerror", (error) => fail(error.message));
        page.on("console", (message) => {
          if (message.type() === "error") fail(message.text());
        });
      });
      failure.catch(() => {}); // an error after the last frame has nothing waiting for it

      try {
        await page.goto(server.url);
        await page.waitForFunction(() => "theatre" in window);
        const info = await Promise.race([
          page.evaluate((t) => window.theatre.load(t), timeline),
          failure,
        ]);

        if (outFile) {
          await mkdir(dirname(outFile), { recursive: true });
          temporary = await mkdtemp(join(tmpdir(), "theatre-audio-"));
          const audioFile = join(temporary, "audio.wav");
          await writeFile(audioFile, wav);
          encoder = new Mp4Encoder(outFile, { width, height, fps: timeline.fps, audioFile });
        }
        for (let frame = 0; frame < info.frameCount; frame++) {
          await Promise.race([page.evaluate((f) => window.theatre.capture(f), frame), failure]);
          onProgress?.(frame + 1, info.frameCount);
        }
        if (pageErrors.length > 0) throw new Error("The page reported errors");
        await encoder?.finish();

        const digest = createHash("sha256")
          .update([...frameHashes, audioHash].join("\n"))
          .digest("hex");
        return { frameHashes, audioHash, digest, gpu: info.gpu };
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
    if (temporary) await rm(temporary, { recursive: true, force: true });
  }
}
