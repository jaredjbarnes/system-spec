import { readdir, readFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import type { Plugin } from "vite";

/** Serves the `.system` files in a folder, and tells the browser when one of them changes. */
export function specServer(folder: string): Plugin {
  const root = resolve(folder);
  return {
    name: "system-spec",
    configureServer(server) {
      server.watcher.add(root);
      server.watcher.on("all", (_, path) => {
        if (path.startsWith(root + sep) && path.endsWith(".system")) server.ws.send("system-spec:changed");
      });
      server.middlewares.use("/__system-spec/files", async (_, response) => {
        try {
          const paths = (await readdir(root, { recursive: true }))
            .filter((path) => path.endsWith(".system") && !path.split(sep).includes("node_modules"))
            .sort();
          const files = await Promise.all(
            paths.map(async (path) => [path.split(sep).join("/"), await readFile(join(root, path), "utf8")]),
          );
          response.setHeader("content-type", "application/json");
          response.end(JSON.stringify(Object.fromEntries(files)));
        } catch (error) {
          response.statusCode = 500;
          response.end(String(error));
        }
      });
    },
  };
}
