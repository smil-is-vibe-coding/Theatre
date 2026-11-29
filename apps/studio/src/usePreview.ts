import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Theatre } from "@theatre/engine";
import type { DemoScript } from "@theatre/schema";
import { useEffect, useRef, useState } from "react";
import humanoidUrl from "../../../assets/shared/rigs/humanoid.glb?url";

export type View = "script" | "orbit";

export interface Preview {
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  status: "loading" | "ready" | { error: string };
  frame: number;
  frameCount: number;
  playing: boolean;
  setPlaying(playing: boolean): void;
  seek(frame: number): void;
  setView(view: View): void;
}

/** Runs a script on a canvas. Real time only picks which frame to show, never how it looks. */
export function usePreview(script: DemoScript): Preview {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const theatreRef = useRef<{ theatre: Theatre; orbit: ArcRotateCamera }>(null);
  /** Read by the draw loop, which runs outside React. */
  const playback = useRef({ frame: 0, playing: true, seconds: 0 });

  const [status, setStatus] = useState<Preview["status"]>("loading");
  const [frame, setFrame] = useState(0);
  const [frameCount, setFrameCount] = useState(1);
  const [playing, setPlayingState] = useState(true);

  useEffect(() => {
    const canvas = canvasRef.current!;
    let disposed = false;
    let dispose = () => {};

    const start = async () => {
      const theatre = await Theatre.load({ canvas, script, humanoidUrl });
      if (disposed) return theatre.dispose();

      const { engine, scene, clock } = theatre;
      const orbit = new ArcRotateCamera(
        "orbit",
        Math.PI / 2 + 0.5,
        1.25,
        6.5,
        new Vector3(0, 0.9, 0),
        scene,
      );
      orbit.minZ = 0.1;
      orbit.lowerRadiusLimit = 1.5;
      orbit.upperRadiusLimit = 12;
      orbit.upperBetaLimit = Math.PI / 2 - 0.03; // stay above the floor
      orbit.wheelDeltaPercentage = 0.01;
      theatreRef.current = { theatre, orbit };

      const resize = new ResizeObserver(() => engine.resize());
      resize.observe(canvas);

      engine.runRenderLoop(() => {
        const state = playback.current;
        if (state.playing) {
          state.seconds += engine.getDeltaTime() / 1000;
          state.frame = clock.frameAt(state.seconds);
          setFrame(state.frame);
        }
        theatre.renderFrame(state.frame);
      });
      dispose = () => {
        resize.disconnect();
        theatreRef.current = null;
        theatre.dispose();
      };
      setFrameCount(clock.frameCount);
      setStatus("ready");
    };

    start().catch((error: unknown) => {
      if (!disposed) setStatus({ error: error instanceof Error ? error.message : String(error) });
    });
    return () => {
      disposed = true;
      dispose();
    };
  }, [script]);

  const setPlaying = (next: boolean) => {
    playback.current.playing = next;
    setPlayingState(next);
  };

  return {
    canvasRef,
    status,
    frame,
    frameCount,
    playing,
    setPlaying,
    seek(next) {
      setPlaying(false);
      // Aim for the middle of the frame, so rounding can't land on the one before.
      playback.current.seconds = (next + 0.5) / script.meta.fps;
      playback.current.frame = next;
      setFrame(next);
    },
    setView(view) {
      if (!theatreRef.current) return;
      const { theatre, orbit } = theatreRef.current;
      orbit.detachControl();
      if (view === "orbit") orbit.attachControl(true);
      theatre.scene.activeCamera = view === "orbit" ? orbit : theatre.camera;
    },
  };
}
