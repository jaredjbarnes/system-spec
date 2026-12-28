import { addressOf, type Address, declared, find, isData } from "./map";
import type { Field, TypeExpression } from "./model";
import type { DeclaredSymbol, NameTable } from "./name_table";
import { type Move, movesOf, statesOf } from "./states";

export interface DataLink {
  name: string;
  kind: DeclaredSymbol["kind"];
  address: Address;
}

export interface DataRow {
  name: string;
  /** The type as text. It is empty for the value of an enum. */
  type: string;
  key: boolean;
  /** The data in the type of this field. */
  links: DataLink[];
}

/** The parts of one data declaration, and the data around it. */
export interface DataDiagram {
  rows: DataRow[];
  /** The data that has a field of this type. */
  usedBy: DataLink[];
  states: string[];
  moves: Move[];
}

export function dataDiagram(names: NameTable, data: DeclaredSymbol): DataDiagram {
  const { declaration } = data;
  const keys = declaration.kind === "data" ? declaration.keys.map((key) => key.text) : [];
  const rows =
    declaration.kind === "enum"
      ? declaration.values.map((value) => ({ name: value.text, type: "", key: false, links: [] }))
      : fieldsOf(data).map((field) => ({
          name: field.name.text,
          type: typeText(field.type),
          key: keys.includes(field.name.text),
          links: linked(names, field.type, data).map(linkOf),
        }));
  return {
    rows,
    usedBy: allData(names)
      .filter((other) => other !== data && fieldsOf(other).some((f) => linked(names, f.type, other).includes(data)))
      .map(linkOf),
    states: statesOf(data).map((state) => state.name.text),
    moves: statesOf(data).length === 0 ? [] : movesOf(names, data),
  };
}

export function typeText(type: TypeExpression): string {
  switch (type.kind) {
    case "named":
      return type.path.segments.map((segment) => segment.text).join(".");
    case "list":
      // Without the group, `optional Item[]` is an optional list.
      return type.of.kind === "optional" ? `(${typeText(type.of)})[]` : `${typeText(type.of)}[]`;
    case "optional":
      return `optional ${typeText(type.of)}`;
    case "lambda":
      return `(${type.inputs.map(typeText).join(", ")}) returns (${type.result == null ? "" : typeText(type.result)})`;
  }
}

function fieldsOf({ declaration }: DeclaredSymbol): Field[] {
  return declaration.kind === "data" || declaration.kind === "oneof" ? declaration.fields : [];
}

function linked(names: NameTable, type: TypeExpression, from: DeclaredSymbol): DeclaredSymbol[] {
  switch (type.kind) {
    case "list":
    case "optional":
      return linked(names, type.of, from);
    case "lambda":
      return [];
    case "named": {
      const symbol = find(names, type.path, from.scope);
      return symbol != null && isData(symbol) ? [symbol] : [];
    }
  }
}

function allData(names: NameTable): DeclaredSymbol[] {
  return declared(names).flatMap((symbol) => [symbol, ...symbol.members.values()]).filter(isData);
}

function linkOf(symbol: DeclaredSymbol): DataLink {
  return { name: symbol.name, kind: symbol.kind, address: addressOf(symbol) };
}
