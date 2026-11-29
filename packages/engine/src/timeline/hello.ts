import clips from "../../../../assets/shared/rigs/humanoid.clips.json";
import { lerp, smoothstep, walkDistance } from "./easing";

/** Everything that changes during a demo, at one moment. Positions are in meters. */
export interface DemoFrame {
  actor: {
    x: number;
    /** Radians about +Y. 0 faces +Z, toward the camera. */
    yaw: number;
    /** Clips to blend: each one's local time and its share of the pose. Weights sum to 1. */
    clips: { name: string; time: number; weight: number }[];
  };
  camera: {
    position: [number, number, number];
    target: [number, number, number];
  };
}

export const HELLO_DURATION = 5;

const CROSSFADE = 0.2;
const STRIDE = clips.walk.strideLength;
/** Stopping part-way through the third stride brings the feet together. */
const DISTANCE = STRIDE * 2.8;

/** The actor's marks on the stage floor. */
export const MARK_A = -1.9;
export const MARK_B = MARK_A + DISTANCE;

const WALK = { start: 0.3, duration: 2.6, ramp: 0.3 };
const WALK_END = WALK.start + WALK.duration;
const TURN = { start: WALK_END - 0.1, end: WALK_END + 0.4 };
const WAVE_START = HELLO_DURATION - clips.wave.duration;

/** The hello demo as a pure function of time: idle at A, walk to B, face the camera, wave. */
export function helloAt(t: number): DemoFrame {
  const walked = walkDistance(t - WALK.start, WALK.duration, WALK.ramp, DISTANCE);
  const x = MARK_A + walked;

  const walking =
    smoothstep(WALK.start, WALK.start + CROSSFADE, t) *
    (1 - smoothstep(WALK_END - CROSSFADE, WALK_END, t));
  const waving = smoothstep(WAVE_START, WAVE_START + CROSSFADE, t);

  return {
    actor: {
      x,
      yaw: lerp(Math.PI / 2, 0, smoothstep(TURN.start, TURN.end, t)),
      clips: [
        { name: "idle", time: t % clips.idle.duration, weight: 1 - walking - waving },
        {
          name: "walk",
          // Driven by distance, not time, so the feet match the ground while speeding up too.
          time: ((walked / STRIDE) % 1) * clips.walk.duration,
          weight: walking,
        },
        { name: "wave", time: Math.max(0, t - WAVE_START), weight: waving },
      ].filter((clip) => clip.weight > 0),
    },
    camera: cameraAt(t, x),
  };
}

/** Tracks sideways with the walk, always square to the stage, then pushes in for the wave. */
function cameraAt(t: number, actorX: number): DemoFrame["camera"] {
  const push = smoothstep(1.2, 4.2, t);
  const x = lerp(actorX * 0.45, MARK_B, push);
  return {
    position: [x, lerp(1.45, 1.3, push), lerp(5.8, 3.9, push)],
    target: [x, lerp(0.95, 0.98, push), 0],
  };
}
