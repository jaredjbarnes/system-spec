import { expect, it } from "vitest";
import { type Box, Camera, FIT, largestZoom, type View, wheelZoom, zoomView } from "../ui/src/camera";
import type { Point } from "../ui/src/layout";

const BOX: Box = { left: -500, top: -500, width: 1000, height: 1000 };

function camera(): Camera {
  const camera = new Camera();
  camera.setBox(BOX);
  return camera;
}

/** The point of the drawing that is at a place on the screen. */
function below({ zoom, x, y }: View, at: Point): Point {
  return { x: (at.x - x) / zoom, y: (at.y - y) / zoom };
}

it("shows the full drawing at the start", () => {
  expect(camera().viewBroadcast.get()).toEqual(FIT);
});

it("keeps the point below the pointer in its place", () => {
  const at = { x: 200, y: -100 };
  const first = zoomView(FIT, BOX, 2, at);
  const second = zoomView(first, BOX, 1.5, at);
  expect(second.zoom).toBe(3);
  expect(below(second, at).x).toBeCloseTo(200);
  expect(below(second, at).y).toBeCloseTo(-100);
});

it("does not zoom out past the full drawing", () => {
  const c = camera();
  c.zoomBy(2, { x: 300, y: 300 });
  c.zoomBy(0.1, { x: -300, y: 0 });
  expect(c.viewBroadcast.get()).toEqual(FIT);
});

it("has a largest zoom, which is larger for a large drawing", () => {
  const c = camera();
  c.zoomBy(1000);
  expect(c.viewBroadcast.get().zoom).toBe(largestZoom(BOX));
  expect(largestZoom({ ...BOX, width: 4000 })).toBeGreaterThan(largestZoom(BOX));
});

it("does not move the drawing off the screen", () => {
  const c = camera();
  c.panBy({ x: 100, y: 100 });
  expect(c.viewBroadcast.get()).toEqual(FIT);
  c.zoomBy(2);
  c.panBy({ x: 99999, y: -99999 });
  expect(below(c.viewBroadcast.get(), { x: BOX.left, y: BOX.top }).x).toBeCloseTo(BOX.left);
  expect(below(c.viewBroadcast.get(), { x: 500, y: 500 }).y).toBeCloseTo(500);
});

it("goes back into the drawing when an edit makes it smaller", () => {
  const c = camera();
  c.zoomBy(4, { x: 500, y: 500 });
  const small = { left: -100, top: -100, width: 200, height: 200 };
  c.setBox(small);
  expect(below(c.viewBroadcast.get(), { x: 100, y: 100 }).x).toBeLessThanOrEqual(100);
});

it("zooms in on a scroll up, and out by the same amount on a scroll down", () => {
  const up = wheelZoom({ deltaY: -100, deltaMode: 0, ctrlKey: false });
  const down = wheelZoom({ deltaY: 100, deltaMode: 0, ctrlKey: false });
  expect(up).toBeGreaterThan(1);
  expect(up * down).toBeCloseTo(1);
});

it("makes a small pinch count more than a small scroll", () => {
  const wheel = { deltaY: -5, deltaMode: 0 };
  expect(wheelZoom({ ...wheel, ctrlKey: true })).toBeGreaterThan(wheelZoom({ ...wheel, ctrlKey: false }));
});

it("limits one event of a fast wheel", () => {
  expect(wheelZoom({ deltaY: -9000, deltaMode: 0, ctrlKey: false })).toBeLessThan(1.6);
  expect(wheelZoom({ deltaY: -9000, deltaMode: 2, ctrlKey: false })).toBeLessThan(1.6);
});
