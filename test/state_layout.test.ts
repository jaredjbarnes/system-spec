import { expect, it } from "vitest";
import type { Move } from "../src/states";
import { placeStates, START } from "../ui/src/state_layout";

/** Reads "A > B Go" as a move. `new` is data that does not exist yet. */
function moves(...lines: string[]): Move[] {
  return lines.map((line) => {
    const [from, , to, action, failure] = line.split(" ");
    return { from: from === "new" ? null : from!, to: to!, action: { name: action } as Move["action"], failure: failure ?? null, part: "all" };
  });
}

it("puts the states in the order that data goes through them, and the unmade states last", () => {
  const { states } = placeStates(["Lost", "End", "Middle", "First"], moves("new > First Make", "First > Middle Go", "Middle > End Stop"));
  expect(states.map(({ name, made }) => [name, made])).toEqual([["First", true], ["Middle", true], ["End", true], ["Lost", false]]);
});

it("puts moves to a later state above the line, and all other moves below it", () => {
  const { arcs } = placeStates(["A", "B"], moves("new > A Make", "A > B Go", "B > A Back", "A > A Stay"));
  expect(arcs.map(({ from, to, side }) => [from, to, side])).toEqual(
    expect.arrayContaining([[START, 0, "above"], [0, 1, "above"], [1, 0, "below"], [0, 0, "below"]]),
  );
});

it("gives different lanes to arcs that overlap, with the short arc nearest to the line", () => {
  const { arcs } = placeStates(["A", "B", "C"], moves("new > A Make", "A > C Jump", "A > B Go", "B > C Go"));
  const lane = (from: number, to: number) => arcs.find((arc) => arc.from === from && arc.to === to)!.lane;
  expect([lane(START, 0), lane(0, 1), lane(1, 2), lane(0, 2)]).toEqual([0, 0, 0, 1]);
});

it("joins the actions that make the same move, but not a success with a failure", () => {
  const { arcs } = placeStates(["A"], moves("A > A Go", "A > A Stay", "A > A Go No"));
  expect(arcs.map(({ labels, failure }) => ({ labels, failure }))).toEqual([
    { labels: ["Go", "Stay"], failure: false },
    { labels: ["Go, No"], failure: true },
  ]);
});

it("tells the start of an action from its end", () => {
  const [start, end] = moves("A > B Go", "B > A Go");
  const { arcs } = placeStates(["A", "B"], [{ ...start!, part: "start" }, { ...end!, part: "end" }]);
  expect(arcs.map(({ labels }) => labels)).toEqual([["Go starts"], ["Go ends"]]);
});
