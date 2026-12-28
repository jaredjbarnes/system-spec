# system-spec

system-spec is a definition language for technical systems. You define the data, the systems
and the connections between them. A renderer draws the definition as a map that you can
traverse.

**Status: draft.** The syntax is not final. A checker finds errors in the syntax, the names,
the ports and the types. A renderer shows
the map.

## The ideas

| Word | Meaning |
|---|---|
| `data`, `enum`, `oneof` | The shape of the information. |
| `system` | A service. It owns data and has actions, events and signals. |
| `action` | Work that a caller can ask a system to do. |
| `function` | A named rule. Its result comes only from its inputs. |
| `lambda` | The shape of a function. You use it as a type. |
| `event` | A broadcast that something occurred. It keeps no value. |
| `signal` | A broadcast with a current value. You can read the value at any time. |
| `port` | What a system needs from the outside. The system that needs it defines it. |
| `adapter` | The class that fulfills a port. |
| `on … do …` | The action that a system does when an event occurs. |
| `embed` | A system that this system contains and manages. |
| `expose` | Puts a part of an embedded system on the public side. |
| `const` | A value with a name. |
| `agent` | Instructions, and the tools that a model can use. |
| `tool` | A port that is one call, for an agent. An adapter fulfills it. |
| `api` | Endpoints that the outside can call. |
| `endpoint` | A port that is one call, for an API. An adapter fulfills it. |
| `assembly` | The adapter that each port gets, for example in production or in a test. |

## Decisions

1. A port is only what a system needs, in the shape that the system needs. The actions, events
   and signals of a system are its public side.
2. A failure is data. An action lists its possible results in a `oneof`.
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

## The draft

Read [`examples/billing`](examples/billing). Each file shows one part of the language.

## The map

```
npm run dev
SPEC_DIR=path/to/folder npm run dev
```

The first command shows `examples/billing`. The map changes when you save a file.

- **Left:** actions. **Right:** ports, tools and endpoints. **Top:** events. **Bottom:** signals.
- **Inside:** embedded systems, data and functions.
- Click a system to go into it. Click a cell to see its text and its adapters.
- An orange line shows what fills a port of an embedded system. A dashed line shows a reaction.

## The grammar

The grammar is in [`src/grammars`](src/grammars). It uses the expression pattern of
clarity-pattern-parser for two parts:

- **Paths.** `member` is a postfix operator, so `Billing.Payments.Charge` nests to the left.
- **Types.** `repeated` and `optional` are prefix operators, so they apply to all types.

## The checker

```
npm install
npm run check -- examples/billing
```

The checker finds a name that does not exist, a port that nothing fills, an adapter for the wrong
port, and an event that does not match its action. If an assembly runs a system, the assembly must
fill all the ports of that system. This includes the systems that its adapters use.

To run the tests:

```
npm test
npm run typecheck
```

## Related work

- [hexspecs](https://github.com/jaredjbarnes/hexspecs) is an earlier language with the same goal.
- [clarity-pattern-parser](https://github.com/jaredjbarnes/clarity-pattern-parser) parses the
  language from a `.cpat` grammar.
