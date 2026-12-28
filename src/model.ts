// The model of one file. It holds names as they are written. `NameTable` finds what they mean.

export interface Span {
  start: number;
  end: number;
}

export interface Name {
  text: string;
  span: Span;
}

export interface Path {
  segments: Name[];
  span: Span;
}

export type TypeExpression =
  | { kind: "named"; path: Path }
  | { kind: "repeated"; of: TypeExpression }
  | { kind: "optional"; of: TypeExpression }
  | { kind: "lambda"; inputs: TypeExpression[]; result: TypeExpression | null };

export interface Field {
  name: Name;
  type: TypeExpression;
}

export interface Signature {
  inputs: Field[];
  result: TypeExpression | null;
  /** The failures that a caller must handle. Each one is data. */
  failures: Path[];
}

export type Value = { span: Span } & (
  | { kind: "name"; name: Name }
  | { kind: "member"; of: Value; name: Name }
  /** The stored data with a key: `Invoice[id]`, or `Line[invoice, number]`. */
  | { kind: "lookup"; of: Value; keys: Value[] }
  | { kind: "call"; function: Path; inputs: Value[] }
  | { kind: "literal"; literal: Literal }
);

export type Condition = { span: Span } & (
  | { kind: "is"; value: Value; negated: boolean; kinds: Name[] }
  | { kind: "comparison"; operator: string; left: Value; right: Value }
  | { kind: "not"; of: Condition }
  | { kind: "and" | "or" | "implies"; left: Condition; right: Condition }
  | { kind: "value"; value: Value }
);

/** A set of values that go together. All the conditions are true at the same time. */
export interface State {
  name: Name;
  doc: string;
  conditions: Condition[];
}

/** A promise with no `when` applies to each call. */
export interface Promise {
  condition: Condition;
  /** A test of the values before the call. If it is false, the call does not make this promise. */
  when: Condition | null;
}

/** What a call promises. A refusal occurs before the call changes data or sends an event. */
export interface Contract {
  refusals: { failure: Path; when: Condition }[];
  /** `after` is null when the condition is true after success. */
  guarantees: (Promise & { after: Path | null })[];
  /** What is true while the call works. */
  progress: Promise[];
  /** The ports and actions that an action can call. The order has no meaning. */
  uses: Path[];
  /** The events that an action can send. */
  sends: Path[];
}

export interface Wire {
  port: Path;
  filler: Path;
}

/** A value for a setting, from an assembly or from the parent of an embedded system. */
export interface SettingValue {
  setting: Path;
  value: Literal;
}

export interface Reaction {
  event: Path;
  action: Path;
}

export interface Literal {
  kind: "string" | "number" | "boolean";
  text: string;
  span: Span;
}

interface Declared {
  name: Name;
  /** The text of the `///` comments. */
  doc: string;
  span: Span;
  /** True for an action, an event or a signal that only its own system can use. */
  internal: boolean;
}

export type Declaration = Declared & DeclarationBody;

export type DeclarationBody =
  | { kind: "scalar" }
  | { kind: "data"; fields: Field[]; keys: Name[]; invariants: Condition[]; states: State[] }
  | { kind: "oneof" | "event"; fields: Field[] }
  | { kind: "enum"; values: Name[] }
  /** An assembly or a parent can change the value of a setting. */
  | { kind: "const" | "setting"; type: TypeExpression; value: Literal }
  | { kind: "lambda" | "function"; signature: Signature }
  | { kind: "action" | "tool" | "endpoint"; signature: Signature; contract: Contract }
  /** `starts` tests the first value, for example `floor is Free` or `count == 0`. It is null when the author gives no first value. */
  | { kind: "signal"; type: TypeExpression; starts: Condition | null }
  | { kind: "port"; shape: PortShape }
  /** `by` is for a `repeated` embed. It tells how to find one of the systems. */
  | { kind: "embed"; type: TypeExpression; by: EmbedId | null; wires: Wire[]; settings: SettingValue[] }
  | {
      kind: "system";
      external: boolean;
      members: Declaration[];
      exposures: Path[];
      reactions: Reaction[];
    }
  | { kind: "agent"; instructions: Path[]; tools: Declaration[] }
  | { kind: "api"; endpoints: Declaration[] }
  | { kind: "adapter"; port: Path; uses: Path[] }
  | { kind: "assembly"; runs: Path[]; wires: Wire[]; settings: SettingValue[] };

export interface EmbedId {
  type: TypeExpression;
  /** The failure of a call with an id that no system has. */
  missing: Path | null;
}

export type PortShape =
  | { kind: "call"; signature: Signature; contract: Contract }
  | { kind: "members"; members: Declaration[] }
  /** The shape is in a port that a file declares. */
  | { kind: "shared"; port: Path };

export type DeclarationOf<K extends Declaration["kind"]> = Extract<Declaration, { kind: K }>;

export interface Import {
  names: Name[];
  from: Name;
}

export interface SystemFile {
  imports: Import[];
  declarations: Declaration[];
}
