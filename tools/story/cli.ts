/** Writes a story with AI, then makes it into a video. Run with `pnpm story "an idea"`. */
import { spawnSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { PLACES } from "@theatre/director";
import { PACKS } from "@theatre/schema";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const USAGE = `Usage: pnpm story "<idea>" [options]

  -o, --out <file>     Where to write the video (default: story.mp4). The script goes next to it
      --pack <style>   ${PACKS.join(", ")}
      --seconds <n>    How long the video should be, from 5 to 180
      --format <f>     vertical or horizontal
      --place <id>     ${Object.keys(PLACES).join(", ")}
      --voices <v>     hd, gemini or none (default: hd)
      --script-only    Write the script without making the video
  -h, --help           Show this help

It needs Go, and GEMINI_API_KEY in the .env file.`;

interface Result {
  script: { meta: { title: string } };
  warnings: string[];
  attempts: number;
  duration: number;
  model: string;
  logline?: string;
  note?: string;
}

function choose(name: string, value: string | undefined, options: readonly string[]): string[] {
  if (value === undefined) return [];
  if (!options.includes(value)) {
    throw new Error(`There is no ${name} called "${value}". Use one of: ${options.join(", ")}`);
  }
  return [`-${name}`, value];
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: "string", short: "o", default: "story.mp4" },
      pack: { type: "string" },
      seconds: { type: "string" },
      format: { type: "string" },
      place: { type: "string" },
      voices: { type: "string", default: "hd" },
      "script-only": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) return console.log(USAGE);
  const idea = positionals.join(" ").trim();
  if (!idea) throw new Error(USAGE);

  const { seconds } = values;
  if (seconds !== undefined && !(/^\d+$/.test(seconds) && +seconds >= 5 && +seconds <= 180)) {
    throw new Error("--seconds must be a whole number from 5 to 180.");
  }
  const options = [
    ...choose("pack", values.pack, PACKS),
    ...choose("format", values.format, ["vertical", "horizontal"]),
    ...choose("place", values.place, Object.keys(PLACES)),
    ...(seconds ? ["-seconds", seconds] : []),
  ];

  console.log("Writing the story. This can take a few minutes.");
  // "--" keeps an idea that starts with a dash from being read as an option.
  const args = ["run", "-C", "apps/api", "./cmd/story", ...options, "--", idea];
  const written = spawnSync("go", args, {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  if (written.error) throw new Error(`Could not run Go: ${written.error.message}`);
  if (written.status !== 0) throw new Error("The story could not be written.");
  const result = JSON.parse(written.stdout) as Result;

  const video = resolve(values.out);
  const script = `${video.replace(/\.mp4$/i, "")}.json`;
  await mkdir(dirname(video), { recursive: true });
  await writeFile(script, `${JSON.stringify(result.script, null, 2)}\n`);
  console.log(`\n${result.script.meta.title} (${result.duration.toFixed(1)}s)`);
  if (result.logline) console.log(result.logline);
  if (result.note) console.log(`\n${result.note}`);
  for (const warning of result.warnings) console.log(`warning: ${warning}`);
  console.log(`\nSaved the script to ${script}`);
  if (values["script-only"]) return;

  const render = ["-s", "render", script, "--out", video, "--voices", values.voices];
  const rendered = spawnSync("pnpm", render, { cwd: ROOT, stdio: "inherit" });
  if (rendered.status !== 0) throw new Error("The video could not be made.");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
