import { describe, expect, it } from "vitest";
import { open } from "../src/check";
import { dataDiagram } from "../src/data";
import { symbolAt } from "../src/map";
import { movesOf } from "../src/states";

/** The moves that one action gives to `Doc`, as text. */
function moves(signature: string, clauses: string): string[] {
  const { names, problems } = open(new Map([["a.system", `
    enum Status { OPEN, DONE, GONE }
    data No {}
    data Doc { key string id; Status status;
      state Open { status is OPEN; } state Done { status is DONE; } state Gone { status is GONE; } }
    system S { action Go${signature} { ${clauses} } }`]]));
  expect(problems.filter((problem) => problem.severity === "error")).toEqual([]);
  return movesOf(names, symbolAt(names, ["a.system:Doc"])!).map(
    ({ from, to, failure }) => `${from ?? "new"} > ${to}${failure == null ? "" : ` after ${failure}`}`,
  );
}

describe("moves", () => {
  it.each([
    ["the states that no refusal removes", "(string id) fails (No)",
      "refuse No when Doc[id] is missing; refuse No when Doc[id] is Done | Gone; ensure Doc[id] is Done;", ["Open > Done"]],
    ["a refusal of all other states", "(string id) fails (No)",
      "refuse No when Doc[id] is not Done; ensure Doc[id] is Open;", ["Done > Open"]],
    ["a refusal with two causes", "(string id) fails (No)",
      "refuse No when Doc[id] is missing or Doc[id] is Done | Gone; ensure Doc[id] is Done;", ["Open > Done"]],
    ["a refusal that depends on more than the state", "(string id, int64 n) fails (No)",
      "refuse No when Doc[id] is not Open; refuse No when Doc[id] is Open and n == 1; ensure Doc[id] is Done;", ["Open > Done"]],
    ["data that the action makes", "() returns (Doc)", "ensure result is Open;", ["new > Open"]],
    ["data that the action makes and stores", "() returns (Doc)", "ensure Doc[result.id] is Open;", ["new > Open"]],
    ["data that the action makes with a known key", "(string id) fails (No)",
      "refuse No when Doc[id] is present; ensure Doc[id] is Open;", ["new > Open"]],
    ["the result of a change to stored data", "(string id) returns (Doc) fails (No)",
      "refuse No when Doc[id] is not Open; ensure Doc[id] is Done; ensure result is Done;", ["Open > Done"]],
    ["a failure that changes data", "(string id) fails (No)",
      "refuse No when Doc[id] is not Open; ensure Doc[id] is Done; ensure Doc[id] is Gone after No;",
      ["Open > Done", "Open > Gone after No"]],
    ["no state", "(string id)", "ensure Doc[id] is present;", []],
  ])("finds %s", (_, signature, clauses, expected) => {
    expect(moves(signature, clauses)).toEqual(expected);
  });
});

it("finds the fields of data and the data around it", () => {
  const { names } = open(new Map([
    ["a.system", `import { Id } from "./b.system"; system S { data Line { Id of; } data Doc { key Id id; repeated Line lines; Kind kind; }
      enum Kind { A, B } }`],
    ["b.system", "data Id { string text; }"],
  ]));
  const diagram = (address: string[]) => dataDiagram(names, symbolAt(names, address)!);
  expect(diagram(["a.system:S", "Doc"]).rows).toEqual([
    { name: "id", type: "Id", key: true, links: [{ name: "Id", kind: "data", address: ["b.system:Id"] }] },
    { name: "lines", type: "repeated Line", key: false, links: [{ name: "Line", kind: "data", address: ["a.system:S", "Line"] }] },
    { name: "kind", type: "Kind", key: false, links: [{ name: "Kind", kind: "enum", address: ["a.system:S", "Kind"] }] },
  ]);
  expect(diagram(["b.system:Id"]).usedBy.map((link) => link.address)).toEqual([["a.system:S", "Line"], ["a.system:S", "Doc"]]);
  expect(diagram(["a.system:S", "Kind"]).rows.map((row) => row.name)).toEqual(["A", "B"]);
});
