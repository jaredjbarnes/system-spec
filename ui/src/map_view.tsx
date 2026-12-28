import { useMemo } from "react";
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
  neighborsOf,
  symbolAt,
} from "../../src/map";
import type { NameTable } from "../../src/name_table";
import { around, Canvas, Line } from "./canvas";
import { HiveView } from "./hive_view";
import {
  arrangeCells,
  FOCUS_CELL_RADIUS,
  hexagon,
  honeycomb,
  LABEL_OFFSET,
  NEIGHBOR_RADIUS,
  NODE_RADIUS,
  outlineRadius,
  placeNeighbors,
  type PlacedNode,
  placeMap,
  type Point,
  ringsFor,
  untangleNeighbors,
} from "./layout";
import type { MapPresenter } from "./map_presenter";

interface ViewProps {
  names: NameTable;
  presenter: MapPresenter;
}

export function FullMapView({ names, presenter }: ViewProps) {
  const { nodes, edges } = useMemo(() => placeMap(mapNodes(names), mapEdges(names)), [names]);
  const at = new Map(nodes.map((node) => [node.id, node]));
  const cellsOf = ({ symbol, entries }: PlacedNode) => arrangeCells(hiveCells(names, symbol), entries);
  const entryPoint = ({ from, entry }: MapEdge) => {
    const node = at.get(from)!;
    const comb = honeycomb(cellsOf(node), node.center, NODE_RADIUS);
    return shift(comb.cells.find((place) => place.cell?.name === entry)!.center, comb.cellRadius);
  };
  return (
    <Canvas camera={presenter.cameraAt([])} points={[...nodes.flatMap((node) => around(node.center, NODE_RADIUS + 36, NODE_RADIUS + 76)), ...edges.flatMap((edge) => edge.via)]} margin={16}>
      {edges.map((edge) => (
        <Line
          key={`${edge.from}.${edge.entry} ${edge.to}`}
          points={[entryPoint(edge), ...edge.via, shift(at.get(edge.to)!.center, -NODE_RADIUS - 16)]}
        />
      ))}
      {nodes.map((node) => {
        const { id, symbol, center } = node;
        return (
        <Door key={id} label={symbol.name} tag={tagOf(symbol)} center={center} radius={NODE_RADIUS} onOpen={() => presenter.open([id])}>
          <HiveView names={names} owner={symbol} cells={cellsOf(node)} center={center} radius={NODE_RADIUS} />
        </Door>
        );
      })}
    </Canvas>
  );
}

export function SystemView(props: ViewProps & { address: Address; selected: string | null }) {
  const { names, presenter, address, selected } = props;
  const owner = symbolAt(names, address)!;
  const { cells, neighbors } = untangleNeighbors(hiveCells(names, owner), neighborsOf(names, address));
  const radius = outlineRadius(ringsFor(cells), FOCUS_CELL_RADIUS);
  const center = { x: 0, y: 0 };
  const comb = honeycomb(cells, center, radius);
  const cellAt = new Map(comb.cells.flatMap((c) => (c.cell == null ? [] : [[c.cell.name, c.center] as const])));

  const places = placeNeighbors(neighbors, radius);
  const reach = radius + FOCUS_CELL_RADIUS;

  const onCell = (cell: HiveCell) => {
    if (cell.inner != null) presenter.open([...address, cell.name]);
    else if (isData(cell.symbol)) presenter.open(addressOf(cell.symbol));
    else presenter.select(cell.name);
  };

  const neighbor = (side: "left" | "right", item: Neighbor) => {
    const place = places.get(`${side}:${item.id}`)!;
    return (
      <Door key={`${side}:${item.id}`} label={item.label} tag={tagOf(item.symbol)} center={place} radius={NEIGHBOR_RADIUS} onOpen={() => presenter.open(item.address)}>
        {item.symbol.kind === "port" ? (
          <polygon className="cell cell-port" points={hexagon(place, NEIGHBOR_RADIUS * 0.6, "flat")} />
        ) : (
          <HiveView names={names} owner={hiveOf(names, item)} center={place} radius={NEIGHBOR_RADIUS} />
        )}
      </Door>
    );
  };

  return (
    <Canvas camera={presenter.cameraAt(address)} points={[...around(center, reach), ...[...places.values()].flatMap((place) => around(place, NEIGHBOR_RADIUS + 24, NEIGHBOR_RADIUS + 52))]} margin={16}>
      {neighbors.left.map((item) => (
        <Line key={item.id} points={[shift(places.get(`left:${item.id}`)!, NEIGHBOR_RADIUS + 12), { x: -reach, y: 0 }]} />
      ))}
      {neighbors.right.flatMap((item) =>
        item.cells.map((cell) => (
          <Line
            key={`${item.id} ${cell}`}
            points={[
              shift(cellAt.get(cell) ?? { x: radius, y: 0 }, FOCUS_CELL_RADIUS),
              shift(places.get(`right:${item.id}`)!, -NEIGHBOR_RADIUS - 12),
            ]}
          />
        )),
      )}
      <HiveView
        names={names}
        owner={owner}
        cells={cells}
        center={center}
        radius={radius}
        handlers={{
          selected,
          onCell,
        }}
      />
      {/* An action can use many things. The lines of all the actions together would hide the map. */}
      {hiveLinks(names, owner).filter(({ from, to, kind }) => kind !== "use" || from === selected || to === selected).map(({ from, to, kind }) => (
        <InnerLine key={`${kind} ${from} ${to}`} kind={kind} from={cellAt.get(from)!} to={cellAt.get(to)!} />
      ))}
      {neighbors.left.map((item) => neighbor("left", item))}
      {neighbors.right.map((item) => neighbor("right", item))}
    </Canvas>
  );
}

function hiveOf(names: NameTable, item: Neighbor) {
  return (item.symbol.kind === "embed" ? names.embedded(item.symbol) : null) ?? item.symbol;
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

function InnerLine({ from, to, kind }: { from: Point; to: Point; kind: "wire" | "reaction" | "use" }) {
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
