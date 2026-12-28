import type { Declaration, Span } from "./model";
import { type DeclaredSymbol, membersOf } from "./name_table";

export type AddableKind =
  | "system" | "agent" | "api"
  | "action" | "port" | "event" | "signal" | "setting" | "embed" | "data" | "enum" | "function" | "lambda"
  | "tool" | "endpoint";

interface Template {
  /** The first try for the name. */
  name: string;
  text(name: string): string;
  /** The part that a person writes first, when it is not the name. */
  first?: string;
}

const TEMPLATES: Record<AddableKind, Template> = {
  system: { name: "NewSystem", text: (name) => `system ${name} {\n}` },
  agent: { name: "NewAgent", text: (name) => `agent ${name} {\n}` },
  api: { name: "NewApi", text: (name) => `api ${name} {\n}` },
  action: { name: "NewAction", text: (name) => `action ${name}();` },
  port: { name: "NewPort", text: (name) => `port ${name}();` },
  event: { name: "NewEvent", text: (name) => `event ${name} {\n}` },
  signal: { name: "new_signal", text: (name) => `signal bool ${name};` },
  setting: { name: "new_setting", text: (name) => `setting int32 ${name} = 0;` },
  // The type has no default, because only the person knows which system to embed.
  embed: { name: "new_part", text: (name) => `embed SystemName ${name};`, first: "SystemName" },
  data: { name: "NewData", text: (name) => `data ${name} {\n}` },
  enum: { name: "NewEnum", text: (name) => `enum ${name} { FIRST }` },
  function: { name: "NewFunction", text: (name) => `function ${name}() returns (bool);` },
  lambda: { name: "NewLambda", text: (name) => `lambda ${name}() returns (bool);` },
  tool: { name: "NewTool", text: (name) => `tool ${name}();` },
  endpoint: { name: "NewEndpoint", text: (name) => `endpoint ${name}();` },
};

/** The kinds that can go in a place. The owner is null for the full map. */
export function addableKinds(owner: DeclaredSymbol | null): AddableKind[] {
  switch (owner?.kind) {
    case undefined:
      return ["system", "agent", "api"];
    case "system":
      return ["action", "port", "event", "signal", "setting", "embed", "data", "enum", "function", "lambda"];
    case "agent":
      return ["tool"];
    case "api":
      return ["endpoint"];
    default:
      return [];
  }
}

export interface Addition {
  text: string;
  name: string;
  /** The part of the new text that a person writes first. */
  first: Span;
}

/** Adds a declaration to the text of a file. It goes after the last one of its kind, or at the end. */
export function addDeclaration(text: string, owner: DeclaredSymbol | null, kind: AddableKind): Addition {
  const template = TEMPLATES[kind];
  const name = freeName(text, template.name);
  const indent = owner == null ? "" : `${indentAt(text, owner.declaration.span.start)}  `;
  const declaration = template.text(name).replaceAll("\n", `\n${indent}`);
  const { at, before, after } = placeFor(text, owner?.declaration ?? null, kind, indent);
  const start = at + before.length + declaration.indexOf(template.first ?? name);
  return {
    text: text.slice(0, at) + before + declaration + after + text.slice(at).replace(after === "" ? "" : /^\s*/, ""),
    name,
    first: { start, end: start + (template.first ?? name).length },
  };
}

function placeFor(text: string, owner: Declaration | null, kind: AddableKind, indent: string) {
  if (owner == null) {
    const at = text.trimEnd().length;
    return { at, before: at === 0 ? "" : "\n\n", after: "\n" };
  }
  const last = membersOf(owner).filter((member) => member.kind === kind).at(-1);
  if (last != null) {
    // A comment on the same line belongs to the last declaration.
    const comment = text.slice(last.span.end).match(/^[ \t]*\/\/[^\n]*/)?.[0] ?? "";
    return { at: last.span.end + comment.length, before: `\n${indent}`, after: "" };
  }
  const close = owner.span.end - 1;
  const at = text.slice(0, close).trimEnd().length;
  const isFirst = text[at - 1] === "{";
  return { at, before: `${isFirst ? "\n" : "\n\n"}${indent}`, after: `\n${indent.slice(2)}` };
}

function freeName(text: string, name: string): string {
  const isUsed = (candidate: string) => new RegExp(`\\b${candidate}\\b`).test(text);
  let candidate = name;
  for (let i = 2; isUsed(candidate); i++) candidate = `${name}${i}`;
  return candidate;
}

function indentAt(text: string, index: number): string {
  const line = text.slice(text.lastIndexOf("\n", index - 1) + 1, index);
  return line.match(/^\s*/)![0];
}
