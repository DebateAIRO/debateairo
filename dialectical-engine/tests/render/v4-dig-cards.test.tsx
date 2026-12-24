// @vitest-environment jsdom

import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import type { AskRoom } from "../../apps/ui/lib/billing/room.js";
import { heldSessionCookie } from "../../apps/ui/lib/contractClient.js";
import { pageLoaded } from "../../apps/ui/lib/pageAccount.js";
import { closeSignInAgain, hostSignInAgain, readSignInAgain, signInAgainPageOpened } from "../../apps/ui/lib/signInAgain.js";
import { DIG_UNDO_MS } from "../../apps/ui/lib/v4/digUndo.js";
import {
  AnswerSchema, type Answer, type AnswerBranch, type DigSuggestion, type PathOutcome, type StartCombineRequest, type StartCombineResponse,
  openQuestionPickOf
} from "../../packages/contract/src/index.js";
import {
  advance, branch, buttonsNamed, CATALOG, click, expandBranch, harness, mountMap, openPath, page, panel, PATHS, resetHarness, seededAnswer, settle,
  tray, typeInto, unmountMap
} from "./v4-debate-harness.js";
import { holdSessionCookies } from "../support/sessionCookie.js";

vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));
// Task 79: the start step's combine call stands in (the contract client is the real one for everything else).
const standIn = vi.hoisted(() => ({ combine: null as null | ((input: unknown, signal?: AbortSignal) => Promise<unknown>) }));
vi.mock("@/lib/api", async (original) => {
  const real = await original<Record<string, unknown>>();
  const client = real.contractClient as object;
  return {
    ...real,
    contractClient: new Proxy(client, {
      get: (target, key) => (key === "startPathCombine" && standIn.combine !== null ? standIn.combine : Reflect.get(target, key))
    })
  };
});

/*
 * A place's cards on the person's own map as the ticked list: each ticked card is a path of its own, linked ones are one path, an AI
 * writes the joined words only when asked (by its button, or by the dig itself once its Undo time is over), and the dig goes with exactly
 * what the list shows. Only the reads, the ask and the AI's call are stand-ins; every text and share is made up.
 */

const word = (key: string, values: Record<string, string | number> = {}): string =>
  Object.entries(values).reduce((line, [name, value]) => line.replaceAll(`{${name}}`, String(value)), CATALOG[key]!);
const trayButton = (percent: number): string => `${CATALOG["v4.dig.trayDigThese"]} · ${word("v4.undo.barShare", { percent })}`;
const ROOTS = ["n-mix", "n-renew", "n-nuclear", "n-smr"] as const;
/** Every button's words under `within`, as buttonsNamed reads them (so a failure names what the page says instead). */
const buttonsOf = (within: ParentNode): string[] =>
  [...within.querySelectorAll("button")].map((button) => (button.textContent ?? "").replace(/\s+/g, " ").trim());

function room(extra: Partial<AskRoom> & Readonly<Record<string, unknown>> = {}): AskRoom {
  return { room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: "PLUS", ...extra } as AskRoom;
}

const ready = (line: string): PathOutcome => ({
  state: "READY", text: { line, summary: `Summary of ${line}`, fate: "HELD_UP" }, what_changed: [], view: null, trust: "SURE", rests_on: []
} as PathOutcome);

/**
 * The seeded answer with one more made-up dig suggestion under the renewables path, so three can be picked there (the tray shows
 * from the second pick, and a dig's picks are of one path).
 */
function withThirdPick(answer: Answer): Answer {
  const web = answer.web;
  if (web === undefined || web === null) throw new Error("the seeded answer has a web part");
  return {
    ...answer,
    web: {
      ...web,
      paths: web.paths.map((path) => (path.position_ref !== "n-renew" ? path : {
        ...path,
        suggestions: [...path.suggestions, { suggestion_id: "renew-extra-for", kind: "HELPS_MAIN_QUESTION" as const, side: "FOR" as const,
          text: "How often does a cold, windless week come in a northern winter?", places: ["path:n-renew"] }]
      }))
    }
  };
}

/**
 * The served answer of a path debate whose four chosen paths are the seeded answer's four positions (b1..b4 rooted at them); the
 * web part's paths and the places of their suggestions follow, as a v2 run serves them (`path:b<n>`).
 */
function v2Answer(runId: string): Answer {
  const seeded = withThirdPick(seededAnswer(runId));
  const pathOf = (ref: string): string => {
    const at = ROOTS.indexOf(ref as (typeof ROOTS)[number]);
    return at < 0 ? ref : `b${at + 1}`;
  };
  const web = seeded.web === undefined || seeded.web === null ? seeded.web : {
    ...seeded.web,
    paths: seeded.web.paths.map((path) => ({
      ...path,
      position_ref: pathOf(path.position_ref),
      suggestions: path.suggestions.map((suggestion) => ({
        ...suggestion, places: suggestion.places.map((place) => (place.startsWith("path:") ? `path:${pathOf(place.slice(5))}` : place))
      }))
    }))
  };
  return AnswerSchema.parse({
    ...seeded,
    web,
    branches: {
      source: "MENU", width: 5,
      paths: ROOTS.map((root, index): AnswerBranch => ({
        path_id: `b${index + 1}`, order: index + 1, title: `Path ${index + 1}`, question: `What about path ${index + 1}?`, author: "AI_SUGGESTION",
        viewpoints: [{ title: `Path ${index + 1}`, question: `What about path ${index + 1}?`, own: false }],
        state: "ARGUED", root_node_id: root, outcome: ready(`Line of path ${index + 1}.`)
      })),
      more: [], also_raised: [], main_trust: "SURE", carry_on_to_report: false
    }
  });
}

/** Opens a path in the panel: a path debate's by its path card, an R22 debate's by its tree card. */
async function openOn(paths: boolean, index: number): Promise<void> {
  if (!paths) return openPath(index);
  await click(page().querySelector<HTMLButtonElement>(`[data-path-card="b${String(index + 1)}"] .m4PathCardMain`)!);
}

const B2 = "b2";
const sug = (id: string, text: string, points?: readonly string[]): DigSuggestion => ({
  suggestion_id: id, kind: "UNDOCUMENTED", side: null, text, places: [`path:${B2}`], ...(points === undefined ? {} : { points: [...points] })
});
const LULLS = sug("s-lulls", "Seasonal lulls?", ["n-renew-winter"]);
const GAP = sug("s-gap", "2030s gap?", ["n-renew-winter", "n-renew-cost"]);
const COST = sug("s-cost", "What does storage cost?", ["n-renew-cost"]);
const LAND = sug("s-land", "How much land is needed?");
const PLAIN = [sug("s-one", "First question?"), sug("s-two", "Second question?"), sug("s-three", "Third question?")];
const AI_WORDS: StartCombineResponse = { source: "AI", title: "T", question: "Q?", combine_ref: "r.s" };
/** What the dig of the linked pair sends as its paths, once the AI wrote it. */
const COMBINED_PATHS = {
  source: "DIG_PICKS", width: 1, chosen_by: "PERSON",
  paths: [{ title: "T", question: "Q?", members: [{ pick_no: 1 }, { pick_no: 2 }], combine_ref: "r.s" }]
};

/** The path debate's answer with these dig suggestions under its second path (b2, the renewables path), in this order. */
function v2AnswerWith(runId: string, suggestions: readonly DigSuggestion[]): Answer {
  const answer = v2Answer(runId);
  const web = answer.web!;
  return AnswerSchema.parse({
    ...answer, web: { ...web, paths: web.paths.map((path) => (path.position_ref !== B2 ? path : { ...path, suggestions: [...suggestions] })) }
  });
}

/** The combine calls the page made, newest last; each waits until the test answers it. */
let combines: { input: StartCombineRequest; answer(response: StartCombineResponse): void }[] = [];
function spyCombine(): void {
  combines = [];
  standIn.combine = (input: unknown) =>
    new Promise<StartCombineResponse>((resolve) => { combines.push({ input: input as StartCombineRequest, answer: resolve }); });
}
/** The id a combine call said it was made for; undefined: none. */
const boxOf = (at: number): string | undefined => (combines[at]!.input.context as { before_start_id?: string }).before_start_id;
async function answerCombine(at: number, response: StartCombineResponse = AI_WORDS): Promise<void> {
  await act(async () => combines[at]!.answer(response));
  await settle();
}

const rows = (): HTMLElement[] => [...panel().querySelectorAll<HTMLElement>("[data-pick-row]")];
const words = (row: HTMLElement): string => row.querySelector(".pk-ti")!.textContent!;
const rowOf = (text: string): HTMLElement => {
  const found = rows().find((row) => words(row) === text);
  if (found === undefined) throw new Error(`no card "${text}" among ${JSON.stringify(rows().map(words))}`);
  return found;
};
const box = (text: string): HTMLInputElement => rowOf(text).querySelector<HTMLInputElement>("[data-pick-box]")!;
const tickedCards = (): string[] => rows().filter((row) => row.querySelector<HTMLInputElement>("[data-pick-box]")!.checked).map(words);
const act1 = (name: string, within: ParentNode = panel()): HTMLButtonElement => {
  const found = within.querySelector<HTMLButtonElement>(`[data-pick-act="${name}"]`);
  if (found === null) throw new Error(`no ${name}`);
  return found;
};
const band = (): HTMLElement => panel().querySelector<HTMLElement>("[data-pick-band]")!;
const field = (name: "TITLE" | "QUESTION"): HTMLTextAreaElement => panel().querySelector<HTMLTextAreaElement>(`[data-pick-field="${name}"]`)!;
const saidLine = (): string => (panel().querySelector(".pk-said")?.textContent ?? "").replace(/\s+/gu, " ").trim();
const note = (within: ParentNode = panel()): string | null => within.querySelector("[data-dig-note]")?.textContent ?? null;
const tick = async (...texts: string[]): Promise<void> => { for (const text of texts) await click(box(text)); };
async function link(from: string, to: string): Promise<void> {
  await click(act1("link", rowOf(from)));
  await click(rowOf(to).querySelector<HTMLButtonElement>("[data-pick-target]") ?? rowOf(to).closest("li.pk-group")!.querySelector<HTMLButtonElement>("[data-pick-target]")!);
}
async function addOwnView(text: string): Promise<void> {
  await click(buttonsNamed(CATALOG["v4.suggest.ownView"]!, panel())[0]!);
  await typeInto(panel().querySelector<HTMLTextAreaElement>(".m4SugEditor textarea")!, text);
  await click(buttonsNamed(CATALOG["v4.suggest.ownViewAdd"]!, panel())[0]!);
}
async function mountV2(suggestions: readonly DigSuggestion[], width = 1600): Promise<string> {
  const runId = crypto.randomUUID();
  harness.answer = v2AnswerWith(runId, suggestions);
  await mountMap(width, runId, width === 1600 ? null : B2);
  if (width === 1600) await openOn(true, PATHS.renew);
  return runId;
}
const digButton = (): HTMLButtonElement => panel().querySelector<HTMLButtonElement>(".m4PanelDigBtn")!;
type Sent = { picks: { text: string }[]; paths: { title: string; question: string; members: { pick_no: number }[]; combine_ref?: string }[] };
const sentOf = (call: number): Sent => {
  const args = harness.submit.mock.calls[call] as unknown[];
  return { picks: (args[3] as { picks: { text: string }[] }).picks, paths: (args[6] as { startPaths: { paths: Sent["paths"] } }).startPaths.paths };
};
const LAND_TEXT = LAND.text;
const COST_TEXT = COST.text;
const BATTERIES = sug("s-batteries", "Can batteries cover a windless week?");

beforeEach(() => {
  vi.useFakeTimers();
  resetHarness();
  spyCombine();
});
afterEach(async () => {
  await unmountMap();
  standIn.combine = null;
  vi.useRealTimers();
});

/** An older debate, whose dig's figures for each number of paths are not here: pick boxes, no ticked list. */
async function mountOlder(): Promise<void> {
  const runId = crypto.randomUUID();
  harness.answer = seededAnswer(runId);
  await mountMap(1600, runId);
}

describe("an older debate, where the cards have no ticked list", () => {
  it("under a path: what one dig's cards may be, and that each is its own path", async () => {
    await mountOlder();
    await openOn(false, PATHS.renew);
    expect(panel().querySelector(".pk")).toBeNull();
    expect(panel().textContent).toContain(CATALOG["v4.suggest.oneGroup"]!);
    expect(panel().textContent).not.toContain(CATALOG["v4.suggest.onePath"]!);
  });

  it("under the main question: each card ticked is its own path; not said where the ticked list says it, nor while picks wait on a path", async () => {
    const said = (): string | undefined => panel().querySelector("[data-each-card]")?.textContent ?? undefined;
    const runId = crypto.randomUUID();
    harness.answer = { ...seededAnswer(runId), residual_objections: ["First thing left open?", "Second thing left open?"] };
    await mountMap(1600, runId);
    expect(panel().querySelector(".pk")).toBeNull();
    expect(said()).toBe(CATALOG["v4.suggest.eachCard"]);
    await openOn(false, PATHS.renew);
    await addOwnView("My view.");
    await click(page().querySelector<HTMLButtonElement>(".m4MapRoot")!);
    expect(said()).toBeUndefined();
  });

  it("seven cards ticked: an eighth is refused, and the page says how many one dig takes", async () => {
    await mountOlder();
    await openOn(false, PATHS.renew);
    for (let n = 1; n <= 6; n += 1) await addOwnView(`My view number ${String(n)}.`);
    const boxes = (): HTMLInputElement[] => [...panel().querySelectorAll<HTMLInputElement>(".m4SugList input[type=checkbox]")];
    const open = boxes().filter((one) => !one.checked && !one.disabled);
    expect(open.length).toBeGreaterThan(1);
    expect(panel().textContent).not.toContain(CATALOG["v4.suggest.cardsFull"]!);
    await click(open[0]!);
    expect(panel().textContent).toContain(CATALOG["v4.suggest.cardsFull"]!);
    expect(boxes().filter((one) => !one.checked).every((one) => one.disabled)).toBe(true);
    await click(boxes().find((one) => one.checked)!);
    expect(panel().textContent).not.toContain(CATALOG["v4.suggest.cardsFull"]!);
  });
});

describe("the cards of a path as the ticked list", () => {
  it("lists the path's open questions, then its suggestions, each with what it is; a tick asks nobody and is said under the list", async () => {
    await mountV2([LAND, COST]);
    expect(panel().textContent).toContain(CATALOG["v4.pick.digIntro"]!);
    expect(rows().at(-2)!.textContent).toContain(CATALOG["v4.suggest.kind.UNDOCUMENTED"]!);
    expect(rows()[0]!.textContent).toContain(CATALOG["v4.suggest.openTag"]!);
    expect(rows().slice(-2).map(words)).toEqual([LAND_TEXT, COST_TEXT]);
    // Nothing of the older rows, and each open question is there once.
    expect(page().querySelector(".m4DigPaths")).toBeNull();
    expect(panel().querySelectorAll(".m4PanelOpenRow .m4PanelPick input")).toHaveLength(0);
    // With nothing ticked the button digs the whole path, so no line asks for a tick.
    expect(saidLine()).toBe("");
    await tick(LAND_TEXT, COST_TEXT);
    expect(tickedCards()).toEqual([LAND_TEXT, COST_TEXT]);
    expect(saidLine()).toBe(`You will dig into 2 paths: ${LAND_TEXT}, ${COST_TEXT}.`);
    expect(combines).toHaveLength(0);
  });

  it("two cards linked and written: one call for this dig, and the dig goes with those words and their sign", async () => {
    const stored = vi.spyOn(Storage.prototype, "setItem");
    const runId = await mountV2([LAND, BATTERIES]);
    await tick(LAND_TEXT, BATTERIES.text);
    await link(LAND_TEXT, BATTERIES.text);
    expect(band().textContent).toContain(CATALOG["v4.pick.writeCost"]!);
    // Said before the press, by the list and by the button.
    expect(note()).toBe(CATALOG["v4.start.ticked.written.one"]);
    expect(combines).toHaveLength(0);
    await click(act1("write"));
    expect(combines.map((call) => call.input)).toEqual([{
      context: { kind: "DIG", parent_run_id: runId, before_start_id: expect.any(String) }, reading_level: "background",
      members: [
        { viewpoint_id: null, pick_no: 1, title: null, question: LAND_TEXT }, { viewpoint_id: null, pick_no: 2, title: null, question: BATTERIES.text }
      ]
    }]);
    expect(note()).toBeNull();
    await answerCombine(0);
    expect([field("TITLE").value, field("QUESTION").value]).toEqual(["T", "Q?"]);
    // The cards it was made of stay in sight above it.
    expect(tickedCards()).toEqual([LAND_TEXT, BATTERIES.text]);
    await click(digButton());
    await advance(DIG_UNDO_MS - 500);
    expect(harness.submit).not.toHaveBeenCalled();
    await advance(600);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    const call = harness.submit.mock.calls[0] as unknown[];
    expect(call[6]).toEqual({ questionLine: call[0], startPaths: COMBINED_PATHS, ownWords: [], countedBefore: true, beforeStartId: boxOf(0) });
    expect(combines).toHaveLength(1);
    expect(stored).not.toHaveBeenCalled();
    stored.mockRestore();
  });

  it("a linked path nobody wrote: nothing is asked during the Undo time, one call after it, and the dig waits for its words", async () => {
    await mountV2([LAND, COST]);
    await tick(LAND_TEXT, COST_TEXT);
    await link(LAND_TEXT, COST_TEXT);
    await click(digButton());
    await advance(DIG_UNDO_MS - 100);
    expect(combines).toHaveLength(0);
    await advance(200);
    expect(combines).toHaveLength(1);
    expect(harness.submit).not.toHaveBeenCalled();
    expect(band().textContent).toContain("An AI is writing one path from these 2");
    await answerCombine(0);
    await advance(10);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    expect(sentOf(0).paths).toEqual(COMBINED_PATHS.paths);
  });

  it("no words within the wait: the dig goes with the paths' own words, and the person is told", async () => {
    await mountV2([LAND, COST]);
    await tick(LAND_TEXT, COST_TEXT);
    await link(LAND_TEXT, COST_TEXT);
    harness.submit.mockImplementationOnce(async () => ({ kind: "REFUSED", message: "Not now." }));
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    await advance(20_100);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    expect(sentOf(0).paths).toHaveLength(1);
    expect(sentOf(0).paths[0]!.combine_ref).toBeUndefined();
    expect(sentOf(0).paths[0]!.members).toEqual([{ pick_no: 1 }, { pick_no: 2 }]);
    expect(sentOf(0).paths[0]!.question).toContain(LAND_TEXT);
    // Refused: the cards stay ticked and linked, for the next press.
    expect(tickedCards()).toEqual([LAND_TEXT, COST_TEXT]);
    expect(band().textContent).toContain(CATALOG["v4.pick.failed"]!);
  });

  it("a refused dig keeps the words an AI wrote for it, and the next press asks for none", async () => {
    await mountV2([LAND, COST]);
    await tick(LAND_TEXT, COST_TEXT);
    await link(LAND_TEXT, COST_TEXT);
    harness.submit.mockImplementationOnce(async () => ({ kind: "REFUSED", message: "Not now." }));
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    await answerCombine(0);
    await advance(10);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    expect(field("QUESTION").value).toBe("Q?");
    expect(note()).toBeNull();
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).toHaveBeenCalledTimes(2);
    expect(combines).toHaveLength(1);
    expect(sentOf(1).paths).toEqual(sentOf(0).paths);
  });

  it("a dig of another path pressed while this one waits for its joined words goes after it, each once", async () => {
    await mountV2([LAND, COST]);
    await tick(LAND_TEXT, COST_TEXT);
    await link(LAND_TEXT, COST_TEXT);
    await click(digButton());
    await openOn(true, 0);
    await click(digButton());
    await click(buttonsNamed(CATALOG["v4.digBrief.start"]!, panel())[0]!);
    await advance(DIG_UNDO_MS + 100);
    // Nothing overtakes the dig that still waits for its words.
    expect([combines.length, harness.submit.mock.calls.length]).toEqual([1, 0]);
    await answerCombine(0);
    await advance(10);
    await settle();
    expect(harness.submit).toHaveBeenCalledTimes(2);
    expect(harness.submit.mock.calls.map((call) => (call[3] as { places: string[] }).places)).toEqual([["path:b2"], ["path:b1"]]);
    expect(combines).toHaveLength(1);
  });

  it("cards linked and worded for a next dig while an earlier one of this place starts: they stay so, and go as that one path", async () => {
    await mountV2([LAND, COST, BATTERIES]);
    await tick(LAND_TEXT);
    let starts: () => void = () => {};
    harness.submit.mockImplementationOnce(() => new Promise((resolve) => { starts = () => resolve({ kind: "STARTED", runId: crypto.randomUUID() }); }));
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    await tick(COST_TEXT, BATTERIES.text);
    await link(COST_TEXT, BATTERIES.text);
    await click(act1("write"));
    await answerCombine(0);
    await typeInto(field("QUESTION"), "My own joined question?");
    await act(async () => { starts(); });
    await settle();
    expect(tickedCards()).toEqual([COST_TEXT, BATTERIES.text]);
    expect(field("QUESTION").value).toBe("My own joined question?");
    expect(saidLine()).toContain("You will dig into 1 path:");
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).toHaveBeenCalledTimes(2);
    expect(sentOf(1).picks.map((pick) => pick.text)).toEqual([COST_TEXT, BATTERIES.text]);
    expect(sentOf(1).paths.map((path) => [path.question, path.members.length])).toEqual([["My own joined question?", 2]]);
    expect(combines).toHaveLength(1);
  });

  it("two joined paths an AI wrote, and the first one's cards unticked: the second still goes with the AI's sign, though its cards' numbers moved", async () => {
    await mountV2([LAND, COST, BATTERIES, LULLS]);
    await tick(LAND_TEXT, COST_TEXT, BATTERIES.text, LULLS.text);
    await link(LAND_TEXT, COST_TEXT);
    await click(act1("write"));
    await answerCombine(0);
    await link(BATTERIES.text, LULLS.text);
    await click(act1("write", rowOf(BATTERIES.text).closest<HTMLElement>("[data-pick-group]")!));
    await answerCombine(1, { source: "AI", title: "Second", question: "Second joined?", combine_ref: "second.sign" });
    expect(combines[1]!.input.members.map((member) => member.pick_no)).toEqual([3, 4]);
    await click(box(LAND_TEXT));
    await click(box(COST_TEXT));
    expect(band().textContent).toContain(CATALOG["v4.pick.byAi"]!);
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(sentOf(0).paths).toEqual([{ title: "Second", question: "Second joined?", members: [{ pick_no: 1 }, { pick_no: 2 }], combine_ref: "second.sign" }]);
    expect(combines).toHaveLength(2);
  });

  it("joined words the person wrote are asked about before the page is left; an AI's own are not", async () => {
    const asks = (): boolean => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    await mountV2([LAND, COST]);
    await tick(LAND_TEXT, COST_TEXT);
    await link(LAND_TEXT, COST_TEXT);
    await click(act1("write"));
    await answerCombine(0);
    expect(asks()).toBe(false);
    await typeInto(field("QUESTION"), "My own joined question?");
    expect(asks()).toBe(true);
  });

  it("digs of two places on their way: each starts under the id its own joined path was asked with, never the other's", async () => {
    await mountV2([LAND, COST]);
    await tick(LAND_TEXT, COST_TEXT);
    await link(LAND_TEXT, COST_TEXT);
    await click(digButton());
    // Before it is sent, another place's cards are ticked, linked and written.
    await click(act1("clear"));
    await openOn(true, 0);
    await addOwnView("My first view.");
    await addOwnView("My second view.");
    await link("My first view.", "My second view.");
    await click(act1("write"));
    await advance(DIG_UNDO_MS + 100);
    expect(combines).toHaveLength(2);
    expect(boxOf(0)).toEqual(expect.any(String));
    expect(boxOf(1)).toEqual(expect.any(String));
    expect(boxOf(1)).not.toBe(boxOf(0));
    await answerCombine(1);
    await advance(10);
    await answerCombine(0, { source: "AI", title: "V", question: "Views?", combine_ref: "v.s" });
    expect(harness.submit).toHaveBeenCalledTimes(1);
    expect((harness.submit.mock.calls[0] as unknown[])[6]).toMatchObject({ startPaths: COMBINED_PATHS, beforeStartId: boxOf(1) });
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).toHaveBeenCalledTimes(2);
    expect((harness.submit.mock.calls[1] as unknown[])[6]).toMatchObject({ startPaths: { paths: [{ title: "V", question: "Views?" }] }, beforeStartId: boxOf(0) });
    expect(combines).toHaveLength(2);
  });

  it("a server that does not know the id yet: the same call goes once more without it, and the words come", async () => {
    let refused = 0;
    const asks = standIn.combine!;
    standIn.combine = (input: unknown) => {
      if ("before_start_id" in (input as StartCombineRequest).context) {
        refused += 1;
        return Promise.reject(new ContractHttpError("SERVER_FAILURE", 400, "MALFORMED_REQUEST", "MALFORMED_REQUEST"));
      }
      return asks(input);
    };
    await mountV2([LAND, COST]);
    await tick(LAND_TEXT, COST_TEXT);
    await link(LAND_TEXT, COST_TEXT);
    await click(act1("write"));
    expect([refused, combines.length]).toEqual([1, 1]);
    await answerCombine(0);
    expect(field("QUESTION").value).toBe("Q?");
  });

  it("Undo on the dig's note asks nobody and sends nothing", async () => {
    await mountV2([LAND, COST]);
    await tick(LAND_TEXT, COST_TEXT);
    await link(LAND_TEXT, COST_TEXT);
    await click(digButton());
    await advance(DIG_UNDO_MS / 2);
    await click(page().querySelector<HTMLButtonElement>(`button[aria-label="${CATALOG["v4.dig.undoLabel"]!}"]`)!);
    await advance(30_000);
    expect(harness.submit).not.toHaveBeenCalled();
    expect(combines).toHaveLength(0);
    expect(tickedCards()).toEqual([LAND_TEXT, COST_TEXT]);
  });

  it("the person's own joined words go as written; left empty, the dig waits and the box takes the focus", async () => {
    await mountV2([LAND, COST]);
    await tick(LAND_TEXT, COST_TEXT);
    await link(LAND_TEXT, COST_TEXT);
    await click(act1("write"));
    await answerCombine(0);
    await typeInto(field("QUESTION"), "  ");
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(field("QUESTION"));
    expect(band().textContent).toContain(CATALOG["v4.pick.empty"]!);
    await typeInto(field("QUESTION"), "What would land and storage cost together?");
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(sentOf(0).paths).toEqual([{ title: "T", question: "What would land and storage cost together?", members: [{ pick_no: 1 }, { pick_no: 2 }] }]);
    expect(combines).toHaveLength(1);
  });

  it("a card reworded after its joined path was written: the words are said to be out of date, and stay", async () => {
    await mountV2([LAND, COST]);
    await tick(LAND_TEXT, COST_TEXT);
    await link(LAND_TEXT, COST_TEXT);
    await click(act1("write"));
    await answerCombine(0);
    await typeInto(field("TITLE"), "My title");
    await click(rowOf(LAND_TEXT).querySelector<HTMLButtonElement>(".m4SugEdit")!);
    await typeInto(panel().querySelector<HTMLTextAreaElement>(".m4SugEditor textarea")!, "How much farmland is needed?");
    await click(buttonsNamed(CATALOG["v4.suggest.editDone"]!, panel())[0]!);
    expect(field("TITLE").value).toBe("My title");
    expect(band().textContent).toContain(CATALOG["v4.pick.changed.other"]!);
    expect(rowOf("How much farmland is needed?").textContent).toContain(CATALOG["v4.suggest.edited"]!);
    expect(combines).toHaveLength(1);
  });

  it("Undo and Ctrl+Z give the list back; linking the same cards again brings the words back and asks nobody", async () => {
    await mountV2([LAND, COST]);
    await tick(LAND_TEXT, COST_TEXT);
    await link(LAND_TEXT, COST_TEXT);
    await click(act1("write"));
    await answerCombine(0);
    await click(act1("apart"));
    expect(panel().querySelector("[data-pick-band]")).toBeNull();
    await act(async () => {
      box(LAND_TEXT).focus();
      box(LAND_TEXT).dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }));
    });
    expect(field("QUESTION").value).toBe("Q?");
    // In a text box Ctrl+Z is the text's own: the list stays as it is.
    await act(async () => {
      field("QUESTION").focus();
      field("QUESTION").dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }));
    });
    expect(field("QUESTION").value).toBe("Q?");
    await click(panel().querySelector<HTMLButtonElement>("[data-dig-cards-undo]")!);
    await click(panel().querySelector<HTMLButtonElement>("[data-dig-cards-undo]")!);
    expect(panel().querySelector("[data-pick-band]")).toBeNull();
    await link(LAND_TEXT, COST_TEXT);
    expect(field("QUESTION").value).toBe("Q?");
    expect(combines).toHaveLength(1);
  });

  it("the tray's Clear and its Undo bring the links and the joined words back", async () => {
    await mountV2([LAND, COST]);
    await tick(LAND_TEXT, COST_TEXT);
    await link(LAND_TEXT, COST_TEXT);
    await click(act1("write"));
    await answerCombine(0);
    // Beside the list there is no tray; from another path it is the picks' own place.
    expect(tray()).toBeNull();
    await openOn(true, PATHS.smr);
    // Linked, so nothing says that each card is a path of its own.
    expect(tray()!.querySelector(".m4DebTrayHint")!.textContent).toBe(CATALOG["v4.suggest.onePath"]);
    await click(page().querySelector<HTMLButtonElement>(".m4DebTrayClear")!);
    await openOn(true, PATHS.renew);
    expect(tickedCards()).toEqual([]);
    await click(page().querySelector<HTMLButtonElement>(".m4PicksCleared button")!);
    expect(tickedCards()).toEqual([LAND_TEXT, COST_TEXT]);
    expect(field("QUESTION").value).toBe("Q?");
    expect(combines).toHaveLength(1);
  });

  it("linked cards count as one path: the share moves with them, on the panel and on the tray", async () => {
    harness.room = room({ dig_share_percent: 10, dig_share_by_paths: [3, 5, 6] });
    await mountV2(PLAIN);
    await tick("First question?", "Second question?", "Third question?");
    const button = (percent: number): string => `${CATALOG["v4.dig.yourPicks.other"]} · ${word("v4.undo.barShare", { percent })}`;
    expect(buttonsOf(panel())).toContain(button(6));
    await link("First question?", "Second question?");
    expect(buttonsOf(panel())).toContain(button(5));
    await openOn(true, PATHS.smr);
    expect(buttonsNamed(trayButton(5), tray()!)).toHaveLength(1);
    // The tray digs them here, so it says what an AI writes first.
    expect(note(tray()!)).toBe(CATALOG["v4.start.ticked.written.one"]);
    // Other paths' boxes are closed as before, with the way back.
    expect(panel().querySelector(".pk")).toBeNull();
    expect(panel().textContent).toContain(CATALOG["v4.suggest.goToPicks"]!);
  });

  it("a card ticked above two whose joined words are written: they keep the numbers the words are signed for, and go first", async () => {
    await mountV2([LAND, COST, BATTERIES]);
    const [first, second, third] = [rows().map(words).at(-3)!, rows().map(words).at(-2)!, rows().map(words).at(-1)!];
    await tick(second, third);
    await link(second, third);
    await click(act1("write"));
    expect(combines[0]!.input.members.map((member) => member.question)).toEqual([second, third]);
    await answerCombine(0);
    await tick(first);
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    const { picks, paths } = sentOf(0);
    // The list shows the new card first; the numbers name the cards as they are sent.
    expect(picks.map((pick) => pick.text)).toEqual([second, third, first]);
    expect(paths).toEqual([
      { title: first, question: first, members: [{ pick_no: 3 }] },
      { title: "T", question: "Q?", members: [{ pick_no: 1 }, { pick_no: 2 }], combine_ref: "r.s" }
    ]);
  });

  it("at the most paths: the list says so, a press says what to do, and a link makes room", async () => {
    await mountV2([LAND]);
    for (let n = 1; n <= 7; n += 1) await addOwnView(`My view number ${String(n)}.`);
    expect(saidLine()).toContain(word("v4.start.ticked.full", { count: 7 }));
    await click(box(LAND_TEXT));
    expect(tickedCards()).toHaveLength(7);
    expect(panel().textContent).toContain(word("v4.pick.full", { max: 7, ticked: 7, title: LAND_TEXT }));
    await link("My view number 1.", "My view number 2.");
    await tick(LAND_TEXT);
    expect(tickedCards()).toHaveLength(8);
    // Taken apart, one is too many: the button rests with the reason, and a press starts nothing.
    await click(act1("apart"));
    const held = word("v4.start.ticked.overLine.one", { max: 7 });
    expect(panel().querySelector(".m4PanelDig [data-dig-rest]")?.textContent).toBe(held);
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).not.toHaveBeenCalled();
  });

  it("Free: three cards at most, linked or not, and the note says that rule", async () => {
    harness.planTier = "free";
    await mountV2(PLAIN);
    await tick("First question?", "Second question?", "Third question?");
    await link("First question?", "Second question?");
    const other = rows().find((row) => !row.querySelector<HTMLInputElement>("[data-pick-box]")!.checked)!;
    await click(other.querySelector<HTMLInputElement>("[data-pick-box]")!);
    expect(tickedCards()).toHaveLength(3);
    expect(other.textContent).toContain(word("v4.suggest.freeCap", { count: 3 }));
    // Linking it would add a fourth card, so it is not offered.
    expect(other.querySelector('[data-pick-act="capLink"]')).toBeNull();
    await click(act1("write"));
    await answerCombine(0);
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(sentOf(0).paths.map((path) => path.members)).toEqual([[{ pick_no: 1 }, { pick_no: 2 }], [{ pick_no: 3 }]]);
  });

  it("the person's own view: ticked when added, a row to tick again when unticked, gone with Remove", async () => {
    await mountV2([LAND]);
    await addOwnView("Storms matter more.");
    expect(tickedCards()).toEqual(["Storms matter more."]);
    await click(box("Storms matter more."));
    expect(tickedCards()).toEqual([]);
    await click(act1("remove", rowOf("Storms matter more.")));
    expect(rows().map(words)).not.toContain("Storms matter more.");
  });

  it("an open question beside a suggestion: a path each, in the words the server knows the question by", async () => {
    await mountV2([LAND]);
    const open = words(rows()[0]!);
    await tick(open, LAND_TEXT);
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    const { picks, paths } = sentOf(0);
    expect(picks).toHaveLength(2);
    expect(openQuestionPickOf(picks[0] as never)).toStrictEqual(picks[0]);
    expect(paths.map((path) => path.question)).toEqual(picks.map((pick) => pick.text));
  });

  it("an open question's card opens the question itself, and its tick is kept", async () => {
    await mountV2([LAND]);
    const open = words(rows()[0]!);
    await tick(open);
    await click(panel().querySelector<HTMLButtonElement>("[data-card-open]")!);
    expect(panel().querySelector(".pk")).toBeNull();
    expect(panel().textContent).toContain(open);
  });

  it("only one company's AIs: the notice's button sends the same dig with the same words, and nobody is asked again", async () => {
    await mountV2([LAND, COST]);
    await tick(LAND_TEXT, COST_TEXT);
    await link(LAND_TEXT, COST_TEXT);
    harness.submit.mockImplementationOnce(async () => ({ kind: "STOPPED", oneCompany: { args: ["x"] } }) as never);
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    await answerCombine(0);
    await advance(10);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    const go = [...page().querySelectorAll("button")].find((button) => (button.textContent ?? "").trim() === CATALOG["v4.oneCompany.ask.start"]);
    expect(go, JSON.stringify(buttonsOf(page()))).toBeDefined();
    await click(go!);
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).toHaveBeenCalledTimes(2);
    expect(sentOf(1)).toEqual(sentOf(0));
    expect(combines).toHaveLength(1);
  });

  it("a failed dig of two linked cards is tried again with the same paths, and nobody is asked again", async () => {
    await mountV2([LAND, COST]);
    await tick(LAND_TEXT, COST_TEXT);
    await link(LAND_TEXT, COST_TEXT);
    const child = crypto.randomUUID();
    harness.submit.mockImplementationOnce(async () => ({ kind: "STARTED", runId: child }));
    harness.digView = (made) => ({ link: made, state: "FAILED", headline: null, counts: null, terminalReason: "RUNNER_EXECUTION_FAILED:CALL_BUDGET_EXHAUSTED" });
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    await answerCombine(0);
    await advance(10);
    await settle();
    // Started: the cards are no longer ticked, and there is nothing to undo on the list.
    expect(tickedCards()).toEqual([]);
    expect(panel().querySelector("[data-dig-cards-undo]")).toBeNull();
    await click(page().querySelector<HTMLElement>(".m4MapDigFAILED")!);
    await click(buttonsNamed(CATALOG["v4.digFailed.retry"]!, panel())[0]!);
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).toHaveBeenCalledTimes(2);
    expect(sentOf(1)).toEqual(sentOf(0));
    expect(combines).toHaveLength(1);
  });

  it("where a dig does not argue its picks as paths, today's boxes stay and the dig goes without paths", async () => {
    const runId = crypto.randomUUID();
    harness.answer = withThirdPick(seededAnswer(runId));
    await mountMap(1600, runId);
    await openOn(false, PATHS.renew);
    expect(panel().querySelector(".pk")).toBeNull();
    for (let n = 0; n < 2; n += 1) await click(panel().querySelector<HTMLInputElement>(".m4Sugs input[type=checkbox]:not(:checked)")!);
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    expect((harness.submit.mock.calls[0] as unknown[])[6]).toBeUndefined();
  });

  it("on a phone the bar says, before its press, that the joined path is written when the dig starts", async () => {
    await mountV2([LAND, COST], 375);
    await tick(LAND_TEXT, COST_TEXT);
    expect(page().querySelector("[data-phone-dig-note]")).toBeNull();
    await link(LAND_TEXT, COST_TEXT);
    expect(page().querySelector("[data-phone-dig-note]")?.textContent).toBe(CATALOG["v4.start.ticked.written.one"]);
    // Said once: at the button, not under the list as well.
    expect(saidLine()).not.toContain(CATALOG["v4.start.ticked.written.one"]);
  });
});

describe("a joined path whose words are asked for once the sign-in has ended", () => {
  let signedIn: string | null = "ana";
  let changed: () => void = () => undefined;
  let release: () => void = () => undefined;
  let sessions = 0;
  let unhost: () => void = () => undefined;
  let asks = 0;
  const holds = (account: string | null): void => {
    release();
    signedIn = account;
    const cookies = account === null ? null : holdSessionCookies(sessions += 1);
    release = () => { cookies?.drop(); release = () => undefined; };
  };
  const ended = (): ContractHttpError => new ContractHttpError("SESSION_REQUIRED", 401, "SESSION_REQUIRED", "SESSION_REQUIRED");
  const signsIn = async (): Promise<void> => {
    await act(async () => { holds("ana"); changed(); });
    await settle();
    await advance(10);
  };
  beforeEach(async () => {
    asks = 0;
    holds("ana");
    pageLoaded(heldSessionCookie, "/");
    unhost = hostSignInAgain({
      client: { readSession: async () => { if (signedIn === null) throw ended(); return { asker_id: signedIn } as never; } },
      onSignInChange: (listener) => { changed = listener; return () => undefined; }, later: () => () => undefined,
      loadAnew: () => { throw new Error("not in these tests"); }
    });
    signInAgainPageOpened("/");
    await advance(10);
    const answered = standIn.combine!;
    standIn.combine = (input, signal) => { asks += 1; return signedIn === null ? Promise.reject(ended()) : answered(input, signal); };
    await mountV2([LAND, COST]);
    await tick(LAND_TEXT, COST_TEXT);
    await link(LAND_TEXT, COST_TEXT);
    holds(null);
  });
  afterEach(() => { unhost(); release(); });

  it("at the dig: the sign-in is asked for, however long it takes, then the same call goes once more and the dig once, with its words", async () => {
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(readSignInAgain()).toMatchObject({ step: "SIGNED_OUT", purpose: "DIG" });
    await advance(60_000);
    expect([asks, harness.submit.mock.calls.length]).toEqual([1, 0]);
    await signsIn();
    expect([asks, combines.length]).toEqual([2, 1]);
    await answerCombine(0);
    await advance(10);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    expect((harness.submit.mock.calls[0] as unknown[])[6]).toMatchObject({ startPaths: COMBINED_PATHS });
  });

  it("at the dig, and the person closes it: nothing is sent and nothing asks again; the note says so, and the link stays", async () => {
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    await act(async () => { closeSignInAgain(); });
    await settle();
    await advance(60_000);
    expect(readSignInAgain()).toBeNull();
    expect([asks, harness.submit.mock.calls.length]).toEqual([1, 0]);
    expect(page().textContent).toContain(CATALOG["v4.undo.cancelled"]);
    expect(tickedCards()).toEqual([LAND_TEXT, COST_TEXT]);
    expect(band()).not.toBeNull();
    expect(act1("write")).toBeDefined();
  });

  it("at 'Write the joined path': once signed in, the words come without a second press", async () => {
    await click(act1("write"));
    expect(readSignInAgain()).toMatchObject({ step: "SIGNED_OUT", purpose: "REQUEST" });
    await signsIn();
    await answerCombine(0);
    expect(field("QUESTION").value).toBe("Q?");
    expect([asks, combines.length]).toEqual([2, 1]);
  });
});
