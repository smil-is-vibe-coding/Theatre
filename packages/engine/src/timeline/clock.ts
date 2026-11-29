/**
 * Converts between frames and script time. Time is always derived from a frame number, never
 * accumulated, so it cannot drift and any frame can be visited in any order.
 */
export class FrameClock {
  readonly frameCount: number;

  constructor(
    readonly fps: number,
    readonly duration: number,
  ) {
    this.frameCount = Math.max(1, Math.round(duration * fps));
  }

  /** Script time of a frame, in seconds. */
  timeOf(frame: number): number {
    if (!Number.isInteger(frame) || frame < 0 || frame >= this.frameCount) {
      throw new RangeError(`Frame ${frame} is outside 0..${this.frameCount - 1}`);
    }
    return frame / this.fps;
  }

  /** The frame on screen at a given time, looping past the end. Used for live preview. */
  frameAt(seconds: number): number {
    return Math.floor(seconds * this.fps) % this.frameCount;
  }
}
