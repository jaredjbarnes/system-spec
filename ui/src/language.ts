import { autocompletion, type Completion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { HighlightStyle, StreamLanguage, syntaxHighlighting } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { BUILTINS, type DeclaredSymbol, type NameTable } from "../../src/name_table";
import { CONDITION_WORDS, KEYWORDS } from "../../src/vocabulary";

interface LexerState {
  inText: boolean;
  depth: number;
}

/** Colors words, not the syntax tree, so text with a mistake has colors too. */
const language = StreamLanguage.define<LexerState>({
  name: "system-spec",
  startState: () => ({ inText: false, depth: 0 }),
  token(stream, state) {
    if (state.inText) {
      state.inText = !stream.match(/^.*?"""/);
      if (state.inText) stream.skipToEnd();
      return "string";
    }
    if (stream.eatSpace()) return null;
    if (stream.match("///")) return stream.skipToEnd(), "docComment";
    if (stream.match("//")) return stream.skipToEnd(), "comment";
    if (stream.match('"""')) return (state.inText = true), "string";
    if (stream.match(/^"(?:[^"\\]|\\.)*"?/)) return "string";
    if (stream.match(/^-?\d+(?:\.\d+)?/)) return "number";
    const word = stream.match(/^[A-Za-z_]\w*/) as RegExpMatchArray | null;
    if (word != null) {
      if (KEYWORDS.has(word[0])) return "keyword";
      if (BUILTINS.has(word[0])) return "typeName";
      if (CONDITION_WORDS.has(word[0])) return "atom";
      return /^[A-Z][A-Z0-9_]*$/.test(word[0]) ? "constant" : /^[A-Z]/.test(word[0]) ? "className" : "propertyName";
    }
    const character = stream.next();
    if (character === "{") state.depth++;
    if (character === "}") state.depth = Math.max(0, state.depth - 1);
    return /[=<>!|]/.test(character ?? "") ? "operator" : "punctuation";
  },
  indent: (state, textAfter, { unit }) => (state.inText ? null : (state.depth - (/^\s*\}/.test(textAfter) ? 1 : 0)) * unit),
  languageData: { commentTokens: { line: "//" }, closeBrackets: { brackets: ["(", "{", "[", '"'] }, indentOnInput: /^\s*\}$/ },
  tokenTable: { docComment: tags.docComment, constant: tags.constant(tags.name) },
});

const colors = HighlightStyle.define([
  { tag: tags.keyword, color: "#c792ea" },
  { tag: tags.className, color: "#ffcb6b" },
  { tag: tags.typeName, color: "#7fd1ff" },
  { tag: [tags.atom, tags.constant(tags.name), tags.number], color: "#f5a97f" },
  { tag: tags.propertyName, color: "#d5dcef" },
  { tag: tags.string, color: "#b5dc8b" },
  { tag: tags.docComment, color: "#93a8c9", fontStyle: "italic" },
  { tag: tags.comment, color: "#71809c" },
  { tag: [tags.operator, tags.punctuation], color: "#9aa5bf" },
]);

const theme = EditorView.theme(
  {
    "&": { height: "100%", backgroundColor: "#0f1320", color: "#d5dcef", fontSize: "13px" },
    ".cm-scroller": { fontFamily: "var(--spec-mono)", lineHeight: "1.6" },
    ".cm-gutters": { backgroundColor: "#0f1320", color: "#55607c", border: "none" },
    ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "#ffffff0a" },
    ".cm-cursor": { borderLeftColor: "#fff" },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground": { backgroundColor: "#34446e !important" },
    ".cm-tooltip": { backgroundColor: "#1c2336", border: "1px solid #3a4666", color: "#d5dcef" },
    ".cm-panels": { backgroundColor: "#1c2336", color: "#d5dcef" },
  },
  { dark: true },
);

/** `names` gives the newest names each time, because an edit changes them. */
export function systemSpecLanguage(names: () => NameTable | null): Extension {
  return [language, syntaxHighlighting(colors), theme, autocompletion({ override: [(context) => complete(context, names())] })];
}

function complete(context: CompletionContext, names: NameTable | null): CompletionResult | null {
  const word = context.matchBefore(/\w*/);
  if (word == null || (word.from === word.to && !context.explicit)) return null;
  const line = context.state.doc.lineAt(context.pos);
  if (/\/\//.test(line.text.slice(0, word.from - line.from))) return null;
  const isMember = context.state.sliceDoc(word.from - 1, word.from) === ".";
  return { from: word.from, options: isMember ? namesIn(names) : [...words(), ...namesIn(names)], validFor: /^\w*$/ };
}

function words(): Completion[] {
  return [
    ...[...KEYWORDS].map((label) => ({ label, type: "keyword" })),
    ...[...BUILTINS].map((label) => ({ label, type: "type" })),
    ...[...CONDITION_WORDS].map((label) => ({ label, type: "constant" })),
  ];
}

function namesIn(names: NameTable | null): Completion[] {
  if (names == null) return [];
  const all = (symbol: DeclaredSymbol): DeclaredSymbol[] => [symbol, ...[...symbol.members.values()].flatMap(all)];
  const symbols = names.files().flatMap((file) => names.topLevel(file)).flatMap(all);
  return [...new Map(symbols.map(({ name, kind }) => [name, { label: name, type: "class", detail: kind }])).values()];
}
