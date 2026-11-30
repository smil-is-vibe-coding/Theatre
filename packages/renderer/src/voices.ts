import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { decodeSpeech } from "@theatre/audio";
import {
  missingSpeech,
  type SpeechClip,
  type SpeechRequest,
  type Timeline,
} from "@theatre/director";
import { HD_VERSION, HdVoices } from "@theatre/tts";

export interface LoadedVoices {
  library: Record<string, SpeechClip>;
  samples: Map<string, Float32Array>;
}

/** Something that can record lines. */
export interface VoiceEngine {
  /** Keeps its recordings apart from other engines' ones. */
  name: string;
  speak(line: SpeechRequest): Promise<ArrayBuffer>;
}

/** Records lines on this computer. It's free, and only needs the internet the first time. */
export function hdEngine(
  folder: string,
  onDownload?: (done: number, total: number) => void,
): VoiceEngine {
  let voices: Promise<HdVoices> | undefined;
  const load = async () => {
    // By default, the model is saved inside node_modules, and lost when that's reinstalled.
    const { env } = await import("@huggingface/transformers");
    env.cacheDir = folder;
    return HdVoices.load("node", (done) => onDownload?.(Math.round(done * 100), 100));
  };
  return {
    name: HD_VERSION,
    async speak(line) {
      // Only loaded if something needs recording.
      voices ??= load();
      return (await voices).speak(line);
    },
  };
}

/** Records lines with Gemini, through the Go server. The free tier is very limited. */
export function geminiEngine(server: string, accessCode = ""): VoiceEngine {
  return {
    name: "gemini-1",
    async speak({ text, voice, style }) {
      let response: Response;
      try {
        response = await fetch(new URL("/api/speech", server), {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Access-Code": accessCode },
          body: JSON.stringify({ text, voice, style }),
        });
      } catch {
        throw new Error(`The server at ${server} isn't running. Start it with "pnpm dev".`);
      }
      if (!response.ok) {
        const { error } = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(error ?? response.statusText);
      }
      return response.arrayBuffer();
    },
  };
}

/** Gets a recording of every line in a timeline. Each line is only recorded once. */
export async function loadVoices(
  timeline: Timeline,
  engine: VoiceEngine,
  folder: string,
  onProgress?: (done: number, total: number) => void,
): Promise<LoadedVoices> {
  const voices: LoadedVoices = { library: {}, samples: new Map() };
  const lines = missingSpeech(timeline);
  await mkdir(folder, { recursive: true });
  for (const [i, { key, ...line }] of lines.entries()) {
    const id = createHash("sha256").update(`${engine.name} ${key}`).digest("hex");
    const file = join(folder, `${id}.wav`);
    let wav: Uint8Array | null = await readFile(file).catch(() => null);
    if (!wav) {
      try {
        wav = new Uint8Array(await engine.speak(line));
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new Error(
          `Could not record a line: ${reason}\n` +
            `To render without speech, add "--voices none". For other languages, "--voices gemini" ` +
            `works too, but its free tier is very limited.`,
          { cause: error },
        );
      }
      // Saved in one step, so that stopping halfway can't leave a broken file.
      await writeFile(`${file}.partial`, wav);
      await rename(`${file}.partial`, file);
    }
    const { samples, clip } = decodeSpeech(
      wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength) as ArrayBuffer,
    );
    voices.library[key] = clip;
    voices.samples.set(key, samples);
    onProgress?.(i + 1, lines.length);
  }
  return voices;
}
