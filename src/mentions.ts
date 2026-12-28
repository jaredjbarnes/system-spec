import type { Condition, Contract, Signature, Value } from "./model";

/** The names that a contract gives new values, and the names that it only reads. */
export interface Mentions {
  changes: Set<string>;
  reads: Set<string>;
}

/**
 * Finds the first name of each value in a contract. The subject of an `ensure` or a `during` is the
 * part before `is` or before the operator, and the action changes it. The action reads all the other
 * names. An input or the result can hide a name of the system.
 */
export function mentionsOf(contract: Contract, { inputs }: Signature): Mentions {
  const promises = [...contract.guarantees, ...contract.progress];
  const changes = new Set(promises.flatMap(({ condition }) => subjectsOf(condition)));
  const reads = new Set([
    ...contract.refusals.flatMap(({ when }) => namesInCondition(when)),
    ...promises.flatMap(({ condition, when }) => [...namesInCondition(condition), ...(when == null ? [] : namesInCondition(when))]),
  ]);
  for (const hidden of ["result", ...inputs.map((input) => input.name.text)]) {
    changes.delete(hidden);
    reads.delete(hidden);
  }
  for (const name of changes) reads.delete(name);
  return { changes, reads };
}

function subjectsOf(condition: Condition): string[] {
  switch (condition.kind) {
    case "is":
      return firstName(condition.value);
    case "comparison":
      return firstName(condition.left);
    case "value":
      return firstName(condition.value);
    case "not":
      return subjectsOf(condition.of);
    case "implies":
      return subjectsOf(condition.right);
    case "and":
    case "or":
      return [...subjectsOf(condition.left), ...subjectsOf(condition.right)];
  }
}

function namesInCondition(condition: Condition): string[] {
  switch (condition.kind) {
    case "is":
    case "value":
      return namesIn(condition.value);
    case "comparison":
      return [...namesIn(condition.left), ...namesIn(condition.right)];
    case "not":
      return namesInCondition(condition.of);
    case "and":
    case "or":
    case "implies":
      return [...namesInCondition(condition.left), ...namesInCondition(condition.right)];
  }
}

function firstName(value: Value): string[] {
  if (value.kind === "member" || value.kind === "lookup") return firstName(value.of);
  return value.kind === "name" ? [value.name.text] : [];
}

function namesIn(value: Value): string[] {
  switch (value.kind) {
    case "name":
      return [value.name.text];
    case "member":
      return namesIn(value.of);
    case "lookup":
      return [...namesIn(value.of), ...value.keys.flatMap(namesIn)];
    case "call":
      return [value.function.segments[0]!.text, ...value.inputs.flatMap(namesIn)];
    case "literal":
      return [];
  }
}
