import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { specServer } from "./spec_server.ts";

// SPEC_DIR is the folder to show. A relative path starts at the root of the repository.
const repository = resolve(import.meta.dirname, "..");
const folder = resolve(repository, process.env.SPEC_DIR ?? "examples/billing");

export default defineConfig({
  plugins: [react(), specServer(folder)],
  server: { fs: { allow: [repository] } },
});
