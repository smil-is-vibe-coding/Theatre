import { useCallback, useEffect, useRef, useState } from "react";
import {
  AiError,
  askAi,
  getAiStatus,
  saveAccessCode,
  savedAccessCode,
  type AiRequest,
  type AiResult,
  type AiStatus,
} from "./ai";

export type AiTask = "create" | "change";

/** Whether AI can be used, and the request that's running. Only one runs at a time. */
export function useAi() {
  const [status, setStatus] = useState<AiStatus | null | "checking">("checking");
  const [code, setCodeState] = useState(savedAccessCode);
  const [task, setTask] = useState<AiTask | null>(null);
  const request = useRef<{ controller: AbortController; task: AiTask }>(null);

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

  const setCode = (next: string) => {
    setCodeState(next);
    saveAccessCode(next);
  };

  /** Returns null if it was cancelled. */
  const run = async (next: AiTask, body: AiRequest): Promise<AiResult | null> => {
    const controller = new AbortController();
    request.current?.controller.abort();
    request.current = { controller, task: next };
    setTask(next);
    try {
      const result = await askAi(body, code, controller.signal);
      return controller.signal.aborted ? null : result;
    } catch (error) {
      if (controller.signal.aborted) return null;
      if (error instanceof AiError && error.wrongCode) setCode("");
      throw error;
    } finally {
      if (request.current?.controller === controller) {
        request.current = null;
        setTask(null);
      }
    }
  };

  /** Cancels the request, or only one for a certain task. */
  const cancel = useCallback((only?: AiTask) => {
    if (!only || request.current?.task === only) request.current?.controller.abort();
  }, []);

  const on = status !== "checking" && status?.ai === true;
  return {
    status,
    /** Whether there's everything needed to send a request. */
    ready: on && (!status.needs_code || code !== "") && task === null,
    needsCode: on && status.needs_code,
    code,
    setCode,
    task,
    run,
    cancel,
  };
}

export type Ai = ReturnType<typeof useAi>;

/** Explains why AI can't be used. Returns undefined if it can, or if that isn't known yet. */
export function aiProblem({ status }: Ai): string | undefined {
  if (status === "checking" || status?.ai) return undefined;
  return status
    ? "To use AI, add GEMINI_API_KEY to the .env file, then restart."
    : "Waiting for the AI server. If it isn't running, start everything with pnpm dev.";
}
