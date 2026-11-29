import { compileText, type Compiled, type Timeline } from "@theatre/director";
import { useEffect, useState } from "react";
import { TEMPLATES, type Template } from "./templates";

const STORAGE_KEY = "theatre:drafts";
/** Long enough to finish typing a number, short enough to feel live. */
const TYPING_PAUSE = 250;

type Drafts = Record<string, string>;

/** Edits survive a page reload. If the browser blocks storage, they just won't be kept. */
function loadDrafts(): Drafts {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    if (typeof saved !== "object" || saved === null) return {};
    return Object.fromEntries(
      Object.entries(saved).filter((entry): entry is [string, string] => {
        return typeof entry[1] === "string";
      }),
    );
  } catch {
    return {};
  }
}

function saveDrafts(drafts: Drafts): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(drafts));
  } catch {
    // Storage is full or blocked.
  }
}

/** The result of checking a script, and what the preview should show for it. */
interface Checked {
  templateId: string;
  text: string;
  result: Compiled & { input?: unknown };
  /** The newest version that works, which may be older than `text`. */
  timeline: Timeline;
}

function check(template: Template, text: string, previous?: Checked): Checked {
  const result = compileText(text);
  const timeline =
    result.timeline ??
    (previous?.templateId === template.id
      ? previous.timeline
      : compileText(template.text).timeline!); // tests make sure every template compiles
  return { templateId: template.id, text, result, timeline };
}

/** The chosen template, the user's edits to it, and the latest check of those edits. */
export function useScript() {
  const [drafts, setDrafts] = useState(loadDrafts);
  const [template, setTemplate] = useState(TEMPLATES[0]!);
  const text = drafts[template.id] ?? template.text;
  const [checked, setChecked] = useState(() => check(template, text));

  useEffect(() => saveDrafts(drafts), [drafts]);

  useEffect(() => {
    const timer = setTimeout(
      () => setChecked((previous) => check(template, text, previous)),
      TYPING_PAUSE,
    );
    return () => clearTimeout(timer);
  }, [template, text]);

  const edit = (next: string) => {
    setDrafts(({ [template.id]: _, ...others }) =>
      next === template.text ? others : { ...others, [template.id]: next },
    );
  };

  return {
    template,
    text,
    checked,
    edit,
    reset() {
      edit(template.text);
      setChecked(check(template, template.text));
    },
    choose(next: Template) {
      setTemplate(next);
      // There's no typing to wait for, so switch right away.
      setChecked(check(next, drafts[next.id] ?? next.text));
    },
    isEdited: (id: string) => id in drafts,
  };
}
