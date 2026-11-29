import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import type { DemoScript } from "@theatre/schema";
import { loadHumanoid, type Humanoid } from "./actors/humanoid";
import { FrameClock } from "./timeline/clock";
import { HELLO_DURATION, helloAt, MARK_A, MARK_B } from "./timeline/hello";
import { buildStage } from "./world/stage";

export interface TheatreOptions {
  canvas: HTMLCanvasElement;
  script: DemoScript;
  /** Where to fetch the shared humanoid GLB. */
  humanoidUrl: string;
}

/**
 * A loaded script that can draw any of its frames. It never runs a loop of its own: the studio
 * and the renderer both decide which frame to draw, so they always show the same pictures.
 */
export class Theatre {
  private constructor(
    readonly engine: Engine,
    readonly scene: Scene,
    readonly clock: FrameClock,
    /** The camera the script controls. */
    readonly camera: UniversalCamera,
    private readonly actor: Humanoid,
  ) {}

  static async load({ canvas, script, humanoidUrl }: TheatreOptions): Promise<Theatre> {
    // The drawing buffer is preserved so that frames can be read back after rendering.
    const engine = new Engine(canvas, true, { preserveDrawingBuffer: true, stencil: false });
    try {
      const scene = new Scene(engine);
      // Match glTF (Y up, +Z forward), so assets load without a mirrored root node.
      scene.useRightHandedSystem = true;
      // All motion comes from the timeline; nothing may advance with elapsed time.
      scene.animationsEnabled = false;

      const camera = new UniversalCamera("script", new Vector3(0, 1.5, 6), scene);
      camera.fov = (32 * Math.PI) / 180;
      camera.minZ = 0.1;
      camera.maxZ = 60;

      const stage = buildStage(scene, [MARK_A, MARK_B]);
      const actor = await loadHumanoid(scene, humanoidUrl);
      for (const mesh of actor.meshes) stage.castShadow(mesh);

      const clock = new FrameClock(script.meta.fps, HELLO_DURATION);
      const theatre = new Theatre(engine, scene, clock, camera, actor);
      theatre.pose(0);
      // Shaders and textures load in the background; wait, or early frames would lack them.
      await scene.whenReadyAsync();
      return theatre;
    } catch (error) {
      engine.dispose();
      throw error;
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
    const { actor, camera } = helloAt(this.clock.timeOf(frame));
    this.actor.root.position.x = actor.x;
    this.actor.root.rotation.y = actor.yaw;
    this.actor.clips.apply(actor.clips);
    this.camera.position.set(...camera.position);
    this.camera.setTarget(new Vector3(...camera.target));
  }
}
