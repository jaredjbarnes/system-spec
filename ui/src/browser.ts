import type { Address } from "../../src/map";
import type { WriteOutcome } from "../../src/server/spec_folder";
import type { PlacePort } from "./map_presenter";
import type { SourcePort } from "./spec_files";

/** Reads and writes the files through the server. */
export class ServerSource implements SourcePort {
  async read(): Promise<ReadonlyMap<string, string>> {
    return new Map(Object.entries(await answer<Record<string, string>>(fetch("/api/files"))));
  }

  write(file: string, text: string, base: string | null): Promise<WriteOutcome> {
    const path = file.split("/").map(encodeURIComponent).join("/");
    return answer(fetch(`/api/files/${path}`, { method: "PUT", body: JSON.stringify({ text, base }) }));
  }

  onChange(callback: () => void): () => void {
    const changes = new EventSource("/api/changes");
    let connected = false;
    changes.onopen = () => {
      // Changes can occur while there is no connection.
      if (connected) callback();
      connected = true;
    };
    changes.onmessage = callback;
    return () => changes.close();
  }
}

async function answer<T>(request: Promise<Response>): Promise<T> {
  const response = await request;
  if (!response.ok) throw new Error(((await response.json()) as { error: string }).error);
  return (await response.json()) as T;
}

const hashOf = (address: Address) => `#/${address.map(encodeURIComponent).join("/")}`;

/** Keeps the address in the hash of the URL, so back, forward and links work. */
export class HashPlace implements PlacePort {
  read(): Address {
    return location.hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  }

  go(address: Address): void {
    history.pushState(null, "", hashOf(address));
  }

  replace(address: Address): void {
    history.replaceState(null, "", hashOf(address));
  }

  onMove(callback: () => void): () => void {
    window.addEventListener("popstate", callback);
    return () => window.removeEventListener("popstate", callback);
  }
}
