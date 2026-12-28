import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { check } from "../src/check";

function found(sources: Record<string, string>): string[] {
  return check(new Map(Object.entries(sources))).map((p) => `${p.file}:${p.line}:${p.column} ${p.code}`);
}

/** `^` shows where the only problem must be. The test removes it before the check. */
function expectProblem(code: string, marked: string, others: Record<string, string> = {}): void {
  const before = marked.slice(0, marked.indexOf("^")).split("\n");
  const expected = `a.system:${before.length}:${before.at(-1)!.length + 1} ${code}`;
  expect(found({ "a.system": marked.replace("^", ""), ...others })).toEqual([expected]);
}

const SHOP = `
  system Shop {
    port Pay { action Charge(int64 amount) returns (bool); }
    event Sold { string id; int64 amount; }
    action Close(string id);
  }
  adapter RealPay fulfills Shop.Pay;
`;

describe("correct files", () => {
  it("finds no problem in the examples", () => {
    const files = readdirSync("examples/billing");
    const sources = files.map((file) => [file, readFileSync(`examples/billing/${file}`, "utf8")]);
    expect(found(Object.fromEntries(sources))).toEqual([]);
  });

  it.each([
    ["an import from a different folder", {
      "a/one.system": 'import { Id } from "../b/two.system"; data A { Id id; }',
      "b/two.system": "scalar Id;",
    }],
    ["a parent port that has the same shape", {
      "a.system": `system P { port Out(int64 n) returns (bool); embed C c { In = Out; } }
        system C { port In(int64 n) returns (bool); }`,
    }],
    ["a named lambda and an unnamed lambda with the same shape", {
      "a.system": `lambda F(int64 n) returns (bool);
        system P { port Out(F f); embed C c { In = Out; } }
        system C { port In((int64) returns (bool) f); }`,
    }],
    ["a lambda that takes itself", {
      "a.system": `lambda F(F f) returns (F);
        system P { port Out(F f); embed C c { In = Out; } }
        system C { port In(F f); }`,
    }],
    ["a full embedded system that is exposed", {
      "a.system": `system P { embed C c; expose c; } system C { event E { string id; } }
        system Q { embed P p; on p.c.E do Do; action Do(string id); }`,
    }],
    ["an event with more fields than the action needs", {
      "a.system": "system P { event E { string id; int64 n; } on E do Do; action Do(string id); }",
    }],
  ])("accepts %s", (_, sources) => {
    expect(found(sources)).toEqual([]);
  });
});

describe("names", () => {
  it("reports a syntax problem one time, and not the names from that file", () => {
    expect(found({
      "a.system": 'import { Id } from "./b.system"; data A { Id id; }',
      "b.system": "scalar Id",
    })).toEqual(["b.system:1:10 syntax"]);
  });

  it.each([
    ["unknown-file", 'import { Id } from ^"./b.system"; data A { Id id; }'],
    ["unknown-name", "data A { ^Missing x; }"],
    ["unknown-name", "system S { action Go() returns (^Missing); }"],
    ["unknown-name", "function F(() returns (^Missing) f) returns (bool);"],
    ["unknown-name", "system S {} data A { S.^Missing x; }"],
    ["wrong-kind", "system S { event E {} } data A { ^S.E x; }"],
    ["duplicate-name", "scalar A; data ^A {}"],
    ["duplicate-name", "data A { string x; bool ^x; }"],
    ["duplicate-name", "enum A { X, Y, ^X }"],
    ["duplicate-name", "system P { action Go(); embed C c; expose c.^Go; } system C { action Go(); }"],
    ["private-name", "system P { embed C c; } system C { data D {} } data A { P.^c.D x; }"],
    ["wrong-value", 'const int64 N = ^"text";'],
    ["wrong-value", "const int64 N = ^1.5;"],
  ])("reports %s in %s", (code, marked) => expectProblem(code, marked));

  it("reports a name that the imported file does not have", () => {
    expectProblem("unknown-name", 'import { ^Id } from "./b.system"; data A { Id id; }', { "b.system": "scalar X;" });
  });
});

describe("reactions", () => {
  it.each([
    ["the event does not have the input", "system P { event E { string id; } on E do ^Do; action Do(string name); }"],
    ["the types are different", "system P { event E { string id; } on E do ^Do; action Do(int64 id); }"],
  ])("reports a mismatch when %s", (_, marked) => expectProblem("event-mismatch", marked));

  it("needs an event and an action", () => {
    expectProblem("wrong-kind", "system P { signal bool ready; on ^ready do Do; action Do(); }");
  });
});

describe("embedded systems", () => {
  it.each([
    ["unfilled-port", "system P { embed C ^c; } system C { port In(); }"],
    ["unknown-name", "system P { port Out(); embed C c { ^In = Out; } } system C {}"],
    ["wrong-shape", "system P { port Out(int64 n); embed C c { In = ^Out; } } system C { port In(string n); }"],
    ["wrong-shape", `system P { port Out() returns (bool); embed C c { In = ^Out; } }
      system C { port In() returns (string); }`],
    ["wrong-adapter", `system P { embed C c { In = ^Other; } } system C { port In(); }
      system D { port Out(); } adapter Other fulfills D.Out;`],
    ["duplicate-name", "system P { port Out(); embed C c { In = Out; ^In = Out; } } system C { port In(); }"],
    ["wrong-kind", "agent A {} system P { embed ^A a; }"],
    ["embed-cycle", "system P { embed ^P p; }"],
  ])("reports %s in %s", (code, marked) => expectProblem(code, marked));

  it("reports each embed in a longer cycle", () => {
    expect(found({ "a.system": "system A { embed B b; }\nsystem B { embed A a; expose a.X; }" })).toEqual([
      "a.system:1:18 embed-cycle",
      "a.system:2:18 embed-cycle",
      "a.system:2:32 unknown-name",
    ]);
  });
});

describe("agents, APIs and assemblies", () => {
  it.each([
    ["duplicate-name", "api A { endpoint Go(); endpoint ^Go(); }"],
    ["unknown-name", "api A { endpoint Go() returns (^Missing); }"],
    ["unfilled-port", `api A { endpoint Go(); endpoint Stop(); } adapter GoAdapter fulfills A.Go;
      assembly ^T { A.Go = GoAdapter; }`],
    ["wrong-value", "const int64 N = 1; agent A { instructions ^N; }"],
    ["unknown-name", "agent A { instructions ^Missing; }"],
    ["wrong-adapter", `${SHOP} agent A { tool Go(); } adapter GoAdapter fulfills A.Go;
      assembly T { Shop.Pay = ^GoAdapter; }`],
    ["unfilled-port", `${SHOP} agent A { tool Go(); tool Stop(); } adapter GoAdapter fulfills A.Go;
      assembly ^T { A.Go = GoAdapter; }`],
    ["unfilled-port", `${SHOP} agent A { tool Go(); } adapter GoAdapter fulfills A.Go { uses Shop; }
      assembly ^T { A.Go = GoAdapter; }`],
    ["wrong-kind", `system P { embed C c { In = CIn; } expose c; } system C { port In(); } adapter CIn fulfills C.In;
      assembly T { ^P.c.In = CIn; }`],
  ])("reports %s in %s", (code, marked) => expectProblem(code, marked));
});
