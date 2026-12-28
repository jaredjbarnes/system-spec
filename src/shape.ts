import type { Declaration, Field, Signature, TypeExpression } from "./model";
import type { DeclaredSymbol, Id, NameTable, Scope } from "./name_table";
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

  /**
   * Tells if an action can fill a call. `ids` are the ids of the embed that has the call. The action
   * can have an input for each of them, because the parent knows which system calls.
   */
  callAgrees(call: DeclaredSymbol, action: DeclaredSymbol, ids: readonly Id[] = []): boolean {
    const needed = this._names.portOf(call);
    if (needed == null) return true;
    const from = signatureOf(needed.declaration);
    const to = signatureOf(action.declaration);
    if (from == null || to == null) return false;
    return this._signaturesAgree(from, needed.scope, action.ids, to, action.scope, ids);
  }

  /** Tells if a port of a parent can fill a port of a system in it. */
  portAgrees(port: DeclaredSymbol, filler: DeclaredSymbol, ids: readonly Id[] = []): boolean {
    const [first, second] = [this._names.portOf(port), this._names.portOf(filler)];
    if (first?.declaration.kind !== "port" || second?.declaration.kind !== "port") return true;
    const [from, to] = [first.declaration.shape, second.declaration.shape];
    if (from.kind === "call" && to.kind === "call") {
      return this._signaturesAgree(from.signature, first.scope, [], to.signature, second.scope, ids);
    }
    if (from.kind !== "members" || to.kind !== "members" || first.members.size !== second.members.size) return false;
    return [...first.members.values()].every((member) => {
      const other = second.members.get(member.name);
      return other != null && this._membersAgree(member, other, ids);
    });
  }

  private _membersAgree(member: DeclaredSymbol, other: DeclaredSymbol, ids: readonly Id[]): boolean {
    const [from, to] = [member.declaration, other.declaration];
    if (from.kind === "action" && to.kind === "action") {
      return this._signaturesAgree(from.signature, member.scope, [], to.signature, other.scope, ids);
    }
    if (from.kind === "event" && to.kind === "event") {
      const shape = this._fields([...from.fields].sort(byName), member.scope);
      return [to.fields, ...this._without(to.fields, other.scope, ids)].some((fields) =>
        this.agree(shape, this._fields([...fields].sort(byName), other.scope)),
      );
    }
    if (from.kind === "signal" && to.kind === "signal") {
      return this.agree(this.type(from.type, member.scope), this.type(to.type, other.scope));
    }
    return false;
  }

  private _signaturesAgree(
    from: Signature, fromScope: Scope, fromIds: readonly Id[],
    to: Signature, toScope: Scope, toIds: readonly Id[],
  ): boolean {
    const needed = this._without(from.inputs, fromScope, fromIds);
    const given = [to.inputs, ...this._without(to.inputs, toScope, toIds)];
    return needed.some((inputs) => {
      const shape = this._signature({ ...from, inputs }, fromScope);
      return given.some((other) => this.agree(shape, this._signature({ ...to, inputs: other }, toScope, fromIds)));
    });
  }

  /** Each list that stays when one field for each id goes away. */
  private _without(fields: Field[], scope: Scope, [id, ...others]: readonly Id[]): Field[][] {
    if (id == null) return [fields];
    const shape = this.type(id.type, id.scope);
    return fields
      .filter((field) => this.agree(shape, this.type(field.type, scope)))
      .flatMap((field) => this._without(fields.filter((f) => f !== field), scope, others));
  }

  /** A call with an id can also give the failure of that id. */
  private _signature({ inputs, result, failures }: Signature, scope: Scope, ids: readonly Id[] = []): string | null {
    const from = this._fields(inputs, scope);
    const to = result == null ? "nothing" : this.type(result, scope);
    const types = [
      ...failures.map((path) => this.type({ kind: "named", path }, scope)),
      ...ids.flatMap((id) => (id.missing == null ? [] : [this.type({ kind: "named", path: id.missing }, id.scope)])),
    ];
    const fails = join([...new Set(types)].sort(), ", ", (text) => (text === "" ? "" : ` fails ${text}`));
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
