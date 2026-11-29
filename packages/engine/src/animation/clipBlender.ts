import type { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";

export interface WeightedClip {
  name: string;
  /** Seconds into the clip. */
  time: number;
  weight: number;
}

/**
 * Poses a rig by sampling clips directly rather than playing them. Babylon's own playback
 * advances with elapsed time; this depends only on its arguments, so every frame is repeatable.
 */
export class ClipBlender {
  private readonly clips = new Map<string, AnimationGroup>();

  constructor(groups: AnimationGroup[]) {
    for (const group of groups) {
      group.stop();
      this.clips.set(group.name, group);
    }
  }

  /** Replaces the current pose with a blend of clips. Weights should sum to 1. */
  apply(layers: WeightedClip[]): void {
    const blended = new Map<TransformNode, { q?: Quaternion; p?: Vector3 }>();
    let total = 0;

    for (const { name, time, weight } of layers) {
      const group = this.clips.get(name);
      if (!group) throw new Error(`Unknown clip: ${name}`);
      total += weight;

      for (const { target, animation } of group.targetedAnimations) {
        const node = target as TransformNode;
        const entry = blended.get(node) ?? {};
        blended.set(node, entry);
        const value: unknown = animation.evaluate(time * animation.framePerSecond);

        // `total` is this layer's weight plus every earlier one's, so this is a running average.
        if (value instanceof Quaternion) {
          entry.q = entry.q ? Quaternion.Slerp(entry.q, value, weight / total) : value.clone();
        } else if (value instanceof Vector3) {
          entry.p = entry.p ? Vector3.Lerp(entry.p, value, weight / total) : value.clone();
        }
      }
    }

    for (const [node, { q, p }] of blended) {
      if (q) node.rotationQuaternion = q;
      if (p) node.position = p;
    }
  }
}
