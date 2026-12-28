import { type IBroadcast, Signal } from "@j13b/state";
import { isBorrowed } from "../../src/link";
import type { WriteOutcome } from "../../src/server/spec_folder";

/** Reads and writes the `.system` files. */
export interface SourcePort {
  read(): Promise<ReadonlyMap<string, string>>;
  /** Writes only if the file is still the same as `base`. A `base` of null is a new file. */
  write(file: string, text: string, base: string | null): Promise<WriteOutcome>;
  /** Calls back when a file changes. Returns a function that stops this. */
  onChange(callback: () => void): () => void;
}

export interface SpecFile {
  /** The text on the screen. */
  text: string;
  /** The text in the folder, or null when the file is not there. */
  saved: string | null;
  /** `conflict` means that the file changed in the folder while it also changed here. */
  status: "saved" | "changed" | "conflict";
}

export type FilesState =
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  | { kind: "ready"; files: ReadonlyMap<string, SpecFile>; message: string | null };

/** The files with changes that are not in the folder. */
export function unsavedFiles(state: FilesState): string[] {
  return state.kind === "ready" ? [...state.files].filter(([, { status }]) => status !== "saved").map(([file]) => file) : [];
}

/** Holds the text of the files, and the changes that are not saved. */
export class SpecFiles {
  private readonly _state = new Signal<FilesState>({ kind: "loading" });
  private _files = new Map<string, SpecFile>();
  private _latestRead = 0;
  private readonly _stop: () => void;

  constructor(private readonly _source: SourcePort) {
    this._stop = _source.onChange(() => void this.load());
  }

  get stateBroadcast(): IBroadcast<FilesState> {
    return this._state.broadcast;
  }

  async load(): Promise<void> {
    const read = ++this._latestRead;
    try {
      const sources = await this._source.read();
      if (read !== this._latestRead) return; // A newer read has the correct text.
      this._merge(sources);
      this._show(null);
    } catch (error) {
      if (read !== this._latestRead) return;
      const message = error instanceof Error ? error.message : String(error);
      // The text that is not saved must stay on the screen.
      if (this._files.size > 0) this._show(message);
      else this._state.set({ kind: "failed", message });
    }
  }

  edit(file: string, text: string): void {
    const current = this._files.get(file);
    if (current == null || current.text === text || isBorrowed(file)) return;
    this._set(file, text, current.saved, current.status === "conflict");
    this._show(null);
  }

  /** Starts a new file. It is in the folder only after a save. */
  create(file: string): void {
    if (this._files.has(file)) return this._show(`${file} is already there.`);
    this._files.set(file, { text: "", saved: null, status: "changed" });
    this._show(null);
  }

  async save(file: string): Promise<void> {
    const current = this._files.get(file);
    if (current == null || current.status === "saved") return;
    const { text, saved } = current;
    if (current.status === "conflict") return this._show(`${file} changed in the folder. Choose which text to keep.`);
    this._latestRead++; // A read that is in progress can have the text from before this save.
    let outcome: WriteOutcome;
    try {
      outcome = await this._source.write(file, text, saved);
    } catch (error) {
      outcome = { kind: "refused", reason: error instanceof Error ? error.message : String(error) };
    }
    if (outcome.kind === "refused") return this._show(`${file} is not saved. ${outcome.reason}`);
    if (outcome.kind === "saved") {
      this._latestRead++;
      // The text can change while the save is in progress.
      this._set(file, this._files.get(file)?.text ?? text, text, false);
      this._show(null);
    }
    await this.load();
  }

  /** Replaces the text on the screen with the text in the folder. */
  discard(file: string): void {
    const current = this._files.get(file);
    if (current == null) return;
    if (current.saved == null) this._files.delete(file);
    else this._set(file, current.saved, current.saved, false);
    this._show(null);
  }

  /** Ends a conflict with the text on the screen. The next save replaces the text in the folder. */
  keep(file: string): void {
    const current = this._files.get(file);
    if (current == null) return;
    this._set(file, current.text, current.saved, false);
    this._show(null);
  }

  dispose(): void {
    this._latestRead++;
    this._stop();
    this._state.dispose();
  }

  private _merge(sources: ReadonlyMap<string, string>): void {
    const merged = new Map<string, SpecFile>();
    for (const [file, saved] of sources) {
      const current = this._files.get(file);
      const text = current == null || current.status === "saved" ? saved : current.text;
      const isConflict = current != null && (current.status === "conflict" || current.saved !== saved);
      merged.set(file, fileOf(text, saved, isConflict));
    }
    // A file that is not in the folder stays here if it has changes.
    for (const [file, current] of this._files) {
      if (!merged.has(file) && current.status !== "saved") merged.set(file, { ...current, saved: null, status: "changed" });
    }
    this._files = new Map([...merged].sort(([a], [b]) => Number(isBorrowed(a)) - Number(isBorrowed(b)) || (a < b ? -1 : 1)));
  }

  private _set(file: string, text: string, saved: string | null, isConflict: boolean): void {
    this._files.set(file, fileOf(text, saved, isConflict));
  }

  private _show(message: string | null): void {
    this._state.set({ kind: "ready", files: new Map(this._files), message });
  }
}

function fileOf(text: string, saved: string | null, isConflict: boolean): SpecFile {
  return { text, saved, status: text === saved ? "saved" : isConflict ? "conflict" : "changed" };
}
