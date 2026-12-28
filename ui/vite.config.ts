import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

// SPEC_DIR is the folder to show in development. A relative path starts at the root of the repository.
const repository = resolve(import.meta.dirname, "..");
const folder = resolve(repository, process.env.SPEC_DIR ?? "examples/billing");

/** Gives the development server the same API as the `system-spec` command. */
function api(): Plugin {
  return {
    name: "system-spec",
    async configureServer(server) {
      // Vite loads these files, because only Vite can read the grammar files that they import.
      const load = (file: string) => server.ssrLoadModule(resolve(repository, "src/server", file));
      const { specApi } = (await load("spec_api.ts")) as typeof import("../src/server/spec_api.ts");
      const { SpecFolder } = (await load("spec_folder.ts")) as typeof import("../src/server/spec_folder.ts");
      const answer = specApi(new SpecFolder(folder));
      server.middlewares.use(async (request, response, next) => {
        if (!(await answer(request, response))) next();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), api()],
  server: { fs: { allow: [repository] } },
  build: { outDir: resolve(repository, "dist/ui"), emptyOutDir: true, chunkSizeWarningLimit: 1500 },
});
