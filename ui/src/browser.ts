import type { Address } from "../../src/map";
import type { PlacePort, SourcePort } from "./map_presenter";

/** Reads the files from the development server. */
export class ServerSource implements SourcePort {
  async read(): Promise<ReadonlyMap<string, string>> {
    const response = await fetch("/__system-spec/files");
    if (!response.ok) throw new Error(await response.text());
    return new Map(Object.entries((await response.json()) as Record<string, string>));
  }

  onChange(callback: () => void): () => void {
    import.meta.hot?.on("system-spec:changed", callback);
    return () => import.meta.hot?.off("system-spec:changed", callback);
  }
}

/** Keeps the address in the hash of the URL, so back, forward and links work. */
export class HashPlace implements PlacePort {
  read(): Address {
    return location.hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  }

  go(address: Address): void {
    history.pushState(null, "", `#/${address.map(encodeURIComponent).join("/")}`);
  }

  onMove(callback: () => void): () => void {
    window.addEventListener("popstate", callback);
    return () => window.removeEventListener("popstate", callback);
  }
}
