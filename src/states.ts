import { Conditions, conjuncts, disjuncts, type KindTest, RESULT, rootOf, type Terms, termsOfCall, termsOfData } from "./condition";
import type { Condition, State } from "./model";
import type { DeclaredSymbol, NameTable } from "./name_table";
import { Shapes } from "./shape";

/** A change of state that an action can cause. `from` is null when the action makes the data. */
export interface Move {
  from: string | null;
  to: string;
  action: DeclaredSymbol;
  /** The failure that the action gives, or null after success. */
  failure: string | null;
}

/**
 * Calculates the moves between the states of data. The refusals of an action give the states that
 * it cannot start from. Its guarantees give the states that it ends in.
 */
export function movesOf(names: NameTable, data: DeclaredSymbol): Move[] {
  const conditions = new Conditions(names, new Shapes(names));
  return actions(names).flatMap((action) => movesOfAction(conditions, action, data));
}

function movesOfAction(conditions: Conditions, action: DeclaredSymbol, data: DeclaredSymbol): Move[] {
  if (action.declaration.kind !== "action") return [];
  const { signature, contract } = action.declaration;
  const before = termsOfCall(signature, action.scope, false);

  const tests = contract.guarantees.flatMap(({ condition, after }) => {
    const terms = termsOfCall(signature, action.scope, after == null);
    return conjuncts(condition)
      .map((c) => conditions.kindTest(c, terms))
      .filter((test) => test != null && test.data === data && isWholeData(test))
      .map((test) => ({ test: test!, failure: after?.segments.at(-1)!.text ?? null }));
  });
  // A call that finds stored data by an input changes that data. If not, the result is new data.
  const stored = tests.find(({ test }) => !isResult(test))?.test.subject;
  const starts =
    stored == null ? [null] : startsOf(conditions, before, contract.refusals.map((r) => r.when), stored, statesOf(data));

  const moves = tests.flatMap(({ test, failure }) =>
    starts.flatMap((from) => [...test.allowed].map((to) => ({ from, to, action, failure }))),
  );
  return moves.filter((move, i) => i === moves.findIndex((m) => m.from === move.from && m.to === move.to && m.failure === move.failure));
}

/** The states that no refusal removes. Null is data that does not exist yet. */
function startsOf(
  conditions: Conditions,
  terms: Terms,
  refusals: Condition[],
  subject: string,
  states: State[],
): (string | null)[] {
  const starts = new Set<string | null>([null, ...states.map((state) => state.name.text)]);
  for (const test of refusals.flatMap(disjuncts).map((c) => conditions.kindTest(c, terms))) {
    if (test?.subject !== subject) continue;
    if (test.group === "presence") {
      if (test.allowed.has("missing")) starts.delete(null);
      if (test.allowed.has("present")) for (const state of states) starts.delete(state.name.text);
    } else {
      for (const state of test.allowed) starts.delete(state);
      if (test.negated) starts.delete(null); // Data that is missing is in no state.
    }
  }
  return [...starts];
}

function isWholeData({ value }: KindTest): boolean {
  return value.kind === "lookup" || (value.kind === "name" && value.name.text === RESULT);
}

function isResult({ value }: KindTest): boolean {
  return rootOf(value.kind === "lookup" ? value.key : value) === RESULT;
}

/** The actions of systems. An action in a port belongs to its adapters, so it is not here. */
function actions(names: NameTable): DeclaredSymbol[] {
  return names
    .files()
    .flatMap((file) => names.topLevel(file))
    .filter((symbol) => symbol.kind === "system")
    .flatMap((system) => [...system.members.values()].filter((member) => member.kind === "action"));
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
