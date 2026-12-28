import { defineConfig } from "vite";

// Builds the command and the library. `ui/vite.config.ts` builds the page.
export default defineConfig({
  build: {
    ssr: true,
    rollupOptions: { input: { cli: "src/cli.ts", index: "src/index.ts", node: "src/node.ts" } },
  },
});
