import { HUMANOID_CLIPS, type ClipCue } from "@theatre/assets";
import {
  loopsAt,
  positionAt,
  sampleTimeline,
  weightAt,
  type ActorTrack,
  type ClipSegment,
  type SfxPlan,
  type Timeline,
} from "@theatre/director";

export type SoundName = ClipCue["sound"] | SfxPlan["sound"];

export interface SoundEvent {
  /** Seconds from the start of the video. */
  time: number;
  sound: SoundName;
  /** Loudness, from 0 to 1. */
  volume: number;
  /** -1 is left and 1 is right, as the audience hears it. */
  pan: number;
}

/** How far to the side of the camera something sounds fully left or right, in meters. */
const PAN_WIDTH = 6;
/** Turns smaller than this don't need a step, in radians. */
const SHUFFLE_ANGLE = 0.7;

/** Every sound in a video, in time order. Sounds come from the animations that make them. */
export function soundEvents(timeline: Timeline): SoundEvent[] {
  const events: SoundEvent[] = [];
  const add = (time: number, sound: SoundName, volume: number, x?: number) => {
    if (time >= timeline.duration) return;
    let pan = 0;
    if (x !== undefined) {
      const offset = x - sampleTimeline(timeline, time).camera.position[0];
      // Never all the way to one side, which sounds unnatural on headphones.
      pan = 0.8 * Math.min(1, Math.max(-1, offset / PAN_WIDTH));
    }
    events.push({ time, sound, volume, pan });
  };

  for (const actor of timeline.actors) {
    for (const segment of [...actor.clips, ...actor.gestures]) {
      for (const { time, cue } of cueTimes(actor, segment)) {
        add(time, cue.sound, cue.volume, positionAt(actor, time).x);
      }
      // The last step of a walk brings the feet together.
      if (segment.move && segment.end - segment.start > 0.5) {
        add(segment.end - 0.05, "footstep", 0.45, positionAt(actor, segment.end).x);
      }
    }
    for (const turn of actor.turns) {
      if (Math.abs(turn.by) < SHUFFLE_ANGLE) continue;
      const time = turn.start + turn.duration / 2;
      if (time < turn.end) add(time, "footstep", 0.35, positionAt(actor, time).x);
    }
  }

  for (const { time, sound, volume, actor: id } of timeline.sfx) {
    const actor = timeline.actors.find((track) => track.id === id);
    add(time, sound, volume, actor && positionAt(actor, time).x);
  }
  return events.sort((a, b) => a.time - b.time);
}

/** When each of a clip's cues happens. Skips any while the clip is still fading in or out. */
function cueTimes(actor: ActorTrack, segment: ClipSegment): { time: number; cue: ClipCue }[] {
  const { cues = [] } = HUMANOID_CLIPS[segment.clip]!;
  const found: { time: number; cue: ClipCue }[] = [];
  if (cues.length === 0) return found;
  const total = loopsAt(actor, segment, segment.end);
  for (let loop = 0; loop <= total; loop++) {
    for (const cue of cues) {
      if (loop + cue.at >= total) continue;
      const time = timeAtLoop(actor, segment, loop + cue.at);
      if (weightAt(segment, time) >= 0.5) found.push({ time, cue });
    }
  }
  return found;
}

/** Finds when a clip reaches a point. Walks speed up and slow down, so this has to search. */
function timeAtLoop(actor: ActorTrack, segment: ClipSegment, loops: number): number {
  let low = segment.start;
  let high = segment.end;
  for (let i = 0; i < 30; i++) {
    const middle = (low + high) / 2;
    if (loopsAt(actor, segment, middle) < loops) low = middle;
    else high = middle;
  }
  return high;
}
