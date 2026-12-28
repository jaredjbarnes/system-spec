import { describe, expect, it } from "vitest";
import { open } from "../src/check";
import { detailsOf } from "../src/details";
import { hiveCells, hiveLinks, mapEdges, mapNodes, neighborsOf, symbolAt } from "../src/map";

const SOURCES = new Map([
  [
    "shop.system",
    `/// Sells things.
system Shop {
  embed Cart cart;
  embed Checkout checkout { Items = CartItems; Bills = Bills; }
  on checkout.Done do Close;
  action Close();
  signal bool busy;
  expose checkout.Submit;
  port Bills { action Send(); }
}
system Cart { action Add(); }
system Checkout {
  action Submit();
  event Done {}
  port Items();
  port Bills { action Send(); }
}
system Billing { action Bill(); }
adapter CartItems fulfills Checkout.Items { uses Cart; }
adapter ShopBills fulfills Shop.Bills { uses Billing; }
adapter FakeBills fulfills Shop.Bills;
assembly Real { run Shop; Shop.Bills = ShopBills; }
assembly Demo { run Shop; Shop.Bills = FakeBills; }`,
  ],
  [
    "edge.system",
    `import { Shop } from "./shop.system";
api Site { endpoint Buy(); }
adapter BuyInShop fulfills Site.Buy { uses Shop; }
assembly Web { run Site; Site.Buy = BuyInShop; Shop.Bills = NoBills; }
adapter NoBills fulfills Shop.Bills;`,
  ],
]);
const { names, problems } = open(SOURCES);
const SHOP = "shop.system:Shop";

function side(neighbors: { label: string; address: readonly string[]; cells: string[] }[]) {
  return neighbors.map(({ label, address, cells }) => ({ label, address, cells }));
}

it("uses a correct example", () => {
  expect(problems).toEqual([]);
});

describe("the full map", () => {
  it("shows an embedded system only in its parent", () => {
    expect(mapNodes(names).map((node) => node.id)).toEqual([SHOP, "shop.system:Billing", "edge.system:Site"]);
  });

  it("connects a port to the systems that its adapters use", () => {
    expect(mapEdges(names)).toEqual([
      { from: SHOP, entry: "Bills", to: "shop.system:Billing" },
      { from: "edge.system:Site", entry: "Buy", to: SHOP },
    ]);
  });
});

describe("a hive", () => {
  const shop = symbolAt(names, [SHOP])!;

  it("puts each part on its side, and includes the exposed parts", () => {
    expect(hiveCells(names, shop).map((c) => `${c.side} ${c.kind} ${c.name}`)).toEqual([
      "inside embed cart",
      "inside embed checkout",
      "left action Close",
      "bottom signal busy",
      "right port Bills",
      "left action Submit",
    ]);
  });

  it("gives an embedded system its own hive", () => {
    const checkout = hiveCells(names, shop).find((c) => c.name === "checkout")!;
    expect(hiveCells(names, checkout.inner!).map((c) => c.name)).toEqual(["Submit", "Done", "Items", "Bills"]);
  });

  it("links the embedded systems, the ports and the reactions", () => {
    expect(hiveLinks(names, shop)).toEqual([
      { from: "checkout", to: "Close", kind: "reaction" },
      { from: "checkout", to: "cart", kind: "wire" },
      { from: "checkout", to: "Bills", kind: "wire" },
      { from: "checkout", to: "Submit", kind: "expose" },
    ]);
  });
});

describe("neighbors", () => {
  it("shows the users and the used systems of a top-level system", () => {
    const { left, right } = neighborsOf(names, [SHOP]);
    expect(side(left)).toEqual([{ label: "Site", address: ["edge.system:Site"], cells: [] }]);
    expect(side(right)).toEqual([{ label: "Billing", address: ["shop.system:Billing"], cells: ["Bills"] }]);
  });

  it("shows the parent, the siblings and the parent ports of an embedded system", () => {
    const { left, right } = neighborsOf(names, [SHOP, "checkout"]);
    expect(side(left)).toEqual([{ label: "Shop", address: [SHOP], cells: [] }]);
    expect(side(right)).toEqual([
      { label: "cart", address: [SHOP, "cart"], cells: ["Items"] },
      { label: "Shop.Bills", address: [SHOP], cells: ["Bills"] },
    ]);
    expect(side(neighborsOf(names, [SHOP, "cart"]).left).map((n) => n.label)).toEqual(["Shop", "checkout"]);
  });

  it("finds nothing at an address that does not exist", () => {
    expect(symbolAt(names, [SHOP, "missing"])).toBeNull();
    expect(symbolAt(names, ["shop.system:Missing", "cart"])).toBeNull();
  });
});

it("gives the details of a port", () => {
  const port = symbolAt(names, [SHOP])!.members.get("Bills")!;
  expect(detailsOf(names, SOURCES, port)).toEqual({
    name: "Shop.Bills",
    kind: "port",
    doc: "",
    text: "port Bills { action Send(); }",
    exits: [],
    fillers: [
      { name: "ShopBills", uses: ["Billing"], assemblies: ["Real"] },
      { name: "FakeBills", uses: [], assemblies: ["Demo"] },
      { name: "NoBills", uses: [], assemblies: ["Web"] },
    ],
  });
  expect(detailsOf(names, SOURCES, symbolAt(names, [SHOP])!).doc).toBe("Sells things.");
});

it("gives the failures of an action and what causes them", () => {
  const sources = new Map([["a.system", `data No {} data Busy {} system S {
    action Go(int64 n) fails (No, Busy) { refuse No when n < 1; refuse No when n > 9; } }`]]);
  const go = symbolAt(open(sources).names, ["a.system:S"])!.members.get("Go")!;
  expect(detailsOf(open(sources).names, sources, go).exits).toEqual([
    { failure: "No", when: ["n < 1", "n > 9"] },
    { failure: "Busy", when: [] },
  ]);
});

it("shows a direct wire as a connection", () => {
  const sources = new Map([["a.system", `system S { action Go(); } api A { endpoint Go(); }
    assembly T { run A; A.Go = S.Go; }`]]);
  const direct = open(sources);
  expect(direct.problems).toEqual([]);
  expect(mapEdges(direct.names)).toEqual([{ from: "a.system:A", entry: "Go", to: "a.system:S" }]);
  const entry = symbolAt(direct.names, ["a.system:A"])!.members.get("Go")!;
  expect(detailsOf(direct.names, sources, entry).fillers).toEqual([{ name: "S.Go", uses: ["S"], assemblies: ["T"] }]);
});

it("links an embedded system that fills the port of a different one", () => {
  const { names: inner } = open(new Map([["a.system", `system P { embed B b; embed C c { In = b.Go; } }
    system B { action Go(); } system C { port In(); }`]]));
  const parent = symbolAt(inner, ["a.system:P"])!;
  expect(hiveLinks(inner, parent)).toEqual([{ from: "c", to: "b", kind: "wire" }]);
  expect(side(neighborsOf(inner, ["a.system:P", "c"]).right)).toEqual([
    { label: "b", address: ["a.system:P", "b"], cells: ["In"] },
  ]);
});

it("puts an internal part in the hive, and not on its edge", () => {
  const { names: inner } = open(new Map([["a.system", "system S { internal action Go(); internal signal bool on; action Stop(); }"]]));
  expect(hiveCells(inner, symbolAt(inner, ["a.system:S"])!).map((c) => `${c.side} ${c.kind} ${c.name}`)).toEqual([
    "inside action Go", "inside signal on", "left action Stop",
  ]);
});

it("keeps systems that contain themselves or each other on the full map", () => {
  const { names: inner } = open(new Map([["a.system", `system Tree { embed repeated Tree branches; }
    system A { embed B b; } system B { embed repeated A parts; } system Top { embed Leaf leaf; } system Leaf { embed repeated Leaf more; }`]]));
  expect(mapNodes(inner).map((node) => node.id)).toEqual(["a.system:Tree", "a.system:A", "a.system:Top"]);
  expect(symbolAt(inner, ["a.system:Tree", "branches", "branches"])!.name).toBe("Tree");
});

it("gives the shape and the adapter of a shared port", () => {
  const sources = new Map([["a.system", `/// Keeps text.
port Files { action Read(); }
system S { port Files work; port Files spare; }
system Disk {}
adapter OnDisk fulfills Files { uses Disk; }
adapter Fake fulfills Files;
assembly T { run S; S.work = OnDisk; S.spare = Fake; }`]]);
  const { names: inner, problems: none } = open(sources);
  expect(none).toEqual([]);
  expect(mapEdges(inner)).toEqual([{ from: "a.system:S", entry: "work", to: "a.system:Disk" }]);
  expect(detailsOf(inner, sources, symbolAt(inner, ["a.system:S"])!.members.get("work")!)).toEqual({
    name: "S.work",
    kind: "port",
    doc: "Keeps text.",
    text: "port Files work;\n\nport Files { action Read(); }",
    exits: [],
    fillers: [{ name: "OnDisk", uses: ["Disk"], assemblies: ["T"] }],
  });
});

it("links an action to each part that it uses, one time", () => {
  const { names: inner } = open(new Map([["a.system", `system S { port Log { action Add(); action Clear(); } embed C c;
    action Go() { uses Log.Add; uses Log.Clear; uses c.Do; } } system C { action Do(); }`]]));
  expect(hiveLinks(inner, symbolAt(inner, ["a.system:S"])!)).toEqual([
    { from: "Go", to: "Log", kind: "use" },
    { from: "Go", to: "c", kind: "use" },
  ]);
});

it("tells the failure of an id that nothing has", () => {
  const sources = new Map([["a.system", `scalar Id; data Lost {} data No {} system C { action Go(int64 n) fails (No) { refuse No when n < 1; } }
    system S { embed repeated C parts by Id fails Lost; expose parts.Go; }`]]);
  const { names: inner } = open(sources);
  const go = hiveCells(inner, symbolAt(inner, ["a.system:S"])!).find((cell) => cell.name === "Go")!;
  expect(detailsOf(inner, sources, go.symbol).exits).toEqual([
    { failure: "Lost", when: ["nothing has this id"] },
    { failure: "No", when: ["n < 1"] },
  ]);
});

it("links an action to the signals, data and settings in its contract", () => {
  const { names: inner } = open(new Map([["a.system", `system S {
    data No {} data Job { key string id; int32 size; } enum Work { IDLE, BUSY, JAM }
    signal Work work starts IDLE; signal bool muted starts false; signal int32 count starts 0; setting int32 most = 9;
    function Cost(int32 n) returns (int32);
    action Go(string id, int32 count) returns (Job) fails (No) {
      refuse No when Cost(count) > most or Job[id] is missing;
      during work is BUSY;
      ensure work is JAM after No;
      ensure result.size == 1;
      ensure Job[id].size == 1 when not muted;
    } }`]]));
  expect(hiveLinks(inner, symbolAt(inner, ["a.system:S"])!).map(({ from, kind, to }) => `${from} ${kind} ${to}`).sort()).toEqual([
    "Go change Job", "Go change work", "Go read Cost", "Go read most", "Go read muted",
  ]);
});

it("gives one arrow when one part fills two ports", () => {
  const { names: inner } = open(new Map([["a.system", `system S { embed A a { One = b.Go; Two = b.Stop; } embed B b; }
    system A { port One(); port Two(); } system B { action Go(); action Stop(); }`]]));
  expect(hiveLinks(inner, symbolAt(inner, ["a.system:S"])!)).toEqual([{ from: "a", to: "b", kind: "wire" }]);
});

it("links an event to the action that sends it and the action that it starts", () => {
  const { names: inner } = open(new Map([["a.system", `system S { event Done {} action Go() { sends Done; } action Next(); on Done do Next; }`]]));
  expect(hiveLinks(inner, symbolAt(inner, ["a.system:S"])!)).toEqual([
    { from: "Done", to: "Next", kind: "reaction" },
    { from: "Go", to: "Done", kind: "send" },
  ]);
});
