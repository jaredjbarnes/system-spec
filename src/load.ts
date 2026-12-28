import type { Link } from "./link";
import { parse } from "./parse";
import { readFile } from "./read";

export interface ResolvedFile {
  /** Two imports that give the same id mean the same file. The library compares ids, and does not read them. */
  id: string;
  text: string;
}

/** Decides which file an import means, and gives its text. */
export interface FileResolver {
  /**
   * `specifier` is the text of the import. `importerId` is the id of the file with the import, or
   * null for an entry. The result is null when there is no such file.
   */
  resolve(specifier: string, importerId: string | null): Promise<ResolvedFile | null>;
}

export interface Program {
  /** The text of each file. The key is the id of the file. */
  files: ReadonlyMap<string, string>;
  link: Link;
  /** The entries that the resolver did not find. A missing import is a problem in its file. */
  missingEntries: string[];
}

interface Request {
  specifier: string;
  importerId: string | null;
}

/** Reads the entries, and all the files that they import. Files can import each other. */
export async function load(entries: readonly string[], resolver: FileResolver): Promise<Program> {
  const files = new Map<string, string>();
  const links = new Map<string, string>();
  const missingEntries: string[] = [];
  const keyOf = (specifier: string, importerId: string) => JSON.stringify([importerId, specifier]);

  let requests: Request[] = entries.map((specifier) => ({ specifier, importerId: null }));
  while (requests.length > 0) {
    // The answers can come in any order. The order of the files is the order of the requests.
    const answers = await Promise.all(requests.map((r) => resolver.resolve(r.specifier, r.importerId)));
    const next: Request[] = [];
    requests.forEach(({ specifier, importerId }, i) => {
      const file = answers[i];
      if (file == null) {
        if (importerId == null) missingEntries.push(specifier);
        return;
      }
      if (importerId != null) links.set(keyOf(specifier, importerId), file.id);
      if (files.has(file.id)) return;
      files.set(file.id, file.text);
      next.push(...importsOf(file.text).map((from) => ({ specifier: from, importerId: file.id })));
    });
    requests = next;
  }
  return { files, link: (specifier, importerId) => links.get(keyOf(specifier, importerId)) ?? null, missingEntries };
}

/** The imports of a file. A file with a syntax problem has none, and the check reports the problem. */
function importsOf(text: string): string[] {
  const outcome = parse(text);
  if (outcome.kind !== "parsed-file") return [];
  return [...new Set(readFile(outcome.tree).imports.map(({ from }) => from.text))];
}
