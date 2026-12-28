import type { HiveLink } from "../../src/map";

/** The arrows that the map hides until a person asks for them. They are many, and they hide the map. */
export const EXTRA_ARROWS = ["use", "wire"] as const;
export type ExtraArrow = (typeof EXTRA_ARROWS)[number];

export interface Arrows {
  links: HiveLink[];
  /** The hidden kinds that this place has, and if a person asked for all the arrows of that kind. */
  extras: { kind: ExtraArrow; isShown: boolean }[];
}

/**
 * Chooses the arrows to draw. A reaction shows what occurs in the system, so its arrow is always
 * there. The other arrows are there for the selected tile, and for the kinds in `shown`.
 */
export function arrowsOf(links: HiveLink[], selected: string | null, shown: ReadonlySet<ExtraArrow>): Arrows {
  return {
    links: links.filter(
      ({ from, to, kind }) => kind === "reaction" || shown.has(kind) || from === selected || to === selected,
    ),
    extras: EXTRA_ARROWS.filter((kind) => links.some((link) => link.kind === kind)).map((kind) => ({
      kind,
      isShown: shown.has(kind),
    })),
  };
}
