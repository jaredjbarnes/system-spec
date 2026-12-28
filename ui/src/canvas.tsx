import type { Point } from "./layout";

/** A smooth line through the points. It leaves each point, and comes to the next one, in one direction. */
export function Line({ points, direction = "right" }: { points: Point[]; direction?: "left" | "right" }) {
  const sign = direction === "right" ? 1 : -1;
  const [start, ...rest] = points;
  let previous = start!;
  let path = `M${previous.x},${previous.y}`;
  for (const point of rest) {
    const bend = sign * Math.max(30, Math.abs(point.x - previous.x) / 2);
    path += ` C${previous.x + bend},${previous.y} ${point.x - bend},${point.y} ${point.x},${point.y}`;
    previous = point;
  }
  return <path className="line" markerEnd="url(#arrow)" d={path} />;
}

/** Scales the drawing to the space that is available. */
export function Canvas({ points, margin, children }: { points: Point[]; margin: number; children: React.ReactNode }) {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const left = Math.min(...xs) - margin;
  const top = Math.min(...ys) - margin;
  const width = Math.max(...xs) + margin - left;
  const height = Math.max(...ys) + margin - top;
  return (
    <svg className="map" viewBox={`${left} ${top} ${width} ${height}`} role="group" aria-label="Map">
      <defs>
        {["arrow", "arrow-wire", "arrow-reaction"].map((id) => (
          <marker key={id} id={id} className={id} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
            <path d="M0,0 L10,5 L0,10 z" />
          </marker>
        ))}
      </defs>
      {children}
    </svg>
  );
}
