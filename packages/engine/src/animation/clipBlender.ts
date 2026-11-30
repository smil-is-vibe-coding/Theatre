import type { Animation } from "@babylonjs/core/Animations/animation";
import type { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { WeightedClip } from "@theatre/director";
import { isUpperBody, mix, slerp, type Pose, type Quat, type Vec3 } from "@theatre/rig";

/** One clip's animations: the hips' position, and each bone's rotation. */
interface Clip {
  hips?: Animation;
  rotations: Map<string, Animation>;
}

/**
 * Works out poses by sampling clips directly rather than playing them. Babylon's own playback
 * advances with elapsed time; this depends only on its arguments, so every frame is repeatable.
 */
export class ClipBlender {
  private readonly clips = new Map<string, Clip>();

  constructor(groups: readonly AnimationGroup[]) {
    for (const group of groups) {
      group.stop();
      const clip: Clip = { rotations: new Map() };
      for (const { target, animation } of group.targetedAnimations) {
        const { name } = target as { name: string };
        if (animation.targetProperty === "position") clip.hips = animation;
        else clip.rotations.set(name, animation);
      }
      this.clips.set(group.name, clip);
    }
  }

  /** Blends whole-body clips, whose weights should sum to 1. Then adds gestures on top. */
  sample(clips: readonly WeightedClip[], gestures: readonly WeightedClip[]): Pose {
    let pose: Pose = { hips: [0, 0, 0], rotations: {} };
    let total = 0;
    for (const clip of clips) {
      const next = this.poseOf(clip);
      total += clip.weight;
      // `total` is this clip's weight plus every earlier one's, so this is a running average.
      pose = total === clip.weight ? next : blend(pose, next, clip.weight / total);
    }
    for (const gesture of gestures) {
      const { rotations } = this.poseOf(gesture);
      for (const [bone, q] of Object.entries(rotations)) {
        if (!isUpperBody(bone)) continue;
        pose.rotations[bone] = slerp(pose.rotations[bone] ?? q, q, gesture.weight);
      }
    }
    return pose;
  }

  private poseOf({ name, time }: WeightedClip): Pose {
    const clip = this.clips.get(name);
    if (!clip) throw new Error(`Unknown clip: ${name}`);
    const read = (animation: Animation): unknown =>
      animation.evaluate(time * animation.framePerSecond);

    const rotations: Record<string, Quat> = {};
    for (const [bone, animation] of clip.rotations) {
      const value = read(animation);
      if (value instanceof Quaternion) rotations[bone] = [value.x, value.y, value.z, value.w];
    }
    const hips = clip.hips && read(clip.hips);
    return { hips: hips instanceof Vector3 ? [hips.x, hips.y, hips.z] : [0, 0, 0], rotations };
  }
}

function blend(a: Pose, b: Pose, t: number): Pose {
  const rotations: Record<string, Quat> = {};
  for (const [bone, q] of Object.entries(b.rotations)) {
    rotations[bone] = slerp(a.rotations[bone] ?? q, q, t);
  }
  return { hips: mix(a.hips, b.hips, t) as Vec3, rotations };
}
