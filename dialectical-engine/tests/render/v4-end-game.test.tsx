// @vitest-environment jsdom

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnswerSchema, CorrectedEndGameSchema, EndGameSchema, RunProjectionSchema, type Answer, type AnswerStory, type EndGame, type RunProjection } from "../../packages/contract/src/index.js";
import { V4EndGameCard, V4EndGameDetails } from "../../apps/ui/components/v4/V4EndGame.js";
import { END_GAME_FOLD_LINES, v4EndGameOf, type V4EndGame } from "../../apps/ui/lib/v4/endGameModel.js";
import * as storyFixtures from "../../apps/ui/lib/v3/storyFixture.js";
import { createSeed, END_GAME_FAILED, END_GAME_SCENES, endGameAnswerOf, endGameFailedRunOf } from "../../tools/v4-mock-api/seed.js";
import { sameCompanyBody } from "../../tools/v4-mock-api/same-company.js";
import { companyHeadKey } from "../../apps/ui/lib/v4/oneCompany.js";
import { correctedGame } from "../support/end-game-corrected.js";
import { advance, buttonNamed, CATALOG, click, harness, mountMap, page, resetHarness, seededAnswer, seededStory, settle, text, unmountMap } from "./v4-debate-harness.js";

vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
/** The debate's read says only one company's AIs took part. */
const facts = vi.hoisted(() => ({ oneCompany: false, otherChecked: undefined as "SOME" | "ANSWER" | undefined }));
vi.mock("@/lib/v4/load", async (original) => {
  const base = (await import("./v4-debate-harness.js")).loadMock(await original());
  return { ...base, loadV4: async (id: string) => {
    const served = await base.loadV4(id);
    return served.kind === "SERVED" && facts.oneCompany ? { ...served, oneCompany: true as const, ...(facts.otherChecked === undefined ? {} : { otherChecked: facts.otherChecked }) } : served;
  } };
});
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));

/*
 * The end game (design 2026-12-22, parts 5, 9 and 10): when a person asked for a thing, that thing is the answer. The debate page draws
 * it as the answer (folded after fifteen lines, every open part marked), says under it what could still change it, why this version and
 * what was set aside, and, while the person waits, where the writing stands. The debates are the mock API's (tools/v4-mock-api/seed.ts).
 */
type SceneKey = (typeof END_GAME_SCENES)[number]["key"];
const seed = createSeed(storyFixtures);
const scene = (key: SceneKey) => END_GAME_SCENES.find((one) => one.key === key)!;
const answerOf = (key: SceneKey, runId: string, extra: Partial<Answer> = {}): Answer =>
  AnswerSchema.parse({ ...endGameAnswerOf(seed, scene(key)), run_ref: runId, ...extra });
/** The same debate with the answer an ordinary debate gives: no structure (state d, and an earlier release's). */
const plainAnswerOf = (runId: string, extra: Partial<Answer> = {}): Answer => {
  const { end_game: _structure, ...plain } = endGameAnswerOf(seed, scene("RECIPE"));
  return AnswerSchema.parse({ ...plain, run_ref: runId, ...extra });
};

const flat = (node: Element | null | undefined): string => (node?.textContent ?? "").replace(/\s+/gu, " ").trim();
const card = (within: ParentNode = page()): HTMLElement => within.querySelector<HTMLElement>("section[data-end-game]")!;
const rows = (within: ParentNode = page()): HTMLElement[] => [...within.querySelectorAll<HTMLElement>("[data-end-game-row]")];
const row = (name: string, within: ParentNode = page()): HTMLElement => rows(within).find((one) => flat(one).startsWith(name))!;
const openItem = (words: string): HTMLElement => [...page().querySelectorAll<HTMLElement>("[data-end-game-open]")].find((one) => flat(one).startsWith(words))!;
const pathCard = (id: string): HTMLElement => page().querySelector<HTMLElement>(`[data-path-card="${id}"]`)!;
const follows = (first: Node, second: Node): boolean => (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
const RECIPE = scene("RECIPE").endGame;
const rowCount = (game: EndGame): number => game.parts.reduce((sum, part) => sum + part.lines.length + (part.heading === null ? 0 : 1), 0);

beforeEach(() => { vi.useFakeTimers(); resetHarness(); facts.oneCompany = false; facts.otherChecked = undefined; });
afterEach(async () => { await unmountMap(); vi.useRealTimers(); });

describe("(a) a debate whose answer is the thing asked for", () => {
  /** The recipe as no AI could check it, every path of it argued to "Sure". */
  const uncheckedAnswerOf = (runId: string): Answer => {
    const answer = answerOf("RECIPE", runId);
    return AnswerSchema.parse({ ...answer, end_game: { ...answer.end_game!, unchecked: true }, branches: { ...answer.branches!, main_trust: "SURE" } });
  };
  const UNCHECKED = "No AI could check this answer.";

  for (const oneCompany of [false, true]) {
    for (const width of [1600, 375] as const) {
      it(`an answer no AI could check says so over the thing, and nothing says how sure it is or that anyone checked it (one company ${String(oneCompany)}, ${String(width)} px)`, async () => {
        const runId = crypto.randomUUID();
        harness.answer = uncheckedAnswerOf(runId);
        facts.oneCompany = oneCompany;
        await mountMap(width, runId);
        const line = card().querySelector<HTMLElement>("[data-answer-unchecked]")!;
        expect(flat(line)).toBe(UNCHECKED);
        expect(text().split(UNCHECKED)).toHaveLength(2);
        expect(follows(line, card().querySelector("h2")!)).toBe(true);
        expect(rows().length).toBeGreaterThan(0);
        // The head's one-company line is the one for an answer nobody checked, or none.
        const headLine = oneCompany ? companyHeadKey("ONE", "HEAD_DONE", true) : null;
        expect([...page().querySelectorAll("[data-one-company='DONE']")].map(flat)).toEqual(headLine === null ? [] : [CATALOG[headLine]]);
        // The recipe was changed after an objection: that is not said to be a check.
        expect(text()).not.toContain("What checking changed");
        expect(text()).not.toContain(RECIPE.checking_changed!);
        // The answer's card: no bar, no word, no key, and no line that says its writers checked it.
        expect(card().querySelector(".m4Bar, .howSure, .key, [data-one-company-trust], [data-same-company-answer]")).toBeNull();
        expect(text()).not.toContain(CATALOG["v4.oneCompany.trust"]);
        expect(flat(card())).not.toMatch(/\bSure\b/u);
        // The question's own bar on the map and in its panel: shades only, no sentence for anybody.
        for (const bar of page().querySelectorAll("[data-row='root'] .m4BarTrack, .m4PanelBar .m4BarTrack")) expect(bar.getAttribute("aria-hidden")).toBe("true");
        expect(page().querySelector(".m4PanelBar .m4BarCounts")).toBeNull();
      });
    }
  }

  for (const width of [1600, 375] as const) {
    it(`one company alone checked it: one line over the thing says so, and what it agreed on is not called settled (${String(width)} px)`, async () => {
      const runId = crypto.randomUUID();
      harness.answer = sameCompanyBody("TWO_MODELS", answerOf("RECIPE", runId), () => undefined) as Answer;
      facts.oneCompany = true;
      await mountMap(width, runId);
      const line = card().querySelector<HTMLElement>("[data-same-company-answer]")!;
      expect(flat(line)).toBe("Only the same company's AI checked this whole answer.");
      expect(text().split(flat(line))).toHaveLength(2);
      expect(follows(line, card().querySelector("h2")!)).toBe(true);
      // The sentence under the bar stays.
      expect(flat(card().querySelector("[data-one-company-trust]"))).toBe(CATALOG["v4.oneCompany.trust"]);
      expect([...page().querySelectorAll("[data-end-game-mark]")].map(flat)).toContain("Agreed in the debate, not in the answer");
      expect(text()).not.toMatch(/Settled in the debate|What this part settled/u);
      if (width === 1600) expect(text()).toContain("What the AIs agreed on in this part");
    });
  }

  for (const otherChecked of ["SOME", "ANSWER"] as const) {
    it(`another company's AI joined in to check (${otherChecked}): neither the line over the thing nor "agreed" on a point it leaves out`, async () => {
      const runId = crypto.randomUUID();
      harness.answer = answerOf("RECIPE", runId);
      facts.oneCompany = true;
      facts.otherChecked = otherChecked;
      await mountMap(1600, runId);
      expect(page().querySelector("[data-same-company-answer]")).toBeNull();
      expect([...page().querySelectorAll("[data-end-game-mark]")].map(flat)).toContain("Settled in the debate, not in the answer");
      expect(flat(card().querySelector("[data-one-company-trust]"))).toBe(CATALOG[otherChecked === "ANSWER" ? "v4.oneCompany.trustJoined" : "v4.oneCompany.trust"]);
    });
  }

  it("several companies: neither that line nor those words", async () => {
    const runId = crypto.randomUUID();
    harness.answer = answerOf("RECIPE", runId);
    await mountMap(1600, runId);
    expect(page().querySelector("[data-same-company-answer]")).toBeNull();
    expect(text()).toContain("What this part settled");
    expect([...page().querySelectorAll("[data-end-game-mark]")].map(flat)).toContain("Settled in the debate, not in the answer");
    expect(text()).not.toMatch(/the AIs agreed on|Agreed in the debate/u);
  });

  it("no AI could check it, several companies: what the debate settled is still called settled", async () => {
    const runId = crypto.randomUUID();
    harness.answer = uncheckedAnswerOf(runId);
    await mountMap(1600, runId);
    expect(page().querySelector("[data-same-company-answer]")).toBeNull();
    expect([...page().querySelectorAll("[data-end-game-mark]")].map(flat)).toContain("Settled in the debate, not in the answer");
  });

  it("a checked one keeps its word and says no such line", async () => {
    const runId = crypto.randomUUID();
    harness.answer = answerOf("RECIPE", runId);
    await mountMap(1600, runId);
    expect(page().querySelector("[data-answer-unchecked]")).toBeNull();
    expect(card().querySelector(".m4BarCounts")).not.toBeNull();
  });

  it("one a dig wrote again was checked with that dig: no such line, whatever the first one was", async () => {
    const runId = crypto.randomUUID();
    harness.answer = answerOf("DUG", runId);
    await mountMap(1600, runId);
    expect(page().querySelector("[data-answer-unchecked]")).toBeNull();
  });

  it("Review Focus 5: a version written after a dig has no such line", async () => {
    // The first answer went unchecked; the dig's version, which is stored only once it was checked, is the answer now.
    const runId = crypto.randomUUID();
    harness.answer = answerOf("RECIPE", runId, { end_game: { ...RECIPE, unchecked: true } });
    await mountMap(1600, runId);
    expect(text()).toContain(CATALOG["v4.answer.uncheckedByAny"]);
    await unmountMap();
    const later = crypto.randomUUID();
    harness.answer = answerOf("DUG", later);
    await mountMap(1600, later);
    expect(flat(card())).toContain("Updated after your dig");
    expect(page().querySelector("[data-answer-unchecked]")).toBeNull();
    expect(text()).not.toContain(CATALOG["v4.answer.uncheckedByAny"]);
  });

  it("in order: the question, what was asked for, the thing, what could change it, why, what was set aside, the paths, the story", async () => {
    const runId = crypto.randomUUID();
    harness.answer = answerOf("RECIPE", runId);
    await mountMap(1600, runId);
    expect([...page().querySelectorAll("[data-end-game] h2, [data-end-game-details] h2")].map(flat))
      .toEqual(["Two-day panettone", "What could still change it", "Why this version", "Set aside, and why"]);
    const asked = page().querySelector("[data-end-game-asked]")!;
    expect(flat(asked)).toBe("You asked for: a complete recipe you can bake");
    const inOrder = [page().querySelector("h1")!, asked, card(), page().querySelector("[data-end-game-details]")!, pathCard("b1"), page().querySelector("[data-end-game-story]")!];
    for (const [at, one] of inOrder.entries()) if (at > 0) expect(follows(inOrder[at - 1]!, one), String(at)).toBe(true);
    // The thing is the answer: no other answer card, and none of the words it takes the place of.
    expect(page().querySelector(".m4AnswerCard")).toBeNull();
    expect(page().querySelector("section.m4Result")).toBeNull();
    expect(text()).not.toMatch(/Your result|The answer so far|What testing changed/u);
    // Every answer card carries the visible "AI" badge over its title; so does this one, as part of the card.
    const badge = card().querySelector<HTMLElement>(".m4Eyebrow .aiBadge")!;
    expect([flat(badge), badge.getAttribute("aria-hidden"), card().querySelectorAll(".aiBadge").length]).toEqual(["AI", "true", 1]);
    expect(follows(badge, card().querySelector("h2")!)).toBe(true);
    const heads = [...page().querySelectorAll("h1, h2, h3")].map(flat);
    expect(heads.filter((head) => /Still argued/u.test(head))).toEqual([]);
    // How sure it is stands on the card, once.
    expect(card().querySelectorAll(".m4AnswerSure")).toHaveLength(1);
    // No button at a point: the way to dig is on the map. The sample's points come with no line on what they would change, so none stands.
    expect(page().querySelector("[data-end-game-would-change]")).toBeNull();
    expect([...page().querySelectorAll("button")].filter((button) => flat(button) === "Dig into this")).toEqual([]);
  });

  it("the first fifteen lines, then all of them: the button says its state, goes, and hands focus to the first line it showed", async () => {
    const runId = crypto.randomUUID();
    harness.answer = answerOf("RECIPE", runId);
    await mountMap(1600, runId);
    expect(rowCount(RECIPE)).toBe(31);
    expect(rows()).toHaveLength(END_GAME_FOLD_LINES);
    const button = buttonNamed("Show all", card());
    expect(button.getAttribute("type")).toBe("button");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(card().querySelector(`[id="${button.getAttribute("aria-controls")!}"]`)!.contains(rows()[0]!)).toBe(true);
    await click(button);
    expect(rows()).toHaveLength(31);
    expect(document.activeElement).toBe(rows()[END_GAME_FOLD_LINES]);
    expect([...card().querySelectorAll("button")].filter((one) => flat(one) === "Show all")).toEqual([]);
  });

  it("each open part carries its mark, from the structure alone", async () => {
    const runId = crypto.randomUUID();
    harness.answer = answerOf("RECIPE", runId);
    await mountMap(1600, runId);
    await click(buttonNamed("Show all", card()));
    expect(flat(row("Butter"))).toBe("Butter 180 g still open: or 200 g");
    expect(flat(row("Yeast"))).toMatch(/still open$/u);
    expect(flat(row("Salt"))).toMatch(/not argued in this debate$/u);
    expect(flat(row("Strong flour"))).toBe("Strong flour 500 g");
    // An open point carries its line's reason, as the server writes it.
    expect(flat(openItem("Butter: 180 g (200 g)"))).toContain("— The richer dough tastes better and may collapse in a home oven.");
    // An amount no path argued has its "*", tied to the note under the card.
    const note = card().querySelector<HTMLElement>("[data-end-game-note]")!;
    expect(flat(note)).toBe("* Some amounts come from the AI that wrote the answer and were not argued in the debate.");
    expect(row("Vanilla").getAttribute("aria-describedby")).toBe(note.id);
    expect(rows().filter((one) => one.hasAttribute("aria-describedby")).map((one) => flat(one.querySelector(".m4ResultName")))).toEqual(["Salt", "Vanilla"]);
    // The site's own words are never marked as the AI's.
    for (const mark of card().querySelectorAll("[data-end-game-mark]")) expect(mark.closest("[data-ai-generated]")).toBeNull();
  });

  it("what could still change it: each point with its label", async () => {
    const runId = crypto.randomUUID();
    harness.answer = answerOf("RECIPE", runId);
    await mountMap(1600, runId);
    const label = { STILL_OPEN: "still open", NOT_CHECKED: "Not checked in this debate", SETTLED_LEFT_OUT: "Settled in the debate, not in the answer",
      FOUND_LEFT_OUT: "Found in the debate, not used in the answer" } as const;
    expect(new Set(RECIPE.open.map((item) => item.mark)).size).toBe(4);
    for (const item of RECIPE.open) {
      const shown = openItem(item.text.replace(/\s+/gu, " "));
      expect(flat(shown.querySelector("[data-end-game-mark]")), item.text).toBe(label[item.mark]);
    }
    expect(flat(openItem("Butter: 180 g (200 g)"))).toMatch(/still open$/u);
    const details = page().querySelector("[data-end-game-details]")!;
    expect([...details.querySelectorAll("h3")].map(flat)).toEqual(["What checking changed"]);
    expect(flat(details)).toContain(RECIPE.checking_changed!);
    for (const item of RECIPE.set_aside) expect(flat(details)).toContain(item.what);
    expect(flat(details)).toContain("not read in full");
  });

  it("a path's card and its panel open with what it decides and what it settled", async () => {
    const runId = crypto.randomUUID();
    harness.answer = answerOf("RECIPE", runId);
    await mountMap(1600, runId);
    const b1 = pathCard("b1");
    expect(flat(b1)).toContain(`Decides: ${scene("RECIPE").paths[0]!.question}`);
    expect(flat(b1)).toContain("What this part settled");
    expect(flat(b1.querySelectorAll("li")[0])).toBe("Strong flour: 500 g");
    // A list is not inside the card's one button.
    expect(b1.querySelector("button ul, button li")).toBeNull();
    await click(b1.querySelector<HTMLButtonElement>(".m4PathCardMain")!);
    const heads = [...page().querySelectorAll(".m4Panel-path h3")].map(flat);
    expect(heads.slice(0, 2)).toEqual(["Decides:", "What this part settled"]);
    expect(flat(page().querySelector(".m4Panel-path"))).toContain("Strong flour: 500 g");
  });

  it("the pages it builds on, a link where there is one; a Free plan's warning first, then its own-knowledge line, whole with no fold", async () => {
    const runId = crypto.randomUUID();
    harness.answer = answerOf("RECIPE", runId);
    await mountMap(1600, runId);
    expect(flat(card())).toContain("Builds on: A home panettone, step by step and flourguild.example");
    expect(card().querySelector<HTMLAnchorElement>("a[href='https://bakery.example/panettone']")!.rel).toContain("noopener");
    expect(flat(card())).not.toContain(CATALOG["v4.result.notAdvice"]);
    await unmountMap();
    const free = crypto.randomUUID();
    harness.answer = answerOf("FREE_HEALTH", free);
    await mountMap(1600, free);
    expect(flat(card()).startsWith(CATALOG["v4.result.notAdvice"]!)).toBe(true);
    expect(flat(card())).toContain(CATALOG["v4.result.ownKnowledge"]);
    expect(rows()).toHaveLength(rowCount(scene("FREE_HEALTH").endGame));
    expect([...card().querySelectorAll("button")].map(flat)).not.toContain("Show all");
  });

  it("a Hebrew one reads right to left, folded and marked: each amount one left-to-right piece, the site's words in the site's direction", async () => {
    const runId = crypto.randomUUID();
    const answer = answerOf("HEBREW", runId);
    harness.answer = answer;
    await mountMap(1600, runId, null, "background", { kind: "SERVED", runId, answer, story: seededStory(), language: "he" });
    expect(card().getAttribute("dir")).toBe("rtl");
    expect(rows()).toHaveLength(END_GAME_FOLD_LINES);
    const amounts = [...card().querySelectorAll<HTMLElement>(".m4ResultAmount")];
    expect(amounts.length).toBeGreaterThan(3);
    for (const amount of amounts) {
      const piece = amount.matches("bdi") ? amount : amount.querySelector("bdi")!;
      expect(piece.getAttribute("dir"), flat(amount)).toBe("ltr");
      expect(flat(piece)).toMatch(/^\p{Nd}/u);
    }
    for (const ai of card().querySelectorAll("[data-end-game-row] [data-ai-generated]")) expect(ai.getAttribute("lang")).toBe("he");
    const mark = card().querySelector<HTMLElement>("[data-end-game-mark]")!;
    expect(mark.getAttribute("dir")).toBe("ltr");
    expect(mark.closest("[data-ai-generated]")).toBeNull();
    // The other option inside the mark is the debate's text, in its own language and direction.
    expect(mark.querySelector("[data-ai-generated]")!.getAttribute("lang")).toBe("he");
    expect(mark.querySelector("[data-ai-generated]")!.getAttribute("dir")).toBe("rtl");
    expect(buttonNamed("Show all", card()).closest("[dir]")!.getAttribute("dir")).toBe("ltr");
  });

  it("after a dig: it says so, the dug path keeps its question and no longer says what it settled, the earlier answers stay readable", async () => {
    const runId = crypto.randomUUID();
    // The page says whose dig it was only where the version does (`dug_by`): the owner's own.
    const dugBy = (who: "OWNER" | "VISITOR" | undefined, id: string) => {
      const answer = answerOf("DUG", id);
      const { dug_by: _seeded, ...version } = answer.main_answer!.current!;
      return { ...answer, main_answer: { ...answer.main_answer!, current: { ...version, ...(who === undefined ? {} : { dug_by: who }) } } };
    };
    for (const who of ["VISITOR", undefined] as const) {
      const other = crypto.randomUUID();
      harness.answer = dugBy(who, other);
      await mountMap(1600, other);
      expect(card()).not.toBeNull();
      expect(flat(card()), String(who)).not.toContain("Updated after your dig");
      await unmountMap();
    }
    // The mock's own scene is the owner's dig.
    harness.answer = answerOf("DUG", runId);
    expect(harness.answer).toEqual(dugBy("OWNER", runId));
    await mountMap(1600, runId);
    expect(flat(card())).toContain("Updated after your dig");
    const dug = scene("DUG").dug!.path_id;
    expect(flat(pathCard(dug))).toContain("Decides:");
    expect(flat(pathCard(dug))).not.toContain("What this part settled");
    expect(flat(pathCard(dug === "b1" ? "b2" : "b1"))).toContain("What this part settled");
    expect(flat(page().querySelector(".m4AnswerEarlier .foldH"))).toBe(CATALOG["v4.mainAnswer.earlier"]);
    await click(pathCard(dug).querySelector<HTMLButtonElement>(".m4PathCardMain")!);
    const heads = [...page().querySelectorAll(".m4Panel-path h3")].map(flat);
    expect(heads).toContain("Decides:");
    expect(heads).not.toContain("What this part settled");
    await unmountMap();
    const fresh = crypto.randomUUID();
    harness.answer = answerOf("RECIPE", fresh);
    await mountMap(1600, fresh);
    expect(flat(card())).not.toContain("Updated after your dig");
  });

  it("on a phone it is whole on the question's own screen, and folds to its title, a button, with a path open", async () => {
    const runId = crypto.randomUUID();
    harness.answer = answerOf("RECIPE", runId);
    await mountMap(375, runId);
    expect(card().querySelector("h2 button")).toBeNull();
    expect(rows()).toHaveLength(END_GAME_FOLD_LINES);
    await click(page().querySelector<HTMLButtonElement>(".m4PathListRow")!);
    const fold = card().querySelector<HTMLButtonElement>("h2 button")!;
    expect([flat(fold), fold.getAttribute("aria-expanded")]).toEqual(["Two-day panettone", "false"]);
    expect(rows()).toEqual([]);
    expect(page().querySelector("[data-end-game-details]")).toBeNull();
    await click(fold);
    expect(card().querySelector("h2 button")!.getAttribute("aria-expanded")).toBe("true");
    expect(rows()).toHaveLength(END_GAME_FOLD_LINES);
  });
});

describe("the page's ready note on a debate whose answer is the thing asked for", () => {
  it("never says the short answer is ready, though its story comes after the page stopped waiting: the thing was there all along", async () => {
    const runId = crypto.randomUUID();
    const answer = answerOf("RECIPE", runId);
    harness.answer = answer;
    harness.story = seed.story(answer.answer_id, "WRITING", "2026-12-21T18:41:00.000Z") as AnswerStory;
    await mountMap(1600, runId);
    // The story's reads back off and stop after 15 minutes, then go on every 5 minutes (tests/render/v4-debate-wait.test.tsx).
    await advance(910_100);
    await settle();
    harness.story = seededStory();
    const before = harness.loadStory.mock.calls.length;
    await advance(301_000);
    await settle(200);
    expect(harness.loadStory.mock.calls.length).toBe(before + 1);
    expect(page().querySelector("[data-end-game-story]")).not.toBeNull();
    expect(page().querySelector(".m4ReadyNote")).toBeNull();
    expect(text()).not.toContain(CATALOG["v4.ready.shortAnswer"]);
    expect(page().querySelector(".m4DebPage")!.getAttribute("data-tab-prefix") ?? "").toBe("");
  });
});

describe("(b) while the person waits, and (d) the debate that then gives an ordinary answer", () => {
  const running = (runId: string, step?: "WRITING" | "CHECKING"): RunProjection => RunProjectionSchema.parse({
    run_ref: runId, question_line: "How do I bake a panettone?", state: "RUNNING", terminal_reason: null, hold_until: null,
    branches: endGameAnswerOf(seed, scene("RECIPE")).branches,
    path_progress: scene("RECIPE").paths.map((_, at) => ({ path_id: `b${String(at + 1)}`, step: null, points: [], findings: [] })),
    ...(step === undefined ? {} : { answer_step: step })
  });
  const WRITING = "Writing what you asked for";
  const CHECKING = "Other AIs are checking it";

  for (const width of [375, 1600] as const) {
    it(`says it is being written, then checked; an ordinary answer then keeps none of it (${String(width)} px)`, async () => {
      const runId = crypto.randomUUID();
      harness.answer = plainAnswerOf(runId, { advice_line: true });
      harness.run = running(runId, "WRITING");
      await mountMap(width, runId);
      expect(flat(page().querySelector("[data-wait-word]"))).toBe(WRITING);
      expect(page().querySelector("[data-wait-word]")!.getAttribute("role")).toBe("status");
      if (width === 375) expect(flat(page().querySelector(".m4DebPhoneBar [data-bar-status]"))).toBe(WRITING);
      expect(text()).not.toContain(CATALOG["v4.paths.writingAnswer"]);
      harness.run = running(runId, "CHECKING");
      await advance(5_100);
      await settle(200);
      expect(flat(page().querySelector("[data-wait-word]"))).toBe(CHECKING);
      expect(text()).not.toContain(WRITING);
      harness.run = null;
      await advance(5_100);
      await settle(200);
      expect(page().querySelector(".m4AnswerCard")).not.toBeNull();
      expect(page().querySelector("[data-end-game], [data-end-game-details], [data-end-game-asked], [data-end-game-story]")).toBeNull();
      expect(text()).not.toMatch(/Writing what you asked for|Other AIs are checking it|You asked for|Decides:|What this part settled/u);
    });
  }

  it("a debate of one company says only that it is checked once more, never whose AI checks it", async () => {
    const runId = crypto.randomUUID();
    harness.run = RunProjectionSchema.parse({ ...running(runId, "CHECKING"), one_company: true });
    await mountMap(375, runId);
    expect(flat(page().querySelector("[data-wait-word]"))).toBe("It is being checked once more");
    expect(flat(page().querySelector(".m4DebPhoneBar [data-bar-status]"))).toBe("It is being checked once more");
    expect(text()).not.toContain(CHECKING);
  });

  it("a run that names no step waits in today's words", async () => {
    const runId = crypto.randomUUID();
    harness.run = running(runId);
    await mountMap(1600, runId);
    expect(flat(page().querySelector("[data-wait-word]"))).toBe(CATALOG["v4.state.LOOKING"]);
    expect(text()).not.toMatch(/Writing what you asked for|Other AIs are checking it/u);
  });

  const markupOf = (runId: string): string => page().innerHTML.replaceAll(runId, "RUN").replace(/«r[0-9a-z]+»|:r[0-9a-z]+:|_r_[0-9a-z]+_/gu, "ID");
  const AT = new Date("2026-12-22T09:00:00.000Z");
  const drawn = async (extra: Partial<Answer>): Promise<string> => {
    await unmountMap();
    resetHarness();
    vi.setSystemTime(AT);
    const runId = "aaaa3131-3131-4131-8131-313131313131";
    harness.answer = plainAnswerOf(runId, extra);
    await mountMap(1600, runId);
    return runId;
  };

  it("the ordinary answer with the advice line is today's page plus that one line, above the answer's paragraphs", async () => {
    const without = markupOf(await drawn({}));
    expect(text()).not.toContain("This is not professional advice.");
    const runId = await drawn({ advice_line: true });
    const line = page().querySelector<HTMLElement>("[data-advice-line]")!;
    expect(flat(line)).toBe("This is not professional advice. Check it with a qualified person before you act.");
    expect(line.closest(".m4AnswerCard")).not.toBeNull();
    expect(follows(line, page().querySelector(".m4AnswerHeadline")!)).toBe(true);
    line.remove();
    expect(markupOf(runId)).toBe(without);
  });
});

describe("(c) the writing failed: nothing else is lost", () => {
  it("the paths stand under the sentence and the way on, each with what it settled", async () => {
    const runId = END_GAME_FAILED.runRef;
    harness.run = RunProjectionSchema.parse(endGameFailedRunOf());
    await mountMap(1600, runId);
    const title = page().querySelector("h1")!;
    expect(flat(title)).toBe(CATALOG["v4.debate.failedTitle"]);
    const paths = page().querySelector<HTMLElement>("[data-failed-paths]")!;
    expect(flat(paths.querySelector("h2"))).toBe(CATALOG["v4.paths.yourPaths"]);
    expect(follows(buttonNamed("Continue where it stopped"), paths)).toBe(true);
    for (const path of END_GAME_FAILED.paths) {
      expect(flat(paths)).toContain(path.title);
      expect(flat(paths)).toContain(`Decides: ${path.question}`);
    }
    expect(flat(paths)).toContain("What this part settled");
    expect(flat(paths)).toContain(END_GAME_FAILED.paths[0]!.settled!.split("\n")[0]!);
    // The AIs wrote these texts: the site's own AI notice stands over them, as on the debate's page.
    const notices = page().querySelectorAll<HTMLElement>(".aiNotice");
    expect(notices).toHaveLength(1);
    expect(notices[0]!.querySelector("a[href='/ai-transparency']")).not.toBeNull();
    expect(follows(notices[0]!, paths)).toBe(true);
    expect(text()).not.toMatch(/END_GAME|RUNNER_|Writing what you asked for|You asked for/u);
  });

  it("in a debate of one company they say what its AIs agreed on", async () => {
    const runId = END_GAME_FAILED.runRef;
    harness.run = RunProjectionSchema.parse({ ...endGameFailedRunOf(), one_company: true });
    await mountMap(1600, runId);
    const paths = page().querySelector<HTMLElement>("[data-failed-paths]")!;
    expect(flat(paths)).toContain("What the AIs agreed on in this part");
    expect(flat(paths)).not.toContain("What this part settled");
  });

  it("some of the quota used, and it can go on: what the AIs already found is kept, said over those very paths", async () => {
    const runId = END_GAME_FAILED.runRef;
    harness.run = RunProjectionSchema.parse({ ...endGameFailedRunOf(), quota_used: "SOME", continuable: true });
    await mountMap(1600, runId);
    expect(text()).toContain(CATALOG["v4.failed.stoppedKept"]);
    expect(text()).not.toContain(CATALOG["v4.debate.failedSomeTaken"]);
    const kept = [...page().querySelectorAll("p")].find((line) => flat(line) === CATALOG["v4.failed.stoppedKept"])!;
    expect(follows(kept, page().querySelector("[data-failed-paths]")!)).toBe(true);
  });

  it("another failure shows today's page, whatever paths its read carries", async () => {
    const runId = END_GAME_FAILED.runRef;
    harness.run = RunProjectionSchema.parse({ ...endGameFailedRunOf(), terminal_reason: "RUNNER_EXECUTION_FAILED:PROVIDER_CALL_FAILED" });
    await mountMap(1600, runId);
    expect(page().querySelector("[data-failed-paths], .aiNotice")).toBeNull();
    expect(text()).not.toContain(END_GAME_FAILED.paths[0]!.title);
  });
});

describe("(e) a version with no structure after a newer dig: its text alone", () => {
  it("shows the newest text in the plain card, the advice line where the server sends it, and no mark of a structure", async () => {
    const runId = crypto.randomUUID();
    const dug = endGameAnswerOf(seed, scene("DUG")) as Answer;
    const { end_game: _structure, ...plain } = dug;
    harness.answer = AnswerSchema.parse({ ...plain, run_ref: runId, advice_line: true });
    await mountMap(1600, runId);
    expect(flat(page().querySelector(".m4AnswerCard"))).toContain(dug.main_answer!.current!.segments[0]!.text.split("\n")[0]!);
    expect(page().querySelector("[data-advice-line]")).not.toBeNull();
    expect(page().querySelector("[data-end-game], [data-end-game-details]")).toBeNull();
    expect(text()).not.toMatch(/You asked for|Updated after your dig|Decides:|What this part settled/u);
  });

  it("an ordinary debate's page has none of it", async () => {
    const runId = crypto.randomUUID();
    harness.answer = AnswerSchema.parse(seededAnswer(runId));
    await mountMap(1600, runId);
    expect(page().querySelector("[data-end-game], [data-end-game-details], [data-advice-line], [data-end-game-story]")).toBeNull();
    expect(text()).not.toMatch(/You asked for|Decides:|What this part settled/u);
  });
});

describe("the card on its own", () => {
  let root: Root | null = null;
  let host: HTMLElement;
  const draw = async (node: ReactNode): Promise<HTMLElement> => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root!.render(node));
    return host;
  };
  afterEach(async () => { await act(async () => root?.unmount()); root = null; host?.remove(); });
  const lines = (count: number): V4EndGame => v4EndGameOf(EndGameSchema.parse({ ...RECIPE, parts: [{ heading: null,
    lines: Array.from({ length: count }, (_, at) => ({ text: `Step ${String(at + 1)}`, state: "SETTLED", other: null, why: null, unargued_amount: false })) }] }), "en", CATALOG)!;
  const cardFor = (game: V4EndGame, onReport = false): ReactNode =>
    <V4EndGameCard game={game} catalog={CATALOG} locale="en" howSure={<p>how sure</p>} folded={false} updatedAfterDig={false} whole={onReport} />;

  it("eighteen lines are never folded; nineteen are", async () => {
    expect(rows(await draw(cardFor(lines(18))))).toHaveLength(18);
    await act(async () => root!.unmount());
    expect(rows(await draw(cardFor(lines(19))))).toHaveLength(END_GAME_FOLD_LINES);
  });

  type DrawnLine = EndGame["parts"][number]["lines"][number];
  const settled = (count: number, from = 1): DrawnLine[] =>
    Array.from({ length: count }, (_, at) => ({ text: `Step ${String(at + from)}`, state: "SETTLED", other: null, why: null, unargued_amount: false }));
  const gameOf = (parts: EndGame["parts"]): V4EndGame => v4EndGameOf(EndGameSchema.parse({ ...RECIPE, parts }), "en", CATALOG)!;

  it("no heading stands last before \"Show all\": it comes with its lines, and takes the focus as the first thing newly shown", async () => {
    // Fourteen lines, then a heading in the fifteenth place.
    const drawn = await draw(cardFor(gameOf([{ heading: null, lines: settled(14) }, { heading: "The second day", lines: settled(6, 15) }])));
    expect(rows(drawn)).toHaveLength(END_GAME_FOLD_LINES - 1);
    expect(flat(drawn)).not.toContain("The second day");
    await click(buttonNamed("Show all", card(drawn)));
    expect(rows(drawn)).toHaveLength(21);
    expect(flat(document.activeElement)).toBe("The second day");
  });

  it("a heading in the fourteenth place stays, with its first line under it", async () => {
    const drawn = await draw(cardFor(gameOf([{ heading: null, lines: settled(13) }, { heading: "The second day", lines: settled(6, 14) }])));
    expect(rows(drawn).slice(-2).map(flat)).toEqual(["The second day", "Step 14"]);
    expect(rows(drawn)).toHaveLength(END_GAME_FOLD_LINES);
  });

  const lastLine = (line: Partial<DrawnLine>): V4EndGame => gameOf([{ heading: null, lines: [...settled(24), { ...settled(1, 25)[0]!, ...line }] }]);

  it("the note on amounts stands outside the fold, also when the only amount not argued is behind it", async () => {
    const drawn = await draw(cardFor(lastLine({ text: "Salt: 10 g", state: "NOT_ARGUED", unargued_amount: true })));
    expect(rows(drawn)).toHaveLength(END_GAME_FOLD_LINES);
    expect(drawn.querySelector("[data-end-game-row] [data-end-game-mark]")).toBeNull();
    expect(flat(drawn.querySelector("[data-end-game-note]"))).toBe(`* ${CATALOG["v4.result.amountsNote"]!}`);
  });

  it("a line not argued that holds no amount brings no note, folded or open: the note speaks of amounts alone", async () => {
    const drawn = await draw(cardFor(lastLine({ text: "Let it cool", state: "NOT_ARGUED" })));
    expect(rows(drawn)).toHaveLength(END_GAME_FOLD_LINES);
    expect(drawn.querySelector("[data-end-game-note]")).toBeNull();
    await click(buttonNamed("Show all", card(drawn)));
    expect(flat(rows(drawn).at(-1))).toBe("Let it cool not argued in this debate");
    expect(drawn.querySelector("[data-end-game-note]")).toBeNull();
  });

  it("what a point would change is drawn as the server sends it, and only where it does", async () => {
    const game = v4EndGameOf(EndGameSchema.parse({ ...RECIPE, open: [{ text: "Which flour", mark: "NOT_CHECKED", would_change: "The crumb would be finer." }] }), "en", CATALOG)!;
    const drawn = await draw(<V4EndGameDetails game={game} catalog={CATALOG} />);
    expect(flat(drawn.querySelector("[data-end-game-open]"))).toBe("Which flour Not checked in this debate The crumb would be finer.");
    expect(drawn.querySelectorAll("[data-end-game-would-change]")).toHaveLength(1);
  });

  it("no AI could check it: the line is the site's, in the page's direction whatever the debate's, also on a report", () => {
    const game = v4EndGameOf(EndGameSchema.parse({ ...RECIPE, unchecked: true }), "he", CATALOG)!;
    for (const onReport of [false, true]) {
      const template = document.createElement("div");
      template.innerHTML = renderToStaticMarkup(cardFor(game, onReport));
      const line = template.querySelector<HTMLElement>("[data-answer-unchecked]")!;
      expect([card(template).getAttribute("dir"), line.closest("[dir]")!.getAttribute("dir")]).toEqual(["rtl", "ltr"]);
      // Over the thing, and nothing of how sure it is.
      expect(follows(line, template.querySelector("[data-end-game-row]")!)).toBe(true);
      expect(flat(template)).not.toContain("how sure");
    }
  });

  it("a line whose words look like a mark is drawn as ordinary text", async () => {
    const game = v4EndGameOf(EndGameSchema.parse({ ...RECIPE, parts: [{ heading: null,
      lines: [{ text: "Butter [still open: or 200 g]", state: "SETTLED", other: null, why: null, unargued_amount: false }] }] }), "en", CATALOG)!;
    const drawn = await draw(cardFor(game));
    expect(flat(rows(drawn)[0])).toBe("Butter [still open: or 200 g]");
    expect(drawn.querySelector("[data-end-game-mark]")).toBeNull();
  });

  it("one the team corrected: its plain lines and what it says about itself, no fold and no mark", () => {
    const game = v4EndGameOf(CorrectedEndGameSchema.parse({ harm: true,
      corrected: { answer: Array.from({ length: 25 }, (_, at) => `Line ${String(at + 1)}`), details: ["Because it is safer."] } }), "en", CATALOG)!;
    const template = document.createElement("div");
    // On a report, which has its own heading over the card: no heading at all. On the public page: one, for screen readers only.
    template.innerHTML = renderToStaticMarkup(<>{cardFor(game, true)}<V4EndGameDetails game={game} catalog={CATALOG} /></>);
    expect(template.querySelector("h1, h2, h3, h4, h5, h6")).toBeNull();
    template.innerHTML = renderToStaticMarkup(<>{cardFor(game)}<V4EndGameDetails game={game} catalog={CATALOG} /></>);
    expect([...template.querySelectorAll("h1, h2, h3, h4, h5, h6")].map((one) => [one.tagName, one.className])).toEqual([["H2", "sr"]]);
    expect(rows(template)).toHaveLength(25);
    expect(flat(template)).toContain("Corrected by our team");
    expect(flat(template)).toContain("Because it is safer.");
    expect(flat(template)).toContain(CATALOG["v4.result.notAdvice"]);
    expect(template.querySelector("button, [data-end-game-mark], [data-end-game-note]")).toBeNull();
    // The page does not know what was asked for, nor the pages it builds on: it says neither, and never "own knowledge" in their place.
    expect(template.querySelector("[data-end-game-asked]")).toBeNull();
    expect(flat(template)).not.toContain(CATALOG["v4.endGame.askedFor"]!.split("{what}")[0]!.trim());
    expect(flat(template)).not.toContain(CATALOG["v4.result.ownKnowledge"]);
    expect(template.querySelector(".m4ResultHead")).toBeNull();
    // With no title and nothing asked for, the card is named by the team's line.
    const named = card(template).getAttribute("aria-labelledby")!;
    expect(flat(template.querySelector(`[id="${named}"]`))).toBe("Corrected by our team");
  });

  it("one the team corrected has a heading for screen readers only, and none on a report: what a sighted person reads is as it was, mark for mark", () => {
    const drawnOf = (harm: boolean, onReport: boolean): HTMLElement => {
      const game = v4EndGameOf(correctedGame(harm), "en", CATALOG)!;
      const template = document.createElement("div");
      template.innerHTML = renderToStaticMarkup(<>{cardFor(game, onReport)}<V4EndGameDetails game={game} catalog={CATALOG} /></>);
      return template;
    };
    // BEFORE: these two cards' digests from the code before the heading was drawn.
    const before = ["ce5d2de59929e228bf8146a597c3b3c67b328bc85593bba07e8dd7524aed9007", "d906387e79b5312b6c80d998ed75a9fd6237c97ad3156f1e2611653290868836"];
    const now: string[] = [];
    const drawnHeadings: number[] = [];
    for (const [harm, onReport] of [[true, false], [false, false], [true, true], [false, true]] as const) {
      const template = drawnOf(harm, onReport);
      const headings = [...template.querySelectorAll("h1, h2, h3, h4, h5, h6")];
      for (const heading of headings) {
        expect([heading.tagName, heading.className, flat(heading)]).toEqual(["H2", "sr", CATALOG["v4.mainAnswer.title"]]);
        heading.remove();
      }
      const markup = template.innerHTML.replace(/«[^»]*»|:R[0-9a-zA-Z_]*:|:r[0-9a-zA-Z_]*:|_R_[0-9a-zA-Z_]*_/gu, "ID");
      now.push(createHash("sha256").update(markup, "utf8").digest("hex"));
      drawnHeadings.push(headings.length);
    }
    expect(now).toEqual([...before, ...before]);
    expect(drawnHeadings).toEqual([1, 1, 0, 0]);
    // Hidden from sight by the site's own rule, which stays in the page for a screen reader (never display:none).
    expect(readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/app.css"), "utf8"))
      .toMatch(/^\.sr\{position:absolute;width:1px;height:1px;[^}]*overflow:hidden;clip:rect\(0 0 0 0\)/mu);
  });

  it("nothing open, nothing set aside: only why this version", () => {
    const game = v4EndGameOf(EndGameSchema.parse({ ...RECIPE, open: [], set_aside: [], checking_changed: null, choices: [] }), "en", CATALOG)!;
    const template = document.createElement("div");
    template.innerHTML = renderToStaticMarkup(<V4EndGameDetails game={game} catalog={CATALOG} />);
    expect([...template.querySelectorAll("h2, h3")].map(flat)).toEqual(["Why this version"]);
  });
});
