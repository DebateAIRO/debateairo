// tests/support/typed-code-sweep.ts
// Every typed code the tree can throw, read from the source: each `new TypedDomainError(…)` and each construction of a class that
// passes its own argument on as the code (`class X extends TypedDomainError` whose constructor hands a parameter to super(), or has
// no constructor). A code argument is resolved when it is a string literal, a named string constant, a ternary between two literals,
// or a parameter of the enclosing function whose every call in the same file passes one of those. Anything else is a site the
// caller's table must declare (codes, or the constant sets it draws from); a site neither resolved nor declared is reported, never
// skipped. Comments are blanked first, so a code named in a comment is not a code.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

/** A site the sweep cannot resolve by itself: its file, the code argument as written, how many such sites the file has, and its codes. */
export type DeclaredSite = Readonly<{
  file: string;
  expr: string;
  count: number;
  /** The codes it can throw. */
  codes?: readonly string[];
  /** Constants of the same file (a Set, an array or an object) whose string values are the codes it can throw. */
  sets?: readonly string[];
  /** It throws again an error's own code that some other site made (no code of its own). */
  rethrows?: true;
}>;

export type CodeSweep = Readonly<{
  /** Each code and one file that throws it. */
  codes: ReadonlyMap<string, string>;
  /** Sites neither resolved nor declared, and calls of a code-taking helper whose code could not be read. */
  unresolved: readonly string[];
  /** Declared sites that no longer match the tree (a different count, or gone). */
  stale: readonly string[];
  /** How many sites were read. */
  sites: number;
}>;

async function sources(directory: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "tests" || entry.name === "dist") continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...await sources(path));
    else if (/\.(?:ts|tsx|mts)$/u.test(entry.name) && !/\.(?:test|spec)\.tsx?$/u.test(entry.name) && !entry.name.endsWith(".d.ts")) found.push(path);
  }
  return found;
}

/** The source with its comments blanked to spaces (lengths kept); strings stay. */
export function withoutComments(source: string): string {
  let out = "";
  let quote: string | null = null;
  for (let at = 0; at < source.length; at += 1) {
    const char = source[at]!;
    if (quote !== null) {
      out += char;
      if (char === "\\") { out += source[at + 1] ?? ""; at += 1; continue; }
      if (char === quote) quote = null;
      continue;
    }
    if (char === "/" && source[at + 1] === "/") {
      while (at < source.length && source[at] !== "\n") { out += " "; at += 1; }
      out += source[at] ?? "";
      continue;
    }
    if (char === "/" && source[at + 1] === "*") {
      const end = source.indexOf("*/", at + 2);
      const stop = end < 0 ? source.length : end + 2;
      out += source.slice(at, stop).replace(/[^\n]/gu, " ");
      at = stop - 1;
      continue;
    }
    if (char === "\"" || char === "'" || char === "`") quote = char;
    out += char;
  }
  return out;
}

/** The raw arguments of the call whose `(` is at `open - 1`, split at top-level commas. */
export function argumentsAt(source: string, open: number): string[] {
  const args: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let current = "";
  for (let at = open; at < source.length; at += 1) {
    const char = source[at]!;
    if (quote !== null) {
      current += char;
      if (char === "\\") { current += source[at + 1] ?? ""; at += 1; continue; }
      if (char === quote) quote = null;
      continue;
    }
    if (char === "\"" || char === "'" || char === "`") { quote = char; current += char; continue; }
    if ("([{".includes(char)) { depth += 1; current += char; continue; }
    if (")]}".includes(char)) {
      if (depth === 0) { if (current.trim() !== "" || args.length > 0) args.push(current.trim()); return args; }
      depth -= 1; current += char; continue;
    }
    if (char === "," && depth === 0) { args.push(current.trim()); current = ""; continue; }
    current += char;
  }
  return args;
}

const STRING = /^(?:"([^"\\\n]*)"|'([^'\\\n]*)'|`([^`$\\\n]*)`)$/u;

/** The codes one argument can be: a literal, a named constant, a ternary between two of those; null when it is anything else. */
function valuesOf(argument: string, constants: ReadonlyMap<string, string>): string[] | null {
  const text = argument.replace(/!$/u, "").trim();
  const literal = STRING.exec(text);
  if (literal !== null) return [literal[1] ?? literal[2] ?? literal[3]!];
  if (/^[A-Z][A-Z0-9_]*$/u.test(text)) return constants.has(text) ? [constants.get(text)!] : null;
  const ternary = /^[^"'`?]+\?\s*([\s\S]+?)\s*:\s*([\s\S]+)$/u.exec(text);
  if (ternary !== null) {
    const one = valuesOf(ternary[1]!, constants);
    const other = valuesOf(ternary[2]!, constants);
    return one === null || other === null ? null : [...one, ...other];
  }
  return null;
}

/** The string values in the initializer of constant `name` in `source` (a Set, an array, an object's values), or null. */
function setValues(source: string, name: string): string[] | null {
  const declared = new RegExp(`\\bconst ${name}\\b[^=]*=`, "u").exec(source);
  if (declared === null) return null;
  const start = declared.index + declared[0].length;
  const end = source.indexOf(";", start);
  const body = source.slice(start, end < 0 ? undefined : end);
  return [...body.matchAll(/"([A-Z][A-Z0-9_:]*)"/gu)].map((match) => match[1]!);
}

type Definition = Readonly<{ name: string; at: number; params: readonly string[] }>;

/** The index of the `)` closing the parenthesis opened at `open - 1` (the source's length when it does not close). */
function closingParen(source: string, open: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let at = open; at < source.length; at += 1) {
    const char = source[at]!;
    if (quote !== null) { if (char === "\\") at += 1; else if (char === quote) quote = null; continue; }
    if (char === "\"" || char === "'" || char === "`") quote = char;
    else if ("([{".includes(char)) depth += 1;
    else if (")]}".includes(char)) { if (depth === 0) return at; depth -= 1; }
  }
  return source.length;
}
/** Words a method pattern would read as a method's name. */
const KEYWORDS: ReadonlySet<string> = new Set(["if", "for", "while", "switch", "catch", "return", "throw", "new", "await", "typeof", "function",
  "else", "do", "try", "super", "constructor", "void", "delete", "in", "of", "yield"]);

/** The functions and methods declared before `limit`, nearest last. */
function definitionsBefore(source: string, limit: number): Definition[] {
  const head = source.slice(0, limit);
  const found: Definition[] = [];
  const patterns = [
    /\bfunction\s+(\w+)\s*(?:<[^>()]*>)?\s*\(/gu,
    /\b(?:const|let)\s+(\w+)\s*(?::[^=]+)?=\s*(?:async\s*)?\(/gu,
    /\n\s+(?:(?:public|private|protected|static|async|readonly)\s+)*(#?\w+)\s*\(/gu
  ];
  for (const pattern of patterns) {
    for (const match of head.matchAll(pattern)) {
      if (KEYWORDS.has(match[1]!)) continue;
      // A method is a name, its parameters and a body; a call standing at the start of a line is no definition.
      if (pattern === patterns[2] && !/^\s*(?::[^{};=]+)?\{/u.test(head.slice(closingParen(head, match.index + match[0].length) + 1))) continue;
      const params = argumentsAt(head + ")", match.index + match[0].length)
        .map((param) => param.replace(/^(?:(?:override|readonly|public|private|protected)\s+)+/u, "").split(/[:=?]/u)[0]!.trim().replace(/^\.\.\./u, ""));
      found.push({ name: match[1]!, at: match.index, params });
    }
  }
  return found.sort((one, other) => one.at - other.at);
}

/** The codes `parameter` can be at a site: what every call of its function in the same file passes there. */
function parameterCodes(file: string, source: string, site: number, parameter: string, constants: ReadonlyMap<string, string>,
  unresolved: string[]): string[] | null {
  // The innermost function the site stands in: the nearest one declared before it. Its parameter, or nothing the sweep can follow.
  const owner = definitionsBefore(source, site).at(-1);
  if (owner === undefined || !owner.params.includes(parameter)) return null;
  const index = owner.params.indexOf(parameter);
  const name = owner.name.replace(/^#/u, "");
  const codes: string[] = [];
  const calls = new RegExp(`(?<![\\w$#.])(?:this\\.#?)?${name}\\s*\\(`, "gu");
  for (const call of source.matchAll(calls)) {
    if (call.index === owner.at || /\b(?:function|async)\s*$/u.test(source.slice(Math.max(0, call.index - 16), call.index))) continue;
    if (definitionsBefore(source, call.index + call[0].length).some((definition) => definition.at === call.index)) continue;
    const args = argumentsAt(source, call.index + call[0].length);
    if (args.length <= index) continue;
    const values = valuesOf(args[index]!, constants);
    if (values === null) unresolved.push(`${file}: ${name}(…, ${args[index]!.slice(0, 60)}, …) passes a code the sweep cannot read`);
    else codes.push(...values);
  }
  return codes;
}

/** Reads every code thrown under `roots` (relative to the repository), with `declared` for the sites it cannot resolve. */
export async function sweepTypedCodes(roots: readonly string[], declared: readonly DeclaredSite[]): Promise<CodeSweep> {
  const files = (await Promise.all(roots.map((root) => sources(root)))).flat().sort();
  const bodies = new Map(await Promise.all(files.map(async (file) => [file, withoutComments(await readFile(file, "utf8"))] as const)));
  const constants = new Map<string, string>();
  for (const body of bodies.values()) {
    for (const match of body.matchAll(/\bconst ([A-Z][A-Z0-9_]*)(?:\s*:\s*[^=\n]+)?\s*=\s*"([^"\n]*)"/gu)) constants.set(match[1]!, match[2]!);
  }
  const codes = new Map<string, string>();
  const unresolved: string[] = [];
  const add = (code: string, file: string): void => { if (!codes.has(code)) codes.set(code, file); };
  // The classes that carry a code: TypedDomainError itself (argument 0), and each direct subclass, by what its constructor hands super().
  const carriers = new Map<string, number>([["TypedDomainError", 0]]);
  for (const [file, body] of bodies) {
    for (const declaredClass of body.matchAll(/class (\w+) extends TypedDomainError\b/gu)) {
      const rest = body.slice(declaredClass.index);
      const next = rest.slice(1).search(/\n(?:export )?(?:abstract )?class /u);
      const segment = next < 0 ? rest : rest.slice(0, next + 1);
      const constructor = /\bconstructor\s*\(/u.exec(segment);
      if (constructor === null) { carriers.set(declaredClass[1]!, 0); continue; }
      const params = argumentsAt(segment + ")", constructor.index + constructor[0].length)
        .map((param) => param.replace(/^(?:(?:override|readonly|public|private|protected)\s+)+/u, "").split(/[:=?]/u)[0]!.trim());
      const superCall = /\bsuper\s*\(/u.exec(segment);
      const first = superCall === null ? undefined : argumentsAt(segment, superCall.index + superCall[0].length)[0];
      if (first === undefined) { unresolved.push(`${file}: ${declaredClass[1]!} hands super() no code`); continue; }
      const values = valuesOf(first, constants);
      if (values !== null) values.forEach((code) => add(code, file));
      else if (params.includes(first)) carriers.set(declaredClass[1]!, params.indexOf(first));
      else unresolved.push(`${file}: ${declaredClass[1]!} hands super() ${first}`);
    }
  }
  const seen = new Map<string, number>();
  let sites = 0;
  for (const [file, body] of bodies) {
    for (const [carrier, index] of carriers) {
      for (const site of body.matchAll(new RegExp(`\\bnew ${carrier}\\s*\\(`, "gu"))) {
        const args = argumentsAt(body, site.index + site[0].length);
        const argument = args[index];
        if (argument === undefined) continue;
        sites += 1;
        const key = `${file}|${argument}`;
        seen.set(key, (seen.get(key) ?? 0) + 1);
        if (declared.some((entry) => entry.file === file && entry.expr === argument)) continue;
        const values = valuesOf(argument, constants);
        if (values !== null) { values.forEach((code) => add(code, file)); continue; }
        if (/^[a-z]\w*$/u.test(argument)) {
          const fromCallers = parameterCodes(file, body, site.index, argument, constants, unresolved);
          if (fromCallers !== null) { fromCallers.forEach((code) => add(code, file)); continue; }
        }
        // A template around one parameter of the innermost function (`${familyCode}_INVALID`): each value its callers pass, put in.
        const template = /^`([^`$]*)\$\{([a-z]\w*)\}([^`$]*)`$/u.exec(argument);
        if (template !== null) {
          const fromCallers = parameterCodes(file, body, site.index, template[2]!, constants, unresolved);
          if (fromCallers !== null) { fromCallers.forEach((value) => add(`${template[1]!}${value}${template[3]!}`, file)); continue; }
        }
        unresolved.push(`${file}: new ${carrier}(${argument}) is neither resolved nor declared`);
      }
    }
  }
  const stale: string[] = [];
  for (const entry of declared) {
    const count = seen.get(`${entry.file}|${entry.expr}`) ?? 0;
    if (count !== entry.count) { stale.push(`${entry.file}: ${entry.expr} declared ${String(entry.count)}, found ${String(count)}`); continue; }
    for (const code of entry.codes ?? []) add(code, entry.file);
    for (const name of entry.sets ?? []) {
      const values = setValues(bodies.get(entry.file)!, name);
      if (values === null || values.length === 0) stale.push(`${entry.file}: set ${name} not found`);
      else values.forEach((code) => add(code, entry.file));
    }
  }
  return Object.freeze({ codes, unresolved: Object.freeze(unresolved), stale: Object.freeze(stale), sites });
}
