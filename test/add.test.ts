import { describe, expect, it } from "vitest";
import { type AddableKind, addableKinds, addDeclaration } from "../src/add";
import { open } from "../src/check";
import { hiveCells, symbolAt } from "../src/map";

function add(text: string, owner: string | null, kind: AddableKind) {
  const { names } = open(new Map([["a.system", text]]));
  return addDeclaration(text, owner == null ? null : symbolAt(names, [`a.system:${owner}`]), kind);
}

const PLACES = { S: "system S {}", G: "agent G {}", P: "api P {}" };

describe("each kind", () => {
  const cases = Object.entries(PLACES).flatMap(([owner, text]) => {
    const { names } = open(new Map([["a.system", text]]));
    return addableKinds(symbolAt(names, [`a.system:${owner}`])).map((kind) => [kind, owner, text] as const);
  });

  it.each(cases)("adds a correct %s to %s", (kind, owner, text) => {
    const added = add(text, owner, kind);
    const { names, problems } = open(new Map([["a.system", added.text]]));
    // An embed needs the name of a system, and only the person knows it.
    expect(problems.map((problem) => problem.message)).toEqual(kind === "embed" ? ["There is no SystemName here."] : []);
    const cells = hiveCells(names, symbolAt(names, [`a.system:${owner}`])!);
    expect(cells.map((cell) => [cell.kind, cell.name])).toEqual([[kind, added.name]]);
  });

  it.each(addableKinds(null))("adds a correct %s to an empty file", (kind) => {
    const added = add("", null, kind);
    expect(open(new Map([["a.system", added.text]])).problems).toEqual([]);
    expect(added.text.slice(added.first.start, added.first.end)).toBe(added.name);
  });
});

it("puts a declaration after the last one of its kind, and after its comment", () => {
  const text = "system S {\n  action Go(); // Moves.\n\n  port P();\n}\n";
  const added = add(text, "S", "action");
  expect(added.text).toBe("system S {\n  action Go(); // Moves.\n  action NewAction();\n\n  port P();\n}\n");
  expect(added.text.slice(added.first.start, added.first.end)).toBe("NewAction");
});

it("puts the first one of a kind at the end of the block", () => {
  expect(add("system S {\n  action Go();\n}\n\nsystem T {}\n", "S", "data").text).toBe(
    "system S {\n  action Go();\n\n  data NewData {\n  }\n}\n\nsystem T {}\n",
  );
});

it("adds to a block on one line", () => {
  expect(add("system S { action Go(); }", "S", "port").text).toBe("system S { action Go();\n\n  port NewPort();\n}");
});

it("uses a name that is free", () => {
  const once = add("system S {}", "S", "action").text;
  expect(add(once, "S", "action").name).toBe("NewAction2");
});

it("selects the type of an embedded system", () => {
  const { text, first } = add("system S {}", "S", "embed");
  expect(text.slice(first.start, first.end)).toBe("SystemName");
});
