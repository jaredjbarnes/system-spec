import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { specApi } from "../src/server/spec_api.ts";
import { SpecFolder } from "../src/server/spec_folder.ts";

// SPEC_DIR is the folder to show in development. A relative path starts at the root of the repository.
const repository = resolve(import.meta.dirname, "..");
const folder = resolve(repository, process.env.SPEC_DIR ?? "examples/billing");

/** Gives the development server the same API as the `system-spec` command. */
function api(): Plugin {
  const answer = specApi(new SpecFolder(folder));
  return {
    name: "system-spec",
    configureServer({ middlewares }) {
      middlewares.use(async (request, response, next) => {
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
