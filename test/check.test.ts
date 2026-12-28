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
    ["a wire with no adapter, when the shapes are equal", {
      "a.system": `data No {} system S { action Go(int64 n) returns (bool) fails (No); }
        api A { endpoint Go(int64 n) returns (bool) fails (No); }
        assembly T { run A; A.Go = S.Go; }`,
    }],
    ["an embedded system that fills the port of a different one", {
      "a.system": `system P { embed B b; embed C c { In = b.Go; } }
        system B { action Go(); } system C { port In(); }`,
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
    ["wrong-kind", "api A {} system P { embed ^A a; }"],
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
      assembly ^T { run A; A.Go = GoAdapter; }`],
    ["wrong-value", "const int64 N = 1; agent A { instructions ^N; }"],
    ["unknown-name", "agent A { instructions ^Missing; }"],
    ["wrong-adapter", `${SHOP} agent A { tool Go(); } adapter GoAdapter fulfills A.Go;
      assembly T { run Shop; Shop.Pay = ^GoAdapter; }`],
    ["unfilled-port", `${SHOP} agent A { tool Go(); tool Stop(); } adapter GoAdapter fulfills A.Go;
      assembly ^T { run A; A.Go = GoAdapter; }`],
    ["unfilled-port", `${SHOP} agent A { tool Go(); } adapter GoAdapter fulfills A.Go { uses Shop; }
      assembly ^T { run A; A.Go = GoAdapter; }`],
    ["wrong-kind", `system P { embed C c { In = CIn; } expose c; } system C { port In(); } adapter CIn fulfills C.In;
      assembly T { ^P.c.In = CIn; }`],
  ])("reports %s in %s", (code, marked) => expectProblem(code, marked));
});

describe("run", () => {
  const TWO = `system S { port Out(); } api A { endpoint Go(); }
    adapter GoInS fulfills A.Go { uses S; } adapter Real fulfills S.Out;`;

  it("needs only the starting points", () => {
    expect(found({ "a.system": `${TWO} assembly T { run A; A.Go = GoInS; S.Out = Real; }` })).toEqual([]);
  });

  it.each([
    ["unfilled-port", `${TWO} assembly ^T { run S; }`],
    ["unfilled-port", `${TWO} assembly ^T { run A; A.Go = GoInS; }`],
    ["not-run", `${TWO} assembly T { run S; S.Out = Real; ^A.Go = GoInS; }`],
    ["wrong-kind", `${TWO} assembly T { run ^Real; }`],
    ["unfilled-port", `system S { port Out(); } system B {} system C { port In(); } system P { embed C c { In = InS; } }
      adapter InS fulfills C.In { uses S; } assembly ^T { run P; }`],
  ])("reports %s in %s", (code, marked) => expectProblem(code, marked));
});

describe("direct wires", () => {
  it.each([
    ["wrong-shape", `system S { action Go(string n); } api A { endpoint Go(int64 n); }
      assembly T { run A; A.Go = ^S.Go; }`],
    ["wrong-shape", `data No {} system S { action Go() fails (No); } api A { endpoint Go(); }
      assembly T { run A; A.Go = ^S.Go; }`],
    ["wrong-shape", `system S { action Go(); } system P { port Many { action Go(); } }
      assembly T { run P; P.Many = ^S.Go; }`],
    ["wrong-kind", "system S { action Go(); } system P { embed C c { In = ^S.Go; } } system C { port In(); }"],
  ])("reports %s in %s", (code, marked) => expectProblem(code, marked));
});

describe("functions and failures", () => {
  it.each([
    ["wrong-function", "function ^F(int64 n);"],
    ["wrong-function", "lambda ^F();"],
    ["wrong-function", "data No {} function F() returns (bool) fails (^No);"],
    ["unknown-name", "system S { action Go() fails (^No); }"],
    ["wrong-kind", "scalar No; system S { action Go() fails (^No); }"],
    ["duplicate-name", "data No {} system S { action Go() fails (No, ^No); }"],
    ["wrong-contract", "data No {} data Other {} system S { action Go() fails (No) { refuse ^Other when 1 == 1; } }"],
    ["wrong-contract", "data No {} system S { action Go() { ensure 1 == 1 after ^No; } }"],
  ])("reports %s in %s", (code, marked) => expectProblem(code, marked));
});

const DOC = `
  enum Status { OPEN, DONE }
  function Size(string text) returns (int64);
  const int64 MAX = 10;
  data No {}
`;

/** One data declaration, with an action that uses it. */
function withRule(rule: string, clause = ""): string {
  return `${DOC} data Doc { key string id; Status status; optional timestamp done_at; int64 size; string text;
    repeated string tags; ${rule} }
    system S { signal Status now; signal int64 count; action Go(string id, int64 n) returns (Doc) fails (No) { ${clause} } }`;
}

describe("conditions", () => {
  it.each([
    "size == Size(text)", "size <= MAX", "size == 1.5", "done_at is present", "tags is not empty", "text is empty",
    "status is OPEN | DONE", "status is DONE implies done_at is present", "not size == 3 and (size > 1 or size < 0)",
  ])("accepts the invariant %s", (rule) => {
    expect(found({ "a.system": withRule(`invariant ${rule};`) })).toEqual([]);
  });

  it.each([
    "size == ^Missing", "size == Size(^size)", "size == ^Size()", "size == ^S.Go(text)", "^size == text",
    "^text < text", "size is ^present", "size is ^empty", "status is ^MISSING", "status is OPEN | ^MISSING",
    "^size", "size == ^Status", "text.^length == 3",
  ])("reports the invariant %s", (rule) => expectProblem("wrong-condition", withRule(`invariant ${rule};`)));

  it.each([
    "refuse No when Doc[id] is missing;", "refuse No when Doc[id].size == n;", "ensure result.size == n;",
    "ensure Doc[result.id] == result;", "ensure Doc[id].size == n when n > 0;", "ensure Doc[id].size == n when n > 0 after No;",
    "during now is OPEN;", "during now is OPEN when count > 0;", "refuse No when now is DONE;", "ensure count == n;",
  ])("accepts the clause %s", (clause) => {
    expect(found({ "a.system": withRule("", clause) })).toEqual([]);
  });

  it.each([
    "refuse No when Doc[^n] is missing;", "refuse No when ^No[id] is missing;", "refuse No when ^id[n] is missing;",
    "refuse No when ^result.size == n;", "ensure ^result.size == n after No;", "refuse No when Doc[id] is ^Open;",
    "ensure n == 1 when ^result.size == n;", "during ^result.size == n;", "during now is ^MISSING;",
    "during n == 1 when now is ^MISSING;", "refuse No when count is ^present;",
  ])("reports the clause %s", (clause) => expectProblem("wrong-condition", withRule("", clause)));
});

describe("signals in conditions", () => {
  it.each([
    ["in an invariant", "system S { signal int64 count; data D { int64 n; invariant n < ^count; } }"],
    ["in the contract of a port, because an adapter does not see them",
      "system S { signal int64 count; port Go() { ensure ^count == 1; } }"],
    ["of a different system", "system A { signal int64 count; } system S { action Go() { ensure ^A.count == 1; } }"],
  ])("are not permitted %s", (_, marked) => expectProblem("wrong-condition", marked));

  it("are permitted in an action of the port that has them", () => {
    expect(found({ "a.system": "system S { port Line { signal bool open; action Dial() { ensure open; } } }" })).toEqual([]);
  });
});

describe("the first value of a signal", () => {
  it.each([
    "signal D d starts ^Missing;", "signal bool on starts ^Full;", "signal D d starts ^missing;", "signal int32 n starts ^false;", "signal bool on starts ^0;",
  ])("reports %s", (signal) => {
    expectProblem("wrong-condition", `data D { bool a; state Full { a; } } system S { ${signal} }`);
  });

  it.each(["signal D d starts Full;", "signal optional D d starts missing;", "signal repeated D list starts empty;", "signal int32 n starts 0;",
    "signal bool on starts false;", 'signal string text starts "none";'])("accepts %s", (signal) => {
    expect(found({ "a.system": `data D { bool a; state Full { a; } } system S { ${signal} }` })).toEqual([]);
  });
});

describe("states", () => {
  const data = (states: string) => `enum Status { OPEN, DONE } data D { Status status; optional string note; int64 n; ${states} }`;

  it.each([
    ["state-overlap", data("state A { status is OPEN | DONE; } state ^B { note is present; }")],
    ["state-overlap", data("state A { status is OPEN | DONE; } state ^B { status is not OPEN; }")],
    ["state-gap", `enum Status { OPEN, DONE } data ^D { Status status; state A { status is OPEN; } }`],
    ["duplicate-name", data("state A { status is OPEN; } state ^A { status is DONE; }")],
  ])("reports %s in %s", (code, marked) => expectProblem(code, marked));

  it("does not claim an overlap that it cannot prove", () => {
    expect(found({ "a.system": data("state A { status is OPEN | DONE; n > 0; } state B { status is OPEN | DONE; n < 1; }") })).toEqual([]);
  });

  it("warns about a state that no action makes", () => {
    const text = `enum Status { OPEN, DONE }
data D { key string id; Status status;
state Open { status is OPEN; }
state Done { status is DONE; } }
system S { action Make() returns (D) { ensure result is Open; } }`;
    const problems = check(new Map([["a.system", text]]));
    expect(problems.map(({ line, code, severity }) => ({ line, code, severity }))).toEqual([
      { line: 4, code: "unmade-state", severity: "warning" },
    ]);
  });
});

describe("shared ports", () => {
  const FILES = `port Files { action Read(string path) returns (string); event Changed { string path; } }
    adapter Disk fulfills Files;`;

  it("give one shape and one adapter to many ports", () => {
    expect(found({
      "files.system": FILES,
      "a.system": `import { Files, Disk } from "./files.system";
        system S { port Files work; port Files history; on work.Changed do Load; action Load(string path); embed C c { In = work; } }
        system C { port In { action Read(string path) returns (string); event Changed { string path; } } }
        assembly T { run S; S.work = Disk; S.history = Disk; }`,
    })).toEqual([]);
  });

  it("can be one call", () => {
    expect(found({ "a.system": `port Clock() returns (timestamp); system S { port Clock now; } system T { action Now() returns (timestamp); }
      assembly A { run S; S.now = T.Now; run T; }` })).toEqual([]);
  });

  it.each([
    ["unknown-name", `${FILES} system S { port ^Missing work; }`],
    ["wrong-kind", `${FILES} data D {} system S { port ^D work; }`],
    ["wrong-kind", "system A { port Files(); } system S { port ^A.Files work; }"],
    ["unknown-name", `${FILES} system S { port Files work; on work.^Lost do Go; action Go(); }`],
    ["unfilled-port", `${FILES} system S { port Files work; } assembly ^T { run S; }`],
    ["wrong-kind", `${FILES} system S {} assembly T { run S; ^Files = Disk; }`],
    ["wrong-adapter", `${FILES} port Other(); adapter No fulfills Other; system S { port Files work; } assembly T { run S; S.work = ^No; }`],
    ["wrong-shape", `${FILES} system S { port Files work; embed C c { In = ^work; } } system C { port In { action Read(int64 path); } }`],
  ])("reports %s in %s", (code, marked) => expectProblem(code, marked));
});

describe("internal parts", () => {
  it("are for the system and the systems in it", () => {
    expect(found({ "a.system": `system P { internal action Save(string text); internal signal bool busy; internal event Done {}
      on Done do Close; action Close() { ensure busy; } embed C c { Out = Save; } } system C { port Out(string text); }` })).toEqual([]);
  });

  it.each([
    ["private-name", "system S { internal action Go(); } api A { endpoint Go(); } assembly T { run A; A.Go = S.^Go; }"],
    ["private-name", "system P { embed C c; expose c.^Go; } system C { internal action Go(); }"],
    ["private-name", "system P { embed C c; on c.^Done do Go; action Go(); } system C { internal event Done {} }"],
    ["private-name", "system P { embed repeated P parts { Out = parts.^Go; } internal action Go(); port Out(); }"],
    ["wrong-kind", "system S { port In { internal action ^Go(); } }"],
  ])("report %s in %s", (code, marked) => expectProblem(code, marked));
});

describe("an agent in a system", () => {
  const AGENT = "agent Model { tool bash(string command) returns (string); }";

  it("gets its tools from the system", () => {
    expect(found({ "a.system": `${AGENT} system P { embed Shell shell; embed Model model { bash = shell.Exec; } }
      system Shell { action Exec(string command) returns (string); } assembly T { run P; }` })).toEqual([]);
  });

  it.each([
    ["unfilled-port", `${AGENT} system P { embed Model ^model; }`],
    ["wrong-shape", `${AGENT} system P { action Go(); embed Model model { bash = ^Go; } }`],
  ])("reports %s in %s", (code, marked) => expectProblem(code, marked));
});

describe("many embedded systems with an id", () => {
  const CHAT = `scalar Id; data Lost {} system Chat { action Say(string text); event Said { string text; } port Save(string text); }`;

  it.each([
    ["the id is one more input of an exposed action", `system P { embed repeated Chat chats by Id fails Lost { Save = Keep; } expose chats.Say; port Keep(string text); }
      api A { endpoint Say(Id chat, string text) fails (Lost); } assembly T { run A; run P; A.Say = P.Say; P.Keep = K; } adapter K fulfills P.Keep;`],
    ["the parent can get the id from a port", "system P { embed repeated Chat chats by Id { Save = Keep; } action Keep(Id chat, string text); }"],
    ["the parent can get the id from a port with members", `system P { embed repeated C all by Id { Log = Log; }
      port Log { action Add(Id owner, string text); event Full { Id owner; } } }
      system C { port Log { action Add(string text); event Full {} } }`],
    ["the id is one more field of an event", `system P { embed repeated Chat chats by Id { Save = Keep; } on chats.Said do Note;
      action Note(Id chat, string text); action Keep(string text); }`],
    ["the id goes from an event to an action", `system P { embed repeated Chat chats by Id { Save = Keep; } on chats.Said do chats.Say; action Keep(string text); }`],
    ["the id comes from a field of an event", `system P { embed repeated Chat chats by Id { Save = Keep; } on Heard do chats.Say;
      event Heard { Id chat; string text; } action Keep(string text); }`],
    ["two levels need two ids", `scalar Room; system P { embed repeated Chat chats by Id fails Lost { Save = Keep; } expose chats.Say; action Keep(string text); }
      system Q { embed repeated P rooms by Room fails Lost; expose rooms.Say; }
      api A { endpoint Say(Room room, Id chat, string text) fails (Lost); } assembly T { run A; run Q; A.Say = Q.Say; }`],
  ])("accepts this: %s", (_, text) => {
    expect(found({ "a.system": `${CHAT} ${text}` })).toEqual([]);
  });

  it.each([
    ["wrong-kind", "system P { embed Chat ^chat by Id { Save = Keep; } action Keep(string text); }"],
    ["unknown-name", "system P { embed repeated Chat chats by ^Missing { Save = Keep; } action Keep(string text); }"],
    ["wrong-shape", `system P { embed repeated Chat chats by Id fails Lost { Save = Keep; } expose chats.Say; action Keep(string text); }
      api A { endpoint Say(string text); } assembly T { run A; run P; A.Say = ^P.Say; }`],
    ["wrong-shape", "system P { embed repeated Chat chats by Id { Save = ^Keep; } action Keep(int64 chat, string text); }"],
    ["wrong-shape", "system P { embed repeated Chat chats { Save = ^Keep; } action Keep(Id chat, string text); }"],
    ["event-mismatch", `system P { embed repeated Chat chats by Id { Save = Keep; } on Heard do ^chats.Say;
      event Heard { string text; } action Keep(string text); }`],
    ["wrong-shape", `system P { embed repeated Chat chats by Id fails Lost { Save = Keep; } expose chats.Say; action Keep(string text); }
      api A { endpoint Say(Id chat, string text); } assembly T { run A; run P; A.Say = ^P.Say; }`],
    ["wrong-contract", "system P { embed repeated Chat chats by Id { Save = Keep; } expose ^chats.Say; action Keep(string text); }"],
    ["wrong-contract", "system P { embed repeated Chat chats by Id { Save = Keep; } expose ^chats; action Keep(string text); }"],
    ["unknown-name", "system P { embed repeated Chat chats by Id fails ^Gone { Save = Keep; } action Keep(string text); }"],
    ["event-mismatch", `system P { embed repeated Chat chats by Id { Save = Keep; } on Heard do ^chats.Say;
      event Heard { Id from; Id to; string text; } action Keep(string text); }`],
    ["wrong-shape", `system P { embed repeated Chat chats by Id fails Lost { Save = Keep; } expose chats.Say; action Keep(string text); }
      system Q { embed repeated P rooms by Id fails Lost; expose rooms.Say; }
      api A { endpoint Say(Id room, Id chat, string text) fails (Lost); } assembly T { run A; run Q; A.Say = ^Q.Say; }`],
    ["event-mismatch", `system P { embed repeated Chat chats by Id { Save = Keep; } on chats.Said do ^Two;
      action Two(Id from, Id to); action Keep(string text); }`],
  ])("reports %s in %s", (code, text) => expectProblem(code, `${CHAT} ${text}`));
});

describe("a system that contains itself", () => {
  it.each(["repeated P parts", "optional P next", "repeated P parts by Id"])("is permitted for `embed %s`", (embed) => {
    expect(found({ "a.system": `scalar Id; system P { embed ${embed}; }` })).toEqual([]);
  });

  it("is permitted through a different system", () => {
    expect(found({ "a.system": "system A { embed B b; } system B { embed repeated A parts; }" })).toEqual([]);
  });
});

describe("keys with more than one field", () => {
  const go = (clause: string) => `data No {} data Line { key string order; key int64 number; int64 size; }
    system S { action Go(string order, int64 number) fails (No) { ${clause} } }`;

  it("find data with all of the fields", () => {
    expect(found({ "a.system": go("refuse No when Line[order, number] is missing; ensure Line[order, number].size > 0;") })).toEqual([]);
  });

  it.each(["^Line[order]", "^Line[order, number, number]", "Line[^number, number]", "Line[order, ^order]"])("report %s", (value) => {
    expectProblem("wrong-condition", go(`refuse No when ${value} is missing;`));
  });
});

describe("settings", () => {
  const PARTS = `const int32 FEW = 3; const string NAME = "x"; system C { setting int32 limit = 5; setting bool loud = false; }`;

  it("have a value from the system, its parent or an assembly", () => {
    expect(found({ "a.system": `${PARTS} data No {}
      system P { setting int32 most = 9; embed C one { limit = most; loud = true; } embed C two { limit = FEW; } embed C three;
        action Go(int32 n) fails (No) { refuse No when n > most; } }
      assembly T { run P; run C; P.most = 12; C.limit = FEW; }` })).toEqual([]);
  });

  it.each([
    ["wrong-value", 'system S { setting int32 limit = ^"many"; }'],
    ["wrong-value", `${PARTS} assembly T { run C; C.limit = ^true; }`],
    ["wrong-value", `${PARTS} assembly T { run C; C.limit = ^NAME; }`],
    ["wrong-value", `${PARTS} system P { embed C c { limit = ^1.5; } }`],
    ["unknown-name", `${PARTS} system P { embed C c { ^lost = 1; } }`],
    ["unknown-name", `${PARTS} assembly T { run C; C.^lost = 1; }`],
    ["duplicate-name", `${PARTS} assembly T { run C; C.limit = 1; ^C.limit = 2; }`],
    ["not-run", `${PARTS} assembly T { ^C.limit = 1; }`],
    ["wrong-kind", `${PARTS} system P { embed C c { limit = ^C.limit; } }`],
    ["wrong-kind", `${PARTS} assembly T { run C; ^FEW = 1; }`],
  ])("report %s in %s", (code, marked) => expectProblem(code, marked));
});

describe("the things that an action uses", () => {
  const PARTS = "system C { action Do(); port Out(); } system Other { action Far(); }";
  const go = (uses: string) => `${PARTS} system S { port Log { action Add(); } port Now(); embed C c { Out = Now; } action Go() { ${uses} } action Next(); }`;

  it("are ports and actions of its own system", () => {
    expect(found({ "a.system": go("uses Log.Add; uses Now; uses c.Do; uses Next;") })).toEqual([]);
  });

  it.each([
    ["wrong-kind", go("uses ^Other.Far;")],
    ["wrong-kind", go("uses ^c.Out;")],
    ["wrong-kind", go("uses ^c;")],
    ["unknown-name", go("uses Log.^Lost;")],
    ["duplicate-name", go("uses Now; uses ^Now;")],
    ["wrong-contract", "system S { port Now(); port In() { uses ^Now; } }"],
  ])("report %s in %s", (code, marked) => expectProblem(code, marked));
});

describe("the events that an action sends", () => {
  const go = (sends: string) => `system C { event Far {} } system S { event Done {} data D {} embed C c;
    port In { event Came {} } action Go() { ${sends} } }`;

  it("are events of its own system", () => {
    expect(found({ "a.system": go("sends Done;") })).toEqual([]);
  });

  it.each([
    ["unknown-name", go("sends ^Lost;")],
    ["wrong-kind", go("sends ^D;")],
    ["wrong-kind", go("sends ^c.Far;")],
    ["wrong-kind", go("sends ^In.Came;")],
    ["duplicate-name", go("sends Done; sends ^Done;")],
    ["wrong-contract", "system S { event Done {} port In() { sends ^Done; } }"],
  ])("report %s in %s", (code, marked) => expectProblem(code, marked));
});
