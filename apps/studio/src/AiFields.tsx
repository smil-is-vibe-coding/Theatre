import { MAX_PROMPT, MAX_SECONDS, MIN_SECONDS } from "./ai";
import type { Ai } from "./useAi";

const LENGTHS = [15, 30, 45, 60, 90, 120];

/** Chooses how long the video should be. Null leaves it up to the AI. */
export function LengthPicker({
  value,
  onChange,
  automatic,
  disabled,
}: {
  value: number | null;
  onChange(seconds: number | null): void;
  /** What to call it when nothing is chosen. */
  automatic: string;
  disabled?: boolean;
}) {
  const custom = value !== null && !LENGTHS.includes(value);
  return (
    <label className="field">
      Length
      <select
        value={custom ? "custom" : (value ?? "")}
        disabled={disabled}
        onChange={({ target }) =>
          // Any length that isn't in the list shows the box for typing one.
          onChange(target.value === "custom" ? 40 : target.value ? Number(target.value) : null)
        }
      >
        <option value="">{automatic}</option>
        {LENGTHS.map((seconds) => (
          <option key={seconds} value={seconds}>
            {seconds} seconds
          </option>
        ))}
        <option value="custom">Custom…</option>
      </select>
      {custom && (
        <input
          type="number"
          aria-label="Length in seconds"
          min={MIN_SECONDS}
          max={MAX_SECONDS}
          value={Number.isNaN(value) ? "" : value}
          disabled={disabled}
          onChange={({ target }) => onChange(target.valueAsNumber)}
        />
      )}
    </label>
  );
}

export function validLength(seconds: number | null): boolean {
  return (
    seconds === null ||
    (Number.isInteger(seconds) && seconds >= MIN_SECONDS && seconds <= MAX_SECONDS)
  );
}

/** Shown once a description is getting long. Nothing is ever cut off without saying so. */
export function PromptCount({ prompt }: { prompt: string }) {
  const { length } = [...prompt.trim()];
  if (length < MAX_PROMPT * 0.75) return null;
  const count = `${length.toLocaleString()} / ${MAX_PROMPT.toLocaleString()} characters`;
  return (
    <span className={length > MAX_PROMPT ? "ai-message error" : "ai-message"}>
      {length > MAX_PROMPT ? `${count}. Shorten it to continue.` : count}
    </span>
  );
}

export function fits(prompt: string): boolean {
  const { length } = [...prompt.trim()];
  return length > 0 && length <= MAX_PROMPT;
}

export function AccessCode({ ai }: { ai: Ai }) {
  if (!ai.needsCode) return null;
  return (
    <input
      type="password"
      aria-label="Access code"
      placeholder="Access code"
      autoComplete="off"
      value={ai.code}
      disabled={ai.task !== null}
      onChange={(event) => ai.setCode(event.target.value)}
    />
  );
}
