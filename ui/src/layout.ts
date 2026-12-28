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

/** The number of rings that a hive needs. The outer ring is the public side and the ports. */
export function ringsFor(cells: readonly HiveCell[]): number {
  const count = (side: Side) => cells.filter((cell) => cell.side === side).length;
  const fits = (n: number) =>
    Math.max(count("left"), count("right")) <= n + 1 &&
    Math.max(count("top"), count("bottom")) <= 2 * n - 1 &&
    count("inside") <= 1 + 3 * n * (n - 1);
  let rings = 2; // With fewer rings, the outer ring does not look like an edge.
  while (!fits(rings)) rings++;
  return rings;
}

export function outlineRadius(rings: number, cellRadius: number): number {
  return cellRadius * SQRT3 * rings * CELL_GAP;
}

/** Puts the cells in a hive of the given size. The outline goes through the outer cells. */
export function honeycomb(cells: readonly HiveCell[], center: Point, radius: number): Honeycomb {
  const rings = ringsFor(cells);
  const cellRadius = radius / outlineRadius(rings, 1);
  const places = placesFor(rings, center, cellRadius);
  return {
    center,
    radius,
    cellRadius,
    cells: SIDES.flatMap((side) => {
      const items = cells.filter((cell) => cell.side === side);
      if (side === "inside") return placeInside(items, places.inside, cellRadius);
      // The items of a side go in the middle of the side.
      const first = Math.floor((places[side].length - items.length) / 2);
      return places[side].map((place, i) => ({ center: place, cell: items[i - first] ?? null }));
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

function placesFor(rings: number, center: Point, cellRadius: number): Record<Side, Point[]> {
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
  const outer = all.filter((place) => place.ring === rings);
  const points = (places: typeof all) => places.map((place) => place.point);
  const down = (a: Point, b: Point) => a.y - b.y;
  const across = (a: Point, b: Point) => a.x - b.x;
  const middle = outer.filter((place) => Math.abs(place.q) !== rings);
  return {
    left: points(outer.filter((place) => place.q === -rings)).sort(down),
    right: points(outer.filter((place) => place.q === rings)).sort(down),
    top: points(middle.filter((place) => place.point.y < center.y)).sort(across),
    bottom: points(middle.filter((place) => place.point.y > center.y)).sort(across),
    inside: points(all.filter((place) => place.ring < rings).sort((a, b) => a.ring - b.ring)),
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
  /** The slots in the previous column that connect to this one. */
  before: { id: string; order: number }[];
}

/** Puts each node to the left of the nodes that use it, because ports are on the left. */
export function placeMap(nodes: readonly MapNode[], edges: readonly MapEdge[]): PlacedMap {
  const columnOf = new Map(nodes.map((node) => [node.id, depth(node.id, edges, new Set())]));
  const columns: Slot[][] = Array.from({ length: Math.max(0, ...columnOf.values()) + 1 }, () => []);
  for (const node of nodes) columns[columnOf.get(node.id)!]!.push({ id: node.id, node, before: [] });

  const passes = edges.map((edge, order) => {
    const start = columnOf.get(edge.from)!;
    const end = columnOf.get(edge.to)!;
    const ids: string[] = [];
    let previous = edge.from;
    for (let column = start + 1; column < end; column++) {
      const id = `${edge.from}.${edge.entry} ${edge.to} ${column}`;
      columns[column]!.push({ id, node: null, before: [{ id: previous, order }] });
      ids.push(id);
      previous = id;
    }
    if (end > start) columns[end]!.find((slot) => slot.id === edge.to)!.before.push({ id: previous, order });
    return { edge, ids };
  });

  const at = new Map<string, Point>();
  columns.forEach((slots, column) => {
    // A slot goes near the average height of the slots that connect to it. This prevents most
    // crosses. The order of the ports decides between slots that connect to the same node.
    const target = (slot: Slot) =>
      slot.before.reduce((sum, { id, order }) => sum + (at.get(id)?.y ?? 0) + order / edges.length, 0) / Math.max(1, slot.before.length);
    const sorted = column === 0 ? slots : [...slots].sort((a, b) => target(a) - target(b));
    const height = (slot: Slot) => (slot.node == null ? PASS_HEIGHT : NODE_HEIGHT);
    let y = -sorted.reduce((sum, slot) => sum + height(slot), 0) / 2;
    for (const slot of sorted) {
      at.set(slot.id, { x: -column * COLUMN_WIDTH, y: y + height(slot) / 2 });
      y += height(slot);
    }
  });

  return {
    nodes: nodes.map((node) => ({ ...node, center: at.get(node.id)! })),
    edges: passes.map(({ edge, ids }) => ({ ...edge, via: ids.map((id) => at.get(id)!) })),
  };
}

/** The longest chain of users. A chain that comes back to a node stops there. */
function depth(id: string, edges: readonly MapEdge[], visited: ReadonlySet<string>): number {
  const next = new Set(visited).add(id);
  const users = edges.filter((edge) => edge.to === id && !next.has(edge.from));
  return Math.max(0, ...users.map((edge) => 1 + depth(edge.from, edges, next)));
}

// ─── One hive and its neighbors ─────────────────────────────

export const FOCUS_CELL_RADIUS = 46;
export const NEIGHBOR_RADIUS = 58;

/** The users go on the right, near the actions. The used systems go on the left, near the ports. */
export function placeNeighbors({ users, uses }: Neighbors, radius: number): Map<string, Point> {
  const x = radius + FOCUS_CELL_RADIUS + NEIGHBOR_RADIUS + 90;
  const column = (group: keyof Neighbors, items: Neighbors["users"]) =>
    items.map(({ id }, i): [string, Point] => [
      `${group}:${id}`,
      { x: group === "users" ? x : -x, y: (i - (items.length - 1) / 2) * NEIGHBOR_RADIUS * 3.5 },
    ]);
  return new Map([...column("users", users), ...column("uses", uses)]);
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
  return Math.min(11.5, (cellRadius * 1.7) / (longest * 0.6));
}
