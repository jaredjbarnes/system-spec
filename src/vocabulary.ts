import conditionGrammar from "./grammars/condition.cpat?raw";
import systemGrammar from "./grammars/system.cpat?raw";
import typeGrammar from "./grammars/type.cpat?raw";

// The words come from the grammar, so a new keyword has a color with no change here.
const literals = [typeGrammar, conditionGrammar, systemGrammar]
  .flatMap((grammar) => grammar.split("\n").filter((line) => !line.startsWith("#")))
  .flatMap((line) => [...line.matchAll(/"([a-z]+)"/g)].map((match) => match[1]!));

export const KEYWORDS: ReadonlySet<string> = new Set(literals);

/** Words that have a meaning only in a condition. */
export const CONDITION_WORDS: ReadonlySet<string> = new Set(["present", "missing", "empty", "result"]);
