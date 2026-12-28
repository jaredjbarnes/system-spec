# system-spec

system-spec is a definition language for technical systems. You define the data, the systems
and the connections between them. A renderer will draw the definition as a map that you can
traverse.

**Status: draft.** The syntax is not final. There is no parser and no renderer yet.

## The ideas

| Word | Meaning |
|---|---|
| `data`, `enum`, `oneof` | The shape of the information. |
| `system` | A service. It owns data and has actions, events and signals. |
| `action` | Work that a caller can ask a system to do. |
| `event` | A broadcast that something occurred. It keeps no value. |
| `signal` | A broadcast with a current value. You can read the value at any time. |
| `port` | What a system needs from the outside. The system that needs it defines it. |
| `adapter` | The class that fulfills a port. |
| `assembly` | The adapter that each port gets, for example in production or in a test. |

Agents, instructions and tools come after these words are final.

## The draft

Read [`examples/billing`](examples/billing). Each file shows one part of the language.

## Related work

- [hexspecs](https://github.com/jaredjbarnes/hexspecs) is an earlier language with the same goal.
- [clarity-pattern-parser](https://github.com/jaredjbarnes/clarity-pattern-parser) will parse the
  language from a `.cpat` grammar.
