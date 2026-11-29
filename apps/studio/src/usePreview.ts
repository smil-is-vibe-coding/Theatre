import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { FrameClock, type Timeline } from "@theatre/director";
import { Theatre } from "@theatre/engine";
import { useEffect, useMemo, useRef, useState } from "react";
import { Soundtrack } from "./soundtrack";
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
  restart(): void;
  setView(view: View): void;
  muted: boolean;
  setMuted(muted: boolean): void;
}

/**
 * Plays a timeline on a canvas, switching to a new one without reloading or losing its place.
 * Real time only picks which frame to show, never how it looks.
 */
export function usePreview(timeline: Timeline): Preview {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const theatreRef = useRef<{ theatre: Theatre; orbit: ArcRotateCamera }>(null);
  const latest = useRef(timeline);
  const soundRef = useRef<Soundtrack>(null);
  /** Read by the draw loop, which runs outside React. */
  const playback = useRef({ playing: true, seconds: 0 });

  const [status, setStatus] = useState<Preview["status"]>("loading");
  const [frame, setFrame] = useState(0);
  const [playing, setPlayingState] = useState(true);
  const [muted, setMutedState] = useState(false);
  const { frameCount } = useMemo(() => new FrameClock(timeline.fps, timeline.duration), [timeline]);

  useEffect(() => {
    latest.current = timeline;
    // If playback is past the new end, move it back to the last frame.
    playback.current.seconds = Math.min(
      playback.current.seconds,
      (frameCount - 0.5) / timeline.fps,
    );
    theatreRef.current?.theatre.setTimeline(timeline);
  }, [timeline, frameCount]);

  useEffect(() => {
    const sound = new Soundtrack();
    soundRef.current = sound;
    const unlock = () => sound.unlock();
    for (const type of ["pointerdown", "keydown"]) window.addEventListener(type, unlock);
    return () => {
      for (const type of ["pointerdown", "keydown"]) window.removeEventListener(type, unlock);
      soundRef.current = null;
      sound.dispose();
    };
  }, []);

  // The draw loop starts the new soundtrack at the right place.
  useEffect(() => soundRef.current?.load(timeline), [timeline]);

  useEffect(() => {
    const canvas = canvasRef.current!;
    let disposed = false;
    let dispose = () => {};

    const start = async () => {
      const theatre = await Theatre.load({ canvas, timeline: latest.current, humanoidUrl });
      if (disposed) return theatre.dispose();
      theatre.setTimeline(latest.current); // it may have changed while loading

      const { engine, scene } = theatre;
      const orbit = new ArcRotateCamera(
        "orbit",
        Math.PI / 2 + 0.5,
        1.25,
        8,
        new Vector3(0, 0.9, 0),
        scene,
      );
      orbit.minZ = 0.1;
      orbit.lowerRadiusLimit = 1.5;
      orbit.upperRadiusLimit = 14;
      orbit.upperBetaLimit = Math.PI / 2 - 0.03; // stay above the floor
      orbit.wheelDeltaPercentage = 0.01;
      theatreRef.current = { theatre, orbit };

      const resize = new ResizeObserver(() => engine.resize());
      resize.observe(canvas);

      engine.runRenderLoop(() => {
        const state = playback.current;
        const { clock } = theatre;
        const sound = soundRef.current;
        if (!state.playing) {
          sound?.stop();
        } else if (sound?.playing) {
          state.seconds = sound.position;
        } else {
          state.seconds += engine.getDeltaTime() / 1000;
          state.seconds %= clock.frameCount / clock.fps;
          // This starts the sound as soon as the browser allows it.
          sound?.play(state.seconds);
        }
        const current = clock.frameAt(state.seconds);
        setFrame(current);
        theatre.renderFrame(current);
      });
      dispose = () => {
        resize.disconnect();
        theatreRef.current = null;
        theatre.dispose();
      };
      setStatus("ready");
    };

    start().catch((error: unknown) => {
      if (!disposed) setStatus({ error: error instanceof Error ? error.message : String(error) });
    });
    return () => {
      disposed = true;
      dispose();
    };
  }, []);

  const setPlaying = (next: boolean) => {
    playback.current.playing = next;
    setPlayingState(next);
  };

  return {
    canvasRef,
    status,
    // For one render after the script gets shorter, the old frame can be past the end.
    frame: Math.min(frame, frameCount - 1),
    frameCount,
    playing,
    setPlaying,
    seek(next) {
      setPlaying(false);
      // Aim for the middle of the frame, so rounding can't land on the one before.
      playback.current.seconds = (next + 0.5) / timeline.fps;
      setFrame(next);
    },
    restart() {
      soundRef.current?.stop();
      playback.current.seconds = 0;
      setPlaying(true);
    },
    muted,
    setMuted(next) {
      if (soundRef.current) soundRef.current.muted = next;
      setMutedState(next);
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
