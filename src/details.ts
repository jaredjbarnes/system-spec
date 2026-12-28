import { fillers } from "./map";
import type { Contract, Path } from "./model";
import { type DeclaredSymbol, fileOf, type NameTable } from "./name_table";
import { signatureOf } from "./shape";

export interface FillerDetails {
  name: string;
  uses: string[];
  assemblies: string[];
}

/** One failure of a call. */
export interface Exit {
  failure: string;
  /** The conditions that cause the failure. If the list is empty, the caller cannot predict it. */
  when: string[];
}

export interface Details {
  name: string;
  kind: DeclaredSymbol["kind"];
  doc: string;
  /** The text of the declaration, as the author wrote it. */
  text: string;
  exits: Exit[];
  fillers: FillerDetails[];
}

export function detailsOf(
  names: NameTable,
  sources: ReadonlyMap<string, string>,
  symbol: DeclaredSymbol,
): Details {
  // The author wrote the shape of a shared port in a different place, so both texts are here.
  const shared = symbol.kind === "port" ? names.portOf(symbol) : null;
  if (shared != null && shared !== symbol) {
    const target = detailsOf(names, sources, shared);
    const own = ownDetails(names, sources, symbol);
    return { ...own, doc: own.doc || target.doc, text: `${own.text}\n\n${target.text}`, exits: target.exits };
  }
  return ownDetails(names, sources, symbol);
}

function ownDetails(names: NameTable, sources: ReadonlyMap<string, string>, symbol: DeclaredSymbol): Details {
  const { span, doc } = symbol.declaration;
  const source = sources.get(fileOf(symbol)) ?? "";
  const lineStart = source.lastIndexOf("\n", span.start - 1) + 1;
  const indent = source.slice(lineStart, span.start).match(/^\s*/)![0];
  return {
    name: symbol.fullName,
    kind: symbol.kind,
    doc,
    text: source.slice(span.start, span.end).replaceAll(`\n${indent}`, "\n"),
    exits: exitsOf(names, source, symbol),
    fillers: fillers(names)
      .filter(({ entry }) => entry === symbol)
      .map(({ filler, uses, assemblies }) => ({
        name: filler.kind === "adapter" ? filler.name : filler.fullName,
        uses: uses.map((used) => used.name),
        assemblies,
      })),
  };
}

function exitsOf(names: NameTable, source: string, symbol: DeclaredSymbol): Exit[] {
  const target = (path: Path) => {
    const found = names.resolve(path, symbol.scope);
    return found.kind === "found" ? found.symbol : null;
  };
  const refusals = contractOf(symbol)?.refusals ?? [];
  const lost = symbol.ids.flatMap(({ missing }) => (missing == null ? [] : [{ failure: missing.segments.at(-1)!.text, when: ["nothing has this id"] }]));
  const own = (signatureOf(symbol.declaration)?.failures ?? []).map((failure) => ({
    failure: failure.segments.at(-1)!.text,
    when: refusals
      .filter((refusal) => target(refusal.failure) != null && target(refusal.failure) === target(failure))
      .map(({ when }) => source.slice(when.span.start, when.span.end)),
  }));
  return [...lost, ...own];
}

function contractOf({ declaration }: DeclaredSymbol): Contract | null {
  if (declaration.kind === "port") return declaration.shape.kind === "call" ? declaration.shape.contract : null;
  return "contract" in declaration ? declaration.contract : null;
}
