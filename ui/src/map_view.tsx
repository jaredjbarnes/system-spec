import {
  type Address,
  addressOf,
  type HiveCell,
  hiveCells,
  hiveLinks,
  isData,
  type MapEdge,
  mapEdges,
  mapNodes,
  type Neighbor,
  type Neighbors,
  neighborsOf,
  symbolAt,
} from "../../src/map";
import type { NameTable } from "../../src/name_table";
import { Canvas, Line } from "./canvas";
import { HiveView } from "./hive_view";
import {
  FOCUS_CELL_RADIUS,
  hexagon,
  honeycomb,
  LABEL_OFFSET,
  NEIGHBOR_RADIUS,
  NODE_RADIUS,
  outlineRadius,
  placeNeighbors,
  placeMap,
  type Point,
  ringsFor,
} from "./layout";
import type { MapPresenter } from "./map_presenter";

interface ViewProps {
  names: NameTable;
  presenter: MapPresenter;
}

export function FullMapView({ names, presenter }: ViewProps) {
  const { nodes, edges } = placeMap(mapNodes(names), mapEdges(names));
  const at = new Map(nodes.map((node) => [node.id, node]));
  const entryPoint = ({ from, entry }: MapEdge) => {
    const { symbol, center } = at.get(from)!;
    const comb = honeycomb(hiveCells(names, symbol), center, NODE_RADIUS);
    return shift(comb.cells.find((place) => place.cell?.name === entry)!.center, -comb.cellRadius);
  };
  return (
    <Canvas points={[...nodes.map((node) => node.center), ...edges.flatMap((edge) => edge.via)]} margin={NODE_RADIUS + 70}>
      {edges.map((edge) => (
        <Line
          key={`${edge.from}.${edge.entry} ${edge.to}`}
          direction="left"
          points={[entryPoint(edge), ...edge.via, shift(at.get(edge.to)!.center, NODE_RADIUS + 16)]}
        />
      ))}
      {nodes.map(({ id, symbol, center }) => (
        <Door key={id} label={symbol.name} tag={tagOf(symbol)} center={center} radius={NODE_RADIUS} onOpen={() => presenter.open([id])}>
          <HiveView names={names} owner={symbol} center={center} radius={NODE_RADIUS} />
        </Door>
      ))}
    </Canvas>
  );
}

export function SystemView(props: ViewProps & { address: Address; selected: string | null }) {
  const { names, presenter, address, selected } = props;
  const owner = symbolAt(names, address)!;
  const cells = hiveCells(names, owner);
  const radius = outlineRadius(ringsFor(cells), FOCUS_CELL_RADIUS);
  const center = { x: 0, y: 0 };
  const comb = honeycomb(cells, center, radius);
  const cellAt = new Map(comb.cells.flatMap((c) => (c.cell == null ? [] : [[c.cell.name, c.center] as const])));

  const neighbors = neighborsOf(names, address);
  const places = placeNeighbors(neighbors, radius);
  const reach = radius + FOCUS_CELL_RADIUS;

  const onCell = (cell: HiveCell) => {
    if (cell.inner != null) presenter.open([...address, cell.name]);
    else if (isData(cell.symbol)) presenter.open(addressOf(cell.symbol));
    else presenter.select(cell.name);
  };

  const neighbor = (group: keyof Neighbors, item: Neighbor) => {
    const place = places.get(`${group}:${item.id}`)!;
    return (
      <Door key={`${group}:${item.id}`} label={item.label} tag={tagOf(item.symbol)} center={place} radius={NEIGHBOR_RADIUS} onOpen={() => presenter.open(item.address)}>
        {item.symbol.kind === "port" ? (
          <polygon className="cell cell-port" points={hexagon(place, NEIGHBOR_RADIUS * 0.6, "flat")} />
        ) : (
          <HiveView names={names} owner={hiveOf(names, item)} center={place} radius={NEIGHBOR_RADIUS} />
        )}
      </Door>
    );
  };

  return (
    <Canvas points={[{ x: -reach, y: -reach }, { x: reach, y: reach }, ...places.values()]} margin={NEIGHBOR_RADIUS + 40}>
      {neighbors.users.map((item) => (
        <Line key={item.id} direction="left" points={[shift(places.get(`users:${item.id}`)!, -NEIGHBOR_RADIUS - 12), { x: reach, y: 0 }]} />
      ))}
      {neighbors.uses.flatMap((item) =>
        item.cells.map((cell) => (
          <Line
            key={`${item.id} ${cell}`}
            direction="left"
            points={[
              shift(cellAt.get(cell) ?? { x: -radius, y: 0 }, -FOCUS_CELL_RADIUS),
              shift(places.get(`uses:${item.id}`)!, NEIGHBOR_RADIUS + 12),
            ]}
          />
        )),
      )}
      <HiveView
        names={names}
        owner={owner}
        center={center}
        radius={radius}
        handlers={{
          selected,
          onCell,
        }}
      />
      {hiveLinks(names, owner).map(({ from, to, kind }) => (
        <InnerLine key={`${kind} ${from} ${to}`} kind={kind} from={cellAt.get(from)!} to={cellAt.get(to)!} />
      ))}
      {neighbors.users.map((item) => neighbor("users", item))}
      {neighbors.uses.map((item) => neighbor("uses", item))}
    </Canvas>
  );
}

function hiveOf(names: NameTable, item: Neighbor) {
  return (item.symbol.kind === "embed" ? names.embeddedSystem(item.symbol) : null) ?? item.symbol;
}

function tagOf(symbol: Neighbor["symbol"]): string {
  const external = symbol.declaration.kind === "system" && symbol.declaration.external;
  return external ? "external system" : symbol.kind;
}

function shift(point: Point, x: number): Point {
  return { x: point.x + x, y: point.y };
}

/** A hexagon that opens a different place. */
function Door(props: {
  label: string;
  tag: string;
  center: Point;
  radius: number;
  onOpen(): void;
  children: React.ReactNode;
}) {
  const { label, tag, center, radius, onOpen, children } = props;
  const labelOffset = (LABEL_OFFSET * radius) / NODE_RADIUS + 6;
  return (
    // biome-ignore lint/a11y/useSemanticElements: an SVG group cannot be a button element.
    <g
      role="button"
      tabIndex={0}
      aria-label={`Open ${label}`}
      className="is-active"
      onClick={onOpen}
      onKeyDown={(event) => event.key === "Enter" && onOpen()}
    >
      {children}
      <text className="door-label" textAnchor="middle" x={center.x} y={center.y + radius + labelOffset}>
        {label}
      </text>
      <text className="door-tag" textAnchor="middle" x={center.x} y={center.y + radius + labelOffset + 17}>
        {tag}
      </text>
    </g>
  );
}

function InnerLine({ from, to, kind }: { from: Point; to: Point; kind: "wire" | "reaction" }) {
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  const step = { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
  const trim = FOCUS_CELL_RADIUS * 0.72;
  const start = { x: from.x + step.x * trim, y: from.y + step.y * trim };
  const end = { x: to.x - step.x * trim, y: to.y - step.y * trim };
  const bend = length * 0.12;
  const middle = { x: (start.x + end.x) / 2 - step.y * bend, y: (start.y + end.y) / 2 + step.x * bend };
  return (
    <path
      className={`line line-${kind}`}
      markerEnd={`url(#arrow-${kind})`}
      d={`M${start.x},${start.y} Q${middle.x},${middle.y} ${end.x},${end.y}`}
    />
  );
}
