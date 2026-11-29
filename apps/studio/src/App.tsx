import { parseScript } from "@theatre/schema";
import { useState } from "react";
import hello from "../../../examples/scripts/hello.json";
import { usePreview, type View } from "./usePreview";

const script = parseScript(hello);
const VIEWS: { id: View; label: string }[] = [
  { id: "script", label: "Script camera" },
  { id: "orbit", label: "Orbit" },
];

export function App() {
  const preview = usePreview(script);
  const [view, setView] = useState<View>("script");
  const { status, frame, frameCount, playing } = preview;
  const ready = status === "ready";
  const { fps, resolution, title } = script.meta;

  return (
    <main>
      <header>
        <h1>Theatre</h1>
        <span>{title}</span>
      </header>

      <div className="stage">
        <div className="frame" style={{ "--ratio": resolution[0] / resolution[1] }}>
          <canvas ref={preview.canvasRef} aria-label={`3D preview of ${title}`} />
          {status === "loading" && <p className="notice">Setting the stage…</p>}
          {typeof status === "object" && (
            <p className="notice" role="alert">
              The preview could not start: {status.error}
            </p>
          )}
        </div>
      </div>

      <footer>
        <button className="play" disabled={!ready} onClick={() => preview.setPlaying(!playing)}>
          {playing ? "Pause" : "Play"}
        </button>
        <input
          type="range"
          aria-label="Frame"
          min={0}
          max={frameCount - 1}
          value={frame}
          disabled={!ready}
          onChange={(event) => preview.seek(event.target.valueAsNumber)}
        />
        <output>
          {(frame / fps).toFixed(2)}s · frame {frame + 1}/{frameCount}
        </output>
        <div className="views" role="group" aria-label="Camera">
          {VIEWS.map(({ id, label }) => (
            <button
              key={id}
              disabled={!ready}
              aria-pressed={view === id}
              onClick={() => {
                preview.setView(id);
                setView(id);
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </footer>
    </main>
  );
}
