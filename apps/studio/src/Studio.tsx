import { CATALOG } from "@theatre/assets";
import {
  BACKDROPS,
  BIOMES,
  BLOCKS,
  gestureNames,
  GROUNDS,
  missingSpeech,
  ROOM_NAMES,
  shotAt,
  SKIES,
  STRUCTURES,
  SUPPORTED_ACTIONS,
  WEATHER,
} from "@theatre/director";
import {
  HAIRSTYLES,
  OUTFITS,
  CAMERA_TYPES,
  COLORS,
  FACES,
  formatIssue,
  PACKS,
  PLACEMENT_TYPES,
  SFX,
  TOUCH_POINTS,
  VOICE_NAMES,
  type Issue,
} from "@theatre/schema";
import { HD_DOWNLOAD_MB } from "@theatre/tts/text";
import { applyEdits, modify } from "jsonc-parser";
import { useEffect, useMemo, useRef, useState } from "react";
import { AiPanel } from "./AiPanel";
import { download } from "./download";
import { DownloadVideo, Spinner } from "./DownloadVideo";
import { ReelPanel } from "./ReelPanel";
import { ScriptEditor, type ScriptEditorHandle } from "./ScriptEditor";
import { Steps, type Step } from "./Steps";
import type { Ai } from "./useAi";
import { usePreview, type View } from "./usePreview";
import type { useScript } from "./useScript";
import type { useVoices, VoiceProgress } from "./useVoices";

const VIEWS: { id: View; label: string }[] = [
  { id: "script", label: "Script camera" },
  { id: "orbit", label: "Orbit" },
];

const CHEAT_SHEET: [name: string, values: string[]][] = [
  ["do", [...SUPPORTED_ACTIONS]],
  ["clip", gestureNames()],
  ["face", [...FACES]],
  ["speed", ["slow", "walk", "brisk", "run", "sprint", "0.3 to 6 (meters per second)"]],
  ["pose: head", ["turn", "nod", "tilt"]],
  ["pose: torso", ["lean", "side", "turn"]],
  ["pose: body (in meters)", ["crouch", "sway"]],
  ["pose: left_arm, right_arm", ["forward", "out", "bend", "twist"]],
  ["pose: left_hand, right_hand", ["bend", "turn"]],
  ["pose: left_leg, right_leg", ["forward", "out", "bend"]],
  ["reach: point", [...TOUCH_POINTS]],
  ["voice, narrator", [...VOICE_NAMES]],
  ["say: text", ["English or Hindi. Can include <short pause>"]],
  ["say: style", ['HD voices only use this to change speed, such as "slow and spooky"']],
  ["place: type", [...PLACEMENT_TYPES]],
  ["body: age", ["small_kid", "kid", "teen", "adult", "elderly"]],
  ["body: gender", ["male", "female"]],
  ["body: build", ["thin", "average", "heavy", "muscular"]],
  ["body: height", ["short", "average", "tall"]],
  ["outfit", [...OUTFITS]],
  ["look: hair", [...HAIRSTYLES]],
  ["look: beard, glasses", ["true", "false"]],
  ["top_color, bottom_color, shoe_color, hair_color", [...Object.keys(COLORS), '"#2a9d8f"']],
  ["skin_tone", ["1 (lightest) to 6 (darkest)"]],
  ["sound", [...SFX]],
  ["audio", ['{ "effects": 0 to 1, "ambience": 0 to 1, "speech": 0 to 1, "pace": 0.8 to 1.25 }']],
  ["camera: type", [...CAMERA_TYPES]],
  ["camera: move", ["none", "slow_push_in", "pull_out", "orbit_slow", "pan_left", "shake"]],
  ["transition, fade_out", ['"transition": "fade"', '"fade_out": true']],
  ["show_text: text", ['"PLAN · BUILD · SHIP" shows one part at a time']],
  [
    "world",
    [
      '{ "environment": "outdoor", "ground": …, "sky": …, "backdrop": …, "weather": … }',
      '{ "environment": "indoor", "room": …, "sky": … }',
      '{ "environment": "outdoor", "biome": …, "sky": … }',
    ],
  ],
  ["backdrop", [...BACKDROPS]],
  ["weather", [...WEATHER]],
  ["street", ["straight", "crossroads"]],
  ["traffic, crowd", ["light", "busy"]],
  ["biome", [...BIOMES]],
  ["block, trim", [...Object.keys(BLOCKS)]],
  ["build: structure", [...STRUCTURES]],
  ["throw: on_hit", ["catch", "bounce", "knock_down"]],
  ["effect: type", ["smoke", "sparkle", "explosion_cartoon"]],
  ["room", [...ROOM_NAMES]],
  ["ground", [...GROUNDS]],
  ["sky", [...SKIES]],
  ["x on stage", ["-5 to 5"]],
  ["z on stage", ["-2 (back) to 3 (front)"]],
  ["archetype", ["character", ...CATALOG.keys()]],
];

const STYLES = ["", ...PACKS];

/** Changes one value in the script's text, and keeps the rest exactly as it is. */
function withValue(text: string, path: (string | number)[], value: unknown): string {
  return applyEdits(
    text,
    modify(text, path, value, { formattingOptions: { insertSpaces: true, tabSize: 2 } }),
  );
}

interface Props {
  ai: Ai;
  voices: ReturnType<typeof useVoices>;
  script: ReturnType<typeof useScript>;
  /** Explains why a new video is shorter than expected. */
  note: string | undefined;
  onDismissNote(): void;
  /** Called after the open scene is deleted. */
  onClose(): void;
  /** Starts a new scene. Includes what was typed, unless that was empty. */
  onNewScene(prompt: string): void;
}

/** Plays a scene, changes it, and saves it as a video. */
export function Studio({ ai, voices, script, note, onDismissNote, onClose, onNewScene }: Props) {
  const { hd, prepare } = voices;
  const { template, checked } = script;
  const { timeline, result } = checked;
  const missing = useMemo(() => missingSpeech(timeline), [timeline]);
  const preview = usePreview(timeline, voices.samples, !hd);
  const editor = useRef<ScriptEditorHandle>(null);
  const [view, setView] = useState<View>("script");

  // HD voices are free, so new lines are recorded automatically.
  useEffect(() => {
    if (hd && missing.length > 0) return prepare(missing);
  }, [hd, missing, prepare]);

  const { status, frame, frameCount, playing, setPlaying, restart } = preview;
  // Until every line is recorded, the timing is only a guess, and some lines are silent.
  const recording = hd && missing.length > 0 && voices.error === null;
  const [skipped, setSkipped] = useState<string | null>(null);
  const waiting = recording && skipped !== template.id;
  useEffect(() => {
    if (!waiting) return;
    setPlaying(false);
    // Once the voices are ready, it plays from the start.
    return restart;
  }, [waiting, setPlaying, restart]);

  const ready = status === "ready" && !waiting;
  const broken = result.issues.some((issue) => issue.severity === "error");
  const seconds = frame / timeline.fps;
  const [width, height] = timeline.resolution;

  return (
    <main className="studio">
      <section className="preview" aria-label="Preview">
        {note && (
          <div className="length-note" role="status">
            <span>{note}</span>
            <button onClick={onDismissNote}>OK</button>
          </div>
        )}
        <div className="stage">
          <div className="frame" style={{ "--ratio": width / height }}>
            <canvas ref={preview.canvasRef} aria-label="3D preview" />
            <canvas ref={preview.captionsRef} className="captions" aria-hidden="true" />
            {status === "loading" && <p className="notice">Setting the stage…</p>}
            {status === "ready" && waiting && (
              <div className="notice">
                <Steps title="Getting the voices ready" steps={voiceSteps(voices.progress)}>
                  <button onClick={() => setSkipped(template.id)}>Watch without waiting</button>
                </Steps>
              </div>
            )}
            {typeof status === "object" && (
              <p className="notice" role="alert">
                The preview could not start: {status.error}
              </p>
            )}
          </div>
        </div>

        <div className="controls">
          <button className="play" disabled={!ready} onClick={() => setPlaying(!playing)}>
            {waiting ? <Spinner label="Voices…" /> : playing ? "Pause" : "Play"}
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
        <DownloadVideo
          timeline={timeline}
          voices={voices.samples}
          name={template.id}
          title={template.title}
          recording={recording}
          hd={hd}
          disabled={status !== "ready"}
          onStart={() => setPlaying(false)}
        />

        <AiPanel
          ai={ai}
          title={checked.script.meta.title}
          onNewScene={onNewScene}
          sceneId={template.id}
          pack={timeline.pack ?? ""}
          script={script.text}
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
                onChange={(event) => {
                  const pack = event.target.value || undefined;
                  script.replace(withValue(script.text, ["meta", "pack"], pack));
                }}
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
                  onClose();
                }}
              >
                Delete
              </button>
            )}
            <button
              onClick={() =>
                download(
                  `${template.id}.json`,
                  new Blob([script.text], { type: "application/json" }),
                )
              }
            >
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

        <ReelPanel
          script={checked.script}
          disabled={broken}
          onSet={(path, value) => script.replace(withValue(script.text, path, value))}
          hd={hd}
          onHdChange={voices.setHd}
          lineCount={timeline.speech.length}
          missingCount={missing.length}
          progress={voices.progress}
          error={voices.error}
        />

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

function voiceSteps(progress: VoiceProgress | null): Step[] {
  if (progress?.step === "recording") {
    const { done, total } = progress;
    return [
      {
        label: `Recording HD voices: line ${done + 1} of ${total}`,
        state: "active",
        fraction: done / total,
      },
    ];
  }
  const downloading = progress?.step === "downloading";
  return [
    {
      label: downloading
        ? `Downloading HD voices (${HD_DOWNLOAD_MB} MB, only the first time)`
        : "Starting HD voices",
      state: "active",
      fraction: downloading ? progress.fraction : undefined,
    },
  ];
}
