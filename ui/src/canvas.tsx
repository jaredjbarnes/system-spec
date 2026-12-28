import { useSignalValue } from "@j13b/react-state";
import { Button, Caption, HStack } from "@j13b/ui";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { type Camera, isPinch, wheelZoom } from "./camera";
import type { Point } from "./layout";

const ZOOM_STEP = 1.5;
/** A pointer that moves less than this is a click. */
const DRAG_START = 4;
const KEY_PAN = 60;

const Closeness = createContext(1);

/** How much a person zoomed in, in steps of 1.4. Steps keep the number of new drawings small. */
export function useCloseness(): number {
  return useContext(Closeness);
}

/** A smooth line through the points, from left to right. */
export function Line({ points, isFocused = false }: { points: Point[]; isFocused?: boolean }) {
  const [start, ...rest] = points;
  let previous = start!;
  let path = `M${previous.x},${previous.y}`;
  for (const point of rest) {
    const bend = Math.max(30, Math.abs(point.x - previous.x) / 2);
    path += ` C${previous.x + bend},${previous.y} ${point.x - bend},${point.y} ${point.x},${point.y}`;
    previous = point;
  }
  return <path className={`line${isFocused ? " is-focused" : ""}`} markerEnd={`url(#arrow${isFocused ? "-focus" : ""})`} d={path} />;
}

/** The corners of the space that an item uses. The names are below the items, so `below` can be larger. */
export function around({ x, y }: Point, size: number, below = size): Point[] {
  return [
    { x: x - size, y: y - size },
    { x: x + size, y: y + below },
  ];
}

/** Scales the drawing to the space that is available. A person can zoom and move it. */
export function Canvas(props: { camera: Camera; points: Point[]; margin: number; onEmptyClick?(): void; children: React.ReactNode }) {
  const { camera, points, margin, onEmptyClick, children } = props;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const left = Math.min(...xs) - margin;
  const top = Math.min(...ys) - margin;
  const width = Math.max(...xs) + margin - left;
  const height = Math.max(...ys) + margin - top;

  const svg = useRef<SVGSVGElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; start: Point; last: Point; moved: boolean } | null>(null);
  const { zoom, x, y } = useSignalValue(camera.viewBroadcast);

  useLayoutEffect(() => camera.setBox({ left, top, width, height }), [camera, left, top, width, height]);

  // A scroll belongs to the browser until a person clicks the map, so a swipe can go back. Each place
  // has its own canvas, so a new place starts with this off.
  const [scrollZooms, setScrollZooms] = useState(false);
  useEffect(() => {
    if (!scrollZooms) return;
    const onPointer = (event: PointerEvent) => {
      if (!area.current!.contains(event.target as Node) && !svg.current!.contains(event.target as Node)) setScrollZooms(false);
    };
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setScrollZooms(false);
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [scrollZooms]);

  // React listens for the wheel in a way that cannot stop the zoom of the browser.
  useEffect(() => {
    const element = svg.current!;
    const onWheel = (event: WheelEvent) => {
      if (!scrollZooms && !isPinch(event)) return;
      event.preventDefault();
      camera.zoomBy(wheelZoom(event), drawingPoint(element, event));
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [camera, scrollZooms]);

  const onPointerDown = (event: React.PointerEvent) => {
    if (event.button !== 0 || !event.isPrimary) return;
    const at = { x: event.clientX, y: event.clientY };
    drag.current = { id: event.pointerId, start: at, last: at, moved: false };
  };
  const onPointerMove = (event: React.PointerEvent) => {
    const current = drag.current;
    if (current == null || current.id !== event.pointerId || event.buttons === 0) return;
    const at = { x: event.clientX, y: event.clientY };
    if (!current.moved) {
      if (Math.hypot(at.x - current.start.x, at.y - current.start.y) < DRAG_START) return;
      current.moved = true;
      svg.current!.setPointerCapture(event.pointerId);
    }
    const scale = svg.current!.getScreenCTM()!.a;
    camera.panBy({ x: (at.x - current.last.x) / scale, y: (at.y - current.last.y) / scale });
    current.last = at;
  };
  // The browser sends a click after a drag. It must not open a cell.
  const onClickCapture = (event: React.MouseEvent) => {
    if (drag.current?.moved) event.stopPropagation();
    drag.current = null;
  };
  // A click on a cell opens or selects it. Only a click on empty space is for the map.
  const onClick = (event: React.MouseEvent) => {
    if ((event.target as Element).closest('[role="button"]') == null) {
      setScrollZooms(true);
      onEmptyClick?.();
    }
  };
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const command = {
      "+": () => camera.zoomBy(ZOOM_STEP),
      "=": () => camera.zoomBy(ZOOM_STEP),
      "-": () => camera.zoomBy(1 / ZOOM_STEP),
      "0": () => camera.fit(),
      ArrowLeft: () => camera.panBy({ x: KEY_PAN, y: 0 }),
      ArrowRight: () => camera.panBy({ x: -KEY_PAN, y: 0 }),
      ArrowUp: () => camera.panBy({ x: 0, y: KEY_PAN }),
      ArrowDown: () => camera.panBy({ x: 0, y: -KEY_PAN }),
    }[event.key];
    if (command == null) return;
    event.preventDefault();
    command();
  };

  return (
    <>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: the keys zoom and move the map. */}
      <svg
        ref={svg}
        className={`map${zoom > 1 ? " is-zoomed" : ""}${scrollZooms ? " is-live" : ""}`}
        viewBox={`${left} ${top} ${width} ${height}`}
        role="group"
        aria-label="Map"
        tabIndex={0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onClickCapture={onClickCapture}
        onClick={onClick}
        onKeyDown={onKeyDown}
      >
        <defs>
          {["arrow", "arrow-wire", "arrow-reaction", "arrow-use", "arrow-change", "arrow-read", "arrow-send", "arrow-expose", "arrow-focus"].map((id) => (
            <marker key={id} id={id} className={id} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
              <path d="M0,0 L10,5 L0,10 z" />
            </marker>
          ))}
        </defs>
        <g transform={`translate(${x} ${y}) scale(${zoom})`} style={{ "--thin": 1 / Math.sqrt(zoom) } as React.CSSProperties}>
          <Closeness.Provider value={2 ** (Math.floor(Math.log2(zoom) * 2) / 2)}>{children}</Closeness.Provider>
        </g>
      </svg>
      <HStack ref={area} className="zoom-controls" width="auto" gap="4px" vAlign="center">
        <Caption>{scrollZooms ? "Scroll zooms. Esc stops it." : "Click the map to zoom with scroll"}</Caption>
        <Button hierarchy="secondary" aria-label="Zoom out" disabled={zoom === 1} onClick={() => camera.zoomBy(1 / ZOOM_STEP)}>
          −
        </Button>
        <Button hierarchy="secondary" disabled={zoom === 1} onClick={() => camera.fit()}>
          Fit
        </Button>
        <Button hierarchy="secondary" aria-label="Zoom in" onClick={() => camera.zoomBy(ZOOM_STEP)}>
          +
        </Button>
      </HStack>
    </>
  );
}

/** The point below the pointer, in the units of the drawing before the zoom. */
function drawingPoint(svg: SVGSVGElement, { clientX, clientY }: MouseEvent): Point {
  const { x, y } = new DOMPoint(clientX, clientY).matrixTransform(svg.getScreenCTM()!.inverse());
  return { x, y };
}
