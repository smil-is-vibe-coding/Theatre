import { mixTimeline, type Voices } from "@theatre/audio";
import type { Timeline } from "@theatre/director";
import { drawOverlay, loadCaptionFonts, Theatre } from "@theatre/engine";
import humanoidUrl from "../../../assets/shared/rigs/humanoid.glb?url";
import { FONTS } from "./fonts";

/*
 * Makes an MP4 in the browser, so nothing is uploaded. Each frame and the sound come from the
 * same code as the preview. It isn't in real time, so a slow computer can't drop any frames.
 */

export interface ExportedVideo {
  video: Blob;
  /** Set if some apps may not be able to play the video. */
  note?: string;
}

/** `onProgress` is given a fraction from 0 to 1. */
export async function exportVideo(
  timeline: Timeline,
  voices: Voices,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
): Promise<ExportedVideo> {
  if (!("VideoEncoder" in window)) {
    throw new Error(
      "This browser can't make videos. Use a recent version of Chrome, Edge or Safari, " +
        "or use pnpm render.",
    );
  }
  // Only downloaded when someone makes a video.
  const media = await import("mediabunny");
  const [width, height] = timeline.resolution;
  const quality = new media.Quality("high");
  const videoCodec = await media.getFirstEncodableVideoCodec(["avc", "hevc", "vp9", "av1"], {
    width,
    height,
    quality,
    frameRate: timeline.fps,
  });
  if (!videoCodec) {
    throw new Error("This browser can't make a video this size. Try Chrome, or use pnpm render.");
  }

  const mix = mixTimeline(timeline, voices);
  const sound = { numberOfChannels: 2, sampleRate: mix.sampleRate, quality };
  if (!(await media.canEncodeAudio("aac", sound))) {
    // Some browsers can't make AAC, which is what most apps expect.
    const { registerAacEncoder } = await import("@mediabunny/aac-encoder");
    registerAacEncoder();
  }
  const audioCodec = await media.getFirstEncodableAudioCodec(["aac", "opus"], sound);
  if (!audioCodec)
    throw new Error("This browser can't save sound. Try Chrome, or use pnpm render.");
  signal.throwIfAborted();

  const canvas = document.createElement("canvas");
  const picture = document.createElement("canvas");
  canvas.width = picture.width = width;
  canvas.height = picture.height = height;
  const context = picture.getContext("2d", { alpha: false });
  if (!context) throw new Error("This browser couldn't start making the video.");

  const output = new media.Output({
    format: new media.Mp4OutputFormat({ fastStart: "in-memory" }),
    target: new media.BufferTarget(),
  });
  const frames = new media.CanvasSource(picture, {
    codec: videoCodec,
    quality,
    keyFrameInterval: 2,
  });
  const samples = new media.AudioBufferSource({ codec: audioCodec, quality });
  output.addVideoTrack(frames, { frameRate: timeline.fps });
  output.addAudioTrack(samples);

  let theatre: Theatre | undefined;
  try {
    await loadCaptionFonts(FONTS);
    theatre = await Theatre.load({ canvas, timeline, humanoidUrl });
    await output.start();

    const buffer = new AudioBuffer({
      numberOfChannels: 2,
      length: mix.left.length,
      sampleRate: mix.sampleRate,
    });
    buffer.copyToChannel(mix.left, 0);
    buffer.copyToChannel(mix.right, 1);
    // This waits for the pictures to catch up, so it can't be finished first.
    const audioDone = samples.add(buffer).then(() => samples.close());
    // Reported below. This stops it from also being reported if the pictures fail first.
    audioDone.catch(() => undefined);

    const { clock } = theatre;
    for (let frame = 0; frame < clock.frameCount; frame++) {
      signal.throwIfAborted();
      theatre.renderFrame(frame);
      context.drawImage(canvas, 0, 0);
      drawOverlay(context, timeline, clock.timeOf(frame));
      await frames.add(frame / timeline.fps, 1 / timeline.fps);
      onProgress((frame + 1) / clock.frameCount);
      await nextTask();
    }
    frames.close();
    await audioDone;
    await output.finalize();
  } catch (error) {
    if (output.state !== "finalized") await output.cancel().catch(() => undefined);
    throw error;
  } finally {
    theatre?.dispose();
  }

  const common = videoCodec === "avc" && audioCodec === "aac";
  return {
    video: new Blob([output.target.buffer!], { type: "video/mp4" }),
    note: common
      ? undefined
      : `This browser made the video with ${videoCodec.toUpperCase()} and ` +
        `${audioCodec.toUpperCase()}, which some apps can't play. For the most compatible ` +
        `video, use Chrome or Edge on Windows or a Mac, or pnpm render.`,
  };
}

/** Lets the page respond to clicks. Unlike timers, this isn't slowed down in background tabs. */
function nextTask(): Promise<void> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });
}
