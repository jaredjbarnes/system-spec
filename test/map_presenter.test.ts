import { expect, it } from "vitest";
import type { Address } from "../src/map";
import { MapPresenter, type PlacePort, type Screen, type SourcePort } from "../ui/src/map_presenter";

const TEXT = "system A { embed B b; action Go(); } system B { action Stop(); }";
const A = "a.system:A";

/** Each read waits until the test answers it. */
class ManualSource implements SourcePort {
  readonly reads: { answer(text: string): void; fail(message: string): void }[] = [];
  changed: () => void = () => {};

  read(): Promise<ReadonlyMap<string, string>> {
    return new Promise((resolve, reject) => {
      this.reads.push({
        answer: (text) => resolve(new Map([["a.system", text]])),
        fail: (message) => reject(new Error(message)),
      });
    });
  }

  onChange(callback: () => void): () => void {
    this.changed = callback;
    return () => {
      this.changed = () => {};
    };
  }
}

class InMemoryPlace implements PlacePort {
  history: Address[];
  private _moved: () => void = () => {};

  constructor(start: Address = []) {
    this.history = [start];
  }

  read(): Address {
    return this.history.at(-1)!;
  }

  go(address: Address): void {
    this.history.push(address);
  }

  back(): void {
    this.history.pop();
    this._moved();
  }

  onMove(callback: () => void): () => void {
    this._moved = callback;
    return () => {
      this._moved = () => {};
    };
  }
}

async function opened(start: Address = []) {
  const source = new ManualSource();
  const place = new InMemoryPlace(start);
  const presenter = new MapPresenter(source, place);
  const loaded = presenter.load();
  source.reads[0]!.answer(TEXT);
  await loaded;
  return { source, place, presenter };
}

function ready(presenter: MapPresenter): Extract<Screen, { kind: "ready" }> {
  const screen = presenter.screenBroadcast.get();
  if (screen.kind !== "ready") throw new Error(`The screen is ${screen.kind}.`);
  return screen;
}

it("opens the address from the link", async () => {
  const { presenter } = await opened([A, "b"]);
  expect(ready(presenter).address).toEqual([A, "b"]);
  expect(ready(presenter).details?.name).toBe("B");
});

it("goes into a system and back", async () => {
  const { presenter, place } = await opened();
  presenter.open([A]);
  presenter.open([A, "b"]);
  expect(ready(presenter).address).toEqual([A, "b"]);
  place.back();
  expect(ready(presenter).address).toEqual([A]);
});

it("shows the details of the selected cell, and clears the selection on a move", async () => {
  const { presenter } = await opened([A]);
  presenter.select("Go");
  expect(ready(presenter).selected).toBe("Go");
  expect(ready(presenter).details?.name).toBe("A.Go");
  presenter.open([A, "b"]);
  expect(ready(presenter).selected).toBeNull();
});

it("shows the nearest parent when an edit removes the system, and returns when it is back", async () => {
  const { presenter, source } = await opened([A, "b"]);
  const edit = async (text: string) => {
    const loaded = presenter.load();
    source.reads.at(-1)!.answer(text);
    await loaded;
  };
  await edit("system A {}");
  expect(ready(presenter).address).toEqual([A]);
  await edit(TEXT);
  expect(ready(presenter).address).toEqual([A, "b"]);
});

it("ignores an old read that ends after a newer read", async () => {
  const { presenter, source } = await opened([A]);
  const older = presenter.load();
  const newer = presenter.load();
  source.reads[2]!.answer("system A { action New(); }");
  await newer;
  source.reads[1]!.answer("system A { action Old(); }");
  await older;
  presenter.select("New");
  expect(ready(presenter).selected).toBe("New");
});

it("reads the files again when one changes", async () => {
  const { source } = await opened();
  source.changed();
  expect(source.reads).toHaveLength(2);
});

it("tells the reason when the files do not load", async () => {
  const source = new ManualSource();
  const presenter = new MapPresenter(source, new InMemoryPlace());
  const loaded = presenter.load();
  source.reads[0]!.fail("no folder");
  await loaded;
  expect(presenter.screenBroadcast.get()).toEqual({ kind: "failed", message: "no folder" });
});
