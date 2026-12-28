import { type IBroadcast, Signal } from "@j13b/state";
import { open, type Workspace } from "../../src/check";
import { type Details, detailsOf } from "../../src/details";
import { type Address, hiveCells, symbolAt } from "../../src/map";

/** Gives the text of all the `.system` files. */
export interface SourcePort {
  read(): Promise<ReadonlyMap<string, string>>;
  /** Calls back when a file changes. Returns a function that stops this. */
  onChange(callback: () => void): () => void;
}

/** Keeps the address, for example in the browser history. */
export interface PlacePort {
  read(): Address;
  go(address: Address): void;
  /** Calls back when the user moves back or forward. Returns a function that stops this. */
  onMove(callback: () => void): () => void;
}

export type Screen =
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  | { kind: "ready"; workspace: Workspace; address: Address; selected: string | null; details: Details | null };

/** Holds the place on the map and the selected cell. */
export class MapPresenter {
  private readonly _screen = new Signal<Screen>({ kind: "loading" });
  private _sources: ReadonlyMap<string, string> = new Map();
  private _workspace: Workspace | null = null;
  private _address: Address;
  private _selected: string | null = null;
  private _latestRead = 0;
  private readonly _stops: (() => void)[];

  constructor(
    private readonly _source: SourcePort,
    private readonly _place: PlacePort,
  ) {
    this._address = _place.read();
    this._stops = [
      _source.onChange(() => void this.load()),
      _place.onMove(() => this._move(this._place.read())),
    ];
  }

  get screenBroadcast(): IBroadcast<Screen> {
    return this._screen.broadcast;
  }

  async load(): Promise<void> {
    const read = ++this._latestRead;
    try {
      const sources = await this._source.read();
      if (read !== this._latestRead) return; // A newer read has the correct text.
      this._sources = sources;
      this._workspace = open(sources);
      this._show();
    } catch (error) {
      if (read !== this._latestRead) return;
      this._screen.set({ kind: "failed", message: error instanceof Error ? error.message : String(error) });
    }
  }

  open(address: Address): void {
    this._place.go(address);
    this._move(address);
  }

  select(cell: string | null): void {
    this._selected = cell;
    this._show();
  }

  dispose(): void {
    this._latestRead++;
    for (const stop of this._stops) stop();
    this._screen.dispose();
  }

  private _move(address: Address): void {
    this._address = address;
    this._selected = null;
    this._show();
  }

  private _show(): void {
    if (this._workspace == null) return;
    const { names } = this._workspace;
    // An edit can remove the system on the screen. The nearest parent that exists replaces it.
    let address = this._address;
    while (address.length > 0 && symbolAt(names, address) == null) address = address.slice(0, -1);

    const owner = symbolAt(names, address);
    const cell = owner && hiveCells(names, owner).find((c) => c.name === this._selected);
    const shown = cell?.symbol ?? owner;
    this._screen.set({
      kind: "ready",
      workspace: this._workspace,
      address,
      selected: cell?.name ?? null,
      details: shown && detailsOf(names, this._sources, shown),
    });
  }
}
