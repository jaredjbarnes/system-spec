import { Grammar, type Node, type Pattern } from "clarity-pattern-parser";
import systemGrammar from "./grammars/system.cpat?raw";
import typeGrammar from "./grammars/type.cpat?raw";

export interface SyntaxFailure {
  kind: "syntax-failure";
  /** The index of the first character that the grammar does not accept. */
  index: number;
  line: number;
  column: number;
}

export interface ParsedFile {
  kind: "parsed-file";
  tree: Node;
}

export type ParseOutcome = ParsedFile | SyntaxFailure;

export const patterns: Record<string, Pattern> = Grammar.parseString(systemGrammar, {
  resolveImportSync: (resource) => {
    if (resource !== "type.cpat") throw new Error(`Unknown grammar import: ${resource}`);
    return { resource, expression: typeGrammar };
  },
});

export function parse(text: string): ParseOutcome {
  const { ast, cursor } = patterns.file!.exec(text);
  if (ast != null) return { kind: "parsed-file", tree: ast };

  // The deepest match gives the position. In clarity-pattern-parser 11, `furthestError` is the
  // summary error for the full text, so it always points to the end of the file.
  const index = cursor.leafMatch.node?.endIndex ?? 0;
  const before = text.slice(0, index).split("\n");
  return {
    kind: "syntax-failure",
    index,
    line: before.length,
    column: before[before.length - 1]!.length + 1,
  };
}
