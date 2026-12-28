import type { Node } from "clarity-pattern-parser";
import type {
  Condition,
  Contract,
  Declaration,
  DeclarationBody,
  EmbedId,
  Field,
  Import,
  Literal,
  Name,
  Path,
  PortShape,
  Promise,
  SettingValue,
  Signature,
  Span,
  State,
  SystemFile,
  TypeExpression,
  Value,
  Wire,
} from "./model";

/** Makes the model of a file from its syntax tree. */
export function readFile(tree: Node): SystemFile {
  const imports: Import[] = [];
  const declarations: Declaration[] = [];
  for (const line of lines(tree, "declaration-lines")) {
    const node = content(line);
    if (node.name === "import-file") imports.push(readImport(node));
    else declarations.push(readDeclaration(line));
  }
  return { imports, declarations };
}

// ─── Tree helpers ───────────────────────────────────────────

const SILENT = new Set(["ws", "space", "docs", "trailing-doc", "key", "end", "external", "internal"]);

/** The children that have a meaning, in the order of the grammar. */
function parts(node: Node): Node[] {
  return node.children.filter((child) => !SILENT.has(child.name));
}

function part(node: Node, index: number): Node {
  const found = parts(node)[index];
  if (found == null) throw new Error(`The grammar changed: ${node.name} has no part ${index}.`);
  return found;
}

function child(node: Node, name: string): Node | undefined {
  return node.children.find((c) => c.name === name);
}

/** The lines in a list. A line is a statement and its documentation. */
function lines(node: Node | undefined, listName: string): Node[] {
  const list = node && child(node, listName);
  return list == null ? [] : parts(list);
}

function content(line: Node): Node {
  return part(line, 0);
}

function documentation(line: Node): string {
  return line.children
    .filter((c) => c.name === "docs" || c.name === "trailing-doc")
    .flatMap((c) => c.findAll((n) => n.name === "doc"))
    .map((doc) => doc.value.slice(3).trim())
    .join("\n");
}

function span(node: Node): Span {
  return { start: node.startIndex, end: node.endIndex };
}

function name(node: Node): Name {
  return { text: node.value, span: span(node) };
}

// ─── Names and types ────────────────────────────────────────

function readPath(node: Node): Path {
  return { segments: readSegments(node), span: span(node) };
}

function readSegments(node: Node): Name[] {
  if (node.name !== "member") return [name(node)];
  return [...readSegments(part(node, 0)), name(part(node, 2))];
}

function readType(node: Node): TypeExpression {
  switch (node.name) {
    case "repeated-type":
      return { kind: "repeated", of: readType(part(node, 1)) };
    case "optional-type":
      return { kind: "optional", of: readType(part(node, 1)) };
    case "lambda-type": {
      const inputs = child(node, "lambda-params");
      return {
        kind: "lambda",
        inputs: named(inputs, "lambda-param").map((input) => readType(part(input, 0))),
        result: readResult(node),
      };
    }
    default:
      return { kind: "named", path: readPath(node) };
  }
}

function named(node: Node | undefined, childName: string): Node[] {
  return node?.children.filter((c) => c.name === childName) ?? [];
}

/** The items in a list with dividers. */
function listed(node: Node | undefined): Node[] {
  return node == null ? [] : parts(node).filter((item) => item.name !== "comma");
}

function readResult(node: Node): TypeExpression | null {
  const returns = child(node, "returns");
  return returns == null ? null : readType(part(returns, 2));
}

function readField(node: Node): Field {
  return { type: readType(part(node, 0)), name: name(part(node, 1)) };
}

function readFields(block: Node): Field[] {
  return named(child(block, "field-lines"), "field-line").map(readField);
}

function readSignature(node: Node): Signature {
  const result = child(node, "result-part");
  const fails = child(node, "failure-part");
  return {
    inputs: named(child(node, "params"), "param").map(readField),
    result: result == null ? null : readResult(result),
    failures: fails == null ? [] : listed(part(part(fails, 0), 2)).map(readPath),
  };
}

function readWire(node: Node): Wire {
  return { port: readPath(part(node, 0)), filler: readPath(part(node, 2)) };
}

function readSetting(node: Node): SettingValue {
  return { setting: readPath(part(node, 0)), value: readLiteral(part(node, 2)) };
}

/** Divides the lines with `=` into connections and values. */
function readWires(members: Node[]): { wires: Wire[]; settings: SettingValue[] } {
  return {
    wires: members.filter((m) => m.name === "wire").map(readWire),
    settings: members.filter((m) => m.name === "value-wire").map(readSetting),
  };
}

function readLiteral(node: Node): Literal {
  const kind = node.name === "number" ? "number" : node.name.endsWith("string") ? "string" : "boolean";
  return { kind, text: node.value, span: span(node) };
}

// ─── Conditions ─────────────────────────────────────────────

function readValue(node: Node): Value {
  const at = span(node);
  switch (node.name) {
    case "word":
      return { kind: "name", name: name(node), span: at };
    case "value-member":
      return { kind: "member", of: readValue(part(node, 0)), name: name(part(node, 2)), span: at };
    case "lookup":
      return { kind: "lookup", of: readValue(part(node, 0)), keys: listed(child(part(node, 1), "arguments")).map(readValue), span: at };
    case "call":
      return {
        kind: "call",
        function: readPath(part(node, 0)),
        inputs: listed(child(node, "arguments")).map(readValue),
        span: at,
      };
    default:
      return { kind: "literal", literal: readLiteral(node), span: at };
  }
}

function readCondition(node: Node): Condition {
  const at = span(node);
  switch (node.name) {
    case "group":
      return readCondition(part(node, 1));
    case "kind-test":
      return {
        kind: "is",
        value: readValue(part(node, 0)),
        negated: child(node, "negation") != null,
        kinds: named(child(node, "kinds"), "identifier").map(name),
        span: at,
      };
    case "comparison":
      return {
        kind: "comparison",
        left: readValue(part(node, 0)),
        operator: part(node, 1).value,
        right: readValue(part(node, 2)),
        span: at,
      };
    case "not-condition":
      return { kind: "not", of: readCondition(part(node, 1)), span: at };
    case "and-condition":
      return { kind: "and", left: readCondition(part(node, 0)), right: readCondition(part(node, 2)), span: at };
    case "or-condition":
      return { kind: "or", left: readCondition(part(node, 0)), right: readCondition(part(node, 2)), span: at };
    case "implies-condition":
      return { kind: "implies", left: readCondition(part(node, 0)), right: readCondition(part(node, 2)), span: at };
    default:
      return { kind: "value", value: readValue(node), span: at };
  }
}

function readState(line: Node): State {
  const node = content(line);
  return {
    name: name(part(node, 1)),
    doc: documentation(line),
    conditions: lines(node, "state-lines").map((condition) => readCondition(part(condition, 0))),
  };
}

function readContract(node: Node): Contract {
  const clauses = lines(child(node, "contract"), "clause-lines").map(content);
  return {
    refusals: clauses
      .filter((clause) => clause.name === "refuse")
      .map((clause) => ({ failure: readPath(part(clause, 1)), when: readCondition(part(clause, 3)) })),
    guarantees: clauses
      .filter((clause) => clause.name === "ensure")
      .map((clause) => {
        const after = child(clause, "after");
        return { ...readPromise(clause), after: after == null ? null : readPath(part(after, 1)) };
      }),
    progress: clauses.filter((clause) => clause.name === "during").map(readPromise),
    uses: clauses.filter((clause) => clause.name === "uses").map((clause) => readPath(part(clause, 1))),
    sends: clauses.filter((clause) => clause.name === "sends").map((clause) => readPath(part(clause, 1))),
  };
}

function readPromise(clause: Node): Promise {
  const when = child(clause, "only-when");
  return { condition: readCondition(part(clause, 1)), when: when == null ? null : readCondition(part(when, 1)) };
}

// ─── Declarations ───────────────────────────────────────────

function readImport(node: Node): Import {
  const names = named(child(part(node, 1), "import-names"), "identifier").map(name);
  const from = part(node, 3);
  return { names, from: { text: from.value.slice(1, -1), span: span(from) } };
}

/** In these declarations, the type comes before the name. */
const TYPE_FIRST = new Set(["const", "setting", "signal", "embed", "shared-port"]);

function readDeclaration(line: Node): Declaration {
  const node = content(line);
  const nameNode = part(node, TYPE_FIRST.has(node.name) ? 2 : 1);
  return { name: name(nameNode), doc: documentation(line), span: span(node), internal: child(node, "internal") != null, ...readBody(node) };
}

function readBody(node: Node): DeclarationBody {
  const kind = node.name;
  switch (kind) {
    case "scalar":
      return { kind };
    case "data": {
      const members = lines(part(node, 2), "data-lines");
      const fields = members.filter((line) => line.name === "field-line");
      const rules = members.filter((line) => line.name !== "field-line");
      return {
        kind,
        fields: fields.map(readField),
        keys: fields.filter((line) => child(line, "key") != null).map((line) => readField(line).name),
        invariants: rules.map(content).filter((r) => r.name === "invariant").map((r) => readCondition(part(r, 1))),
        states: rules.filter((line) => content(line).name === "state").map(readState),
      };
    }
    case "oneof":
    case "event":
      return { kind, fields: readFields(part(node, 2)) };
    case "enum": {
      const values = named(child(part(node, 2), "enum-values"), "enum-value");
      return { kind, values: values.map((v) => name(part(v, 0))) };
    }
    case "const":
    case "setting":
      return {
        kind,
        type: readType(part(node, 1)),
        value: readLiteral(part(node, 4)),
      };
    case "lambda":
    case "function":
      return { kind, signature: readSignature(part(node, 2)) };
    case "action":
    case "tool":
    case "endpoint":
      return { kind, signature: readSignature(part(node, 2)), contract: readContract(node) };
    case "signal":
      return { kind, type: readType(part(node, 1)), starts: readStarts(node) };
    case "port":
      return { kind, shape: readPortShape(part(node, 2)) };
    case "shared-port":
      return { kind: "port", shape: { kind: "shared", port: readPath(part(node, 1)) } };
    case "embed":
      return {
        kind,
        type: readType(part(node, 1)),
        by: embedId(node),
        ...readWires(lines(child(node, "wire-block"), "wire-lines").map(content)),
      };
    case "system":
      return readSystem(node);
    case "agent": {
      const members = lines(part(node, 2), "agent-lines");
      return {
        kind,
        instructions: members.map(content).filter((m) => m.name === "instructions").map((m) => readPath(part(m, 1))),
        tools: members.filter((m) => content(m).name === "tool").map(readDeclaration),
      };
    }
    case "api":
      return { kind, endpoints: lines(part(node, 2), "endpoint-lines").map(readDeclaration) };
    case "adapter": {
      const members = lines(child(node, "adapter-block"), "adapter-lines").map(content);
      return {
        kind,
        port: readPath(part(node, 3)),
        uses: members.filter((m) => m.name === "uses").map((m) => readPath(part(m, 1))),
      };
    }
    case "assembly": {
      const members = lines(part(node, 2), "assembly-lines").map(content);
      return {
        kind,
        runs: members.filter((m) => m.name === "run").map((m) => readPath(part(m, 1))),
        ...readWires(members),
      };
    }
    default:
      throw new Error(`The grammar changed: ${kind} is not a known declaration.`);
  }
}

function embedId(node: Node): EmbedId | null {
  const id = child(node, "embed-id");
  if (id == null) return null;
  const failure = child(id, "id-failure");
  return { type: readType(part(id, 1)), missing: failure == null ? null : readPath(part(failure, 1)) };
}

function readStarts(node: Node): Condition | null {
  const starts = child(node, "starts");
  if (starts == null) return null;
  const signal = name(part(node, 2));
  const value: Value = { kind: "name", name: signal, span: signal.span };
  const first = part(starts, 1);
  const at = span(first);
  if (first.name === "identifier" && !["true", "false"].includes(first.value)) {
    return { kind: "is", value, negated: false, kinds: [name(first)], span: at };
  }
  return { kind: "comparison", operator: "==", left: value, right: { kind: "literal", literal: readLiteral(first), span: at }, span: at };
}

function readPortShape(node: Node): PortShape {
  return node.name === "port-call"
    ? { kind: "call", signature: readSignature(part(node, 0)), contract: readContract(node) }
    : { kind: "members", members: lines(node, "port-lines").map(readDeclaration) };
}

const WIRING = new Set(["expose", "reaction"]);

function readSystem(node: Node): DeclarationBody {
  const lineNodes = lines(part(node, 2), "system-lines");
  const members = lineNodes.map(content);
  return {
    kind: "system",
    external: child(node, "external") != null,
    members: lineNodes.filter((line) => !WIRING.has(content(line).name)).map(readDeclaration),
    exposures: members.filter((m) => m.name === "expose").map((m) => readPath(part(m, 1))),
    reactions: members
      .filter((m) => m.name === "reaction")
      .map((m) => ({ event: readPath(part(m, 1)), action: readPath(part(m, 3)) })),
  };
}
