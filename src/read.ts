import type { Node } from "clarity-pattern-parser";
import type {
  Declaration,
  DeclarationBody,
  Field,
  Import,
  Literal,
  Name,
  Path,
  PortShape,
  Signature,
  Span,
  SystemFile,
  TypeExpression,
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

const SILENT = new Set(["ws", "docs", "trailing-doc", "key", "end", "external"]);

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
  return { inputs: named(child(node, "params"), "param").map(readField), result: readResult(node) };
}

function readWires(node: Node | undefined): Wire[] {
  return lines(node, "wire-lines").map(content).map((wire) => ({
    port: readPath(part(wire, 0)),
    filler: readPath(part(wire, 2)),
  }));
}

function readLiteral(node: Node): Literal {
  const kind = node.name === "number" ? "number" : node.name.endsWith("string") ? "string" : "boolean";
  return { kind, text: node.value, span: span(node) };
}

// ─── Declarations ───────────────────────────────────────────

function readImport(node: Node): Import {
  const names = named(child(part(node, 1), "import-names"), "identifier").map(name);
  const from = part(node, 3);
  return { names, from: { text: from.value.slice(1, -1), span: span(from) } };
}

/** In these declarations, the type comes before the name. */
const TYPE_FIRST = new Set(["const", "signal", "embed"]);

function readDeclaration(line: Node): Declaration {
  const node = content(line);
  const nameNode = part(node, TYPE_FIRST.has(node.name) ? 2 : 1);
  return { name: name(nameNode), doc: documentation(line), span: span(node), ...readBody(node) };
}

function readBody(node: Node): DeclarationBody {
  const kind = node.name;
  switch (kind) {
    case "scalar":
      return { kind };
    case "data":
    case "oneof":
    case "event":
      return { kind, fields: readFields(part(node, 2)) };
    case "enum": {
      const values = named(child(part(node, 2), "enum-values"), "enum-value");
      return { kind, values: values.map((v) => name(part(v, 0))) };
    }
    case "const":
      return {
        kind,
        type: readType(part(node, 1)),
        value: readLiteral(part(node, 4)),
      };
    case "lambda":
    case "function":
    case "action":
    case "tool":
    case "endpoint":
      return { kind, signature: readSignature(part(node, 2)) };
    case "signal":
      return { kind, type: readType(part(node, 1)) };
    case "port":
      return { kind, shape: readPortShape(part(node, 2)) };
    case "embed":
      return {
        kind,
        type: readType(part(node, 1)),
        wires: readWires(child(node, "wire-block")),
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
    case "assembly":
      return { kind, wires: readWires(part(node, 2)) };
    default:
      throw new Error(`The grammar changed: ${kind} is not a known declaration.`);
  }
}

function readPortShape(node: Node): PortShape {
  return node.name === "port-call"
    ? { kind: "call", signature: readSignature(part(node, 0)) }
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
