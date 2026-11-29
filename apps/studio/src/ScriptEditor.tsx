import { json } from "@codemirror/lang-json";
import { lintGutter, setDiagnostics, type Diagnostic } from "@codemirror/lint";
import { EditorState } from "@codemirror/state";
import { oneDark } from "@codemirror/theme-one-dark";
import { EditorView } from "@codemirror/view";
import type { Issue } from "@theatre/schema";
import { basicSetup } from "codemirror";
import { findNodeAtLocation, parseTree, type ParseError } from "jsonc-parser";
import { useEffect, useImperativeHandle, useRef, type Ref } from "react";

export interface ScriptEditorHandle {
  /** Selects the part of the script that an issue is about. */
  reveal(issue: Issue): void;
}

interface Props {
  ref: Ref<ScriptEditorHandle>;
  /** Only the first value is used. Change the component's `key` to load another script. */
  initialText: string;
  /** The text that `issues` describes. It can be slightly older than what's on screen. */
  checkedText: string;
  issues: Issue[];
  onChange(text: string): void;
}

/** A JSON editor that underlines each problem where it happens. */
export function ScriptEditor({ ref, initialText, checkedText, issues, onChange }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView>(null);
  const initial = useRef(initialText);
  const changed = useRef(onChange);
  useEffect(() => {
    changed.current = onChange;
  });

  useEffect(() => {
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: initial.current,
        extensions: [
          basicSetup,
          json(),
          oneDark,
          lintGutter(),
          EditorView.contentAttributes.of({ "aria-label": "Script JSON" }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) changed.current(update.state.doc.toString());
          }),
        ],
      }),
    });
    viewRef.current = view;
    return () => view.destroy();
  }, []);

  useEffect(() => {
    const view = viewRef.current!;
    // If the user is still typing, a fresh set of issues is on its way.
    if (view.state.doc.toString() !== checkedText) return;
    const diagnostics = issues.map((issue): Diagnostic => ({
      ...locate(checkedText, issue),
      severity: issue.severity,
      message: issue.message,
    }));
    view.dispatch(setDiagnostics(view.state, diagnostics));
  }, [checkedText, issues]);

  useImperativeHandle(ref, () => ({
    reveal(issue) {
      const view = viewRef.current!;
      const { from, to } = locate(view.state.doc.toString(), issue);
      view.dispatch({
        selection: { anchor: from, head: to },
        effects: EditorView.scrollIntoView(from, { y: "center" }),
      });
      view.focus();
    },
  }));

  return <div className="editor" ref={host} />;
}

/** Finds an issue in the text. If its exact place is missing, uses the nearest parent. */
function locate(text: string, { path }: Issue): { from: number; to: number } {
  const errors: ParseError[] = [];
  const tree = parseTree(text, errors, { disallowComments: true });
  const syntaxError = errors[0];
  if (syntaxError) {
    const from = Math.min(syntaxError.offset, text.length);
    return { from, to: Math.min(text.length, from + Math.max(1, syntaxError.length)) };
  }
  for (let depth = path.length; tree && depth > 0; depth--) {
    const node = findNodeAtLocation(tree, path.slice(0, depth));
    if (!node) continue;
    // Underlining a whole object or list is noisy, so mark only its opening bracket.
    const length = node.type === "object" || node.type === "array" ? 1 : node.length;
    return { from: node.offset, to: node.offset + length };
  }
  return { from: 0, to: Math.min(1, text.length) };
}
