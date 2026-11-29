import type { Camera } from "@theatre/schema";
import {
  positionAt,
  type ActorTrack,
  type CameraPose,
  type PropPlan,
  type ShotPlan,
  type World,
} from "./timeline";

/** Vertical field of view, in degrees. The engine's camera must use the same value. */
export const CAMERA_FOV = 32;

const MIN_DISTANCE = 5.2;
/** Any farther back and the edges of the set would show. */
const MAX_DISTANCE = { stage: 10, outdoor: 18 };
const CLOSE_DISTANCE = 3.9;
/** Space to leave at each side, enough for outstretched arms. */
const MARGIN = 1;

/**
 * Phase 2's only camera: square to the stage, wide enough for everyone's movement in the shot.
 * It can push in on the subject, or on the middle of the group. Phase 5 adds the other types.
 */
export function planCamera(
  camera: Camera,
  shot: { start: number; end: number },
  actors: ActorTrack[],
  props: PropPlan[],
  { environment }: World,
  [width, height]: [number, number],
): ShotPlan["camera"] {
  const tanHalf = Math.tan((CAMERA_FOV * Math.PI) / 360) * (width / height);
  const fit = (points: { x: number; z: number }[], nearest: number) => {
    if (points.length === 0) points = [{ x: 0, z: 0 }];
    const xs = points.map((p) => p.x);
    const left = Math.min(...xs);
    const right = Math.max(...xs);
    const distance = ((right - left) / 2 + MARGIN) / tanHalf;
    const front = Math.max(...points.map((p) => p.z));
    const z = Math.min(MAX_DISTANCE[environment], front + Math.max(nearest, distance));
    return { x: (left + right) / 2, z, front };
  };

  const path = [];
  const steps = Math.max(1, Math.ceil((shot.end - shot.start) / 0.25));
  for (let i = 0; i <= steps; i++) {
    const t = shot.start + ((shot.end - shot.start) * i) / steps;
    path.push(...actors.map((actor) => positionAt(actor, t)));
  }
  const wide = fit(path, MIN_DISTANCE);
  const from: CameraPose = { position: [wide.x, 1.45, wide.z], target: [wide.x, 0.95, wide.front] };
  if (camera.move !== "slow_push_in") return { from, to: from };

  const subject = "subject" in camera ? camera.subject : undefined;
  const prop = props.find(({ id }) => id === subject);
  const focus = subject ? actors.filter((actor) => actor.id === subject) : actors;
  const close = fit(
    prop ? [prop] : focus.map((actor) => positionAt(actor, shot.end)),
    CLOSE_DISTANCE,
  );
  // "Push in" must never move backward, even when the group ends up spread out.
  const z = Math.min(wide.z, close.z);
  return {
    from,
    to: { position: [close.x, 1.3, z], target: [close.x, 0.98, close.front] },
  };
}
