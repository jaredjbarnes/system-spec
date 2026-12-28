import { type IBroadcast, type ISubscription, Signal } from "@j13b/state";
import { open, type Problem, type Workspace } from "../../src/check";
import { type Details, detailsOf } from "../../src/details";
import { type Address, addressOf, hiveCells, hiveLinks, isData, levelsOf, mapNodes, neighborsOf, renamedAddress, symbolAt } from "../../src/map";
import { type DeclaredSymbol, fileOf } from "../../src/name_table";
import { type Arrows, arrowsOf } from "./arrows";
import { Camera } from "./camera";
import type { FilesState, SpecFiles } from "./spec_files";

/** Keeps the address, for example in the browser history. */
export interface PlacePort {
  read(): Address;
  go(address: Address): void;
  /** Changes the current address, and adds no step to the history. */
  replace(address: Address): void;
  /** Calls back when the user moves back or forward. Returns a function that stops this. */
  onMove(callback: () => void): () => void;
}

export type Screen =
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  | {
      kind: "ready";
      names: Workspace["names"];
      problems: Problem[];
      address: Address;
      selected: string | null;
      /** True if one more click on the selected tile opens it. */
      canOpen: boolean;
      arrows: Arrows;
      showsAllArrows: boolean;
      details: Details | null;
    };

/** Something that a person can click on the map. */
interface Tile {
  name: string;
  symbol: DeclaredSymbol;
  /** The place that it opens, or null when it has no place of its own. */
  opens: Address | null;
}

/** The name of a tile beside the hive. The same system can be on the two sides. */
export function neighborName(side: "left" | "right", id: string): string {
  return `${side}:${id}`;
}

function tilesOf(names: Workspace["names"], address: Address, owner: DeclaredSymbol | null): Tile[] {
  if (owner == null) return mapNodes(names).map(({ id, symbol }) => ({ name: id, symbol, opens: [id] }));
  if (isData(owner)) return [];
  const cells = hiveCells(names, owner).map(({ name, symbol, inner }) => ({
    name,
    symbol,
    opens: inner != null ? [...address, name] : isData(symbol) ? addressOf(symbol) : null,
  }));
  const { left, right } = neighborsOf(names, address);
  const beside = (side: "left" | "right", items: typeof left) =>
    items.map(({ id, symbol, address: opens }) => ({ name: neighborName(side, id), symbol, opens }));
  return [...cells, ...beside("left", left), ...beside("right", right)];
}

/** A position in the text of a file. */
export interface TextPlace {
  file: string;
  index: number;
  /** The end of the text to select. Without it, there is only a cursor. */
  end?: number;
}

/** An address, and the names that were possible in it when it had a target. */
interface KnownAddress {
  address: Address;
  levels: string[][];
}

/** Holds the place on the map and the selected cell. */
export class MapPresenter {
  private readonly _screen = new Signal<Screen>({ kind: "loading" });
  private readonly _focus = new Signal<TextPlace | null>(null);
  /** The newest text of each file that has no syntax problem. */
  private readonly _correct = new Map<string, string>();
  private readonly _cameras = new Map<string, Camera>();
  private _sources: ReadonlyMap<string, string> = new Map();
  private _workspace: Workspace | null = null;
  private _address: Address;
  private _selected: string | null = null;
  private _showsAllArrows = false;
  /** The tiles at the last drawing. They find a selected tile again after a person renames it. */
  private _tiles: Tile[] = [];
  /** The current place, and the address of the declaration in it. They find it again after a new name. */
  private _known: { place: KnownAddress; declaration: KnownAddress } | null = null;
  private _hasFocus = false;
  private _shown: DeclaredSymbol | null = null;
  private readonly _subscription: ISubscription<FilesState>;
  private readonly _stop: () => void;

  constructor(
    files: SpecFiles,
    private readonly _place: PlacePort,
  ) {
    this._address = _place.read();
    this._subscription = files.stateBroadcast.subscribe((state) => this._read(state));
    this._stop = _place.onMove(() => this._move(this._place.read()));
    this._read(files.stateBroadcast.get());
  }

  get screenBroadcast(): IBroadcast<Screen> {
    return this._screen.broadcast;
  }

  /** The declaration that the user went to. An edit does not change it, so the cursor does not jump. */
  get focusBroadcast(): IBroadcast<TextPlace | null> {
    return this._focus.broadcast;
  }

  /** Each place keeps its camera, so a person who goes back sees the same part of it. */
  cameraAt(address: Address): Camera {
    const place = address.join("/");
    const camera = this._cameras.get(place) ?? new Camera();
    this._cameras.set(place, camera);
    return camera;
  }

  open(address: Address): void {
    this._place.go(address);
    this._move(address);
  }

  /** The first click on a tile selects it. A click on the selected tile opens it. */
  click(name: string): void {
    const opens = this._selected === name ? this._tiles.find((tile) => tile.name === name)?.opens : null;
    if (opens != null) this.open(opens);
    else if (this._selected !== name) this.select(name);
  }

  clearSelection(): void {
    if (this._selected != null) this.select(null);
  }

  select(name: string | null): void {
    this._selected = name;
    this._show();
    this._sendFocus();
  }

  /** Applies to each place, so a person sets it one time. */
  toggleAllArrows(): void {
    this._showsAllArrows = !this._showsAllArrows;
    this._show();
  }

  dispose(): void {
    this._subscription.unsubscribe();
    this._stop();
    this._screen.dispose();
    this._focus.dispose();
    for (const camera of this._cameras.values()) camera.dispose();
  }

  private _read(state: FilesState): void {
    if (state.kind !== "ready") {
      this._screen.set(state);
      return;
    }
    const texts = new Map([...state.files].map(([file, { text }]) => [file, text]));
    const current = open(texts);
    const broken = new Set(current.problems.filter((p) => p.code === "syntax").map((p) => p.file));

    for (const [file, text] of texts) if (!broken.has(file)) this._correct.set(file, text);
    // While a person types, a file often has a syntax problem. The map keeps the last correct text
    // of that file, so the systems in it do not disappear.
    this._sources = new Map([...texts].map(([file, text]) => [file, this._correct.get(file) ?? text]));
    const names = broken.size === 0 ? current.names : open(this._sources).names;
    this._workspace = { names, problems: current.problems };
    this._show();
    if (!this._hasFocus) this._sendFocus();
  }

  private _move(address: Address): void {
    this._address = address;
    this._known = null;
    this._selected = null;
    this._tiles = [];
    this._show();
    this._sendFocus();
  }

  private _show(): void {
    if (this._workspace == null) return;
    const { names, problems } = this._workspace;
    const address = this._find(names);
    const owner = symbolAt(names, address);
    const tiles = tilesOf(names, address, owner);
    let selected = tiles.find((tile) => tile.name === this._selected);
    if (this._selected != null && selected == null && tiles.length === this._tiles.length) {
      selected = tiles[this._tiles.findIndex((tile) => tile.name === this._selected)];
      this._selected = selected?.name ?? this._selected;
    }
    this._tiles = tiles;
    this._shown = selected?.symbol ?? owner;
    const cells = owner == null ? [] : hiveCells(names, owner);
    this._screen.set({
      kind: "ready",
      names,
      problems,
      address,
      selected: selected?.name ?? null,
      canOpen: selected?.opens != null,
      arrows: arrowsOf(owner == null ? [] : hiveLinks(names, owner), cells, selected?.name ?? null, this._showsAllArrows),
      showsAllArrows: this._showsAllArrows,
      // On the full map the details would move the map, and the next click would not hit the same tile.
      details: owner == null || this._shown == null ? null : detailsOf(names, this._sources, this._shown),
    });
  }

  /** The address to show. An edit can rename or remove the system on the screen. */
  private _find(names: Workspace["names"]): Address {
    if (this._known != null && symbolAt(names, this._address) == null) {
      const { place, declaration } = this._known;
      const renamed = renamedAddress(names, place.address, place.levels);
      if (renamed != null) this._rename(renamed);
      else {
        // An embed can still have the old name of its system. The screen shows the system by itself
        // until the person corrects the embed. Then the address has a target again.
        const alone = renamedAddress(names, declaration.address, declaration.levels);
        if (alone != null) return alone;
      }
    }
    const owner = symbolAt(names, this._address);
    if (owner != null) {
      const know = (address: Address) => ({ address, levels: levelsOf(names, address) });
      this._known = { place: know(this._address), declaration: know(addressOf(owner)) };
      return this._address;
    }
    // The nearest parent that exists replaces a system that is not there.
    let address = this._address;
    while (address.length > 0 && symbolAt(names, address) == null) address = address.slice(0, -1);
    return address;
  }

  private _rename(address: Address): void {
    const before = this._address.join("/");
    for (const [place, camera] of [...this._cameras]) {
      if (place !== before && !place.startsWith(`${before}/`)) continue;
      this._cameras.delete(place);
      this._cameras.set(address.join("/") + place.slice(before.length), camera);
    }
    this._address = address;
    this._place.replace(address);
  }

  private _sendFocus(): void {
    if (this._workspace == null) return;
    this._hasFocus = true;
    const shown = this._shown;
    this._focus.set(shown && { file: fileOf(shown), index: shown.declaration.span.start });
  }
}
