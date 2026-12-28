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
    system S { signal Doc doc; signal optional Doc draft; action Go${signature} { ${clauses} } }`]]));
  expect(problems.filter((problem) => problem.severity === "error")).toEqual([]);
  return movesOf(names, symbolAt(names, ["a.system:Doc"])!).map(
    ({ from, to, failure, part }) =>
      `${part === "all" ? "" : `${part}: `}${from ?? "new"} > ${to}${failure == null ? "" : ` after ${failure}`}`,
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
    ["a change that occurs only from one state", "(string id)", "ensure Doc[id] is Done when Doc[id] is Open;", ["Open > Done"]],
    ["a different end for each start", "(string id)",
      "ensure Doc[id] is Done when Doc[id] is Open; ensure Doc[id] is Open when Doc[id] is Done;", ["Open > Done", "Done > Open"]],
    ["a `when` that also depends on an input", "(string id, bool now)",
      "ensure Doc[id] is Done when Doc[id] is Open and now;", ["Open > Done"]],
    ["a `when` with `or` and `not`", "(string id)",
      "ensure Doc[id] is Gone when Doc[id] is Open or not (Doc[id] is missing or Doc[id] is Open | Gone);", ["Open > Gone", "Done > Gone"]],
    ["data that is made only when it is missing", "(string id)", "ensure Doc[id] is Open when Doc[id] is missing;", ["new > Open"]],
    ["a failure that changes data from one state", "(string id) fails (No)",
      "ensure Doc[id] is Gone when Doc[id] is Open after No;", ["Open > Gone after No"]],
    ["a signal, which is never missing", "()", "ensure doc is Done when doc is not Done;", ["Open > Done", "Gone > Done"]],
    ["a refusal that reads a signal", "() fails (No)", "refuse No when doc is not Open; ensure doc is Done;", ["Open > Done"]],
    ["an optional signal, which can be missing", "()", "ensure draft is Open when draft is missing;", ["new > Open"]],
    ["an input that hides a signal", "(Doc doc)", "ensure doc is Done;", []],
    ["a state while the action works", "() fails (No)",
      "refuse No when doc is not Open; during doc is Gone; ensure doc is Done; ensure doc is Open after No;",
      ["start: Open > Gone", "end: Gone > Done", "end: Gone > Open after No"]],
    ["a state while the action works, and then the state before it", "() fails (No)",
      "refuse No when doc is not Open; during doc is Gone;", ["start: Open > Gone", "end: Gone > Open"]],
    ["a state that the action can miss", "(bool slow) fails (No)",
      "refuse No when doc is not Open; during doc is Gone when slow; ensure doc is Done;",
      ["start: Open > Gone", "end: Gone > Done", "Open > Done"]],
    ["a value that comes from an input", "(Doc next) fails (No)",
      "refuse No when doc is not Open; ensure doc == next;", ["Open > Open", "Open > Done", "Open > Gone"]],
    ["a value from an input whose state a different clause names", "(string id, Doc next) fails (No)",
      "refuse No when Doc[id] is not Open; ensure Doc[id] == next; ensure Doc[id] is Done;", ["Open > Done"]],
    ["the stored result, which has no named state", "() returns (Doc)", "ensure Doc[result.id] == result;", []],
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

describe("the values of an enum", () => {
  const diagram = (system: string) => {
    const { names, problems } = open(new Map([["a.system", `enum Door { OPEN, CLOSED, LOCKED } system S { ${system} }`]]));
    const { states, moves: found } = dataDiagram(names, symbolAt(names, ["a.system:Door"])!);
    return {
      states,
      moves: found.map(({ from, to, action }) => `${from ?? "new"} > ${to} ${action.name}`),
      problems: problems.map(({ code, message }) => `${code}: ${message}`),
    };
  };

  it("are the states of a signal, from its first value", () => {
    expect(diagram(`signal Door door starts OPEN;
      action Close() { ensure door is CLOSED when door is OPEN; }
      action Lock() { ensure door is LOCKED when door is CLOSED; }`)).toEqual({
      states: ["OPEN", "CLOSED", "LOCKED"],
      moves: ["new > OPEN door", "OPEN > CLOSED Close", "CLOSED > LOCKED Lock"],
      problems: [],
    });
  });

  it("have a warning when a signal has a first value but never gets to them", () => {
    expect(diagram("signal Door door starts OPEN; action Close() { ensure door is CLOSED; }").problems).toEqual([
      "unmade-state: No action makes Door LOCKED.",
    ]);
  });

  it.each([
    ["the result of an action", "action Look() returns (Door) { ensure result is OPEN; }"],
    ["a field", "data House { key string id; Door door; } action Go(string id) { ensure House[id].door is OPEN; }"],
  ])("are not states when they are only %s", (_, system) => {
    expect(diagram(system)).toEqual({ states: [], moves: [], problems: [] });
  });
});
