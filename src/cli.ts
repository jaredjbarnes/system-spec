import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { check } from "./check";

const [folder] = process.argv.slice(2);
if (folder == null) {
  console.error("Give the folder to check. For example: npm run check -- examples/billing");
  process.exit(2);
}

const sources = new Map(
  readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".system"))
    .sort()
    .map((file) => [file.replaceAll("\\", "/"), readFileSync(join(folder, file), "utf8")]),
);

const problems = check(sources);
for (const { file, line, column, code, message } of problems) {
  console.log(`${join(folder, file)}:${line}:${column} ${code}: ${message}`);
}
console.log(`${sources.size} files, ${problems.length} problems`);
process.exitCode = problems.length === 0 ? 0 : 1;
