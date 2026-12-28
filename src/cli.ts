#!/usr/bin/env node
import { existsSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { check } from "./check";
import { serve } from "./server/serve.ts";
import { SpecFolder } from "./server/spec_folder.ts";

const HELP = `system-spec <folder> [--port 4400]   Shows the map and the editor for the .system files.
system-spec check <folder>           Finds the mistakes. The exit code is 1 if there are errors.`;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { port: { type: "string", default: "4400" }, help: { type: "boolean", short: "h" } },
});
const [command, target] = positionals[0] === "check" ? ["check", positionals[1]] : ["open", positionals[0]];

if (values.help) console.log(HELP);
else if (target == null) fail(HELP);
else if (!existsSync(target)) fail(`There is no folder "${target}". Make it first, for example: mkdir ${target}`);
else if (command === "check") await checkFolder(target);
else await openFolder(target, Number(values.port));

async function checkFolder(folder: string): Promise<void> {
  const sources = new Map(Object.entries(await new SpecFolder(folder).read()));
  const problems = check(sources);
  for (const { file, line, column, severity, code, message } of problems) {
    console.log(`${join(folder, file)}:${line}:${column} ${severity} ${code}: ${message}`);
  }
  const errors = problems.filter((problem) => problem.severity === "error").length;
  console.log(`${sources.size} files, ${errors} errors, ${problems.length - errors} warnings`);
  process.exitCode = errors === 0 ? 0 : 1;
}

async function openFolder(folder: string, port: number): Promise<void> {
  if (!Number.isInteger(port) || port < 0 || port > 65535) return fail(`${values.port} is not a port.`);
  try {
    const { url } = await serve(folder, join(import.meta.dirname, "ui"), port);
    console.log(`The map of ${folder} is at ${url}\nPress Ctrl+C to stop.`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
    fail(`Port ${port} is in use. Use a different one: system-spec ${folder} --port ${port + 1}`);
  }
}

function fail(message: string): void {
  console.error(message);
  process.exitCode = 2;
}
