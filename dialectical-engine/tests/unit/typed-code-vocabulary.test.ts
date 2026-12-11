// tests/unit/typed-code-vocabulary.test.ts
// A failure says what and where (0254): the runner stores a typed error's code (core.work_item.terminal_reason, core.run_failure, the
// failure's journal line) only when it is on its runtime list (apps/runner/src/recorded-codes.ts); any other code is stored as
// UNRECOGNIZED_DOMAIN_ERROR, with a loud line naming the code's length and where it was thrown, never the code. So a code built from data
// (a token, an SQL fragment, a digest) is never stored, and this sweep keeps the list whole: every code the tree can throw under
// apps/runner/src, apps/api/src and packages/ must be on it. A site whose code the sweep cannot read is declared below with its codes,
// or with the constant sets of its own file it draws them from; a site neither read nor declared fails the test, never skipped.
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { TypedDomainError } from "@debateai/kernel";
import { RUN_PATH_SET_REFUSALS, RUN_STOPS_NOT_OURS } from "@debateai/battery";
import { RECORDED_CODES } from "../../apps/runner/src/recorded-codes.js";
import { runFailureFactsOf, runnerFailureCodeOf, runnerTerminalFailureReason, unlistedCodeLineOf } from "../../apps/runner/src/index.js";
import { markFailureCall, markFailureStep } from "../../apps/runner/src/failure-site.js";
import { sweepTypedCodes, type DeclaredSite } from "../support/typed-code-sweep.js";
import { DECLARED_CODE_SITES as DECLARED } from "../support/typed-code-sites.js";

const ROOTS = ["apps/runner/src", "apps/api/src", "packages"] as const;

async function knownAlphabet(): Promise<readonly string[]> {
  const source = await readFile("apps/runner/src/index.ts", "utf8");
  const declaration = source.slice(source.indexOf("const KNOWN_DOMAIN_CODES"));
  return [...declaration.slice(declaration.indexOf("["), declaration.indexOf("]);")).matchAll(/"([A-Z][A-Z0-9_]*)"/gu)].map((match) => match[1]!);
}

describe("every typed code the tree can throw is on the runner's runtime list (0254)", () => {
  it("each site is read or declared, none is left unresolved, and every code it can throw is on the list", async () => {
    const sweep = await sweepTypedCodes(ROOTS, DECLARED);
    // The sweep must find the sites, or it is a test that cannot fail.
    expect(sweep.sites).toBeGreaterThanOrEqual(1100);
    expect(sweep.unresolved).toEqual([]);
    expect(sweep.stale).toEqual([]);
    const missing = [...sweep.codes].filter(([code]) => !RECORDED_CODES.has(code)).map(([code, file]) => `${file}: ${code}`);
    expect(missing).toEqual([]);
    // Today's failure, thrown through a named constant, is among them.
    expect(sweep.codes.get("PROVIDER_PAGE_TEXT_UNPLACED")).toBe("packages/providers/src/sent-form.ts");
    // A name two files give two values (provider-probe.ts keeps a private PREVIEW_GATE_UNREACHABLE of another value) is read in the
    // throwing file's own scope, then where it imports it from.
    expect(sweep.byFile.get("packages/providers/src/preview-remaining.ts")?.has("PREVIEW_GATE_UNREACHABLE")).toBe(true);
    expect(sweep.byFile.get("packages/providers/src/preview-gate-state.ts")?.has("PREVIEW_GATE_UNREACHABLE")).toBe(true);
    expect(RECORDED_CODES.has("PREVIEW_GATE_UNREACHABLE")).toBe(true);
  }, 120_000);

  it("the list holds the whole diagnostic alphabet, only code-shaped names, and nothing that no site throws", async () => {
    for (const code of await knownAlphabet()) expect(RECORDED_CODES.has(code), code).toBe(true);
    for (const code of RECORDED_CODES) expect(code, code).toMatch(/^[A-Z][A-Z0-9_]{0,63}$/u);
    const sweep = await sweepTypedCodes(ROOTS, DECLARED);
    const known = new Set(await knownAlphabet());
    // A stop Continue reads as final (RUN_STOPS_NOT_OURS, RUN_PATH_SET_REFUSALS) stays on the list after its last throw is gone: an
    // older debate's stored reason still names it, and the next test keeps every such stop listed. Each one is named here, so a stop
    // that stops being thrown is a decision, never a silent exception.
    const stops = new Set([...RUN_STOPS_NOT_OURS, ...RUN_PATH_SET_REFUSALS]);
    const unthrown = [...RECORDED_CODES].filter((code) => !sweep.codes.has(code) && !known.has(code));
    expect(unthrown.filter((code) => !stops.has(code))).toEqual([]);
    // A menu the start step's contract refuses gives way to the one-path debate now (apps/runner paths-run.ts runBuiltMenu): nothing
    // throws START_MENU_INVALID any more, and a debate that failed on it before keeps it as its reason.
    expect(unthrown.filter((code) => stops.has(code))).toEqual(["START_MENU_INVALID"]);
  }, 120_000);

  it("every stop that is not ours and every refusal of a path debate's stored set is on the list, so the reason keeps its own code", () => {
    // Off the list such a stop would be stored as the catch-all: the runner would still not retry it, but Continue (run-continue.ts
    // stopIsOurs) would read the catch-all and offer to continue a debate that stopped at a money limit.
    const stops = [...RUN_STOPS_NOT_OURS, ...RUN_PATH_SET_REFUSALS];
    expect(stops.length).toBeGreaterThanOrEqual(11);
    expect(stops.filter((code) => !RECORDED_CODES.has(code))).toEqual([]);
    for (const code of stops) expect(runnerTerminalFailureReason(new TypedDomainError(code, "x")), code).toBe(`RUNNER_EXECUTION_FAILED:${code}`);
  });

  it("a listed code is stored as it is; an unlisted one, however code-shaped, is the catch-all, its line naming only its length and its throw", () => {
    expect(runnerTerminalFailureReason(new TypedDomainError("PROVIDER_PAGE_TEXT_UNPLACED", "x"))).toBe("RUNNER_EXECUTION_FAILED:PROVIDER_PAGE_TEXT_UNPLACED");
    const dispatch = { runId: "11111111-1111-4111-8111-111111111111", workItemId: "22222222-2222-4222-8222-222222222222" } as const;
    for (const code of ["AKIAIOSFODNN7EXAMPLE", "SELECT_PASSWORD_HASH_FROM_IDENTITY_USER", "DEADBEEFCAFEBABE0123456789ABCDEF", "DIAG_REVIEW_SENTINEL", "A1"]) {
      // Thrown in our program on a known call, in a known step: the line names those, as the failure's DEBATEAI_RUN_FAILURE line does.
      const error = new TypedDomainError(code, "x");
      error.stack = `TypedDomainError: x\n    at unplaced (/srv/app/packages/providers/src/sent-form.ts:54:11)\n`
        + "    at Object.call (/srv/app/apps/runner/src/index.ts:15775:9)\n    at run (/srv/app/node_modules/vitest/dist/index.js:1:1)";
      markFailureCall(error, "JUDGE");
      markFailureStep(error, { step: "ARGUING", pathRef: "b1" });
      expect(runnerFailureCodeOf(error), code).toBe("UNRECOGNIZED_DOMAIN_ERROR");
      const facts = runFailureFactsOf(error);
      const line = unlistedCodeLineOf(error, dispatch, facts);
      expect(line, code).toEqual({ kind: "DEBATEAI_UNLISTED_CODE", runId: dispatch.runId, workItemId: dispatch.workItemId, length: code.length,
        step: "ARGUING", pathRef: "b1", callSiteKey: "JUDGE",
        place: ["packages/providers/src/sent-form.ts:54 unplaced", "apps/runner/src/index.ts:15775 Object.call"] });
      expect([line?.["step"], line?.["pathRef"], line?.["callSiteKey"], line?.["place"]]).toEqual([facts.step, facts.pathRef, facts.callSiteKey, facts.place]);
      // Nothing of the code but its length: not the code, not a digest of it.
      expect(JSON.stringify(line)).not.toContain(code);
      expect(Object.keys(line ?? {}).sort()).toEqual(["callSiteKey", "kind", "length", "pathRef", "place", "runId", "step", "workItemId"]);
    }
    const listed = new TypedDomainError("PROVIDER_PAGE_TEXT_UNPLACED", "x");
    expect(unlistedCodeLineOf(listed, dispatch, runFailureFactsOf(listed))).toBeNull();
    const untyped = new Error("not typed");
    expect(unlistedCodeLineOf(untyped, dispatch, runFailureFactsOf(untyped))).toBeNull();
  });
});

/** Runs the sweep over made-up files written to a fresh folder, and removes the folder after. */
async function sweepOf(files: Readonly<Record<string, string>>, declared: (root: string) => readonly DeclaredSite[] = () => []):
  Promise<Readonly<{ root: string; sweep: Awaited<ReturnType<typeof sweepTypedCodes>> }>> {
  const root = await mkdtemp(join(tmpdir(), "typed-code-sweep-"));
  try {
    for (const [name, body] of Object.entries(files)) {
      await mkdir(dirname(join(root, name)), { recursive: true });
      await writeFile(join(root, name), body);
    }
    return { root, sweep: await sweepTypedCodes([root], declared(root)) };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

describe("the sweep reads a constant where the throwing file reads it (made-up files)", () => {
  it("one name with two values in two files: each throw takes its own file's value, or the value of the file it imports from", async () => {
    const kernel = "import { TypedDomainError } from \"@made/kernel\";\n";
    const { root, sweep } = await sweepOf({
      "a.ts": `${kernel}export const SAME_NAME = "VALUE_OF_A";\nexport function a(): never { throw new TypedDomainError(SAME_NAME, "a"); }\n`,
      "b.ts": `${kernel}export const SAME_NAME = "VALUE_OF_B";\nexport function b(): never { throw new TypedDomainError(SAME_NAME, "b"); }\n`,
      "c.ts": `${kernel}import { SAME_NAME } from "./a.js";\nexport function c(): never { throw new TypedDomainError(SAME_NAME, "c"); }\n`,
      "d.ts": `${kernel}import { SAME_NAME as FROM_B } from "./b.js";\nexport function d(): never { throw new TypedDomainError(FROM_B, "d"); }\n`,
      "e.ts": `${kernel}export { SAME_NAME } from "./a.js";\n`,
      "f.ts": `${kernel}import { SAME_NAME } from "./e.js";\nexport function f(): never { throw new TypedDomainError(SAME_NAME, "f"); }\n`,
      "pkg/package.json": JSON.stringify({ name: "@made/pkg", exports: { ".": "./src/index.ts" } }),
      "pkg/src/index.ts": "export * from \"../../b.js\";\n",
      "g.ts": `${kernel}import { SAME_NAME } from "@made/pkg";\nexport function g(): never { throw new TypedDomainError(SAME_NAME, "g"); }\n`
    });
    expect(sweep.unresolved).toEqual([]);
    const thrown = (name: string): string[] => [...sweep.byFile.get(join(root, name)) ?? []];
    expect(thrown("a.ts")).toEqual(["VALUE_OF_A"]);
    expect(thrown("b.ts")).toEqual(["VALUE_OF_B"]);
    expect(thrown("c.ts")).toEqual(["VALUE_OF_A"]);
    expect(thrown("d.ts")).toEqual(["VALUE_OF_B"]);
    expect(thrown("f.ts")).toEqual(["VALUE_OF_A"]);
    expect(thrown("g.ts")).toEqual(["VALUE_OF_B"]);
    expect(sweep.sites).toBe(6);
  });

  it("a name the throwing file neither declares nor imports, or declares twice with two values, is unresolved, never taken from elsewhere", async () => {
    const kernel = "import { TypedDomainError } from \"@made/kernel\";\n";
    const { root, sweep } = await sweepOf({
      "a.ts": `${kernel}export const ONLY_IN_A = "VALUE_OF_A";\n`,
      "b.ts": `${kernel}export function b(): never { throw new TypedDomainError(ONLY_IN_A, "b"); }\n`,
      "c.ts": `${kernel}import { ONLY_IN_A } from "./nowhere.js";\nexport function c(): never { throw new TypedDomainError(ONLY_IN_A, "c"); }\n`,
      "d.ts": `${kernel}function one(): never { const TWICE = "FIRST"; throw new TypedDomainError(TWICE, "one"); }\n`
        + "function two(): never { const TWICE = \"SECOND\"; throw new TypedDomainError(TWICE, \"two\"); }\nexport { one, two };\n"
    });
    expect(sweep.unresolved).toEqual([
      `${join(root, "b.ts")}: new TypedDomainError(ONLY_IN_A) is neither resolved nor declared`,
      `${join(root, "c.ts")}: new TypedDomainError(ONLY_IN_A) is neither resolved nor declared`,
      `${join(root, "d.ts")}: new TypedDomainError(TWICE) is neither resolved nor declared`,
      `${join(root, "d.ts")}: new TypedDomainError(TWICE) is neither resolved nor declared`
    ]);
    expect(sweep.codes.size).toBe(0);
  });
});

describe("a site the sweep cannot follow is reported unless declared, never counted as read (made-up files)", () => {
  const kernel = "import { TypedDomainError } from \"@made/kernel\";\n";
  const fail = "(code: string): never { throw new TypedDomainError(code, \"x\"); }\n";

  it("a helper that throws its parameter: followed to its calls in the file, unless exported, a public method, or named as a value", async () => {
    const { root, sweep } = await sweepOf({
      "a-exported.ts": `${kernel}export function fail${fail}`,
      "b-caller.ts": "import { fail } from \"./a-exported.js\";\nexport function b(): never { return fail(\"NEW_CROSS_FILE_CODE\"); }\n",
      "c-value.ts": `${kernel}function fail${fail}export function c(codes: readonly string[]): void { codes.map(fail); fail("SEEN_IN_C"); }\n`,
      "d-listed.ts": `${kernel}function fail${fail}export { fail };\n`,
      "e-method.ts": `${kernel}export class E {\n  fail${fail}}\n`,
      "f-private.ts": `${kernel}export class F {\n  #fail${fail}  run(): never { return this.#fail("SEEN_IN_F"); }\n}\n`,
      "g-local.ts": `${kernel}const fail = ${fail.replace("{", "=> {")}export function g(where: string, code = "DEFAULT_IN_G"): never {\n`
        + "  throw new TypedDomainError(code, where);\n}\nexport function h(): never { return fail(\"SEEN_IN_G\"); }\n"
        + "export function i(): never { return g(\"here\"); }\n"
    });
    const at = (name: string): string => join(root, name);
    expect(sweep.unresolved).toEqual([
      `${at("a-exported.ts")}: fail throws its parameter code and is exported; declare the site with the codes its callers pass`,
      `${at("c-value.ts")}: fail throws its parameter code and is named as a value (passed on, stored or bound); declare the site with the codes its callers pass`,
      `${at("d-listed.ts")}: fail throws its parameter code and is exported; declare the site with the codes its callers pass`,
      `${at("e-method.ts")}: fail throws its parameter code and is a method other files may call; declare the site with the codes its callers pass`,
      `${at("g-local.ts")}: g throws its parameter code and is exported; declare the site with the codes its callers pass`
    ]);
    expect(sweep.codes.has("NEW_CROSS_FILE_CODE")).toBe(false);
    expect(sweep.codes.has("SEEN_IN_C")).toBe(false);
    expect([...sweep.byFile.get(at("f-private.ts")) ?? []]).toEqual(["SEEN_IN_F"]);
    expect([...sweep.byFile.get(at("g-local.ts")) ?? []]).toEqual(["SEEN_IN_G"]);
  });

  it("a declared helper site counts as read with its declared codes; a call that spreads its arguments, or leaves the code to its default, is read", async () => {
    const { root, sweep } = await sweepOf({
      "a-exported.ts": `${kernel}export function fail${fail}`,
      "b-caller.ts": "import { fail } from \"./a-exported.js\";\nexport function b(): never { return fail(\"NEW_CROSS_FILE_CODE\"); }\n",
      "c-spread.ts": `${kernel}function fail(where: string, code = "DEFAULT_IN_C"): never { throw new TypedDomainError(code, where); }\n`
        + "export function c(args: [string, string]): void { fail(\"here\"); fail(...args); }\n"
    }, (root) => [{ file: join(root, "a-exported.ts"), expr: "code", count: 1, codes: ["NEW_CROSS_FILE_CODE"] }]);
    expect(sweep.stale).toEqual([]);
    expect(sweep.unresolved).toEqual([`${join(root, "c-spread.ts")}: fail(…) spreads its arguments, so the code it passes cannot be read`]);
    expect(sweep.byFile.get(join(root, "a-exported.ts"))?.has("NEW_CROSS_FILE_CODE")).toBe(true);
    expect([...sweep.byFile.get(join(root, "c-spread.ts")) ?? []]).toEqual(["DEFAULT_IN_C"]);
  });

  it("a subclass of a subclass is reported unless declared as `class X extends Y`; a declaration that no longer matches is stale", async () => {
    const files = {
      "mid.ts": `${kernel}export class Mid extends TypedDomainError {\n  constructor(code: string) { super(code, "mid"); }\n}\n`,
      "deep.ts": "import { Mid } from \"./mid.js\";\nexport class Deep extends Mid {\n  constructor() { super(\"DEEP_CODE\"); }\n}\n"
        + "export class Deeper extends Deep {}\nexport function boom(): never { throw new Deep(); }\n"
    };
    const plain = await sweepOf(files);
    expect(plain.sweep.unresolved).toEqual([
      `${join(plain.root, "deep.ts")}: class Deep extends Mid, a subclass of a subclass of TypedDomainError, is neither read nor declared`,
      `${join(plain.root, "deep.ts")}: class Deeper extends Deep, a subclass of a subclass of TypedDomainError, is neither read nor declared`
    ]);
    expect(plain.sweep.codes.has("DEEP_CODE")).toBe(false);
    const declared = await sweepOf(files, (root) => [
      { file: join(root, "deep.ts"), expr: "class Deep extends Mid", count: 1, codes: ["DEEP_CODE"] },
      { file: join(root, "deep.ts"), expr: "class Deeper extends Deep", count: 1, codes: ["DEEP_CODE"] },
      { file: join(root, "deep.ts"), expr: "class Gone extends Mid", count: 1, codes: ["GONE_CODE"] }
    ]);
    expect(declared.sweep.unresolved).toEqual([]);
    expect(declared.sweep.codes.get("DEEP_CODE")).toBe(join(declared.root, "deep.ts"));
    expect(declared.sweep.stale).toEqual([`${join(declared.root, "deep.ts")}: class Gone extends Mid declared 1, found 0`]);
  });

  it("a subclass that hands super() a code it cannot read is reported unless declared as `class X extends TypedDomainError`", async () => {
    const files = {
      "kept.ts": `${kernel}export class Kept extends TypedDomainError {\n  constructor(readonly refusal: TypedDomainError) { super(refusal.code, "kept"); }\n}\n`
        + "export function keep(error: TypedDomainError): never { throw new Kept(error); }\n"
    };
    const plain = await sweepOf(files);
    expect(plain.sweep.unresolved).toEqual([`${join(plain.root, "kept.ts")}: Kept hands super() refusal.code`]);
    expect(plain.sweep.codes.size).toBe(0);
    const declared = await sweepOf(files, (root) => [
      { file: join(root, "kept.ts"), expr: "class Kept extends TypedDomainError", count: 1, codes: ["KEPT_CODE"] },
      { file: join(root, "kept.ts"), expr: "class Gone extends TypedDomainError", count: 1, codes: ["GONE_CODE"] }
    ]);
    expect(declared.sweep.unresolved).toEqual([]);
    expect(declared.sweep.codes.get("KEPT_CODE")).toBe(join(declared.root, "kept.ts"));
    expect(declared.sweep.stale).toEqual([`${join(declared.root, "kept.ts")}: class Gone extends TypedDomainError declared 1, found 0`]);
  });

  it("the error class, or a subclass, under another name is reported: an aliased import or export, a constant, a namespace", async () => {
    const { root, sweep } = await sweepOf({
      "a.ts": "import { TypedDomainError as Oops } from \"@made/kernel\";\nexport function a(): never { throw new Oops(\"HIDDEN_IN_A\", \"x\"); }\n",
      "b.ts": `${kernel}const Oops = TypedDomainError;\nexport function b(): never { throw new Oops("HIDDEN_IN_B", "x"); }\n`,
      "c.ts": "import * as kernel from \"@made/kernel\";\nexport function c(): never { throw new kernel.TypedDomainError(\"HIDDEN_IN_C\", \"x\"); }\n",
      "d.ts": `${kernel}export class Mine extends TypedDomainError {}\n`,
      "e.ts": "export { Mine as Yours } from \"./d.js\";\n"
    });
    expect(sweep.unresolved).toEqual([
      `${join(root, "a.ts")}: TypedDomainError is named Oops here; the sweep reads the class by its own name only`,
      `${join(root, "b.ts")}: TypedDomainError is named Oops here; the sweep reads the class by its own name only`,
      `${join(root, "c.ts")}: new ….TypedDomainError(…) through a namespace; the sweep reads the class by its own name only`,
      `${join(root, "e.ts")}: Mine is named Yours here; the sweep reads the class by its own name only`
    ]);
    expect([...sweep.codes.keys()].filter((code) => code.startsWith("HIDDEN"))).toEqual([]);
  });
});
