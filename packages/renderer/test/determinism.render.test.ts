import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { DemoScript } from "@theatre/schema";
import { afterAll, beforeAll, expect, it } from "vitest";
import { renderScript } from "../src/index";

const script: DemoScript = {
  version: 1,
  meta: { title: "Smoke test", fps: 10, resolution: [320, 180] },
  demo: "hello",
};

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "theatre-"));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

it("renders a playable video, with the same frames every time", async () => {
  const outFile = join(dir, "hello.mp4");
  const first = await renderScript(script, { outFile });
  const second = await renderScript(script);

  expect(first.frameHashes).toHaveLength(50);
  expect(second.frameHashes).toEqual(first.frameHashes);
  // The character is always moving, so a repeated frame means the scene is frozen or blank.
  expect(new Set(first.frameHashes).size).toBe(50);

  // prettier-ignore
  const { stdout } = await promisify(execFile)("ffprobe", [
    "-v", "error", "-select_streams", "v", "-of", "json",
    "-show_entries", "stream=codec_name,width,height,nb_frames,duration", outFile,
  ]);
  expect(JSON.parse(stdout).streams[0]).toMatchObject({
    codec_name: "h264",
    width: 320,
    height: 180,
    nb_frames: "50",
    duration: "5.000000",
  });
  expect(await readdir(dir)).toEqual(["hello.mp4"]);
});

it("reports an ffmpeg failure and leaves no file behind", async () => {
  // ffmpeg cannot open an output path that is a directory.
  const outFile = join(dir, "blocked.mp4");
  await mkdir(`${outFile}.partial`);
  await expect(renderScript(script, { outFile })).rejects.toThrow(/ffmpeg failed/);
  expect(await readdir(dir)).not.toContain("blocked.mp4");
});
