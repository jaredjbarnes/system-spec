import { watch } from "node:fs";
import { mkdir, readdir, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { load } from "../load";
import { FolderResolver } from "./folder_resolver.ts";

export type WriteOutcome =
  | { kind: "saved" }
  /** The file is not the same as the text that the change started from. Nothing is written. */
  | { kind: "conflict" }
  | { kind: "refused"; reason: string };

/** The `.system` files in one folder. It reads the files that they import, but writes only its own. */
export class SpecFolder {
  readonly root: string;
  private _lastWrite: Promise<unknown> = Promise.resolve();

  constructor(folder: string) {
    this.root = resolve(folder);
  }

  /** The files in the folder, and the files that they import from other places. */
  async read(): Promise<Record<string, string>> {
    const paths = (await readdir(this.root, { recursive: true }))
      .filter((path) => path.endsWith(".system") && !path.split(sep).includes("node_modules"))
      .sort();
    const entries = paths.map((path) => path.split(sep).join("/"));
    const { files } = await load(entries, new FolderResolver(this.root));
    return Object.fromEntries(files);
  }

  /** `base` is the text that the change started from. It is null for a new file. */
  write(file: string, text: string, base: string | null): Promise<WriteOutcome> {
    // One write at a time. If not, two writes can compare with the same text, and one is lost.
    const write = this._lastWrite.then(() => this._write(file, text, base));
    this._lastWrite = write.catch(() => {});
    return write;
  }

  private async _write(file: string, text: string, base: string | null): Promise<WriteOutcome> {
    const reason = refusal(file);
    if (reason != null) return { kind: "refused", reason };
    const path = join(this.root, file);
    const folder = await nearestFolder(dirname(path));
    if (isOutside(await realpath(this.root), await realpath(folder))) {
      return { kind: "refused", reason: "The file is outside the folder." };
    }

    const current = await readFile(path, "utf8").catch(ifMissing(null));
    if (current !== base) return { kind: "conflict" };
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
    return { kind: "saved" };
  }

  /** Calls back when a file changes. Returns a function that stops this. */
  onChange(callback: () => void): () => void {
    const watcher = watch(this.root, { recursive: true }, (_, path) => {
      if (path == null || path.endsWith(".system")) callback();
    });
    return () => watcher.close();
  }
}

function refusal(file: string): string | null {
  if (!file.endsWith(".system")) return "The name of the file must end with .system.";
  const parts = file.split("/");
  const isPlain = parts.every((part) => /^[\w][\w .-]*$/.test(part) && part !== "node_modules");
  return isPlain ? null : "The name can have letters, digits, spaces, and the characters _ - . / only.";
}

/** The path itself, or the nearest folder above it that exists. */
async function nearestFolder(path: string): Promise<string> {
  const found = await realpath(path).catch(ifMissing(null));
  return found ?? nearestFolder(dirname(path));
}

function isOutside(root: string, path: string): boolean {
  const steps = relative(root, path);
  return steps === ".." || steps.startsWith(`..${sep}`) || isAbsolute(steps);
}

function ifMissing<T>(value: T): (error: NodeJS.ErrnoException) => T {
  return (error) => {
    if (error.code === "ENOENT") return value;
    throw error;
  };
}
