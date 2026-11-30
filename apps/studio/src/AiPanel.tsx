import { useEffect, useRef, useState } from "react";
import { AccessCode, fits, LengthPicker, PromptCount, validLength } from "./AiFields";
import { aiProblem, type Ai } from "./useAi";

interface Props {
  ai: Ai;
  /** The scene that is open. */
  sceneId: string;
  title: string;
  /** Starts a new scene. Includes what was typed, unless that was empty. */
  onNewScene(prompt: string): void;
  pack: string;
  /** The current script's text. */
  script: string;
  onChange(script: string): void;
  /** Undoes the latest AI change. Not given if there is nothing to undo. */
  onUndo?: () => void;
}

/** Changes the current scene, from a description. */
export function AiPanel(props: Props) {
  const { ai, sceneId, title, onNewScene, pack, script, onUndo } = props;
  const { cancel } = ai;
  const [prompt, setPrompt] = useState("");
  const [length, setLength] = useState<number | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  // A request can take a while. When it finishes, it must use the newest text and callbacks,
  // so that undoing a change also brings back anything typed in the meantime.
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });

  // A change only makes sense for the scene that it was asked for.
  useEffect(() => () => cancel("change"), [sceneId, cancel]);

  const problem = aiProblem(ai);
  if (problem) {
    return (
      <div className="ai">
        <p className="ai-message" role="status">
          {problem}
        </p>
      </div>
    );
  }

  const busy = ai.task !== null;
  // A new length is enough of a change by itself.
  const ready =
    ai.ready && validLength(length) && (fits(prompt) || (prompt.trim() === "" && length !== null));
  const run = async () => {
    if (!ready) return;
    setMessage(null);
    try {
      const result = await ai.run("change", {
        prompt: prompt.trim() || "Only change the length of the video.",
        pack,
        script,
        duration: length ?? undefined,
      });
      if (!result) return;
      latest.current.onChange(`${JSON.stringify(result.script, null, 2)}\n`);
      setPrompt("");
      setLength(null);
      setMessage({ text: "Scene changed.", error: false });
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : String(error), error: true });
    }
  };

  return (
    <form
      className="ai"
      onSubmit={(event) => {
        event.preventDefault();
        void run();
      }}
    >
      <h2>Change “{title}”</h2>
      <textarea
        aria-label="Describe a change to this scene"
        placeholder="For example: move it to a beach at sunset, or make the ending funnier"
        rows={2}
        value={prompt}
        disabled={busy}
        onChange={(event) => setPrompt(event.target.value)}
      />
      <PromptCount prompt={prompt} />
      <AccessCode ai={ai} />
      <div className="buttons">
        <LengthPicker
          value={length}
          onChange={setLength}
          automatic="Keep the same"
          disabled={busy}
        />
        <button type="submit" className="primary" disabled={!ready}>
          Change this scene
        </button>
        {!busy && (
          <button type="button" onClick={() => onNewScene(prompt.trim())}>
            {prompt.trim() ? "Use this for a new scene" : "New scene"}
          </button>
        )}
        {ai.task === "change" && (
          <button type="button" onClick={() => cancel("change")}>
            Cancel
          </button>
        )}
        {onUndo && !busy && (
          <button
            type="button"
            onClick={() => {
              onUndo();
              setMessage({ text: "Change undone.", error: false });
            }}
          >
            Undo AI change
          </button>
        )}
      </div>
      <p className={message?.error ? "ai-message error" : "ai-message"} role="status">
        {ai.task === "change" ? "Changing this scene…" : message?.text}
      </p>
    </form>
  );
}
