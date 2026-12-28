import type { HiveLink } from "../../src/map";

/** The arrows in a hive. `hasMore` is true if the map hides some of them when nothing is selected. */
export interface Arrows {
  links: HiveLink[];
  hasMore: boolean;
}

/**
 * Chooses the arrows to draw. A reaction shows what occurs in the system, so its arrow is always
 * there. The other arrows are many, and they hide the map. The map draws these only for the selected
 * tile, or when a person asks for all of them.
 */
export function arrowsOf(links: HiveLink[], selected: string | null, showsAll: boolean): Arrows {
  const isExtra = ({ kind }: HiveLink) => kind !== "reaction";
  return {
    links: links.filter((link) => showsAll || !isExtra(link) || link.from === selected || link.to === selected),
    hasMore: links.some(isExtra),
  };
}
