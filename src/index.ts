// The library. It has no code for a platform, so it also works in a browser.
export { check, open, type Problem, type ProblemCode, type Workspace } from "./check";
export { type Link, relativeLink } from "./link";
export { type FileResolver, load, type Program, type ResolvedFile } from "./load";
export { InMemoryResolver } from "./memory_resolver";
