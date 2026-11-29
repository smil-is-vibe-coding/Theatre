/** A problem in a script, and where it is. */
export interface Issue {
  /** Errors stop a script from playing. Warnings do not. */
  severity: "error" | "warning";
  /** Keys and indexes from the top of the script to the problem. */
  path: (string | number)[];
  message: string;
}

/** Names a location the way a person would, such as "shot s1, action 2, clip". */
export function describePath(script: unknown, path: Issue["path"]): string {
  const names: Record<string, string> = {
    shots: "shot",
    actions: "action",
    entities: "entity",
    spots: "spot",
  };
  const parts: string[] = [];
  let node = script;
  for (let i = 0; i < path.length; i++) {
    const key = path[i]!;
    const next = path[i + 1];
    const noun = names[key];
    node = child(node, key);
    if (noun && typeof next === "number") {
      node = child(node, next);
      const id = child(node, "id");
      parts.push(`${noun} ${typeof id === "string" && id ? id : next + 1}`);
      i++;
    } else {
      parts.push(typeof key === "number" ? `item ${key + 1}` : key);
    }
  }
  return parts.join(", ");
}

function child(node: unknown, key: string | number): unknown {
  return typeof node === "object" && node !== null
    ? (node as Record<string | number, unknown>)[key]
    : undefined;
}

export function formatIssue(script: unknown, issue: Issue): string {
  const where = describePath(script, issue.path);
  return where ? `${where}: ${issue.message}` : issue.message;
}

/** Returns ` Did you mean "x"?` when one option is a likely typo fix, or an empty string. */
export function didYouMean(input: string, options: readonly string[]): string {
  let best = "";
  let bestDistance = Math.max(1, Math.floor(input.length / 3)) + 1;
  for (const option of options) {
    const distance = editDistance(input.toLowerCase(), option.toLowerCase());
    if (distance < bestDistance) [best, bestDistance] = [option, distance];
  }
  return best ? ` Did you mean "${best}"?` : "";
}

/** Counts the typos between two words: added, missing, wrong or swapped letters. */
function editDistance(a: string, b: string): number {
  const rows = [Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const replace = rows[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1);
      let best = Math.min(replace, rows[i - 1]![j]! + 1, row[j - 1]! + 1);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, rows[i - 2]![j - 2]! + 1);
      }
      row.push(best);
    }
    rows.push(row);
  }
  return rows[a.length]![b.length]!;
}
