// tests/support/typed-code-sweep.ts
// Every typed code the tree can throw, read from the source: each `new TypedDomainError(…)` and each construction of a class that
// passes its own argument on as the code (`class X extends TypedDomainError` whose constructor hands a parameter to super(), or has
// no constructor). A code argument is resolved when it is a string literal, a named string constant, a ternary between two literals,
// or a parameter of the enclosing function whose every call in the same file passes one of those. A named constant is read in the
// site's own file first, then in the file it is imported from (following re-exports), so two files that give one name two values
// each keep their own; a name read neither way, or declared twice in one file with two values, is not resolved. A parameter is
// followed only while every call of its function is in sight: a function that is exported, a method other files may call, or a
// function named as a value (`.map(fail)`) is not followed. Anything else is a site the caller's table must declare (codes, or the
// constant sets it draws from); a site neither resolved nor declared is reported, never skipped. So is a class the sweep does not
// read: a subclass of a subclass (declared as `class X extends Y` with its codes), a direct subclass that hands super() a code it
// cannot read (declared as `class X extends TypedDomainError` with its codes), or the error class, or a subclass of it, reached
// under another name. Comments are blanked first, so a code named in a comment is not a code.
import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";

/** A site the sweep cannot resolve by itself: its file, the code argument as written, how many such sites the file has, and its codes. */
export type DeclaredSite = Readonly<{
  file: string;
  /** The code argument as written; for a class whose code the sweep cannot read (a subclass of a subclass, or one that hands super() an unreadable code), `class X extends Y`. */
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
  /** Each file and the codes its own sites (and its declared ones) throw. */
  byFile: ReadonlyMap<string, ReadonlySet<string>>;
  /** Sites neither resolved nor declared, and calls of a code-taking helper whose code could not be read. */
  unresolved: readonly string[];
  /** Declared sites that no longer match the tree (a different count, or gone). */
  stale: readonly string[];
  /** How many sites were read. */
  sites: number;
}>;

type Tree = { files: string[]; manifests: string[] };

async function walk(directory: string, tree: Tree): Promise<void> {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "tests" || entry.name === "dist") continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await walk(path, tree);
    else if (entry.name === "package.json") tree.manifests.push(path);
    else if (/\.(?:ts|tsx|mts)$/u.test(entry.name) && !/\.(?:test|spec)\.tsx?$/u.test(entry.name) && !entry.name.endsWith(".d.ts")) tree.files.push(path);
  }
}

/** Each package's import names (`@scope/name`, `@scope/name/sub`) and the source file each one opens, from the packages' manifests. */
async function packageEntries(manifests: readonly string[]): Promise<Map<string, string>> {
  const entries = new Map<string, string>();
  const target = (value: unknown): string | null => {
    if (typeof value === "string") return value;
    if (typeof value !== "object" || value === null) return null;
    const conditions = value as Record<string, unknown>;
    return target(conditions["import"] ?? conditions["default"]);
  };
  for (const manifest of manifests) {
    const parsed = JSON.parse(await readFile(manifest, "utf8")) as { name?: unknown; exports?: unknown; main?: unknown };
    if (typeof parsed.name !== "string") continue;
    const root = dirname(manifest);
    const exported = parsed.exports ?? parsed.main;
    const subpaths = typeof exported === "object" && exported !== null && Object.keys(exported).some((key) => key.startsWith("."));
    if (!subpaths) {
      const file = target(exported);
      if (file !== null) entries.set(parsed.name, join(root, file));
      continue;
    }
    for (const [key, value] of Object.entries(exported as Record<string, unknown>)) {
      const file = target(value);
      if (file === null || key.includes("*") || file.includes("*")) continue;
      entries.set(key === "." ? parsed.name : `${parsed.name}/${key.replace(/^\.\//u, "")}`, join(root, file));
    }
  }
  return entries;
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

/** A source already without comments, with the insides of its strings blanked to spaces (lengths kept), so a word in a string is no name. */
function withoutStrings(source: string): string {
  let out = "";
  let quote: string | null = null;
  for (let at = 0; at < source.length; at += 1) {
    const char = source[at]!;
    if (quote !== null) {
      if (char === "\\") { out += "  "; at += 1; continue; }
      if (char === quote) { quote = null; out += char; continue; }
      out += char === "\n" ? "\n" : " ";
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
/** A string constant: `const NAME = "VALUE"`, with or without a type, `as const` or `export`. */
const CONSTANT = /\bconst ([A-Z][A-Z0-9_]*)(?:\s*:\s*[^=\n]+)?\s*=\s*"([^"\n]*)"/gu;

/** The value of a named constant as the site's file sees it, or null when it cannot be read. */
type Resolve = (name: string) => string | null;

/** The codes one argument can be: a literal, a named constant, a ternary between two of those; null when it is anything else. */
function valuesOf(argument: string, resolve: Resolve): string[] | null {
  const text = argument.replace(/!$/u, "").trim();
  const literal = STRING.exec(text);
  if (literal !== null) return [literal[1] ?? literal[2] ?? literal[3]!];
  if (/^[A-Z][A-Z0-9_]*$/u.test(text)) {
    const value = resolve(text);
    return value === null ? null : [value];
  }
  const ternary = /^[^"'`?]+\?\s*([\s\S]+?)\s*:\s*([\s\S]+)$/u.exec(text);
  if (ternary !== null) {
    const one = valuesOf(ternary[1]!, resolve);
    const other = valuesOf(ternary[2]!, resolve);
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

/** A name another module gives: the module as written and the name it has there. */
type Binding = Readonly<{ from: string; name: string }>;

/** What a file says about names: its own string constants (null for one declared twice with two values) and what it imports and passes on. */
type Scope = Readonly<{
  own: ReadonlyMap<string, string | null>;
  /** Each local name it imports by name (type-only imports left out). */
  imports: ReadonlyMap<string, Binding>;
  /** `export { local as exported }` with no `from`: the exported name to the local one. */
  exportsAs: ReadonlyMap<string, string>;
  /** `export { name as exported } from "…"`: the exported name to where it comes from. */
  reexports: ReadonlyMap<string, Binding>;
  /** The modules of `export * from "…"`. */
  stars: readonly string[];
}>;

/** The `[name there, name here]` pairs of an import or export list, type-only names left out. */
function specifiers(list: string): [string, string][] {
  return list.split(",").map((part) => part.trim()).filter((part) => part !== "" && !/^type\s/u.test(part))
    .flatMap((part): [string, string][] => {
      const named = /^([\w$]+)(?:\s+as\s+([\w$]+))?$/u.exec(part);
      return named === null ? [] : [[named[1]!, named[2] ?? named[1]!]];
    });
}

function scopeOf(body: string): Scope {
  const own = new Map<string, string | null>();
  for (const match of body.matchAll(CONSTANT)) {
    const [name, value] = [match[1]!, match[2]!];
    own.set(name, own.has(name) && own.get(name) !== value ? null : value);
  }
  const imports = new Map<string, Binding>();
  for (const match of body.matchAll(/\bimport\s+(type\s+)?(?:[\w$]+\s*,\s*)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/gu)) {
    if (match[1] !== undefined) continue;
    for (const [there, here] of specifiers(match[2]!)) imports.set(here, { from: match[3]!, name: there });
  }
  const exportsAs = new Map<string, string>();
  const reexports = new Map<string, Binding>();
  for (const match of body.matchAll(/\bexport\s+(type\s+)?\{([^}]*)\}(\s*from\s*["']([^"']+)["'])?/gu)) {
    if (match[1] !== undefined) continue;
    for (const [there, here] of specifiers(match[2]!)) {
      if (match[4] === undefined) exportsAs.set(here, there);
      else reexports.set(here, { from: match[4], name: there });
    }
  }
  const stars = [...body.matchAll(/\bexport\s+\*\s+from\s*["']([^"']+)["']/gu)].map((match) => match[1]!);
  return { own, imports, exportsAs, reexports, stars };
}

type Definition = Readonly<{
  name: string;
  at: number;
  /** A `function`, a `const` or `let` bound to an arrow or function, or a method. */
  kind: "function" | "const" | "method";
  /** What the pattern matched, modifiers included. */
  head: string;
  params: readonly string[];
  /** Each parameter's default as written, or undefined. */
  defaults: readonly (string | undefined)[];
}>;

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

const DEFINITIONS = [
  { kind: "function", pattern: /\bfunction\s+(\w+)\s*(?:<[^>()]*>)?\s*\(/gu },
  { kind: "const", pattern: /\b(?:const|let)\s+(\w+)\s*(?::[^=]+)?=\s*(?:async\s*)?\(/gu },
  { kind: "method", pattern: /\n\s+(?:(?:public|private|protected|static|async|readonly)\s+)*(#?\w+)\s*\(/gu }
] as const;

/** The functions and methods declared before `limit`, nearest last. */
function definitionsBefore(source: string, limit: number): Definition[] {
  const head = source.slice(0, limit);
  const found: Definition[] = [];
  for (const { kind, pattern } of DEFINITIONS) {
    for (const match of head.matchAll(pattern)) {
      if (KEYWORDS.has(match[1]!)) continue;
      // A method is a name, its parameters and a body; a call standing at the start of a line is no definition.
      if (kind === "method" && !/^\s*(?::[^{};=]+)?\{/u.test(head.slice(closingParen(head, match.index + match[0].length) + 1))) continue;
      const raw = argumentsAt(head + ")", match.index + match[0].length)
        .map((param) => param.replace(/^(?:(?:override|readonly|public|private|protected)\s+)+/u, ""));
      found.push({
        name: match[1]!, at: match.index, kind, head: match[0],
        params: raw.map((param) => param.split(/[:=?]/u)[0]!.trim().replace(/^\.\.\./u, "")),
        defaults: raw.map((param) => /(?<![=!<>])=(?![=>])\s*([\s\S]+)$/u.exec(param)?.[1]?.trim())
      });
    }
  }
  return found.sort((one, other) => one.at - other.at);
}

/** Why `owner` may be called where the sweep cannot see the call, or null when every call is in its own file and read as a call. */
function calledOutOfSight(source: string, owner: Definition): string | null {
  const name = owner.name.replace(/^#/u, "");
  const before = source.slice(Math.max(0, owner.at - 40), owner.at);
  if (owner.kind === "method" && !owner.name.startsWith("#") && !/\bprivate\b/u.test(owner.head)) return "is a method other files may call";
  if (owner.kind === "function" && /\bexport\s+(?:default\s+)?(?:async\s+)?$/u.test(before)) return "is exported";
  if (owner.kind === "const" && /\bexport\s+$/u.test(before)) return "is exported";
  const plain = withoutStrings(source);
  if (new RegExp(`\\bexport\\s*\\{[^}]*(?<![\\w$])${name}(?![\\w$])[^}]*\\}|\\bexport\\s+default\\s+${name}(?![\\w$])`, "u").test(plain)) {
    return "is exported";
  }
  // Every other mention must be a call (or the definition itself): a name passed on, stored or bound may be called anywhere.
  const mention = new RegExp(`(?<![\\w$#.])(?:this\\.)?${owner.name.startsWith("#") ? "#" : ""}${name}(?![\\w$])`, "gu");
  for (const use of plain.matchAll(mention)) {
    if (/^\s*(?:<[^<>();]*>\s*)?\(/u.test(plain.slice(use.index + use[0].length))) continue;
    if (/\b(?:function\s*\*?|const|let|var)\s*$/u.test(plain.slice(Math.max(0, use.index - 16), use.index))) continue;
    return "is named as a value (passed on, stored or bound)";
  }
  return null;
}

/** The codes `parameter` can be at a site: what every call of its function in the same file passes there. */
function parameterCodes(file: string, source: string, site: number, parameter: string, resolve: Resolve, unresolved: string[]): string[] | null {
  // The innermost function the site stands in: the nearest one declared before it. Its parameter, or nothing the sweep can follow.
  const owner = definitionsBefore(source, site).at(-1);
  if (owner === undefined || !owner.params.includes(parameter)) return null;
  const outOfSight = calledOutOfSight(source, owner);
  if (outOfSight !== null) {
    unresolved.push(`${file}: ${owner.name} throws its parameter ${parameter} and ${outOfSight}; declare the site with the codes its callers pass`);
    return [];
  }
  const index = owner.params.indexOf(parameter);
  const name = owner.name.replace(/^#/u, "");
  const codes: string[] = [];
  const calls = new RegExp(`(?<![\\w$#.])(?:this\\.#?)?${name}\\s*\\(`, "gu");
  for (const call of source.matchAll(calls)) {
    if (call.index === owner.at || /\b(?:function|async)\s*$/u.test(source.slice(Math.max(0, call.index - 16), call.index))) continue;
    if (definitionsBefore(source, call.index + call[0].length).some((definition) => definition.at === call.index)) continue;
    const args = argumentsAt(source, call.index + call[0].length);
    if (args.slice(0, index + 1).some((arg) => arg.startsWith("..."))) {
      unresolved.push(`${file}: ${name}(…) spreads its arguments, so the code it passes cannot be read`);
      continue;
    }
    // An argument left out takes the parameter's default; with no default there is no code to throw.
    const argument = args[index] ?? owner.defaults[index];
    if (argument === undefined) continue;
    const values = valuesOf(argument, resolve);
    if (values === null) unresolved.push(`${file}: ${name}(…, ${argument.slice(0, 60)}, …) passes a code the sweep cannot read`);
    else codes.push(...values);
  }
  return codes;
}

/** Reads every code thrown under `roots` (relative to the repository), with `declared` for the sites it cannot resolve. */
export async function sweepTypedCodes(roots: readonly string[], declared: readonly DeclaredSite[]): Promise<CodeSweep> {
  const tree: Tree = { files: [], manifests: [] };
  for (const root of roots) await walk(root, tree);
  const files = tree.files.sort();
  const fileSet: ReadonlySet<string> = new Set(files);
  const packages = await packageEntries(tree.manifests);
  const bodies = new Map(await Promise.all(files.map(async (file) => [file, withoutComments(await readFile(file, "utf8"))] as const)));
  const scopes = new Map([...bodies].map(([file, body]) => [file, scopeOf(body)] as const));

  /** The file a module specifier opens from `from`: a relative path, or a package's import name; null for anything else. */
  const moduleOf = (from: string, specifier: string): string | null => {
    if (!specifier.startsWith(".")) return packages.get(specifier) ?? null;
    const base = join(dirname(from), specifier);
    const stem = base.replace(/\.m?jsx?$/u, "");
    for (const candidate of [base, `${stem}.ts`, `${stem}.tsx`, `${stem}.mts`, join(base, "index.ts")]) if (fileSet.has(candidate)) return candidate;
    return null;
  };
  /** The value of `name` as `file` exports it: its own constant, or one it passes on from another module. */
  const exportedValue = (file: string | null, name: string, hops: number): string | null => {
    const scope = file === null || hops > 12 ? undefined : scopes.get(file);
    if (file === null || scope === undefined) return null;
    const local = scope.exportsAs.get(name);
    if (local !== undefined) return localValue(file, local, hops + 1);
    if (scope.own.has(name)) return scope.own.get(name) ?? null;
    const passed = scope.reexports.get(name);
    if (passed !== undefined) return exportedValue(moduleOf(file, passed.from), passed.name, hops + 1);
    const found = new Set(scope.stars.map((star) => exportedValue(moduleOf(file, star), name, hops + 1)).filter((value) => value !== null));
    return found.size === 1 ? [...found][0]! : null;
  };
  /** The value of `name` as `file` sees it: its own constant first, then the one it imports under that name. */
  const localValue = (file: string, name: string, hops: number): string | null => {
    const scope = scopes.get(file)!;
    if (scope.own.has(name)) return scope.own.get(name) ?? null;
    const imported = scope.imports.get(name);
    return imported === undefined ? null : exportedValue(moduleOf(file, imported.from), imported.name, hops + 1);
  };
  const resolverOf = (file: string): Resolve => (name) => localValue(file, name, 0);

  const codes = new Map<string, string>();
  const unresolved: string[] = [];
  const byFile = new Map<string, Set<string>>();
  const add = (code: string, file: string): void => {
    if (!codes.has(code)) codes.set(code, file);
    byFile.set(file, (byFile.get(file) ?? new Set<string>()).add(code));
  };
  // How many times each declarable site was met, by file and expression: a declaration that matches no site, or not as often, is stale.
  const seen = new Map<string, number>();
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
      const values = valuesOf(first, resolverOf(file));
      if (values !== null) values.forEach((code) => add(code, file));
      else if (params.includes(first)) carriers.set(declaredClass[1]!, params.indexOf(first));
      else {
        // A code the sweep cannot read (a member of a parameter, a call's result): reported unless declared, as
        // `class X extends TypedDomainError`, with the codes it can hand super().
        const expr = `class ${declaredClass[1]!} extends TypedDomainError`;
        seen.set(`${file}|${expr}`, (seen.get(`${file}|${expr}`) ?? 0) + 1);
        if (!declared.some((entry) => entry.file === file && entry.expr === expr)) unresolved.push(`${file}: ${declaredClass[1]!} hands super() ${first}`);
      }
    }
  }
  let sites = 0;
  // A class the sweep does not read. One extending a subclass of TypedDomainError, at any depth: what it hands super() is read by no
  // rule here, so it is reported unless declared (`class X extends Y`). The error class or a subclass under another name: reported.
  const parents = new Map<string, string>();
  for (const body of bodies.values()) for (const declaredClass of body.matchAll(/\bclass (\w+) extends (\w+)\b/gu)) parents.set(declaredClass[1]!, declaredClass[2]!);
  const depthOf = (name: string): number => {
    let depth = 0;
    for (let at: string | undefined = name; at !== undefined && depth <= parents.size; at = parents.get(at), depth += 1) {
      if (at === "TypedDomainError") return depth;
    }
    return -1;
  };
  const errorClasses = new Set(["TypedDomainError", ...[...parents.keys()].filter((name) => depthOf(name) > 0)]);
  for (const [file, body] of bodies) {
    for (const deeper of body.matchAll(/\bclass (\w+) extends (\w+)\b/gu)) {
      if (depthOf(deeper[1]!) < 2) continue;
      const expr = `class ${deeper[1]!} extends ${deeper[2]!}`;
      seen.set(`${file}|${expr}`, (seen.get(`${file}|${expr}`) ?? 0) + 1);
      if (!declared.some((entry) => entry.file === file && entry.expr === expr)) {
        unresolved.push(`${file}: ${expr}, a subclass of a subclass of TypedDomainError, is neither read nor declared`);
      }
    }
    for (const list of body.matchAll(/\b(?:import|export)\s+(?:type\s+)?(?:[\w$]+\s*,\s*)?\{([^}]*)\}/gu)) {
      for (const [there, here] of specifiers(list[1]!)) {
        if (errorClasses.has(there) && there !== here) unresolved.push(`${file}: ${there} is named ${here} here; the sweep reads the class by its own name only`);
      }
    }
    for (const alias of body.matchAll(/\b(?:const|let|var)\s+([\w$]+)\s*(?::[^=;\n]+)?=\s*(\w+)\s*[;\n]/gu)) {
      if (errorClasses.has(alias[2]!)) unresolved.push(`${file}: ${alias[2]!} is named ${alias[1]!} here; the sweep reads the class by its own name only`);
    }
    for (const qualified of body.matchAll(/\bnew\s+[\w$]+\.(\w+)\s*\(/gu)) {
      if (errorClasses.has(qualified[1]!)) unresolved.push(`${file}: new ….${qualified[1]!}(…) through a namespace; the sweep reads the class by its own name only`);
    }
  }
  for (const [file, body] of bodies) {
    const resolve = resolverOf(file);
    for (const [carrier, index] of carriers) {
      for (const site of body.matchAll(new RegExp(`\\bnew ${carrier}\\s*\\(`, "gu"))) {
        const args = argumentsAt(body, site.index + site[0].length);
        const argument = args[index];
        if (argument === undefined) continue;
        sites += 1;
        const key = `${file}|${argument}`;
        seen.set(key, (seen.get(key) ?? 0) + 1);
        if (declared.some((entry) => entry.file === file && entry.expr === argument)) continue;
        const values = valuesOf(argument, resolve);
        if (values !== null) { values.forEach((code) => add(code, file)); continue; }
        if (/^[a-z]\w*$/u.test(argument)) {
          const fromCallers = parameterCodes(file, body, site.index, argument, resolve, unresolved);
          if (fromCallers !== null) { fromCallers.forEach((code) => add(code, file)); continue; }
        }
        // A template around one parameter of the innermost function (`${familyCode}_INVALID`): each value its callers pass, put in.
        const template = /^`([^`$]*)\$\{([a-z]\w*)\}([^`$]*)`$/u.exec(argument);
        if (template !== null) {
          const fromCallers = parameterCodes(file, body, site.index, template[2]!, resolve, unresolved);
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
  return Object.freeze({ codes, byFile, unresolved: Object.freeze(unresolved), stale: Object.freeze(stale), sites });
}
