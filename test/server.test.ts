import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { request, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { serve } from "../src/server/serve.ts";

let root: string;
let folder: string;
let server: Server;
let url: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "system-spec-"));
  folder = join(root, "spec");
  await mkdir(join(root, "pages"));
  await mkdir(folder);
  await writeFile(join(root, "pages", "index.html"), "the page");
  await writeFile(join(root, "secret.system"), "secret");
  await writeFile(join(folder, "a.system"), "one");
  await writeFile(join(folder, "notes.txt"), "not a spec");
  ({ server, url } = await serve(folder, join(root, "pages"), 0));
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await rm(root, { recursive: true });
});

/** Sends the path as it is. `fetch` would remove `..` from it. */
function send(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; text: string }>((resolve, reject) => {
    const { hostname, port } = new URL(url);
    const call = request({ hostname, port, method, path, headers }, async (response) => {
      let text = "";
      for await (const chunk of response) text += chunk;
      resolve({ status: response.statusCode!, text });
    });
    call.on("error", reject);
    call.end(body == null ? undefined : JSON.stringify(body));
  });
}

async function put(file: string, text: string, base: string | null) {
  return JSON.parse((await send("PUT", `/api/files/${encodeURIComponent(file)}`, { text, base })).text);
}

it("gives the page and only the .system files", async () => {
  expect((await send("GET", "/")).text).toBe("the page");
  expect(JSON.parse((await send("GET", "/api/files")).text)).toEqual({ "a.system": "one" });
});

it("writes a change, and a new file in a new folder", async () => {
  expect(await put("a.system", "two", "one")).toEqual({ kind: "saved" });
  expect(await put("more/b.system", "new", null)).toEqual({ kind: "saved" });
  expect(await readFile(join(folder, "a.system"), "utf8")).toBe("two");
  expect(await readFile(join(folder, "more/b.system"), "utf8")).toBe("new");
});

it("shows a file that the folder imports from a different place, but does not write it", async () => {
  const text = 'import { Secret } from "../secret.system"; import { X } from "../notes.txt";';
  await writeFile(join(folder, "b.system"), text);
  expect(JSON.parse((await send("GET", "/api/files")).text)).toEqual({
    "a.system": "one",
    "b.system": text,
    "../secret.system": "secret",
  });
  expect((await put("../secret.system", "bad", "secret")).kind).toBe("refused");
});

it("does not write when the file is different from the base", async () => {
  expect(await put("a.system", "two", "old")).toEqual({ kind: "conflict" });
  expect(await put("a.system", "two", null)).toEqual({ kind: "conflict" });
  expect(await readFile(join(folder, "a.system"), "utf8")).toBe("one");
});

it("saves only one of two changes to the same text", async () => {
  const outcomes = await Promise.all([put("a.system", "mine", "one"), put("a.system", "yours", "one")]);
  expect(outcomes.map((outcome) => outcome.kind).sort()).toEqual(["conflict", "saved"]);
  const saved = outcomes[0].kind === "saved" ? "mine" : "yours";
  expect(await readFile(join(folder, "a.system"), "utf8")).toBe(saved);
});

it.each(["../secret.system", "/secret.system", "a/../../secret.system", "a.txt", ".hidden/a.system", "node_modules/a.system"])(
  "refuses to write %s",
  async (file) => {
    expect((await put(file, "bad", "secret")).kind).toBe("refused");
    expect(await readFile(join(root, "secret.system"), "utf8")).toBe("secret");
  },
);

it("refuses to write through a link to a different folder", async () => {
  await symlink(root, join(folder, "link"));
  expect((await put("link/secret.system", "bad", "secret")).kind).toBe("refused");
  expect(await readFile(join(root, "secret.system"), "utf8")).toBe("secret");
});

it("refuses a page from a different site", async () => {
  expect((await send("GET", "/api/files", undefined, { origin: "http://example.com" })).status).toBe(403);
  expect((await send("GET", "/api/files", undefined, { host: "example.com" })).status).toBe(403);
});

it("does not give a file outside the pages", async () => {
  expect((await send("GET", "/../secret.system")).status).toBe(404);
  expect((await send("GET", "/%2e%2e%2fsecret.system")).status).toBe(404);
});
