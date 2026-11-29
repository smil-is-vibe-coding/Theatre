import clips from "../../../assets/shared/rigs/humanoid.clips.json";

export interface ClipInfo {
  /** Seconds. */
  duration: number;
  /** Whether the clip is made to repeat. */
  loop: boolean;
  /** Ground covered by one loop, in meters. Locomotion clips only. */
  strideLength?: number;
}

/** Every animation the shared humanoid rig can play. */
export const HUMANOID_CLIPS: Readonly<Record<string, ClipInfo>> = clips;

// The asset manifest, archetype registry and skin packs arrive in Phase 3.
