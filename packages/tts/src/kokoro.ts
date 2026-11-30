import type { SpeechRequest } from "@theatre/director";
import { env, KokoroTTS } from "kokoro-js";
import { hindiToPhonemes, isHindi } from "./hindi";
import { kokoroVoice, speakableText, speedFor, unsupportedReason } from "./voices";

const MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX";

type Voice = NonNullable<NonNullable<Parameters<KokoroTTS["generate"]>[1]>["voice"]>;

/** Reads lines using Kokoro, on this computer. It works in browsers and in Node. */
export class HdVoices {
  private constructor(private readonly tts: KokoroTTS) {}

  /**
   * Downloads the model the first time. `onProgress` is given a fraction from 0 to 1. Browsers
   * need the address of the engine's own files. By default they would come from a public CDN,
   * which means running another site's code.
   */
  static async load(
    engine: "node" | { mjs: string; wasm: string },
    onProgress?: (fraction: number) => void,
  ): Promise<HdVoices> {
    if (engine !== "node") env.wasmPaths = engine;
    const tts = await KokoroTTS.from_pretrained(MODEL, {
      // The smallest version that sounds good. Browsers and Node use the same one, so that a
      // line takes about the same time in the preview and in the video.
      dtype: "q8",
      device: engine === "node" ? "cpu" : "wasm",
      progress_callback: (event) => {
        // The other files are tiny, so only follow the model itself.
        if (event.status === "progress" && event.file.endsWith(".onnx")) {
          onProgress?.(Math.min(1, event.progress / 100));
        }
      },
    });
    return new HdVoices(tts);
  }

  /** Records a line, as a WAV file. */
  async speak({ text, voice, style, pace = 1 }: SpeechRequest): Promise<ArrayBuffer> {
    const problem = unsupportedReason(text);
    if (problem) throw new Error(problem);
    const spoken = speakableText(text);
    const options = { voice: kokoroVoice(voice, spoken) as Voice, speed: speedFor(style) * pace };
    if (!isHindi(spoken)) return (await this.tts.generate(spoken, options)).toWav();

    // The package can only convert English, so this gives it phonemes instead of text.
    const phonemes = await hindiToPhonemes(spoken, async (words) => {
      const { phonemize } = await import("phonemizer");
      return (await phonemize(words, "en-us")).join(" ");
    });
    const { input_ids: ids } = this.tts.tokenizer(phonemes, { truncation: true }) as {
      input_ids: Parameters<KokoroTTS["generate_from_ids"]>[0];
    };
    return (await this.tts.generate_from_ids(ids, options)).toWav();
  }
}
