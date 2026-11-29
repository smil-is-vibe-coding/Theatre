import { useEffect, useRef, useState, type FormEvent } from "react";
import { AiError, askAi, getAiStatus, type AiStatus } from "./ai";

interface Props {
  /** The scene that is open. */
  sceneId: string;
  pack: string;
  /** The current script's text. */
  script: string;
  onCreate(script: string): void;
  onChange(script: string): void;
  /** Undoes the latest AI change. Not given if there is nothing to undo. */
  onUndo?: () => void;
}

const CODE_KEY = "theatre:access-code";
const MAX_PROMPT = 2000;

type Task = "create" | "change";

/** Creates scenes, or changes the current one, from a description. */
export function AiPanel(props: Props) {
  const { sceneId, pack, script, onUndo } = props;
  const [status, setStatus] = useState<AiStatus | null | "checking">("checking");
  const [prompt, setPrompt] = useState("");
  const [code, setCode] = useState(() => sessionStorage.getItem(CODE_KEY) ?? "");
  const [task, setTask] = useState<Task | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const request = useRef<{ controller: AbortController; task: Task }>(null);
  // A request can take a while. When it finishes, it must use the newest text and callbacks,
  // so that undoing a change also brings back anything typed in the meantime.
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });

  // A change only makes sense for the scene that it was asked for.
  useEffect(
    () => () => {
      if (request.current?.task === "change") request.current.controller.abort();
    },
    [sceneId],
  );

  useEffect(() => {
    let current = true;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      const result = await getAiStatus();
      if (!current) return;
      setStatus(result);
      // The Go server takes longer to start than the studio does, so keep checking.
      if (!result) timer = setTimeout(() => void check(), 3000);
    };
    void check();
    return () => {
      current = false;
      clearTimeout(timer);
      request.current?.controller.abort();
    };
  }, []);

  const run = async (next: Task) => {
    const controller = new AbortController();
    request.current = { controller, task: next };
    setTask(next);
    setMessage(null);
    try {
      const result = await askAi(
        { prompt, pack, script: next === "change" ? script : undefined },
        code,
        controller.signal,
      );
      sessionStorage.setItem(CODE_KEY, code);
      const text = `${JSON.stringify(result.script, null, 2)}\n`;
      if (next === "change") latest.current.onChange(text);
      else latest.current.onCreate(text);
      setPrompt("");
      setMessage({ text: next === "change" ? "Scene changed." : "Scene created.", error: false });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof AiError && error.wrongCode) setCode("");
      const text = error instanceof Error ? error.message : String(error);
      setMessage({ text, error: true });
    } finally {
      if (request.current?.controller === controller) {
        request.current = null;
        setTask(null);
      }
    }
  };

  if (status === "checking") return <div className="ai" />;
  if (!status?.ai) {
    return (
      <div className="ai">
        <p className="ai-message" role="status">
          {status
            ? "To use AI, add GEMINI_API_KEY to the .env file, then restart."
            : "Waiting for the AI server. If it isn't running, start everything with pnpm dev."}
        </p>
      </div>
    );
  }

  const ready = prompt.trim() !== "" && (!status.needs_code || code !== "") && !task;
  return (
    <form
      className="ai"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        if (ready) void run("create");
      }}
    >
      <textarea
        aria-label="Describe a scene, or a change to this one"
        placeholder="Describe a new scene, or a change to this one"
        rows={2}
        maxLength={MAX_PROMPT}
        value={prompt}
        disabled={task !== null}
        onChange={(event) => setPrompt(event.target.value)}
      />
      {status.needs_code && (
        <input
          type="password"
          aria-label="Access code"
          placeholder="Access code"
          autoComplete="off"
          value={code}
          disabled={task !== null}
          onChange={(event) => setCode(event.target.value)}
        />
      )}
      <div className="buttons">
        <button type="submit" className="primary" disabled={!ready}>
          Create new scene
        </button>
        <button type="button" disabled={!ready} onClick={() => void run("change")}>
          Change this scene
        </button>
        {task && (
          <button type="button" onClick={() => request.current?.controller.abort()}>
            Cancel
          </button>
        )}
        {onUndo && !task && (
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
        {task === "create" && "Writing your scene…"}
        {task === "change" && "Changing this scene…"}
        {!task && message?.text}
      </p>
    </form>
  );
}
