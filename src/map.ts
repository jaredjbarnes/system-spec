import { mentionsOf } from "./mentions";
import { isEntry, partsUsedBy } from "./check";
import type { Path } from "./model";
import { type DeclaredSymbol, fileOf, membersOf, type NameTable } from "./name_table";

/**
 * A place on the map. The first item is a top-level system, agent or API (`file:Name`). Each item
 * after it is the name of an embed in the item before it. An empty address is the full map.
 */
export type Address = readonly string[];

export type Side = "left" | "right" | "top" | "bottom" | "inside";

/** One part of a system. A part that is an embedded system has its own hive. */
export interface HiveCell {
  name: string;
  kind: DeclaredSymbol["kind"];
  side: Side;
  symbol: DeclaredSymbol;
  inner: DeclaredSymbol | null;
}

/** A connection between two cells of one hive. */
export interface HiveLink {
  from: string;
  to: string;
  /**
   * `use` goes from an action to a port or an action that it calls. `change` and `read` go from an
   * action to a name in its contract. `send` goes from an action to an event. `expose` goes from an embedded system to a part that the parent
   * makes public.
   */
  kind: "wire" | "reaction" | "use" | "change" | "read" | "send" | "expose";
}

export interface MapNode {
  id: string;
  symbol: DeclaredSymbol;
}

export interface MapEdge {
  from: string;
  /** The port, tool or endpoint that the line starts from. */
  entry: string;
  to: string;
}

export interface Neighbor {
  id: string;
  label: string;
  symbol: DeclaredSymbol;
  address: Address;
  /** The cells of the hive that connect to this neighbor. */
  cells: string[];
}

export interface Neighbors {
  /** The things that use this system. */
  left: Neighbor[];
  /** The things that this system uses. */
  right: Neighbor[];
}

// ─── The full map ───────────────────────────────────────────

/** The top-level systems, agents and APIs. A system that is embedded is in its parent, not here. */
export function mapNodes(names: NameTable): MapNode[] {
  const all = declared(names).filter((symbol) => ["system", "agent", "api"].includes(symbol.kind));
  const partsOf = (symbol: DeclaredSymbol) => embedsOf(symbol).map((embed) => names.embedded(embed)).filter((s) => s != null);
  const embedded = new Set(all.flatMap(partsOf));

  const seen = new Set<DeclaredSymbol>();
  const see = (symbol: DeclaredSymbol) => {
    if (seen.has(symbol)) return;
    seen.add(symbol);
    partsOf(symbol).forEach(see);
  };
  const nodes = all.filter((symbol) => !embedded.has(symbol));
  nodes.forEach(see);
  // Systems that embed each other, or themselves, have no parent outside. The first one is on the map.
  for (const symbol of all) {
    if (seen.has(symbol)) continue;
    nodes.push(symbol);
    see(symbol);
  }
  return all.filter((symbol) => nodes.includes(symbol)).map((symbol) => ({ id: rootId(symbol), symbol }));
}

export function mapEdges(names: NameTable): MapEdge[] {
  const visible = new Set(mapNodes(names).map((node) => node.id));
  const edges = new Map<string, MapEdge>();
  for (const { entry, owner, used } of connections(names)) {
    const edge = { from: rootId(owner), entry: entry.name, to: rootId(used) };
    if (visible.has(edge.from) && visible.has(edge.to)) edges.set(`${edge.from}.${edge.entry} ${edge.to}`, edge);
  }
  return [...edges.values()];
}

// ─── One system ─────────────────────────────────────────────

/** Data has its own place, which shows its fields and its states. */
const DATA_KINDS = ["data", "oneof", "enum"];

export function isData(symbol: DeclaredSymbol): boolean {
  return DATA_KINDS.includes(symbol.kind);
}

/** The place of a declaration on the map. */
export function addressOf(symbol: DeclaredSymbol): Address {
  return symbol.scope.kind === "file" ? [rootId(symbol)] : [...addressOf(symbol.scope), symbol.name];
}

/** The declaration at an address, or null when the address has no target. */
export function symbolAt(names: NameTable, address: Address): DeclaredSymbol | null {
  const [root, ...embeds] = address;
  let symbol = declared(names).find((s) => rootId(s) === root) ?? null;
  for (const name of embeds) {
    const member = symbol?.members.get(name);
    if (member == null) return null;
    symbol = member.kind === "embed" ? names.embedded(member) : isData(member) ? member : null;
  }
  return symbol;
}

/** The names that each part of an address can have. The first part is a declaration in a file. */
export function levelsOf(names: NameTable, address: Address): string[][] {
  return address.map((_, i) => {
    const owner = symbolAt(names, address.slice(0, i));
    return owner == null ? (i === 0 ? declared(names).map(rootId) : []) : [...owner.members.keys()];
  });
}

/**
 * Finds a place again after a person renames a part of its address. `before` has the levels from
 * when the address had a target. One name that goes while one name comes is a new name. All other
 * changes are not clear, so the result is null.
 */
export function renamedAddress(names: NameTable, address: Address, before: readonly string[][]): Address | null {
  let found: Address = [];
  for (const [i, name] of address.entries()) {
    const now = levelsOf(names, [...found, name])[i]!;
    const old = before[i] ?? [];
    const gone = old.filter((item) => !now.includes(item));
    const come = now.filter((item) => !old.includes(item));
    if (now.includes(name)) found = [...found, name];
    else if (gone.length === 1 && gone[0] === name && come.length === 1) found = [...found, come[0]!];
    else return null;
  }
  return symbolAt(names, found) == null ? null : found;
}

export function hiveCells(names: NameTable, owner: DeclaredSymbol): HiveCell[] {
  const cell = (name: string, symbol: DeclaredSymbol): HiveCell => ({
    name,
    kind: symbol.kind,
    side: sideOf(symbol),
    symbol,
    inner: symbol.kind === "embed" ? names.embedded(symbol) : null,
  });
  const members = membersOf(owner.declaration).map((member) => owner.members.get(member.name.text)!);
  const cells = new Map(members.map((member) => [member.name, cell(member.name, member)]));

  // The public side of a system includes the parts of embedded systems that it exposes.
  for (const path of owner.declaration.kind === "system" ? owner.declaration.exposures : []) {
    const name = path.segments.at(-1)!.text;
    const symbol = find(names, path, owner);
    if (symbol != null && !cells.has(name)) cells.set(name, cell(name, symbol));
  }
  // Embedded systems come first, so they are at the center.
  return [...cells.values()].sort((a, b) => Number(b.kind === "embed") - Number(a.kind === "embed"));
}

export function hiveLinks(names: NameTable, owner: DeclaredSymbol): HiveLink[] {
  if (owner.declaration.kind !== "system") return [];
  const links: HiveLink[] = owner.declaration.reactions.map(({ event, action }) => ({
    from: event.segments[0]!.text,
    to: action.segments[0]!.text,
    kind: "reaction",
  }));
  for (const embed of embedsOf(owner)) {
    for (const { cell } of wireTargets(names, embed)) {
      if (cell != null) links.push({ from: embed.name, to: cell, kind: "wire" });
    }
  }
  for (const { declaration, name } of owner.members.values()) {
    if (declaration.kind !== "action") continue;
    const targets = new Set(declaration.contract.uses.map((path) => path.segments[0]!.text));
    for (const to of targets) links.push({ from: name, to, kind: "use" });
    const { changes, reads } = mentionsOf(declaration.contract, declaration.signature);
    for (const to of changes) links.push({ from: name, to, kind: "change" });
    for (const to of reads) links.push({ from: name, to, kind: "read" });
    for (const { segments } of declaration.contract.sends) links.push({ from: name, to: segments[0]!.text, kind: "send" });
  }
  for (const { segments } of owner.declaration.exposures) {
    if (segments.length > 1) links.push({ from: segments[0]!.text, to: segments.at(-1)!.text, kind: "expose" });
  }
  const cells = new Set(hiveCells(names, owner).map((cell) => cell.name));
  // One thing can fill two ports of an embedded system. That is one arrow.
  const unique = new Map(links.map((link) => [`${link.kind} ${link.from} ${link.to}`, link]));
  return [...unique.values()].filter((link) => cells.has(link.from) && cells.has(link.to));
}

export function neighborsOf(names: NameTable, address: Address): Neighbors {
  const symbol = symbolAt(names, address);
  if (symbol == null) return { left: [], right: [] };
  return address.length === 1 ? rootNeighbors(names, symbol) : embedNeighbors(names, address);
}

function rootNeighbors(names: NameTable, symbol: DeclaredSymbol): Neighbors {
  const visible = new Set(mapNodes(names).map((node) => node.symbol));
  const left = new NeighborList();
  const right = new NeighborList();
  for (const { entry, owner, used } of connections(names)) {
    if (owner === symbol && visible.has(used)) right.add(root(used), entry.name);
    if (used === symbol && visible.has(owner)) left.add(root(owner));
  }
  return { left: left.items, right: right.items };
}

function embedNeighbors(names: NameTable, address: Address): Neighbors {
  const parentAddress = address.slice(0, -1);
  const parent = symbolAt(names, parentAddress)!;
  const embed = parent.members.get(address.at(-1)!)!;
  const left = new NeighborList();
  const right = new NeighborList();

  left.add({ id: "parent", label: parent.name, symbol: parent, address: parentAddress });
  for (const sibling of embedsOf(parent)) {
    if (sibling !== embed && wireTargets(names, sibling).some((target) => target.cell === embed.name)) {
      left.add({ id: sibling.name, label: sibling.name, symbol: sibling, address: [...parentAddress, sibling.name] });
    }
  }
  for (const { port, symbol, cell } of wireTargets(names, embed)) {
    if (symbol.kind === "port") {
      right.add({ id: symbol.fullName, label: symbol.fullName, symbol, address: parentAddress }, port);
    } else if (cell != null) {
      right.add({ id: cell, label: cell, symbol, address: [...parentAddress, cell] }, port);
    } else {
      right.add(root(symbol), port);
    }
  }
  return { left: left.items, right: right.items };
}

// ─── Connections ────────────────────────────────────────────

export interface Connection {
  entry: DeclaredSymbol;
  owner: DeclaredSymbol;
  used: DeclaredSymbol;
}

/** Each use of a system or an agent, through an adapter or a direct wire. */
export function connections(names: NameTable): Connection[] {
  return fillers(names).flatMap(({ entry, uses }) => {
    const owner = entry.scope;
    return owner.kind === "file" ? [] : uses.map((used) => ({ entry, owner, used }));
  });
}

/** An adapter for a port, tool or endpoint, or an action that fills it directly. */
export interface Filler {
  entry: DeclaredSymbol;
  filler: DeclaredSymbol;
  uses: DeclaredSymbol[];
  /** The assemblies that connect it. */
  assemblies: string[];
}

export function fillers(names: NameTable): Filler[] {
  const found = adapters(names).map(({ entry, adapter }): Filler => ({
    entry,
    filler: adapter,
    uses: usedBy(names, adapter),
    assemblies: [],
  }));
  for (const assembly of declared(names)) {
    if (assembly.declaration.kind !== "assembly") continue;
    for (const wire of assembly.declaration.wires) {
      const entry = find(names, wire.port, assembly.scope);
      const symbol = find(names, wire.filler, assembly.scope);
      if (entry == null || symbol == null || !isEntry(entry)) continue;
      let item = found.find((f) => f.entry === entry && f.filler === symbol);
      if (item == null) {
        const isShared = found.some((f) => f.filler === symbol && f.entry === names.portOf(entry));
        if (symbol.kind !== "action" && !isShared) continue; // The check reports an adapter for a different port.
        item = { entry, filler: symbol, uses: partsUsedBy(names, wire.filler, assembly.scope), assemblies: [] };
        found.push(item);
      }
      item.assemblies.push(assembly.name);
    }
  }
  return found;
}

function adapters(names: NameTable): { entry: DeclaredSymbol; adapter: DeclaredSymbol }[] {
  return declared(names).flatMap((adapter) => {
    if (adapter.declaration.kind !== "adapter") return [];
    const entry = find(names, adapter.declaration.port, adapter.scope);
    return entry == null ? [] : [{ entry, adapter }];
  });
}

function usedBy(names: NameTable, adapter: DeclaredSymbol): DeclaredSymbol[] {
  if (adapter.declaration.kind !== "adapter") return [];
  return adapter.declaration.uses.map((path) => find(names, path, adapter.scope)).filter((s) => s != null);
}

export function declared(names: NameTable): DeclaredSymbol[] {
  return names.files().flatMap((file) => names.topLevel(file));
}

export function find(names: NameTable, path: Path, scope: DeclaredSymbol["scope"]): DeclaredSymbol | null {
  const found = names.resolve(path, scope);
  if (found.kind !== "found") return null;
  return found.symbol.kind === "unknown" || found.symbol.kind === "builtin" ? null : found.symbol;
}

/** What fills each port of an embedded system. `cell` is the part of the parent, if it is one. */
function wireTargets(
  names: NameTable,
  embed: DeclaredSymbol,
): { port: string; symbol: DeclaredSymbol; cell: string | null }[] {
  const parent = embed.scope;
  if (embed.declaration.kind !== "embed" || parent.kind === "file") return [];
  return embed.declaration.wires.flatMap(({ port, filler }) => {
    const portName = port.segments[0]!.text;
    const symbol = find(names, filler, parent);
    if (symbol == null) return [];
    if (symbol.kind === "port") return [{ port: portName, symbol, cell: symbol.name }];
    if (symbol.kind === "action") {
      const cell = filler.segments[0]!.text;
      return [{ port: portName, symbol: parent.members.get(cell) ?? symbol, cell }];
    }
    return usedBy(names, symbol).map((used) => {
      const sibling = embedsOf(parent).find((e) => names.embedded(e) === used);
      return { port: portName, symbol: used, cell: sibling?.name ?? null };
    });
  });
}

function embedsOf(owner: DeclaredSymbol): DeclaredSymbol[] {
  return [...owner.members.values()].filter((member) => member.kind === "embed");
}

class NeighborList {
  readonly items: Neighbor[] = [];

  add(neighbor: Omit<Neighbor, "cells">, cell?: string): void {
    let item = this.items.find((i) => i.id === neighbor.id);
    if (item == null) {
      item = { ...neighbor, cells: [] };
      this.items.push(item);
    }
    if (cell != null && !item.cells.includes(cell)) item.cells.push(cell);
  }
}

function root(symbol: DeclaredSymbol): Omit<Neighbor, "cells"> {
  return { id: rootId(symbol), label: symbol.name, symbol, address: [rootId(symbol)] };
}

function rootId(symbol: DeclaredSymbol): string {
  return `${fileOf(symbol)}:${symbol.name}`;
}

function sideOf(symbol: DeclaredSymbol): Side {
  if (symbol.declaration.internal) return "inside";
  switch (symbol.kind) {
    case "action":
      return "left";
    case "port":
    case "tool":
    case "endpoint":
      return "right";
    case "event":
      return "top";
    case "signal":
      return "bottom";
    default:
      return "inside";
  }
}
