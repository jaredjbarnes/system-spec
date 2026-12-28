import { describe, expect, it } from "vitest";
import { check } from "../src/check";
import { relativeLink } from "../src/link";
import { type FileResolver, load } from "../src/load";
import { InMemoryResolver } from "../src/memory_resolver";

async function loaded(files: Record<string, string>, ...entries: string[]) {
  return load(entries, new InMemoryResolver(files));
}

it("reads the entries and the files that they import, but no others", async () => {
  const { files, link } = await loaded(
    {
      "main.system": 'import { B } from "./parts/b.system"; data A { B b; }',
      "parts/b.system": 'import { C } from "../c.system"; data B { C c; }',
      "c.system": "scalar C;",
      "other.system": "scalar D;",
    },
    "main.system",
  );
  expect([...files.keys()]).toEqual(["main.system", "parts/b.system", "c.system"]);
  expect(check(files, link)).toEqual([]);
});

it("reads files that import each other one time", async () => {
  const { files, link } = await loaded(
    {
      "a.system": 'import { B } from "./b.system"; data A { optional B b; }',
      "b.system": 'import { A } from "./a.system"; data B { optional A a; }',
    },
    "a.system",
  );
  expect([...files.keys()]).toEqual(["a.system", "b.system"]);
  expect(check(files, link)).toEqual([]);
});

it("reports a missing import at its position, and gives the missing entries", async () => {
  const { files, link, missingEntries } = await loaded(
    { "a.system": 'import { B } from "./gone.system"; data A { B b; }' },
    "a.system",
    "none.system",
  );
  expect(missingEntries).toEqual(["none.system"]);
  expect(check(files, link)).toMatchObject([{ code: "unknown-file", file: "a.system", line: 1 }]);
});

it("continues when a file has a syntax problem", async () => {
  const { files, link } = await loaded(
    { "a.system": 'import { B } from "./b.system"; data A { B b; }', "b.system": "data B {" },
    "a.system",
  );
  expect(check(files, link)).toMatchObject([{ code: "syntax", file: "b.system" }]);
});

describe("a resolver with ids that are not paths", () => {
  const calls: [string, string | null][] = [];
  const texts: Record<string, string> = {
    "row:1": 'import { Money } from "@acme/money"; import { Tax } from "tax"; data A { Money m; Tax t; }',
    "row:2": "scalar Money;",
    "row:3": 'import { Money } from "money"; data Tax { Money m; }',
  };
  // Two specifiers mean the same file.
  const ids: Record<string, string> = { main: "row:1", "@acme/money": "row:2", money: "row:2", tax: "row:3" };
  const resolver: FileResolver = {
    async resolve(specifier, importerId) {
      calls.push([specifier, importerId]);
      const id = ids[specifier];
      return id == null ? null : { id, text: texts[id]! };
    },
  };

  it("gives the id of the importer, and joins the files with the same id", async () => {
    const { files, link } = await load(["main"], resolver);
    expect(calls).toEqual([["main", null], ["@acme/money", "row:1"], ["tax", "row:1"], ["money", "row:3"]]);
    expect([...files.keys()]).toEqual(["row:1", "row:2", "row:3"]);
    expect(check(files, link)).toEqual([]);
  });
});

it("gives the same order when the answers come in a different order", async () => {
  const memory = new InMemoryResolver({
    "a.system": 'import { B } from "./b.system"; import { C } from "./c.system"; data A { B b; C c; }',
    "b.system": "scalar B;",
    "c.system": "scalar C;",
  });
  const second = Promise.withResolvers<void>();
  const resolver: FileResolver = {
    async resolve(specifier, importerId) {
      if (specifier === "./b.system") await second.promise;
      const file = await memory.resolve(specifier, importerId);
      if (specifier === "./c.system") second.resolve();
      return file;
    },
  };
  const { files } = await load(["a.system"], resolver);
  expect([...files.keys()]).toEqual(["a.system", "b.system", "c.system"]);
});

it.each([
  ["./b.system", "x/a.system", "x/b.system"],
  ["../b.system", "x/a.system", "b.system"],
  ["../b.system", "a.system", "../b.system"],
  ["../../b.system", "../x/a.system", "../../b.system"],
  ["./../x/b.system", "../y/a.system", "../x/b.system"],
])("reads %s in %s as %s", (specifier, importer, id) => {
  expect(relativeLink(specifier, importer)).toBe(id);
});
