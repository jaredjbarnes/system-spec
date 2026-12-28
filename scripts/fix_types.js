// Node needs the extension in each import. TypeScript writes the imports as they are in the source.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const folder = "dist/types";
for (const path of readdirSync(folder, { recursive: true }).filter((name) => name.endsWith(".d.ts"))) {
  const file = join(folder, path);
  const text = readFileSync(file, "utf8");
  writeFileSync(file, text.replace(/((?:from |import\()")(\.\.?\/[^"]+?)(?:\.ts)?"/g, '$1$2.js"'));
}
