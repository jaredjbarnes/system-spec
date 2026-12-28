import { useMemo } from "react";
import {
  type Address,
  type HiveLink,
  hiveCells,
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
import { type MapPresenter, neighborName } from "./map_presenter";

interface ViewProps {
  names: NameTable;
  presenter: MapPresenter;
}

export function FullMapView({ names, presenter, selected }: ViewProps & { selected: string | null }) {
  const { nodes, edges } = useMemo(() => placeMap(mapNodes(names), mapEdges(names)), [names]);
  const at = new Map(nodes.map((node) => [node.id, node]));
  const cellsOf = ({ symbol, entries }: PlacedNode) => arrangeCells(hiveCells(names, symbol), entries);
  const entryPoint = ({ from, entry }: MapEdge) => {
    const node = at.get(from)!;
    const comb = honeycomb(cellsOf(node), node.center, NODE_RADIUS);
    return shift(comb.cells.find((place) => place.cell?.name === entry)!.center, comb.cellRadius);
  };
  return (
    <Canvas camera={presenter.cameraAt([])} points={[...nodes.flatMap((node) => around(node.center, NODE_RADIUS + 36, NODE_RADIUS + 76)), ...edges.flatMap((edge) => edge.via)]} margin={16} onEmptyClick={() => presenter.clearSelection()}>
      {edges.map((edge) => (
        <Line
          key={`${edge.from}.${edge.entry} ${edge.to}`}
          isFocused={edge.from === selected || edge.to === selected}
          points={[entryPoint(edge), ...edge.via, shift(at.get(edge.to)!.center, -NODE_RADIUS - 16)]}
        />
      ))}
      {nodes.map((node) => {
        const { id, symbol, center } = node;
        return (
        <Door key={id} label={symbol.name} tag={tagOf(symbol)} center={center} radius={NODE_RADIUS} isSelected={id === selected} onClick={() => presenter.click(id)}>
          <HiveView names={names} owner={symbol} cells={cellsOf(node)} center={center} radius={NODE_RADIUS} />
        </Door>
        );
      })}
    </Canvas>
  );
}

export function SystemView(props: ViewProps & { address: Address; selected: string | null; links: HiveLink[] }) {
  const { names, presenter, address, selected, links } = props;
  const owner = symbolAt(names, address)!;
  const { cells, neighbors } = untangleNeighbors(hiveCells(names, owner), neighborsOf(names, address));
  const radius = outlineRadius(ringsFor(cells), FOCUS_CELL_RADIUS);
  const center = { x: 0, y: 0 };
  const comb = honeycomb(cells, center, radius);
  const cellAt = new Map(comb.cells.flatMap((c) => (c.cell == null ? [] : [[c.cell.name, c.center] as const])));

  const places = placeNeighbors(neighbors, radius);
  const reach = radius + FOCUS_CELL_RADIUS;

  const neighbor = (side: "left" | "right", item: Neighbor) => {
    const name = neighborName(side, item.id);
    const place = places.get(name)!;
    return (
      <Door key={name} label={item.label} tag={tagOf(item.symbol)} center={place} radius={NEIGHBOR_RADIUS} isSelected={name === selected} onClick={() => presenter.click(name)}>
        {item.symbol.kind === "port" ? (
          <polygon className="cell cell-port" points={hexagon(place, NEIGHBOR_RADIUS * 0.6, "flat")} />
        ) : (
          <HiveView names={names} owner={hiveOf(names, item)} center={place} radius={NEIGHBOR_RADIUS} />
        )}
      </Door>
    );
  };

  return (
    <Canvas camera={presenter.cameraAt(address)} points={[...around(center, reach), ...[...places.values()].flatMap((place) => around(place, NEIGHBOR_RADIUS + 24, NEIGHBOR_RADIUS + 52))]} margin={16} onEmptyClick={() => presenter.clearSelection()}>
      {neighbors.left.map((item) => (
        <Line key={item.id} isFocused={selected === neighborName("left", item.id)} points={[shift(places.get(`left:${item.id}`)!, NEIGHBOR_RADIUS + 12), { x: -reach, y: 0 }]} />
      ))}
      {neighbors.right.flatMap((item) =>
        item.cells.map((cell) => (
          <Line
            key={`${item.id} ${cell}`}
            isFocused={selected === cell || selected === neighborName("right", item.id)}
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
          onClick: (name) => presenter.click(name),
        }}
      />
      {links.map(({ from, to, kind }) => (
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

/** A hexagon for a different place. The first click selects it, and the second click opens it. */
function Door(props: {
  label: string;
  tag: string;
  center: Point;
  radius: number;
  isSelected: boolean;
  onClick(): void;
  children: React.ReactNode;
}) {
  const { label, tag, center, radius, isSelected, onClick, children } = props;
  const labelOffset = (LABEL_OFFSET * radius) / NODE_RADIUS + 6;
  return (
    // biome-ignore lint/a11y/useSemanticElements: an SVG group cannot be a button element.
    <g
      role="button"
      tabIndex={0}
      aria-label={`${tag} ${label}`}
      aria-pressed={isSelected}
      className={`is-active${isSelected ? " is-selected" : ""}`}
      onClick={onClick}
      onKeyDown={(event) => event.key === "Enter" && onClick()}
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

function InnerLine({ from, to, kind }: { from: Point; to: Point; kind: HiveLink["kind"] }) {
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
