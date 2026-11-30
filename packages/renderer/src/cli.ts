import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { compileText } from "@theatre/director";
import { formatIssue } from "@theatre/schema";
import { renderTimeline } from "./render";
import { geminiEngine, hdEngine, loadVoices, type VoiceEngine } from "./voices";

const USAGE = `Usage: pnpm render <script.json> [options]

  -o, --out <file>  Where to write the video (default: out.mp4)
      --gpu         Use the GPU if available (faster, but pixels can vary between machines)
      --verify      Render a second time and check that every frame is identical
      --voices <v>  Who reads the lines (default: hd)
                      hd      Free and unlimited, in English and Hindi. Downloads 92 MB once
                      gemini  More languages, but the free tier is very limited
                      none    No speech, but subtitles still appear
  -h, --help        Show this help

Gemini voices need the server, which "pnpm dev" starts. To use another one, set THEATRE_API to
its address, and ACCESS_CODE if it needs one.`;

const cacheFolder = (name: string) =>
  fileURLToPath(new URL(`../../../.cache/${name}`, import.meta.url));

function chooseEngine(name: string): VoiceEngine | undefined {
  switch (name) {
    case "hd":
      return hdEngine(cacheFolder("models"), progress("Downloading voices (%)"));
    case "gemini":
      return geminiEngine(
        process.env.THEATRE_API ?? "http://127.0.0.1:8787",
        process.env.ACCESS_CODE,
      );
    case "none":
      return undefined;
    default:
      throw new Error(`There are no "${name}" voices. Use hd, gemini or none.`);
  }
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: "string", short: "o", default: "out.mp4" },
      gpu: { type: "boolean", default: false },
      verify: { type: "boolean", default: false },
      voices: { type: "string", default: "hd" },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) return console.log(USAGE);
  const [scriptFile] = positionals;
  if (!scriptFile || positionals.length > 1) throw new Error(USAGE);

  const text = await readFile(scriptFile, "utf8");
  const draft = compileText(text);
  const engine = chooseEngine(values.voices);
  const voices =
    draft.timeline && engine
      ? await loadVoices(draft.timeline, engine, cacheFolder("voices"), progress("Voices"))
      : undefined;
  // Compiled again, because the recordings decide how long each line takes.
  const { input, timeline, issues } = voices ? compileText(text, voices.library) : draft;
  for (const issue of issues) {
    console.error(`${issue.severity}: ${formatIssue(input, issue)}`);
  }
  if (!timeline) throw new Error(`\n${scriptFile} has errors, so nothing was rendered.`);

  const outFile = resolve(values.out);
  const [width, height] = timeline.resolution;
  console.log(
    `Rendering ${scriptFile} (${timeline.duration}s) at ${width}x${height}, ${timeline.fps} fps`,
  );

  const started = performance.now();
  const first = await renderTimeline(timeline, {
    outFile,
    voices: voices?.samples,
    gpu: values.gpu,
    onProgress: progress("Frames"),
  });
  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  console.log(`Wrote ${outFile} (${first.frameHashes.length} frames in ${seconds}s)`);
  console.log(`Driver: ${first.gpu}`);
  console.log(`Digest: ${first.digest}`);

  if (values.verify) {
    const second = await renderTimeline(timeline, {
      voices: voices?.samples,
      gpu: values.gpu,
      onProgress: progress("Verifying"),
    });
    const changed = first.frameHashes.filter((hash, i) => hash !== second.frameHashes[i]).length;
    if (changed > 0) throw new Error(`Not deterministic: ${changed} frames differ between runs`);
    if (first.audioHash !== second.audioHash) {
      throw new Error("Not deterministic: the sound differs between runs");
    }
    console.log("Verified: both renders produced identical frames and sound");
  }
}

/** Updates one line on a terminal; stays quiet when the output is piped. */
function progress(label: string): ((done: number, total: number) => void) | undefined {
  if (!process.stdout.isTTY) return undefined;
  return (done, total) => {
    process.stdout.write(`\r${label}: ${done}/${total}${done === total ? "\n" : ""}`);
  };
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
