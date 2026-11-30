import { compileText, type Compiled, type SpeechLibrary, type Timeline } from "@theatre/director";
import { parseScript, type Script } from "@theatre/schema";
import { useEffect, useState } from "react";
import { template as makeTemplate, TEMPLATES, type Template } from "./templates";

const DRAFTS_KEY = "theatre:drafts";
const SCENES_KEY = "theatre:scenes";
/** The id of the scene that was open last. */
const OPEN_KEY = "theatre:open";
/** Long enough to finish typing a number, short enough to feel live. */
const TYPING_PAUSE = 250;

/** Text by id. Used for edits to scenes, and for the scenes that AI made. */
type Texts = Record<string, string>;

/** These survive a page reload. If the browser blocks storage, they just won't be kept. */
function load(key: string): Texts {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "{}");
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

function save(key: string, texts: Texts): void {
  try {
    localStorage.setItem(key, JSON.stringify(texts));
  } catch {
    // Storage is full or blocked.
  }
}

/** The scene that was open last, if it still exists. */
function lastOpen(scenes: readonly Template[]): Template {
  let id: string | null = null;
  try {
    id = localStorage.getItem(OPEN_KEY);
  } catch {
    // The browser blocks storage.
  }
  return [...scenes, ...TEMPLATES].find((scene) => scene.id === id) ?? TEMPLATES[0]!;
}

/** Skips saved scenes that no longer work, such as after the script format changes. */
function loadScenes(): Template[] {
  return Object.entries(load(SCENES_KEY))
    .filter(([, text]) => compileText(text).timeline)
    .map(([id, text]) => makeTemplate(id, text, true));
}

function without(texts: Texts, id: string): Texts {
  return Object.fromEntries(Object.entries(texts).filter(([key]) => key !== id));
}

/** Whether two scripts differ only in their spacing. */
function sameContent(a: string, b: string): boolean {
  try {
    return JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b));
  } catch {
    return false;
  }
}

/** The result of checking a script, and what the preview should show for it. */
interface Checked {
  templateId: string;
  text: string;
  result: Compiled & { input?: unknown };
  /** The newest version that works, which may be older than `text`. */
  timeline: Timeline;
  /** The script that `timeline` was made from. */
  script: Script;
}

function check(
  template: Template,
  text: string,
  library: SpeechLibrary,
  previous?: Checked,
): Checked {
  const result = compileText(text, library);
  if (result.timeline) {
    const { script } = parseScript(result.input);
    return { templateId: template.id, text, result, timeline: result.timeline, script: script! };
  }
  // Tests check the examples, and the server checks AI scenes, so a template always compiles.
  const working =
    previous?.templateId === template.id ? previous : check(template, template.text, library);
  return { ...working, text, result };
}

/** The scenes, the chosen one, the user's edits to it, and the latest check of those edits. */
export function useScript(library: SpeechLibrary) {
  const [drafts, setDrafts] = useState(() => load(DRAFTS_KEY));
  const [scenes, setScenes] = useState(loadScenes);
  const [template, setTemplate] = useState(() => lastOpen(scenes));
  const text = drafts[template.id] ?? template.text;
  const [checked, setChecked] = useState(() => check(template, text, library));
  /** Changes when the text is replaced from outside the editor, which must then reload. */
  const [revision, setRevision] = useState(0);
  /** What an AI change replaced, and what it replaced it with. */
  const [undo, setUndo] = useState<{ id: string; before: string; after: string }>();

  useEffect(() => save(DRAFTS_KEY, drafts), [drafts]);
  useEffect(() => {
    try {
      localStorage.setItem(OPEN_KEY, template.id);
    } catch {
      // It just won't be remembered.
    }
  }, [template]);
  useEffect(() => {
    save(SCENES_KEY, Object.fromEntries(scenes.map((scene) => [scene.id, scene.text])));
  }, [scenes]);

  useEffect(() => {
    const timer = setTimeout(
      () => setChecked((previous) => check(template, text, library, previous)),
      TYPING_PAUSE,
    );
    return () => clearTimeout(timer);
  }, [template, text, library]);

  const edit = (next: string) => {
    setDrafts((all) =>
      next === template.text ? without(all, template.id) : { ...all, [template.id]: next },
    );
  };

  /** Replaces all of the text at once, without waiting for a pause in typing. Returns it. */
  const replace = (replacement: string) => {
    // Changing something and then changing it back can leave different spacing behind.
    const next = sameContent(replacement, template.text) ? template.text : replacement;
    edit(next);
    setChecked((previous) => check(template, next, library, previous));
    setRevision((n) => n + 1);
    return next;
  };

  const choose = (next: Template) => {
    setTemplate(next);
    setChecked(check(next, drafts[next.id] ?? next.text, library));
  };

  return {
    templates: [...scenes, ...TEMPLATES],
    template,
    text,
    checked,
    revision,
    edit,
    replace,
    choose,
    reset: () => replace(template.text),
    isEdited: (id: string) => id in drafts,

    /** Adds a scene that AI made, and opens it. */
    addScene(sceneText: string) {
      const scene = makeTemplate(`scene-${Date.now()}`, sceneText, true);
      setScenes((all) => [scene, ...all]);
      choose(scene);
    },

    deleteScene() {
      setScenes((all) => all.filter((scene) => scene.id !== template.id));
      setDrafts((all) => without(all, template.id));
      choose(TEMPLATES[0]!);
    },

    /** Replaces the text with an AI change that can be undone. */
    applyChange(next: string) {
      setUndo({ id: template.id, before: text, after: replace(next) });
    },

    /** Not available once the scene has been edited again, so that newer work isn't lost. */
    undoChange:
      undo?.id === template.id && undo.after === text
        ? () => {
            replace(undo.before);
            setUndo(undefined);
          }
        : undefined,
  };
}
