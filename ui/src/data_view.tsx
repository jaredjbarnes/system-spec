import { type DataLink, dataDiagram } from "../../src/data";
import type { Address } from "../../src/map";
import type { DeclaredSymbol, NameTable } from "../../src/name_table";
import { Canvas, Line } from "./canvas";
import type { Point } from "./layout";
import type { MapPresenter } from "./map_presenter";
import { type Arc, placeStates, START } from "./state_layout";

const LETTER = 7.9;
const ROW = 28;
const HEAD = 38;
const PILL = 40;
const SIDE_GAP = 150;
const STATE_STEP = 210;
const STATE_WIDTH = 116;
const STATE_HEIGHT = 40;

/** Draws data: its fields, the data around it, and the states that actions move it through. */
export function DataView(props: { names: NameTable; data: DeclaredSymbol; address: Address; presenter: MapPresenter }) {
  const { names, data, address, presenter } = props;
  const { rows, usedBy, states, moves } = dataDiagram(names, data);
  const nameWidth = Math.max(0, ...rows.map((row) => row.name.length)) * LETTER;
  const typeWidth = Math.max(0, ...rows.map((row) => row.type.length)) * LETTER;
  const width = Math.max(220, nameWidth + typeWidth + 100, data.name.length * 9 + 40);
  const height = HEAD + rows.length * ROW + 8;
  const rowY = (i: number) => HEAD + i * ROW + ROW / 2 + 4;

  const links = unique(rows.flatMap((row) => row.links));
  const linkAt = column(links, width + SIDE_GAP, height);
  const usedWidth = Math.max(0, ...usedBy.map(pillWidth));
  const userAt = column(usedBy, -SIDE_GAP - usedWidth, height);

  const machine = placeStates(states, moves);
  const above = Math.max(-1, ...machine.arcs.filter((arc) => arc.side === "above").map((arc) => arc.lane));
  const line = Math.max(height, links.length * PILL * 1.5, usedBy.length * PILL * 1.5) + 110 + arcHeight(above);
  // The labels of an arc that is below the line continue down from the arc.
  const below = Math.max(0, ...machine.arcs.filter((arc) => arc.side === "below").map((arc) => arcHeight(arc.lane) + arc.labels.length * 15));
  const firstState = width / 2 - ((states.length - 1) * STATE_STEP) / 2;
  const stateAt = (index: number): Point => ({ x: firstState + index * STATE_STEP, y: line });

  const corners: Point[] = [
    { x: 0, y: 0 },
    { x: width, y: height },
    ...links.map((link) => ({ x: linkAt(link).x + pillWidth(link), y: linkAt(link).y })),
    ...usedBy.map(userAt),
  ];
  if (states.length > 0) {
    corners.push(stateAt(START), { x: stateAt(states.length - 1).x + STATE_WIDTH / 2, y: line + STATE_HEIGHT / 2 + below });
  }

  return (
    <Canvas camera={presenter.cameraAt(address)} points={corners} margin={50}>
      {usedBy.map((user) => (
        <Line key={user.address.join("/")} points={[{ x: userAt(user).x + pillWidth(user), y: userAt(user).y }, { x: 0, y: HEAD / 2 }]} />
      ))}
      {rows.flatMap((row, i) =>
        row.links.map((link) => <Line key={`${row.name} ${link.address.join("/")}`} points={[{ x: width, y: rowY(i) }, linkAt(link)]} />),
      )}

      <rect className="card" width={width} height={height} rx="8" />
      <path className="card-head" d={`M0,${HEAD} V8 Q0,0 8,0 H${width - 8} Q${width},0 ${width},8 V${HEAD} Z`} />
      <text className="card-title" x="16" y="25">
        {data.name}
      </text>
      {rows.map((row, i) => (
        <g key={row.name}>
          {i > 0 && <line className="row-line" x1="12" x2={width - 12} y1={rowY(i) - ROW / 2} y2={rowY(i) - ROW / 2} />}
          <text className="row-name" x="16" y={rowY(i) + 5}>
            {row.name}
          </text>
          {row.key && (
            <text className="row-key" x={24 + row.name.length * LETTER} y={rowY(i) + 5}>
              key
            </text>
          )}
          <text className="row-type" textAnchor="end" x={width - 16} y={rowY(i) + 5}>
            {row.type}
          </text>
        </g>
      ))}

      {usedBy.map((user) => (
        <Pill key={user.address.join("/")} link={user} at={userAt(user)} onOpen={() => presenter.open(user.address)} />
      ))}
      {links.map((link) => (
        <Pill key={link.address.join("/")} link={link} at={linkAt(link)} onOpen={() => presenter.open(link.address)} />
      ))}

      {machine.arcs.some((arc) => arc.from === START) && <circle className="start" cx={stateAt(START).x} cy={line} r="8" />}
      {machine.arcs.map((arc) => (
        <ArcView key={`${arc.from} ${arc.to} ${arc.failure}`} arc={arc} from={stateAt(arc.from)} to={stateAt(arc.to)} />
      ))}
      {machine.states.map(({ name, index, made }) => {
        const { x, y } = stateAt(index);
        return (
          <g key={name}>
            <polygon className={`state-shape${made ? "" : " is-unmade"}`} points={longHexagon(x - STATE_WIDTH / 2, y, STATE_WIDTH, STATE_HEIGHT)} />
            <text className="state-name" textAnchor="middle" x={x} y={y + 5}>
              {name}
            </text>
          </g>
        );
      })}
    </Canvas>
  );
}

function Pill({ link, at, onOpen }: { link: DataLink; at: Point; onOpen(): void }) {
  const width = pillWidth(link);
  return (
    // biome-ignore lint/a11y/useSemanticElements: an SVG group cannot be a button element.
    <g
      role="button"
      tabIndex={0}
      aria-label={`Open ${link.name}`}
      className="is-active"
      onClick={onOpen}
      onKeyDown={(event) => event.key === "Enter" && onOpen()}
    >
      <polygon className="link-shape" points={longHexagon(at.x, at.y, width, PILL)} />
      <text className="link-name" textAnchor="middle" x={at.x + width / 2} y={at.y + 5}>
        {link.name}
      </text>
    </g>
  );
}

function ArcView({ arc, from, to }: { arc: Arc; from: Point; to: Point }) {
  const up = arc.side === "above" ? -1 : 1;
  const reach = arcHeight(arc.lane);
  const edge = from.y + (up * STATE_HEIGHT) / 2;
  const top = edge + up * reach;
  const loop = arc.from === arc.to;
  // An arc leaves on the side of its target, so arcs in two directions do not touch.
  const lean = Math.sign(to.x - from.x) * 24;
  const start = { x: loop ? from.x - 44 : arc.from === START ? from.x : from.x + lean, y: arc.from === START ? from.y - 10 : edge };
  const end = { x: loop ? to.x - 8 : to.x - lean, y: edge };
  // A curve goes to 3/4 of the height of its control points.
  const control = edge + (up * reach * 4) / 3;
  return (
    <g>
      <path
        className={`move${arc.failure ? " is-failure" : ""}`}
        markerEnd="url(#arrow)"
        d={`M${start.x},${start.y} C${start.x},${control} ${end.x},${control} ${end.x},${end.y}`}
      />
      {arc.labels.map((label, i) => (
        <text key={label} className="move-label" textAnchor="middle" x={(start.x + end.x) / 2} y={top + 4 + up * i * 15}>
          {label}
        </text>
      ))}
    </g>
  );
}

function arcHeight(lane: number): number {
  return 34 + lane * 42;
}

function pillWidth(link: DataLink): number {
  return link.name.length * LETTER + 48;
}

/** Puts items in a column that has the same middle as the card. */
function column(items: DataLink[], x: number, height: number): (item: DataLink) => Point {
  return (item) => {
    const index = items.findIndex((other) => sameLink(other, item));
    return { x, y: height / 2 + (index - (items.length - 1) / 2) * PILL * 1.5 };
  };
}

function unique(links: DataLink[]): DataLink[] {
  return links.filter((link, i) => i === links.findIndex((other) => sameLink(other, link)));
}

function sameLink(a: DataLink, b: DataLink): boolean {
  return a.address.join("/") === b.address.join("/");
}

function longHexagon(x: number, y: number, width: number, height: number): string {
  const half = height / 2;
  const cut = height * 0.3;
  return [
    [x, y], [x + cut, y - half], [x + width - cut, y - half], [x + width, y], [x + width - cut, y + half], [x + cut, y + half],
  ].map((point) => point.join(",")).join(" ");
}
