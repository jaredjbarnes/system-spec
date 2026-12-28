import { describe, expect, it } from "vitest";
import { open } from "../src/check";
import { type HiveCell, hiveCells, type MapNode, mapNodes, type Side, symbolAt } from "../src/map";
import { distance, honeycomb, NODE_RADIUS, nameLines, placeMap } from "../ui/src/layout";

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

  it("keeps two embedded systems apart", () => {
    const comb = honeycomb(cellsOf("system S { embed C a; embed C b; } system C {}"), CENTER, 100);
    const [a, b] = comb.cells.filter((c) => c.cell != null).map((c) => c.center);
    expect(distance(a!, b!)).toBeGreaterThan(comb.cellRadius * 3);
  });
});

describe("the full map", () => {
  it("puts a node to the left of its users, and takes long lines past the nodes between", () => {
    const { nodes: placed, edges } = placeMap(nodes("Api", "Agent", "Billing"), [
      { from: "Api", entry: "Pay", to: "Billing" },
      { from: "Api", entry: "Ask", to: "Agent" },
      { from: "Agent", entry: "Tool", to: "Billing" },
    ]);
    const x = (id: string) => placed.find((n) => n.id === id)!.center.x;
    expect(x("Api")).toBeGreaterThan(x("Agent"));
    expect(x("Agent")).toBeGreaterThan(x("Billing"));

    const agent = placed.find((n) => n.id === "Agent")!.center;
    const [pass] = edges[0]!.via;
    expect(pass!.x).toBe(agent.x);
    // `Pay` is before `Ask`, so its line goes above the agent and does not cross the other line.
    expect(pass!.y).toBeLessThan(agent.y - NODE_RADIUS);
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
