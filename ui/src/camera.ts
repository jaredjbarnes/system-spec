import { type IBroadcast, Signal } from "@j13b/state";
import type { Point } from "./layout";

/** The part of the drawing that is on the screen. A point `p` of the drawing is at `p * zoom + x`. */
export interface View {
  zoom: number;
  x: number;
  y: number;
}

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The full drawing fits on the screen. */
export const FIT: View = { zoom: 1, x: 0, y: 0 };

/** At the largest zoom, the screen shows this many units of the drawing. */
const CLOSEST = 200;
const MIN_LARGEST_ZOOM = 4;

export function largestZoom(box: Box): number {
  return Math.max(MIN_LARGEST_ZOOM, Math.max(box.width, box.height) / CLOSEST);
}

/** Changes the zoom. The part of the drawing below `at` does not move. */
export function zoomView(view: View, box: Box, factor: number, at: Point): View {
  const zoom = Math.min(largestZoom(box), Math.max(FIT.zoom, view.zoom * factor));
  if (zoom === FIT.zoom) return FIT;
  const ratio = zoom / view.zoom;
  return keepInside({ zoom, x: at.x - (at.x - view.x) * ratio, y: at.y - (at.y - view.y) * ratio }, box);
}

export function panView(view: View, box: Box, by: Point): View {
  return keepInside({ zoom: view.zoom, x: view.x + by.x, y: view.y + by.y }, box);
}

/** The drawing always fills the box, so a person cannot lose it. */
function keepInside({ zoom, x, y }: View, box: Box): View {
  return {
    zoom,
    x: inRange(x, (box.left + box.width) * (1 - zoom), box.left * (1 - zoom)),
    y: inRange(y, (box.top + box.height) * (1 - zoom), box.top * (1 - zoom)),
  };
}

function inRange(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** A wheel event. The browser also sends a pinch as a wheel event, with `ctrlKey`. */
export interface Wheel {
  deltaY: number;
  /** 0 for pixels, 1 for lines, 2 for pages. */
  deltaMode: number;
  ctrlKey: boolean;
}

const LINE = 33;
/** One event of a fast wheel must not jump over the map. */
const LARGEST_SCROLL = 200;
const SCROLL_ZOOM = 0.002;
/** A pinch sends small numbers, so each one counts more. */
const PINCH_ZOOM = 0.01;
const LARGEST_PINCH = 50;

/** The factor that a scroll or a pinch changes the zoom by. Up is closer, the same as on a map. */
export function wheelZoom(wheel: Wheel): number {
  const pixels = inRange(pixelsOf(wheel), -LARGEST_SCROLL, LARGEST_SCROLL);
  return Math.exp(-pixels * (isPinch(wheel) ? PINCH_ZOOM : SCROLL_ZOOM));
}

function pixelsOf({ deltaY, deltaMode }: Wheel): number {
  if (deltaMode === 0) return deltaY;
  return deltaMode === 1 ? deltaY * LINE : Math.sign(deltaY) * LARGEST_SCROLL;
}

/** Ctrl with the wheel of a mouse also sets `ctrlKey`, but its numbers are large. */
export function isPinch({ deltaY, deltaMode, ctrlKey }: Wheel): boolean {
  return ctrlKey && deltaMode === 0 && Math.abs(deltaY) < LARGEST_PINCH;
}

/** Holds the view of one drawing. */
export class Camera {
  private readonly _view = new Signal<View>(FIT);
  private _box: Box = { left: 0, top: 0, width: 1, height: 1 };

  get viewBroadcast(): IBroadcast<View> {
    return this._view.broadcast;
  }

  /** The space that the full drawing uses. An edit can change it. */
  setBox(box: Box): void {
    this._box = box;
    this._set(zoomView(this._view.get(), box, 1, middleOf(box)));
  }

  /** Without a point, the middle of the screen does not move. */
  zoomBy(factor: number, at: Point = middleOf(this._box)): void {
    this._set(zoomView(this._view.get(), this._box, factor, at));
  }

  panBy(by: Point): void {
    this._set(panView(this._view.get(), this._box, by));
  }

  fit(): void {
    this._set(FIT);
  }

  dispose(): void {
    this._view.dispose();
  }

  private _set(next: View): void {
    const { zoom, x, y } = this._view.get();
    if (next.zoom !== zoom || next.x !== x || next.y !== y) this._view.set(next);
  }
}

function middleOf({ left, top, width, height }: Box): Point {
  return { x: left + width / 2, y: top + height / 2 };
}
