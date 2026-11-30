import type { Voices } from "@theatre/audio";
import type { Timeline } from "@theatre/director";
import { useEffect, useRef, useState } from "react";
import { download } from "./download";
import { exportVideo } from "./exportVideo";

interface Props {
  timeline: Timeline;
  voices: Voices;
  /** The name of the file, without ".mp4". */
  name: string;
  title: string;
  /** Some HD voices aren't ready, so the video would have silent lines. */
  recording: boolean;
  hd: boolean;
  disabled: boolean;
  /** Called before it starts. Playing the preview would slow it down. */
  onStart(): void;
}

/** Makes an MP4 of the scene, and downloads it. */
export function DownloadVideo(props: Props) {
  const { timeline, voices, name, title, recording, hd, disabled, onStart } = props;
  const [progress, setProgress] = useState<number | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const task = useRef<AbortController>(null);
  useEffect(() => () => task.current?.abort(), []);

  const start = async () => {
    const controller = new AbortController();
    task.current = controller;
    onStart();
    setMessage(null);
    setProgress(0);
    try {
      const { video, note } = await exportVideo(timeline, voices, setProgress, controller.signal);
      if (controller.signal.aborted) return;
      download(`${name}.mp4`, video);
      const size = (video.size / 1e6).toFixed(1);
      setMessage({ text: `Saved "${title}" (${size} MB). ${note ?? ""}`, error: false });
    } catch (error) {
      if (controller.signal.aborted) return;
      setMessage({ text: error instanceof Error ? error.message : String(error), error: true });
    } finally {
      setProgress(null);
    }
  };

  const speaks = timeline.speech.length > 0;
  return (
    <div className="download">
      <div className="buttons">
        {progress === null ? (
          <button className="primary" disabled={disabled || recording} onClick={() => void start()}>
            {recording ? <Spinner label="Recording voices…" /> : "Download video (MP4)"}
          </button>
        ) : (
          <>
            <progress value={progress} max={1} aria-label="Making the video" />
            <output>{Math.floor(progress * 100)}%</output>
            <button onClick={() => task.current?.abort()}>Cancel</button>
          </>
        )}
        <span className="ai-message">
          {timeline.duration.toFixed(1)}s · {timeline.resolution.join(" × ")}
        </span>
      </div>
      <p className={message?.error ? "ai-message error" : "ai-message"} role="status">
        {progress !== null
          ? "Making your video. Keep this screen open."
          : (message?.text ??
            (speaks && !hd
              ? "Browser voices can't be saved. To include speech, turn on HD voices below."
              : ""))}
      </p>
    </div>
  );
}

export function Spinner({ label }: { label: string }) {
  return (
    <>
      <span className="spinner small" aria-hidden="true" /> {label}
    </>
  );
}
