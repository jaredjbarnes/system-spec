// The geometry of a state machine. The states are on one line, and the moves are arcs.
import type { Move } from "../../src/states";

export interface PlacedState {
  name: string;
  /** The position on the line, from 0. */
  index: number;
  /** False when no action makes this state. */
  made: boolean;
}

export interface Arc {
  /** The position of the state. The start of new data is at -1. */
  from: number;
  to: number;
  labels: string[];
  failure: boolean;
  /** A move to a later state is above the line. All other moves are below it. */
  side: "above" | "below";
  /** Arcs on one side that overlap have different lanes. Lane 0 is the nearest to the line. */
  lane: number;
}

export const START = -1;

export function placeStates(states: readonly string[], moves: readonly Move[]): { states: PlacedState[]; arcs: Arc[] } {
  const order = orderOf(states, moves);
  const indexOf = (state: string | null) => (state == null ? START : order.indexOf(state));

  const arcs: Arc[] = [];
  for (const { from, to, action, failure, part } of moves) {
    const arc = { from: indexOf(from), to: indexOf(to), failure: failure != null };
    const name = part === "all" ? action.name : `${action.name} ${part}s`;
    const label = failure == null ? name : `${name}, ${failure}`;
    const same = arcs.find((a) => a.from === arc.from && a.to === arc.to && a.failure === arc.failure);
    if (same == null) arcs.push({ ...arc, labels: [label], side: arc.to > arc.from ? "above" : "below", lane: 0 });
    else if (!same.labels.includes(label)) same.labels.push(label);
  }
  // Short arcs come first, so a long arc goes around them.
  arcs.sort((a, b) => width(a) - width(b));
  arcs.forEach((arc, i) => {
    const near = arcs.slice(0, i).filter((other) => other.side === arc.side && overlap(other, arc));
    while (near.some((other) => other.lane === arc.lane)) arc.lane++;
  });
  return {
    states: order.map((name, index) => ({ name, index, made: moves.some((move) => move.to === name) })),
    arcs,
  };
}

/** The order in which data can go through the states. A state that no action makes is last. */
function orderOf(states: readonly string[], moves: readonly Move[]): string[] {
  const order: string[] = [];
  let current: (string | null)[] = [null];
  while (current.length > 0) {
    const next = states.filter(
      (state) => !order.includes(state) && moves.some((move) => move.to === state && current.includes(move.from)),
    );
    order.push(...next);
    current = next;
  }
  return [...order, ...states.filter((state) => !order.includes(state))];
}

function width(arc: Arc): number {
  return Math.abs(arc.to - arc.from);
}

function overlap(a: Arc, b: Arc): boolean {
  const [aStart, aEnd] = extent(a);
  const [bStart, bEnd] = extent(b);
  return aStart < bEnd && bStart < aEnd;
}

function extent({ from, to }: Arc): [number, number] {
  return from === to ? [from - 0.4, from + 0.4] : [Math.min(from, to), Math.max(from, to)];
}
