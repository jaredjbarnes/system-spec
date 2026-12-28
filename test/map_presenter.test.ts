import { expect, it } from "vitest";
import type { Address } from "../src/map";
import { EditorPresenter } from "../ui/src/editor_presenter";
import { MapPresenter, type Screen } from "../ui/src/map_presenter";
import { SpecFiles } from "../ui/src/spec_files";
import { InMemoryPlace, InMemorySource } from "./fakes";

const FILE = "a.system";
const TEXT = "system A { embed B b; action Go(); data D { string x; } } system B { action Stop(); }";
const A = "a.system:A";

async function opened(start: Address = [], sources: Record<string, string> = { [FILE]: TEXT }) {
  const files = new SpecFiles(new InMemorySource(sources));
  const place = new InMemoryPlace(start);
  const map = new MapPresenter(files, place);
  const editor = new EditorPresenter(files, map);
  await files.load();
  return { files, place, map, editor };
}

function ready(map: MapPresenter): Extract<Screen, { kind: "ready" }> {
  const screen = map.screenBroadcast.get();
  if (screen.kind !== "ready") throw new Error(`The screen is ${screen.kind}.`);
  return screen;
}

it("opens the address from the link", async () => {
  const { map } = await opened([A, "b"]);
  expect(ready(map).address).toEqual([A, "b"]);
  expect(ready(map).details?.name).toBe("B");
});

it("goes into a system and back", async () => {
  const { map, place } = await opened();
  map.open([A]);
  map.open([A, "b"]);
  expect(ready(map).address).toEqual([A, "b"]);
  place.back();
  expect(ready(map).address).toEqual([A]);
});

it("opens data as a place", async () => {
  const { map } = await opened();
  map.open([A, "D"]);
  expect(ready(map).details?.name).toBe("A.D");
});

it("shows the details of the selected cell, and clears the selection on a move", async () => {
  const { map } = await opened([A]);
  map.select("Go");
  expect(ready(map).selected).toBe("Go");
  expect(ready(map).details?.name).toBe("A.Go");
  map.open([A, "b"]);
  expect(ready(map).selected).toBeNull();
});

it("shows a change before it is saved", async () => {
  const { map, files } = await opened([A]);
  files.edit(FILE, "system A { action New(); }");
  map.select("New");
  expect(ready(map).selected).toBe("New");
});

it("shows the nearest parent when an edit removes the system, and returns when it is back", async () => {
  const { map, files } = await opened([A, "b"]);
  files.edit(FILE, "system A {}");
  expect(ready(map).address).toEqual([A]);
  files.edit(FILE, TEXT);
  expect(ready(map).address).toEqual([A, "b"]);
});

it("keeps the last correct map while the text has a syntax problem", async () => {
  const { map, files } = await opened([A, "b"]);
  files.edit(FILE, `${TEXT} system C { act`);
  expect(ready(map).address).toEqual([A, "b"]);
  expect(ready(map).details?.text).toBe("system B { action Stop(); }");
  expect(ready(map).problems.map((problem) => problem.code)).toEqual(["syntax"]);
  files.edit(FILE, `${TEXT} system C {}`);
  expect(ready(map).problems).toEqual([]);
});

it("moves the editor to the declaration on the map", async () => {
  const { map, editor } = await opened([], { [FILE]: TEXT, "b.system": "system Other {}" });
  map.open(["b.system:Other"]);
  expect(editor.stateBroadcast.get()).toMatchObject({ file: "b.system", target: { index: 0 } });
  map.open([A]);
  map.select("Go");
  expect(editor.stateBroadcast.get()).toMatchObject({ file: FILE, target: { index: TEXT.indexOf("action Go") } });
});

it("does not move the editor while the user writes", async () => {
  const { map, editor, files } = await opened([A]);
  map.select("Go");
  const { target } = editor.stateBroadcast.get();
  files.edit(FILE, `scalar X; ${TEXT}`);
  expect(editor.stateBroadcast.get().target).toBe(target);
});

it("opens a new file, and a different one after the new file is removed", async () => {
  const { editor, files } = await opened();
  expect(editor.stateBroadcast.get().file).toBe(FILE);
  editor.createFile("payments");
  expect(editor.stateBroadcast.get()).toMatchObject({ isOpen: true, file: "payments.system" });
  files.discard("payments.system");
  expect(editor.stateBroadcast.get().file).toBe(FILE);
});

it("adds a tile, selects it, and selects its name in the editor", async () => {
  const { map, editor, files } = await opened([A]);
  editor.add("port");
  expect(ready(map).selected).toBe("NewPort");
  const { isOpen, file, target } = editor.stateBroadcast.get();
  expect([isOpen, file]).toEqual([true, FILE]);
  const state = files.stateBroadcast.get();
  const { text, status } = state.kind === "ready" ? state.files.get(FILE)! : { text: "", status: null };
  expect(text.slice(target!.index, target!.end)).toBe("NewPort");
  expect(status).toBe("changed");
});

it("keeps the tile selected, and the cursor in its place, while the user renames it", async () => {
  const { map, editor, files } = await opened([A]);
  map.select("Go");
  const { target } = editor.stateBroadcast.get();
  files.edit(FILE, TEXT.replace("action Go", "action Start"));
  expect(ready(map).selected).toBe("Start");
  expect(editor.stateBroadcast.get().target).toBe(target);
});

it("makes the first file for the first system", async () => {
  const { map, editor, files } = await opened([], {});
  editor.add("system");
  expect(ready(map).problems).toEqual([]);
  expect(editor.stateBroadcast.get().file).toBe("spec.system");
  await files.save("spec.system");
  expect(files.stateBroadcast.get()).toMatchObject({ kind: "ready", message: null });
});

it("does not add to a file with a syntax problem", async () => {
  const { editor, files } = await opened([A]);
  const broken = `${TEXT} system C { act`;
  files.edit(FILE, broken);
  expect(editor.addableBroadcast.get().blockedBy).toBe(FILE);
  editor.add("port");
  expect(files.stateBroadcast.get()).toMatchObject({ files: new Map([[FILE, { text: broken }]]) });
});

it("adds no tile to a system from a different place", async () => {
  const shared = "../shared.system";
  const { editor, map } = await opened([`${shared}:B`], { [FILE]: TEXT, [shared]: "system B {}" });
  expect(editor.addableBroadcast.get().addable).toEqual([]);
  map.open([]);
  editor.openFile(shared);
  editor.add("system");
  expect(editor.stateBroadcast.get().file).toBe(FILE);
});

it("keeps the zoom of each place", async () => {
  const { map } = await opened([A]);
  map.cameraAt([A]).setBox({ left: 0, top: 0, width: 1000, height: 1000 });
  map.cameraAt([A]).zoomBy(2);
  expect(map.cameraAt([A, "b"]).viewBroadcast.get().zoom).toBe(1);
  expect(map.cameraAt([A]).viewBroadcast.get().zoom).toBe(2);
});
