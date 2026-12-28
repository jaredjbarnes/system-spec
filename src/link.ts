/** Gives the id of the file that an import means, or null when there is no such file. */
export type Link = (specifier: string, importerId: string) => string | null;

/** Reads an import as a path from the folder of its file. The ids are paths with `/`, from one root. */
export function relativeLink(specifier: string, importerId: string): string {
  const segments = importerId.split("/").slice(0, -1);
  for (const segment of specifier.split("/")) {
    if (segment === "" || segment === ".") continue;
    // A path can go above the root: `../shared/money.system`.
    if (segment === ".." && segments.length > 0 && segments.at(-1) !== "..") segments.pop();
    else segments.push(segment);
  }
  return segments.join("/");
}

/** A file that a folder uses but does not own. The editor can show it, but cannot change it. */
export function isBorrowed(file: string): boolean {
  const segments = file.split("/");
  return segments[0] === ".." || segments.includes("node_modules");
}
