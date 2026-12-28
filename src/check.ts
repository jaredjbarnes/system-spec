import type { DeclarationOf, Field, Name, Path, Signature, Span, SystemFile, TypeExpression } from "./model";
import {
  type DeclaredSymbol,
  embeddedType,
  importTarget,
  membersOf,
  NameTable,
  type Scope,
  type Symbol,
  UNKNOWN,
} from "./name_table";
import { parse } from "./parse";
import { readFile } from "./read";
import { Shapes } from "./shape";

export type ProblemCode =
  | "syntax"
  | "unknown-file"
  | "unknown-name"
  | "private-name"
  | "duplicate-name"
  | "wrong-kind"
  | "wrong-value"
  | "wrong-adapter"
  | "wrong-shape"
  | "unfilled-port"
  | "event-mismatch"
  | "embed-cycle";

export interface Problem {
  code: ProblemCode;
  message: string;
  file: string;
  line: number;
  column: number;
}

/**
 * Checks a group of files. The key is the path of the file, with `/`, relative to one root.
 * Each mistake gives one problem. The problems are in the order of the files and the text.
 */
export function check(sources: ReadonlyMap<string, string>): Problem[] {
  return open(sources).problems;
}

export interface Workspace {
  names: NameTable;
  problems: Problem[];
}

/** Reads and checks a group of files. The names are available even if there are problems. */
export function open(sources: ReadonlyMap<string, string>): Workspace {
  const problems: (Problem & { start: number })[] = [];
  const files = new Map<string, SystemFile>();

  const reporterFor = (file: string): Report => (code, span, message) => {
    problems.push({ code, message, file, start: span.start, ...position(sources.get(file)!, span.start) });
  };

  for (const [file, text] of sources) {
    const outcome = parse(text);
    if (outcome.kind === "parsed-file") files.set(file, readFile(outcome.tree));
    else reporterFor(file)("syntax", { start: outcome.index, end: outcome.index }, "The text is not correct here.");
  }

  const names = new NameTable(files);
  for (const [file, content] of files) {
    const checker = new FileChecker(names, reporterFor(file));
    checker.checkImports(file, content, sources, files);
    checker.checkDeclarations(file, content);
  }

  const order = [...sources.keys()];
  const sorted = problems
    .sort((a, b) => order.indexOf(a.file) - order.indexOf(b.file) || a.start - b.start)
    .map(({ start: _, ...problem }) => problem);
  return { names, problems: sorted };
}

type Report = (code: ProblemCode, span: Span, message: string) => void;
type Kind = Symbol["kind"];

const TYPE_KINDS: Kind[] = ["builtin", "scalar", "data", "enum", "oneof", "lambda"];
/** The things that an adapter fulfills. */
const ENTRY_KINDS: Kind[] = ["port", "tool", "endpoint"];
const NUMBER_TYPES = new Set(["int32", "int64", "uint32", "uint64", "float", "double"]);

class FileChecker {
  private readonly _shapes: Shapes;

  constructor(
    private readonly _names: NameTable,
    private readonly _report: Report,
  ) {
    this._shapes = new Shapes(_names);
  }

  checkImports(
    file: string,
    { imports }: SystemFile,
    sources: ReadonlyMap<string, string>,
    files: ReadonlyMap<string, SystemFile>,
  ): void {
    for (const { from, names } of imports) {
      const target = importTarget(file, from.text);
      if (!sources.has(target)) {
        this._report("unknown-file", from.span, `There is no file "${from.text}".`);
        continue;
      }
      const content = files.get(target);
      if (content == null) continue; // The file has a syntax problem, so its names are not known.
      for (const name of names) {
        if (!content.declarations.some((d) => d.name.text === name.text)) {
          this._report("unknown-name", name.span, `"${from.text}" does not declare ${name.text}.`);
        }
      }
    }
  }

  checkDeclarations(file: string, { imports, declarations }: SystemFile): void {
    this._unique([...imports.flatMap((i) => i.names), ...declarations.map((d) => d.name)]);
    for (const symbol of this._names.topLevel(file)) this._checkSymbol(symbol);
  }

  private _checkSymbol(symbol: DeclaredSymbol): void {
    const { declaration, scope } = symbol;
    switch (declaration.kind) {
      case "scalar":
        return;
      case "data":
      case "oneof":
      case "event":
        return this._checkFields(declaration.fields, scope);
      case "enum":
        return this._unique(declaration.values);
      case "const":
        return this._checkConst(declaration, scope);
      case "lambda":
      case "function":
      case "action":
      case "tool":
      case "endpoint":
        return this._checkSignature(declaration.signature, scope);
      case "signal":
        return this._checkType(declaration.type, scope);
      case "port":
        if (declaration.shape.kind === "call") this._checkSignature(declaration.shape.signature, scope);
        return this._checkMembers(symbol);
      case "embed":
        return this._checkEmbed(symbol, declaration);
      case "system":
        return this._checkSystem(symbol, declaration);
      case "agent":
        return this._checkAgent(symbol, declaration);
      case "api":
        return this._checkMembers(symbol);
      case "adapter":
        this._expect(declaration.port, scope, ENTRY_KINDS);
        for (const path of declaration.uses) this._expect(path, scope, ["system", "agent"]);
        return;
      case "assembly":
        return this._checkAssembly(symbol, declaration);
      default:
        return declaration satisfies never;
    }
  }

  // ─── Names ────────────────────────────────────────────────

  private _resolve(path: Path, scope: Scope): Symbol {
    const found = this._names.resolve(path, scope);
    if (found.kind === "found") return found.symbol;
    const { name, owner } = found;
    if (found.kind === "private") {
      this._report("private-name", name.span, `${name.text} is embedded in ${owner}. Only ${owner} can use it.`);
    } else {
      const message = owner == null ? `There is no ${name.text} here.` : `${owner} has no ${name.text}.`;
      this._report("unknown-name", name.span, message);
    }
    return UNKNOWN;
  }

  private _expect(path: Path, scope: Scope, kinds: Kind[]): Symbol {
    const symbol = this._resolve(path, scope);
    if (symbol.kind === "unknown" || kinds.includes(symbol.kind)) return symbol;
    this._report(
      "wrong-kind",
      path.span,
      `${symbol.fullName} is of the kind "${symbol.kind}". Use one of these kinds: ${kinds.join(", ")}.`,
    );
    return UNKNOWN;
  }

  private _unique(names: Name[]): void {
    const seen = new Set<string>();
    for (const { text, span } of names) {
      if (seen.has(text)) this._report("duplicate-name", span, `${text} is already declared here.`);
      seen.add(text);
    }
  }

  // ─── Types ────────────────────────────────────────────────

  private _checkType(type: TypeExpression, scope: Scope): void {
    switch (type.kind) {
      case "named":
        this._expect(type.path, scope, TYPE_KINDS);
        return;
      case "repeated":
      case "optional":
        return this._checkType(type.of, scope);
      case "lambda":
        for (const input of type.inputs) this._checkType(input, scope);
        if (type.result != null) this._checkType(type.result, scope);
    }
  }

  private _checkFields(fields: Field[], scope: Scope): void {
    this._unique(fields.map((field) => field.name));
    for (const field of fields) this._checkType(field.type, scope);
  }

  private _checkSignature({ inputs, result }: Signature, scope: Scope): void {
    this._checkFields(inputs, scope);
    if (result != null) this._checkType(result, scope);
  }

  private _checkConst({ type, value }: DeclarationOf<"const">, scope: Scope): void {
    this._checkType(type, scope);
    const shape = this._shapes.type(type, scope);
    if (shape == null) return;
    const expected = shape === "bool" ? "boolean" : NUMBER_TYPES.has(shape) ? "number" : shape;
    const needsInteger = expected === "number" && shape !== "float" && shape !== "double";
    if (expected !== value.kind || (needsInteger && value.text.includes("."))) {
      this._report("wrong-value", value.span, `${value.text} is not a value of this type.`);
    }
  }

  // ─── Systems and agents ───────────────────────────────────

  private _checkMembers(owner: DeclaredSymbol, exposed: Name[] = []): void {
    this._unique([...membersOf(owner.declaration).map((member) => member.name), ...exposed]);
    for (const member of owner.members.values()) this._checkSymbol(member);
  }

  private _checkSystem(system: DeclaredSymbol, declaration: DeclarationOf<"system">): void {
    // An exposed embed keeps its own name, so it is not a second declaration.
    const exposed = declaration.exposures.filter((path) => path.segments.length > 1);
    this._checkMembers(system, exposed.map((path) => path.segments.at(-1)!));

    for (const path of declaration.exposures) this._checkExposure(path, system);

    for (const { event: eventPath, action: actionPath } of declaration.reactions) {
      const event = this._expect(eventPath, system, ["event"]);
      const action = this._expect(actionPath, system, ["action"]);
      if (event.kind === "event" && action.kind === "action") this._checkReaction(event, action, actionPath.span);
    }
  }

  private _checkExposure(path: Path, system: DeclaredSymbol): void {
    const first = path.segments[0]!;
    const embed = this._expect({ segments: [first], span: first.span }, system, ["embed"]);
    if (embed.kind === "embed" && path.segments.length > 1) {
      this._expect(path, system, ["action", "event", "signal", "embed"]);
    }
  }

  private _checkReaction(event: DeclaredSymbol, action: DeclaredSymbol, span: Span): void {
    if (event.declaration.kind !== "event" || action.declaration.kind !== "action") return;
    const fields = new Map(event.declaration.fields.map((field) => [field.name.text, field]));
    for (const input of action.declaration.signature.inputs) {
      const field = fields.get(input.name.text);
      if (field == null) {
        this._report("event-mismatch", span, `${action.fullName} needs ${input.name.text}. ${event.fullName} does not have it.`);
      } else if (
        !this._shapes.agree(this._shapes.type(field.type, event.scope), this._shapes.type(input.type, action.scope))
      ) {
        this._report("event-mismatch", span, `${input.name.text} has one type in ${event.fullName} and a different type in ${action.fullName}.`);
      }
    }
  }

  private _checkAgent(agent: DeclaredSymbol, declaration: DeclarationOf<"agent">): void {
    this._checkMembers(agent);
    for (const path of declaration.instructions) {
      const constant = this._expect(path, agent, ["const"]);
      if (constant.kind !== "const" || constant.declaration.kind !== "const") continue;
      if (!this._shapes.agree(this._shapes.type(constant.declaration.type, constant.scope), "string")) {
        this._report("wrong-value", path.span, `Instructions are text. ${constant.fullName} is not a string.`);
      }
    }
  }

  // ─── Ports and adapters ───────────────────────────────────

  private _checkEmbed(embed: DeclaredSymbol, { name, type, wires }: DeclarationOf<"embed">): void {
    const contained = embeddedType(type);
    if (contained.kind !== "named") {
      this._report("wrong-kind", name.span, "Only a system can be embedded.");
      return;
    }
    if (this._expect(contained.path, embed.scope, ["system"]).kind === "unknown") return;
    const system = this._names.embeddedSystem(embed);
    if (system == null) return;

    if (this._contains(system, embed.scope, new Set())) {
      this._report("embed-cycle", contained.path.span, `${system.fullName} contains the system that embeds it.`);
    }

    const filled = new Set<Symbol>();
    for (const { port: portPath, filler } of wires) {
      const first = portPath.segments[0]!;
      const port = portPath.segments.length === 1 ? system.members.get(first.text) : undefined;
      if (port?.kind !== "port") {
        this._report("unknown-name", portPath.span, `${system.fullName} has no port with this name.`);
        this._expect(filler, embed.scope, ["adapter", "port"]);
        continue;
      }
      this._fill(port, portPath, filled);
      this._checkEmbedFiller(port, filler, embed.scope);
    }
    this._checkFilled(system, filled, name.span);
  }

  private _checkEmbedFiller(port: DeclaredSymbol, path: Path, parent: Scope): void {
    const filler = this._expect(path, parent, ["adapter", "port"]);
    if (filler.kind === "adapter") return this._checkAdapterFor(port, filler, path);
    if (filler.kind !== "port") return;
    if (filler.scope !== parent) {
      this._report("wrong-kind", path.span, `${filler.fullName} is not a port of this system.`);
    } else if (!this._shapes.agree(this._shapes.port(port), this._shapes.port(filler))) {
      this._report("wrong-shape", path.span, `${filler.fullName} and ${port.fullName} do not have the same shape. Use an adapter.`);
    }
  }

  private _checkAdapterFor(port: DeclaredSymbol, adapter: DeclaredSymbol, path: Path): void {
    if (adapter.declaration.kind !== "adapter") return;
    const fulfilled = this._names.resolve(adapter.declaration.port, adapter.scope);
    if (fulfilled.kind !== "found" || fulfilled.symbol.kind === "unknown" || fulfilled.symbol === port) return;
    this._report("wrong-adapter", path.span, `${adapter.fullName} fulfills ${fulfilled.symbol.fullName}, not ${port.fullName}.`);
  }

  private _checkAssembly(assembly: DeclaredSymbol, { name, wires }: DeclarationOf<"assembly">): void {
    const filled = new Set<Symbol>();
    // The systems, agents and APIs that this assembly runs. Each one needs all of its ports.
    const parts = new Set<DeclaredSymbol>();
    for (const { port: portPath, filler } of wires) {
      const port = this._expectTopLevelPort(portPath, assembly.scope);
      const adapter = this._expect(filler, assembly.scope, ["adapter"]);
      if (port != null) {
        this._fill(port, portPath, filled);
        if (port.scope.kind !== "file") parts.add(port.scope);
        if (adapter.kind === "adapter") this._checkAdapterFor(port, adapter, filler);
      }
      if (adapter.kind === "adapter" && adapter.declaration.kind === "adapter") {
        for (const path of adapter.declaration.uses) {
          const used = this._names.resolve(path, adapter.scope);
          if (used.kind === "found" && (used.symbol.kind === "system" || used.symbol.kind === "agent")) {
            parts.add(used.symbol);
          }
        }
      }
    }
    for (const part of parts) this._checkFilled(part, filled, name.span);
  }

  private _expectTopLevelPort(path: Path, scope: Scope): DeclaredSymbol | null {
    const port = this._expect(path, scope, ENTRY_KINDS);
    if (!isEntry(port)) return null;
    if (path.segments.map((segment) => segment.text).join(".") === port.fullName) return port;
    this._report("wrong-kind", path.span, "This port is in an embedded system. The parent system fills it.");
    return null;
  }

  private _fill(port: DeclaredSymbol, path: Path, filled: Set<Symbol>): void {
    if (filled.has(port)) this._report("duplicate-name", path.span, `${port.fullName} already has an adapter.`);
    filled.add(port);
  }

  private _checkFilled(owner: DeclaredSymbol, filled: ReadonlySet<Symbol>, span: Span): void {
    for (const member of owner.members.values()) {
      if (isEntry(member) && !filled.has(member)) {
        this._report("unfilled-port", span, `Nothing fills ${member.fullName}.`);
      }
    }
  }

  /** Tells if `system` is `target`, or embeds it at any depth. */
  private _contains(system: DeclaredSymbol, target: Scope, visited: Set<DeclaredSymbol>): boolean {
    if (system === target) return true;
    if (visited.has(system)) return false;
    visited.add(system);
    return [...system.members.values()]
      .filter((member) => member.kind === "embed")
      .map((embed) => this._names.embeddedSystem(embed))
      .some((inner) => inner != null && this._contains(inner, target, visited));
  }
}

export function isEntry(symbol: Symbol): symbol is DeclaredSymbol {
  return ENTRY_KINDS.includes(symbol.kind);
}

function position(text: string, index: number): { line: number; column: number } {
  const before = text.slice(0, index).split("\n");
  return { line: before.length, column: before.at(-1)!.length + 1 };
}
