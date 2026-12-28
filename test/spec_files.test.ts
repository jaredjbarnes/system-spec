import { expect, it } from "vitest";
import { type FilesState, SpecFiles } from "../ui/src/spec_files";
import { InMemorySource } from "./fakes";

const A = "a.system";

async function loaded(text = "one") {
  const source = new InMemorySource({ [A]: text });
  const files = new SpecFiles(source);
  await files.load();
  return { source, files };
}

function ready(files: SpecFiles): Extract<FilesState, { kind: "ready" }> {
  const state = files.stateBroadcast.get();
  if (state.kind !== "ready") throw new Error(`The state is ${state.kind}.`);
  return state;
}

it("shows a change before it is saved, and writes it on a save", async () => {
  const { source, files } = await loaded();
  files.edit(A, "two");
  expect(ready(files).files.get(A)).toEqual({ text: "two", saved: "one", status: "changed" });
  expect(source.files.get(A)).toBe("one");
  await files.save(A);
  expect(source.files.get(A)).toBe("two");
  expect(ready(files).files.get(A)?.status).toBe("saved");
});

it("shows a change from the folder when there is no change here", async () => {
  const { source, files } = await loaded();
  source.files.set(A, "outside");
  await files.load();
  expect(ready(files).files.get(A)).toEqual({ text: "outside", saved: "outside", status: "saved" });
});

it("never replaces a change from the folder with a save", async () => {
  const { source, files } = await loaded();
  files.edit(A, "mine");
  source.files.set(A, "outside");
  await files.save(A);
  expect(source.files.get(A)).toBe("outside");
  expect(ready(files).files.get(A)).toEqual({ text: "mine", saved: "outside", status: "conflict" });
  await files.save(A);
  expect(source.files.get(A)).toBe("outside");
});

it("saves my text after I choose to keep it", async () => {
  const { source, files } = await loaded();
  files.edit(A, "mine");
  source.files.set(A, "outside");
  await files.load();
  files.keep(A);
  await files.save(A);
  expect(source.files.get(A)).toBe("mine");
});

it("shows the text of the folder after I discard mine", async () => {
  const { source, files } = await loaded();
  files.edit(A, "mine");
  source.files.set(A, "outside");
  await files.load();
  files.discard(A);
  expect(ready(files).files.get(A)).toEqual({ text: "outside", saved: "outside", status: "saved" });
});

it("keeps the text that I write while a save is in progress", async () => {
  const { source, files } = await loaded();
  files.edit(A, "two");
  const gate = Promise.withResolvers<void>();
  source.hold = gate.promise;
  const saved = files.save(A);
  files.edit(A, "three");
  gate.resolve();
  await saved;
  expect(source.files.get(A)).toBe("two");
  expect(ready(files).files.get(A)).toEqual({ text: "three", saved: "two", status: "changed" });
});

it("ignores a read that started before a save", async () => {
  const { source, files } = await loaded();
  files.edit(A, "two");
  const gate = Promise.withResolvers<void>();
  source.hold = gate.promise;
  const oldRead = files.load();
  await files.save(A);
  gate.resolve();
  await oldRead;
  expect(ready(files).files.get(A)).toEqual({ text: "two", saved: "two", status: "saved" });
});

it("makes a file in the folder only on a save", async () => {
  const { source, files } = await loaded();
  files.create("b.system");
  files.edit("b.system", "new");
  expect(source.files.has("b.system")).toBe(false);
  await files.save("b.system");
  expect(source.files.get("b.system")).toBe("new");
  files.create("b.system");
  expect(ready(files).message).toContain("already");
  expect(ready(files).files.get("b.system")?.text).toBe("new");
});

it("keeps my changes when the file is removed from the folder", async () => {
  const { source, files } = await loaded();
  files.edit(A, "mine");
  source.files.delete(A);
  await files.load();
  expect(ready(files).files.get(A)).toEqual({ text: "mine", saved: null, status: "changed" });
});

it("keeps my changes and tells the reason when a save or a read fails", async () => {
  const { source, files } = await loaded();
  files.edit(A, "mine");
  source.failure = "no connection";
  await files.save(A);
  expect(ready(files).message).toContain("no connection");
  await files.load();
  expect(ready(files).files.get(A)?.text).toBe("mine");
});

it("does not change a file from a different place, and puts it last", async () => {
  const files = new SpecFiles(new InMemorySource({ "../shared.system": "shared", [A]: "one" }));
  await files.load();
  files.edit("../shared.system", "bad");
  expect([...ready(files).files.keys()]).toEqual([A, "../shared.system"]);
  expect(ready(files).files.get("../shared.system")?.text).toBe("shared");
});

it("tells the reason when the first read fails", async () => {
  const source = new InMemorySource({});
  source.failure = "no folder";
  const files = new SpecFiles(source);
  await files.load();
  expect(files.stateBroadcast.get()).toEqual({ kind: "failed", message: "no folder" });
});

it("reads the files again when the folder announces a change", async () => {
  const { source, files } = await loaded();
  source.files.set(A, "outside");
  source.announce();
  await files.stateBroadcast.waitFor((state) => state.kind === "ready" && state.files.get(A)?.text === "outside");
});
