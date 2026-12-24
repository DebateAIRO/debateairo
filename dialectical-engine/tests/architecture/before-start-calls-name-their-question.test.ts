/**
 * Every paid call before Start names the question or the dig box it was made for. A call that names none stays counted when the site stops the
 * debate it was made for, and nothing on the page shows it. Three things hold that together:
 *  · the types: the charge's entry and every reader that makes such a call require `tryRef`, a try or null, so a call that leaves it out does
 *    not compile (the directives below fail the typecheck if one of them is made optional again);
 *  · the lists here, read from the source, of every place that says a `tryRef`, of every caller made for one, and of every use of the two
 *    writers: a new one, or one whose try comes from somewhere else, changes them and is looked at;
 *  · the requests: every form of every request that asks for such a call carries the page's id, or the signed check that carries it on;
 *  · no place says null itself: only a page that named no question does, through the one function that keys the page's id.
 * Parsed with the TypeScript AST, so a comment or a string that names one does not count, and whatever a reader is called makes no difference.
 */
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript-classic";
import { expect, it } from "vitest";
import * as contract from "@debateai/contract";
import { OWNER_SPEND_SOURCES, recordLanguageCheckSpend, recordQuestionCheckSpend, type AskClarifyChargeEntry, type PreStartChargeEntry, type QuestionCheckSpendEntry } from "@debateai/budget";
import type { AskClarifyPort } from "../../apps/api/src/ask-clarify.js";
import { createCheckCharges, type CheckCharges } from "../../apps/api/src/check-charge.js";
import type { DigBriefPort } from "../../apps/api/src/dig-brief.js";
import type { StartCharges } from "../../apps/api/src/start-step/charge.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
/** The path lists' callers take the try by its place, not by its name: which argument it is. */
const CALLERS: Readonly<Record<string, number>> = { callerOf: 3, callerFor: 0 };
/** The writers of a person's charge before Start. */
const WRITERS = new Set(["recordAskClarifyCharge", "recordPreStartCharge"]);

async function sources(folder: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist") continue;
    const path = join(folder, entry.name);
    if (entry.isDirectory()) found.push(...await sources(path));
    else if (/\.ts$/u.test(entry.name) && !/\.(?:test|d)\.ts$/u.test(entry.name)) found.push(path);
  }
  return found.sort();
}
const files = (await Promise.all(["apps/api/src", "apps/runner/src"].map((folder) => sources(join(ROOT, folder))))).flat();
const parsed = await Promise.all(files.map(async (path) => ({ file: relative(ROOT, path), source: ts.createSourceFile(path, await readFile(path, "utf8"), ts.ScriptTarget.Latest, true) })));
const words = (node: ts.Node, source: ts.SourceFile): string => node.getText(source).replace(/\s+/gu, " ");
const nameOf = (callee: ts.Expression): string => ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : "";
type Said = Readonly<{ place: string; value: string }>;
function said(): Readonly<{ named: Said[]; callers: Said[]; writers: Said[]; read: Said[] }> {
  const [named, callers, writers, read]: [Said[], Said[], Said[], Said[]] = [[], [], [], []];
  for (const { file, source } of parsed) {
    /** The nearest function or method around a place, by its name. */
    const around = (node: ts.Node): string => {
      for (let up: ts.Node | undefined = node.parent; up !== undefined; up = up.parent) {
        if ((ts.isVariableDeclaration(up) && up.initializer !== undefined && ts.isArrowFunction(up.initializer)) || ts.isFunctionDeclaration(up) || ts.isMethodDeclaration(up)) return up.name === undefined ? "" : words(up.name, source);
      }
      return "";
    };
    const visit = (node: ts.Node): void => {
      if (ts.isShorthandPropertyAssignment(node) && node.name.text === "tryRef") named.push({ place: `${file} ${around(node)}`, value: "tryRef" });
      if (ts.isPropertyAssignment(node) && node.name.getText(source) === "tryRef") named.push({ place: `${file} ${around(node)}`, value: words(node.initializer, source) });
      if (ts.isVariableDeclaration(node) && node.initializer !== undefined && ts.isIdentifier(node.name) && node.name.text === "tryRef" && file === "apps/api/src/start-step/step.ts") {
        read.push({ place: `${file} ${around(node)}`, value: words(node.initializer, source) });
      }
      if (ts.isCallExpression(node)) {
        const name = nameOf(node.expression);
        // The kept questions' callerOf is another function: whose request it is.
        if (Object.hasOwn(CALLERS, name) && file === "apps/api/src/start-step/step.ts") {
          const made = node.arguments[CALLERS[name]!];
          // The transport's callerFor makes the caller itself: it is handed seamFor, where the try is named.
          if (made === undefined || !ts.isObjectLiteralExpression(made)) callers.push({ place: `${file} ${around(node)}`, value: made === undefined ? "NOTHING" : words(made, source) });
        }
        if (WRITERS.has(name)) writers.push({ place: `${file} ${around(node)}`, value: node.arguments[1] === undefined ? "NOTHING" : words(node.arguments[1], source) });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return { named, callers, writers, read };
}

it("every place that says which question or dig box a call is for is one of these, and none says null", () => {
  const { named, callers, writers, read } = said();
  const lines = (of: readonly Said[]): string[] => of.map(({ place, value }) => `${place}: ${value}`);
  expect(lines(named)).toEqual([
    // The two readers of the small AI: what the caller named goes into the charge.
    "apps/api/src/ask-clarify.ts charge: tryRef", "apps/api/src/ask-clarify.ts transport: tryRef",
    // The question check and the language check, at Next, at "Show me the paths" and at Start: by the bill they were given.
    "apps/api/src/check-charge.ts count: tryRef",
    "apps/api/src/dig-brief.ts charge: tryRef", "apps/api/src/dig-brief.ts transport: tryRef",
    // Who paid for a brief, kept beside it for the next box it is given to.
    "apps/api/src/dig-brief.ts readOnce: tryRef",
    // The clarifying questions asked inside a Start ("Just answer it") and Start's own two checks; the questions of a page; a dig's brief.
    "apps/api/src/index.ts askAsOwnerHolding: askedHere", "apps/api/src/index.ts askAsOwnerHolding: askedHere",
    "apps/api/src/index.ts buildApi: tryRefOfId(asker.ownerRef, body.data.before_start_id)",
    "apps/api/src/index.ts buildApi: tryRefOfId(asker.ownerRef, asked.before_start_id)",
    "apps/api/src/start-step/before-start.ts giving: tryRef",
    // The path lists' one charge; the check at Next, whose two calls and whose signature name the question's try; the check of a whole line; and
    // the lists, which read it back from that check.
    "apps/api/src/start-step/charge.ts seamFor: input.tryRef", "apps/api/src/start-step/signing.ts verifyStartListsCheck: tryRef",
    "apps/api/src/start-step/step.ts callerWith: tryRef", "apps/api/src/start-step/step.ts preparedFor: tryRef",
    "apps/api/src/start-step/step.ts checked: entry.tryRef", "apps/api/src/start-step/step.ts checked: entry.tryRef",
    "apps/api/src/start-step/step.ts read: tryRef", "apps/api/src/start-step/step.ts listsFor: tryRef",
    "apps/api/src/start-step/step.ts listsFor: tryRef", "apps/api/src/start-step/step.ts listsFor: tryRef"
  ]);
  // A combine on somebody else's public debate, one card's merge, a reading's plan and lists, a combine and a fit, each by the check or menu it was asked with.
  expect(lines(callers)).toEqual([
    "apps/api/src/start-step/step.ts combineThroughGate: tryRef",
    "apps/api/src/start-step/step.ts mergeAsked: startTryRefOfCheck(deps.key, input.ownerScope, input.check_ref)",
    "apps/api/src/start-step/step.ts listsFor: tryRef", "apps/api/src/start-step/step.ts combine: tryRef",
    "apps/api/src/start-step/step.ts fit: startTryRefOfCheck(deps.key, input.ownerScope, input.check_ref)"
  ]);
  // Where the start step reads a try from: the signed check, or the id the request carries; a dig's combine whose page sent none, its parent's.
  expect(lines(read)).toEqual([
    "apps/api/src/start-step/step.ts firstMergeKeyOf: startTryRefOfCheck(deps.key, input.ownerScope, checkRef)",
    "apps/api/src/start-step/step.ts preparedFor: input.before_start_id === undefined ? newStartTryRef() : startTryRefOfId(deps.key, { ownerScope: input.ownerScope, id: input.before_start_id })",
    "apps/api/src/start-step/step.ts combine: asked.kind === \"MENU\" ? startTryRefOfCheck(deps.key, input.ownerScope, asked.check_ref)"
      + " : asked.before_start_id !== undefined ? startTryRefOfId(deps.key, { ownerScope: input.ownerScope, id: asked.before_start_id })"
      + " : startDigTryRefOf(deps.key, { ownerScope: input.ownerScope, parentRunId: digRunId! })"
  ]);
  // The two checks, the clarifying questions, a dig's brief, the path lists: each records the entry its reader made.
  expect(lines(writers)).toEqual(["apps/api/src/main.ts : entry", "apps/api/src/main.ts : entry", "apps/api/src/main.ts : entry", "apps/api/src/main.ts : entry"]);
  expect([...named, ...callers].filter(({ value }) => /^(?:null|undefined|NOTHING)$/u.test(value))).toEqual([]);
});

type Shape = Readonly<{ shape?: Readonly<Record<string, Shape>>; options?: readonly Shape[] }>;
/** Every form of a request: a union's members, and those of a union inside it, each with the names of all the fields a page can send in it. */
function formsOf(schema: Shape): ReadonlySet<string>[] {
  if (schema.options !== undefined) return schema.options.flatMap(formsOf);
  let forms: ReadonlySet<string>[] = [new Set()];
  for (const [name, field] of Object.entries(schema.shape ?? {})) {
    const inside = Array.isArray(field.options) && field.options.some((one) => typeof one === "object" && one.shape !== undefined) ? formsOf(field) : [new Set<string>()];
    forms = forms.flatMap((form) => inside.map((more) => new Set([...form, name, ...more])));
  }
  return forms;
}
it("every form of every request that asks for a paid call before Start carries the page's id, or the signed check that carries it on", () => {
  const requests = Object.entries(contract).filter(([name]) => /^(?:AskClarify|DigBrief|Start\w+)RequestSchema$/u.test(name)) as [string, Shape][];
  expect(requests.map(([name]) => name).sort()).toEqual(["AskClarifyRequestSchema", "DigBriefRequestSchema", "StartCheckRequestSchema", "StartCombineRequestSchema",
    "StartFitRequestSchema", "StartListsRequestSchema", "StartMergeRequestSchema"]);
  const forms = requests.flatMap(([name, schema]) => formsOf(schema).map((form, at) => ({ name: `${name} ${String(at)}`, form })));
  expect(forms.filter(({ name }) => name.startsWith("StartCombine")).length).toBeGreaterThan(1);
  expect(forms.filter(({ form }) => !["before_start_id", "check_ref", "check"].some((name) => form.has(name))).map(({ name }) => name)).toEqual([]);
});

it("the question check and the language check name their question like every other call when they count on a person; the site's own record of one names no person, no debate and no question", async () => {
  const [tryRef, entries, givenLate] = ["a".repeat(64), [] as AskClarifyChargeEntry[], [] as string[]];
  const charges = createCheckCharges({ record: async (entry) => { entries.push(entry); }, making: (of) => async () => { givenLate.push(of); }, clock: () => new Date("2026-01-01T10:00:00.000Z"), report: () => undefined });
  const send = { provider: "anthropic", model: "claude-haiku-5-5", chargeMicros: 3, inputTokens: 2, outputTokens: 1 };
  await charges.billFor({ ownerRef: "owner", funding: null, tryRef }).count(send, async () => { throw new Error("counted twice"); });
  expect(entries).toMatchObject([{ ownerRef: "owner", tryRef, providerRef: "ask-clarify:anthropic:claude-haiku-5-5", chargedOn: "2026-01-01", chargeMicros: 3, grant: null }]);
  expect(givenLate).toEqual([tryRef]);
  for (const [record, writer] of [[recordQuestionCheckSpend, "record_question_check_spend"], [recordLanguageCheckSpend, "record_language_check_spend"]] as const) {
    const sent: { sql: string; values: unknown[] }[] = [];
    const entry: QuestionCheckSpendEntry = { spendId: "spend", providerRef: "provider", chargedOn: "2026-01-01", chargeMicros: 3, inputTokens: 2, outputTokens: 1 };
    await record({ query: (async (sql: string, values: unknown[]) => { sent.push({ sql, values }); return { rows: [] }; }) as never }, entry);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.sql).toContain(`ledger.${writer}(`);
    expect(sent[0]!.values).toEqual(Object.values(entry));
  }
  expect(OWNER_SPEND_SOURCES.filter((source) => /CHECK$/u.test(source))).toEqual(["CONTRIBUTION_CHECK"]);
});

/** Never run: each line is refused by the typecheck today, so making `tryRef` optional anywhere fails it (an unused directive is an error). */
export function leftOut(clarify: AskClarifyPort, brief: DigBriefPort, charges: StartCharges, seam: Omit<Parameters<StartCharges["seamFor"]>[0], "tryRef">,
  material: Parameters<DigBriefPort["read"]>[1], small: Omit<AskClarifyChargeEntry, "tryRef">, list: Omit<PreStartChargeEntry, "tryRef">, checks: CheckCharges): readonly unknown[] {
  // @ts-expect-error the question it is made for is required
  const asked = clarify.read("owner", "line", null);
  // @ts-expect-error the dig box it is made for is required
  const briefed = brief.read("owner", material, null);
  // @ts-expect-error the try is required
  const wrapped = charges.seamFor(seam);
  // @ts-expect-error the try is required
  const one: AskClarifyChargeEntry = small;
  // @ts-expect-error the try is required
  const other: PreStartChargeEntry = list;
  // @ts-expect-error the question the checks are made for is required
  const checked = checks.billFor({ ownerRef: "owner", funding: null });
  return [asked, briefed, wrapped, one, other, checked];
}
