// Geometry only. A hive is a honeycomb of flat-top cells in a pointy-top hexagon.
import type { HiveCell, MapEdge, MapNode, Neighbors, Side } from "../../src/map";

export interface Point {
  x: number;
  y: number;
}

export interface PlacedCell {
  center: Point;
  /** Null when the place is empty. */
  cell: HiveCell | null;
}

export interface Honeycomb {
  center: Point;
  /** The radius of the outline. */
  radius: number;
  cellRadius: number;
  cells: PlacedCell[];
}

const SQRT3 = Math.sqrt(3);
const CELL_GAP = 1.04;
const SIDES: Side[] = ["left", "right", "top", "bottom", "inside"];

export function hexagon(center: Point, radius: number, top: "flat" | "pointy"): string {
  const start = top === "flat" ? 0 : -30;
  return Array.from({ length: 6 }, (_, i) => {
    const angle = ((60 * i + start) * Math.PI) / 180;
    return `${(center.x + radius * Math.cos(angle)).toFixed(2)},${(center.y + radius * Math.sin(angle)).toFixed(2)}`;
  }).join(" ");
}

/** A smaller hive has one row, because more rows save almost nothing there. */
const MIN_STACKED_RINGS = 4;

interface HiveSize {
  rings: number;
  rows: number;
}

/**
 * The smallest size that a hive can have. The outer ring is the public side and the ports. A long
 * side goes into more rows, and each row is one ring nearer to the center. An empty ring stays
 * between the rows and the cells inside, so the arrows have space.
 */
function sizeFor(cells: readonly HiveCell[]): HiveSize {
  const count = (side: Side) => cells.filter((cell) => cell.side === side).length;
  const tall = Math.max(count("left"), count("right"));
  const wide = Math.max(count("top"), count("bottom"));
  const inside = count("inside");
  let innerRings = 0; // The rings around the center cell that the cells inside use.
  while (inside > 1 + 3 * innerRings * (innerRings + 1)) innerRings++;

  const fits = ({ rings, rows }: HiveSize) => {
    const ringsOfRows = Array.from({ length: rows }, (_, row) => rings - row);
    const space = rows === 1 ? innerRings < rings : rings >= MIN_STACKED_RINGS && innerRings < rings - rows;
    return space && tall <= sum(ringsOfRows.map((ring) => ring + 1)) && wide <= sum(ringsOfRows.map((ring) => 2 * ring - 1));
  };
  // With fewer than two rings, the outer ring does not look like an edge.
  for (let rings = 2; ; rings++) {
    for (let rows = 1; rows < rings; rows++) if (fits({ rings, rows })) return { rings, rows };
  }
}

export function ringsFor(cells: readonly HiveCell[]): number {
  return sizeFor(cells).rings;
}

export function outlineRadius(rings: number, cellRadius: number): number {
  return cellRadius * SQRT3 * rings * CELL_GAP;
}

/** Puts the cells in a hive of the given size. The outline goes through the outer row. */
export function honeycomb(cells: readonly HiveCell[], center: Point, radius: number): Honeycomb {
  const { rings, rows } = sizeFor(cells);
  const cellRadius = radius / outlineRadius(rings, 1);
  const places = placesFor({ rings, rows }, center, cellRadius);
  return {
    center,
    radius,
    cellRadius,
    cells: SIDES.flatMap((side) => {
      const items = cells.filter((cell) => cell.side === side);
      if (side === "inside") return placeInside(items, places.inside, cellRadius);
      // The outer row fills first. The items of a row go in the middle of the row.
      return places[side].flatMap((row) => {
        const inRow = items.splice(0, row.length);
        const first = Math.floor((row.length - inRow.length) / 2);
        return row.map((place, i) => ({ center: place, cell: inRow[i - first] ?? null }));
      });
    }),
  };
}

/**
 * Fills the inside from the center. Embedded systems have links between them, so each one goes as
 * far as possible from the others.
 */
function placeInside(items: readonly HiveCell[], places: readonly Point[], cellRadius: number): PlacedCell[] {
  const embeds = items.filter((cell) => cell.kind === "embed");
  const others = items.filter((cell) => cell.kind !== "embed");
  const near = places.filter((place) => distance(place, places[0]!) <= cellRadius * SQRT3 * CELL_GAP * 2.01);
  const pool = near.length >= embeds.length ? near : places;
  const chosen: Point[] = [];
  for (const _ of embeds) {
    const free = pool.filter((place) => !chosen.includes(place));
    const space = (place: Point) => Math.min(...chosen.map((other) => distance(place, other)));
    const first = embeds.length === 1 ? free[0]! : (free[1] ?? free[0]!);
    chosen.push(chosen.length === 0 ? first : free.reduce((best, place) => (space(place) > space(best) + 0.01 ? place : best)));
  }
  const rest = places.filter((place) => !chosen.includes(place));
  return [
    ...embeds.map((cell, i) => ({ center: chosen[i]!, cell })),
    ...rest.map((center, i) => ({ center, cell: others[i] ?? null })),
  ];
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** The rows of each side go from the outer row to the inner row. */
type Places = Record<Exclude<Side, "inside">, Point[][]> & { inside: Point[] };

function placesFor({ rings, rows }: HiveSize, center: Point, cellRadius: number): Places {
  const all: { q: number; ring: number; point: Point }[] = [];
  for (let q = -rings; q <= rings; q++) {
    for (let r = Math.max(-rings, -q - rings); r <= Math.min(rings, -q + rings); r++) {
      all.push({
        q,
        ring: Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)),
        point: {
          x: center.x + cellRadius * 1.5 * q * CELL_GAP,
          y: center.y + cellRadius * SQRT3 * (r + q / 2) * CELL_GAP,
        },
      });
    }
  }
  const points = (places: typeof all) => places.map((place) => place.point);
  const down = (a: Point, b: Point) => a.y - b.y;
  const across = (a: Point, b: Point) => a.x - b.x;
  const rowsOf = (isOnSide: (place: (typeof all)[number]) => boolean, order: typeof down) =>
    Array.from({ length: rows }, (_, row) => points(all.filter((place) => place.ring === rings - row && isOnSide(place))).sort(order));
  const isMiddle = ({ q, ring }: (typeof all)[number]) => Math.abs(q) !== ring;
  return {
    left: rowsOf(({ q, ring }) => q === -ring, down),
    right: rowsOf(({ q, ring }) => q === ring, down),
    top: rowsOf((place) => isMiddle(place) && place.point.y < center.y, across),
    bottom: rowsOf((place) => isMiddle(place) && place.point.y > center.y, across),
    inside: points(all.filter((place) => place.ring <= rings - rows).sort((a, b) => a.ring - b.ring)),
  };
}

// ─── The full map ───────────────────────────────────────────

export const NODE_RADIUS = 110;
/** The space from the center of a node to its name. It includes the cells that go past the outline. */
export const LABEL_OFFSET = 46;
const COLUMN_WIDTH = NODE_RADIUS * 3.4;
const NODE_HEIGHT = NODE_RADIUS * 2 + 110;
const PASS_HEIGHT = 50;

export interface PlacedNode extends MapNode {
  center: Point;
  /** The names of the connected cells, from the top to the bottom. */
  entries: string[];
}

export interface PlacedEdge extends MapEdge {
  /** The points between the two nodes. The line goes through them, and not through other nodes. */
  via: Point[];
}

export interface PlacedMap {
  nodes: PlacedNode[];
  edges: PlacedEdge[];
}

/** One item in a column: a node, or the place where a long line goes past the nodes. */
interface Slot {
  id: string;
  node: MapNode | null;
}

/** A part of a line, from a slot to a slot in the next column. */
interface Segment {
  from: string;
  to: string;
}

/** Puts each node to the right of the nodes that use it, with few crosses between the lines. */
export function placeMap(nodes: readonly MapNode[], edges: readonly MapEdge[]): PlacedMap {
  const columnOf = columnsOf(nodes, edges);
  const columns: Slot[][] = Array.from({ length: Math.max(0, ...columnOf.values()) + 1 }, () => []);
  for (const node of nodes) columns[columnOf.get(node.id)!]!.push({ id: node.id, node });

  const segments: Segment[] = [];
  const passes = edges.map((edge) => {
    const end = columnOf.get(edge.to)!;
    const ids: string[] = [];
    for (let column = columnOf.get(edge.from)! + 1; column < end; column++) {
      const id = `${edge.from}.${edge.entry} ${edge.to} ${column}`;
      columns[column]!.push({ id, node: null });
      ids.push(id);
    }
    const stops = [edge.from, ...ids, edge.to];
    // A line that goes back to a previous column has no segments, so it does not change the order.
    if (columnOf.get(edge.from)! < end) stops.slice(1).forEach((to, i) => segments.push({ from: stops[i]!, to }));
    return { edge, ids };
  });

  const heights = heightsOf(untangle(columns, segments));
  const at = (id: string, column: number): Point => ({ x: column * COLUMN_WIDTH, y: heights.get(id)! });
  const placedEdges = passes.map(({ edge, ids }) => ({
    ...edge,
    via: ids.map((id, i) => at(id, columnOf.get(edge.from)! + 1 + i)),
  }));
  return {
    nodes: nodes.map((node) => {
      const next = ({ to, via }: PlacedEdge) => via[0]?.y ?? heights.get(to)!;
      const lines = placedEdges.filter((edge) => edge.from === node.id).map((edge) => ({ entry: edge.entry, y: next(edge) }));
      return { ...node, center: at(node.id, columnOf.get(node.id)!), entries: byHeight(lines) };
    }),
    edges: placedEdges,
  };
}

/** The height of each slot. The slots of a column go around the middle. */
function heightsOf(columns: readonly Slot[][]): Map<string, number> {
  const heights = new Map<string, number>();
  for (const slots of columns) {
    const height = (slot: Slot) => (slot.node == null ? PASS_HEIGHT : NODE_HEIGHT);
    let y = -slots.reduce((sum, slot) => sum + height(slot), 0) / 2;
    for (const slot of slots) {
      heights.set(slot.id, y + height(slot) / 2);
      y += height(slot);
    }
  }
  return heights;
}

const SWEEPS = 8;

/**
 * Finds an order for each column that gives few crosses, and then short lines. The best order of
 * all is too slow to find, so this does two things. It moves the slots near the slots that they
 * connect to, and then it exchanges two adjacent slots while that helps. An exchange that does not
 * help does not occur, so the order of the files stays when it is equally good.
 */
function untangle(columns: Slot[][], segments: readonly Segment[]): Slot[][] {
  let best = columns;
  let bestCost = costOf(columns, segments);
  const keep = (candidate: Slot[][]) => {
    const cost = costOf(candidate, segments);
    if (!isBetter(cost, bestCost)) return false;
    best = candidate;
    bestCost = cost;
    return true;
  };

  let current = columns;
  for (let sweep = 0; sweep < SWEEPS; sweep++) {
    const isForward = sweep % 2 === 0;
    const order = columns.map((_, i) => (isForward ? i : columns.length - 1 - i));
    for (const column of order) {
      const heights = heightsOf(current);
      const target = ({ id }: Slot) => {
        const linked = segments.flatMap(({ from, to }) => (isForward ? (to === id ? [from] : []) : from === id ? [to] : []));
        return linked.length === 0 ? heights.get(id)! : average(linked.map((other) => heights.get(other)!));
      };
      current = current.map((slots, i) => (i === column ? [...slots].sort((a, b) => target(a) - target(b)) : slots));
    }
    keep(current);
  }

  let improved = true;
  while (improved) {
    improved = false;
    for (let column = 0; column < best.length; column++) {
      for (let i = 0; i + 1 < best[column]!.length; i++) {
        const slots = [...best[column]!];
        [slots[i], slots[i + 1]] = [slots[i + 1]!, slots[i]!];
        if (keep(best.map((other, c) => (c === column ? slots : other)))) improved = true;
      }
    }
  }
  return best;
}

interface Cost {
  crosses: number;
  length: number;
  /** The pairs of entries in one node that must change places. */
  moves: number;
}

function isBetter(a: Cost, b: Cost): boolean {
  if (a.crosses !== b.crosses) return a.crosses < b.crosses;
  if (Math.abs(a.length - b.length) > 0.01) return a.length < b.length;
  return a.moves < b.moves;
}

function costOf(columns: readonly Slot[][], segments: readonly Segment[]): Cost {
  const heights = heightsOf(columns);
  const columnOf = new Map(columns.flatMap((slots, i) => slots.map((slot) => [slot.id, i] as const)));
  const lines = segments.map(({ from, to }) => ({ column: columnOf.get(from)!, start: heights.get(from)!, end: heights.get(to)! }));
  let crosses = 0;
  let moves = 0;
  lines.forEach((a, i) => {
    for (const b of lines.slice(i + 1)) {
      if (a.column !== b.column) continue;
      if ((a.start - b.start) * (a.end - b.end) < 0) crosses++;
      if (a.start === b.start && a.end > b.end) moves++;
    }
  });
  return { crosses, moves, length: lines.reduce((sum, line) => sum + Math.abs(line.start - line.end), 0) };
}

/** The entries in the order of the things that they connect to. Then their lines do not cross. */
function byHeight(lines: readonly { entry: string; y: number }[]): string[] {
  const heights = new Map<string, number[]>();
  for (const { entry, y } of lines) heights.set(entry, [...(heights.get(entry) ?? []), y]);
  return [...heights].sort(([, a], [, b]) => average(a) - average(b)).map(([entry]) => entry);
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function average(values: readonly number[]): number {
  return sum(values) / values.length;
}

/** Puts the connected cells in the given order. The other cells keep their places. */
export function arrangeCells(cells: readonly HiveCell[], entries: readonly string[]): HiveCell[] {
  const isConnected = (cell: HiveCell) => entries.includes(cell.name);
  const connected = cells.filter(isConnected).sort((a, b) => entries.indexOf(a.name) - entries.indexOf(b.name));
  return cells.map((cell) => (isConnected(cell) ? connected.shift()! : cell));
}

/**
 * The column of each node: the longest chain of users before it. It visits each edge one time, because
 * the number of chains can be very large. An edge that closes a loop does not count.
 */
function columnsOf(nodes: readonly MapNode[], edges: readonly MapEdge[]): Map<string, number> {
  const targets = new Map(nodes.map(({ id }) => [id, new Set<string>()]));
  for (const { from, to } of edges) targets.get(from)!.add(to);
  const used = new Set(edges.map((edge) => edge.to));

  const open = new Set<string>();
  const usersLast: string[] = [];
  const visited = new Set<string>();
  const visit = (id: string) => {
    if (visited.has(id)) return;
    visited.add(id);
    open.add(id);
    for (const to of targets.get(id)!) {
      if (open.has(to)) targets.get(id)!.delete(to);
      else visit(to);
    }
    open.delete(id);
    usersLast.push(id);
  };
  // A loop starts at the node that the other nodes use first.
  for (const { id } of nodes) if (!used.has(id)) visit(id);
  for (const { id } of nodes) visit(id);

  const columns = new Map(nodes.map(({ id }) => [id, 0]));
  for (const id of usersLast.reverse()) {
    for (const to of targets.get(id)!) columns.set(to, Math.max(columns.get(to)!, columns.get(id)! + 1));
  }
  return columns;
}

// ─── One hive and its neighbors ─────────────────────────────

export const FOCUS_CELL_RADIUS = 46;
export const NEIGHBOR_RADIUS = 58;

export function placeNeighbors({ left, right }: Neighbors, radius: number): Map<string, Point> {
  const x = radius + FOCUS_CELL_RADIUS + NEIGHBOR_RADIUS + 90;
  const column = (side: "left" | "right", items: Neighbors["left"]) =>
    items.map(({ id }, i): [string, Point] => [
      `${side}:${id}`,
      { x: side === "left" ? -x : x, y: (i - (items.length - 1) / 2) * NEIGHBOR_RADIUS * 3.5 },
    ]);
  return new Map([...column("left", left), ...column("right", right)]);
}

/** Orders the used systems by their ports, and then the ports by their systems, so few lines cross. */
export function untangleNeighbors(cells: readonly HiveCell[], neighbors: Neighbors): { cells: HiveCell[]; neighbors: Neighbors } {
  const placeOf = (name: string) => cells.findIndex((cell) => cell.name === name);
  const height = (item: Neighbors["right"][number]) => average(item.cells.map(placeOf));
  const right = [...neighbors.right].sort((a, b) => height(a) - height(b));
  const entries = byHeight(right.flatMap((item, y) => item.cells.map((entry) => ({ entry, y }))));
  return { cells: arrangeCells(cells, entries), neighbors: { left: neighbors.left, right } };
}

// ─── Text ───────────────────────────────────────────────────

/** Divides a name into lines at capital letters and at `_`, so it fits in a cell. */
export function nameLines(name: string, maxLength = 11): string[] {
  const words = name.match(/[A-Z]+(?![a-z])|[A-Z]?[^A-Z_]+_?|_/g) ?? [name];
  const lines: string[] = [];
  for (const word of words) {
    const last = lines.at(-1);
    if (last != null && last.length + word.length <= maxLength) lines[lines.length - 1] = last + word;
    else lines.push(word);
  }
  return lines;
}

/** The size of the text, so the longest line fits in a flat-top cell. A letter is 0.6 of the size. */
export function labelSize(lines: readonly string[], cellRadius: number): number {
  const longest = Math.max(...lines.map((line) => line.length));
  return Math.min(11.5, cellRadius * 0.36, (cellRadius * 1.7) / (longest * 0.6));
}
