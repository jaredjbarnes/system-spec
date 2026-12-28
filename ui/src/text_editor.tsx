import { indentWithTab } from "@codemirror/commands";
import { type Diagnostic, setDiagnostics } from "@codemirror/lint";
import { Annotation, EditorState, type Text } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { basicSetup } from "codemirror";
import { useEffect, useRef } from "react";
import type { Problem } from "../../src/check";
import { isBorrowed } from "../../src/link";
import type { NameTable } from "../../src/name_table";
import { systemSpecLanguage } from "./language";
import type { TextPlace } from "./map_presenter";

interface TextEditorProps {
  file: string;
  text: string;
  target: TextPlace | null;
  problems: Problem[];
  names: NameTable | null;
  onEdit(file: string, text: string): void;
  onSave(file: string): void;
}

/** A change that comes from the folder. The user did not make it. */
const fromOutside = Annotation.define<boolean>();

/** Connects CodeMirror to React. Each file keeps its own history of changes. */
export function TextEditor(props: TextEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const states = useRef(new Map<string, EditorState>());
  const shownFile = useRef<string | null>(null);
  const latest = useRef(props);
  latest.current = props;

  useEffect(() => {
    const editor = new EditorView({ parent: host.current! });
    view.current = editor;
    return () => {
      editor.destroy();
      shownFile.current = null;
    };
  }, []);

  const { file, text, target, problems } = props;

  useEffect(() => {
    const editor = view.current!;
    if (shownFile.current !== file) {
      if (shownFile.current != null) states.current.set(shownFile.current, editor.state);
      shownFile.current = file;
      editor.setState(states.current.get(file) ?? stateFor(file, text, latest));
    }
    if (editor.state.doc.toString() !== text) {
      editor.dispatch({ changes: difference(editor.state.doc.toString(), text), annotations: fromOutside.of(true) });
    }
  }, [file, text]);

  useEffect(() => {
    if (target == null || target.file !== file) return;
    const editor = view.current!;
    const index = Math.min(target.index, editor.state.doc.length);
    const end = target.end == null ? index : Math.min(target.end, editor.state.doc.length);
    editor.dispatch({ selection: { anchor: index, head: end }, effects: EditorView.scrollIntoView(index, { y: "start", yMargin: 24 }) });
    if (target.end != null) editor.focus();
  }, [target, file]);

  useEffect(() => {
    const editor = view.current!;
    const own = problems.filter((problem) => problem.file === file);
    editor.dispatch(setDiagnostics(editor.state, own.map((problem) => diagnostic(editor.state.doc, problem))));
  }, [problems, file]);

  return <div ref={host} className="text-editor" />;
}

function stateFor(file: string, text: string, latest: { current: TextEditorProps }): EditorState {
  return EditorState.create({
    doc: text,
    extensions: [
      keymap.of([
        {
          key: "Mod-s",
          run: () => {
            latest.current.onSave(latest.current.file);
            return true;
          },
        },
        indentWithTab,
      ]),
      basicSetup,
      EditorState.readOnly.of(isBorrowed(file)),
      systemSpecLanguage(() => latest.current.names),
      EditorView.contentAttributes.of({ "aria-label": "Text of the file" }),
      EditorView.updateListener.of((update) => {
        if (!update.docChanged || update.transactions.some((t) => t.annotation(fromOutside))) return;
        latest.current.onEdit(latest.current.file, update.state.doc.toString());
      }),
    ],
  });
}

function diagnostic(doc: Text, { line, column, severity, message }: Problem): Diagnostic {
  const { from, to, text } = doc.line(Math.min(line, doc.lines));
  const start = Math.min(from + column - 1, to);
  const word = text.slice(start - from).match(/^\w+/)?.[0].length ?? 1;
  return { from: start, to: Math.min(start + word, doc.length), severity, message };
}

/** The smallest change between two texts. It keeps the cursor and the scroll position. */
function difference(before: string, after: string): { from: number; to: number; insert: string } {
  const shortest = Math.min(before.length, after.length);
  let from = 0;
  while (from < shortest && before[from] === after[from]) from++;
  let end = 0;
  while (end < shortest - from && before.at(-1 - end) === after.at(-1 - end)) end++;
  return { from, to: before.length - end, insert: after.slice(from, after.length - end) };
}
