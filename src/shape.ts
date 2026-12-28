import type { Declaration, Field, Signature, TypeExpression } from "./model";
import type { DeclaredSymbol, NameTable, Scope } from "./name_table";
import { fileOf } from "./name_table";

/**
 * Compares types and ports by shape. A shape is text, and equal shapes have equal text.
 * A name that has no target makes the shape null. The check reports that name, so a null shape
 * agrees with all other shapes.
 */
export class Shapes {
  // A lambda can use its own name as a type. The second visit uses the name, so the text ends.
  private readonly _open = new Set<DeclaredSymbol>();

  constructor(private readonly _names: NameTable) {}

  agree(first: string | null, second: string | null): boolean {
    return first == null || second == null || first === second;
  }

  type(type: TypeExpression, scope: Scope): string | null {
    switch (type.kind) {
      case "repeated":
      case "optional": {
        const inner = this.type(type.of, scope);
        return inner && `${type.kind} ${inner}`;
      }
      case "lambda":
        return this._lambda(type.inputs, type.result, scope);
      case "named": {
        const found = this._names.resolve(type.path, scope);
        if (found.kind !== "found" || found.symbol.kind === "unknown") return null;
        const { symbol } = found;
        if (symbol.kind === "builtin") return symbol.name;
        const nominal = `${fileOf(symbol)}#${symbol.fullName}`;
        if (symbol.declaration.kind !== "lambda" || this._open.has(symbol)) return nominal;

        this._open.add(symbol);
        const { inputs, result } = symbol.declaration.signature;
        const shape = this._lambda(inputs.map((input) => input.type), result, symbol.scope);
        this._open.delete(symbol);
        return shape;
      }
    }
  }

  /** The shape of one call: an action, or a port, tool or endpoint that is one call. */
  call(symbol: DeclaredSymbol): string | null {
    const signature = signatureOf(symbol.declaration);
    return signature && this._signature(signature, symbol.scope);
  }

  port(port: DeclaredSymbol): string | null {
    if (port.declaration.kind !== "port") return null;
    const { shape } = port.declaration;
    if (shape.kind === "call") return this._signature(shape.signature, port);
    const members = [...port.members.values()].map((member) => {
      const inner = this._member(member);
      return inner == null ? null : `${member.kind} ${member.name}${inner}`;
    });
    return join(members.sort(), "; ", (text) => `{${text}}`);
  }

  private _member(member: DeclaredSymbol): string | null {
    const { declaration, scope } = member;
    if (declaration.kind === "action") return this._signature(declaration.signature, scope);
    if (declaration.kind === "event") return this._fields([...declaration.fields].sort(byName), scope);
    if (declaration.kind === "signal") return this.type(declaration.type, scope);
    return null;
  }

  private _signature({ inputs, result, failures }: Signature, scope: Scope): string | null {
    const from = this._fields(inputs, scope);
    const to = result == null ? "nothing" : this.type(result, scope);
    const types = failures.map((path) => this.type({ kind: "named", path }, scope));
    const fails = join(types.sort(), ", ", (text) => (text === "" ? "" : ` fails ${text}`));
    return from != null && to != null && fails != null ? `${from} => ${to}${fails}` : null;
  }

  private _fields(fields: Field[], scope: Scope): string | null {
    const texts = fields.map((field) => {
      const type = this.type(field.type, scope);
      return type && `${type} ${field.name.text}`;
    });
    return join(texts, ", ", (text) => `(${text})`);
  }

  private _lambda(inputs: TypeExpression[], result: TypeExpression | null, scope: Scope): string | null {
    const from = join(inputs.map((input) => this.type(input, scope)), ", ", (text) => `(${text})`);
    const to = result == null ? "nothing" : this.type(result, scope);
    return from != null && to != null ? `${from} => ${to}` : null;
  }
}

export function signatureOf(declaration: Declaration): Signature | null {
  if (declaration.kind === "port") return declaration.shape.kind === "call" ? declaration.shape.signature : null;
  return "signature" in declaration ? declaration.signature : null;
}

function byName(first: Field, second: Field): number {
  return first.name.text < second.name.text ? -1 : 1;
}

function join(texts: (string | null)[], separator: string, wrap: (text: string) => string): string | null {
  return texts.includes(null) ? null : wrap(texts.join(separator));
}
