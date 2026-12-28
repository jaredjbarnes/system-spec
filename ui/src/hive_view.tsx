import { type HiveCell, hiveCells } from "../../src/map";
import type { DeclaredSymbol, NameTable } from "../../src/name_table";
import { useCloseness } from "./canvas";
import { type Honeycomb, hexagon, honeycomb, labelSize, nameLines, type Point } from "./layout";

/** Cells that look smaller than this have no text. */
const MIN_LABEL_RADIUS = 24;
/** Hives with cells that look smaller than this do not show their parts. This also stops the recursion. */
const MIN_CELL_RADIUS = 1.5;

export interface CellHandlers {
  selected: string | null;
  onClick(name: string): void;
}

/** Draws a system, agent or API. An embedded system in a cell is drawn in the same way. */
export function HiveView(props: {
  names: NameTable;
  owner: DeclaredSymbol;
  /** The cells in a different order from the text. */
  cells?: HiveCell[];
  center: Point;
  radius: number;
  handlers?: CellHandlers;
}) {
  const { names, owner, center, radius, handlers } = props;
  const closeness = useCloseness();
  const comb = honeycomb(props.cells ?? hiveCells(names, owner), center, radius);
  if (comb.cellRadius * closeness < MIN_CELL_RADIUS) return <Outline owner={owner} comb={comb} />;
  return (
    <g>
      <Outline owner={owner} comb={comb} />
      {comb.cells.map(({ cell, center: at }) =>
        cell == null ? (
          <polygon key={`${at.x},${at.y}`} className="cell is-empty" points={hexagon(at, comb.cellRadius, "flat")} />
        ) : (
          <CellView key={cell.name} names={names} cell={cell} center={at} radius={comb.cellRadius} handlers={handlers} />
        ),
      )}
    </g>
  );
}

function Outline({ owner, comb }: { owner: DeclaredSymbol; comb: Honeycomb }) {
  const external = owner.declaration.kind === "system" && owner.declaration.external;
  return (
    <polygon
      className={`outline outline-${owner.kind}${external ? " is-external" : ""}`}
      points={hexagon(comb.center, comb.radius, "pointy")}
    />
  );
}

function CellView(props: {
  names: NameTable;
  cell: HiveCell;
  center: Point;
  radius: number;
  handlers?: CellHandlers;
}) {
  const { names, cell, center, radius, handlers } = props;
  const closeness = useCloseness();
  const body = (
    <>
      <polygon className={`cell cell-${cell.kind}`} points={hexagon(center, radius, "flat")} />
      {cell.inner && <HiveView names={names} owner={cell.inner} center={center} radius={radius * 0.74} />}
      {radius * closeness >= MIN_LABEL_RADIUS && <CellLabel name={cell.name} center={center} radius={radius} over={cell.inner != null} />}
    </>
  );
  if (handlers == null) return <g>{body}</g>;
  return (
    // biome-ignore lint/a11y/useSemanticElements: an SVG group cannot be a button element.
    <g
      role="button"
      tabIndex={0}
      aria-label={`${cell.kind} ${cell.name}`}
      className={`is-active${handlers.selected === cell.name ? " is-selected" : ""}`}
      aria-pressed={handlers.selected === cell.name}
      onClick={() => handlers.onClick(cell.name)}
      onKeyDown={(event) => event.key === "Enter" && handlers.onClick(cell.name)}
    >
      <title>{`${cell.kind} ${cell.name}`}</title>
      {body}
    </g>
  );
}

function CellLabel(props: { name: string; center: Point; radius: number; over: boolean }) {
  const { name, center, radius, over } = props;
  const lines = nameLines(name);
  const size = labelSize(lines, radius);
  const lineHeight = size * 1.15;
  return (
    <text className={`cell-label${over ? " is-over" : ""}`} textAnchor="middle" fontSize={size}>
      {lines.map((line, i) => (
        <tspan key={line} x={center.x} y={center.y + size * 0.35 + (i - (lines.length - 1) / 2) * lineHeight}>
          {line}
        </tspan>
      ))}
    </text>
  );
}
