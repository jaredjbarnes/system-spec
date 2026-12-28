import { type Link, relativeLink } from "./link";
import { Conditions, termsOfCall, termsOfData, termsOfSignal } from "./condition";
import type { Contract, DeclarationOf, Field, Literal, Name, Path, PortShape, Signature, Span, SystemFile, TypeExpression } from "./model";
import {
  type DeclaredSymbol,
  embeddedType,
  type Id,
  membersOf,
  NameTable,
  type Scope,
  type Symbol,
  UNKNOWN,
} from "./name_table";
import { parse } from "./parse";
import { readFile } from "./read";
import { Shapes, signatureOf } from "./shape";
import { firstValues, movesOf, overlaps, valuesWithoutState } from "./states";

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
  | "embed-cycle"
  | "not-run"
  | "wrong-function"
  | "wrong-condition"
  | "wrong-contract"
  | "state-overlap"
  | "state-gap"
  | "unmade-state";

/** A definition can be incomplete while a person writes it. This is a warning, not an error. */
const WARNINGS = new Set<ProblemCode>(["unmade-state"]);

export interface Problem {
  code: ProblemCode;
  severity: "error" | "warning";
  message: string;
  file: string;
  line: number;
  column: number;
}

/**
 * Checks a group of files. The key is the id of the file. `link` finds the file of an import. Without
 * it, the ids are paths with `/`, relative to one root.
 * Each mistake gives one problem. The problems are in the order of the files and the text.
 */
export function check(sources: ReadonlyMap<string, string>, link: Link = relativeLink): Problem[] {
  return open(sources, link).problems;
}

export interface Workspace {
  names: NameTable;
  problems: Problem[];
}

/** Reads and checks a group of files. The names are available even if there are problems. */
export function open(sources: ReadonlyMap<string, string>, link: Link = relativeLink): Workspace {
  const problems: (Problem & { start: number })[] = [];
  const files = new Map<string, SystemFile>();

  const reporterFor = (file: string): Report => (code, span, message) => {
    problems.push({ code, severity: WARNINGS.has(code) ? "warning" : "error", message, file, start: span.start, ...position(sources.get(file)!, span.start) });
  };

  for (const [file, text] of sources) {
    const outcome = parse(text);
    if (outcome.kind === "parsed-file") files.set(file, readFile(outcome.tree));
    else reporterFor(file)("syntax", { start: outcome.index, end: outcome.index }, "The text is not correct here.");
  }

  const names = new NameTable(files, link);
  for (const [file, content] of files) {
    const checker = new FileChecker(names, reporterFor(file));
    checker.checkImports(file, content, link, sources, files);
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
  private readonly _conditions: Conditions;

  constructor(
    private readonly _names: NameTable,
    private readonly _report: Report,
  ) {
    this._shapes = new Shapes(_names);
    this._conditions = new Conditions(_names, this._shapes, (span, message) => _report("wrong-condition", span, message));
  }

  checkImports(
    file: string,
    { imports }: SystemFile,
    link: Link,
    sources: ReadonlyMap<string, string>,
    files: ReadonlyMap<string, SystemFile>,
  ): void {
    for (const { from, names } of imports) {
      const target = link(from.text, file);
      if (target == null || !sources.has(target)) {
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
        return this._checkData(symbol, declaration);
      case "oneof":
      case "event":
        return this._checkFields(declaration.fields, scope);
      case "enum":
        this._unique(declaration.values);
        return this._checkMade(symbol, declaration.values);
      case "const":
      case "setting":
        return this._checkConst(declaration, scope);
      case "lambda":
      case "function":
        return this._checkPure(declaration, scope);
      case "action":
      case "tool":
      case "endpoint":
        return this._checkCall(symbol, declaration);
      case "signal":
        this._checkType(declaration.type, scope);
        if (declaration.starts != null) this._conditions.check(declaration.starts, termsOfSignal(symbol));
        return;
      case "port":
        return this._checkPort(symbol, declaration.shape);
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
      this._report("private-name", name.span, `${name.text} is not public. Only ${owner} can use it.`);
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

  // ─── Rules ────────────────────────────────────────────────

  private _checkData(data: DeclaredSymbol, declaration: DeclarationOf<"data">): void {
    const { fields, invariants, states } = declaration;
    this._checkFields(fields, data.scope);
    this._unique(states.map((state) => state.name));

    const terms = termsOfData(data);
    for (const condition of [...invariants, ...states.flatMap((state) => state.conditions)]) {
      this._conditions.check(condition, terms);
    }
    if (states.length > 0) this._checkStates(data, declaration);
  }

  /** Warns about a state that the data can never have. */
  private _checkMade(data: DeclaredSymbol, states: Name[]): void {
    const isStored = data.declaration.kind === "data" && data.declaration.keys.length > 0;
    if (!isStored && firstValues(this._names, data).length === 0) return; // Nothing shows where this data starts.
    const made = new Set(movesOf(this._names, data).map((move) => move.to));
    for (const { text, span } of states) {
      if (!made.has(text)) this._report("unmade-state", span, `No action makes ${data.name} ${text}.`);
    }
  }

  private _checkStates(data: DeclaredSymbol, { name, states }: DeclarationOf<"data">): void {
    const silent = new Conditions(this._names, this._shapes); // Each mistake is already reported.
    for (const { first, second } of overlaps(silent, data)) {
      this._report("state-overlap", second.name.span, `A value can be in ${first.name.text} and in ${second.name.text}.`);
    }
    for (const { subject, kind } of valuesWithoutState(silent, data)) {
      this._report("state-gap", name.span, `No state of ${data.fullName} permits ${subject} to be ${kind}.`);
    }
    this._checkMade(data, states.map((state) => state.name));
  }

  private _checkPure({ kind, name, signature }: DeclarationOf<"lambda" | "function">, scope: Scope): void {
    this._checkSignature(signature, scope);
    if (signature.result == null) {
      this._report("wrong-function", name.span, `A ${kind} must return a value, because it changes nothing.`);
    }
    for (const failure of signature.failures) {
      this._report("wrong-function", failure.span, `A ${kind} is pure, so it cannot fail. Return a oneof or an optional value.`);
    }
  }

  private _checkCall(call: DeclaredSymbol, { signature, contract }: { signature: Signature; contract: Contract }): void {
    const { scope } = call;
    this._checkSignature(signature, scope);
    const failures = new Set<Symbol>();
    for (const path of signature.failures) {
      const failure = this._expect(path, scope, ["data"]);
      if (failure.kind !== "unknown" && failures.has(failure)) {
        this._report("duplicate-name", path.span, `${failure.fullName} is already in this list.`);
      }
      failures.add(failure);
    }
    const expectFailure = (path: Path) => {
      const failure = this._resolve(path, scope);
      if (failure.kind !== "unknown" && !failures.has(failure)) {
        this._report("wrong-contract", path.span, `${failure.name} is not in the fails list.`);
      }
    };

    const before = termsOfCall(call, false);
    for (const { failure, when } of contract.refusals) {
      expectFailure(failure);
      this._conditions.check(when, before);
    }
    for (const { condition, when, after } of contract.guarantees) {
      this._conditions.check(condition, termsOfCall(call, after == null));
      if (when != null) this._conditions.check(when, before);
      if (after != null) expectFailure(after);
    }
    for (const { condition, when } of contract.progress) {
      this._conditions.check(condition, before);
      if (when != null) this._conditions.check(when, before);
    }
    this._checkUses(call, contract.uses);
    this._checkSends(call, contract.sends);
  }

  private _checkUses(call: DeclaredSymbol, uses: Path[]): void {
    const { scope } = call;
    const seen = new Set<Symbol>();
    for (const path of uses) {
      if (call.kind !== "action" || scope.kind !== "system") {
        this._report("wrong-contract", path.span, "Only an action of a system can say what it uses.");
        continue;
      }
      const used = this._expect(path, scope, ["action", "port"]);
      if (used.kind === "unknown") continue;
      const isPart = scope.members.has(path.segments[0]!.text) && (used.kind === "action" || path.segments.length === 1);
      if (!isPart) this._report("wrong-kind", path.span, `${used.fullName} is not a part of this system. Use a port.`);
      if (seen.has(used)) this._report("duplicate-name", path.span, `${used.fullName} is already in this contract.`);
      seen.add(used);
    }
  }

  private _checkSends(call: DeclaredSymbol, sends: Path[]): void {
    const { scope } = call;
    const seen = new Set<Symbol>();
    for (const path of sends) {
      if (call.kind !== "action" || scope.kind !== "system") {
        this._report("wrong-contract", path.span, "Only an action of a system can say what it sends.");
        continue;
      }
      const event = this._expect(path, scope, ["event"]);
      if (event.kind !== "event") continue;
      if (event.scope !== scope) this._report("wrong-kind", path.span, `${event.fullName} is an event of a different system or port. An action sends only the events of its own system.`);
      if (seen.has(event)) this._report("duplicate-name", path.span, `${event.fullName} is already in this contract.`);
      seen.add(event);
    }
  }

  private _checkConst({ type, value }: DeclarationOf<"const" | "setting">, scope: Scope): void {
    this._checkType(type, scope);
    this._checkValue(type, scope, value);
  }

  private _checkValue(type: TypeExpression, scope: Scope, value: Literal): void {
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
    if (embed.kind !== "embed" || embed.declaration.kind !== "embed") return;
    const part = path.segments.length > 1 ? this._expect(path, system, ["action", "event", "signal", "embed"]) : embed;
    const { by } = embed.declaration;
    if (by != null && by.missing == null && (part.kind === "action" || part.kind === "embed")) {
      this._report("wrong-contract", path.span, `Tell what a caller gets when nothing has the id. Add \`fails\` and a failure to the \`by\` of ${embed.name}.`);
    }
  }

  private _checkReaction(event: DeclaredSymbol, action: DeclaredSymbol, span: Span): void {
    if (event.declaration.kind !== "event" || action.declaration.kind !== "action") return;
    const fields = new Map(event.declaration.fields.map((field) => [field.name.text, field]));
    const shapeOf = ({ type, scope }: Id) => this._shapes.type(type, scope);
    const ids = event.ids.map(shapeOf);
    const takeId = (shape: string | null) => {
      const index = ids.findIndex((id) => this._shapes.agree(id, shape));
      return index >= 0 && ids.splice(index, 1).length > 0;
    };
    // The action is in one of many systems. Its id comes from the event, or from a field with that type.
    for (const id of action.ids.map(shapeOf)) {
      if (takeId(id)) continue;
      const inputs = new Set(action.declaration.signature.inputs.map((input) => input.name.text));
      const free = event.declaration.fields.filter(
        ({ name, type }) => !inputs.has(name.text) && this._shapes.agree(id, this._shapes.type(type, event.scope)),
      );
      if (free.length === 0) {
        this._report("event-mismatch", span, `${action.fullName} needs an id that ${event.fullName} does not have.`);
      } else if (free.length > 1) {
        const choices = free.map(({ name }) => name.text).join(" and ");
        this._report("event-mismatch", span, `${choices} can each be the id of ${action.fullName}. Give each one its own type.`);
      }
    }
    for (const input of action.declaration.signature.inputs) {
      const field = fields.get(input.name.text);
      if (field == null) {
        if (takeId(this._shapes.type(input.type, action.scope))) continue;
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

  private _checkPort(port: DeclaredSymbol, shape: PortShape): void {
    if (shape.kind === "call") return this._checkCall(port, shape);
    if (shape.kind === "shared") {
      const shared = this._expect(shape.port, port.scope, ["port"]);
      if (shared.kind === "port" && this._names.portOf(port) == null) {
        this._report("wrong-kind", shape.port.span, `${shared.fullName} is in a system. A system can share only a port that a file declares.`);
      }
      return;
    }
    this._checkMembers(port);
    for (const { internal, name } of shape.members) {
      if (internal) this._report("wrong-kind", name.span, "A part of a port cannot be internal.");
    }
  }

  private _checkEmbed(embed: DeclaredSymbol, { name, type, by, wires, settings }: DeclarationOf<"embed">): void {
    const contained = embeddedType(type);
    if (contained.kind !== "named") {
      this._report("wrong-kind", name.span, "Only a system or an agent can be embedded.");
      return;
    }
    if (by != null) {
      this._checkType(by.type, embed.scope);
      if (by.missing != null) this._expect(by.missing, embed.scope, ["data"]);
      if (type.kind !== "repeated") this._report("wrong-kind", name.span, "Only a repeated embed has ids. Add `repeated`.");
    }
    if (this._expect(contained.path, embed.scope, ["system", "agent"]).kind === "unknown") return;
    const system = this._names.embedded(embed);
    if (system == null) return;

    if (type === contained && this._contains(system, embed.scope, new Set())) {
      this._report("embed-cycle", contained.path.span, `${system.fullName} contains the system that embeds it.`);
    }

    const filled = new Set<Symbol>();
    for (const { port: portPath, filler } of wires) {
      const first = portPath.segments[0]!;
      const port = portPath.segments.length === 1 ? system.members.get(first.text) : undefined;
      if (port?.kind === "setting") {
        this._fill(port, portPath, filled);
        this._checkSettingSource(port, filler, embed.scope);
        continue;
      }
      if (port == null || !isEntry(port)) {
        this._report("unknown-name", portPath.span, `${system.fullName} has no port with this name.`);
        this._expect(filler, embed.scope, ["adapter", "port", "action"]);
        continue;
      }
      this._fill(port, portPath, filled);
      this._checkEmbedFiller(port, filler, embed.scope, by == null ? [] : [{ ...by, scope: embed.scope }]);
    }
    for (const { setting: path, value } of settings) {
      const setting = path.segments.length === 1 ? system.members.get(path.segments[0]!.text) : undefined;
      if (setting?.declaration.kind !== "setting") {
        this._report("unknown-name", path.span, `${system.fullName} has no setting with this name.`);
        continue;
      }
      this._fill(setting, path, filled);
      this._checkValue(setting.declaration.type, setting.scope, value);
    }
    this._checkFilled(system, filled, name.span);
  }

  /** The value of a setting can come from a constant, or from a setting of the parent. */
  private _checkSettingSource(setting: DeclaredSymbol, path: Path, scope: Scope): void {
    const source = this._expect(path, scope, ["setting", "const"]);
    if (source.kind === "unknown" || source.kind === "builtin") return;
    if (source.kind === "setting" && source.scope !== scope) {
      this._report("wrong-kind", path.span, `${source.fullName} is not a setting of this system.`);
      return;
    }
    const typeOf = ({ declaration, scope: from }: DeclaredSymbol) =>
      declaration.kind === "setting" || declaration.kind === "const" ? this._shapes.type(declaration.type, from) : null;
    if (this._shapes.agree(typeOf(setting), typeOf(source))) return;
    this._report("wrong-value", path.span, `${source.fullName} and ${setting.fullName} have different types.`);
  }

  private _checkEmbedFiller(port: DeclaredSymbol, path: Path, parent: Scope, ids: Id[]): void {
    const filler = this._expect(path, parent, ["adapter", "port", "action"]);
    if (filler.kind === "action") {
      const first = path.segments[0]!.text;
      if (parent.kind !== "file" && parent.members.has(first)) return this._checkDirect(port, filler, path, ids);
      this._report("wrong-kind", path.span, `${filler.fullName} is not a part of this system. Use a port.`);
      return;
    }
    if (filler.kind === "adapter") return this._checkAdapterFor(port, filler, path);
    if (filler.kind !== "port") return;
    if (filler.scope !== parent) {
      this._report("wrong-kind", path.span, `${filler.fullName} is not a port of this system.`);
    } else if (!this._shapes.portAgrees(port, filler, ids)) {
      this._report("wrong-shape", path.span, `${filler.fullName} and ${port.fullName} do not have the same shape. Use an adapter.`);
    }
  }

  private _checkAdapterFor(port: DeclaredSymbol, adapter: DeclaredSymbol, path: Path): void {
    if (adapter.declaration.kind !== "adapter") return;
    const fulfilled = this._names.resolve(adapter.declaration.port, adapter.scope);
    if (fulfilled.kind !== "found" || fulfilled.symbol.kind === "unknown" || fulfilled.symbol === port) return;
    if (fulfilled.symbol === this._names.portOf(port)) return;
    this._report("wrong-adapter", path.span, `${adapter.fullName} fulfills ${fulfilled.symbol.fullName}, not ${port.fullName}.`);
  }

  /** An action can fill a port that is one call, when the shapes are equal. */
  private _checkDirect(entry: DeclaredSymbol, action: DeclaredSymbol, path: Path, ids: Id[] = []): void {
    const idShapes = action.ids.map(({ type, scope }) => this._shapes.type(type, scope));
    if (new Set(idShapes).size < idShapes.length) {
      this._report("wrong-shape", path.span, `${action.fullName} needs two ids of one type. Give each one its own type.`);
      return;
    }
    if (this._shapes.callAgrees(entry, action, ids)) return;
    this._report("wrong-shape", path.span, `${action.fullName} and ${entry.fullName} do not have the same shape. Use an adapter.`);
  }

  private _checkAssembly(assembly: DeclaredSymbol, { name, runs, wires, settings }: DeclarationOf<"assembly">): void {
    const filled = new Set<Symbol>();
    const joins: { path: Path; owner: DeclaredSymbol; used: DeclaredSymbol[] }[] = [];
    const isSetting = (path: Path) => {
      const found = this._names.resolve(path, assembly.scope);
      return found.kind === "found" && found.symbol.kind === "setting";
    };
    const addSetting = (path: Path): DeclaredSymbol | null => {
      const setting = this._expect(path, assembly.scope, ["setting"]);
      if (setting.kind !== "setting") return null;
      if (path.segments.map((segment) => segment.text).join(".") !== setting.fullName) {
        this._report("wrong-kind", path.span, "This setting is in an embedded system. The parent system gives its value.");
        return null;
      }
      this._fill(setting, path, filled);
      if (setting.scope.kind !== "file") joins.push({ path, owner: setting.scope, used: [] });
      return setting;
    };
    for (const { setting: path, value } of settings) {
      const setting = addSetting(path);
      if (setting?.declaration.kind === "setting") this._checkValue(setting.declaration.type, setting.scope, value);
    }
    for (const { port: portPath, filler: fillerPath } of wires) {
      if (isSetting(portPath)) {
        const setting = addSetting(portPath);
        if (setting != null) this._checkSettingSource(setting, fillerPath, assembly.scope);
        continue;
      }
      const port = this._expectTopLevelPort(portPath, assembly.scope);
      const filler = this._expect(fillerPath, assembly.scope, ["adapter", "action"]);
      if (port == null) continue;
      this._fill(port, portPath, filled);
      if (filler.kind === "adapter") this._checkAdapterFor(port, filler, fillerPath);
      if (filler.kind === "action") this._checkDirect(port, filler, fillerPath);
      if (port.scope.kind !== "file") {
        joins.push({ path: portPath, owner: port.scope, used: partsUsedBy(this._names, fillerPath, assembly.scope) });
      }
    }

    // The systems, agents and APIs that this assembly runs. Each one needs all of its ports.
    const parts = new Set<Symbol>();
    const add = (part: Symbol) => {
      if (parts.has(part)) return;
      parts.add(part);
      for (const { owner, used } of joins) if (owner === part) used.forEach(add);
      if (part.kind === "system") outsideUses(this._names, part).forEach(add);
    };
    for (const path of runs) {
      const part = this._expect(path, assembly.scope, ["system", "agent", "api"]);
      if (part.kind !== "unknown") add(part);
    }
    for (const { path, owner } of joins) {
      if (!parts.has(owner)) this._report("not-run", path.span, `${name.text} does not run ${owner.fullName}.`);
    }
    for (const part of parts) {
      if (part.kind !== "unknown" && part.kind !== "builtin") this._checkFilled(part, filled, name.span);
    }
  }

  private _expectTopLevelPort(path: Path, scope: Scope): DeclaredSymbol | null {
    const port = this._expect(path, scope, ENTRY_KINDS);
    if (!isEntry(port)) return null;
    if (port.scope.kind === "file") {
      this._report("wrong-kind", path.span, `${port.fullName} is a shared port. Fill the ports of the systems that use it.`);
      return null;
    }
    if (path.segments.map((segment) => segment.text).join(".") === port.fullName) return port;
    this._report("wrong-kind", path.span, "This port is in an embedded system. The parent system fills it.");
    return null;
  }

  private _fill(port: DeclaredSymbol, path: Path, filled: Set<Symbol>): void {
    if (filled.has(port)) this._report("duplicate-name", path.span, `${port.fullName} is already set here.`);
    filled.add(port);
  }

  private _checkFilled(owner: DeclaredSymbol, filled: ReadonlySet<Symbol>, span: Span): void {
    for (const member of owner.members.values()) {
      if (isEntry(member) && !filled.has(member)) {
        this._report("unfilled-port", span, `Nothing fills ${member.fullName}.`);
      }
    }
  }

  /**
   * Tells if `system` is `target`, or embeds it at any depth. A `repeated` or `optional` embed can
   * be empty, so it ends the chain.
   */
  private _contains(system: DeclaredSymbol, target: Scope, visited: Set<DeclaredSymbol>): boolean {
    if (system === target) return true;
    if (visited.has(system)) return false;
    visited.add(system);
    return [...system.members.values()]
      .filter(({ declaration }) => declaration.kind === "embed" && declaration.type.kind === "named")
      .map((embed) => this._names.embedded(embed))
      .some((inner) => inner != null && this._contains(inner, target, visited));
  }
}

/** The systems and agents that a filler uses: those of an adapter, or the owner of an action. */
export function partsUsedBy(names: NameTable, filler: Path, scope: Scope): DeclaredSymbol[] {
  const found = names.resolve(filler, scope);
  if (found.kind !== "found") return [];
  const { symbol } = found;
  const paths =
    symbol.kind === "adapter" && symbol.declaration.kind === "adapter"
      ? symbol.declaration.uses.map((path) => ({ path, from: symbol.scope }))
      : [{ path: { segments: filler.segments.slice(0, -1), span: filler.span }, from: scope }];
  return paths.flatMap(({ path, from }) => {
    const used = path.segments.length === 0 ? null : names.resolve(path, from);
    if (used?.kind !== "found") return [];
    return used.symbol.kind === "system" || used.symbol.kind === "agent" ? [used.symbol] : [];
  });
}

/** The top-level systems that the adapters inside a system use. */
function outsideUses(names: NameTable, system: DeclaredSymbol, visited = new Set<DeclaredSymbol>()): DeclaredSymbol[] {
  if (visited.has(system)) return [];
  visited.add(system);
  const embeds = [...system.members.values()].filter((member) => member.kind === "embed");
  const inner = embeds.map((embed) => names.embedded(embed)).filter((s) => s != null);
  const used = embeds.flatMap(({ declaration }) =>
    declaration.kind === "embed" ? declaration.wires.flatMap((wire) => partsUsedBy(names, wire.filler, system)) : [],
  );
  return [
    ...used.filter((part) => !inner.includes(part)),
    ...inner.flatMap((s) => outsideUses(names, s, visited)),
  ];
}

export function isEntry(symbol: Symbol): symbol is DeclaredSymbol {
  return ENTRY_KINDS.includes(symbol.kind);
}

function position(text: string, index: number): { line: number; column: number } {
  const before = text.slice(0, index).split("\n");
  return { line: before.length, column: before.at(-1)!.length + 1 };
}
