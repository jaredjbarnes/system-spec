import { adapters, declared, find, usedBy } from "./map";
import { type DeclaredSymbol, fileOf, type NameTable } from "./name_table";

export interface AdapterDetails {
  name: string;
  uses: string[];
  assemblies: string[];
}

export interface Details {
  name: string;
  kind: DeclaredSymbol["kind"];
  doc: string;
  /** The text of the declaration, as the author wrote it. */
  text: string;
  adapters: AdapterDetails[];
}

export function detailsOf(
  names: NameTable,
  sources: ReadonlyMap<string, string>,
  symbol: DeclaredSymbol,
): Details {
  const { span, doc } = symbol.declaration;
  const source = sources.get(fileOf(symbol)) ?? "";
  const lineStart = source.lastIndexOf("\n", span.start - 1) + 1;
  const indent = source.slice(lineStart, span.start).match(/^\s*/)![0];
  return {
    name: symbol.fullName,
    kind: symbol.kind,
    doc,
    text: source.slice(span.start, span.end).replaceAll(`\n${indent}`, "\n"),
    adapters: adapters(names)
      .filter(({ entry }) => entry === symbol)
      .map(({ adapter }) => ({
        name: adapter.name,
        uses: usedBy(names, adapter).map((used) => used.name),
        assemblies: assembliesWith(names, adapter),
      })),
  };
}

function assembliesWith(names: NameTable, adapter: DeclaredSymbol): string[] {
  return declared(names)
    .filter(
      ({ declaration, scope }) =>
        declaration.kind === "assembly" &&
        declaration.wires.some((wire) => find(names, wire.filler, scope) === adapter),
    )
    .map((assembly) => assembly.name);
}
