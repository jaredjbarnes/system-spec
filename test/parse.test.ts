import { readdirSync, readFileSync } from "node:fs";
import type { Node } from "clarity-pattern-parser";
import { describe, expect, it } from "vitest";
import { parse } from "../src/parse";

function tree(text: string): Node {
  const outcome = parse(text);
  if (outcome.kind === "syntax-failure") {
    throw new Error(`Syntax failure at ${outcome.line}:${outcome.column}`);
  }
  return outcome.tree;
}

/** Shows how a path or a type nests. */
function nesting(node: Node): string {
  const parts = node.children.filter((child) => child.name !== "ws");
  switch (node.name) {
    case "identifier":
      return node.value;
    case "member":
      return `(${nesting(parts[0]!)}.${nesting(parts[2]!)})`;
    case "list-type":
      return `[list ${nesting(parts[0]!)}]`;
    case "group-type":
      return nesting(parts[1]!);
    case "optional-type":
      return `[${parts[0]!.value} ${nesting(parts[1]!)}]`;
    case "lambda-type": {
      const params = node.find((n) => n.name === "lambda-params");
      const inputs = params?.children.filter((n) => n.name === "lambda-param") ?? [];
      const returns = node.children.find((n) => n.name === "returns")!;
      const result = returns.children.filter((n) => n.name !== "ws")[2]!;
      return `{${inputs.map((n) => nesting(n.children[0]!)).join(", ")} => ${nesting(result)}}`;
    }
    default:
      throw new Error(`Not a type: ${node.name}`);
  }
}

function typeOf(source: string): string {
  const field = tree(`data D { ${source} x; }`).find((n) => n.name === "field-line")!;
  return nesting(field.children[0]!);
}

/** The declarations of one kind. The keyword in a declaration has the same name, but no children. */
function declarations(text: string, kind: string): Node[] {
  return tree(text).findAll((n) => n.name === kind && n.hasChildren);
}

function names(text: string, kind: string): string[] {
  return declarations(text, kind).map(
    (n) => n.children.find((child) => child.name === "identifier")!.value,
  );
}

describe("examples", () => {
  for (const file of readdirSync("examples/billing")) {
    it(`parses ${file}`, () => {
      const text = readFileSync(`examples/billing/${file}`, "utf8");
      expect(tree(text).value).toBe(text);
    });
  }
});

describe("types", () => {
  it.each([
    ["Money", "Money"],
    ["Billing.Data.Invoice", "((Billing.Data).Invoice)"],
    ["Billing.Invoice[]", "[list (Billing.Invoice)]"],
    ["Money[][]", "[list [list Money]]"],
    ["optional Money[]", "[optional [list Money]]"],
    ["(optional Money)[]", "[list [optional Money]]"],
    ["(Invoice) returns (bool)[]", "[list {Invoice => bool}]"],
    ["(Invoice) returns (bool)", "{Invoice => bool}"],
    ["() returns (timestamp)", "{ => timestamp}"],
    [
      "(Billing.Invoice, optional Money limit) returns (Money[])",
      "{(Billing.Invoice), [optional Money] => [list Money]}",
    ],
    ["(A) returns ((B) returns (C))", "{A => {B => C}}"],
    ["optionally", "optionally"],
  ])("nests %s", (source, expected) => {
    expect(typeOf(source)).toBe(expected);
  });
});

describe("declarations", () => {
  it("lets a port be one call or a set of members", () => {
    const text = `system A {
      port Now() returns (timestamp);
      port Payments { action Charge(Money m); event Disputed { string id; } signal bool ready; }
    }`;
    expect(names(text, "port")).toEqual(["Now", "Payments"]);
  });

  it("exposes a part of an embedded system, or all of it", () => {
    const text = "system A { embed B b; expose b.Submit; expose b; }";
    const paths = declarations(text, "expose").map((n) => n.children[2]!.value);
    expect(paths).toEqual(["b.Submit", "b"]);
  });

  it("keeps documentation and skips plain comments", () => {
    const text = `// plain
/// First line.
/// Second line.
data A {
  B b; /// After the field.
  // plain
}`;
    const docs = tree(text)
      .findAll((n) => n.name === "doc")
      .map((n) => n.value);
    expect(docs).toEqual(["/// First line.", "/// Second line.", "/// After the field."]);
  });
});

describe("syntax failures", () => {
  // The `^` shows where the failure must be. The test removes it before the parse.
  it.each([
    ["a misspelled keyword", "system A {\n  ^actoin X();\n}"],
    ["a misspelled returns", "system A {\n  action Pay(Id id) ^return (X);\n}"],
    ["a missing semicolon", "system A {\n  signal Money total\n^}"],
    ["a field with no name", "data A { Id^; }"],
    ["a missing equals sign", "assembly T { A.B ^C; }"],
    ["a misspelled fulfills", "adapter A ^fulfils B;"],
    ["a reaction with no do", "system A {\n  on b.C ^Reopen;\n}"],
    ["a system with no end", "system A {^"],
  ])("points to %s", (_, marked) => {
    const index = marked.indexOf("^");
    const before = marked.slice(0, index).split("\n");
    expect(parse(marked.replace("^", ""))).toEqual({
      kind: "syntax-failure",
      index,
      line: before.length,
      column: before.at(-1)!.length + 1,
    });
  });
});

/** Shows how a condition nests. */
function conditionTree(node: Node): string {
  const parts = node.children.filter((child) => child.name !== "ws" && child.name !== "space");
  if (node.name === "group") return conditionTree(parts[1]!);
  if (node.name === "subscript") return conditionTree(parts[1]!);
  if (node.name === "lookup") return `(${conditionTree(parts[0]!)} at ${conditionTree(parts[1]!)})`;
  if (!node.hasChildren || node.name === "kinds" || node.name === "call") return node.value;
  return `(${parts.map(conditionTree).join(node.name === "value-member" ? "" : " ")})`;
}

describe("conditions", () => {
  it.each([
    ["not a == b", "(not (a == b))"],
    ["not a.b is C", "(not ((a.b) is C))"],
    ["a or b and c", "(a or (b and c))"],
    ["a and b or c", "((a and b) or c)"],
    ["a and b and c", "((a and b) and c)"],
    ["a implies b implies c", "(a implies (b implies c))"],
    ["a implies b or c implies d", "(a implies ((b or c) implies d))"],
    ["(a or b) and c", "((a or b) and c)"],
    ["not (a or b) and c", "((not (a or b)) and c)"],
    ["S.Invoice[a.id].total == n", "((((S.Invoice) at (a.id)).total) == n)"],
    ["Invoice[id] is Draft | Void", "((Invoice at id) is Draft | Void)"],
    ["notable and island", "(notable and island)"],
    ["S.IsOpen(a, b) and c", "(S.IsOpen(a, b) and c)"],
  ])("nests %s", (source, expected) => {
    const rule = declarations(`data D { invariant ${source}; }`, "invariant")[0]!;
    expect(conditionTree(rule.children.filter((n) => n.name !== "ws")[1]!)).toBe(expected);
  });

  it.each(["is Paid", "a == b == c", "a and", "a is", "not"])("refuses %s", (source) => {
    expect(parse(`data D { invariant ${source}; }`).kind).toBe("syntax-failure");
  });
});
