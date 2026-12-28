import type { Link } from "./link";
import type { Declaration, DeclarationOf, Name, Path, SystemFile, TypeExpression } from "./model";

export interface DeclaredSymbol {
  kind: Declaration["kind"];
  name: string;
  fullName: string;
  declaration: Declaration;
  scope: Scope;
  members: ReadonlyMap<string, DeclaredSymbol>;
  /** The ids that a caller must add, because the symbol is in one of many embedded systems. */
  ids: readonly Id[];
}

export interface Id {
  type: TypeExpression;
  scope: Scope;
}

/** Where a name is written: in a file, or in a declaration in that file. */
export type Scope = { kind: "file"; file: string } | DeclaredSymbol;

export type Symbol =
  | DeclaredSymbol
  | { kind: "builtin"; name: string; fullName: string }
  /** The target of a mistake that has its own problem. It agrees with all rules. */
  | typeof UNKNOWN;

export const UNKNOWN = { kind: "unknown", name: "?", fullName: "?" } as const;

export type Resolution = { kind: "found"; symbol: Symbol } | Missing;

export interface Missing {
  kind: "missing" | "private";
  name: Name;
  /** The full name of the owner that does not have the name, or null for the first name in a path. */
  owner: string | null;
}

export const BUILTINS = new Set([
  "string", "bytes", "bool", "int32", "int64", "uint32", "uint64", "float", "double", "timestamp", "duration",
]);

interface FileNames {
  own: Map<string, DeclaredSymbol>;
  imported: Map<string, Symbol>;
}

/** Finds the declaration that a path means. */
export class NameTable {
  private readonly _files = new Map<string, FileNames>();
  // The exposures and embeds in progress. A definition that leads back to itself has no target.
  private readonly _inProgress = new Set<object>();
  // One symbol for each part of each embed with an id, so the symbols stay equal.
  private readonly _withIds = new Map<DeclaredSymbol, Map<Symbol, Symbol>>();

  constructor(files: ReadonlyMap<string, SystemFile>, link: Link) {
    for (const [file, content] of files) {
      const own = declare(content.declarations, { kind: "file", file });
      this._files.set(file, { own, imported: new Map() });
    }
    for (const [file, content] of files) {
      const { imported } = this._files.get(file)!;
      for (const { from, names } of content.imports) {
        const target = link(from.text, file);
        const source = target == null ? undefined : this._files.get(target);
        for (const { text } of names) imported.set(text, source?.own.get(text) ?? UNKNOWN);
      }
    }
  }

  files(): string[] {
    return [...this._files.keys()];
  }

  topLevel(file: string): DeclaredSymbol[] {
    return [...(this._files.get(file)?.own.values() ?? [])];
  }

  resolve(path: Path, from: Scope): Resolution {
    const [first, ...rest] = path.segments;
    let symbol = this._findOutward(first!.text, from);
    if (symbol == null) return { kind: "missing", name: first!, owner: null };

    for (const name of rest) {
      const next = this._member(symbol, name, from);
      if (next.kind !== "found") return next;
      symbol = next.symbol;
    }
    return { kind: "found", symbol };
  }

  /** The port that has the shape: the same port, or the shared port that it uses. */
  portOf(port: DeclaredSymbol): DeclaredSymbol | null {
    if (port.declaration.kind !== "port" || port.declaration.shape.kind !== "shared") return port;
    const { shape } = port.declaration;
    const found = this.resolve(shape.port, port.scope);
    if (found.kind !== "found" || found.symbol.kind !== "port") return null;
    // A system declares its own ports, so only a port of a file can be shared.
    return found.symbol.scope.kind === "file" ? found.symbol : null;
  }

  /** The system or the agent that an embed contains, or null when its type is something else. */
  embedded(embed: DeclaredSymbol): DeclaredSymbol | null {
    return this._once(embed, null, () => {
      const type = embeddedType((embed.declaration as DeclarationOf<"embed">).type);
      if (type.kind !== "named") return null;
      const found = this.resolve(type.path, embed.scope);
      if (found.kind !== "found") return null;
      return found.symbol.kind === "system" || found.symbol.kind === "agent" ? found.symbol : null;
    });
  }

  private _findOutward(name: string, from: Scope): Symbol | null {
    for (let scope = from; scope.kind !== "file"; scope = scope.scope) {
      const member = scope.members.get(name);
      if (member != null) return member;
    }
    const file = this._files.get(fileOf(from));
    const found = file?.own.get(name) ?? file?.imported.get(name);
    if (found != null) return found;
    return BUILTINS.has(name) ? { kind: "builtin", name, fullName: name } : null;
  }

  private _member(owner: Symbol, name: Name, from: Scope): Resolution {
    if (owner.kind === "unknown") return { kind: "found", symbol: UNKNOWN };
    if (owner.kind === "builtin") return { kind: "missing", name, owner: owner.fullName };

    if (owner.kind === "embed") {
      const system = this.embedded(owner);
      if (system == null) return { kind: "found", symbol: UNKNOWN };
      // The parent is outside the embedded system, also when the two have the same type.
      const found = this._member(system, name, { kind: "file", file: fileOf(from) });
      return found.kind === "found" ? { kind: "found", symbol: this._addIds(owner, found.symbol) } : found;
    }
    if (owner.kind === "port" && owner.declaration.kind === "port" && owner.declaration.shape.kind === "shared") {
      const port = this.portOf(owner);
      return port == null ? { kind: "found", symbol: UNKNOWN } : this._member(port, name, from);
    }

    const member = owner.members.get(name.text);
    const isPrivate = member != null && (member.kind === "embed" || member.declaration.internal);
    if (member != null && (!isPrivate || isInside(from, owner))) {
      return { kind: "found", symbol: member };
    }
    const exposed = this._exposed(owner, name.text);
    if (exposed != null) return { kind: "found", symbol: exposed };
    return { kind: member == null ? "missing" : "private", name, owner: owner.fullName };
  }

  private _addIds(embed: DeclaredSymbol, part: Symbol): Symbol {
    const { by } = embed.declaration as DeclarationOf<"embed">;
    const ids = by == null ? embed.ids : [{ type: by, scope: embed.scope }, ...embed.ids];
    if (ids.length === 0 || !["action", "event", "signal", "embed"].includes(part.kind)) return part;
    const parts = this._withIds.get(embed) ?? new Map<Symbol, Symbol>();
    this._withIds.set(embed, parts);
    let result = parts.get(part);
    if (result == null) {
      const declaredPart = part as DeclaredSymbol;
      result = { ...declaredPart, ids: [...ids, ...declaredPart.ids] };
      parts.set(part, result);
    }
    return result;
  }

  private _exposed(owner: DeclaredSymbol, name: string): Symbol | null {
    if (owner.declaration.kind !== "system") return null;
    const path = owner.declaration.exposures.find((p) => p.segments.at(-1)!.text === name);
    if (path == null) return null;
    return this._once(path, null, () => {
      const found = this.resolve(path, owner);
      return found.kind === "found" ? found.symbol : null;
    });
  }

  private _once<T>(key: object, whenRepeated: T, work: () => T): T {
    if (this._inProgress.has(key)) return whenRepeated;
    this._inProgress.add(key);
    try {
      return work();
    } finally {
      this._inProgress.delete(key);
    }
  }
}

/** The type in an embed, without `repeated` and `optional`. */
export function embeddedType(type: TypeExpression): TypeExpression {
  return type.kind === "repeated" || type.kind === "optional" ? embeddedType(type.of) : type;
}

/** The declarations that a declaration contains. */
export function membersOf(declaration: Declaration): Declaration[] {
  switch (declaration.kind) {
    case "system":
      return declaration.members;
    case "agent":
      return declaration.tools;
    case "api":
      return declaration.endpoints;
    case "port":
      return declaration.shape.kind === "members" ? declaration.shape.members : [];
    default:
      return [];
  }
}

export function fileOf(scope: Scope): string {
  let current = scope;
  while (current.kind !== "file") current = current.scope;
  return current.file;
}

function isInside(scope: Scope, owner: DeclaredSymbol): boolean {
  for (let current = scope; current.kind !== "file"; current = current.scope) {
    if (current === owner) return true;
  }
  return false;
}

function declare(declarations: Declaration[], scope: Scope): Map<string, DeclaredSymbol> {
  const symbols = new Map<string, DeclaredSymbol>();
  for (const declaration of declarations) {
    const name = declaration.name.text;
    if (symbols.has(name)) continue; // The first one wins. The check reports the second one.
    const fullName = scope.kind === "file" ? name : `${scope.fullName}.${name}`;
    const members = new Map<string, DeclaredSymbol>();
    const symbol: DeclaredSymbol = { kind: declaration.kind, name, fullName, declaration, scope, members, ids: [] };
    for (const [key, member] of declare(membersOf(declaration), symbol)) members.set(key, member);
    symbols.set(name, symbol);
  }
  return symbols;
}
