# system-spec

system-spec is a definition language for technical systems. You define the data, the systems
and the connections between them. A renderer draws the definition as a map that you can
traverse.

**Status: draft.** The syntax is not final. A checker finds errors in the syntax, the names, the
ports, the types and the contracts. A renderer shows the map, and
an editor changes the text.

## The ideas

| Word | Meaning |
|---|---|
| `data`, `enum`, `oneof` | The shape of the information. |
| `invariant` | A rule for data that is always true. |
| `state` | A set of values that go together. Data is in exactly one of its states. |
| `system` | A service. It owns data and has actions, events and signals. |
| `action` | Work that a caller can ask a system to do. |
| `fails` | The failures that a caller of an action must handle. |
| `refuse` | The condition that gives a failure before the action changes something. |
| `ensure` | What is true after an action. |
| `during` | What is true while an action works. |
| `when` | The condition that a `refuse`, an `ensure` or a `during` needs. It reads the values before the action. |
| `function` | A named rule. Its result comes only from its inputs. |
| `lambda` | The shape of a function. You use it as a type. |
| `event` | A broadcast that something occurred. It keeps no value. |
| `signal` | A broadcast with a current value. You can read the value at any time. |
| `port` | What a system needs from the outside. The system that needs it defines it. |
| `adapter` | The class that fulfills a port. |
| `on … do …` | The action that a system does when an event occurs. |
| `internal` | An action, an event or a signal that only the system and the systems in it can use. |
| `embed` | A system or an agent that this system contains and manages. |
| `by` | The type of the id that finds one system in a `repeated` embed. |
| `expose` | Puts a part of an embedded system on the public side. |
| `const` | A value with a name. |
| `setting` | A value that an assembly, or the parent of an embedded system, can change. |
| `sends` | In an action: an event that it can send. |
| `uses` | In an action: a port or an action that it can call. In an adapter: the system that it calls. |
| `agent` | Instructions, and the tools that a model can use. |
| `tool` | A port that is one call, for an agent. An adapter fulfills it. |
| `api` | Endpoints that the outside can call. |
| `endpoint` | A port that is one call, for an API. An adapter fulfills it. |
| `assembly` | The adapter that each port gets, for example in production or in a test. |
| `run` | A system, agent or API that an assembly starts. |

## Decisions

1. A port is only what a system needs, in the shape that the system needs. The actions, events
   and signals of a system are its public side.
2. A failure is data. An action lists its failures in its signature:
   `returns (Invoice) fails (NotFound, Declined)`. The code can return a failure or throw it.
3. A port can contain actions, events and signals.
4. The words `data`, `action`, `fulfills` and `assembly` stay. The file extension is `.system`.
5. Functions and lambdas are first class. A `lambda` is a shape. A `function` is a named rule.
6. A function is always pure. Work that reads state, changes state or uses a port is an `action`.
7. A lambda can have no name: `(Invoice) returns (bool)`. Use a name when you use it more than once.
8. One call can be a full port: `port Now() returns (timestamp);`.
9. `on Payments.ChargeDisputed do ReopenInvoice;` connects an event to an action.
10. `embed` puts a system in another system. Only the parent can use an embedded system.
11. `expose` puts an action, an event or a signal of an embedded system on the public side of the
    parent. It can also expose the full embedded system.
12. The parent must fill each port of an embedded system. An `assembly` fills only the ports of
    top-level systems.
13. The fields of an event go to the inputs of the action by name. A name or a type that does not
    match is an error.
14. A tool is a port. An adapter fulfills it, and an `assembly` connects it.
15. An agent is not a system, because it is not deterministic. It has only instructions and
    tools. The tools show the possibilities.
16. Instructions are constants. A `const` can hold text on many lines between `"""` marks.
17. An agent and an API are edges. They use systems to answer their requests. An `api` has only
    endpoints.
18. The map is a hive of hexagons. An embedded system is a hive in a cell of its parent.
19. The `state` blocks of data are a closed list. Each value is in exactly one state.
20. An `invariant` is true in all states.
21. `refuse NotFound when Invoice[id] is missing;` is an invariant for an action. The first true
    line gives the failure. A refusal changes no data and sends no event.
22. `ensure Invoice[id] is Paid;` is true after success. Add `after Declined` for a failure.
23. `Invoice[id]` is the stored data with that key. In an `ensure`, `result` is the value that the
    action returns.
24. Ports, tools and endpoints can have contracts too.
25. The state machine is a result of the contracts. You never write a transition. A state that no
    action makes is a warning.
26. There is no `void`. An action with no result has no `returns`. A function must have a result,
    and it has no `fails`.
27. An assembly lists its starting points with `run`. The systems that they use run too.
28. A wire needs no adapter when the shapes are equal: `BillingApi.PayInvoice = Billing.PayInvoice;`.
29. An endpoint does not say its address, such as `POST /invoices`.
30. Modifiers are words, not symbols: `repeated LineItem lines`, `optional timestamp paid_at`. They
    read from left to right, the same as the other parts. We tried `LineItem[]` and went back,
    because this is a definition language and not a programming language.
31. `ensure Door[id] is Locked when Door[id] is Closed;` is a promise for some calls only. The
    `when` reads the values before the action. If no `ensure` applies, the action does not change
    that data.
32. `during printer is Busy;` is true while the action works. The state machine shows the move into
    that state and the move out of it. If no `ensure` gives the next state, the data goes back.
33. The contract of an action can read the signals of its own system: `refuse PrinterBusy when
    printer is Busy;`. An invariant cannot, and the contract of a port with one call cannot.
34. `signal Door door starts OPEN;` gives the first value of a signal. It is a state, an enum
    value, a number, a text, `true` or `false`.
35. When a signal holds an enum, the values of the enum are its states, and the map draws the state
    machine. Use `state` when a state includes more than one field.
36. A file can declare a port, and many systems can use it: `port Files workspace;`. An adapter that
    fulfills `Files` fills each of them. Keep a port in its system until two systems need it.
37. `internal action Record(string text);` is not on the public side. The wires and the reactions of
    the system can use it.
38. A system can embed an agent. The system fills the tools of the agent, the same as ports.
39. `embed repeated Chat chats by ChatId;` gives each chat an id. Each action and event of `chats`
    then has one more input or field of the type `ChatId`. The name of that input is free.
40. The same is true for the ports of `chats`. The parent can fill them with a call that has one more
    input of the type `ChatId`, because it knows which chat calls.
41. `embed repeated Chat chats by ChatId fails NotFound;` tells what a caller gets when nothing has
    the id. It is necessary when the parent exposes an action of `chats`.
42. If two values can each be the id, the checker reports an error. It does not choose one.
43. Data can have more than one `key`. You then find it with all of them: `Line[invoice, number]`.
44. `setting int32 limit = 5;` has a default. An assembly can change it: `Billing.limit = 9;`. A
    parent can change it too, with a value, a `const` or a setting of its own.
45. `uses Payments.Charge;` in an action is a list with no order. The language does not show the steps
    of an action. Click an action on the map to see lines to the things that it uses.
46. `sends InvoicePaid;` in an action names an event of its own system. It also has no order.
47. A system can embed itself, if the embed is `repeated` or `optional`. This makes a tree.

## The draft

Read [`examples/billing`](examples/billing). Each file shows one part of the language.

## Use it in your project

You need Node 22 or later. Install the package from GitHub, make a folder, and open it:

```
npm install -D github:jaredjbarnes/system-spec
mkdir spec
npx system-spec spec
```

The command prints an address. Open it in your browser to see the map and the editor. The
`.system` files stay in your repository. To find the mistakes in a build, use `npx system-spec check spec`. Its exit code is 1
if there are errors.

## Use it as a library

The library checks files from any place. You decide how it finds them, with a `FileResolver`:

```ts
import { type FileResolver, load, open } from "system-spec";

const resolver: FileResolver = {
  // `specifier` is the text of the import. `importerId` is the id of the file with the import, or
  // null for an entry. Give null when there is no such file.
  async resolve(specifier, importerId) {
    const row = await database.findSpec(specifier, importerId);
    return row && { id: row.id, text: row.text };
  },
};

const { files, link } = await load(["main.system"], resolver); // Follows the imports.
const { names, problems } = open(files, link);                 // Reads no files.
```

An id can be any text. Two imports that give the same id mean the same file. `InMemoryResolver` is
for tests, and `FolderResolver` from `system-spec/node` reads a folder.

The command uses `FolderResolver`. It reads all the files in the folder, and the files that they
import from other places. The editor shows those other files, but it does not change them.

## The editor

The panel beside the map shows the details. Select **Edit** to show the text, and **Close** to go
back to the details. Drag the edge of the panel to change its width.

- **+ Add** puts a new tile in the place on the map: a system, an action, a port, an event, and more.
  The editor selects its name, so you can write the name and then the details.
- The editor follows the map. Click a cell, and the editor goes to its text.
- The map changes while you write. Cmd+S or Ctrl+S saves the file.
- When you write a new name for the system on the screen, the map stays on that system.
- When you close the editor, your changes stay. The panel shows how many files are not saved, and a
  button saves them.
- While the text has a syntax error, the map shows the last correct text of that file.
- Click a problem to go to its position.
- If a file changes in the folder while you have changes to it, the editor asks which text to keep.
  A save does not replace a change that the editor did not show you.

The server accepts connections only from your computer. It reads the
`.system` files that yours import, and it writes only the ones in the folder.

## The map

- Click an empty part of the map, and then scroll to zoom at the pointer. Esc, or a click outside the
  map, turns this off. While it is off, a swipe goes back in the browser.
- A pinch always zooms. You can also use the **+**, **−** and **Fit** buttons.
- Drag to move the map. The names of small cells appear when you zoom in.
- When the map has the focus, use the `+`, `-`, `0` and arrow keys.
- Each place keeps its zoom. When you go back, you see the same part of it.
- **Left:** actions. **Right:** ports, tools and endpoints. **Top:** events. **Bottom:** signals.
- **Inside:** embedded systems, data and functions.
- A long side goes into two rows, so the system stays small. This occurs only if it makes the system
  smaller, and if an empty ring stays between the rows and the tiles inside.
- Click a tile to focus it. The map shows all its arrows, and the panel shows its text and its adapters.
- Click it again to go into it. A click on an empty part of the map ends the focus.
- Go into data to see its fields, the data around it and its states. The arrows are the actions that
  move it from one state to the next. A dashed red arrow is a failure.
- The map can change the order of the connected ports, so fewer lines cross.
- Click a tile to see its arrows, and the legend then explains their colors:
  - Blue: an action uses a port or an action.
  - Teal: an action changes a signal or data. If the line has dots, the action only reads it. This
    comes from the contract of the action.
  - Orange: a thing fills a port of an embedded system.
  - Purple: an action sends an event. If the line has dashes, an event starts an action.
  - Yellow: the parent makes a part of an embedded system public.

## The grammar

The grammar is in [`src/grammars`](src/grammars). It uses the expression pattern of
clarity-pattern-parser for these parts:

- **Paths.** `member` is a postfix operator, so `Billing.Payments.Charge` nests to the left.
- **Types.** `repeated` and `optional` are prefix operators, so they apply to all types.
- **Values and conditions.** They are two expressions. Prefix operators bind to one atom before all
  infix operators, so one expression would read `not a == b` as `(not a) == b`.

## The checker

The checker finds a name that does not exist, a port that nothing fills, an adapter for the wrong
port, and an event that does not match its action. If an assembly runs a system, the assembly must
fill all the ports of that system. This includes the systems that its adapters use.

The checker also finds a condition with no meaning, two states that overlap, and an enum value that
no state permits. It cannot prove that code obeys a contract. Tests must do that.

## Work on system-spec

```
npm install
npm run dev                             # Shows examples/billing.
SPEC_DIR=path/to/folder npm run dev     # Shows a different folder.
npm run check -- examples/billing
npm test
npm run typecheck
```

## Related work

- [hexspecs](https://github.com/jaredjbarnes/hexspecs) is an earlier language with the same goal.
- [clarity-pattern-parser](https://github.com/jaredjbarnes/clarity-pattern-parser) parses the
  language from a `.cpat` grammar.
