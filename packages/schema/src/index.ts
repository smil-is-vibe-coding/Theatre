import { ScriptSchema, type Script } from "./script";
import type { Issue } from "./issues";

export * from "./fields";
export * from "./issues";
export * from "./script";

/** Checks that a script is well formed. The director checks whether it makes sense. */
export function parseScript(
  input: unknown,
): { script: Script; issues: [] } | { script?: undefined; issues: Issue[] } {
  const result = ScriptSchema.safeParse(input);
  if (result.success) return { script: result.data, issues: [] };
  return {
    issues: result.error.issues.map(({ path, message }) => ({
      severity: "error",
      path: path.map((key) => (typeof key === "symbol" ? String(key) : key)),
      message,
    })),
  };
}
