import { relativeLink } from "./link";
import type { FileResolver, ResolvedFile } from "./load";

/** Finds the files in memory. The ids are paths, the same as in a folder. */
export class InMemoryResolver implements FileResolver {
  private readonly _files: ReadonlyMap<string, string>;

  constructor(files: Readonly<Record<string, string>>) {
    this._files = new Map(Object.entries(files));
  }

  async resolve(specifier: string, importerId: string | null): Promise<ResolvedFile | null> {
    const id = relativeLink(specifier, importerId ?? "");
    const text = this._files.get(id);
    return text == null ? null : { id, text };
  }
}
