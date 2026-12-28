import { createServer, type Server } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { specApi } from "./spec_api.ts";
import { SpecFolder } from "./spec_folder.ts";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

/** Serves the renderer and the editor for one folder. Only this computer can connect to it. */
export function serve(folder: string, pages: string, port: number): Promise<{ server: Server; url: string }> {
  const api = specApi(new SpecFolder(folder));
  const server = createServer(async (request, response) => {
    if (await api(request, response)) return;
    const { pathname } = new URL(request.url ?? "/", "http://localhost");
    // `normalize` on an absolute path removes each `..`, so the file is always in `pages`.
    const file = pathname === "/" ? "/index.html" : normalize(decodeURIComponent(pathname));
    try {
      const content = await readFile(join(pages, file));
      response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
      response.end(content);
    } catch {
      response.writeHead(404).end("Not found");
    }
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const address = server.address();
      const actual = typeof address === "object" && address != null ? address.port : port;
      resolve({ server, url: `http://localhost:${actual}` });
    });
  });
}
