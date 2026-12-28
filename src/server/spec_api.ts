import type { IncomingMessage, ServerResponse } from "node:http";
import type { SpecFolder } from "./spec_folder.ts";

const PREFIX = "/api/files";
const MAX_BODY = 5_000_000; // A spec is text that a person writes. A larger body is a mistake.

/** Answers the requests of the browser. Returns false when the request is not for this API. */
export function specApi(folder: SpecFolder): (request: IncomingMessage, response: ServerResponse) => Promise<boolean> {
  const listeners = new Set<ServerResponse>();
  let stop: (() => void) | null = null;

  const listen = (response: ServerResponse) => {
    response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    response.write(": ready\n\n");
    listeners.add(response);
    stop ??= folder.onChange(() => {
      for (const listener of listeners) listener.write("data: changed\n\n");
    });
    response.on("close", () => {
      listeners.delete(response);
      if (listeners.size > 0) return;
      stop?.();
      stop = null;
    });
  };

  return async (request, response) => {
    const { pathname } = new URL(request.url ?? "/", "http://localhost");
    if (pathname !== "/api/changes" && pathname !== PREFIX && !pathname.startsWith(`${PREFIX}/`)) return false;
    // A page from a different site must not read or change the files through this server.
    if (!isLocal(request)) {
      send(response, 403, { error: "Only a page from this server can use it." });
      return true;
    }
    try {
      if (pathname === "/api/changes") listen(response);
      else if (request.method === "GET" && pathname === PREFIX) send(response, 200, await folder.read());
      else if (request.method === "PUT") {
        const { text, base } = JSON.parse(await bodyOf(request));
        if (typeof text !== "string" || (base !== null && typeof base !== "string")) {
          send(response, 400, { error: "The body needs `text`, and `base` as text or null." });
        } else {
          send(response, 200, await folder.write(decodeURIComponent(pathname.slice(PREFIX.length + 1)), text, base));
        }
      } else send(response, 405, { error: "This method is not available." });
    } catch (error) {
      send(response, 500, { error: error instanceof Error ? error.message : String(error) });
    }
    return true;
  };
}

function isLocal({ headers }: IncomingMessage): boolean {
  const host = headers.host ?? "";
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)) return false;
  return headers.origin == null || headers.origin === `http://${host}`;
}

async function bodyOf(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error("The file is too large.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}
