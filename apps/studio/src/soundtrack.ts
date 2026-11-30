import { mixTimeline, type Voices } from "@theatre/audio";
import type { Timeline } from "@theatre/director";

/**
 * Plays a timeline's soundtrack in a loop. While it plays, its clock is the one to follow:
 * people notice sound that drifts from the picture more than a skipped frame.
 */
export class Soundtrack {
  private readonly context = new AudioContext();
  private readonly volume = this.context.createGain();
  private buffer?: AudioBuffer;
  private source?: AudioBufferSourceNode;
  /** The context's time when the soundtrack was at 0 seconds. */
  private origin = 0;

  constructor() {
    this.volume.connect(this.context.destination);
  }

  /** Browsers only allow sound after a click or key press, so call this from one. */
  unlock(): void {
    if (this.context.state !== "suspended") return;
    // This fails if the user leaves the studio before the sound has started, which is fine.
    this.context.resume().catch(() => undefined);
  }

  set muted(muted: boolean) {
    this.volume.gain.setTargetAtTime(muted ? 0 : 1, this.context.currentTime, 0.01);
  }

  /** Switches to another timeline. This stops any sound, so call `play` to carry on. */
  load(timeline: Timeline, voices: Voices): void {
    this.stop();
    const { sampleRate, left, right } = mixTimeline(timeline, voices);
    this.buffer = this.context.createBuffer(2, left.length, sampleRate);
    this.buffer.copyToChannel(left, 0);
    this.buffer.copyToChannel(right, 1);
  }

  /** Whether sound is playing, and not just waiting for permission. */
  get playing(): boolean {
    return this.source !== undefined && this.context.state === "running";
  }

  /** Starts from a point in the timeline. Does nothing until sound is allowed. */
  play(seconds: number): void {
    this.stop();
    if (!this.buffer || this.context.state !== "running") return;
    const source = this.context.createBufferSource();
    source.buffer = this.buffer;
    source.loop = true;
    source.connect(this.volume);
    const offset = seconds % this.buffer.duration;
    source.start(0, offset);
    this.origin = this.context.currentTime - offset;
    this.source = source;
  }

  stop(): void {
    this.source?.stop();
    this.source?.disconnect();
    this.source = undefined;
  }

  /** The part of the soundtrack being heard now, in seconds. */
  get position(): number {
    // Sound takes a moment to reach the speakers, which can be a while over Bluetooth.
    const heard = this.context.currentTime - this.origin - (this.context.outputLatency || 0);
    return Math.max(0, heard) % this.buffer!.duration;
  }

  dispose(): void {
    this.stop();
    void this.context.close();
  }
}
