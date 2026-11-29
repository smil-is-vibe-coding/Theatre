import { CATALOG, HUMANOID_CLIPS } from "@theatre/assets";
import { GROUNDS, shotAt, SKIES, SUPPORTED_ACTIONS } from "@theatre/director";
import { COLORS, formatIssue, PACKS, SFX, type Issue } from "@theatre/schema";
import { applyEdits, modify } from "jsonc-parser";
import { useRef, useState } from "react";
import { AiPanel } from "./AiPanel";
import { ScriptEditor, type ScriptEditorHandle } from "./ScriptEditor";
import { usePreview, type View } from "./usePreview";
import { useScript } from "./useScript";

const VIEWS: { id: View; label: string }[] = [
  { id: "script", label: "Script camera" },
  { id: "orbit", label: "Orbit" },
];

const CHEAT_SHEET: [name: string, values: string[]][] = [
  ["do", [...SUPPORTED_ACTIONS]],
  [
    "clip",
    Object.keys(HUMANOID_CLIPS).filter((c) => HUMANOID_CLIPS[c]!.strideLength === undefined),
  ],
  ["speed", ["slow", "walk", "brisk", "0.3 to 2 (meters per second)"]],
  ["top_color, bottom_color, shoe_color, hair_color", [...Object.keys(COLORS), '"#2a9d8f"']],
  ["skin_tone", ["1 (lightest) to 6 (darkest)"]],
  ["sound", [...SFX]],
  ["audio", ['{ "effects": 0 to 1, "ambience": 0 to 1 }']],
  ["camera move", ["none", "slow_push_in"]],
  ["world", ['{ "environment": "outdoor", "ground": …, "sky": … }']],
  ["ground", [...GROUNDS]],
  ["sky", [...SKIES]],
  ["x on stage", ["-5 to 5"]],
  ["z on stage", ["-2 (back) to 3 (front)"]],
  ["archetype", ["character", ...CATALOG.keys()]],
];

const STYLES = ["", ...PACKS];

/** Changes the style in the script's text, and keeps the rest exactly as it is. */
function withPack(text: string, pack: string): string {
  return applyEdits(
    text,
    modify(text, ["meta", "pack"], pack || undefined, {
      formattingOptions: { insertSpaces: true, tabSize: 2 },
    }),
  );
}

export function App() {
  const script = useScript();
  const { template, checked } = script;
  const { timeline, result } = checked;
  const preview = usePreview(timeline);
  const editor = useRef<ScriptEditorHandle>(null);
  const [view, setView] = useState<View>("script");

  const { status, frame, frameCount, playing } = preview;
  const ready = status === "ready";
  const broken = result.issues.some((issue) => issue.severity === "error");
  const seconds = frame / timeline.fps;
  const [width, height] = timeline.resolution;

  return (
    <main>
      <header>
        <h1>Theatre</h1>
        <nav aria-label="Templates">
          {script.templates.map((option) => (
            <button
              key={option.id}
              className="card"
              aria-pressed={option.id === template.id}
              onClick={() => {
                script.choose(option);
                preview.restart();
              }}
            >
              <strong>
                {option.title}
                {script.isEdited(option.id) && <em>Edited</em>}
              </strong>
              <span>{option.description}</span>
            </button>
          ))}
        </nav>
      </header>

      <section className="preview" aria-label="Preview">
        <div className="stage">
          <div className="frame" style={{ "--ratio": width / height }}>
            <canvas ref={preview.canvasRef} aria-label="3D preview" />
            {status === "loading" && <p className="notice">Setting the stage…</p>}
            {typeof status === "object" && (
              <p className="notice" role="alert">
                The preview could not start: {status.error}
              </p>
            )}
          </div>
        </div>

        <div className="controls">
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
            {seconds.toFixed(2)}s · frame {frame + 1}/{frameCount} · shot{" "}
            {shotAt(timeline, seconds).id}
          </output>
          <button
            aria-pressed={!preview.muted}
            disabled={!ready}
            onClick={() => preview.setMuted(!preview.muted)}
          >
            Sound
          </button>
          <div className="buttons" role="group" aria-label="Camera">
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
        </div>
      </section>

      <section className="script" aria-label="Script">
        <AiPanel
          sceneId={template.id}
          pack={timeline.pack ?? ""}
          script={script.text}
          onCreate={(text) => {
            script.addScene(text);
            preview.restart();
          }}
          onChange={script.applyChange}
          onUndo={script.undoChange}
        />

        <div className="toolbar">
          <Status issues={result.issues} />
          <div className="buttons">
            <label className="style">
              Style
              <select
                value={timeline.pack ?? ""}
                // A script with errors may not have a place to put the style.
                disabled={broken}
                onChange={(event) => script.replace(withPack(script.text, event.target.value))}
              >
                {STYLES.map((pack) => (
                  <option key={pack} value={pack}>
                    {pack || "default"}
                  </option>
                ))}
              </select>
            </label>
            <button disabled={!script.isEdited(template.id)} onClick={script.reset}>
              Reset
            </button>
            {template.custom && (
              <button
                onClick={() => {
                  if (!confirm(`Delete "${template.title}"? This can't be undone.`)) return;
                  script.deleteScene();
                  preview.restart();
                }}
              >
                Delete
              </button>
            )}
            <button onClick={() => download(`${template.id}.json`, script.text)}>
              Download JSON
            </button>
          </div>
        </div>

        <ScriptEditor
          key={`${template.id} ${script.revision}`}
          ref={editor}
          initialText={script.text}
          checkedText={checked.text}
          issues={result.issues}
          onChange={script.edit}
        />

        {result.issues.length > 0 && (
          <ul className="issues">
            {result.issues.map((issue, i) => (
              <li key={i}>
                <button className={issue.severity} onClick={() => editor.current?.reveal(issue)}>
                  {formatIssue(result.input, issue)}
                </button>
              </li>
            ))}
          </ul>
        )}

        <details>
          <summary>What can I change?</summary>
          <dl>
            {CHEAT_SHEET.map(([name, values]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{values.join(", ")}</dd>
              </div>
            ))}
          </dl>
          <p>
            Leave out an action's <code>t</code> and it starts when that character's previous action
            ends.
          </p>
        </details>
      </section>
    </main>
  );
}

function Status({ issues }: { issues: Issue[] }) {
  const errors = issues.filter((issue) => issue.severity === "error").length;
  const warnings = issues.length - errors;
  const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
  if (errors > 0) {
    return (
      <p className="status error" role="status">
        {count(errors, "error")}. Showing the last version that worked.
      </p>
    );
  }
  return (
    <p className={warnings > 0 ? "status warning" : "status"} role="status">
      {warnings > 0 ? `Live, with ${count(warnings, "warning")}` : "Live"}
    </p>
  );
}

function download(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  // Give the browser time to start the download before the URL goes away.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
