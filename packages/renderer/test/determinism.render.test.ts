import { readdirSync } from "node:fs";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { compileText, type Timeline } from "@theatre/director";
import { PACKS } from "@theatre/schema";
import { afterAll, beforeAll, expect, it } from "vitest";
import { renderTimeline } from "../src/index";

const scripts = new URL("../../../examples/scripts/", import.meta.url);

/** Compiles an example script, shrunk so that it renders quickly. */
async function load(file: string, fps: number): Promise<Timeline> {
  const { timeline } = compileText(await readFile(new URL(file, scripts), "utf8"));
  return { ...timeline!, fps, resolution: [320, 180] };
}

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "theatre-"));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

it("renders a playable video, with the same frames every time", async () => {
  const outFile = join(dir, "hello.mp4");
  const timeline = await load("hello.json", 10);
  const first = await renderTimeline(timeline, { outFile });
  const second = await renderTimeline(timeline);

  expect(first.frameHashes).toHaveLength(50);
  expect(second.frameHashes).toEqual(first.frameHashes);
  expect(second.digest).toBe(first.digest); // this also covers the sound
  // The character is always moving, so a repeated frame means the scene is frozen or blank.
  expect(new Set(first.frameHashes).size).toBe(50);

  // prettier-ignore
  const { stdout } = await promisify(execFile)("ffprobe", [
    "-v", "error", "-of", "json",
    "-show_entries", "stream=codec_name,width,height,nb_frames,duration,channels", outFile,
  ]);
  const [video, audio] = JSON.parse(stdout).streams;
  expect(audio).toMatchObject({ codec_name: "aac", channels: 2 });
  expect(Number(audio.duration)).toBeCloseTo(5, 1);
  expect(video).toMatchObject({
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
  await expect(renderTimeline(await load("hello.json", 10), { outFile })).rejects.toThrow(
    /ffmpeg failed/,
  );
  expect(await readdir(dir)).not.toContain("blocked.mp4");
});

it.each(readdirSync(scripts))("renders %s", async (file) => {
  const timeline = await load(file, 2);
  const { frameHashes } = await renderTimeline(timeline);
  expect(frameHashes).toHaveLength(Math.round(timeline.duration * 2));
  expect(new Set(frameHashes).size).toBeGreaterThan(frameHashes.length / 2);
});

it("draws every style differently, and the same way each time", async () => {
  const timeline = await load("picnic.json", 1);
  timeline.duration = 2;
  const digests = new Set<string>();
  for (const pack of [undefined, ...PACKS]) {
    const first = await renderTimeline({ ...timeline, pack });
    const second = await renderTimeline({ ...timeline, pack });
    expect(second.frameHashes).toEqual(first.frameHashes);
    digests.add(first.digest);
  }
  expect(digests.size).toBe(PACKS.length + 1);
});

it("adds subtitles and speech, the same way each time", async () => {
  const timeline = await load("cherry-blossoms.json", 2);
  timeline.resolution = [180, 320];
  const voices = new Map(
    timeline.speech.map(({ key }) => [key, new Float32Array(24_000).fill(0.2)]),
  );
  const first = await renderTimeline(timeline, { voices });
  const second = await renderTimeline(timeline, { voices });
  expect(second.digest).toBe(first.digest);

  const silent = await renderTimeline({ ...timeline, captions: [] });
  expect(silent.audioHash).not.toBe(first.audioHash);
  // Subtitles only change the frames that have them.
  const changed = first.frameHashes.filter((hash, i) => hash !== silent.frameHashes[i]).length;
  expect(changed).toBeGreaterThan(8);
  expect(changed).toBeLessThan(first.frameHashes.length - 8);
});
