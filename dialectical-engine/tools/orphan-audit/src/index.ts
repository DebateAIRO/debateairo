import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { EVENT_CONSUMERS } from "@debateai/contract";
import { loadMigrationPlan, sha256, type MigrationPlan } from "../../../packages/db/src/migration-lineage.js";
import { lineAt, maskSqlComments, maskSqlQuotedLiterals, sqlDoBlocks, type SqlDoBlock } from "./sql-text.js";
import { auditMigrationN1Compatibility, auditN1GrandfatheredCount, definedFunctionNames, definedRelationNames, readLineageKeepsVerifier } from "./migration-n1.js";

// Side-by-side spec 2026-10-21 §5 (plan A, task A8): the N-1 audit, run below by auditSourceRules.
export * from "./migration-n1.js";

const root = fileURLToPath(new URL("../../..", import.meta.url));
type Row = readonly [name: string, directory: string, allowed: readonly string[]];

const rows: readonly Row[] = [
  ["kernel", "packages/kernel", []],
  ["crypto", "packages/crypto", []],
  ["published-arithmetic", "packages/published-arithmetic", []],
  ["legal-manifest", "packages/legal-manifest", []],
  ["propagation", "packages/propagation", ["kernel", "published-arithmetic"]],
  ["battery-decision", "packages/battery/decision", ["kernel"]],
  ["contract", "packages/contract", ["kernel"]],
  // Model-scorecard design (2026-09-26): the scorecard format, its parser and the pure
  // per-role picker. Kernel only, so register, api and runner can all import it.
  ["scorecard", "packages/scorecard", ["kernel"]],
  ["db", "packages/db", ["kernel", "crypto", "billing-core"]],
  ["register", "packages/register", ["kernel", "db", "contract", "scorecard"]],
  ["geo", "packages/geo", ["kernel", "register"]],
  ["ledger", "packages/ledger", ["kernel", "db", "register"]],
  ["providers", "packages/providers", ["kernel", "register", "ledger"]],
  ["graph", "packages/graph", ["kernel", "db", "ledger", "register"]],
  ["judgement", "packages/judgement", ["kernel", "db", "ledger", "providers", "register"]],
  ["map", "packages/map", ["kernel", "providers", "db"]],
  ["evidence", "packages/evidence", ["kernel", "db", "ledger", "providers", "register", "graph"]],
  ["critique", "packages/critique", ["kernel", "db", "ledger", "providers", "register", "graph"]],
  ["memory", "packages/memory", ["kernel", "db", "ledger", "providers", "register", "graph"]],
  ["liveness", "packages/liveness", ["kernel", "db", "ledger", "providers", "register", "graph"]],
  ["settlement", "packages/settlement", ["kernel", "db", "ledger", "providers", "register", "graph"]],
  ["valuation", "packages/valuation", ["kernel", "db", "ledger", "register", "graph", "propagation"]],
  ["budget", "packages/budget", ["kernel", "db", "ledger", "register", "contract"]],
  // Paid plans (spec 2026-09-29 §2.4, R1 A26(a), ruling R-1): pure billing rules.
  // The manifest lists kernel alone: the plan rows (register) and the person-window
  // types (budget) are TYPE imports, so db and the connector packages may depend
  // on billing-core without a cycle (register already depends on db).
  ["billing-core", "packages/billing-core", ["kernel"]],
  // NETOPIA (spec 2026-10-05 §2.4): the card processor's package over plain fetch and node:crypto; billing-core for the
  // payment port's types and error vocabulary (billing-core depends on kernel alone, so no cycle).
  ["payments-netopia", "packages/payments-netopia", ["kernel", "billing-core"]],
  // Paid plans (A26(a)): the Quaderno tax connector over plain fetch (P4).
  ["tax-quaderno", "packages/tax-quaderno", ["kernel", "billing-core"]],
  // Paid plans (A26(a)): the SmartBill invoice connector over plain fetch (P5).
  ["invoice-smartbill", "packages/invoice-smartbill", ["kernel", "billing-core"]],
  ["battery", "packages/battery", ["kernel", "db", "ledger", "register", "budget", "graph", "battery-decision", "evidence", "judgement", "critique", "valuation", "serve", "settlement"]],
  ["serve", "packages/serve", ["kernel", "db", "ledger", "register", "graph", "propagation", "providers", "contract", "valuation", "memory", "liveness", "scorecard"]],
  // Verdict story (2026-09-26): the story package. The edges its later tasks need
  // (register for the policy rows, db/crypto/ledger for the repository and the
  // enrichment reader) are declared with it, so the row is written once.
  ["story", "packages/story", ["kernel", "contract", "providers", "budget", "register", "db", "crypto", "ledger"]],
  // Paid plans (spec 2026-09-29 §2.5.10, AMENDMENTS-R1 A26(a)): the email catalogues and renderer. Pure data plus
  // node:fs reads of its own catalogues; its one workspace edge is billing-core, for SELLER_COMPANY (P6a's mirror of
  // the legal notice's company facts, ruling R3-4). billing-core depends on kernel alone, so there is no cycle.
  ["mail-templates", "packages/mail-templates", ["billing-core"]],
  // `support-kb` is DECLARED, not a violation: V's support program depends on
  // the package in shipped code. `@debateai/support-kb` entered apps/api's and
  // apps/runner's manifests on the second merge parent at 9c68ceb3 ("feat(support):
  // SUP-01 C1 — schema, role grants, kill switch, reservation, status"); the table
  // lagged the product only because this audit was crashing on the retired `web`
  // manifest read and had never reported a verdict. Both rows are the same commit.
  ["apps/api", "apps/api", ["contract", "kernel", "crypto", "db", "register", "serve", "battery", "ledger", "settlement", "critique", "liveness", "evaluator", "judgement", "map", "providers", "support-kb", "story", "legal-manifest", "geo", "billing-core", "payments-netopia", "tax-quaderno", "invoice-smartbill", "mail-templates", "scorecard"]],
  ["apps/runner", "apps/runner", ["kernel", "crypto", "published-arithmetic", "propagation", "register", "db", "ledger", "providers", "graph", "judgement", "evidence", "battery", "battery-decision", "critique", "valuation", "serve", "memory", "settlement", "liveness", "budget", "billing-core", "contract", "support-kb", "story", "scorecard", "map"]],
  ["apps/replay", "apps/replay", ["published-arithmetic"]],
  ["apps/scheduler", "apps/scheduler", ["kernel", "db", "ledger", "register", "propagation", "serve", "battery", "settlement", "liveness"]],
  // The `web` row retired with its surface: `web/` is retired in favour of
  // apps/ui (.hermes/reports/2026-09-01-algorithm-live-loop/PROGRESS.md:32,
  // DECISIONS.md:810). It is not a pnpm workspace member and ships no
  // package.json on either merge parent, so the unguarded manifest read below
  // threw ENOENT and the architecture audit crashed instead of reporting.
  ["tools/orphan-audit", "tools/orphan-audit", ["kernel", "contract"]]
];

function workspaceName(dependency: string): string | null {
  if (!dependency.startsWith("@debateai/")) return null;
  return dependency.slice("@debateai/".length);
}

/**
 * The manifest read behind every edge row, and the guard on it.
 *
 * A declared row whose directory ships no `package.json` is a VIOLATION, never
 * a throw. This audit spent the whole merge window dying on `ENOENT …
 * web/package.json` here, and a crashed audit does not report zero violations —
 * it reports NOTHING, so every count taken from that state was a guess. Three
 * separate records predicted three `obs-capture` violations; the first finished
 * run produced five. The row's absence must be readable IN the verdict.
 *
 * Only file absence is absorbed. A manifest that exists but does not parse is a
 * different defect and stays loud: reporting a corrupt manifest as "no manifest"
 * would be the same class of lie this guard exists to end.
 */
export async function auditEdgeManifest(name: string, directory: string): Promise<{
  readonly dependencies: readonly string[];
  readonly violations: readonly string[];
}> {
  let text: string;
  try {
    text = await readFile(join(root, directory, "package.json"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return { dependencies: [], violations: [`${name} has no manifest at ${directory}`] };
  }
  const manifest = JSON.parse(text) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const dependencies = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies })
    .map(workspaceName)
    .filter((value): value is string => value !== null);
  return { dependencies, violations: [] };
}

export async function auditArchitecture(): Promise<{
  readonly edgeRowsChecked: number;
  readonly violations: readonly string[];
}> {
  const violations: string[] = [];
  const graph = new Map<string, string[]>();
  for (const [name, directory, allowed] of rows) {
    const manifest = await auditEdgeManifest(name, directory);
    violations.push(...manifest.violations);
    const actual = manifest.dependencies;
    graph.set(name, [...actual]);
    for (const dependency of actual) {
      if (!allowed.includes(dependency)) violations.push(`${name} -> ${dependency} is not a declared edge`);
    }
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (name: string): void => {
    if (visiting.has(name)) {
      violations.push(`dependency cycle reaches ${name}`);
      return;
    }
    if (visited.has(name)) return;
    visiting.add(name);
    for (const dependency of graph.get(name) ?? []) visit(dependency);
    visiting.delete(name);
    visited.add(name);
  };
  for (const name of graph.keys()) visit(name);
  const replaySource = await readFile(join(root, "apps/replay/src/index.ts"), "utf8");
  const replayImport = replaySource.match(/import\s*\{([^}]+)\}\s*from\s*["']@debateai\/published-arithmetic["']/)?.[1]
    ?.split(",").map((name) => name.trim()).sort();
  if (JSON.stringify(replayImport) !== JSON.stringify(["agg", "σ"].sort())) {
    violations.push("apps/replay must import exactly agg, σ from published-arithmetic");
  }
  const arithmeticSource = await readFile(join(root, "packages/published-arithmetic/src/index.ts"), "utf8");
  const arithmeticExports = [...arithmeticSource.matchAll(/export function\s+([^\s(]+)/g)].map((match) => match[1]).sort();
  if (JSON.stringify(arithmeticExports) !== JSON.stringify(["agg", "σ"].sort())) {
    violations.push("published-arithmetic must export exactly agg, σ");
  }
  const replayWithoutImport = replaySource.replace(/import[^;]+;/g, "");
  if (/(?:function|const|let|class)\s+(?:agg|σ)\b/.test(replayWithoutImport)) {
    violations.push("apps/replay declares a local arithmetic symbol");
  }
  return { edgeRowsChecked: rows.length, violations };
}

async function sourceFiles(directory: string): Promise<string[]> {
  const output: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) output.push(...await sourceFiles(path));
    else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) output.push(path);
  }
  return output;
}

// UI-01 (DR-145): apps/ui is V's restored V2 debate workspace — a Next.js
// UI surface, the same class of code as the root-level web/ app, which these
// engine sweeps have never covered (web/ sits outside packages/apps/tools by
// placement). V placed the restored UI under apps/, so the exemption must be
// explicit here: UI code lawfully reads NEXT_PUBLIC_* / framework env and is
// not part of the engine's register/dependency-edge law. Engine rules keep
// applying to every other apps/* directory.
const uiSurfaceDirectory = join(root, "apps/ui");
function withoutUiSurface(paths: readonly string[]): string[] {
  return paths.filter((path) => !path.startsWith(uiSurfaceDirectory));
}

/**
 * FX-ORPH-04, after the `web/` retirement.
 *
 * This walk used to read the legacy Next app's presentation projection
 * (`web/lib/v3Presentation.ts`) to derive the fields the UI consumes, and to
 * sweep the same app's routed sources for death-list markers. `web/` is retired
 * in favour of apps/ui (.hermes/reports/2026-09-01-algorithm-live-loop/
 * PROGRESS.md:32, DECISIONS.md:810), and apps/ui ships no equivalent artifact —
 * measured: no `= answer;` destructuring exists anywhere under apps/ui — so the
 * served-vs-consumed field walk and the death-list reachability sweep retire
 * with their subject instead of being re-pointed by analogy.
 *
 * What never depended on `web/` stays, and is still asserted: the generated
 * contract version, and the closed event vocabulary's declared consumers, both
 * read from @debateai/contract.
 */
export async function auditS14TypeGraph(): Promise<{
  readonly contractVersion: string;
  readonly eventsWithoutConsumer: readonly string[];
}> {
  const inventory = JSON.parse(await readFile(join(root, "packages/contract/generated/field-inventory.json"), "utf8")) as {
    contractVersion: string;
  };
  const eventsWithoutConsumer = Object.entries(EVENT_CONSUMERS)
    .filter(([, consumers]) => consumers.length === 0)
    .map(([event]) => event);
  return {
    contractVersion: inventory.contractVersion,
    eventsWithoutConsumer
  };
}

const productionEntryPointFiles = [
  "apps/api/src/main.ts",
  "apps/runner/src/main.ts",
  "apps/scheduler/src/cli.ts",
  "acceptance/review-catch-up.ts"
] as const;

type CallableDeclaration = {
  readonly id: string;
  readonly callName: string;
  readonly body: string;
  /**
   * `this`-field name (with its `#`, if private) -> the class it is constructed
   * from, for every field of the declaring class whose construction is
   * unambiguous. A method body sees only its own text, so without this map a
   * `this.#field.method(` call can only be resolved by the unqualified-name
   * fallback below — which gives up the moment two classes declare a method of
   * the same name.
   */
  readonly fieldClasses?: ReadonlyMap<string, string>;
};

function maskNonCode(source: string): string {
  const output = [...source];
  let quote: "'" | "\"" | "`" | null = null;
  let lineComment = false;
  let blockComment = false;
  let regexLiteral = false;
  let regexCharacterClass = false;
  let escaped = false;
  for (let index = 0; index < source.length; index += 1) {
    const current = source[index]!;
    const next = source[index + 1];
    if (lineComment) {
      if (current === "\n") lineComment = false;
      else output[index] = " ";
      continue;
    }
    if (blockComment) {
      if (current === "*" && next === "/") {
        output[index] = " ";
        output[index + 1] = " ";
        blockComment = false;
        index += 1;
      } else if (current !== "\n") output[index] = " ";
      continue;
    }
    if (regexLiteral) {
      if (current !== "\n") output[index] = " ";
      if (escaped) escaped = false;
      else if (current === "\\") escaped = true;
      else if (current === "[") regexCharacterClass = true;
      else if (current === "]") regexCharacterClass = false;
      else if (current === "/" && !regexCharacterClass) regexLiteral = false;
      continue;
    }
    if (quote !== null) {
      if (current !== "\n") output[index] = " ";
      if (escaped) escaped = false;
      else if (current === "\\") escaped = true;
      else if (current === quote) quote = null;
      continue;
    }
    if (current === "/" && next === "/") {
      output[index] = " ";
      output[index + 1] = " ";
      lineComment = true;
      index += 1;
      continue;
    }
    if (current === "/" && next === "*") {
      output[index] = " ";
      output[index + 1] = " ";
      blockComment = true;
      index += 1;
      continue;
    }
    if (current === "/") {
      let previousIndex = index - 1;
      while (previousIndex >= 0 && /\s/.test(output[previousIndex]!)) previousIndex -= 1;
      const previous = previousIndex < 0 ? null : output[previousIndex]!;
      if (previous === null || /[=(:,;!&|?{}\[]/.test(previous)) {
        output[index] = " ";
        regexLiteral = true;
        regexCharacterClass = false;
        escaped = false;
        continue;
      }
    }
    if (current === "'" || current === "\"" || current === "`") {
      output[index] = " ";
      quote = current;
    }
  }
  return output.join("");
}

function matchingBrace(source: string, openIndex: number): number | null {
  let depth = 0;
  for (let index = openIndex; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    else if (source[index] === "}") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return null;
}

function braceDepthAt(source: string, start: number, index: number): number {
  let depth = 0;
  for (let cursor = start; cursor < index; cursor += 1) {
    if (source[cursor] === "{") depth += 1;
    else if (source[cursor] === "}") depth -= 1;
  }
  return depth;
}

/**
 * Every `this.<field> = … new ClassName(` assignment in one class body, keyed by
 * field name. A field assigned two different classes is DROPPED rather than
 * guessed: an orphan audit that over-approximates reachability hides the orphans
 * it exists to find.
 */
function constructedFields(classBody: string): ReadonlyMap<string, string> {
  const candidates = new Map<string, Set<string>>();
  for (const match of classBody.matchAll(
    /\bthis\s*\.\s*(#?[A-Za-z_$][\w$]*)\s*=[^;]*?\bnew\s+([A-Za-z_$][\w$]*)\s*\(/g
  )) {
    const seen = candidates.get(match[1]!) ?? new Set<string>();
    seen.add(match[2]!);
    candidates.set(match[1]!, seen);
  }
  const resolved = new Map<string, string>();
  for (const [field, classes] of candidates) {
    if (classes.size === 1) resolved.set(field, [...classes][0]!);
  }
  return resolved;
}

function callableDeclarations(source: string): readonly CallableDeclaration[] {
  const masked = maskNonCode(source);
  const declarations: CallableDeclaration[] = [];
  const topLevelDeclarations = [...masked.matchAll(/\b(?:export\s+)?(?:async\s+)?(?:function|class)\s+([A-Za-z_$][\w$]*)/g)];
  for (const match of topLevelDeclarations.filter((candidate) => /\bfunction\b/.test(candidate[0]))) {
    const name = match[1]!;
    const next = topLevelDeclarations.find((candidate) => candidate.index > match.index);
    declarations.push({ id: name, callName: name, body: masked.slice(match.index + match[0].length, next?.index) });
  }
  for (const classMatch of masked.matchAll(/\bclass\s+([A-Za-z_$][\w$]*)[^\{;]*\{/g)) {
    const className = classMatch[1]!;
    const classOpen = classMatch.index + classMatch[0].lastIndexOf("{");
    const classClose = matchingBrace(masked, classOpen);
    if (classClose === null) continue;
    const classBody = masked.slice(classOpen + 1, classClose);
    const fieldClasses = constructedFields(classBody);
    const methodPattern = /(?:^|\n)\s*(?:(?:public|private|protected|static|readonly|async|override)\s+)*(constructor|[A-Za-z_$][\w$]*)\s*(?:<[^\n{};]*>)?\s*\(/g;
    const methods = [...classBody.matchAll(methodPattern)]
      .filter((methodMatch) => braceDepthAt(classBody, 0, methodMatch.index) === 0)
      .filter((methodMatch) => !["if", "for", "while", "switch", "catch"].includes(methodMatch[1]!));
    for (let methodIndex = 0; methodIndex < methods.length; methodIndex += 1) {
      const methodMatch = methods[methodIndex]!;
      const methodName = methodMatch[1]!;
      declarations.push({
        id: `${className}.${methodName}`,
        callName: methodName === "constructor" ? className : methodName,
        body: classBody.slice(methodMatch.index + methodMatch[0].length, methods[methodIndex + 1]?.index),
        fieldClasses
      });
    }
  }
  return declarations;
}

export async function auditSurfaceReachability(): Promise<{
  readonly declaredEntryPointFiles: readonly string[];
  readonly declaredCallables: readonly string[];
  readonly reachableCallables: readonly string[];
  readonly declarationsChecked: number;
  readonly blocking: readonly string[];
}> {
  const productionFiles = withoutUiSurface([
    ...await sourceFiles(join(root, "packages")),
    ...await sourceFiles(join(root, "apps"))
  ]);
  const declarations = new Map<string, CallableDeclaration>();
  const byCallName = new Map<string, string[]>();
  for (const path of productionFiles) {
    const source = await readFile(path, "utf8");
    for (const declaration of callableDeclarations(source)) {
      declarations.set(declaration.id, declaration);
      const matches = byCallName.get(declaration.callName) ?? [];
      matches.push(declaration.id);
      byCallName.set(declaration.callName, matches);
    }
  }

  const referencedDeclarations = (
    source: string,
    currentId?: string,
    fieldClasses?: ReadonlyMap<string, string>
  ): readonly string[] => {
    const referenced = new Set<string>();
    const constructedVariables = new Map<string, string>();
    for (const match of source.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*new\s+([A-Za-z_$][\w$]*)\s*\(/g)) {
      constructedVariables.set(match[1]!, match[2]!);
    }
    for (const [variable, className] of constructedVariables) {
      const escaped = variable.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      for (const match of source.matchAll(new RegExp(`\\b${escaped}\\s*\\.\\s*([A-Za-z_$][\\w$]*)\\s*\\(`, "g"))) {
        const exact = `${className}.${match[1]!}`;
        if (declarations.has(exact)) referenced.add(exact);
      }
    }
    for (const match of source.matchAll(/\bnew\s+([A-Za-z_$][\w$]*)\s*\(/g)) {
      for (const id of byCallName.get(match[1]!) ?? []) {
        if (id.endsWith(".constructor")) referenced.add(id);
      }
    }
    // `this.#field.method(` — the field's class comes from the DECLARING class
    // body, which this method body does not contain. Without it the call falls
    // through to the unqualified-name fallback, which resolves a name only while
    // it is unique in the whole tree; a second class declaring `read(`
    // anywhere then detaches a live edge with no diagnostic.
    if (fieldClasses !== undefined) {
      for (const match of source.matchAll(
        /\bthis\s*\.\s*(#?[A-Za-z_$][\w$]*)\s*\.\s*([A-Za-z_$][\w$]*)\s*\(/g
      )) {
        const fieldClass = fieldClasses.get(match[1]!);
        if (fieldClass === undefined) continue;
        const exact = `${fieldClass}.${match[2]!}`;
        if (declarations.has(exact)) referenced.add(exact);
      }
    }
    const currentClass = currentId?.includes(".") === true ? currentId.slice(0, currentId.indexOf(".")) : null;
    if (currentClass !== null) {
      for (const match of source.matchAll(/\bthis\s*\.\s*#?([A-Za-z_$][\w$]*)\s*\(/g)) {
        const exact = `${currentClass}.${match[1]!}`;
        if (declarations.has(exact)) referenced.add(exact);
      }
    }
    for (const match of source.matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/g)) {
      const name = match[1]!;
      if (["if", "for", "while", "switch", "catch"].includes(name)) continue;
      if (declarations.has(name)) referenced.add(name);
      const candidates = byCallName.get(name) ?? [];
      if (candidates.length === 1) referenced.add(candidates[0]!);
    }
    return [...referenced];
  };

  const blocking: string[] = [];
  const pending: string[] = [];
  for (const where of productionEntryPointFiles) {
    try {
      const source = maskNonCode(await readFile(join(root, where), "utf8"));
      pending.push(...referencedDeclarations(source));
    } catch {
      blocking.push(`declared production entry point is missing: ${where}`);
    }
  }

  const reachable = new Set<string>();
  while (pending.length > 0) {
    const id = pending.pop()!;
    if (reachable.has(id)) continue;
    reachable.add(id);
    const declaration = declarations.get(id);
    if (declaration === undefined) continue;
    pending.push(...referencedDeclarations(declaration.body, declaration.id, declaration.fieldClasses));
  }
  return {
    declaredEntryPointFiles: productionEntryPointFiles,
    declaredCallables: [...declarations.keys()].sort(),
    reachableCallables: [...reachable].sort(),
    declarationsChecked: declarations.size,
    blocking
  };
}

function blockHasConstraintGuard(source: string, block: SqlDoBlock, index: number, name: string): boolean {
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const body = source.slice(block.bodyStart, block.bodyEnd);
  const code = maskSqlQuotedLiterals(body);
  const additionOffset = index - block.bodyStart;
  for (const guard of code.matchAll(/\bIF\s+NOT\s+EXISTS\b/gi)) {
    if (guard.index >= additionOffset) continue;
    const then = /\bTHEN\b/i.exec(code.slice(guard.index + guard[0].length));
    if (then === null) continue;
    const conditionEnd = guard.index + guard[0].length + then.index;
    if (conditionEnd >= additionOffset) continue;
    const condition = body.slice(guard.index, conditionEnd);
    if (new RegExp(`['"]${escapedName}['"]`, "i").test(condition)) return true;
  }
  return false;
}

function constraintHasReplayGuard(source: string, index: number, name: string): boolean {
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const before = source.slice(0, index);
  if (new RegExp(`\\bDROP\\s+CONSTRAINT\\s+IF\\s+EXISTS\\s+${escapedName}\\b`, "i").test(before)) {
    return true;
  }
  for (const block of sqlDoBlocks(source)) {
    if (index < block.bodyStart || index >= block.bodyEnd) continue;
    return blockHasConstraintGuard(source, block, index, name);
  }
  return false;
}

/**
 * The reviewed migrator the native once-per-ledger classification relies on: migrate()'s module (packages/db/src/index.ts)
 * and, since side-by-side spec 2026-10-21 §5, its per-step transaction module (packages/db/src/migration-transaction.ts).
 */
export type NativeMigrationReplayContext = Readonly<{ plan: MigrationPlan; migrateSource: string; transactionSource: string }>;
const NATIVE_ONCE_RECIPE_SHA256 = "3ad4ca844799fa0e498124250dba11683d0e305a2e3571468809ec5a6cec45c2";
// Finite reviewed executable module: comments/strings/dead code cannot stand in for its controls.
// N26m/N26n (PR-54): the reviewed module after the NETOPIA branch merged dev (its billing exports and #101's
// applyForward110) and added the forward chain (migrate() runs the superseding verifier, applyForward110, then
// applyForwardChain; migrations/lineage/README.md).
// Connection budget (2026-10-10, docs/operations/2026-10-10-database-connection-budget.md): the reviewed
// module after createPool gained a pool name, a busy marker (isDatabasePoolBusy) and a busy log line, and the
// support control-plane pool took its size from packages/db/src/pool-budget.ts. migrate() is byte-identical.
// Role rotation (spec 2026-10-11, Part 3): the reviewed module after it gained the 0114 pin's access
// (insertRunRoleRotation, readRunRoleRotation, readRoleRotationCounts), merged with the connection budget above.
// migrate() is byte-identical.
// Role rotation, Task 11: the reviewed module after it exported the serve disclosure's per-role fallback reason
// (SERVE_DISCLOSURE_FALLBACK_REASONS, serveDisclosureFallbackReasonOf). migrate() is byte-identical.
// Role rotation, Task 12 item 5: the reviewed module after readRoleRotationCounts moved into a short transaction
// with SET LOCAL statement_timeout = '5s' on a dedicated connection. migrate() is byte-identical.
// data-export S01 (V-28, renumbered by V-30 and V-41): dev's module plus the export's repository exports and the
// compatibility re-seal after applyForwardChain (0115 moves lineageEvidence; V-18).
// Opener rotation (spec 2026-10-11 Part 2, option B): the reviewed module after readRoleRotationCounts gained the
// OPENER tally (each pin's first eligible entry) and the pin type's comment its position order, merged with the
// data-export module above. migrate() is unchanged by this.
// Side-by-side releases A1 (2026-10-21, spec 2026-10-21 §1): the reviewed module after StartRunInput gained releaseKey and
// startRun stamped core.run.release_key on both insert paths (parseReleaseKey first). migrate() is byte-identical.
// Side-by-side releases A2 (2026-10-21, spec 2026-10-21 §4, §6): the reviewed module after it re-exported
// ./release-state.js (the release table's readers and writers). migrate() is byte-identical.
// Side-by-side releases A3 (2026-10-22, spec 2026-10-21 §4): the reviewed module after it re-exported
// ./run-supersession.js and CONTENT_PROVISION_SIGNATURES gained core.prepare_readmitted_run_key_provision(uuid,uuid).
// migrate() is byte-identical.
// Side-by-side releases A5 (2026-10-22, spec 2026-10-21 §9, C10): the reviewed module after it re-exported
// ./spend-waiver.js (SPEND_WAIVER_REASONS, recordSpendWaiver, SpendWaiverReason). migrate() is byte-identical.
// Side-by-side releases C10 (2026-10-22, spec 2026-10-21 §4, O3): the reviewed module after it gained StoredAsk and
// RunRepository.readStoredAsk (the re-admission plan's read). migrate() is byte-identical.
// Side-by-side releases C11 (2026-10-22, spec 2026-10-21 §4, O3): the reviewed module after startRun's insert moved into
// a private helper shared with the new RunRepository.startReadmittedRun (ReadmissionPrincipal, StartReadmittedRunInput).
// migrate() is byte-identical.
// Side-by-side releases C11 review (2026-10-22, spec 2026-10-21 §4, O3): the reviewed module after it gained
// RunRepository.listUnstartedReadmissions (0123's core.list_unstarted_readmissions). migrate() is byte-identical.
// Side-by-side releases A6 (2026-10-22, spec 2026-10-21 §5): migrate() CHANGED. It takes the schema-migrations advisory
// lock for its session, runs a prologue transaction (the ledger tables, lineage, base recipe, 0108, 0110 and
// replayForwardChain), then each pending forward step in its own transaction (withMigrationStepTransaction: 2 s lock
// wait, five tries) through applyForwardStep, re-sealing the compatibility row inside each step; an outside-transaction
// step builds its index first (runOutsideTransactionStep). The controls below follow that shape.
// Side-by-side releases A7 (2026-10-22, spec 2026-10-21 §5, "database ahead"): migrate() CHANGED. It takes options and
// returns its report (migrate(pool, options): MigrateReport), splits the ledger (splitLedger: the steps a newer release
// added are kept out of identifyLineage), and right after replayForwardChain accepts or refuses them
// (assertDatabaseAheadAccepted, migration-ahead.ts); it re-exports the database-ahead readers. Two controls bind the split
// and the acceptance.
// Side-by-side integration (2026-10-22): the merged module of lane C (C10, C11) and lane 1 (A6, A7) above, pinned once.
// Side-by-side integration fix (2026-10-22): readStoredAsk casts register_version in SQL (::integer) instead of Number()
// (the register law bans JavaScript version coercion). migrate() is byte-identical.
// Side-by-side integration round 2 (2026-10-22): the merged module after lane C's C11 review above
// (listUnstartedReadmissions) joined the integration branch's module. migrate() is byte-identical.
// Side-by-side Phase 2, S6 (2026-10-22, spec §13): readFrozenHead returns registerVersion and RunRepository gains
// readRunRegisterVersion (both cast register_version in SQL). migrate() is byte-identical.
// Side-by-side Phase 2, S9 fix round 1 (2026-10-22, spec §13, ruling R31): isDatabaseFailure and settingsRefusalCode
// (the one rule both settings caches use) moved here beside isDatabasePoolBusy. migrate() is byte-identical.
// synthesis-flag S01 (0126): the reviewed module after it re-exported the synthesis check's erasure module
// (export * from "./synthesis-check-erasure.js", after the publication check's). migrate() is byte-identical.
// synthesis-flag S04 (0128): the reviewed module after it exported the threat-report repository adapter;
// migrate() is byte-identical, and the full module is re-sealed without stripping that export in the audit test.
// synthesis-flag S05 r5: the reviewed module drops retired support repository exports; migrate() is unchanged.
// synthesis-flag integration with origin/dev d78d58b4f (2026-10-26): the merged module of the side-by-side and
// synthesis-flag lines above, pinned once. migrate() is origin/dev's.
// Italy clause approval S01-C1 (2026-10-24, mission italy-clause-approval): the reviewed module after its legal-acceptance
// re-export gained ItalyApprovalAcceptanceRow (migration 0125's row type, one type-only line). migrate() is byte-identical.
// synthesis-flag integration with origin/dev b1005606c (2026-10-28): the merged module of the synthesis-flag and
// Italy-approval lines above, pinned once. migrate() is origin/dev's.
// Row-level security S01, C3 (2026-10-24, 47e673787; PLAN §0.3, DECISIONS D55, D58, D72): the module after it re-exported
// ./account-context.js, createPool gained the crossAccount option and the request-scope routing (the credential sent at
// checkout, release rule v3), wrapClientQueries looked a client's query up per call, and readRoleRotationCounts ran
// inside crossAccount("X24"). migrate() is byte-identical (its 13,111-byte slice, sha256 d1495dbe4bbf…, at ca61cbe00 and
// b6a70bc0c). Re-pinned by BUILD-S01-C10 (Ruling R-15), not by the module's writer; REV(S01) reviews the module.
// Row-level security S01 merged into dev (2026-10-28): the module carries both changes above. migrate() is byte-identical
// (its 13,114-byte slice, sha256 d1495dbe4bbf…, at ca61cbe00, origin/dev b1005606c and the slice head 235bd65df).
// Row-level security S01 merged onto origin/dev 76b76f4ba (2026-10-28): the module carries the synthesis-flag lines and
// row security's lines above. migrate() is byte-identical (its 13,114-byte slice, sha256 d1495dbe4bbf…, at ca61cbe00,
// b1005606c, 76b76f4ba and 20808ee31).
// R22 engine follow-ups (2026-10-29, owner ruling "Backup AI takes the seat"): the reviewed module after
// RunBackupSwitchLifecycleValue's cause admitted CONTENT_REFUSED (a type and its comment only). migrate() is byte-identical.
// Merge of origin/dev 64ef40c21 (row-level security, #226) into the V4 branch (2026-10-30): the module carries both the
// row-security lines and the R22 CONTENT_REFUSED cause above. migrate() is byte-identical.
// Perplexity plan W1-3 (2026-10-30): two export lines for the web evidence and investigation repositories (0132, 0133).
// Dig-model revision W2-8 (2026-10-31): one comment and one export line for the dig model repositories (0134).
// Moderation notice (2026-11-05): one export line for the moderation notice repository (0156).
// migrate() is byte-identical.
// V4 start step Task 20 (2026-11-03): one comment and one export line for the start paths store (0159). migrate() is
// byte-identical (its slice, sha256 d1495dbe4bbf…, as before).
// V4 start step Task 21 (2026-11-03): one comment and one export line for the path results repository (0160). migrate() is byte-identical.
// Merge of origin V4 bbd16f888 (2026-11-04): V4 took 0154, so the two comments above name 0156 and 0157 (the start step's three
// migrations moved up one). Comments only; migrate() is byte-identical.
// Merge of origin V4 5cef1764d (2026-11-04): V4 took 0155 (the owner's two writes on their own answer), so the Task 20 and
// Task 21 comments above now name 0157 and 0158 (the start step's three migrations moved up one again). Comments only;
// migrate() is byte-identical.
// V4 start step Task 53a (2026-11-04): one comment and one export line for the path progress repository (0161). migrate() is byte-identical.
// V4 start step Task 56a (2026-11-05): startRun's carry-on dig (0163: RunCreationPrincipal's carryOn, CARRY_ON_DIG_REFUSALS, the
// content-provision list's new prepare). migrate() is byte-identical (its slice, sha256 d1495dbe4bbf…, as before).
// V4 start step Task 55d (2026-11-05): withOwnRunContentLease (another run's content under a short lease of its own). migrate() is byte-identical.
// Renumber before merging origin V4 16f621dc7 (2026-11-06): V4 took 0156 (the moderation notice), so the start step's eight
// migrations moved up one (0156-0163 → 0157-0164) and the module's comments, like the Task 20, 21, 53a and 56a lines above,
// now name 0158, 0159, 0160 and 0162. Comments only; migrate() is byte-identical (its slice, sha256 d1495dbe4bbf…, as before).
// Merge of origin V4 16f621dc7 (2026-11-06): the module carries V4's moderation-notice export line (0156) and the start
// step's comments above. migrate() is byte-identical (its slice, sha256 d1495dbe4bbf…, as before).
// Renumber before merging origin V4 957e3d9d7 (2026-11-07): V4 took 0157 (the moderation statements), so the start step's eight
// migrations moved up one again (0157-0164 → 0158-0165) and the module's comments, like the Task 20, 21, 53a and 56a lines above,
// now name 0159, 0160, 0161 and 0163. Comments only; migrate() is byte-identical (its slice, sha256 d1495dbe4bbf…, as before).
// Moderation statements (2026-11-06): one export line for the statements of reasons repository (0157); migrate() is byte-identical.
// Merge of origin V4 957e3d9d7 (2026-11-07): the module carries V4's moderation-statements export line (0157) and the start
// step's comments above. migrate() is byte-identical (its slice, sha256 d1495dbe4bbf…, as before).
// Security review F2 (2026-11-04, migration 0171): StartRunInput gained `digRun` and #insertRun sends it to
// core.create_encrypted_run, refusing a legacy asker's dig before any SQL. migrate() is byte-identical (its 13,114-byte
// slice, sha256 d1495dbe4bbf…).
// The security review's step takes the number 0171 ahead of the merge of feat/2026-10-28-v4-initial (2026-11-09): the number
// in the module's comments is all that moved. migrate() is byte-identical.
// The merge of feat/2026-10-28-v4-initial into the security review's branch (2026-11-09): both sides' comments and export lines. migrate() is byte-identical.
// The second merge of feat/2026-10-28-v4-initial into the security review's branch (2026-11-09): both sides' export lines. migrate() is byte-identical.
// The moderation notice repository's export line is gone from that file: nothing constructed the repository.
// migrate() is byte-identical (its 13,114-byte slice, sha256 d1495dbe4bbf…, as before).
// Security fixes run 3 (2026-10, K02 NV-08): the content-provision attestation attests the erasure_reconcile schema by
// OID. migrate() is byte-identical.
// Security fixes run 3, K10 (NV-31, 2026-10-28): the run content lease records its live lease, a bare lease's key load
// runs in its scope, and routeLeaseBodyQueries routes lease-body queries. migrate() is byte-identical.
// Security fixes run 3 (K12, NV-38): migrate() CHANGED. It tries the schema-migrations session lock every 50 ms
// (pg_try_advisory_lock) instead of waiting in a blocking lock statement, so a waiting migrator holds no snapshot
// while an outside-transaction index step builds. The lock controls below follow it.
// Security fixes run 3 merged with origin/dev 64ef40c21 (2026-10-29): the module carries dev's lines above (synthesis-flag,
// Italy approval, row-level security) and the run-3 lines above (NV-08, NV-31, NV-38), pinned once. migrate() is the
// run-3 one (NV-38's try-lock loop; its 13,717-byte slice, sha256 ceb877cc96cb…, as at 6497db330): dev left migrate() as
// at d78d58b4f.
// Same merge, after the renumbering: K02's comment names the security fixes' step by its new number (0131, was 0125).
// migrate() is unchanged.
// Same merge, NV-31 with row security (2026-10-30): each run content lease records the account-context source of its
// checkout, and routeLeaseBodyQueries sends a body statement to a lease's client only while its own source is the
// lease's (a crossAccount frame in a request's lease reaches the target). migrate() is unchanged.
// The security fixes of audit run 3 brought onto the V4 line: the module carries both sides' lines above, and the
// erasure_reconcile attestation's comment names the security fixes' step by its number after the V4 line's steps (0178).
// migrate() is the run-3 one (the migration lock tried every 50 ms; its slice, sha256 ceb877cc96cb…, as on the run-3
// branch): the V4 line left migrate() as it was.
// Threat reports removed (2026-11-19): the module exports the threat-report repository adapter alone, without its row
// types (synthesis-flag S04's line above), since only the retention sweep is left. migrate() is byte-identical.
// The sign-up country read for prices (0192): the module exports the reader of the request's own account's country.
// migrate() is byte-identical.
// Sign in with an emailed code (0200): the module exports the code's two repositories and outsideRequestScope, with which
// a request wakes the code's mail worker as background work. migrate() is byte-identical.
// A new passkey waits (0201): the module exports the emailed confirmation code's three types. migrate() is byte-identical.
// The Owner's AI cost reads (0207): the module exports their repository. migrate() is byte-identical.
// Remember this device (0208): the module exports the remembered device's repository and its three types. migrate() is
// byte-identical.
// A gate re-opened from the Team page (0209): the module exports the re-open door's repository. migrate() is byte-identical.
// The Owner's AI problems read (0234): the module exports its repository. migrate() is byte-identical.
// Reading a problem reply with consent (0235): the module exports its two repositories. migrate() is byte-identical.
// Publishing waits for its checks (0237): the module exports the wait's repository. migrate() is byte-identical.
// Late, not lost (0242): the module exports the late items' repositories. migrate() is byte-identical.
// The key touch unlocks the team tools (0245): the module exports the note's two repositories. migrate() is byte-identical.
// A run content lease given back is never asked again, and late work takes a lease of its own on a late-lease turn (no
// step): the module's lease helpers change. migrate() is byte-identical.
// The help chat's saved conversations (0252): the module exports the conversations' repository. migrate() is byte-identical.
// The Team page's reading of them (0252): the module exports its repository too. migrate() is byte-identical.
// Failed debates and digs, and Reopen (0257): the module exports their repositories. migrate() is byte-identical.
// The failed task's door and the team alarms (0258): the module exports the door's repository and the alarm rows' writer. migrate() is
// byte-identical.
// A private copy's way out (0262): a run may be made with an id its caller chose first (a dig kept on a private copy, whose reservation
// names the run before it exists). migrate() is byte-identical.
// The counts of each minute (0282): the module exports their two repositories. migrate() is byte-identical.
// The team hears of work that waits too long (0298): the module exports its repository. migrate() is byte-identical.
// Make public as a request the site keeps (0296): the module exports the request's repository. migrate() is byte-identical.
const NATIVE_MIGRATE_MODULE_SHA256 = "f8a11fc005f9a805da2a5a8df62a79148e901245d55d3024c207dca7027a6378";
// Side-by-side releases A6 (2026-10-22, spec 2026-10-21 §5): the reviewed per-step transaction module, with its own
// ordered controls (BEGIN, the step's 2 s lock wait, COMMIT, ROLLBACK and the rethrow after it, then the one retried
// SQLSTATE). A6 review (2026-10-22): its doc gained one sentence (a step holds its locks until COMMIT; 2 s bounds each
// wait, not the step), so it is re-sealed; the code is byte-identical.
const NATIVE_MIGRATE_TRANSACTION_SHA256 = "16e9e66b5328f9dcb1ab90e810422bc8ae016ce6cb6fe27e4d5596583fe5326b";
const NATIVE_MIGRATE_TRANSACTION_CONTROLS = [
  'await client.query("BEGIN");', "await client.query(\"SET LOCAL lock_timeout = '2s'\");", 'await client.query("COMMIT");',
  'await client.query("ROLLBACK");', "throw error;", '?.code !== "55P03"'
] as const;
const NATIVE_ONCE_SOURCES = new Set([
  "0104_password_only_reset.sql", "0105_backup_email_verification.sql",
  "0106_known_password_mfa_recovery.sql", "0107_auth_dev_integration.sql"
]);

/**
 * The reviewed migrator's ordered controls alone, on the text (side-by-side §5; A6 review): migrate()'s slice of its
 * module, from its exact signature to the next export, and the per-step transaction module. assertNativeReplayBinding
 * runs it after the two module hashes; tests run it on altered text directly, since any altered byte fails a hash
 * first. Comments, strings and dead code still cannot stand in for a control: the hashes pin the reviewed bytes.
 */
export function auditNativeMigratorControls(migrateSource: string, transactionSource: string): void {
  const refused = (): never => { throw new Error("MIGRATION_NATIVE_AUDIT_BINDING_REFUSED"); };
  const begin = migrateSource.indexOf("export async function migrate(pool: Pool, options: MigrateOptions = {}): Promise<MigrateReport> {");
  const end = migrateSource.indexOf("\nexport ", begin + 1);
  if (begin < 0 || end < 0) refused();
  const native = migrateSource.slice(begin, end);
  // Side-by-side §5 (A6): the session lock, the prologue transaction, one transaction per pending step with its
  // compatibility re-seal, the unlock in `finally` and the release. (A7): the ledger split before the lineage, and the
  // database-ahead acceptance right after the replay. Security fixes run 3 (NV-38): the session lock is tried
  // (pg_try_advisory_lock) until it is held, and a blocking pg_advisory_lock anywhere in the slice is refused.
  const controls = [
    "const plan = await loadMigrationPlan();", "const client = await pool.connect();",
    "SELECT pg_try_advisory_lock(hashtextextended('debateai:schema-migrations', 0)) AS acquired",
    "if (lock.rows[0]?.acquired === true) break;", 'await withMigrationStepTransaction(client, "PROLOGUE"',
    "const { known: applied, extra } = splitLedger(plan, ledger);",
    "const lineage = identifyLineage(plan, applied, resolutions.map", "const appliedSet = new Set(applied);",
    "const resolvedSet = new Set(resolutions.map", "for (const name of plan.manifest.order)",
    "if (appliedSet.has(name) || resolvedSet.has(name)) continue;", "await client.query(plan.sources.get(name)!.sql);",
    "INSERT INTO public.debateai_schema_migration (name, applied_at)", "[name]",
    "await client.query(plan.effectiveCapabilityVerifierSql);", "await applyForward108(client,plan,lineage,",
    "await applyForward110(client,plan,lineage,", "await replayForwardChain(client,plan,", "await assertDatabaseAheadAccepted(client,plan,",
    "for (const step of pending)", "await withMigrationStepTransaction(client, step.name",
    "await applyForwardStep(client,plan,step,", "[compatEvidenceAfterStep,compat.logicalName]", "} finally {",
    "pg_advisory_unlock(hashtextextended('debateai:schema-migrations', 0))", "client.release();"
  ];
  const inOrder = (text: string, ordered: readonly string[]): void => {
    let cursor = 0;
    for (const control of ordered) {
      const at = text.indexOf(control, cursor);
      if (at < 0) refused();
      cursor = at + control.length;
    }
  };
  inOrder(native, controls);
  if (native.includes("pg_advisory_lock(")) refused();
  inOrder(transactionSource, NATIVE_MIGRATE_TRANSACTION_CONTROLS);
}

/** The frozen native recipe owns replay through an atomic, full-name migration ledger. */
function assertNativeReplayBinding(name: string, source: string, { plan, migrateSource, transactionSource }: NativeMigrationReplayContext): void {
  const refused = (): never => { throw new Error("MIGRATION_NATIVE_AUDIT_BINDING_REFUSED"); };
  const bareName = name.slice("migrations/".length);
  const declared = plan.sources.get(bareName);
  if (name !== `migrations/${bareName}` || !NATIVE_ONCE_SOURCES.has(bareName)
    || plan.recipeSha256 !== NATIVE_ONCE_RECIPE_SHA256
    || sha256(migrateSource) !== NATIVE_MIGRATE_MODULE_SHA256
    || sha256(transactionSource) !== NATIVE_MIGRATE_TRANSACTION_SHA256
    || sha256(JSON.stringify(plan.manifest, null, 2) + "\n") !== NATIVE_ONCE_RECIPE_SHA256
    || !plan.manifest.order.includes(bareName) || declared?.sql !== source
    || declared.sha256 !== sha256(source)
    || plan.manifest.sources.find((entry) => entry.name === bareName)?.sha256 !== declared.sha256) refused();
  auditNativeMigratorControls(migrateSource, transactionSource);
  if (bareName === "0107_auth_dev_integration.sql"
    && !/ALTER TABLE identity\.step_up_grant DROP CONSTRAINT step_up_grant_action_check;\s*ALTER TABLE identity\.step_up_grant ADD CONSTRAINT step_up_grant_action_check CHECK \(/.test(source)) refused();
}

export function auditMigrationReplaySafety(name: string, source: string, native?: NativeMigrationReplayContext): readonly string[] {
  const findings: string[] = [];
  const sql = maskSqlComments(source);
  for (const match of sql.matchAll(/\bADD\s+COLUMN\s+(?!IF\s+NOT\s+EXISTS\b)/gi)) {
    findings.push(`${name}:${lineAt(source, match.index)} has bare ADD COLUMN without IF NOT EXISTS`);
  }
  for (const match of sql.matchAll(/\bADD\s+CONSTRAINT\s+([A-Za-z_][\w$]*)/gi)) {
    const constraint = match[1]!;
    if (!constraintHasReplayGuard(sql, match.index, constraint)) {
      findings.push(`${name}:${lineAt(source, match.index)} has unguarded ADD CONSTRAINT ${constraint}`);
    }
  }
  for (const match of sql.matchAll(/\bCREATE\s+FUNCTION\b/gi)) {
    findings.push(`${name}:${lineAt(source, match.index)} has bare CREATE FUNCTION without OR REPLACE`);
  }
  for (const match of sql.matchAll(/\bCREATE\s+(UNIQUE\s+)?INDEX\s+(?!\s*(?:CONCURRENTLY\s+)?IF\s+NOT\s+EXISTS\b)/gi)) {
    const kind = match[1] === undefined ? "CREATE INDEX" : "CREATE UNIQUE INDEX";
    findings.push(`${name}:${lineAt(source, match.index)} has bare ${kind} without IF NOT EXISTS`);
  }
  if (native !== undefined && NATIVE_ONCE_SOURCES.has(name.slice("migrations/".length))) {
    assertNativeReplayBinding(name, source, native);
    // 107 has exactly one classified DROP/ADD site; its other warnings still refuse.
    return name === "migrations/0107_auth_dev_integration.sql"
      ? findings.filter((finding) => !finding.endsWith("has unguarded ADD CONSTRAINT step_up_grant_action_check"))
      : findings.filter((finding) => !/has bare CREATE (?:FUNCTION without OR REPLACE|(?:UNIQUE )?INDEX without IF NOT EXISTS)$/.test(finding));
  }
  return findings;
}

export function auditSurfaceAttachmentLiterals(name: string, source: string): readonly string[] {
  return [...source.matchAll(/attachment:\s*"(?:ATTACHED|UNATTACHED)"\s*,/g)]
    .map((match) => `${name}:${lineAt(source, match.index)} hand-authors s*Surface attachment instead of deriving production reachability`);
}

/**
 * J10(b) — the ONE reconciliation between the source-purity law and the goal.
 *
 * The purity law refuses every exported numeric source literal outside
 * packages/published-arithmetic, because a bare number in source is a policy
 * value that belongs in a register/law carrier. Goal T1 (S1-1) nevertheless
 * ORDERS the 1–5 expansion-depth bound to be declared ONCE as an exported
 * contract constant, which every other surface imports. Both rules are correct;
 * they collide on exactly two names.
 *
 * These two exports ARE the law carrier for that bound, so they are recognized
 * as such — by NAME, in ONE file. This is deliberately not a path prefix and
 * not a package exemption: a third numeric export in this very file still trips
 * the law, and the law is unchanged everywhere else.
 */
const GOAL_RULED_LAW_CARRIERS: ReadonlyMap<string, readonly string[]> = new Map([
  ["packages/contract/src/index.ts", ["EXPANSION_DEPTH_MIN", "EXPANSION_DEPTH_MAX"]],
  // Side-by-side spec 2026-10-21 §5 (plan A, task A8, owner-approved plan): the count of grandfathered migrations is a
  // frozen fact of the tree the N-1 audit pins, not a policy value; by name, in its one file, like the two above.
  ["tools/orphan-audit/src/migration-n1.ts", ["N1_GRANDFATHERED_COUNT"]]
]);

/**
 * The law's numeric arm for one file. A literal may carry digit separators (`30_000`), the house
 * style for large numbers: `\d+` alone stopped at the `_`, so such an export was never seen
 * (.hermes/TOOLING-TRAPS.md, "The source-purity law does not see a NUMERIC SEPARATOR").
 */
export function auditNumericSourceLiteralExports(name: string, source: string): readonly string[] {
  if (name.startsWith("packages/published-arithmetic/")) return [];
  const carriers = GOAL_RULED_LAW_CARRIERS.get(name) ?? [];
  const numericExports = [...source.matchAll(/export\s+const\s+([A-Z][A-Z0-9_]*)\s*=\s*-?\d+(?:_\d+)*(?:\.\d+(?:_\d+)*)?\s*[;\n]/g)]
    .map((match) => match[1]!)
    .filter((exported) => !carriers.includes(exported));
  return numericExports.length > 0 ? [`${name} exports a numeric source literal instead of a register/law carrier`] : [];
}

/** The deployed preview-test module is a finite production budget/config boundary.
 * Only its reviewed direct runtime imports are exceptional; mixed fixture imports still block.
 * Side-by-side addition D14-D16 (owner 2026-10-22): preview-line-up.ts, the env's gate part and the line-up composed back
 * into that module's config shape, is one more reviewed direct caller (it reuses the one env key check there).
 * Perplexity plan 2026-10-30, task W2-1: perplexity-search.ts, the web search adapter, is one more: it reads that module's
 * gate refusal classes to name why a search failed (halted, busy, unsent, not served), never a fixture.
 * person-gates.ts, the guard before the calls that go on from a person's press, is one more: it ends a call it holds back with that module's
 * refusal class, reads its test for a call that never left, and takes each gate's socket from it, never a fixture. */
export function auditProductionFixtureImports(where:string,source:string):readonly string[]{
 const runtimeCaller=where==="packages/providers/src/index.ts"||where==="packages/providers/src/provider-probe.ts"
  ||where==="packages/providers/src/preview-line-up.ts"||where==="packages/providers/src/perplexity-search.ts"
  ||where==="packages/providers/src/person-gates.ts";
 for(const match of source.matchAll(/from\s+["']([^"']+)["']/g)){
  const specifier=match[1]!;
  if(!/(?:tests?|fixtures?)/.test(specifier))continue;
  if(runtimeCaller&&specifier==="./preview-test.js")continue;
  return [`${where} imports a test/fixture module from production code`];
 }
 return [];
}

/**
 * Perplexity plan 2026-10-30, task W1-7: the V4 mock API (tools/v4-mock-api) is a local stand-in for the API that the
 * website is click-tested against on a developer's computer. It is never deployed and holds no engine policy: its
 * switches (port, room, plan) come from the environment of the person who starts it, and its self-check hands the
 * website's proxy the mock's address the way the website itself is started (DIALECTICAL_API_BASE). By name, these two
 * files only; every other rule still applies to them, and the law is unchanged everywhere else.
 */
const LOCAL_MOCK_ENVIRONMENT_READERS: ReadonlySet<string> = new Set(["tools/v4-mock-api/server.ts", "tools/v4-mock-api/check.ts"]);

export async function auditSourceRules(): Promise<{ readonly blocking: readonly string[] }> {
  const blocking: string[] = [];
  const engineFiles = withoutUiSurface([
    ...await sourceFiles(join(root, "packages")),
    ...await sourceFiles(join(root, "apps")),
    ...await sourceFiles(join(root, "tools"))
  ]);
  let gatewayDeclarations = 0;
  for (const path of engineFiles) {
    const source = await readFile(path, "utf8");
    const where = relative(root, path);
    gatewayDeclarations += source.match(/interface\s+ProviderGateway\b/g)?.length ?? 0;
    if (source.includes(["process", "env"].join(".")) && where !== "packages/register/src/runtime-environment.ts"
      && !LOCAL_MOCK_ENVIRONMENT_READERS.has(where)) {
      blocking.push(`${where} reads the process environment outside the register loader`);
    }
    if ((where.startsWith("packages/propagation/") || where.startsWith("packages/battery/decision/")) && /from\s+["'](?:node:|pg|drizzle|@debateai\/db)/.test(source)) {
      blocking.push(`${where} imports an impure dependency`);
    }
    if (where.startsWith("packages/battery/decision/")) {
      for (const imported of source.matchAll(/from\s+["']([^"']+)["']/g)) {
        if (imported[1] !== "@debateai/kernel") {
          blocking.push(`${where} imports ${imported[1]} but battery/decision may import kernel only`);
        }
      }
    }
    if ((where.startsWith("packages/propagation/") || where.startsWith("packages/battery/decision/")) && /\b(?:Date\s*\(|new\s+Date|Math\.random|performance\.now|randomUUID)\b/.test(source)) {
      blocking.push(`${where} reads a clock or randomness inside the pure core`);
    }
    blocking.push(...auditProductionFixtureImports(where,source));
    // \b: a switch STATEMENT, not an identifier ending in "switch" (0123's SQL function core.record_release_switch(...),
    // named in packages/db/src/release-state.ts and the 0123 loader, side-by-side spec 2026-10-21 §6).
    if (/\bswitch\s*\(/.test(source) && (!/default\s*:/.test(source) || !/exhaustive\s*\(/.test(source))) {
      blocking.push(`${where} has a switch without default + exhaustive fall-through`);
    }
    blocking.push(...auditNumericSourceLiteralExports(where, source));
  }
  const reachability = await auditSurfaceReachability();
  blocking.push(...reachability.blocking);
  const auditSource = await readFile(join(root, "tools/orphan-audit/src/index.ts"), "utf8");
  blocking.push(...auditSurfaceAttachmentLiterals("tools/orphan-audit/src/index.ts", auditSource));
  const migrationsDirectory = join(root, "migrations");
  const nativePlan = await loadMigrationPlan();
  const migrateSource = await readFile(join(root, "packages/db/src/index.ts"), "utf8");
  const transactionSource = await readFile(join(root, "packages/db/src/migration-transaction.ts"), "utf8");
  const migrationNames = (await readdir(migrationsDirectory)).filter((entry) => entry.endsWith(".sql")).sort();
  // Side-by-side §5 (A8): each file's N-1 audit knows the functions, tables and views of the files sorted before it and
  // whether its lineage manifest keeps the verifier in force. CI runs this (security.yml, job verify: test:ci-gate).
  const keepsVerifier = await readLineageKeepsVerifier(join(migrationsDirectory, "lineage"));
  const earlierFunctions = new Set<string>();
  const earlierRelations = new Set<string>();
  for (const name of migrationNames) {
    const source = await readFile(join(migrationsDirectory, name), "utf8");
    blocking.push(...auditMigrationReplaySafety(`migrations/${name}`, source, { plan: nativePlan, migrateSource, transactionSource }));
    blocking.push(...auditMigrationN1Compatibility(`migrations/${name}`, source, { earlierFunctions, earlierRelations, keepsVerifier: keepsVerifier.get(name) ?? null }));
    for (const defined of definedFunctionNames(source)) earlierFunctions.add(defined);
    for (const defined of definedRelationNames(source)) earlierRelations.add(defined);
  }
  blocking.push(...auditN1GrandfatheredCount(migrationNames));
  await auditOrphans();
  if (gatewayDeclarations !== 1) blocking.push(`ProviderGateway declaration count is ${gatewayDeclarations}, expected 1`);
  return { blocking };
}

type SurfaceDeclaration = {
  readonly package: string;
  readonly evidence: string;
};

const surfaceReachabilityTargetOverrides: Readonly<Record<string, string>> = Object.freeze({
  "packages/valuation.ValuationRepository": "ValuationRepository.recordOverlay",
  "packages/critique.CritiqueRepository": "CritiqueRepository.recordCritiquePacket",
  "packages/serve.ServeRepository.persist.conditionMarks": "ServeRepository.persist"
});

export function surfaceReachabilityTarget(packageName: string): string {
  const override = surfaceReachabilityTargetOverrides[packageName];
  if (override !== undefined) return override;
  const segments = packageName.split(".");
  const classIndex = segments.findIndex((segment) => /^[A-Z]/.test(segment));
  if (classIndex >= 0 && segments[classIndex + 1] !== undefined) {
    return `${segments[classIndex]}.${segments[classIndex + 1]}`;
  }
  return segments.at(-1)!;
}

function deriveSurfaceRows(
  declarations: readonly SurfaceDeclaration[],
  reachableCallables: ReadonlySet<string>
): readonly (SurfaceDeclaration & { readonly attachment: "ATTACHED" | "UNATTACHED" })[] {
  return declarations.map((declaration) => Object.freeze({
    package: declaration.package,
    attachment: reachableCallables.has(surfaceReachabilityTarget(declaration.package)) ? "ATTACHED" : "UNATTACHED",
    evidence: declaration.evidence
  }));
}

export async function auditOrphans(): Promise<{
  readonly entryPoints: readonly string[];
  readonly neverCalled: readonly { readonly package: string; readonly reason: string }[];
  readonly s04Surface: readonly {
    readonly package: string;
    readonly attachment: "ATTACHED" | "UNATTACHED";
    readonly evidence: string;
  }[];
  readonly s05Surface: readonly {
    readonly package: string;
    readonly attachment: "ATTACHED" | "UNATTACHED";
    readonly evidence: string;
  }[];
  readonly s06Surface: readonly {
    readonly package: string;
    readonly attachment: "ATTACHED" | "UNATTACHED";
    readonly evidence: string;
  }[];
  readonly s07Surface: readonly {
    readonly package: string;
    readonly attachment: "ATTACHED" | "UNATTACHED";
    readonly evidence: string;
  }[];
  readonly s08Surface: readonly {
    readonly package: string;
    readonly attachment: "ATTACHED" | "UNATTACHED";
    readonly evidence: string;
  }[];
  readonly s09Surface: readonly {
    readonly package: string;
    readonly attachment: "ATTACHED" | "UNATTACHED";
    readonly evidence: string;
  }[];
  readonly s10Surface: readonly {
    readonly package: string;
    readonly attachment: "ATTACHED" | "UNATTACHED";
    readonly evidence: string;
  }[];
  readonly s11Surface: readonly {
    readonly package: string;
    readonly attachment: "ATTACHED" | "UNATTACHED";
    readonly evidence: string;
  }[];
  readonly s12Surface: readonly {
    readonly package: string;
    readonly attachment: "ATTACHED" | "UNATTACHED";
    readonly evidence: string;
  }[];
  readonly s13Surface: readonly {
    readonly package: string;
    readonly attachment: "ATTACHED" | "UNATTACHED";
    readonly evidence: string;
  }[];
  readonly deferredGates: readonly {
    readonly fixture: "FX-DEF-01" | "FX-DEF-02";
    readonly status: "NOT_SHIPPED";
    readonly evidence: string;
  }[];
  readonly advisory: readonly { readonly fixture: string; readonly finding: string }[];
}> {
  const reachability = await auditSurfaceReachability();
  if (reachability.blocking.length > 0) {
    throw new Error(`Surface reachability audit failed: ${reachability.blocking.join("; ")}`);
  }
  const reachableCallables = new Set(reachability.reachableCallables);
  const report = {
    entryPoints: [
      "apps/api:POST /v1/asks",
      "apps/api:GET /v1/session",
      "apps/api:GET /v1/runs/:id/events",
      "apps/runner:Hatchet walking-skeleton task",
      // Side-by-side spec §13 (S14): check-version's two halves, operator commands run from a release's own folders.
      "apps/runner:settings:check-runner (check-version, the runner half)",
      "apps/api:settings:check-api (check-version, the API half)",
      // Side-by-side spec §13, §11 (S15): the settings operator (verdict, activate, status, rollback-version, switch-plan).
      "tools/settings-version:settings:verdict|activate|status (the settings operator, cli.ts)",
      "apps/scheduler:job:replay-self-test",
      "apps/scheduler:job:liveness-sweep",
      "apps/scheduler:job:reaper (stub; invocation throws SCAFFOLD_ONLY)",
      "apps/scheduler:job:settlement-watch",
      "acceptance:job:review-catch-up"
    ],
    neverCalled: [
      { package: "packages/kernel.exhaustive", reason: "closed-switch fall-through carrier is present; the S00 runtime path has no switch" },
      { package: "packages/graph.constructEdge", reason: "S02 exposes the pure construction seam, but its current callers are test fixtures; the first production caller belongs to a later graph-construction slice" },
      // T3 / S2-2: runJudgePanel, measureDispersion, applyCorrelatedErrorDiscount
      // and applyDeclaredDisagreement left this list when the runner's judgement
      // path was wired to the panel. They are production-reachable now, and the
      // s04Surface rows below derive that attachment from reachability.
      { package: "packages/judgement.createTypedNonAnswer", reason: "S04 enforces spec section 12.3 at the pure seam; ignorance-ledger production attachment belongs to the serving shell" },
      { package: "packages/serve.projectProvenance", reason: "DR-081 layer projection is pure and test-covered; the S14 enriched provenance read owns its production attachment once V supplies the flip row" },
      { package: "packages/battery/decision.decideSplitClassification", reason: "callers are test fixtures; production SPLIT-loop attachment belongs to a later runner slice." },
      { package: "packages/ledger.LedgerRepository.recordDecision", reason: "callers are test fixtures; production SPLIT-loop attachment belongs to a later runner slice." },
      { package: "packages/graph.GraphWriter.spawnPendingChild", reason: "callers are test fixtures; production SPLIT-loop attachment belongs to a later runner slice." },
      { package: "packages/valuation.resolveDeepeningReentry", reason: "callers are test fixtures; production SPLIT-loop attachment belongs to a later runner slice." },
      { package: "packages/battery/decision.certifyDefeaterCompleteness", reason: "callers are test fixtures; production SPLIT-loop attachment belongs to a later runner slice." },
      { package: "packages/battery/decision.resolveRegeneration", reason: "callers are test fixtures; production SPLIT-loop attachment belongs to a later runner slice." },
      { package: "packages/battery/decision.selectRivalCarver", reason: "callers are test fixtures; production SPLIT-loop attachment belongs to a later runner slice." },
      { package: "packages/budget.compareConvergence", reason: "H8 comparison and typed non-comparison are test-covered; production convergence-loop attachment belongs to its later loop owner." },
      { package: "packages/register.readConvergenceControls", reason: "the ruled H8 register rows are typed and test-covered; production convergence-loop attachment belongs to its later loop owner." },
      { package: "apps/runner.WalkingSkeletonRunner.executeValueOverlay", reason: "the S10 value pipeline is staged behind this method, but no production task or route dispatches it; attachment belongs to the later value-serving composition." },
      { package: "packages/critique.planBlindVerification", reason: "callers are test fixtures; production CROSS-loop attachment belongs to a later runner composition." },
      { package: "packages/critique.computeSymmetryDiff", reason: "callers are test fixtures; production CROSS-loop attachment belongs to a later runner composition." },
      { package: "packages/critique.buildBlindedCritiquePacket", reason: "callers are test fixtures; the FAIR-01 counter leg deliberately records no packet (DR-141(4): a run carrying critique packets refuses at terminal until the Q42 recording migration is ruled); production CROSS-loop attachment follows that ruling." },
      { package: "packages/critique.computeIndependenceReceipt", reason: "callers are test fixtures; the FAIR-01 counter's independence is carried by recorded per-artifact maker lineage; the P18 receipt attaches with the ruled Q42 recording migration." },
      { package: "packages/critique.evaluateMakerAvailability", reason: "callers are test fixtures; production per-run maker reachability belongs to a later CROSS runner composition." },
      { package: "packages/critique.applyCriticUnavailableCap", reason: "callers are test fixtures; production DR-014 serving attachment belongs to a later CROSS runner composition." },
      { package: "packages/critique.deriveObjectionRecords", reason: "callers are test fixtures; production CROSS-loop attachment belongs to a later runner composition." },
      { package: "packages/critique.CritiqueRepository", reason: "callers are test fixtures; production CROSS-loop attachment follows the ruled Q42 recording migration (DR-141(4))." },
      { package: "packages/providers.selectProviderAdapter", reason: "callers are test fixtures; production configured-provider selection belongs to the provider composition slice." },
      { package: "packages/providers.VllmOpenAICompatibleProviderGateway", reason: "compiled adapter is present; production selection awaits the configured-provider register row." },
      { package: "apps/replay", reason: "S00 pins its isolated arithmetic surface; the launch ceremony closes in the deployment tail" }
    ],
    s04Surface: deriveSurfaceRows([
      { package: "packages/judgement.runJudgePanel", evidence: "T3/S2-2: the runner's per-node panel routes every other healthy maker through the P15 producer bulkhead" },
      { package: "packages/judgement.measureDispersion", evidence: "T3/S2-2: the runner measures panel dispersion per node and persists it on the reduced judgement" },
      { package: "packages/judgement.applyCorrelatedErrorDiscount", evidence: "T3/S2-2: the runner discounts repeated provider families before the panel's selection arithmetic" },
      { package: "packages/judgement.applyDeclaredDisagreement", evidence: "T3/S2-2: the runner declares the disagreement decision against the sealed threshold and records the band downgrade" },
      { package: "packages/judgement.createTypedNonAnswer", evidence: "pure spec section 12.3 enforcement only; serving-shell attachment remains later work" },
      { package: "packages/judgement.resolveClaimType", evidence: "Judge.judge calls the shared resolver for code-first then bounded model classification" }
    ], reachableCallables),
    s05Surface: deriveSurfaceRows([
      { package: "packages/serve.validateServeItems", evidence: "S14 execution-ledger digest validates database-derived per-node work state" },
      { package: "packages/serve.sanitizeServeItem", evidence: "S14 execution-ledger digest scrubs every projected work item before the wire" },
      { package: "packages/serve.reconcileServeItems", evidence: "S14 execution-ledger digest reconciles against the current node set" },
      { package: "packages/serve.deriveWorkReadState", evidence: "S14 execution read derives expired claims without writing; the reaper owns transition" },
      { package: "packages/serve.projectProvenance", evidence: "owner: S14 enriched provenance read after VG-02 flip supply" },
      { package: "packages/serve.deriveHonestVerdict", evidence: "ServeRepository.persist derives verdict_state versus verdict_unavailable" },
      { package: "packages/serve.foldServedNumberEvents", evidence: "ServeRepository.readAnswerProjection folds each current or sealed event stream" },
      { package: "packages/serve.deriveAnswerServeState", evidence: "ServeRepository.readAnswerProjection derives current versus sealed serve state" }
    ], reachableCallables),
    s06Surface: deriveSurfaceRows([
      { package: "packages/evidence.freezeQuerySet", evidence: "staged inside EvidenceRepository.recordFrozenQuerySet, but no declared production entry point reaches EvidenceRepository" },
      { package: "packages/evidence.createQueryAmendment", evidence: "staged inside EvidenceRepository.recordQueryAmendment, but no declared production entry point reaches EvidenceRepository" },
      { package: "packages/evidence.assessAdmissibility", evidence: "staged inside EvidenceRepository.recordEvidenceItem, but no declared production entry point reaches EvidenceRepository" },
      { package: "packages/evidence.deriveProvenanceClusterKey", evidence: "staged inside EvidenceRepository.recordEvidenceItem, but no declared production entry point reaches EvidenceRepository" },
      { package: "packages/evidence.evaluateFreshness", evidence: "staged inside EvidenceRepository.readFreshness, but no declared production entry point reaches EvidenceRepository" },
      { package: "packages/evidence.createEvidenceBaseScore", evidence: "staged inside EvidenceRepository.recordEvidenceItem, but no declared production entry point reaches EvidenceRepository" },
      { package: "packages/evidence.classifyCitationAttempt", evidence: "staged inside EvidenceRepository.recordCitationAttempt, but no declared production entry point reaches EvidenceRepository" },
      { package: "packages/evidence.evaluateEvidenceGate", evidence: "staged inside EvidenceRepository.recordShadowSuppression, but no declared production entry point reaches EvidenceRepository" },
      { package: "packages/evidence.certifyInstrument", evidence: "staged inside EvidenceRepository.recordInstrumentCertification, but no declared production entry point reaches EvidenceRepository" }
    ], reachableCallables),
    s07Surface: deriveSurfaceRows([
      { package: "packages/battery/decision.decideSplitClassification", evidence: "callers are test fixtures; production SPLIT-loop attachment belongs to a later runner slice." },
      { package: "packages/ledger.LedgerRepository.recordDecision", evidence: "callers are test fixtures; production SPLIT-loop attachment belongs to a later runner slice." },
      { package: "packages/graph.GraphWriter.spawnPendingChild", evidence: "callers are test fixtures; production SPLIT-loop attachment belongs to a later runner slice." },
      { package: "packages/graph.GraphRepository.readNodeLifecycleEvents", evidence: "PostgresAskApplication reaches the live fact projection through battery's SPLIT facade" },
      { package: "packages/db.RunRepository.drainWaitsForCompletion", evidence: "WalkingSkeletonRunner records terminal predicate transitions before serve writes TERMINAL" },
      { package: "packages/valuation.resolveDeepeningReentry", evidence: "callers are test fixtures; production SPLIT-loop attachment belongs to a later runner slice." }
    ], reachableCallables),
    s08Surface: deriveSurfaceRows([
      { package: "packages/critique.assertMakerAdmission", evidence: "PostgresAskApplication refuses standard-or-above admission before run creation" },
      { package: "packages/critique.readDeploymentMakerCapability", evidence: "API composition root validates the register-backed provider set at launch and reads it again on admission" },
      { package: "packages/critique.planBlindVerification", evidence: "callers are test fixtures; production CROSS-loop attachment belongs to a later runner composition." },
      { package: "packages/critique.computeSymmetryDiff", evidence: "callers are test fixtures; production CROSS-loop attachment belongs to a later runner composition." },
      { package: "packages/critique.buildBlindedCritiquePacket", evidence: "callers are test fixtures; the FAIR-01 counter records no packet under DR-141(4)'s Q42 refusal law." },
      { package: "packages/critique.computeIndependenceReceipt", evidence: "callers are test fixtures; FAIR-01 independence is carried by recorded per-artifact maker lineage." },
      { package: "packages/critique.evaluateMakerAvailability", evidence: "callers are test fixtures; production per-run reachability belongs to a later CROSS runner composition." },
      { package: "packages/critique.applyCriticUnavailableCap", evidence: "callers are test fixtures; production DR-014 serving attachment belongs to a later CROSS runner composition." },
      { package: "packages/critique.deriveObjectionRecords", evidence: "callers are test fixtures; production CROSS-loop attachment belongs to a later runner composition." },
      { package: "packages/critique.CritiqueRepository", evidence: "callers are test fixtures; production CROSS-loop attachment follows the ruled Q42 recording migration." }
    ], reachableCallables),
    s09Surface: deriveSurfaceRows([
      { package: "packages/budget.decideBudgetPressure", evidence: "WalkingSkeletonRunner evaluates the pinned run basis before and after the serve model calls" },
      { package: "packages/budget.BudgetRepository.countRunModelAttempts", evidence: "runner and provider gateway fold MODEL_CALL facts from ledger.ledger_entry" },
      { package: "packages/register.resolveEffectiveRiskTier", evidence: "API composition resolves parent then run then deployment and only records a policy source when it raises" },
      { package: "packages/register.computeStructuralCeilingBasis", evidence: "API composition computes the run-total tripwire from exported engine facts and register-supplied bounds" },
      { package: "packages/serve.createEnvelopeExhaustedResult", evidence: "WalkingSkeletonRunner converts envelope exhaustion to components-only without a DEFECT mark" },
      { package: "packages/serve.ServeRepository.persist.conditionMarks", evidence: "typed S09 marks are inserted with non-empty affected-node links and projected by node inspection" },
      { package: "packages/budget.compareConvergence", evidence: "pure H8 comparison is test-covered; production convergence-loop attachment belongs to its later loop owner" },
      { package: "packages/register.readConvergenceControls", evidence: "typed mandatory readers are test-covered; no production convergence loop consumes them yet" }
    ], reachableCallables),
    s10Surface: deriveSurfaceRows([
      { package: "packages/valuation.buildValueOverlay", evidence: "pure overlay is test-covered and staged behind undispatched executeValueOverlay; production attachment belongs to a later value-serving composition" },
      { package: "packages/valuation.ValuationRepository", evidence: "repository methods are integration-tested but called only by undispatched executeValueOverlay; production attachment belongs to a later value-serving composition" },
      { package: "packages/valuation.serveMixedAnswer", evidence: "typed dual answer is test-covered but called only by undispatched executeValueOverlay; production attachment belongs to a later value-serving composition" }
    ], reachableCallables),
    s11Surface: deriveSurfaceRows([
      { package: "packages/liveness.LivenessRepository.recordQuery", evidence: "PostgresAskApplication records matching-question activity and revives archived graphs before accepting the next query" },
      { package: "packages/liveness.LivenessRepository.recordTriggerFired", evidence: "scheduler sweep detects recorded provider model-version transitions and appends the trigger, state, and stream events" },
      { package: "packages/liveness.LivenessRepository.detectProviderModelVersionTriggers", evidence: "scheduler sweep reads raw-artifact history and fires only real recorded model-version transitions" },
      { package: "packages/liveness.LivenessRepository.sweep", evidence: "scheduler liveness-sweep resolves the register policy and archives eligible graphs" },
      { package: "packages/liveness.foldStaleness", evidence: "ServeRepository derives current answer and node staleness on every read" },
      { package: "packages/liveness.planAffectedReassessment", evidence: "pure child-to-parent affected-set planner; watched-trigger execution owns its later model gateway composition" },
      { package: "packages/liveness.propagateAffectedNodes", evidence: "purely orchestrated callback seam is test-covered; watched-trigger execution owns its later model gateway composition" },
      { package: "packages/register.readLivenessPolicy", evidence: "scheduler refuses a liveness sweep without the versioned class member and provenance" }
    ], reachableCallables),
    s12Surface: deriveSurfaceRows([
      { package: "packages/settlement.deriveScorecardCell", evidence: "SettlementRepository folds accepted immutable outcomes into a frozen derivation" },
      { package: "packages/settlement.SettlementRepository.settle", evidence: "the separate scheduler settlement-watch dispatches resolver outcome envelopes into the repository" },
      { package: "apps/scheduler.runSettlementWatch", evidence: "the scheduler CLI publishes settlement-watch as an independently credentialed third job" }
    ], reachableCallables),
    s13Surface: deriveSurfaceRows([
      { package: "packages/memory.matchQuestionKeys", evidence: "MemoryRepository applies the ruled precision ladder to frozen keys" },
      { package: "packages/memory.MemoryRepository.recordQuestionAndMatch", evidence: "the API records and evaluates the per-asker question key after run creation" },
      { package: "packages/memory.MemoryRepository.readDisclosure", evidence: "the runner reads only persisted link, candidate, and pinned-pull facts into the serve bundle" },
      { package: "packages/memory.validateMemorySentence", evidence: "the runner validates the typed disclosure sentence before adding its reserved composition segment" },
      { package: "packages/memory.MemoryRepository.unlinkForAnswer", evidence: "the asker-owned unlink endpoint appends an UNLINKED event" },
      { package: "packages/memory.MemoryRepository.observeAnswerContradiction", evidence: "the runner compares served verdict facts and wakes the prior answer through a typed revision trigger" }
    ], reachableCallables),
    deferredGates: [
      { fixture: "FX-DEF-01", status: "NOT_SHIPPED", evidence: "citation routes ship; no citation hard-kill predicate, switch, enable key, or kill column exists" },
      { fixture: "FX-DEF-02", status: "NOT_SHIPPED", evidence: "UNCOVERED-SCOPE remains diagnostic-only; no coverage_passed field or serving gate exists" }
    ],
    advisory: [
      { fixture: "FX-ORPH-03", finding: "register-key reader audit is wired as advisory" },
      { fixture: "FX-ORPH-06", finding: "dead-cost indictment lane is wired as advisory" }
    ]
  } as const;
  const allSurfaceRows = [
    ...report.s04Surface,
    ...report.s05Surface,
    ...report.s06Surface,
    ...report.s07Surface,
    ...report.s08Surface,
    ...report.s09Surface,
    ...report.s10Surface,
    ...report.s11Surface,
    ...report.s12Surface,
    ...report.s13Surface
  ];
  const declaredCallables = new Set(reachability.declaredCallables);
  const missingTargets = allSurfaceRows
    .map((row) => surfaceReachabilityTarget(row.package))
    .filter((target) => !declaredCallables.has(target));
  if (missingTargets.length > 0) {
    throw new Error(`Surface reachability target has no production declaration: ${[...new Set(missingTargets)].join(", ")}`);
  }
  const reportDirectory = join(root, "reports");
  await mkdir(reportDirectory, { recursive: true });
  await writeFile(join(reportDirectory, "orphan-audit.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
  return report;
}

export const auditRootName = basename(dirname(root));
