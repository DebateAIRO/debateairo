/**
 * Every paid call before Start names the question or the dig box it was made for. A call that names none stays counted when the site stops the
 * debate it was made for, and nothing on the page shows it. Three things hold that together:
 *  · the types: the charge's entry and every reader that makes such a call require `tryRef`, a try or null, so a call that leaves it out does
 *    not compile (the directives below fail the typecheck if one of them is made optional again);
 *  · the lists here, read from the source, of every place that says a `tryRef`, of every caller made for one, and of every use of the two
 *    writers: a new one, or one whose try comes from somewhere else, changes them and is looked at;
 *  · no place says null itself: only a page that named no question does, through the one function that keys the page's id.
 * Parsed with the TypeScript AST, so a comment or a string that names one does not count, and whatever a reader is called makes no difference.
 */
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript-classic";
import { expect, it } from "vitest";
import type { AskClarifyChargeEntry, PreStartChargeEntry } from "@debateai/budget";
import type { AskClarifyPort } from "../../apps/api/src/ask-clarify.js";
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
function said(): Readonly<{ named: Said[]; callers: Said[]; writers: Said[] }> {
  const [named, callers, writers]: [Said[], Said[], Said[]] = [[], [], []];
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
  return { named, callers, writers };
}

it("every place that says which question or dig box a call is for is one of these, and none says null", () => {
  const { named, callers, writers } = said();
  const lines = (of: readonly Said[]): string[] => of.map(({ place, value }) => `${place}: ${value}`);
  expect(lines(named)).toEqual([
    // The two readers of the small AI: what the caller named goes into the charge.
    "apps/api/src/ask-clarify.ts charge: tryRef", "apps/api/src/ask-clarify.ts transport: tryRef",
    "apps/api/src/dig-brief.ts charge: tryRef", "apps/api/src/dig-brief.ts transport: tryRef",
    // The clarifying questions of a page; a dig's brief; the clarifying questions of a kept question the server carries to its end.
    "apps/api/src/index.ts buildApi: tryRefOfId(asker.ownerRef, body.data.before_start_id)",
    "apps/api/src/index.ts buildApi: tryRefOfId(asker.ownerRef, asked.before_start_id)",
    "apps/api/src/index.ts buildApi: tryRefOfId(ownerRef, made.beforeStartId ?? undefined) ?? (options.startStepKey === undefined ? null "
      + ": startTryRefOfCheck(options.startStepKey, ownerScopeOf({ kind: \"server\", ownerRef }), made.checkRef))",
    "apps/api/src/start-step/before-start.ts giving: tryRef",
    // The path lists' one charge, and the reading each of their calls belongs to.
    "apps/api/src/start-step/charge.ts seamFor: input.tryRef",
    "apps/api/src/start-step/step.ts callerWith: tryRef", "apps/api/src/start-step/step.ts readFromOf: tryRef",
    "apps/api/src/start-step/step.ts read: tryRef", "apps/api/src/start-step/step.ts read: entry.tryRef"
  ]);
  // A reading's plan and lists; one card's merge, a combine and a fit, each by the check or menu it was asked with.
  expect(lines(callers)).toEqual([
    "apps/api/src/start-step/step.ts read: tryRef", "apps/api/src/start-step/step.ts read: entry.tryRef",
    "apps/api/src/start-step/step.ts mergeAsked: startTryRefOfCheck(deps.key, input.ownerScope, input.check_ref)",
    "apps/api/src/start-step/step.ts callerFor: tryRef", "apps/api/src/start-step/step.ts combine: tryRef",
    "apps/api/src/start-step/step.ts fit: startTryRefOfCheck(deps.key, input.ownerScope, input.check_ref)"
  ]);
  // The clarifying questions, a dig's brief, the path lists: each records the entry its reader made.
  expect(lines(writers)).toEqual(["apps/api/src/main.ts : entry", "apps/api/src/main.ts : entry", "apps/api/src/main.ts : entry"]);
  expect([...named, ...callers].filter(({ value }) => /^(?:null|undefined|NOTHING)$/u.test(value))).toEqual([]);
});

/** Never run: each line is refused by the typecheck today, so making `tryRef` optional anywhere fails it (an unused directive is an error). */
export function leftOut(clarify: AskClarifyPort, brief: DigBriefPort, charges: StartCharges, seam: Omit<Parameters<StartCharges["seamFor"]>[0], "tryRef">,
  material: Parameters<DigBriefPort["read"]>[1], small: Omit<AskClarifyChargeEntry, "tryRef">, list: Omit<PreStartChargeEntry, "tryRef">): readonly unknown[] {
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
  return [asked, briefed, wrapped, one, other];
}
