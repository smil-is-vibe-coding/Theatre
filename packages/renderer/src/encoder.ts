import { spawn } from "node:child_process";
import { once } from "node:events";
import { rename, rm } from "node:fs/promises";

export interface VideoFormat {
  width: number;
  height: number;
  fps: number;
  /** A WAV file to use as the soundtrack. */
  audioFile: string;
}

/** Streams raw frames into ffmpeg. The output file only appears once encoding has succeeded. */
export class Mp4Encoder {
  private readonly partial: string;
  private readonly ffmpeg;
  private readonly finished: Promise<void>;

  constructor(
    private readonly outFile: string,
    { width, height, fps, audioFile }: VideoFormat,
  ) {
    this.partial = `${outFile}.partial`;
    // prettier-ignore
    this.ffmpeg = spawn("ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-y",
      "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${width}x${height}`, "-r", `${fps}`, "-i", "-",
      "-i", audioFile, "-map", "0:v", "-map", "1:a",
      // WebGL rows start at the bottom. HD players expect BT.709 colour, so convert and tag it.
      "-vf", "vflip,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",
      "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",
      "-c:a", "aac", "-b:a", "192k",
      "-movflags", "+faststart", "-f", "mp4", this.partial,
    ], { stdio: ["pipe", "ignore", "pipe"] });

    let log = "";
    this.ffmpeg.stderr.on("data", (chunk: Buffer) => (log += chunk.toString()));
    // A crash also breaks the pipe; the exit code below carries the useful message.
    this.ffmpeg.stdin.on("error", () => {});
    this.finished = new Promise((resolve, reject) => {
      this.ffmpeg.on("error", (error) =>
        reject(new Error(`Could not run ffmpeg (is it installed?): ${error.message}`)),
      );
      this.ffmpeg.on("close", (code) =>
        code === 0 ? resolve() : reject(new Error(`ffmpeg failed (exit ${code}): ${log.trim()}`)),
      );
    });
    this.finished.catch(() => {}); // reported by write() or finish()
  }

  /** Resolves when ffmpeg is ready for another frame. */
  async write(frame: Buffer): Promise<void> {
    if (this.ffmpeg.stdin.write(frame)) return;
    await Promise.race([once(this.ffmpeg.stdin, "drain"), this.finished]);
  }

  async finish(): Promise<void> {
    this.ffmpeg.stdin.end();
    await this.finished;
    await rename(this.partial, this.outFile);
  }

  /** Stops encoding and removes the unfinished file. Never throws, so it can't hide the cause. */
  async abort(): Promise<void> {
    this.ffmpeg.kill("SIGKILL");
    await this.finished.catch(() => {});
    await rm(this.partial, { force: true }).catch(() => {});
  }
}
