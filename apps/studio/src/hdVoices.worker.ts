/// <reference lib="webworker" />
import mjs from "@ort/ort-wasm-simd-threaded.jsep.mjs?url";
import wasm from "@ort/ort-wasm-simd-threaded.jsep.wasm?url";
import type { SpeechRequest } from "@theatre/director";
import { HdVoices } from "@theatre/tts";

/* Runs Kokoro away from the page, which would otherwise freeze while it records a line. */

export type HdRequest = { id: number; line: SpeechRequest };
export type HdReply =
  | { type: "progress"; fraction: number }
  | { type: "done"; id: number; wav: ArrayBuffer }
  | { type: "failed"; id: number; message: string };

const send = (reply: HdReply, transfer: Transferable[] = []) => self.postMessage(reply, transfer);

// The engine resolves these from its own location, so they need to be full addresses.
const engine = {
  mjs: new URL(mjs, self.location.origin).href,
  wasm: new URL(wasm, self.location.origin).href,
};

let voices: Promise<HdVoices> | undefined;

self.onmessage = async ({ data: { id, line } }: MessageEvent<HdRequest>) => {
  try {
    voices ??= HdVoices.load(engine, (fraction) => send({ type: "progress", fraction }));
    const wav = await (await voices).speak(line);
    send({ type: "done", id, wav }, [wav]);
  } catch (error) {
    // If the download failed, the next line tries it again.
    await voices?.catch(() => (voices = undefined));
    send({ type: "failed", id, message: error instanceof Error ? error.message : String(error) });
  }
};
