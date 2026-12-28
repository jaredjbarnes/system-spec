import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { relativeLink } from "../link";
import type { FileResolver, ResolvedFile } from "../load";

/** Finds `.system` files on the disk. An id is a path from the root, and it can go above the root. */
export class FolderResolver implements FileResolver {
  constructor(private readonly _root: string) {}

  async resolve(specifier: string, importerId: string | null): Promise<ResolvedFile | null> {
    const id = relativeLink(specifier, importerId ?? "");
    if (!id.endsWith(".system")) return null;
    try {
      return { id, text: await readFile(join(this._root, id), "utf8") };
    } catch (error) {
      if (["ENOENT", "ENOTDIR", "EISDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return null;
      throw error;
    }
  }
}
