/* Talks to the Go server in apps/api, which keeps the Gemini key private. */

export interface AiStatus {
  ai: boolean;
  needs_code: boolean;
}

export interface AiRequest {
  prompt: string;
  /** The visual style for a new script, where "" is the default one. */
  pack: string;
  /** The script to change. Leave this out to write a new one. */
  script?: string;
}

export interface AiResult {
  script: unknown;
  warnings: string[];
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

export async function askAi(
  request: AiRequest,
  accessCode: string,
  signal: AbortSignal,
): Promise<AiResult> {
  let response: Response;
  try {
    response = await fetch("/api/scripts", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        // Headers can't hold every character, and a code outside this range can't be right.
        "X-Access-Code": accessCode.replace(/[^\x20-\x7e]/g, ""),
      },
      body: JSON.stringify(request),
      signal,
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new AiError(OFFLINE);
  }
  const body = (await response.json().catch(() => null)) as (AiResult & { error?: string }) | null;
  if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
  if (!response.ok || !body) {
    throw new AiError(body?.error ?? OFFLINE, response.status === 401);
  }
  return body;
}
