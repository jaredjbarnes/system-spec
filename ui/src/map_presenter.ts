import { type IBroadcast, type ISubscription, Signal } from "@j13b/state";
import { open, type Problem, type Workspace } from "../../src/check";
import { type Details, detailsOf } from "../../src/details";
import { type Address, hiveCells, symbolAt } from "../../src/map";
import { type DeclaredSymbol, fileOf } from "../../src/name_table";
import { Camera } from "./camera";
import type { FilesState, SpecFiles } from "./spec_files";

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
  | {
      kind: "ready";
      names: Workspace["names"];
      problems: Problem[];
      address: Address;
      selected: string | null;
      details: Details | null;
    };

/** A position in the text of a file. */
export interface TextPlace {
  file: string;
  index: number;
  /** The end of the text to select. Without it, there is only a cursor. */
  end?: number;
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
  /** The cells at the last drawing. They find a selected cell again after a person renames it. */
  private _cellNames: string[] = [];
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

  select(cell: string | null): void {
    this._selected = cell;
    this._show();
    this._sendFocus();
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
    this._selected = null;
    this._cellNames = [];
    this._show();
    this._sendFocus();
  }

  private _show(): void {
    if (this._workspace == null) return;
    const { names, problems } = this._workspace;
    // An edit can remove the system on the screen. The nearest parent that exists replaces it.
    let address = this._address;
    while (address.length > 0 && symbolAt(names, address) == null) address = address.slice(0, -1);

    const owner = symbolAt(names, address);
    const cells = owner == null ? [] : hiveCells(names, owner);
    const cellNames = cells.map((c) => c.name);
    if (this._selected != null && !cellNames.includes(this._selected) && cells.length === this._cellNames.length) {
      this._selected = cellNames[this._cellNames.indexOf(this._selected)] ?? this._selected;
    }
    this._cellNames = cellNames;
    const cell = cells.find((c) => c.name === this._selected);
    this._shown = cell?.symbol ?? owner;
    this._screen.set({
      kind: "ready",
      names,
      problems,
      address,
      selected: cell?.name ?? null,
      details: this._shown && detailsOf(names, this._sources, this._shown),
    });
  }

  private _sendFocus(): void {
    if (this._workspace == null) return;
    this._hasFocus = true;
    const shown = this._shown;
    this._focus.set(shown && { file: fileOf(shown), index: shown.declaration.span.start });
  }
}
