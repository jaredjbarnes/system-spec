import type { Condition, DeclarationOf, Path, Span, TypeExpression, Value } from "./model";
import type { DeclaredSymbol, NameTable, Scope } from "./name_table";
import { type Shapes, signatureOf } from "./shape";

/** A type, and the place where its names have a meaning. */
export interface Typed {
  type: TypeExpression;
  scope: Scope;
}

/** What the names in a condition can mean, before the declarations around it. */
export interface Terms {
  names: ReadonlyMap<string, Typed>;
  /** The names that are signals. A signal always has a current value. */
  signals: ReadonlySet<string>;
  scope: Scope;
}

/** A test that a value is one of some kinds. The kinds come from a closed list. */
export interface KindTest {
  value: Value;
  /** The same value in the same terms has the same text. */
  subject: string;
  group: "presence" | "content" | "kind";
  all: readonly string[];
  allowed: ReadonlySet<string>;
  negated: boolean;
  /** The data or the enum that has the kinds, or null for `present` and `empty`. */
  data: DeclaredSymbol | null;
}

export type ReportCondition = (span: Span, message: string) => void;

const PRESENCE = ["present", "missing"];
const CONTENT = ["empty", "filled"];
const NUMBERS = new Set(["int32", "int64", "uint32", "uint64", "float", "double"]);
const ORDERED = new Set(["number", "timestamp", "duration"]);
/** The value that a call returns. */
export const RESULT = "result";

export function termsOfData(data: DeclaredSymbol): Terms {
  const { fields } = data.declaration as DeclarationOf<"data">;
  return {
    names: new Map(fields.map((f) => [f.name.text, { type: f.type, scope: data.scope }])),
    signals: new Set(),
    scope: data.scope,
  };
}

/** The only name is the signal. It is for the condition in `starts`. */
export function termsOfSignal({ name, scope, declaration }: DeclaredSymbol): Terms {
  const { type } = declaration as DeclarationOf<"signal">;
  return { names: new Map([[name, { type, scope }]]), signals: new Set([name]), scope };
}

/**
 * An action can read the signals of its own system or port. An input hides a signal that has the
 * same name.
 */
export function termsOfCall(call: DeclaredSymbol, afterSuccess: boolean): Terms {
  const { scope } = call;
  const { inputs, result } = signatureOf(call.declaration)!;
  const names = new Map<string, Typed>(inputs.map((input) => [input.name.text, { type: input.type, scope }]));
  if (afterSuccess && result != null) names.set(RESULT, { type: result, scope });

  const signals = new Set<string>();
  for (const { name, declaration } of call.kind === "action" && scope.kind !== "file" ? scope.members.values() : []) {
    if (declaration.kind !== "signal" || names.has(name)) continue;
    names.set(name, { type: declaration.type, scope });
    signals.add(name);
  }
  return { names, signals, scope };
}

/** Finds the types in conditions. It reports a condition that has no meaning. */
export class Conditions {
  constructor(
    private readonly _names: NameTable,
    private readonly _shapes: Shapes,
    private readonly _report: ReportCondition = () => {},
  ) {}

  check(condition: Condition, terms: Terms): void {
    switch (condition.kind) {
      case "and":
      case "or":
      case "implies":
        this.check(condition.left, terms);
        this.check(condition.right, terms);
        return;
      case "not":
        return this.check(condition.of, terms);
      case "is":
        this.kindTest(condition, terms);
        return;
      case "comparison":
        return this._checkComparison(condition, terms);
      case "value": {
        const typed = this.typeOf(condition.value, terms);
        if (typed != null && !this._shapes.agree(this._text(typed), "bool")) {
          this._report(condition.span, `${textOf(condition.value)} is not true or false.`);
        }
        return;
      }
      default:
        condition satisfies never;
    }
  }

  /** Reads `value is A | B`. Returns null when the test has no meaning. */
  kindTest(condition: Condition, terms: Terms): KindTest | null {
    if (condition.kind !== "is") return null;
    const { value, kinds, negated } = condition;
    const typed = this.typeOf(value, terms);
    if (typed == null) return null;

    const list = this._kindList(typed, kinds[0]!.text);
    if (list == null) {
      this._report(kinds[0]!.span, `${textOf(value)} cannot be ${kinds[0]!.text}.`);
      return null;
    }
    const wrong = kinds.find((kind) => !list.all.includes(kind.text));
    if (wrong != null) {
      this._report(wrong.span, `${textOf(value)} cannot be ${wrong.text}. Use: ${list.all.filter((k) => k !== "filled").join(", ")}.`);
      return null;
    }
    const named = new Set(kinds.map((kind) => kind.text));
    const allowed = new Set(list.all.filter((kind) => named.has(kind) !== negated));
    return { value, subject: textOf(value), negated, allowed, ...list };
  }

  /** A test that permits each state of a value. It is for a value that comes from a different place. */
  anyKind(value: Value, terms: Terms): KindTest | null {
    const typed = this.typeOf(value, terms);
    const { declaration } = (typed && this._dataOf(typed)) ?? {};
    const first = declaration?.kind === "enum" ? declaration.values[0] : declaration?.kind === "data" ? declaration.states[0]?.name : null;
    const list = first == null ? null : this._kindList(typed!, first.text);
    return list && { value, subject: textOf(value), negated: false, allowed: new Set(list.all), ...list };
  }

  /** The type of a value, or null when a mistake in it is already reported. */
  typeOf(value: Value, terms: Terms): Typed | null {
    switch (value.kind) {
      case "literal": {
        const name = { string: "string", number: "int64", boolean: "bool" }[value.literal.kind];
        return builtin(name, value.span, terms.scope);
      }
      case "name":
        return terms.names.get(value.name.text) ?? this._constant(value, terms);
      case "member":
        return this._member(value, terms);
      case "lookup":
        return this._lookup(value, terms);
      case "call":
        return this._call(value, terms);
    }
  }

  private _constant(value: Value, terms: Terms): Typed | null {
    const symbol = this._declared(value, terms);
    if (symbol == null) {
      this._report(value.span, `There is no ${textOf(value)} here.`);
      return null;
    }
    if (symbol.declaration.kind === "const" || symbol.declaration.kind === "setting") return { type: symbol.declaration.type, scope: symbol.scope };
    this._report(value.span, `${symbol.fullName} is of the kind "${symbol.kind}". It is not a value.`);
    return null;
  }

  private _member(value: Extract<Value, { kind: "member" }>, terms: Terms): Typed | null {
    if (!startsWithTerm(value, terms)) return this._constant(value, terms);
    const owner = this.typeOf(value.of, terms);
    const symbol = owner && this._dataOf(owner);
    if (owner == null) return null;
    const { declaration } = symbol ?? {};
    if (symbol != null && (declaration?.kind === "data" || declaration?.kind === "oneof")) {
      const field = declaration.fields.find((f) => f.name.text === value.name.text);
      if (field != null) return { type: field.type, scope: symbol.scope };
    }
    this._report(value.name.span, `${textOf(value.of)} has no ${value.name.text}.`);
    return null;
  }

  private _lookup(value: Extract<Value, { kind: "lookup" }>, terms: Terms): Typed | null {
    const data = this._declared(value.of, terms);
    const given = value.keys.map((key) => this.typeOf(key, terms));
    if (data?.declaration.kind !== "data") {
      this._report(value.of.span, `${textOf(value.of)} is not data.`);
      return null;
    }
    const { keys, fields } = data.declaration;
    if (keys.length === 0) {
      this._report(value.of.span, `${data.fullName} has no key.`);
      return null;
    }
    if (keys.length !== given.length) {
      this._report(value.span, `${data.fullName} needs ${keys.map((key) => key.text).join(", ")} between the brackets.`);
      return null;
    }
    keys.forEach((name, i) => {
      const field = fields.find((f) => f.name.text === name.text)!;
      const key = given[i];
      if (key != null && !this._shapes.agree(this._text(key), this._text({ type: field.type, scope: data.scope }))) {
        this._report(value.keys[i]!.span, `${textOf(value.keys[i]!)} does not have the type of the key ${name.text}.`);
      }
    });
    return { type: { kind: "optional", of: { kind: "named", path: pathOf(value.of)! } }, scope: terms.scope };
  }

  private _call(value: Extract<Value, { kind: "call" }>, terms: Terms): Typed | null {
    const found = this._names.resolve(value.function, terms.scope);
    const inputs = value.inputs.map((input) => this.typeOf(input, terms));
    if (found.kind !== "found" || found.symbol.kind !== "function" || found.symbol.declaration.kind !== "function") {
      if (found.kind !== "found" || found.symbol.kind !== "unknown") {
        this._report(value.function.span, `${textOf(value)} is not a call to a function. A condition can call only functions.`);
      }
      return null;
    }
    const { signature } = found.symbol.declaration;
    const { scope } = found.symbol;
    if (signature.inputs.length !== inputs.length) {
      this._report(value.span, `${found.symbol.fullName} needs ${signature.inputs.length} inputs.`);
    } else {
      signature.inputs.forEach((expected, i) => {
        const input = inputs[i];
        if (input != null && !this._agree(input, { type: expected.type, scope })) {
          this._report(value.inputs[i]!.span, `${textOf(value.inputs[i]!)} does not have the type of ${expected.name.text}.`);
        }
      });
    }
    return signature.result && { type: signature.result, scope };
  }

  private _checkComparison(condition: Extract<Condition, { kind: "comparison" }>, terms: Terms): void {
    const left = this.typeOf(condition.left, terms);
    const right = this.typeOf(condition.right, terms);
    if (left == null || right == null) return;
    if (!this._agree(left, right)) {
      this._report(condition.span, `${textOf(condition.left)} and ${textOf(condition.right)} have different types.`);
      return;
    }
    const text = this._comparable(left);
    if (text != null && !["==", "!="].includes(condition.operator) && !ORDERED.has(text)) {
      this._report(condition.span, `${textOf(condition.left)} has no order. Use == or !=.`);
    }
  }

  private _kindList(typed: Typed, first: string): Pick<KindTest, "group" | "all" | "data"> | null {
    if (PRESENCE.includes(first)) {
      return typed.type.kind === "optional" ? { group: "presence", all: PRESENCE, data: null } : null;
    }
    const type = required(typed.type);
    if (first === "empty") {
      const text = this._comparable(typed);
      const canBeEmpty = type.kind === "repeated" || text === "string" || text === "bytes";
      return canBeEmpty ? { group: "content", all: CONTENT, data: null } : null;
    }
    const symbol = this._dataOf(typed);
    if (symbol?.declaration.kind === "enum") {
      return { group: "kind", all: symbol.declaration.values.map((v) => v.text), data: symbol };
    }
    if (symbol?.declaration.kind === "data" && symbol.declaration.states.length > 0) {
      return { group: "kind", all: symbol.declaration.states.map((s) => s.name.text), data: symbol };
    }
    return null;
  }

  private _agree(first: Typed, second: Typed): boolean {
    return this._shapes.agree(this._comparable(first), this._comparable(second));
  }

  /** The text of a type. All numbers compare with each other, and an optional value with its type. */
  private _comparable({ type, scope }: Typed): string | null {
    const text = this._text({ type: required(type), scope });
    return text != null && NUMBERS.has(text) ? "number" : text;
  }

  private _text({ type, scope }: Typed): string | null {
    return this._shapes.type(type, scope);
  }

  private _dataOf({ type, scope }: Typed): DeclaredSymbol | null {
    const inner = required(type);
    return inner.kind === "named" ? this._find(inner.path, scope) : null;
  }

  private _declared(value: Value, terms: Terms): DeclaredSymbol | null {
    const path = pathOf(value);
    return path && this._find(path, terms.scope);
  }

  private _find(path: Path, scope: Scope): DeclaredSymbol | null {
    const found = this._names.resolve(path, scope);
    if (found.kind !== "found" || found.symbol.kind === "unknown" || found.symbol.kind === "builtin") return null;
    return found.symbol;
  }
}

/** The conditions that are all true when this condition is true. */
export function conjuncts(condition: Condition): Condition[] {
  return condition.kind === "and" ? [...conjuncts(condition.left), ...conjuncts(condition.right)] : [condition];
}

export function textOf(value: Value): string {
  switch (value.kind) {
    case "name":
      return value.name.text;
    case "member":
      return `${textOf(value.of)}.${value.name.text}`;
    case "lookup":
      return `${textOf(value.of)}[${value.keys.map(textOf).join(", ")}]`;
    case "call":
      return `${value.function.segments.map((s) => s.text).join(".")}(${value.inputs.map(textOf).join(", ")})`;
    case "literal":
      return value.literal.text;
  }
}

/** The first name in a value: `result` in `result.id`. */
export function rootOf(value: Value): string | null {
  if (value.kind === "member") return rootOf(value.of);
  return value.kind === "name" ? value.name.text : null;
}

function startsWithTerm(value: Value, terms: Terms): boolean {
  if (value.kind === "member") return startsWithTerm(value.of, terms);
  return value.kind !== "name" || terms.names.has(value.name.text);
}

function pathOf(value: Value): Path | null {
  if (value.kind === "name") return { segments: [value.name], span: value.span };
  if (value.kind !== "member") return null;
  const owner = pathOf(value.of);
  return owner && { segments: [...owner.segments, value.name], span: value.span };
}

function required(type: TypeExpression): TypeExpression {
  return type.kind === "optional" ? required(type.of) : type;
}

function builtin(text: string, span: Span, scope: Scope): Typed {
  return { type: { kind: "named", path: { segments: [{ text, span }], span } }, scope };
}
