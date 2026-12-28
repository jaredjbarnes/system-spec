import type { HiveCell, HiveLink } from "../../src/map";

/** The arrows in a hive. `hasMore` is true if the map hides some of them when nothing is selected. */
export interface Arrows {
  links: HiveLink[];
  hasMore: boolean;
}

/**
 * Chooses the arrows to draw. The lines from the embedded systems to the ports, and from the actions
 * to the things that they use, hide the other parts of the map. The map draws these only for the
 * selected cell, or when a person asks for all of them.
 */
export function arrowsOf(links: HiveLink[], cells: HiveCell[], selected: string | null, showsAll: boolean): Arrows {
  const ports = new Set(cells.filter((cell) => cell.kind === "port").map((cell) => cell.name));
  const isExtra = ({ kind, to }: HiveLink) => kind === "use" || (kind === "wire" && ports.has(to));
  return {
    links: links.filter((link) => showsAll || !isExtra(link) || link.from === selected || link.to === selected),
    hasMore: links.some(isExtra),
  };
}
