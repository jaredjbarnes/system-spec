import { type IBroadcast, Signal } from "@j13b/state";
import { type AddableKind, addableKinds, addDeclaration } from "../../src/add";
import { isBorrowed } from "../../src/link";
import { symbolAt } from "../../src/map";
import { type DeclaredSymbol, fileOf } from "../../src/name_table";
import type { MapPresenter, TextPlace } from "./map_presenter";
import { type SpecFiles, unsavedFiles } from "./spec_files";

export interface EditorState {
  isOpen: boolean;
  file: string | null;
  /** The position to show. Each request is a new object, also for the same position. */
  target: TextPlace | null;
}

export interface Addable {
  addable: AddableKind[];
  /** The file with a syntax problem. An addition needs correct text, to find its position. */
  blockedBy: string | null;
}

/** The file for the first declaration, when the folder has no files. */
const FIRST_FILE = "spec.system";

/** Holds the file in the editor. The editor follows the map. */
export class EditorPresenter {
  private readonly _state = new Signal<EditorState>({ isOpen: false, file: null, target: null });
  private readonly _addable = new Signal<Addable>({ addable: [], blockedBy: null });
  private readonly _subscriptions: { unsubscribe(): void }[];

  constructor(
    private readonly _files: SpecFiles,
    private readonly _map: MapPresenter,
  ) {
    this._subscriptions = [
      _map.focusBroadcast.subscribe((place) => this._follow(place)),
      _files.stateBroadcast.subscribe(() => this._keepFile()),
      _map.screenBroadcast.subscribe(() => this._readAddable()),
    ];
    this._follow(_map.focusBroadcast.get());
    this._keepFile();
    this._readAddable();
  }

  get stateBroadcast(): IBroadcast<EditorState> {
    return this._state.broadcast;
  }

  /** The kinds of tiles that the place on the map can get. */
  get addableBroadcast(): IBroadcast<Addable> {
    return this._addable.broadcast;
  }

  /** Adds a tile to the place on the map, and selects the text that the user writes first. */
  add(kind: AddableKind): void {
    const { addable, blockedBy } = this._addable.get();
    const state = this._files.stateBroadcast.get();
    if (state.kind !== "ready" || blockedBy != null || !addable.includes(kind)) return;
    const owner = this._owner();
    const file = this._fileFor(owner);
    if (!state.files.has(file)) this._files.create(file);

    const { text, name, first } = addDeclaration(state.files.get(file)?.text ?? "", owner, kind);
    this._files.edit(file, text);
    if (owner != null) this._map.select(name);
    this.goTo({ file, index: first.start, end: first.end });
  }

  open(): void {
    this._change({ isOpen: true });
  }

  /** The text that is not saved stays. */
  close(): void {
    this._change({ isOpen: false });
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

  /** Saves each file with changes. A file that does not save opens, so the person sees the reason. */
  async saveAll(): Promise<void> {
    for (const file of unsavedFiles(this._files.stateBroadcast.get())) {
      await this._files.save(file);
      if (!unsavedFiles(this._files.stateBroadcast.get()).includes(file)) continue;
      this.goTo({ file, index: 0 });
      return;
    }
  }

  dispose(): void {
    for (const subscription of this._subscriptions) subscription.unsubscribe();
    this._state.dispose();
    this._addable.dispose();
  }

  private _owner(): DeclaredSymbol | null {
    const screen = this._map.screenBroadcast.get();
    return screen.kind === "ready" ? symbolAt(screen.names, screen.address) : null;
  }

  private _fileFor(owner: DeclaredSymbol | null): string {
    if (owner != null) return fileOf(owner);
    const { file } = this._state.get();
    if (file != null && !isBorrowed(file)) return file;
    const state = this._files.stateBroadcast.get();
    const own = state.kind === "ready" ? [...state.files.keys()].find((name) => !isBorrowed(name)) : undefined;
    return own ?? FIRST_FILE;
  }

  private _readAddable(): void {
    const screen = this._map.screenBroadcast.get();
    if (screen.kind !== "ready") return;
    const broken = new Set(screen.problems.filter((p) => p.code === "syntax").map((p) => p.file));
    const owner = this._owner();
    const file = this._fileFor(owner);
    this._addable.set({ addable: isBorrowed(file) ? [] : addableKinds(owner), blockedBy: broken.has(file) ? file : null });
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
    if ("file" in change) this._readAddable();
  }
}
