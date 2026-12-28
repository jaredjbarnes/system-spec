import { Conditions, conjuncts, type KindTest, RESULT, rootOf, type Terms, termsOfCall, termsOfData, termsOfSignal } from "./condition";
import type { Condition, Promise, State } from "./model";
import type { DeclaredSymbol, NameTable } from "./name_table";
import { Shapes } from "./shape";

/** A change of state that an action can cause. `from` is null when the action makes the data. */
export interface Move {
  from: string | null;
  to: string;
  /** The action, or the signal when this is the first value of a signal. */
  action: DeclaredSymbol;
  /** The failure that the action gives, or null after success. */
  failure: string | null;
  /** An action with a `during` state makes two moves: into that state, and out of it. */
  part: "all" | "start" | "end";
}

/**
 * Calculates the moves between the states of data. The refusals of an action give the states that
 * it cannot start from. Its guarantees give the states that it ends in.
 */
export function movesOf(names: NameTable, data: DeclaredSymbol): Move[] {
  const conditions = new Conditions(names, new Shapes(names));
  return [
    ...firstValues(names, data),
    ...partsOf(names, "action").flatMap((action) => movesOfAction(conditions, action, data)),
  ];
}

/** The moves that `starts` gives to the signals that hold this data. */
export function firstValues(names: NameTable, data: DeclaredSymbol): Move[] {
  const conditions = new Conditions(names, new Shapes(names));
  return partsOf(names, "signal").flatMap((signal) => {
    if (signal.declaration.kind !== "signal" || signal.declaration.starts == null) return [];
    const test = conditions.kindTest(signal.declaration.starts, termsOfSignal(signal));
    if (test?.data !== data) return [];
    return [...test.allowed].map((to): Move => ({ from: null, to, action: signal, failure: null, part: "all" }));
  });
}

/** One clause that puts data in a state. */
interface Change {
  test: KindTest;
  when: Condition | null;
  failure: string | null;
}

function movesOfAction(conditions: Conditions, action: DeclaredSymbol, data: DeclaredSymbol): Move[] {
  if (action.declaration.kind !== "action") return [];
  const { contract } = action.declaration;
  const before = termsOfCall(action, false);

  const changesOf = ({ condition, when }: Promise, terms: Terms, failure: string | null): Change[] =>
    conjuncts(condition)
      .map((c) => conditions.kindTest(c, terms) ?? copied(conditions, c, terms))
      .filter((test) => test != null && test.data === data && isWholeData(test, terms))
      .map((test) => ({ test: test!, when, failure }));
  const during = exact(contract.progress.flatMap((promise) => changesOf(promise, before, null)));
  const after = exact(
    contract.guarantees.flatMap((promise) =>
      changesOf(promise, termsOfCall(action, promise.after == null), promise.after?.segments.at(-1)!.text ?? null),
    ),
  );

  // A call that finds stored data by an input changes that data. If not, the result is new data.
  const stored = [...during, ...after].find(({ test }) => !isResult(test))?.test.subject ?? null;
  const subjectOf = ({ test }: Change) => (isResult(test) ? stored : test.subject);

  const moves = [...new Set([...during, ...after].map(subjectOf))].flatMap((subject) => {
    const own = (change: Change) => subjectOf(change) === subject;
    const starts = subject == null ? [null] : startsOf(conditions, before, contract.refusals.map((r) => r.when), subject, data);
    return starts.flatMap((start) => {
      const holds = ({ when }: Change) => (when == null ? true : truth(conditions, when, before, subject, start));
      return movesFrom(start, during.filter(own), after.filter(own), holds).map((move) => ({ ...move, action }));
    });
  });
  return moves.filter((move, i) => i === moves.findIndex((m) => sameMove(m, move)));
}

/** Reads `door == next`. The new value comes from a different place, so it can be in each state. */
function copied(conditions: Conditions, condition: Condition, terms: Terms): KindTest | null {
  if (condition.kind !== "comparison" || condition.operator !== "==") return null;
  const { left, right } = condition;
  if (rootOf(left) === RESULT || rootOf(right) === RESULT) return null;
  const tests = [left, right].map((value) => conditions.anyKind(value, terms));
  return tests.find((test) => test != null && isWholeData(test, terms) && !isResult(test)) ?? null;
}

/** Removes a change to each state when a different clause names the state. */
function exact(changes: Change[]): Change[] {
  const isAny = ({ test }: Change) => test.allowed.size === test.all.length;
  return changes.filter(
    (change) =>
      !isAny(change) ||
      !changes.some((other) => !isAny(other) && other.test.subject === change.test.subject && other.failure === change.failure),
  );
}

/** The moves of one call that starts in `start`. A change that is possible, but not sure, gives a move too. */
function movesFrom(
  start: string | null,
  during: Change[],
  after: Change[],
  holds: (change: Change) => boolean | null,
): Omit<Move, "action">[] {
  const possible = (change: Change) => holds(change) !== false;
  const middles = during.filter(possible).flatMap(({ test }) => [...test.allowed]);
  const ends = after.filter(possible).flatMap(({ test, failure }) => [...test.allowed].map((to) => ({ to, failure })));

  const moves: Omit<Move, "action">[] = middles.map((to) => ({ from: start, to, failure: null, part: "start" }));
  for (const from of middles) {
    moves.push(...ends.map((end) => ({ from, ...end, part: "end" as const })));
    // With no `ensure` for this start, the data goes back.
    if (start != null && !ends.some((end) => end.failure == null)) moves.push({ from, to: start, failure: null, part: "end" });
  }
  if (!during.some((change) => holds(change) === true)) {
    moves.push(...ends.map((end) => ({ from: start, ...end, part: "all" as const })));
  }
  return moves;
}

function sameMove(a: Move, b: Move): boolean {
  return a.from === b.from && a.to === b.to && a.failure === b.failure && a.part === b.part;
}

/** The states that no refusal removes. Null is data that does not exist yet. */
function startsOf(
  conditions: Conditions,
  terms: Terms,
  refusals: Condition[],
  subject: string,
  data: DeclaredSymbol,
): (string | null)[] {
  const states = stateNames(data);
  const type = terms.signals.has(subject) ? terms.names.get(subject)!.type : null;
  const canBeMissing = type == null || type.kind === "optional";
  return [...(canBeMissing ? [null] : []), ...states].filter(
    (start) => !refusals.some((refusal) => truth(conditions, refusal, terms, subject, start) === true),
  );
}

/**
 * Reads a condition when `subject` is in the state `start`. The result is null when the state does
 * not decide the condition.
 */
function truth(
  conditions: Conditions,
  condition: Condition,
  terms: Terms,
  subject: string | null,
  start: string | null,
): boolean | null {
  const read = (part: Condition) => truth(conditions, part, terms, subject, start);
  switch (condition.kind) {
    case "not":
      return not(read(condition.of));
    case "and":
      return and(read(condition.left), read(condition.right));
    case "or":
      return not(and(not(read(condition.left)), not(read(condition.right))));
    case "implies":
      return not(and(read(condition.left), not(read(condition.right))));
    case "is": {
      const test = conditions.kindTest(condition, terms);
      if (test == null || test.subject !== subject) return null;
      if (test.group === "presence") return test.allowed.has(start == null ? "missing" : "present");
      return start == null ? test.negated : test.allowed.has(start); // Data that is missing is in no state.
    }
    case "comparison":
    case "value":
      return null;
  }
}

function not(value: boolean | null): boolean | null {
  return value == null ? null : !value;
}

function and(left: boolean | null, right: boolean | null): boolean | null {
  if (left === false || right === false) return false;
  return left == null || right == null ? null : true;
}

function isWholeData({ value, data }: KindTest, { signals }: Terms): boolean {
  // The value of an enum has no name of its own, so only a signal can move from one value to the next.
  if (data?.kind === "enum") return value.kind === "name" && signals.has(value.name.text);
  if (value.kind === "name") return value.name.text === RESULT || signals.has(value.name.text);
  return value.kind === "lookup";
}

function isResult({ value }: KindTest): boolean {
  return (value.kind === "lookup" ? value.keys : [value]).some((part) => rootOf(part) === RESULT);
}

/** The actions or the signals of systems. Those in a port belong to its adapters, so they are not here. */
function partsOf(names: NameTable, kind: "action" | "signal"): DeclaredSymbol[] {
  return names
    .files()
    .flatMap((file) => names.topLevel(file))
    .filter((symbol) => symbol.kind === "system")
    .flatMap((system) => [...system.members.values()].filter((member) => member.kind === kind));
}

/** The names of the states of data, or the values of an enum. */
export function stateNames(data: DeclaredSymbol): string[] {
  const { declaration } = data;
  return (declaration.kind === "enum" ? declaration.values : statesOf(data).map((state) => state.name)).map((name) => name.text);
}

export function statesOf(data: DeclaredSymbol): State[] {
  return data.declaration.kind === "data" ? data.declaration.states : [];
}

// ─── Checks of a list of states ─────────────────────────────

/** The pairs of states that one value can be in at the same time. */
export function overlaps(conditions: Conditions, data: DeclaredSymbol): { first: State; second: State }[] {
  const tests = statesOf(data).map((state) => ({ state, tests: simpleTests(conditions, data, state) }));
  return tests.flatMap((second, i) =>
    tests
      .slice(0, i)
      .filter((first) => canOverlap(first.tests, second.tests))
      .map((first) => ({ first: first.state, second: second.state })),
  );
}

/** Only tests from a closed list can prove an overlap. Another condition can always divide the states. */
function canOverlap(first: (KindTest | null)[], second: (KindTest | null)[]): boolean {
  if (first.includes(null) || second.includes(null)) return false;
  const all = [...first, ...second] as KindTest[];
  return all.every((test) => {
    const same = all.filter((t) => t.subject === test.subject && t.group === test.group);
    return test.all.some((kind) => same.every((t) => t.allowed.has(kind)));
  });
}

/** The enum values that no state permits, for each field that the states test. */
export function valuesWithoutState(conditions: Conditions, data: DeclaredSymbol): { subject: string; kind: string }[] {
  const states = statesOf(data).map((state) => simpleTests(conditions, data, state).filter((t) => t?.group === "kind"));
  const fields = new Map(states.flat().map((test) => [test!.subject, test!.all]));
  return [...fields].flatMap(([subject, all]) =>
    all
      .filter((kind) => !states.some((tests) => tests.every((t) => t!.subject !== subject || t!.allowed.has(kind))))
      .map((kind) => ({ subject, kind })),
  );
}

function simpleTests(conditions: Conditions, data: DeclaredSymbol, state: State): (KindTest | null)[] {
  const terms = termsOfData(data);
  return state.conditions.flatMap(conjuncts).map((condition) => conditions.kindTest(condition, terms));
}
