import { expect, it } from "vitest";
import type { Address } from "../src/map";
import { EditorPresenter } from "../ui/src/editor_presenter";
import { MapPresenter, neighborName, type Screen } from "../ui/src/map_presenter";
import { SpecFiles, unsavedFiles } from "../ui/src/spec_files";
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

it("follows a system while a person writes a new name, with its zoom and no new step in the history", async () => {
  const { map, files, place } = await opened();
  map.open([A]);
  map.cameraAt([A]).setBox({ left: 0, top: 0, width: 1000, height: 1000 });
  map.cameraAt([A]).zoomBy(2);
  for (const name of ["Ab", "", "Shop"]) files.edit(FILE, TEXT.replace("system A", `system ${name}`));
  const shop = ["a.system:Shop"];
  expect(ready(map).address).toEqual(shop);
  expect(place.history).toEqual([[], shop]);
  expect(map.cameraAt(shop).viewBroadcast.get().zoom).toBe(2);
});

it("follows an embed, and data in an embedded system, to a new name", async () => {
  const text = "system A { embed B b; } system B { data D {} }";
  const { map, files } = await opened([A, "b", "D"], { [FILE]: text });
  files.edit(FILE, text.replace("embed B b", "embed B part"));
  expect(ready(map).address).toEqual([A, "part", "D"]);
  files.edit(FILE, text.replace("embed B b", "embed B part").replace("data D", "data E"));
  expect(ready(map).address).toEqual([A, "part", "E"]);
});

it("shows an embedded system by itself while its embed has the old name", async () => {
  const { map, files, place } = await opened([A, "b"]);
  const renamed = TEXT.replace("system B", "system Bank");
  files.edit(FILE, renamed);
  expect(ready(map).address).toEqual(["a.system:Bank"]);
  files.edit(FILE, renamed.replace("embed B b", "embed Bank b"));
  expect(ready(map).address).toEqual([A, "b"]);
  expect(place.history).toEqual([[A, "b"]]);
});

it("does not guess when more than one name changes", async () => {
  const { map, files } = await opened([A]);
  files.edit(FILE, "system C {} system D {}");
  expect(ready(map).address).toEqual([]);
});

it("saves all the files while the editor is closed", async () => {
  const { files, editor } = await opened([], { [FILE]: TEXT, "b.system": "system Other {}" });
  files.edit(FILE, "system A {}");
  files.edit("b.system", "system New {}");
  expect(unsavedFiles(files.stateBroadcast.get())).toEqual([FILE, "b.system"]);
  await editor.saveAll();
  expect(unsavedFiles(files.stateBroadcast.get())).toEqual([]);
  expect(editor.stateBroadcast.get().isOpen).toBe(false);
});

it("opens the file that does not save", async () => {
  const source = new InMemorySource({ [FILE]: TEXT, "b.system": "system Other {}" });
  const files = new SpecFiles(source);
  const editor = new EditorPresenter(files, new MapPresenter(files, new InMemoryPlace()));
  await files.load();
  files.edit("b.system", "system New {}");
  source.files.set("b.system", "system Changed {}");
  await editor.saveAll();
  expect(editor.stateBroadcast.get()).toMatchObject({ isOpen: true, file: "b.system" });
  expect(unsavedFiles(files.stateBroadcast.get())).toEqual(["b.system"]);
});

it("draws the arrows of the reactions, and the other arrows only for the selected cell or on request", async () => {
  const text = `system A { embed B b { Out = Log; Next = Go; } on b.Done do Go; internal action Go() { uses Log; } port Log(); }
    system B { event Done {} port Out(); port Next(); }`;
  const { map } = await opened([A], { [FILE]: text });
  const arrows = () => ready(map).arrows.links.map(({ from, to, kind }) => `${kind} ${from} ${to}`);
  const all = ["reaction b Go", "wire b Log", "wire b Go", "use Go Log"];
  expect(arrows()).toEqual(["reaction b Go"]);
  expect(ready(map).arrows.extras).toEqual([{ kind: "use", isShown: false }, { kind: "wire", isShown: false }]);
  map.select("Log");
  expect(arrows()).toEqual(["reaction b Go", "wire b Log", "use Go Log"]);
  map.select(null);
  expect(arrows()).toEqual(["reaction b Go"]);
  map.toggleArrows("use");
  expect(arrows()).toEqual(["reaction b Go", "use Go Log"]);
  map.toggleArrows("wire");
  expect(arrows()).toEqual(all);
  map.open([]);
  map.open([A]);
  expect(arrows()).toEqual(all);
  map.open([A, "b"]);
  expect(ready(map).arrows.extras).toEqual([]);
  map.open([A]);
  map.toggleArrows("use");
  expect(arrows()).toEqual(["reaction b Go", "wire b Log", "wire b Go"]);
});

it("selects a tile with the first click, and opens it with the second", async () => {
  const { map, place } = await opened([A]);
  map.click("b");
  expect(ready(map)).toMatchObject({ address: [A], selected: "b", canOpen: true });
  map.click("D");
  expect(ready(map)).toMatchObject({ address: [A], selected: "D" });
  map.click("D");
  expect(ready(map)).toMatchObject({ address: [A, "D"], selected: null });
  place.back();
  map.click("Go");
  map.click("Go");
  expect(ready(map)).toMatchObject({ address: [A], selected: "Go", canOpen: false });
  map.clearSelection();
  expect(ready(map).selected).toBeNull();
});

it("uses the same clicks on the full map, and for the systems beside a system", async () => {
  const { map } = await opened();
  map.click(A);
  expect(ready(map)).toMatchObject({ address: [], selected: A, details: null });
  map.click(A);
  map.open([A, "b"]);
  const parent = neighborName("left", "parent");
  map.click(parent);
  expect(ready(map)).toMatchObject({ address: [A, "b"], selected: parent, canOpen: true });
  expect(ready(map).details?.name).toBe("A");
  map.click(parent);
  expect(ready(map).address).toEqual([A]);
});
