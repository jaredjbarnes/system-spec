import { describe, expect, it } from "vitest";
import { open } from "../src/check";
import { type HiveCell, hiveCells, type MapNode, mapNodes, type Side, symbolAt } from "../src/map";
import { arrangeCells, distance, honeycomb, NODE_RADIUS, nameLines, type PlacedMap, placeMap, ringsFor, untangleNeighbors } from "../ui/src/layout";

const CENTER = { x: 0, y: 0 };

function cellsOf(source: string): HiveCell[] {
  const { names } = open(new Map([["a.system", source]]));
  return hiveCells(names, symbolAt(names, ["a.system:S"])!);
}

function repeat(count: number, line: (i: number) => string): string {
  return Array.from({ length: count }, (_, i) => line(i)).join(" ");
}

function nodes(...ids: string[]): MapNode[] {
  const { names } = open(new Map([["a.system", ids.map((id) => `system ${id} {}`).join(" ")]]));
  return mapNodes(names).map((node) => ({ ...node, id: node.symbol.name }));
}

describe("honeycomb", () => {
  it.each([0, 1, 7, 40])("gives a place to each of %i actions and ports", (count) => {
    const cells = cellsOf(`system S { ${repeat(count, (i) => `action A${i}(); port P${i}(); data D${i} {}`)} }`);
    const comb = honeycomb(cells, CENTER, 100);
    const placed = comb.cells.flatMap((c) => (c.cell == null ? [] : [c.cell.name]));
    expect(placed.sort()).toEqual(cells.map((c) => c.name).sort());

    const centers = comb.cells.map((c) => c.center);
    const apart = comb.cellRadius * Math.sqrt(3);
    const overlaps = centers.some((a, i) => centers.slice(i + 1).some((b) => distance(a, b) <= apart));
    expect(overlaps).toBe(false);
  });

  it("puts each side in its direction", () => {
    const comb = honeycomb(cellsOf("system S { action A(); port P(); event E {} signal bool b; }"), CENTER, 100);
    const at = (side: Side) => comb.cells.find((c) => c.cell?.side === side)!.center;
    expect(at("left").x).toBeLessThan(-50);
    expect(at("right").x).toBeGreaterThan(50);
    expect(at("top").y).toBeLessThan(-50);
    expect(at("bottom").y).toBeGreaterThan(50);
  });

  it.each([
    ["one row for a few actions", 5, 0, 4, 1],
    ["two rows for many actions", 10, 5, 5, 2],
    ["as many rows as the inside permits", 28, 24, 8, 4],
    ["one row when the inside is full", 7, 30, 6, 1],
  ])("uses %s", (_, actions, data, rings, rows) => {
    const cells = cellsOf(`system S { ${repeat(actions, (i) => `action A${i}();`)} ${repeat(data, (i) => `data D${i} {}`)} }`);
    expect(ringsFor(cells)).toBe(rings);
    const placed = honeycomb(cells, CENTER, 100).cells.filter((c) => c.cell != null);
    const columns = new Set(placed.filter((c) => c.cell!.side === "left").map((c) => c.center.x.toFixed(3)));
    expect(columns.size).toBe(rows);
  });

  it.each([
    ["events", (i: number) => `event E${i} {}`, 6],
    ["signals", (i: number) => `signal bool s${i};`, 6],
    ["all four sides", (i: number) => `action A${i}(); port P${i}(); event E${i} {} signal bool s${i};`, 7],
  ])("puts 30 %s into rows, and each tile has its own place", (_, line, rings) => {
    const cells = cellsOf(`system S { ${repeat(30, line)} data D {} }`);
    expect(ringsFor(cells)).toBe(rings);
    const comb = honeycomb(cells, CENTER, 100);
    const placed = comb.cells.flatMap((c) => (c.cell == null ? [] : [c]));
    expect(placed.map((c) => c.cell!.name).sort()).toEqual(cells.map((c) => c.name).sort());
    const places = new Set(comb.cells.map(({ center }) => `${center.x.toFixed(3)},${center.y.toFixed(3)}`));
    expect(places.size).toBe(comb.cells.length);
    // Each side stays on its side of the center.
    for (const { cell, center } of placed) {
      if (cell!.side === "top") expect(center.y).toBeLessThan(0);
      if (cell!.side === "bottom") expect(center.y).toBeGreaterThan(0);
      if (cell!.side === "left") expect(center.x).toBeLessThan(0);
      if (cell!.side === "right") expect(center.x).toBeGreaterThan(0);
    }
  });

  it("keeps the arrows between the rows and the inside free", () => {
    const comb = honeycomb(cellsOf(`system S { ${repeat(28, (i) => `action A${i}();`)} ${repeat(24, (i) => `data D${i} {}`)} }`), CENTER, 100);
    const on = (side: Side) => comb.cells.filter((c) => c.cell?.side === side).map((c) => c.center);
    const nearest = Math.min(...on("left").flatMap((a) => on("inside").map((b) => distance(a, b))));
    expect(nearest).toBeGreaterThan(comb.cellRadius * Math.sqrt(3) * 1.5);
  });

  it("keeps two embedded systems apart", () => {
    const comb = honeycomb(cellsOf("system S { embed C a; embed C b; } system C {}"), CENTER, 100);
    const [a, b] = comb.cells.filter((c) => c.cell != null).map((c) => c.center);
    expect(distance(a!, b!)).toBeGreaterThan(comb.cellRadius * 3);
  });
});

/** Counts the lines that cross between two columns. It uses the order of the entries of a node. */
function crosses({ nodes: placed, edges }: PlacedMap): number {
  const node = (id: string) => placed.find((n) => n.id === id)!;
  const segments = edges.flatMap(({ from, entry, to, via }) => {
    const { center, entries } = node(from);
    const start = { x: center.x, y: center.y + entries.indexOf(entry) / 100 };
    const stops = [start, ...via, node(to).center];
    return stops.slice(1).map((end, i) => ({ start: stops[i]!, end }));
  });
  return segments
    .flatMap((a, i) => segments.slice(i + 1).map((b) => [a, b] as const))
    .filter(([a, b]) => a.start.x === b.start.x && (a.start.y - b.start.y) * (a.end.y - b.end.y) < 0).length;
}

const edge = (from: string, entry: string, to: string) => ({ from, entry, to });

describe("the crosses", () => {
  it.each([
    ["nodes in the opposite order", ["A", "B", "C", "X", "Y", "Z"], [edge("A", "P", "Z"), edge("B", "P", "Y"), edge("C", "P", "X")]],
    ["ports in the opposite order", ["A", "B", "X", "Y"], [edge("A", "P", "Y"), edge("A", "Q", "X"), edge("B", "P", "Y")]],
    ["a long line", ["A", "B", "M", "X"], [edge("A", "P", "M"), edge("A", "Q", "X"), edge("B", "P", "X"), edge("M", "P", "X")]],
    [
      "three columns",
      ["A", "B", "M", "N", "X", "Y"],
      [edge("A", "P", "N"), edge("B", "P", "M"), edge("N", "P", "X"), edge("M", "P", "Y")],
    ],
  ])("are absent for %s", (_, ids, edges) => {
    expect(crosses(placeMap(nodes(...ids), edges))).toBe(0);
  });

  it("keeps the order of the text when there is nothing to improve", () => {
    const { nodes: placed } = placeMap(nodes("A", "B", "C"), []);
    expect(placed.map((n) => n.center.y)).toEqual([...placed.map((n) => n.center.y)].sort((a, b) => a - b));
  });

  it("are absent around one system, and a port with no line keeps its place", () => {
    const cells = cellsOf("system S { port P(); port Q(); port R(); port T(); }");
    const [symbol] = nodes("X");
    const item = (id: string, ...entries: string[]) => ({ id, label: id, address: [id], symbol: symbol!.symbol, cells: entries });
    const result = untangleNeighbors(cells, { left: [], right: [item("X", "T"), item("Y", "P", "R")] });
    expect(result.neighbors.right.map((n) => n.id)).toEqual(["Y", "X"]);
    expect(result.cells.map((cell) => cell.name)).toEqual(["P", "Q", "R", "T"]);

    const mixed = untangleNeighbors(cells, { left: [], right: [item("X", "R"), item("Y", "P", "T")] });
    const order = mixed.neighbors.right.flatMap((n) => n.cells);
    expect(mixed.cells.map((cell) => cell.name).filter((name) => name !== "Q")).toEqual(order);
    expect(mixed.cells[1]!.name).toBe("Q");
  });

  it("does not lose a cell when it changes the order", () => {
    const cells = cellsOf("system S { action A(); port P(); port Q(); }");
    expect(arrangeCells(cells, ["Q", "P"]).map((cell) => cell.name)).toEqual(["A", "Q", "P"]);
  });
});

describe("the full map", () => {
  it("puts a node to the right of its users, and takes long lines past the nodes between", () => {
    const { nodes: placed, edges } = placeMap(nodes("Api", "Agent", "Billing"), [
      { from: "Api", entry: "Pay", to: "Billing" },
      { from: "Api", entry: "Ask", to: "Agent" },
      { from: "Agent", entry: "Tool", to: "Billing" },
    ]);
    const x = (id: string) => placed.find((n) => n.id === id)!.center.x;
    expect(x("Api")).toBeLessThan(x("Agent"));
    expect(x("Agent")).toBeLessThan(x("Billing"));

    const agent = placed.find((n) => n.id === "Agent")!.center;
    const [pass] = edges[0]!.via;
    expect(pass!.x).toBe(agent.x);
    // `Pay` is before `Ask`, so its line goes above the agent and does not cross the other line.
    expect(pass!.y).toBeLessThan(agent.y - NODE_RADIUS);
  });

  it("puts a node after its longest chain of users", () => {
    const { nodes: placed } = placeMap(nodes("D", "C", "B", "A"), [edge("A", "P", "B"), edge("A", "Q", "D"), edge("B", "P", "C"), edge("C", "P", "D")]);
    expect([...placed].sort((a, b) => a.center.x - b.center.x).map((n) => n.id)).toEqual(["A", "B", "C", "D"]);
  });

  it("starts a loop at the node that comes first", () => {
    const { nodes: placed } = placeMap(nodes("C", "B", "Api"), [edge("Api", "P", "B"), edge("B", "P", "C"), edge("C", "P", "B")]);
    expect([...placed].sort((a, b) => a.center.x - b.center.x).map((n) => n.id)).toEqual(["Api", "B", "C"]);
  });

  // Each step has two ways, so there are 2 ** 100 chains. A visit to each chain does not end.
  it("does not visit each chain", () => {
    const ids = Array.from({ length: 101 }, (_, i) => `N${i}`);
    const steps = ids.slice(1).flatMap((to, i) => [edge(ids[i]!, "P", to), edge(ids[i]!, "Q", to)]);
    const { nodes: placed } = placeMap(nodes(...ids), steps);
    expect(new Set(placed.map((n) => n.center.x)).size).toBe(101);
  });

  it("places systems that use each other", () => {
    const { nodes: placed } = placeMap(nodes("A", "B"), [
      { from: "A", entry: "P", to: "B" },
      { from: "B", entry: "P", to: "A" },
    ]);
    expect(distance(placed[0]!.center, placed[1]!.center)).toBeGreaterThan(NODE_RADIUS * 2);
  });
});

it.each([
  ["Pay", ["Pay"]],
  ["CalculateTotal", ["Calculate", "Total"]],
  ["outstanding_balance", ["outstanding_", "balance"]],
  ["HTTPServer", ["HTTPServer"]],
  ["checkout", ["checkout"]],
])("divides %s into lines", (name, lines) => {
  expect(nameLines(name)).toEqual(lines);
});
