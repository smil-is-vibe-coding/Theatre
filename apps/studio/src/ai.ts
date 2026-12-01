/* Talks to the Go server in apps/api, which keeps the Gemini key private. */

export interface AiStatus {
  ai: boolean;
  needs_code: boolean;
}

/** These match the limits on the server. */
export const MAX_PROMPT = 12_000;
export const MIN_SECONDS = 5;
export const MAX_SECONDS = 180;

export interface AiRequest {
  prompt: string;
  /** The visual style for a new script, where "" is the default one. */
  pack: string;
  /** The script to change. Leave this out to write a new one. */
  script?: string;
  /** How long the video should be, in seconds. Leave this out to let the AI decide. */
  duration?: number;
  format?: "vertical" | "horizontal";
  /** Where it happens, as a key of `PLACES`. Leave this out to let the AI decide. */
  place?: string;
}

export interface AiResult {
  script: unknown;
  warnings: string[];
  /** How long the video is, in seconds. */
  duration: number;
  /** Why the video isn't as long as they asked for, if it isn't. */
  note?: string;
}

export class AiError extends Error {
  constructor(
    message: string,
    /** The server didn't accept the access code. */
    readonly wrongCode = false,
  ) {
    super(message);
  }
}

const CODE_KEY = "theatre:access-code";

/** The access code that last worked. It's forgotten when the browser closes. */
export function savedAccessCode(): string {
  return sessionStorage.getItem(CODE_KEY) ?? "";
}

export function saveAccessCode(code: string): void {
  sessionStorage.setItem(CODE_KEY, code);
}

const OFFLINE = "The AI server isn't running. Start everything with `pnpm dev`.";

/** Returns null if the server can't be reached. */
export async function getAiStatus(): Promise<AiStatus | null> {
  try {
    const response = await fetch("/api/status");
    return response.ok ? ((await response.json()) as AiStatus) : null;
  } catch {
    return null;
  }
}

async function post(
  path: string,
  body: object,
  accessCode: string,
  signal: AbortSignal,
): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        // Headers can't hold every character, and a code outside this range can't be right.
        "X-Access-Code": accessCode.replace(/[^\x20-\x7e]/g, ""),
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new AiError(OFFLINE);
  }
  if (response.ok) return response;
  const reply = (await response.json().catch(() => null)) as { error?: string } | null;
  throw new AiError(reply?.error ?? OFFLINE, response.status === 401);
}

export async function askAi(
  request: AiRequest,
  accessCode: string,
  signal: AbortSignal,
): Promise<AiResult> {
  const response = await post("/api/scripts", request, accessCode, signal);
  return (await response.json()) as AiResult;
}
