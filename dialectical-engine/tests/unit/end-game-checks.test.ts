// tests/unit/end-game-checks.test.ts
// The end game, stage 1, Task 3 (design 2026-12-22, part 7, step 1): CODE'S OWN CHECKS of a written answer against the notebook. An amount
// or a name that is almost right; what covers an entry, by its status; the six kinds of gap; and the end game as stored: the lines' marks,
// what is listed as open or set aside, no entry dropped, and no sentence written for an AI in it. Data made up.
import { describe, expect, it } from "vitest";
import {
  EndGameSchema, endGamePlainFits, endGamePlainTexts, NotebookSchema, type EndGame, type EndGameLineState, type Notebook, type NotebookEntry
} from "@debateai/contract";
import type { EndGameDraft } from "@debateai/story";
import { endGameGaps, finishEndGame, itemOf, wouldChangeCountsOf, type EndGameStanding } from "../../apps/runner/src/end-game-checks.js";
import { endGameAsReadBack } from "../../apps/runner/src/end-game.js";
import { resultRowOf } from "../../apps/ui/lib/v4/endGameModel.js";
import { ROW_SAMPLES } from "../support/end-game-samples.js";

type Finish = Parameters<typeof finishEndGame>[0];
type DraftLine = EndGameDraft["parts"][number]["lines"][number];
type DraftEntry = EndGameDraft["entries"][number];

const entry = (no: number, kind: NotebookEntry["kind"], status: NotebookEntry["status"], text: string, over: Partial<NotebookEntry> = {}): NotebookEntry =>
  ({ ref: `N${String(no)}`, kind, status, text, path_id: null, path: null, attack: null, page: null, reason: null, node_ids: [], ...over });
const gapPointText = "Nobody said how to store it.";
const entriesWith = (settled: string): NotebookEntry[] => [
  entry(1, "BRIEF", "FOUND", "A full recipe for one large panettone."),
  entry(2, "SETTLED", "SETTLED", settled),
  entry(3, "SETTLED", "SETTLED", "A cold rise overnight."),
  entry(4, "ATTACK", "ARGUED", "The oven is too hot.", { attack: "ANSWERED" }),
  entry(5, "ATTACK", "OPEN", "Butter this rich may collapse the crumb.", { attack: "DISPUTED" }),
  entry(6, "ATTACK", "NOT_ARGUED", "The tin is too small.", { attack: "UNANSWERED" }),
  entry(7, "PATH_FAILED", "NOT_ARGUED", "Which flour is strong enough?"),
  entry(8, "EXAMPLE", "FOUND", "Example page"),
  entry(9, "GAP", "NOT_ARGUED", gapPointText),
  entry(10, "GAP", "FOUND", "Nobody said how to hang it.")
];

const line = (text: string, over: Partial<DraftLine> = {}): DraftLine => ({ text, state: "SETTLED", other: null, why: null, rests_on: [], ...over });
const used = (ref: string): DraftEntry => ({ entry: ref, used: true, why: null });
const aside = (ref: string, why: string | null): DraftEntry => ({ entry: ref, used: false, why });

type More = Readonly<{
  state?: EndGameLineState; restsOn?: readonly string[]; line?: Partial<DraftLine>; lines?: readonly DraftLine[]; choices?: EndGameDraft["choices"];
  setAside?: readonly [string, string]; named?: readonly DraftEntry[]; alsoUnmentioned?: readonly string[]; unmentioned?: string; settledLeftOut?: string;
  openEntryUnmentioned?: true; settledLineRestsOnOpenEntry?: true; stillOpenLineRestsOnOpenEntry?: true; exampleNotRead?: true;
  alwaysArgued?: readonly string[]; standing?: readonly EndGameStanding[];
}>;

/** An answer of two lines that accounts for every entry (N2 and N3 used, the others set aside with a reason), changed as `more` says. */
function caseWith(settled: string, text: string, more: More = {}): Finish {
  const gone = new Set([...(more.alsoUnmentioned ?? []), ...(more.unmentioned === undefined ? [] : [more.unmentioned]),
    ...(more.settledLeftOut === undefined ? [] : [more.settledLeftOut]), ...(more.openEntryUnmentioned ? ["N5"] : [])]);
  const named = new Map<string, DraftEntry>(["N1", "N2", "N3"].map((ref) => [ref, used(ref)]));
  for (const ref of ["N4", "N5", "N6", "N7", "N8", "N9", "N10"]) named.set(ref, aside(ref, "it is not needed here"));
  if (more.settledLineRestsOnOpenEntry || more.stillOpenLineRestsOnOpenEntry) named.set("N5", used("N5"));
  if (more.setAside !== undefined) named.set(more.setAside[0], aside(...more.setAside));
  for (const item of more.named ?? []) named.set(item.entry, item);
  const second = line("Leave it to rise in the cold", { rests_on: more.settledLeftOut === "N3" ? [] : ["N3", ...(more.settledLineRestsOnOpenEntry ? ["N5"] : [])] });
  const notebook: Notebook = { v: 1, rests_on: [], written: null, entries: entriesWith(settled).map((item) =>
    (more.exampleNotRead && item.ref === "N8" ? { ...item, status: "SET_ASIDE" } : item)) };
  return {
    draft: {
      title: "One large panettone",
      parts: [{ heading: null, lines: [line(text, { state: more.state ?? "SETTLED", rests_on: more.restsOn ?? ["N2"], ...more.line }), second] },
        ...(more.stillOpenLineRestsOnOpenEntry ? [{ heading: "Open", lines: [line("Keep the butter as it is", { state: "STILL_OPEN", rests_on: ["N5"] })] }] : []),
        ...(more.lines === undefined ? [] : [{ heading: "More", lines: more.lines }])],
      choices: more.choices ?? [],
      entries: [...named.values()].filter((item) => !gone.has(item.entry)),
      why_this_version: "It holds up at home.", stands_against: "", what_next: "Buy the tin.", would_change: [], would_change_refused: [], checking_changed: null
    },
    notebook,
    textsOfRef: new Map(notebook.entries.map((item) => [item.ref, [item.text]])),
    alwaysArgued: more.alwaysArgued ?? [],
    standing: more.standing ?? [],
    askedFor: "A full recipe with amounts.", harm: false, buildsOn: null
  };
}
const gapsWith = (text: string, more: More = {}) => endGameGaps(caseWith("Butter: 180 g", text, more));
const gapsOf = (text: string, more: More = {}) => gapsWith(text, more).map((gap) => gap.kind);
const finish = (more: More | Finish) => finishEndGame("draft" in more ? more : caseWith("Butter: 180 g", "Butter: 180 g", more));
type Finished = ReturnType<typeof finishEndGame>;
const openMarkOf = (finished: Finished, ref: string) => {
  const text = finished.notebook.entries.find((item) => item.ref === ref)!.text;
  return finished.endGame.open.find((item) => item.text === text)?.mark;
};

/** The table of what covers an entry, written again here from the plan, so the code's own reading is not what tests it. */
function coveredByDraft({ draft, notebook }: Finish, item: NotebookEntry): boolean {
  if (item.kind === "BRIEF" || (item.kind === "EXAMPLE" && item.status === "SET_ASIDE")) return true;
  const resting = draft.parts.flatMap((part) => part.lines).filter((one) => one.rests_on.includes(item.ref));
  if (draft.choices.some((choice) => choice.rests_on.includes(item.ref))) return true;
  if (draft.entries.some((one) => one.entry === item.ref && !one.used && one.why !== null)) return true;
  if (item.status === "OPEN" || item.status === "NOT_ARGUED") return resting.some((one) => one.state !== "SETTLED");
  // The generated drafts settle one item with an amount, N2, always "Butter: 180 g".
  if (item === notebook.entries[1]) return resting.some((one) => one.state === "STILL_OPEN" || /butter\b.*(?:\b180\b|١٨٠)/iu.test(one.text));
  return resting.length > 0 || draft.entries.some((one) => one.entry === item.ref && one.used);
}
/** The entries (the brief aside) that are neither covered by the draft nor listed as open or set aside. */
const unplacedEntriesOf = (sample: Finish, endGame: EndGame): string[] => sample.notebook.entries.filter((item) => item.kind !== "BRIEF"
  && !coveredByDraft(sample, item) && !endGame.open.some((one) => one.text === item.text) && !endGame.set_aside.some((one) => one.what === item.text))
  .map((item) => item.ref);

/** Every kind of gap in one answer. */
const everyGapKindAtOnce: Finish = (() => {
  const base = caseWith("Butter: 180 g", "Butter: 200 g", { openEntryUnmentioned: true, alsoUnmentioned: ["N4", "N6", "N8", "N9"] });
  const sugar = entry(11, "SETTLED", "SETTLED", "Sugar: 90 g");
  return { ...base, notebook: { ...base.notebook, entries: [...base.notebook.entries, sugar] } };
})();

/** 200 drafts from a fixed seed: any state, refs, entries and findings the form lets through. */
const samples: readonly Finish[] = (() => {
  let seed = 20_261_222;
  const next = (below: number): number => {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
    return Math.floor((seed / 2 ** 32) * below);
  };
  const oneOf = <T>(items: readonly T[]): T => items[next(items.length)]!;
  const refs = Array.from({ length: 10 }, (_, at) => `N${String(at + 1)}`);
  const someRefs = () => refs.filter(() => next(5) === 0);
  const texts = ["Butter: 180 g", "Butter: 1800 g", "butter ..... ١٨٠ g", "Sugar: 90 g", "Bake for 45 minutes", "Fold in the peel"];
  const makeLine = (): DraftLine => {
    const state = oneOf(["SETTLED", "STILL_OPEN", "NOT_ARGUED"] as const);
    const open = state === "STILL_OPEN";
    return line(oneOf(texts), { state, other: open && next(2) === 0 ? "200 g" : null, why: open && next(2) === 0 ? "One path found it richer." : null,
      rests_on: state === "NOT_ARGUED" ? [] : someRefs() });
  };
  return Array.from({ length: 200 }, (): Finish => {
    const base = caseWith("Butter: 180 g", "Butter: 180 g", next(3) === 0 ? { exampleNotRead: true } : {});
    return {
      ...base,
      draft: {
        ...base.draft,
        parts: Array.from({ length: 1 + next(3) }, () => ({ heading: next(2) === 0 ? null : "First dough", lines: Array.from({ length: 1 + next(5) }, makeLine) })),
        choices: Array.from({ length: next(3) }, () => ({ choice: "The slow rise", why: "It keeps longer.", rests_on: someRefs() })),
        entries: refs.filter(() => next(4) !== 0).map((ref) => oneOf([used(ref), aside(ref, "it is not needed here"), aside(ref, null)])),
        checking_changed: next(2) === 0 ? null : "The butter was lowered."
      },
      alwaysArgued: next(2) === 0 ? [] : ["45 minutes"],
      standing: Array.from({ length: next(4) }, (_, at) => ({ line: oneOf([null, "L1", "L2", "L4", "L99"]), entry: oneOf([null, "N2"]), text: `Finding ${String(at)}.` })),
      harm: next(2) === 0
    };
  });
})();

describe("itemOf: a line read as a name and its amounts", () => {
  it("reads the lines the page draws as a name and an amount, and no other", () => {
    for (const [text, isRow] of ROW_SAMPLES) {
      expect(itemOf(text) !== null, text).toBe(isRow);
      // The page draws a list marker with the name; the check leaves it out (its own cases below).
      if (!/^(?:[-•]|\d+[.)])/u.test(text)) expect(itemOf(text)?.name, text).toBe(resultRowOf(text)?.name);
    }
  });

  it("the amounts are the tail's runs of digits, none for a fraction sign", () => {
    expect(itemOf("Butter: 180 g")).toEqual({ name: "Butter", amounts: ["180"] });
    expect(itemOf("Weeks 1 and 2: 15-20 minutes")).toEqual({ name: "Weeks 1 and 2", amounts: ["15", "20"] });
    expect(itemOf("Milk: ½ cup")).toEqual({ name: "Milk", amounts: [] });
  });
});

describe("endGameGaps: a settled item with an amount", () => {
  it("is taken in by a line that rests on it with its name and amount, however they are written", () => {
    expect(gapsOf("Butter: 180 g")).toEqual([]);
    expect(gapsOf("butter ..... ١٨٠ g")).toEqual([]);
    expect(gapsOf("Unsalted butter: 180 g")).toEqual([]);
    expect(gapsOf("ＢＵＴＴＥＲ:  180 g")).toEqual([]);
    expect(endGameGaps(caseWith("Weißer  Pfeffer: 2 g", "WEISSER PFEFFER … 2 g"))).toEqual([]);
  });

  it("another amount, or no such line, is a gap that names the entry", () => {
    expect(gapsOf("Butter: 1800 g")).toContain("SETTLED_AMOUNT_DIFFERS");
    expect(gapsWith("Butter: 1800 g")[0]).toEqual({ kind: "SETTLED_AMOUNT_DIFFERS", entry: "N2", line: "L1" });
    expect(gapsOf("Sugar: 90 g")).toContain("SETTLED_MISSING");
    expect(gapsWith("Sugar: 90 g")[0]).toEqual({ kind: "SETTLED_MISSING", entry: "N2", line: null });
    // The same words on a line that does not rest on the entry do not take it in.
    expect(gapsOf("Butter: 180 g", { restsOn: ["N3"] })).toEqual(["SETTLED_MISSING", "AMOUNT_NOT_FOUND"]);
  });

  it("a number of the item's name is not taken for its amount", () => {
    expect(endGameGaps(caseWith("Weeks 1 and 2: 2 hours", "Weeks 1 and 2: 1 hour")).map((gap) => gap.kind)).toEqual(["SETTLED_AMOUNT_DIFFERS"]);
    expect(endGameGaps(caseWith("Weeks 1 and 2: 2 hours", "Weeks 1 and 2: 2 hours"))).toEqual([]);
  });

  it.each(["- ", "* ", "• ", "•", "– ", "1. ", "1) ", "1.", "1)"])("a list marker (%j) is not part of the item, in the notebook or in the answer", (marker) => {
    expect(itemOf(`${marker}Butter: 180 g`)).toEqual({ name: "Butter", amounts: ["180"] });
    expect(endGameGaps(caseWith(`${marker}Butter: 180 g`, "Butter: 180 g"))).toEqual([]);
    expect(endGameGaps(caseWith("Butter: 180 g", `${marker}Butter: 180 g`))).toEqual([]);
    expect(endGameGaps(caseWith("- Butter: 180 g", `${marker}Butter: 180 g`))).toEqual([]);
    expect(endGameGaps(caseWith(`${marker}Butter: 180 g`, "Butter: 200 g")).map((gap) => gap.kind)).toContain("SETTLED_AMOUNT_DIFFERS");
    expect(endGameGaps(caseWith(`${marker}Butter: 180 g`, "Fold in the peel"))).toEqual([{ kind: "SETTLED_MISSING", entry: "N2", line: null }]);
  });

  it("a marker's number is no amount, and a number that only starts the line is no marker", () => {
    expect(itemOf("2. Eggs: 2")).toEqual({ name: "Eggs", amounts: ["2"] });
    // The 2 of "2." does not stand in for the settled two eggs.
    expect(endGameGaps(caseWith("2. Eggs: 2", "2. Eggs: 3")).map((gap) => gap.kind)).toEqual(["SETTLED_AMOUNT_DIFFERS", "AMOUNT_NOT_FOUND"]);
    expect(itemOf("2 eggs")).toBeNull();
    expect(itemOf("2 eggs: 100 g")!.name).toBe("2 eggs");
    expect(itemOf("1.5 l tin: 1")!.name).toBe("1.5 l tin");
    expect(itemOf("12.Butter: 180 g")!.name).toBe("Butter");
    expect(itemOf("Weeks 1 and 2: 2 hours")!.name).toBe("Weeks 1 and 2");
    expect(gapsWith("2 eggs, beaten", { restsOn: [], setAside: ["N2", "not needed"] })).toEqual([{ kind: "AMOUNT_NOT_FOUND", entry: null, line: "L1" }]);
  });

  it("the marker is left out of the comparing only: every text is stored as written", () => {
    const { endGame, notebook } = finish(caseWith("- Butter: 180 g", "1. Butter: 180 g"));
    expect(endGame.parts[0]!.lines[0]).toMatchObject({ text: "1. Butter: 180 g", state: "SETTLED", unargued_amount: false });
    expect(notebook.entries[1]!.text).toBe("- Butter: 180 g");
    expect(finish(caseWith("- Butter: 180 g", "Fold in the peel")).endGame.open.map((item) => item.text)).toEqual(["- Butter: 180 g"]);
  });

  it("a name that ends or starts with a number is not found inside a longer number", () => {
    expect(endGameGaps(caseWith("Week 1: 10 km", "Week 10: 10 km")).map((gap) => gap.kind)).toEqual(["SETTLED_MISSING"]);
    expect(endGameGaps(caseWith("Week 1: 10 km", "Week 10, then week 1: 10 km"))).toEqual([]);
    expect(endGameGaps(caseWith("2 eggs: 100 g", "12 eggs: 100 g")).map((gap) => gap.kind)).toEqual(["SETTLED_MISSING", "AMOUNT_NOT_FOUND"]);
    // A name with no number at its edge may touch the amount, as in a language written without spaces.
    expect(endGameGaps(caseWith("黄油: 180克", "加入180克黄油"))).toEqual([]);
    expect(endGameGaps(caseWith("黄油: 180克", "黄油180克"))).toEqual([]);
  });

  it("is taken in by an open line, a choice or a set-aside with a reason; 'used' alone is not enough", () => {
    expect(gapsOf("Sugar: 90 g", { setAside: ["N2", "too rich for a home oven"] })).not.toContain("SETTLED_MISSING");
    expect(gapsOf("Sugar: 90 g", { setAside: ["N2", "  "] })).toContain("SETTLED_MISSING");
    expect(gapsOf("Sugar: 90 g", { state: "STILL_OPEN" })).not.toContain("SETTLED_MISSING");
    expect(gapsOf("Fold in the peel", { choices: [{ choice: "Less butter", why: "It rises better.", rests_on: ["N2"] }] })).toEqual([]);
    expect(gapsOf("Fold in the peel")).toEqual(["SETTLED_MISSING"]);
  });
});

/** An answer whose first part is `answer` (each line with the refs it rests on) and whose later parts are `more`, from a path that settled `settled` as N2, N3, … */
function listCase(settled: readonly string[], answer: readonly (readonly [text: string, ...restsOn: string[]])[],
  ...more: readonly (readonly string[])[]): Finish {
  const entries = [entry(1, "BRIEF", "FOUND", "A plan."), ...settled.map((text, at) => entry(at + 2, "SETTLED", "SETTLED", text, { path_id: "b1", path: "The plan" }))];
  const base = caseWith("Butter: 180 g", "Butter: 180 g");
  return {
    ...base,
    draft: { ...base.draft, entries: entries.map((item) => used(item.ref)), parts: [
      { heading: null, lines: answer.map(([text, ...restsOn]) => line(text, { rests_on: restsOn })) },
      ...more.map((texts) => ({ heading: "Then", lines: texts.map((text) => line(text)) }))] },
    notebook: { v: 1, rests_on: [], written: null, entries },
    textsOfRef: new Map(entries.map((item) => [item.ref, [item.text]]))
  };
}
/** Each gap as "KIND entry-or-line", and each line as stored: its state, and "!" when an amount of it is marked. */
const gapNames = (sample: Finish) => endGameGaps(sample).map((gap) => `${gap.kind} ${gap.entry ?? gap.line ?? ""}`);
const storedStates = (sample: Finish) => finish(sample).endGame.parts.flatMap((part) => part.lines).map((one) => `${one.state}${one.unargued_amount ? "!" : ""}`);

describe("a number before a line: a list's own, or a date's, a week's", () => {
  it("a wrong day or week is an amount nothing holds, and the line is not stored as settled", () => {
    for (const [settled, answer] of [["24. Dezember: 3 Stunden", "25. Dezember: 3 Stunden"], ["Am 24. Dezember den Teig ansetzen", "23. Dezember: Teig ansetzen"],
      ["3. hét: 30 km", "5. hét: 30 km"]] as const) {
      const sample = listCase([settled], [[answer, "N2"]]);
      expect(gapNames(sample), answer).toEqual(["AMOUNT_NOT_FOUND L1"]);
      expect(storedStates(sample), answer).toEqual(["NOT_ARGUED!"]);
    }
    expect(gapNames(listCase(["24. Dezember: 3 Stunden", "26. Dezember: 2 Stunden"], [["24. Dezember: 3 Stunden", "N2"], ["25. Dezember: 2 Stunden", "N3"]])))
      .toEqual(["SETTLED_MISSING N3", "AMOUNT_NOT_FOUND L2"]);
  });

  it("the right day or week gives none, however the line is put", () => {
    expect(gapNames(listCase(["24. Dezember: 3 Stunden"], [["24. Dezember: 3 Stunden", "N2"], ["Am 24. Dezember den Teig ansetzen", "N2"]]))).toEqual([]);
    expect(storedStates(listCase(["24. Dezember: 3 Stunden"], [["24. Dezember: 3 Stunden", "N2"], ["Am 24. Dezember den Teig ansetzen", "N2"]])))
      .toEqual(["SETTLED", "SETTLED"]);
    expect(gapNames(listCase(["1. Woche: 1 km", "2. Woche: 20 km"], [["1) Woche: 1 km", "N2"], ["In der 2. Woche: 20 km", "N3"]]))).toEqual([]);
  });

  it("weeks that changed places: where the number tells two settled items apart, it is part of the name", () => {
    const weeks = ["1. Woche: 10 km", "2. Woche: 20 km", "3. Woche: 30 km"];
    const swapped = listCase(weeks, [["1. Woche: 30 km", "N4"], ["2. Woche: 20 km", "N3"], ["3. Woche: 10 km", "N2"]]);
    expect(gapNames(swapped)).toEqual(["SETTLED_MISSING N2", "SETTLED_MISSING N4"]);
    expect(finish(swapped).endGame.open.map((item) => [item.text, item.mark])).toEqual([[weeks[0], "SETTLED_LEFT_OUT"], [weeks[2], "SETTLED_LEFT_OUT"]]);
    expect(gapNames(listCase(weeks, [["1. Woche: 10 km", "N2"], ["2. Woche: 20 km", "N3"], ["3. Woche: 30 km", "N4"]]))).toEqual([]);
    // Another path's item of the same name has no say in it.
    const twoPaths = listCase(["1. Woche: 10 km", "2. Woche: 20 km"], [["Woche: 10 km", "N2"], ["Woche: 20 km", "N3"]]);
    expect(gapNames(twoPaths)).toEqual(["SETTLED_MISSING N2", "SETTLED_MISSING N3"]);
    expect(gapNames({ ...twoPaths, notebook: { ...twoPaths.notebook, entries: twoPaths.notebook.entries.map((item) =>
      (item.ref === "N3" ? { ...item, path_id: "b2" } : item)) } })).toEqual([]);
  });

  it("a plain numbered list gives no gap, in any order and whatever its numbers were in the notebook", () => {
    for (const settled of [["Butter: 180 g", "Sugar: 90 g"], ["7. Butter: 180 g", "5. Sugar: 90 g"]]) {
      const reordered = listCase(settled, [["2. Sugar: 90 g", "N3"], ["1. Butter: 180 g", "N2"]]);
      expect(gapNames(reordered)).toEqual([]);
      expect(storedStates(reordered)).toEqual(["SETTLED", "SETTLED"]);
    }
    const steps = finish({ lines: ["1. Knead", "2. Rest", "3. Fold in the peel"].map((text) => line(text, { state: "NOT_ARGUED" })) }).endGame.parts[1]!.lines;
    expect(steps.map((one) => one.unargued_amount)).toEqual([false, false, false]);
  });

  it("a list runs from 1; a number outside such a list is an amount", () => {
    const butter = [["1. Butter: 180 g", "N2"], ["Rest it"], ["2. Knead"]] as const;
    expect(gapNames(listCase(["Butter: 180 g"], butter, ["1. Bake", "2. Cool"]))).toEqual([]);
    expect(gapNames(listCase(["Butter: 180 g"], butter, ["4. Bake"]))).toEqual(["AMOUNT_NOT_FOUND L4"]);
    expect(gapNames(listCase(["Butter: 180 g"], [["1. Butter: 180 g", "N2"], ["4. Knead"], ["5. Bake"]]))).toEqual(["AMOUNT_NOT_FOUND L2", "AMOUNT_NOT_FOUND L3"]);
  });

  it("a list may run on in a later part, from one more than the highest list number before it", () => {
    const three = [["1. Butter: 180 g", "N2"], ["2. Knead"], ["3. Rest"]] as const;
    const runsOn = listCase(["Butter: 180 g"], three, ["4. Shape", "5. Bake", "6. Cool"]);
    expect(gapNames(runsOn)).toEqual([]);
    // No list number is marked as an amount; the five lines that rest on nothing are not argued.
    expect(storedStates(runsOn)).toEqual(["SETTLED", ...Array.from({ length: 5 }, () => "NOT_ARGUED")]);
    // In any order, past a part without numbers, and again in a third part.
    expect(gapNames(listCase(["Butter: 180 g"], three, ["5. Bake", "4. Shape"], ["Dust with sugar"], ["6. Cool"]))).toEqual([]);
    // A part that starts anywhere else is no list, and does not move the count.
    expect(gapNames(listCase(["Butter: 180 g"], three, ["5. Bake", "6. Cool"]))).toEqual(["AMOUNT_NOT_FOUND L4", "AMOUNT_NOT_FOUND L5"]);
    expect(gapNames(listCase(["Butter: 180 g"], three, ["24. Dezember"], ["25. Dezember"], ["4. Shape"]))).toEqual(["AMOUNT_NOT_FOUND L4", "AMOUNT_NOT_FOUND L5"]);
    expect(gapNames(listCase(["Butter: 180 g"], [["Butter: 180 g", "N2"]], ["12. Knead"]))).toEqual(["AMOUNT_NOT_FOUND L2"]);
  });

  it.each([["1、", "2、"], ["１．", "２．"], ["1）", "2）"], ["(1) ", "(2) "], ["（1）", "（2）"], ["1.) ", "2.) "]])(
    "a list numbered %j, %j is read as one numbered 1., 2.", (first, second) => {
      expect(itemOf(`${first}Butter: 180 g`)).toEqual({ name: "Butter", amounts: ["180"] });
      const settled = [`${first}黄油: 180克`, `${second}バター: 90 g`];
      for (const from of [settled, ["黄油: 180克", "バター: 90 g"]]) {
        const sample = listCase(from, [[settled[0]!, "N2"], [settled[1]!, "N3"], ["黄油: 180克", "N2"]]);
        expect(gapNames(sample)).toEqual([]);
        expect(storedStates(sample)).toEqual(["SETTLED", "SETTLED", "SETTLED"]);
      }
      // Rules (a) and (b) as for "1.": a lone number that starts no list is an amount, and a number that tells two items apart is their name's.
      expect(gapNames(listCase(["Butter: 180 g"], [[`${second}Butter: 180 g`, "N2"]]))).toEqual(["AMOUNT_NOT_FOUND L1"]);
      expect(gapNames(listCase([`${first}Woche: 10 km`, `${second}Woche: 20 km`], [["1. Woche: 20 km", "N3"], ["2. Woche: 10 km", "N2"]])))
        .toEqual(["SETTLED_MISSING N2", "SETTLED_MISSING N3"]);
    });

  it("an amount, a range or a decimal at the start of a line is no marker", () => {
    for (const name of ["(180 g) butter", "(2 eggs) dough", "2、3 分钟", "1．5 kg flour", "(1.5) l milk", "2)3 parts"]) {
      expect(itemOf(`${name}: 10 g`)?.name, name).toBe(name);
    }
    // Even beside a line numbered 1, the 2 and the 3 are looked up.
    expect(gapNames(listCase(["黄油: 180克", "揉面"], [["1、黄油: 180克", "N2"], ["2、3 分钟", "N3"]]))).toEqual(["AMOUNT_NOT_FOUND L2"]);
  });

  it("a number that is part of a settled item's name is not taken for the amount a line gives of it", () => {
    const weeks = ["1. Woche: 2 Läufe", "3. Woche: 4 Läufe"];
    const wrong = listCase(weeks, [["1. Woche: 2 Läufe", "N2"], ["3. Woche: 3 Läufe", "N3"]]);
    expect(gapNames(wrong)).toEqual(["SETTLED_AMOUNT_DIFFERS N3", "AMOUNT_NOT_FOUND L2"]);
    expect(storedStates(wrong)).toEqual(["SETTLED", "NOT_ARGUED!"]);
    expect(gapNames(listCase(weeks, [["1. Woche: 2 Läufe", "N2"], ["3. Woche: 4 Läufe", "N3"], ["In der 3. Woche gut schlafen", "N3"]]))).toEqual([]);
  });

  it("the list number of a settled item is not taken for the amount a line gives of it", () => {
    for (const answer of ["Eggs: 3", "3. Eggs: 3"]) {
      const sample = listCase(["3. Eggs: 2"], [[answer, "N2"]]);
      expect(gapNames(sample), answer).toEqual(["SETTLED_AMOUNT_DIFFERS N2", "AMOUNT_NOT_FOUND L1"]);
      expect(storedStates(sample), answer).toEqual(["NOT_ARGUED!"]);
    }
    expect(gapNames(listCase(["1. Flour: 500 g", "2. Sugar: 90 g", "3. Eggs: 2"], [["1. Flour: 500 g", "N2"], ["2. Sugar: 90 g", "N3"], ["3. Eggs: 3", "N4"]])))
      .toEqual(["SETTLED_AMOUNT_DIFFERS N4", "AMOUNT_NOT_FOUND L3"]);
  });
});

describe("endGameGaps: the other entries", () => {
  it("an open entry must be shown as open, chosen on or set aside; it never disappears under a settled line", () => {
    expect(gapsOf("Butter: 180 g", { openEntryUnmentioned: true })).toEqual(["OPEN_NOT_SHOWN"]);
    expect(gapsOf("Butter: 180 g", { settledLineRestsOnOpenEntry: true })).toEqual(["OPEN_NOT_SHOWN"]);
    expect(gapsOf("Butter: 180 g", { stillOpenLineRestsOnOpenEntry: true })).toEqual([]);
    expect(gapsOf("Butter: 180 g", { openEntryUnmentioned: true, choices: [{ choice: "180 g", why: "It holds.", rests_on: ["N5"] }] })).toEqual([]);
  });

  it("an example must be used or set aside, one not read in full needs nothing", () => {
    expect(gapsWith("Butter: 180 g", { alsoUnmentioned: ["N8"] })).toEqual([{ kind: "EXAMPLE_NOT_PLACED", entry: "N8", line: null }]);
    expect(gapsOf("Butter: 180 g", { named: [used("N8")] })).toEqual([]);
    expect(gapsOf("Butter: 180 g", { alsoUnmentioned: ["N8"], exampleNotRead: true })).toEqual([]);
  });

  it("any other entry must be named; an unanswered attack and a gap point give no gap", () => {
    expect(gapsWith("Butter: 180 g", { alsoUnmentioned: ["N4", "N7"] })).toEqual([
      { kind: "ENTRY_NOT_ACCOUNTED", entry: "N4", line: null }, { kind: "ENTRY_NOT_ACCOUNTED", entry: "N7", line: null }]);
    expect(gapsOf("Butter: 180 g", { alsoUnmentioned: ["N6", "N9"] })).toEqual([]);
    expect(gapsOf("Butter: 180 g", { alsoUnmentioned: ["N1", "N10"] })).toEqual([]);
    // A path without an answer that is only called used: no gap, and the finished answer lists it.
    expect(gapsOf("Butter: 180 g", { named: [used("N7")] })).toEqual([]);
    expect(openMarkOf(finish({ named: [used("N7")] }), "N7")).toBe("NOT_CHECKED");
  });
});

describe("endGameGaps: an amount nothing under the line holds", () => {
  it("is a gap of that line, in its text or its other option", () => {
    expect(gapsWith("Butter: 180 g, for 2 kg of dough")).toEqual([{ kind: "AMOUNT_NOT_FOUND", entry: null, line: "L1" }]);
    expect(gapsWith("Butter: 180 g", { line: { state: "STILL_OPEN", other: "200 g" } })).toEqual([{ kind: "AMOUNT_NOT_FOUND", entry: null, line: "L1" }]);
    expect(gapsWith("Butter: 180 g", { lines: [line("Bake for 45 minutes")] })).toEqual([{ kind: "AMOUNT_NOT_FOUND", entry: null, line: "L3" }]);
  });

  it("not on a line marked not argued, nor for an amount the person typed", () => {
    expect(gapsOf("Bake for 45 minutes", { state: "NOT_ARGUED", restsOn: [] })).not.toContain("AMOUNT_NOT_FOUND");
    expect(gapsOf("Butter: 180 g, for 2 kg of dough", { alwaysArgued: ["A panettone from 2 kg of dough"] })).toEqual([]);
  });
});

describe("finishEndGame: the lines", () => {
  it("a standing finding opens its line and is its reason", () => {
    expect(finish({ standing: [{ line: "L2", entry: null, text: "It may collapse." }] }).endGame.parts[0]!.lines[1])
      .toMatchObject({ state: "STILL_OPEN", why: "It may collapse." });
  });

  it("a second finding on the same line overwrites nothing: it becomes an item", () => {
    const twice = finish({ standing: [{ line: "L2", entry: null, text: "It may collapse." }, { line: "L2", entry: null, text: "It may burn." }] }).endGame;
    expect(twice.parts[0]!.lines[1]!.why).toBe("It may collapse.");
    expect(twice.open.map((item) => item.text)).toContain(`${twice.parts[0]!.lines[1]!.text} — It may burn.`);
  });

  it("a finding on no line, or on a line that is not there, is an item with its own words", () => {
    const { open } = finish({ standing: [{ line: null, entry: null, text: "No tin is named." }, { line: "L9", entry: "N2", text: "No oven is named." }] }).endGame;
    expect(open).toContainEqual({ text: "No tin is named.", mark: "STILL_OPEN", would_change: null, dig: { ref: null, path_id: null } });
    expect(open).toContainEqual({ text: "No oven is named.", mark: "STILL_OPEN", would_change: null, dig: { ref: null, path_id: null } });
  });

  it("an amount nothing holds is marked, and a settled line with one is not argued", () => {
    const lines = finish({ lines: [line("Bake for 45 minutes"), line("Rest for 30 minutes", { state: "NOT_ARGUED" }), line("Dust with sugar", { state: "NOT_ARGUED" }),
      line("Yeast: 7 g", { state: "STILL_OPEN", why: "Two paths differ." })] }).endGame.parts[1]!.lines;
    expect(lines.map((item) => [item.state, item.unargued_amount])).toEqual([["NOT_ARGUED", true], ["NOT_ARGUED", true], ["NOT_ARGUED", false], ["STILL_OPEN", true]]);
    expect(finish({}).endGame.parts[0]!.lines[0]).toEqual({ text: "Butter: 180 g", state: "SETTLED", other: null, why: null, unargued_amount: false });
  });

  it("a line called settled that rests on nothing is not argued, with no gap for it; it is kept, and so is what it says", () => {
    const more: More = { lines: [line("Then put the two together"), line("Fold in the peel", { rests_on: ["N3"] }), line("Bake it slowly", { state: "STILL_OPEN" }),
      line("Serve it cold", { state: "NOT_ARGUED" })] };
    const sample = caseWith("Butter: 180 g", "Butter: 180 g", more);
    expect(endGameGaps(sample)).toEqual([]);
    const { endGame, notebook } = finishEndGame(sample);
    expect(endGame.parts[1]!.lines.map((one) => [one.text, one.state, one.unargued_amount])).toEqual([["Then put the two together", "NOT_ARGUED", false],
      ["Fold in the peel", "SETTLED", false], ["Bake it slowly", "STILL_OPEN", false], ["Serve it cold", "NOT_ARGUED", false]]);
    expect(notebook.rests_on.filter((one) => one.part === 1).map((one) => one.refs)).toEqual([[], ["N3"], [], []]);
    // Nothing is listed for it: only the open line is an item.
    expect(endGame.open.map((one) => one.text)).toEqual(["Bake it slowly"]);
    // A finding on such a line still opens it.
    expect(finishEndGame({ ...sample, standing: [{ line: "L3", entry: null, text: "In which order?" }] }).endGame.parts[1]!.lines[0])
      .toMatchObject({ state: "STILL_OPEN", why: "In which order?" });
  });

  it("an amount the person typed is argued on such a line too, but the line is not: a number alone does not show that it was", () => {
    const more: More = { lines: [line("For 2 kg of dough")], alwaysArgued: ["A panettone from 2 kg of dough"] };
    expect(gapsOf("Butter: 180 g", more)).toEqual([]);
    expect(finish(more).endGame.parts[1]!.lines[0]).toMatchObject({ state: "NOT_ARGUED", unargued_amount: false });
  });

  it("another option counts only where it is shown: on a line that is open", () => {
    const stray = { line: { other: "200 g" } };
    expect(gapsOf("Butter: 180 g", stray)).toEqual([]);
    expect(finish(stray).endGame.parts[0]!.lines[0]).toEqual({ text: "Butter: 180 g", state: "SETTLED", other: null, why: null, unargued_amount: false });
    expect(finish({ ...stray, standing: [{ line: "L1", entry: null, text: "It may collapse." }] }).endGame.parts[0]!.lines[0])
      .toMatchObject({ state: "STILL_OPEN", other: "200 g", unargued_amount: true });
  });

  it("another option and a reason stay only on a line that is open at the end", () => {
    const stray = line("Fold in the peel", { state: "NOT_ARGUED", other: "raisins", why: "Taste." });
    expect(finish({ lines: [stray] }).endGame.parts[1]!.lines[0]).toMatchObject({ state: "NOT_ARGUED", other: null, why: null });
  });
});

describe("finishEndGame: what is open and what is set aside", () => {
  it("an open line's item carries its other option and its reason, which neither plain text says otherwise", () => {
    const open = finish({ line: { text: "Butter: 180 g", state: "STILL_OPEN", other: "200 g", why: "One path found it richer." } });
    expect(open.endGame.open[0]).toEqual({ text: "Butter: 180 g (200 g) — One path found it richer.", mark: "STILL_OPEN", would_change: null, dig: { ref: null, path_id: null } });
    expect(endGamePlainTexts(open.endGame)[1]).toContain("One path found it richer.");
    expect(finish({ line: { text: "Yeast: 7 g", state: "STILL_OPEN", other: null, why: null } }).endGame.open[0]!.text).toBe("Yeast: 7 g");
    expect(open.notebook.rests_on[0]).toEqual({ part: 0, line: 0, refs: expect.any(Array) });
    expect(open.notebook.written).toBeNull();
  });

  it("an entry the answer leaves out is listed whole, with the mark its status gives", () => {
    expect(openMarkOf(finish({ settledLeftOut: "N3" }), "N3")).toBe("SETTLED_LEFT_OUT");
    expect(openMarkOf(finish({ unmentioned: "N4" }), "N4")).toBe("SETTLED_LEFT_OUT");
    expect(openMarkOf(finish({ unmentioned: "N5" }), "N5")).toBe("STILL_OPEN");
    expect(openMarkOf(finish({ unmentioned: "N6" }), "N6")).toBe("NOT_CHECKED");
    expect(openMarkOf(finish({ unmentioned: "N8" }), "N8")).toBe("FOUND_LEFT_OUT");
    expect(openMarkOf(finish({ unmentioned: "N10" }), "N10")).toBe("FOUND_LEFT_OUT");
    expect(finish({ unmentioned: "N9" }).endGame.open).toContainEqual({ text: gapPointText, mark: "NOT_CHECKED", would_change: null, dig: { ref: "N9", path_id: null } });
    expect(finish({ unmentioned: "N1" }).endGame.open).toEqual([]);
  });

  it("the order is the open lines, the findings, then the entries in the notebook's order; an entry an open line covers is not listed again", () => {
    const { open } = finish({ stillOpenLineRestsOnOpenEntry: true, alsoUnmentioned: ["N9", "N4"],
      standing: [{ line: null, entry: null, text: "No tin is named." }, { line: "L2", entry: null, text: "It may collapse." }] }).endGame;
    expect(open.map((item) => item.text)).toEqual(["Leave it to rise in the cold — It may collapse.", "Keep the butter as it is", "No tin is named.",
      "The oven is too hot.", gapPointText]);
  });

  it("what is set aside carries the writer's reason, and an example not read in full its own", () => {
    expect(finish({}).endGame.set_aside[0]).toEqual({ what: "The oven is too hot.", why: "it is not needed here", reason: null });
    expect(finish({ setAside: ["N1", "not needed"] }).endGame.set_aside.map((item) => item.what)).not.toContain("A full recipe for one large panettone.");
    const notRead = finish({ exampleNotRead: true }).endGame;
    expect(notRead.set_aside).toContainEqual({ what: "Example page", why: null, reason: "NOT_READ_IN_FULL" });
    expect(notRead.set_aside.filter((item) => item.what === "Example page")).toHaveLength(1);
    expect(notRead.open).toEqual([]);
  });

  it("no sentence written for an AI is stored, whatever the gaps", () => {
    expect(new Set(endGameGaps(everyGapKindAtOnce).map((gap) => gap.kind))).toEqual(new Set(["SETTLED_MISSING", "SETTLED_AMOUNT_DIFFERS", "OPEN_NOT_SHOWN",
      "EXAMPLE_NOT_PLACED", "ENTRY_NOT_ACCOUNTED", "AMOUNT_NOT_FOUND"]));
    expect(JSON.stringify(finish(everyGapKindAtOnce).endGame)).not.toMatch(/The notebook|This line gives an amount|The answer does not say/u);
  });
});

describe("finishEndGame over 200 generated drafts", () => {
  it("drops no entry and always gives an end game and a notebook that can be stored", () => {
    for (const sample of samples) {
      const { endGame, notebook } = finish(sample);
      expect(unplacedEntriesOf(sample, endGame)).toEqual([]);
      expect(EndGameSchema.safeParse(endGame).success).toBe(true);
      expect(NotebookSchema.safeParse(notebook).success).toBe(true);
      expect(notebook.entries).toEqual(sample.notebook.entries);
    }
  });

  it("the drafts are varied: some leave entries out, some leave none", () => {
    const left = samples.map((sample) => sample.notebook.entries.filter((item) => !coveredByDraft(sample, item)).length);
    expect(Math.max(...left)).toBeGreaterThan(3);
    expect(left).toContain(0);
  });
});

describe("what a path left disputed, or refused with a reason, in the finished answer (stage 2)", () => {
  const items: readonly NotebookEntry[] = [entry(1, "BRIEF", "FOUND", "A full recipe."), entry(2, "SETTLED", "OPEN", "Butter: 180 g", { other: "200 g" }),
    entry(3, "SETTLED", "OPEN", "Yeast: 7 g"), entry(4, "ATTACK", "SET_ASIDE", "The tin is too small.", { attack: "UNANSWERED", what: "Use a larger tin", reason: "It holds one loaf." }),
    entry(5, "ATTACK", "OPEN", "The oven is too hot.", { attack: "DISPUTED", what: "Bake it colder", reason: "It dries out." }),
    entry(6, "ATTACK", "SET_ASIDE", "Rest it longer.", { attack: "ANSWERED", what: "A longer rest", reason: "The dough is ready." })];
  const caseOf = (lines: readonly DraftLine[], named: readonly DraftEntry[] = []): Finish => {
    const base = caseWith("Butter: 180 g", "Butter: 180 g");
    return { ...base, draft: { ...base.draft, parts: [{ heading: null, lines }], entries: named }, notebook: { ...base.notebook, entries: [...items] },
      textsOfRef: new Map(items.map((item) => [item.ref, [item.text, ...(item.other === undefined ? [] : [item.other])]])) };
  };

  it("an answer that says a disputed item as settled is told so, and the item is listed as open with its other side", () => {
    const sample = caseOf([line("Butter: 180 g", { rests_on: ["N2"] }), line("Yeast: 7 g", { rests_on: ["N3"] })]);
    expect(endGameGaps(sample).map((gap) => `${gap.kind} ${gap.entry ?? ""}`)).toEqual(["OPEN_NOT_SHOWN N2", "OPEN_NOT_SHOWN N3", "OPEN_NOT_SHOWN N5"]);
    expect(finish(sample).endGame.open.map((one) => [one.text, one.mark])).toEqual([["Butter: 180 g (200 g)", "STILL_OPEN"], ["Yeast: 7 g", "STILL_OPEN"], ["The oven is too hot.", "STILL_OPEN"]]);
  });

  it("shown as open it is in its place, both amounts argued", () => {
    const sample = caseOf([line("Butter: 180 g", { state: "STILL_OPEN", other: "200 g", rests_on: ["N2"] })]);
    expect(finish(sample).endGame.parts[0]!.lines[0]).toMatchObject({ state: "STILL_OPEN", other: "200 g", unargued_amount: false });
  });

  // Task 33a brings these entries; Task 34 makes this case true. No round argued them, or the path itself said why it left them, so nothing is wrong
  // with an answer that names none of them, and a gap may cost a repair: they are only listed.
  it("an entry nobody argued, or that its path set aside, asks for no repair when the writer names it nowhere", () => {
    const left: readonly NotebookEntry[] = [
      entry(2, "CONFLICT", "NOT_ARGUED", "The formula — Butter: 180 g / The schedule — Butter: 200 g", { leftover: "CONFLICT", about: ["N8", "N9"] }),
      entry(3, "PATH_FAILED", "NOT_ARGUED", "Which tin?", { leftover: "MISSING_PART" }),
      entry(4, "ATTACK", "NOT_ARGUED", "The rise is too short.", { attack: "ANSWERED", what: "A longer rise", reason: "It is the schedule's.", leftover: "MISPLACED", belongs_to: "b2" }),
      entry(5, "ATTACK", "SET_ASIDE", "Bake it with steam.", { attack: "ANSWERED", what: "Steam", reason: "A home oven has none." })];
    const base = caseOf([]);
    expect(endGameGaps({ ...base, notebook: { ...base.notebook, entries: [...left] } }).map((gap) => `${gap.kind} ${gap.entry ?? ""}`)).toEqual([]);
  });

  it("an objection its path took is in its place where an item that rests on it is, also when the writer names it nowhere", () => {
    const taken = (answer: string, id: string) => {
      const base = caseOf([line(answer, { rests_on: ["N2"] })]);
      return { ...base, notebook: { ...base.notebook, entries: [entry(2, "SETTLED", "SETTLED", "Butter: 200 g", { path_id: "b1", node_ids: ["a-1"] }),
        entry(3, "ATTACK", "ARGUED", "180 g is too little, use 200 g.", { path_id: "b1", node_ids: [id, "r-1"] })] }, textsOfRef: new Map([["N2", ["Butter: 200 g"]]]) } satisfies Finish;
    };
    expect(gapNames(taken("Butter: 200 g", "A-1"))).toEqual([]);
    expect(finish(taken("Butter: 200 g", "A-1")).endGame.open).toEqual([]);
    // Its item is not in the answer, or rests on another point: it is asked after as before.
    expect(gapNames(taken("Fold in the peel", "a-1"))).toEqual(["SETTLED_MISSING N2", "ENTRY_NOT_ACCOUNTED N3"]);
    expect(gapNames(taken("Butter: 200 g", "a-9"))).toEqual(["ENTRY_NOT_ACCOUNTED N3"]);
  });

  it("a refused objection the writer says it used, on no line, still stands under what was set aside with its reason, and asks for no repair; on a line, it is not listed", () => {
    const refused = entry(2, "ATTACK", "SET_ASIDE", "Bake it with steam.", { attack: "ANSWERED", what: "Steam", reason: "A home oven has none." });
    const told = (restsOn: readonly string[]) => {
      const base = caseOf([]);
      const input: Finish = { ...base, draft: { ...base.draft, parts: [{ heading: null, lines: [line("Bake it dry", { rests_on: restsOn })] }], entries: [used("N2")] }, notebook: { ...base.notebook, entries: [refused] } };
      return { gaps: endGameGaps(input), aside: finish(input).endGame.set_aside };
    };
    expect(told([])).toEqual({ gaps: [], aside: [{ what: "Steam", why: "A home oven has none.", reason: null }] });
    expect(told(["N2"])).toEqual({ gaps: [], aside: [] });
  });

  it("what the path refused with a reason, and the answer says nothing of, is set aside with that reason; the writer's own reason stands before it", () => {
    const asideOf = (sample: Finish) => finish(sample).endGame.set_aside;
    expect(asideOf(caseOf([]))).toEqual([{ what: "Use a larger tin", why: "It holds one loaf.", reason: null }, { what: "A longer rest", why: "The dough is ready.", reason: null }]);
    expect(asideOf(caseOf([], [aside("N4", "The tin of the question is larger.")]))[0]).toEqual({ what: "Use a larger tin", why: "The tin of the question is larger.", reason: null });
    expect(finish(caseOf([])).endGame.open.map((one) => one.text)).not.toContain("The tin is too small.");
    expect(EndGameSchema.safeParse(finish(caseOf([line("Bake it.")])).endGame).success).toBe(true);
  });
});

describe("every kind of leftover has its place, with what it would change (stage 2, Task 34)", () => {
  const RICHER = "The crumb would be richer.";
  const PAGE = { title: "A home panettone", site: "bakery.example", link: "https://bakery.example/panettone" };
  const item = entry(2, "SETTLED", "SETTLED", "Butter: 180 g", { path_id: "b1", path: "The formula" });
  const conflict = entry(9, "CONFLICT", "NOT_ARGUED", "\u2068The formula — Butter: 180 g\u2069 / \u2068The schedule — Butter: 200 g\u2069", { leftover: "CONFLICT", about: ["N2", "N3"] });
  const misplaced = entry(7, "ATTACK", "NOT_ARGUED", "The rise is too short.", { attack: "UNANSWERED", path_id: "b1", path: "The formula", leftover: "MISPLACED", belongs_to: "b2",
    what: "A longer rise", reason: "It is the schedule's." });
  const untaken = entry(10, "ATTACK", "NOT_ARGUED", "Use 170 g of butter.", { attack: "UNANSWERED", path_id: "b1", path: "The formula", leftover: "UNTAKEN_FIX" });
  const noAnswer = entry(11, "PATH_FAILED", "NOT_ARGUED", "Which tin?", { path_id: "b3", path: "The tin", leftover: "MISSING_PART" });
  const example = entry(6, "EXAMPLE", "FOUND", "A home panettone", { path_id: "b1", path: "The formula", page: PAGE, leftover: "UNUSED_EXAMPLE" });
  const refused = entry(8, "ATTACK", "SET_ASIDE", "Bake it with steam for ten minutes.", { attack: "ANSWERED", path_id: "b1", path: "The formula", what: "Baking with steam", reason: "A home oven has no steam." });
  const argued = (one: NotebookEntry): NotebookEntry => ({ ...one, status: "ARGUED", attack: null, argument: "The schedule needs more.", reply: "Then take 170 g." });
  const disagreed = (one: NotebookEntry): NotebookEntry => ({ ...argued(one), status: "OPEN", other: "Butter: 200 g" });

  type Said = Readonly<{ lines?: readonly DraftLine[]; choices?: readonly string[]; named?: readonly DraftEntry[]; wouldChange?: EndGameDraft["would_change"]; refused?: readonly string[]; standing?: readonly EndGameStanding[] }>;
  /** An answer beside `entries` that shows the settled butter, and else says what `said` holds. */
  const answer = (entries: readonly NotebookEntry[], said: Said = {}): Finish => {
    const base = caseWith("Butter: 180 g", "Butter: 180 g");
    const all = entries.some((one) => one.ref === "N2") ? entries : [item, ...entries];
    return { ...base, notebook: { ...base.notebook, entries: [...all] }, standing: said.standing ?? [],
      textsOfRef: new Map(all.map((one) => [one.ref, [one.text, ...(one.other === undefined ? [] : [one.other])]])),
      draft: { ...base.draft, parts: [{ heading: null, lines: said.lines ?? [line("Butter: 180 g", { rests_on: ["N2"] })] }], entries: said.named ?? [], would_change: said.wouldChange ?? [],
        would_change_refused: said.refused ?? [], choices: said.choices === undefined ? [] : [{ choice: "180 g", why: "It holds.", rests_on: said.choices }] } };
  };
  const openOf = (sample: Finish) => finish(sample).endGame.open;
  const asideOf = (sample: Finish) => finish(sample).endGame.set_aside;

  it("one nobody argued is there once as not checked, with what it would change and where to dig, also when the writer chose a side; it asks for no repair", () => {
    const told = { text: conflict.text, mark: "NOT_CHECKED", would_change: RICHER, dig: { ref: "N9", path_id: null } };
    const wouldChange = [{ entry: "N9", text: RICHER }];
    for (const said of [{}, { choices: ["N9"] }, { named: [used("N9")] }, { named: [aside("N9", "The formula is baked more often.")] },
      { lines: [line("Butter: 180 g", { rests_on: ["N2", "N9"] })] }] satisfies Said[]) {
      const sample = answer([conflict], { ...said, wouldChange });
      expect(openOf(sample), JSON.stringify(said)).toEqual([told]);
      expect(asideOf(sample)).toEqual([]);
      expect(gapNames(sample)).toEqual([]);
    }
  });

  it("an objection that belongs to another path is not checked, and is dug on the path it belongs to; the path's own reason is not told", () => {
    const sample = answer([misplaced, untaken, noAnswer]);
    expect(openOf(sample)).toEqual([{ text: misplaced.text, mark: "NOT_CHECKED", would_change: null, dig: { ref: "N7", path_id: "b2" } },
      { text: untaken.text, mark: "NOT_CHECKED", would_change: null, dig: { ref: "N10", path_id: "b1" } }, { text: "Which tin?", mark: "NOT_CHECKED", would_change: null, dig: { ref: "N11", path_id: "b3" } }]);
    expect(asideOf(sample)).toEqual([]);
    expect(JSON.stringify(finish(sample).endGame)).not.toContain("schedule's");
    expect(gapNames(sample)).toEqual([]);
  });

  it("a path a dig added has no place to dig from, only its entry's", () => {
    for (const path_id of ["b1@22222222-2222-4222-8222-222222222222", "more-kp07"]) {
      expect(openOf(answer([{ ...noAnswer, path_id }]))[0]!.dig).toEqual({ ref: "N11", path_id: null });
    }
  });

  it("one its path refused is set aside with the path's reason, in a few words, unless a line or a choice rests on it; the writer's own reason goes before", () => {
    expect(asideOf(answer([refused]))).toEqual([{ what: "Baking with steam", why: "A home oven has no steam.", reason: null }]);
    expect(asideOf(answer([{ ...refused, leftover: "UNTAKEN_FIX" }]))).toHaveLength(1);
    expect(asideOf(answer([refused], { named: [used("N8")] }))).toHaveLength(1);
    expect(asideOf(answer([refused], { named: [aside("N8", "It cannot be done at home.")] }))).toEqual([{ what: "Baking with steam", why: "It cannot be done at home.", reason: null }]);
    expect(asideOf(answer([refused], { lines: [line("Butter: 180 g", { rests_on: ["N2", "N8"] })] }))).toEqual([]);
    expect(asideOf(answer([refused], { choices: ["N8"] }))).toEqual([]);
    expect(openOf(answer([refused]))).toEqual([]);
    expect(gapNames(answer([refused]))).toEqual([]);
    // One set aside without a reason, which code never makes, is not dropped either.
    const { what: _what, ...bare } = refused;
    expect(openOf(answer([{ ...bare, reason: null }]))).toMatchObject([{ text: refused.text, mark: "FOUND_LEFT_OUT" }]);
  });

  it("one refused in the form of the first part of stage 2, which says so by its reason alone, is set aside too, not listed as open; another path's, a disputed one and one two AIs argued are not", () => {
    const { leftover: _none, ...old } = { ...refused, leftover: undefined };
    for (const one of [{ ...old, status: "ARGUED" }, { ...old, status: "NOT_ARGUED", attack: "UNANSWERED" }] satisfies NotebookEntry[]) {
      expect(asideOf(answer([one]))).toEqual([{ what: "Baking with steam", why: "A home oven has no steam.", reason: null }]);
      expect(openOf(answer([one]))).toEqual([]);
      expect(asideOf(answer([one], { choices: ["N8"] }))).toEqual([]);
    }
    expect(asideOf(answer([misplaced, { ...old, ref: "N18", status: "OPEN", attack: "DISPUTED" }, argued({ ...old, ref: "N19", leftover: "UNTAKEN_FIX" })]))).toEqual([]);
  });

  it("an example nobody used keeps its own rule and mark, and can be dug", () => {
    expect(gapNames(answer([example]))).toEqual(["EXAMPLE_NOT_PLACED N6"]);
    expect(openOf(answer([example]))).toEqual([{ text: "A home panettone", mark: "FOUND_LEFT_OUT", would_change: null, dig: { ref: "N6", path_id: "b1" } }]);
    expect(openOf(answer([example], { named: [aside("N6", "It is for a small tin.")] }))).toEqual([]);
  });

  it("two examples of one page that would read the same are one line, in either list; of two pages of one name, two", () => {
    const [twin, elsewhere] = [{ ...example, ref: "N16" }, { ...example, ref: "N17", page: { ...PAGE, site: "oven.example", link: "https://oven.example/panettone" } }];
    const lost = (one: NotebookEntry): NotebookEntry => ({ ...one, status: "SET_ASIDE" });
    expect(openOf(answer([example, twin])).map((one) => one.dig)).toEqual([{ ref: "N6", path_id: "b1" }]);
    expect(openOf(answer([example, twin, elsewhere])).map((one) => one.dig?.ref)).toEqual(["N6", "N17"]);
    expect(asideOf(answer([lost(example), lost(twin)]))).toEqual([{ what: "A home panettone", why: null, reason: "NOT_READ_IN_FULL" }]);
    expect(asideOf(answer([lost(example), lost(twin), lost(elsewhere)]))).toHaveLength(2);
    expect(asideOf(answer([example, twin], { named: [aside("N6", "For a small tin."), aside("N16", "For a small tin.")] }))).toHaveLength(1);
    expect(asideOf(answer([example, twin], { named: [aside("N6", "For a small tin."), aside("N16", "It has no times.")] }))).toHaveLength(2);
    // Another mark, or a page whose address is not known and whose site or title differs, is another line.
    expect([openOf(answer([example, lost(twin)])).length, asideOf(answer([example, lost(twin)])).length]).toEqual([1, 1]);
    const unknown = { ...PAGE, link: null };
    expect(openOf(answer([{ ...example, page: unknown }, { ...twin, page: unknown }]))).toHaveLength(1);
    expect(openOf(answer([{ ...example, page: unknown }, { ...elsewhere, page: { ...unknown, site: "oven.example" } }]))).toHaveLength(2);
    expect(openOf(answer([{ ...example, page: { ...unknown, title: null } }, { ...twin, page: { ...unknown, title: null } }]))).toHaveLength(2);
    // Two objections in the same words stay two: only a page can be one.
    expect(asideOf(answer([refused, { ...refused, ref: "N18" }]))).toHaveLength(2);
  });

  it("one two AIs argued: agreed, it is no open point; not agreed, it is still open unless a line shows it, and asks for no repair", () => {
    expect(openOf(answer([argued(conflict)], { choices: ["N9"] }))).toEqual([]);
    const still = { text: `${conflict.text} (Butter: 200 g)`, mark: "STILL_OPEN", would_change: null, dig: { ref: "N9", path_id: null } };
    for (const said of [{}, { choices: ["N9"] }, { named: [used("N9")] }, { lines: [line("Butter: 180 g", { rests_on: ["N2", "N9"] })] }] satisfies Said[]) {
      expect(openOf(answer([disagreed(conflict)], said)), JSON.stringify(said)).toEqual([still]);
      expect(gapNames(answer([disagreed(conflict)], said))).toEqual([]);
    }
    const shown = answer([disagreed(conflict)], { lines: [line("Butter: 180 g", { state: "STILL_OPEN", why: "Two AIs did not agree.", other: "200 g", rests_on: ["N2", "N9"] })] });
    expect(openOf(shown)).toEqual([{ text: "Butter: 180 g (200 g) — Two AIs did not agree.", mark: "STILL_OPEN", would_change: null, dig: { ref: "N9", path_id: null } }]);
    expect(gapNames(answer([argued(conflict)], { lines: [line("Butter: 170 g", { rests_on: ["N9"] })], named: [aside("N2", "Too much.")] }))).toEqual(["AMOUNT_NOT_FOUND L1"]);
  });

  // The review of the whole, 25 Dec 2026 (A-I3): the design keeps such a point open, so the writer alone cannot set it aside.
  it("one two AIs argued without agreeing stays open when the writer sets it aside with a reason, a page's example too; it asks for no repair, and one they agreed on may be set aside", () => {
    const WHY = "It is the usual amount.";
    const still = { text: `${conflict.text} (Butter: 200 g)`, mark: "STILL_OPEN", would_change: RICHER, dig: { ref: "N9", path_id: null } };
    const sample = answer([disagreed(conflict)], { named: [aside("N9", WHY)], wouldChange: [{ entry: "N9", text: RICHER }] });
    expect([openOf(sample), asideOf(sample), gapNames(sample)]).toEqual([[still], [], []]);
    const page = answer([{ ...example, status: "OPEN" }], { named: [aside("N6", WHY)] });
    expect([openOf(page).map((one) => [one.text, one.mark]), asideOf(page), gapNames(page)]).toEqual([[["A home panettone", "STILL_OPEN"]], [], []]);
    // Shown on an open line it is told there, and once.
    const shown = answer([disagreed(conflict)], { lines: [line("Butter: 180 g", { state: "STILL_OPEN", why: "Two AIs did not agree.", other: "200 g", rests_on: ["N2", "N9"] })], named: [aside("N9", WHY)] });
    expect([openOf(shown).map((one) => one.text), asideOf(shown)]).toEqual([["Butter: 180 g (200 g) — Two AIs did not agree."], []]);
    const agreed = answer([argued(conflict)], { named: [aside("N9", WHY)] });
    expect([openOf(agreed), asideOf(agreed)]).toEqual([[], [{ what: conflict.text, why: WHY, reason: null }]]);
  });

  describe("the other side of a disputed item", () => {
    const disputed = (other?: string): NotebookEntry => ({ ...item, status: "OPEN", ...(other === undefined ? {} : { other }) });
    const open = (text: string, over: Partial<DraftLine> = {}): DraftLine => line(text, { state: "STILL_OPEN", rests_on: ["N2"], ...over });
    const others = (sample: Finish) => finish(sample).endGame.parts[0]!.lines.map((one) => one.other);

    it("is put on the open line that rests on the item and gives none, once", () => {
      const sample = answer([disputed("200 g")], { lines: [open("Butter: 180 g")] });
      expect(others(sample)).toEqual(["200 g"]);
      expect(openOf(sample)).toEqual([{ text: "Butter: 180 g (200 g)", mark: "STILL_OPEN", would_change: null, dig: { ref: "N2", path_id: "b1" } }]);
      expect(finish(sample).endGame.parts[0]!.lines[0]!.unargued_amount).toBe(false);
      expect(others(answer([disputed("200 g")], { lines: [open("Butter: 180 g"), open("Fold it in slowly")] }))).toEqual(["200 g", null]);
      // A finding that opens the line opens it for this too.
      expect(others(answer([disputed("200 g")], { lines: [line("Butter: 180 g", { rests_on: ["N2"] })], standing: [{ line: "L1", entry: null, text: "It may collapse." }] }))).toEqual(["200 g"]);
    });

    it("the writer's own words for it stay, and a line that says it already gets nothing", () => {
      expect(others(answer([disputed("200 g")], { lines: [open("Butter: 180 g", { other: "or 200 g" })] }))).toEqual(["or 200 g"]);
      expect(others(answer([disputed("200 g")], { lines: [open("Butter: 180g or 200g")] }))).toEqual([null]);
      // It says only the other side: the item itself is then told whole.
      const only = answer([disputed("200 g")], { lines: [open("Butter: 200 g")] });
      expect(others(only)).toEqual([null]);
      expect(openOf(only).map((one) => one.text)).toEqual(["Butter: 200 g", "Butter: 180 g (200 g)"]);
    });

    it("one too long for a line, or of more lines, stands whole in the open list and not on the line", () => {
      for (const other of [`Butter: 200 g ${"x".repeat(900)}`, `Butter: 200 g\n${"x".repeat(80)}`]) {
        const sample = answer([disputed(other)], { lines: [open("Butter: 180 g", { why: "Two bakes differ." })] });
        expect(others(sample)).toEqual([null]);
        expect(openOf(sample).map((one) => one.text)).toEqual([`Butter: 180 g (${other}) — Two bakes differ.`]);
        expect(EndGameSchema.safeParse(finish(sample).endGame).success).toBe(true);
      }
    });

    it("of two disputed items under one line, neither is put on it: each is told whole", () => {
      const sugar = entry(3, "SETTLED", "OPEN", "Sugar: 90 g", { path_id: "b2", other: "120 g" });
      const sample = answer([disputed("200 g"), sugar], { lines: [open("Cream the butter and the sugar", { rests_on: ["N2", "N3"] })] });
      expect(others(sample)).toEqual([null]);
      expect(openOf(sample).map((one) => [one.text, one.dig])).toEqual([["Cream the butter and the sugar", { ref: "N2", path_id: "b1" }],
        ["Butter: 180 g (200 g)", { ref: "N2", path_id: "b1" }], ["Sugar: 90 g (120 g)", { ref: "N3", path_id: "b2" }]]);
    });

    it("the writer's other option for one of two disputed items does not hide the other one's", () => {
      const sugar = entry(3, "SETTLED", "OPEN", "Sugar: 90 g", { path_id: "b2", other: "120 g" });
      const sample = answer([disputed("200 g"), sugar], { lines: [open("Cream butter, 180 g, with the sugar", { other: "200 g", rests_on: ["N2", "N3"] })] });
      expect(openOf(sample).map((one) => one.text)).toEqual(["Cream butter, 180 g, with the sugar (200 g)", "Sugar: 90 g (120 g)"]);
    });

    it("an item without one asks for none: no gap, and nothing after the line", () => {
      const sample = answer([disputed()], { lines: [open("Butter: 180 g")] });
      expect([gapNames(sample), others(sample), openOf(sample).map((one) => one.text)]).toEqual([[], [null], ["Butter: 180 g"]]);
    });

    it("never makes an answer that fitted too long: without room it is told in the open list alone", () => {
      const filler = Array.from({ length: 30 }, (_, at) => line(`${String.fromCodePoint(97 + at % 26)} `.repeat(200).trimEnd(), { state: "NOT_ARGUED" }));
      const full = answer([disputed("200 g")], { lines: [open("Butter: 180 g"), ...filler.slice(0, 29), line("y".repeat(330), { state: "NOT_ARGUED" })] });
      const first = endGamePlainTexts(finish(full).endGame)[0].length;
      expect(first).toBeLessThanOrEqual(12_000);
      expect(first).toBeGreaterThan(12_000 - " (200 g)".length);
      expect(others(full)[0]).toBeNull();
      expect(endGamePlainFits(finish(full).endGame)).toBe(true);
      expect(openOf(full)[0]!.text).toBe("Butter: 180 g (200 g)");
    });
  });

  it("an open line takes what its first entry with a word on it would change, and is dug there; else from its first entry not settled, else its first entry's path", () => {
    const gap = entry(12, "GAP", "NOT_ARGUED", "How long does it keep?", { leftover: "MISSING_PART" });
    const open = (rests_on: readonly string[], wouldChange: EndGameDraft["would_change"] = []) =>
      openOf(answer([misplaced, conflict, gap], { lines: [line("Rest it longer", { state: "STILL_OPEN", rests_on })], wouldChange, named: [aside("N2", "Not needed.")] }))[0]!;
    expect(open(["N2", "N7", "N9"], [{ entry: "N7", text: null }, { entry: "N9", text: RICHER }])).toMatchObject({ would_change: RICHER, dig: { ref: "N9", path_id: null } });
    expect(open(["N2", "N7", "N9"])).toMatchObject({ would_change: null, dig: { ref: "N7", path_id: "b2" } });
    expect(open(["A1", "N2"])).toMatchObject({ would_change: null, dig: { ref: null, path_id: "b1" } });
    expect(open([])).toMatchObject({ would_change: null, dig: { ref: null, path_id: null } });
  });

  it("a finding is dug from its line's path and names no entry; what the debate settled is never dug", () => {
    const twice = answer([], { standing: [{ line: "L1", entry: null, text: "It may collapse." }, { line: "L1", entry: null, text: "It may burn." }] });
    expect(openOf(twice).map((one) => one.dig)).toEqual([{ ref: null, path_id: "b1" }, { ref: null, path_id: "b1" }]);
    const left = openOf(answer([], { lines: [line("Bake it.")] }));
    expect(left).toEqual([{ text: "Butter: 180 g", mark: "SETTLED_LEFT_OUT", would_change: null }]);
  });

  it("counts, for the log, the lines code refused and the points the writer named nowhere, apart; a point that would change nothing is neither", () => {
    const counts = (said: Said, ...entries: NotebookEntry[]) => { const { draft, notebook } = answer(entries, said); return wouldChangeCountsOf(draft, notebook); };
    expect(counts({}, misplaced, conflict, refused, example)).toEqual({ refused: 0, forgotten: 2 });
    expect(counts({ wouldChange: [{ entry: "N7", text: null }], refused: ["N9"] }, misplaced, conflict)).toEqual({ refused: 1, forgotten: 0 });
    expect(counts({ wouldChange: [{ entry: "N7", text: RICHER }] }, misplaced)).toEqual({ refused: 0, forgotten: 0 });
  });

  /** 200 drafts beside a notebook with every kind of leftover, argued or not. */
  const LEFT: readonly (readonly NotebookEntry[])[] = [[conflict, misplaced, untaken, noAnswer, example, refused], [disagreed(conflict), argued(misplaced), { ...item, status: "OPEN", other: "200 g" }, refused, { ...example, status: "SET_ASIDE" }]];
  const mixed: readonly Finish[] = samples.flatMap((sample, at) => {
    const names = LEFT[at % 2]!;
    const refs = names.map((one) => one.ref);
    const taken = new Set(refs);
    const entries = [...sample.notebook.entries.filter((one) => !taken.has(one.ref)), ...names];
    const wouldChange = refs.filter((_, index) => (at + index) % 3 === 0).map((ref) => ({ entry: ref, text: (at + Number(ref.slice(1))) % 2 === 0 ? RICHER : null }));
    return [{ ...sample, notebook: { ...sample.notebook, entries }, draft: { ...sample.draft, would_change: wouldChange }, textsOfRef: new Map(entries.map((one) => [one.ref, [one.text]])) }];
  });

  it("over 200 drafts: nothing disappears, the answer reads back the same, and its texts too", () => {
    for (const sample of mixed) {
      const { endGame } = finish(sample);
      expect(EndGameSchema.safeParse(endGame).success).toBe(true);
      expect(endGameAsReadBack(endGame)).toEqual(endGame);
      expect(endGamePlainTexts(endGameAsReadBack(endGame))).toEqual(endGamePlainTexts(endGame));
      for (const one of sample.notebook.entries) {
        const resting = sample.draft.parts.flatMap((part) => part.lines).some((held) => held.rests_on.includes(one.ref)) || sample.draft.choices.some((choice) => choice.rests_on.includes(one.ref));
        const asideHere = endGame.set_aside.some((held) => held.what === (one.what ?? one.text));
        const openHere = endGame.open.filter((held) => held.text === one.text || held.text === `${one.text} (${one.other ?? ""})`);
        const nobodyArgued = one.leftover !== undefined && one.argument === undefined && one.status === "NOT_ARGUED";
        if (nobodyArgued) expect(openHere.map((held) => held.mark), one.ref).toEqual(["NOT_CHECKED"]);
        else if (one.status === "SET_ASIDE") expect(asideHere || resting, one.ref).toBe(true);
        else if (one.kind !== "BRIEF") expect(asideHere || resting || openHere.length > 0 || sample.draft.entries.some((named) => named.entry === one.ref && named.used), one.ref).toBe(true);
      }
      for (const held of endGame.open) expect(held.dig === undefined, held.text).toBe(held.mark === "SETTLED_LEFT_OUT");
    }
  });

  it("code never reports a gap about a leftover that it would not report about the same entry without the mark: no more repairs than before", () => {
    const names = (sample: Finish) => endGameGaps(sample).map((gap) => `${gap.kind} ${gap.entry ?? gap.line ?? ""}`);
    let fewer = 0;
    for (const sample of mixed) {
      const unmarked = { ...sample, notebook: { ...sample.notebook, entries: sample.notebook.entries.map(({ leftover: _kind, argument: _one, reply: _other, about: _about, belongs_to: _to, ...one }) => one) } };
      const [now, before] = [names(sample), names(unmarked)];
      expect(now.filter((name) => !before.includes(name))).toEqual([]);
      fewer += before.length - now.length;
    }
    expect(fewer).toBeGreaterThan(0);
  });
});
