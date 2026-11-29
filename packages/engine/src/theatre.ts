import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { CAMERA_FOV, sampleTimeline, type Timeline } from "@theatre/director";
import { Humanoid, loadHumanoidModel } from "./actors/humanoid";
import { FrameClock } from "./timeline/clock";
import { buildStage, type Stage } from "./world/stage";

export interface TheatreOptions {
  canvas: HTMLCanvasElement;
  timeline: Timeline;
  /** Where to fetch the shared humanoid GLB. */
  humanoidUrl: string;
}

/**
 * A stage that can draw any frame of a timeline. It never runs a loop of its own: the studio
 * and the renderer both decide which frame to draw, so they always show the same pictures.
 */
export class Theatre {
  private readonly cast = new Map<string, Humanoid>();
  private timeline!: Timeline;
  private currentClock!: FrameClock;

  private constructor(
    readonly engine: Engine,
    readonly scene: Scene,
    /** The camera the script controls. */
    readonly camera: UniversalCamera,
    private readonly stage: Stage,
    private readonly model: AssetContainer,
  ) {}

  static async load({ canvas, timeline, humanoidUrl }: TheatreOptions): Promise<Theatre> {
    // The drawing buffer is preserved so that frames can be read back after rendering.
    const engine = new Engine(canvas, true, { preserveDrawingBuffer: true, stencil: false });
    try {
      const scene = new Scene(engine);
      // Match glTF (Y up, +Z forward), so assets load without a mirrored root node.
      scene.useRightHandedSystem = true;
      // All motion comes from the timeline; nothing may advance with elapsed time.
      scene.animationsEnabled = false;

      const camera = new UniversalCamera("script", new Vector3(0, 1.5, 6), scene);
      camera.fov = (CAMERA_FOV * Math.PI) / 180;
      camera.minZ = 0.1;
      camera.maxZ = 60;

      const stage = buildStage(scene);
      const model = await loadHumanoidModel(scene, humanoidUrl);
      const theatre = new Theatre(engine, scene, camera, stage, model);
      theatre.setTimeline(timeline);
      theatre.pose(0);
      // Shaders and textures load in the background; wait, or early frames would lack them.
      await scene.whenReadyAsync();
      return theatre;
    } catch (error) {
      engine.dispose();
      throw error;
    }
  }

  get clock(): FrameClock {
    return this.currentClock;
  }

  /** Switches to another timeline. Nothing is reloaded, so this works during playback. */
  setTimeline(timeline: Timeline): void {
    this.timeline = timeline;
    this.currentClock = new FrameClock(timeline.fps, timeline.duration);
    this.stage.setMarks(timeline.marks);

    const ids = new Set(timeline.actors.map((actor) => actor.id));
    for (const [id, actor] of this.cast) {
      if (ids.has(id)) continue;
      actor.dispose();
      this.cast.delete(id);
    }
    for (const { id, look } of timeline.actors) {
      let actor = this.cast.get(id);
      if (!actor) {
        actor = new Humanoid(this.model, this.scene, this.stage, id);
        this.cast.set(id, actor);
      }
      actor.setLook(look);
    }
  }

  /** Poses the scene for a frame and draws it. */
  renderFrame(frame: number): void {
    this.pose(frame);
    this.scene.render();
  }

  dispose(): void {
    this.engine.dispose();
  }

  private pose(frame: number): void {
    const { actors, camera } = sampleTimeline(this.timeline, this.clock.timeOf(frame));
    for (const state of actors) this.cast.get(state.id)!.pose(state);
    this.camera.position.set(...camera.position);
    this.camera.setTarget(new Vector3(...camera.target));
  }
}
