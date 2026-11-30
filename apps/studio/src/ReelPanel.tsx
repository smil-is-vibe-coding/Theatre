import {
  COLORS,
  SUBTITLE_POSITIONS,
  SUBTITLE_SIZES,
  SUBTITLE_STYLES,
  VOICE_NAMES,
  VOICES,
  type Script,
} from "@theatre/schema";
import { HD_DOWNLOAD_MB } from "@theatre/tts/text";
import type { VoiceProgress } from "./useVoices";

const FORMATS = [
  { id: "1080x1920", label: "Vertical reel (9:16)" },
  { id: "1920x1080", label: "Wide (16:9)" },
  { id: "1080x1080", label: "Square (1:1)" },
];

interface Props {
  /** The script that the preview is showing. */
  script: Script;
  /** Settings can't be changed while the script has errors. */
  disabled: boolean;
  /** Changes one value in the script's JSON. Undefined removes it. */
  onSet(path: (string | number)[], value: unknown): void;
  hd: boolean;
  onHdChange(hd: boolean): void;
  /** How many lines the video has, and how many still need recording. */
  lineCount: number;
  missingCount: number;
  progress: VoiceProgress | null;
  error: string | null;
}

/** Settings for the video's format, subtitles and voices. */
export function ReelPanel({
  script,
  disabled,
  onSet,
  hd,
  onHdChange,
  lineCount,
  missingCount,
  progress,
  error,
}: Props) {
  const { meta, subtitles, entities, narrator } = script;
  const format = meta.resolution.join("x");
  const known = FORMATS.some(({ id }) => id === format);
  const narrated = script.shots.some((shot) =>
    shot.actions.some((action) => action.do === "say" && action.actor === undefined),
  );
  const speakers = entities
    .map((entity, index) => ({ ...entity, index }))
    .filter(({ archetype }) => archetype === "character");

  return (
    <details className="reel" open={lineCount > 0}>
      <summary>Reel: format, subtitles and voices</summary>

      <div className="voices">
        <label className="check">
          <input
            type="checkbox"
            checked={hd}
            onChange={(event) => onHdChange(event.target.checked)}
          />
          HD voices
        </label>
        <p className={hd && error ? "ai-message error" : "ai-message"} role="status">
          {hd
            ? (error ?? describeProgress(progress, lineCount, missingCount))
            : `The preview is using your browser's own voice, and timing is estimated. Videos ` +
              `can only include HD voices. Turn them on here for the exact sound and timing. They're ` +
              `free, and download about ${HD_DOWNLOAD_MB} MB the first time.`}
        </p>
      </div>

      <div className="settings">
        <Choice
          label="Format"
          value={format}
          options={[...FORMATS, ...(known ? [] : [{ id: format, label: format }])]}
          disabled={disabled}
          onChange={(value) => onSet(["meta", "resolution"], value.split("x").map(Number))}
        />
        <Choice
          label="Subtitles"
          value={subtitles.style}
          options={SUBTITLE_STYLES}
          disabled={disabled}
          onChange={(value) => onSet(["subtitles", "style"], value)}
        />
        <Choice
          label="Position"
          value={subtitles.position}
          options={SUBTITLE_POSITIONS}
          disabled={disabled}
          onChange={(value) => onSet(["subtitles", "position"], value)}
        />
        <Choice
          label="Size"
          value={subtitles.size}
          options={SUBTITLE_SIZES}
          disabled={disabled}
          onChange={(value) => onSet(["subtitles", "size"], value)}
        />
        <Choice
          label="Highlight"
          value={subtitles.highlight}
          options={[...new Set([...Object.keys(COLORS), subtitles.highlight])]}
          disabled={disabled}
          onChange={(value) => onSet(["subtitles", "highlight"], value)}
        />
        <label className="check">
          <input
            type="checkbox"
            checked={subtitles.uppercase}
            disabled={disabled}
            onChange={(event) => onSet(["subtitles", "uppercase"], event.target.checked)}
          />
          All capitals
        </label>
        {narrated && (
          <Choice
            label="Narrator"
            value={narrator}
            options={voiceOptions}
            disabled={disabled}
            onChange={(value) => onSet(["narrator"], value)}
          />
        )}
        {speakers.map(({ id, voice, index }) => (
          <Choice
            key={id}
            label={`${id}'s voice`}
            value={voice ?? ""}
            options={[{ id: "", label: "Automatic" }, ...voiceOptions]}
            disabled={disabled}
            onChange={(value) => onSet(["entities", index, "voice"], value || undefined)}
          />
        ))}
      </div>
    </details>
  );
}

function describeProgress(
  progress: VoiceProgress | null,
  lineCount: number,
  missingCount: number,
): string {
  if (progress?.step === "downloading") {
    return `Downloading the voices: ${Math.round(progress.fraction * 100)}%. This only happens once.`;
  }
  if (progress) return `Recording line ${progress.done + 1} of ${progress.total}…`;
  if (lineCount === 0) return "This scene has no speech yet.";
  return missingCount === 0 ? "All lines are ready." : "Getting the voices ready…";
}

const voiceOptions = VOICE_NAMES.map((id) => ({
  id,
  label: `${id.startsWith("female") ? "Female" : "Male"}: ${VOICES[id].toLowerCase()}`,
}));

interface ChoiceProps {
  label: string;
  value: string;
  options: readonly (string | { id: string; label: string })[];
  disabled: boolean;
  onChange(value: string): void;
}

function Choice({ label, value, options, disabled, onChange }: ChoiceProps) {
  return (
    <label>
      {label}
      <select value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => {
          const { id, label: text } =
            typeof option === "string" ? { id: option, label: option } : option;
          return (
            <option key={id} value={id}>
              {text}
            </option>
          );
        })}
      </select>
    </label>
  );
}
