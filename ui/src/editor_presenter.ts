import { type IBroadcast, Signal } from "@j13b/state";
import type { MapPresenter, TextPlace } from "./map_presenter";
import type { SpecFiles } from "./spec_files";

export interface EditorState {
  isOpen: boolean;
  file: string | null;
  /** The position to show. Each request is a new object, also for the same position. */
  target: TextPlace | null;
}

/** Holds the file in the editor. The editor follows the map. */
export class EditorPresenter {
  private readonly _state = new Signal<EditorState>({ isOpen: false, file: null, target: null });
  private readonly _subscriptions: { unsubscribe(): void }[];

  constructor(
    private readonly _files: SpecFiles,
    map: MapPresenter,
  ) {
    this._subscriptions = [
      map.focusBroadcast.subscribe((place) => this._follow(place)),
      _files.stateBroadcast.subscribe(() => this._keepFile()),
    ];
    this._follow(map.focusBroadcast.get());
    this._keepFile();
  }

  get stateBroadcast(): IBroadcast<EditorState> {
    return this._state.broadcast;
  }

  toggle(): void {
    this._change({ isOpen: !this._state.get().isOpen });
  }

  openFile(file: string): void {
    this._change({ file, target: { file, index: 0 } });
  }

  goTo(place: TextPlace): void {
    this._change({ isOpen: true, file: place.file, target: { ...place } });
  }

  /** Makes a file and opens it. The name can omit `.system`. */
  createFile(name: string): void {
    const trimmed = name.trim();
    if (trimmed === "") return;
    const file = trimmed.endsWith(".system") ? trimmed : `${trimmed}.system`;
    this._files.create(file);
    this.goTo({ file, index: 0 });
  }

  dispose(): void {
    for (const subscription of this._subscriptions) subscription.unsubscribe();
    this._state.dispose();
  }

  private _follow(place: TextPlace | null): void {
    if (place != null) this._change({ file: place.file, target: { ...place } });
  }

  /** The editor always has a file that exists, if there is one. */
  private _keepFile(): void {
    const state = this._files.stateBroadcast.get();
    if (state.kind !== "ready") return;
    const { file } = this._state.get();
    if (file != null && state.files.has(file)) return;
    const first = [...state.files.keys()][0] ?? null;
    if (first !== file) this._change({ file: first, target: null });
  }

  private _change(change: Partial<EditorState>): void {
    this._state.set({ ...this._state.get(), ...change });
  }
}
