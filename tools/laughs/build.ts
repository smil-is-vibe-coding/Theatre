/**
 * Makes the laughs in `assets/shared/laughs` from their original recordings. Run `pnpm gen:laughs`
 * after editing `sources.ts`. It needs ffmpeg, and the internet for any recordings that it doesn't
 * already have in `.cache/laughs`. Nothing else needs either of them.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { format } from "prettier";
import { LAUGHERS, type Take } from "./sources";

const RATE = 24_000;
/** The same as for speech, so that the mouth can use both. */
const LEVELS_PER_SECOND = 50;
/** The laugh clip lasts 2.4 seconds, and this leaves time to lean back first. */
const LONGEST = 2.15;
const LOUDNESS = 0.1;
const MAX_PEAK = 0.5;

const root = new URL("../../", import.meta.url);
const cache = new URL(".cache/laughs/", root);
const out = new URL("assets/shared/laughs/", root);
const HOST = "https://huggingface.co/datasets/Fhrozen/FSD50k/resolve/main/clips";

type Hashes = Record<string, string>;
const hashFile = new URL("tools/laughs/hashes.json", root);
const known = await readFile(hashFile, "utf8")
  .then((text) => JSON.parse(text) as Hashes)
  .catch((): Hashes => ({}));
const hashes: Hashes = {};

/** Gets a recording, and checks that it's still the same one that was chosen. */
async function fetchClip({ clip, split }: Take): Promise<URL> {
  const file = new URL(`${clip}.wav`, cache);
  let bytes: Uint8Array | null = await readFile(file).catch(() => null);
  if (!bytes) {
    const response = await fetch(`${HOST}/${split}/${clip}.wav`, {
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) throw new Error(`Could not download ${clip}: ${response.statusText}`);
    bytes = new Uint8Array(await response.arrayBuffer());
    const partial = new URL(`${clip}.partial`, cache);
    await writeFile(partial, bytes);
    await rename(partial, file);
  }
  const hash = createHash("sha256").update(bytes).digest("hex");
  if (known[clip] && known[clip] !== hash) {
    throw new Error(`Recording ${clip} has changed, so listen to it before using it.`);
  }
  hashes[clip] = hash;
  return file;
}

function decode(file: URL): Float32Array {
  const bytes = execFileSync(
    "ffmpeg",
    // The filter removes rumble that's too low to be part of anyone's voice.
    // prettier-ignore
    ["-v", "error", "-i", file.pathname, "-af", "highpass=f=75", "-ac", "1", "-ar", `${RATE}`,
      "-f", "f32le", "-"],
    { maxBuffer: 1e8 },
  );
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
}

function measure(samples: Float32Array): number[] {
  const size = RATE / LEVELS_PER_SECOND;
  return Array.from({ length: Math.ceil(samples.length / size) }, (_, i) => {
    const frame = samples.subarray(i * size, (i + 1) * size);
    return Math.sqrt(frame.reduce((sum, v) => sum + v * v, 0) / frame.length);
  });
}

function cut(all: Float32Array, { from, to }: Take): { samples: Float32Array; levels: number[] } {
  const start = Math.round(from * RATE);
  const latest = Math.min(all.length, Math.round(Math.min(to, from + LONGEST) * RATE));
  // Ends at the quietest moment nearby, so that it isn't cut off in the middle of a "ha".
  const size = RATE / LEVELS_PER_SECOND;
  const tail = measure(all.subarray(latest - size * 12, latest));
  const quietest = tail.lastIndexOf(Math.min(...tail));
  const end = latest - size * (tail.length - 1 - quietest);

  const part = all.slice(start, end);
  const loudness = measure(part);
  const typical = [...loudness].sort((a, b) => a - b)[Math.floor(loudness.length * 0.9)]!;
  const heard = loudness.filter((level) => level > typical * 0.1);
  const average = Math.sqrt(heard.reduce((sum, v) => sum + v * v, 0) / heard.length);
  const peak = part.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
  const gain = Math.min(LOUDNESS / average, MAX_PEAK / peak);
  const [fadeIn, fadeOut] = [0.008 * RATE, 0.08 * RATE];
  const samples = part.map(
    (v, i) => v * gain * Math.min(1, i / fadeIn, (part.length - 1 - i) / fadeOut),
  );
  const levels = measure(samples).map(
    (level) => Math.round(Math.min(1, level / (typical * gain)) * 100) / 100,
  );
  return { samples, levels };
}

/** Squeezes a sample into 8 bits (μ-law), which keeps quiet sounds clear. */
function compress(value: number): number {
  const size = Math.log1p(255 * Math.min(1, Math.abs(value))) / Math.log(256);
  return Math.round(127.5 + 127.5 * Math.sign(value) * size);
}

await mkdir(cache, { recursive: true });
await mkdir(out, { recursive: true });
const people = [];
const sounds: Record<string, string> = {};
for (const { id, age, gender, deep, by, takes } of LAUGHERS) {
  const laughs = [];
  for (const [i, source] of takes.entries()) {
    const { samples, levels } = cut(decode(await fetchClip(source)), source);
    const name = `${id}_${i + 1}`;
    sounds[name] = Buffer.from(Uint8Array.from(samples, compress)).toString("base64");
    const duration = Math.round((samples.length / RATE) * 1000) / 1000;
    laughs.push({ id: name, clip: source.clip, duration, levels });
    console.log(`${name.padEnd(16)} ${duration.toFixed(2)}s  Freesound ${source.clip}, by ${by}`);
  }
  people.push({ id, age, gender, ...(deep && { deep }), laughs });
}

const json = (value: unknown) => format(JSON.stringify(value), { parser: "json", printWidth: 100 });
await writeFile(new URL("laughs.json", out), await json(people));
await writeFile(new URL("sounds.json", out), `${JSON.stringify({ rate: RATE, sounds })}\n`);
await writeFile(hashFile, await json(hashes));

const credits = LAUGHERS.map(({ id, by, about, takes }) => {
  const clips = [...new Set(takes.map(({ clip }) => clip))];
  const links = clips.map((clip) => `[${clip}](https://freesound.org/s/${clip}/)`).join(", ");
  return `| \`${id}\` | ${about} | ${by} | ${links} |`;
});
await writeFile(
  new URL("README.md", out),
  await format(
    `# Laughs

These are recordings of real people laughing. They're all under
[CC0](https://creativecommons.org/publicdomain/zero/1.0/), so anyone can use them for anything,
including in videos, and nobody has to be credited. We'd still like to thank everyone who shared
them on [Freesound](https://freesound.org). The copies and their details come from
[FSD50K](https://zenodo.org/records/4060432), by Fonseca et al. (2020).

They were shortened, made equally loud and compressed. This file and the JSON files are made by
\`pnpm gen:laughs\`, so edit \`tools/laughs/sources.ts\` instead.

| Voice | What its recordist or title says | Shared by | Freesound |
| --- | --- | --- | --- |
${credits.join("\n")}
`,
    { parser: "markdown", printWidth: 100 },
  ),
);
