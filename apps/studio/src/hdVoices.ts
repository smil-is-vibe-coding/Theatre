import type { SpeechRequest } from "@theatre/director";
import type { HdReply, HdRequest } from "./hdVoices.worker";

/** Sends lines to the worker that records them. The worker only starts when it's needed. */
export class HdRecorder {
  private worker?: Worker;
  private nextId = 0;
  private readonly waiting = new Map<
    number,
    { resolve(wav: ArrayBuffer): void; reject(error: Error): void }
  >();

  /** Lines being recorded now. Asking for one of them again waits for the same recording. */
  private readonly active = new Map<string, Promise<ArrayBuffer>>();

  /** `onDownload` is given a fraction from 0 to 1 while the model downloads. */
  constructor(private readonly onDownload: (fraction: number) => void) {}

  record({ text, voice, style, pace }: SpeechRequest): Promise<ArrayBuffer> {
    const key = JSON.stringify([text, voice, style, pace]);
    const existing = this.active.get(key);
    if (existing) return existing;

    const id = this.nextId++;
    const request: HdRequest = { id, line: { text, voice, style, pace } };
    const recording = new Promise<ArrayBuffer>((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.start().postMessage(request);
    }).finally(() => this.active.delete(key));
    this.active.set(key, recording);
    return recording;
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = undefined;
    this.waiting.clear();
    this.active.clear();
  }

  private start(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL("./hdVoices.worker.ts", import.meta.url), {
      type: "module",
    });
    worker.onmessage = ({ data }: MessageEvent<HdReply>) => {
      if (data.type === "progress") {
        this.onDownload(data.fraction);
        return;
      }
      const request = this.waiting.get(data.id);
      this.waiting.delete(data.id);
      if (data.type === "done") request?.resolve(data.wav);
      else request?.reject(new Error(data.message));
    };
    worker.onerror = (event) => {
      event.preventDefault();
      // The worker itself failed, so nothing that was sent to it will finish.
      const error = new Error("HD voices could not start in this browser.");
      for (const { reject } of this.waiting.values()) reject(error);
      this.dispose();
    };
    this.worker = worker;
    return worker;
  }
}
