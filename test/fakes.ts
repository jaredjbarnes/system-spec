import type { Address } from "../src/map";
import type { WriteOutcome } from "../src/server/spec_folder";
import type { PlacePort } from "../ui/src/map_presenter";
import type { SourcePort } from "../ui/src/spec_files";

/** A folder in memory. It obeys the same rule as the real one: a write needs the current text. */
export class InMemorySource implements SourcePort {
  readonly files: Map<string, string>;
  /** Set a promise here to hold the next read or write until the test releases it. */
  hold: Promise<void> | null = null;
  failure: string | null = null;
  private _changed: () => void = () => {};

  constructor(files: Record<string, string>) {
    this.files = new Map(Object.entries(files));
  }

  async read(): Promise<ReadonlyMap<string, string>> {
    const files = new Map(this.files); // A slow read has the text from when it started.
    await this._wait();
    return files;
  }

  async write(file: string, text: string, base: string | null): Promise<WriteOutcome> {
    await this._wait();
    if ((this.files.get(file) ?? null) !== base) return { kind: "conflict" };
    this.files.set(file, text);
    return { kind: "saved" };
  }

  onChange(callback: () => void): () => void {
    this._changed = callback;
    return () => {
      this._changed = () => {};
    };
  }

  announce(): void {
    this._changed();
  }

  private async _wait(): Promise<void> {
    const { hold, failure } = this;
    this.hold = null;
    await hold;
    if (failure != null) throw new Error(failure);
  }
}

export class InMemoryPlace implements PlacePort {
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

  replace(address: Address): void {
    this.history[this.history.length - 1] = address;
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
