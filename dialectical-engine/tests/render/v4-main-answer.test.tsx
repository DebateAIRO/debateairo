// @vitest-environment jsdom

import { createHash } from "node:crypto";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnswerSchema, DebateResultSchema, type Answer, type MainAnswerVersion, type RunProjection } from "../../packages/contract/src/index.js";
import { answerVersions, V4AnswerCard } from "../../apps/ui/components/v4/V4AnswerCard.js";
import { STORY_FIXTURE_ANSWER, storyFixture } from "../../apps/ui/lib/v3/storyFixture.js";
import { buildV4Map } from "../../apps/ui/lib/v4/mapModel.js";
import { formatDate } from "../../apps/ui/lib/i18n/translate.js";
import * as storyFixtures from "../../apps/ui/lib/v3/storyFixture.js";
import { createSeed, RESULT_SCENES } from "../../tools/v4-mock-api/seed.js";
import { advance, CATALOG, click, harness, mountMap, openPath, page, PATHS, resetHarness, seededAnswer, settle, unmountMap } from "./v4-debate-harness.js";

vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));

/*
 * Decision 3 of 31 Oct: on the V4 debate page, the latest version of the main answer, why it changed, and the earlier ones
 * readable. V4 screen review (3 Nov): map-d1 A puts that answer in one card across the top (the redesign keeps it whole on a
 * computer; only a phone away from "Your question" keeps its one line); map-f2: only the newest answer is called current, the others (the first answer included) are under
 * "Earlier versions of the answer", with their dates, and the panel of "Your question" shows the evidence, not a second copy.
 */
const version = (at: number, text: string, more: Partial<MainAnswerVersion> = {}): MainAnswerVersion => ({
  version: at, updated_at: `2026-10-0${String(at)}T10:00:00.000Z`, trigger: "PATH_REWRITE", position_ref: "n-smr", segments: [{ text }], ...more });
const card = (): HTMLElement => page().querySelector<HTMLElement>(".m4AnswerCard")!;
const answerWith = (runId: string, main: Answer["main_answer"]): Answer => AnswerSchema.parse(seededAnswer(runId, { main_answer: main }));
const FIRST_WORDS = "Our answer: put most new money into renewables and storage";

beforeEach(() => { vi.useFakeTimers(); resetHarness(); });
afterEach(async () => { await unmountMap(); vi.useRealTimers(); });

describe("the answer card on the debate page", () => {
  it("before any change: the first answer is the current one, with how sure, and no earlier versions", async () => {
    const runId = crypto.randomUUID();
    harness.answer = AnswerSchema.parse(seededAnswer(runId, {}));
    await mountMap(1600, runId);
    expect(card().classList.contains("m4AnswerCardFolded")).toBe(false);
    // The design's eyebrow: the AI badge (drawn only, aria-hidden) and the label's words.
    expect(card().querySelector(".m4Eyebrow > .mut")!.textContent).toBe(CATALOG["v4.panel.answerRoot"]);
    expect(card().querySelector(".m4AnswerHeadline")!.textContent).toContain(FIRST_WORDS);
    expect(card().querySelector(".m4AnswerSure .m4BarCounts")!.textContent).toContain(CATALOG["v4.panel.confidence"]);
    expect(card().querySelector(".m4AnswerEarlier")).toBeNull();
    // The panel of "Your question" shows the evidence, not a second copy of the answer.
    expect(page().querySelector(".m4Panel")!.textContent).not.toContain(FIRST_WORDS);
  });

  it("shows the newest version and why, with the earlier ones under it, newest first, the first answer last", async () => {
    const runId = crypto.randomUUID();
    const history = [version(1, "CHECK-first answer."), version(2, "CHECK-second answer."), version(3, "CHECK-third answer.", { trigger: "CHILD_PATH" })];
    harness.answer = answerWith(runId, { current: history[2]!, history });
    await mountMap(1600, runId);
    expect(card().querySelector(".m4AnswerHeadline")!.textContent).toBe("CHECK-third answer.");
    // Why it changed, naming the path (AI text, marked as such).
    const note = [...card().querySelectorAll(".m4AnswerNote")].find((line) => line.querySelector("[data-ai-generated]") !== null)!;
    expect(note.textContent).toContain("because a dig further down changed");
    // The design's fold (kit Fold): closed, its head button names it.
    const earlier = card().querySelector<HTMLElement>(".m4AnswerEarlier")!;
    expect(earlier.querySelector(".fold")!.classList.contains("open")).toBe(false);
    expect(earlier.querySelector(".foldH")!.getAttribute("aria-expanded")).toBe("false");
    expect(earlier.querySelector(".foldH")!.textContent).toBe(CATALOG["v4.mainAnswer.earlier"]);
    const bodies = [...earlier.querySelectorAll(".m4AnswerVersion")].map((item) => item.textContent ?? "");
    expect(bodies).toHaveLength(3);
    expect(bodies[0]).toContain("CHECK-second answer.");
    expect(bodies[1]).toContain("CHECK-first answer.");
    expect(bodies[2]).toContain(FIRST_WORDS);
    // Only one answer is ever called current.
    expect(page().textContent).not.toContain(CATALOG["v4.mainAnswer.title"]);
  });

  it("the owner's 5 Nov answer 4 A: its dates take the long form with the year (\"Updated on 3 October 2026 …\")", async () => {
    const runId = crypto.randomUUID();
    const history = [version(1, "CHECK-first answer."), version(2, "CHECK-second answer."), version(3, "CHECK-third answer.")];
    harness.answer = answerWith(runId, { current: history[2]!, history });
    await mountMap(1600, runId);
    // Through the shared date helper, so the words follow it when English goes day first.
    const long = (iso: string): string => formatDate("en", iso, { dateStyle: "long" });
    expect(long(history[2]!.updated_at)).toMatch(/2026/u);
    const why = [...card().querySelectorAll(".m4AnswerNote")].find((line) => line.querySelector("[data-ai-generated]") !== null)!;
    expect(why.textContent).toContain(`Updated on ${long(history[2]!.updated_at)} because`);
    const titles = [...card().querySelectorAll(".m4AnswerEarlier .m4AnswerVersion > .m4AnswerSectionTitle")].map((title) => title.textContent);
    expect(titles).toEqual([
      CATALOG["v4.mainAnswer.version"]!.replace("{version}", "2").replace("{date}", long(history[1]!.updated_at)),
      CATALOG["v4.mainAnswer.version"]!.replace("{version}", "1").replace("{date}", long(history[0]!.updated_at)),
      CATALOG["v4.answerCard.firstOn"]!.replace("{date}", long(harness.answer!.as_of))
    ]);
  });

  it("says when a change is being written, and marks a reservation", async () => {
    const runId = crypto.randomUUID();
    harness.answer = answerWith(runId, { current: null, history: [], writing: true });
    await mountMap(1600, runId);
    expect(card().querySelector("[role=status]")!.textContent).toBe(CATALOG["v4.mainAnswer.writing"]);
    await unmountMap();
    const other = crypto.randomUUID();
    const only = version(1, "CHECK-answer.", { with_reservation: true });
    harness.answer = answerWith(other, { current: only, history: [only] });
    await mountMap(1600, other);
    expect(card().textContent).toContain(CATALOG["v4.mainAnswer.reservation"]);
    // The first answer is now an earlier version.
    expect(card().querySelector(".m4AnswerEarlier")!.textContent).toContain(FIRST_WORDS);
  });

  // The design (12-map.js Map, MapDigRunning) keeps the whole answer card above the map while a path is open beside it,
  // and draws no fold for a short window (the 3 Nov map-d1 fold is gone on a computer).
  it("stays whole when another question is open, with no folded line and nothing inert", async () => {
    const runId = crypto.randomUUID();
    harness.answer = AnswerSchema.parse(seededAnswer(runId, {}));
    await mountMap(1600, runId);
    await openPath(PATHS.mix);
    expect(page().querySelector(".m4Panel-path")).not.toBeNull();
    expect(card().classList.contains("m4AnswerCardFolded")).toBe(false);
    expect(card().querySelector<HTMLButtonElement>(".m4AnswerFoldLine")!.hidden).toBe(true);
    expect(card().querySelector(".m4AnswerFold")!.hasAttribute("inert")).toBe(false);
    expect(card().querySelector(".m4AnswerHeadline")!.textContent).toContain(FIRST_WORDS);
    // No fold button either: the card has nothing to fold.
    expect(card().querySelector(".m4AnswerFoldBtn")).toBeNull();
  });

  it("on a phone, the folded line goes back to \"Your question\"", async () => {
    const runId = crypto.randomUUID();
    harness.answer = AnswerSchema.parse(seededAnswer(runId, {}));
    await mountMap(375, runId);
    await click(page().querySelector<HTMLButtonElement>(".m4PathListRow")!);
    expect(page().querySelector(".m4Panel-path")).not.toBeNull();
    await click(card().querySelector<HTMLButtonElement>(".m4AnswerFoldLine")!);
    expect(page().querySelector(".m4Panel-root")).not.toBeNull();
    expect(card().classList.contains("m4AnswerCardFolded")).toBe(false);
  });
});

describe("which answer is current (map-f2)", () => {
  const main = (at: string, text: string, n = 1): MainAnswerVersion => ({ ...version(n, text), updated_at: at });
  it("the newest rewrite; the first answer always last; a report is never one of them", () => {
    const first = main("2026-10-30T10:00:00.000Z", "Rewritten.");
    const second = main("2026-10-31T10:00:00.000Z", "Rewritten again.", 2);
    const kinds = answerVersions({ mainAnswer: { current: second, history: [first, second] }, answeredAt: "2026-10-28T10:00:00.000Z" });
    expect(kinds.map((entry) => entry.kind)).toEqual(["MAIN", "MAIN", "FIRST"]);
    expect(kinds.map((entry) => entry.key)).toEqual(["main:2", "main:1", "first"]);
    expect(answerVersions({ mainAnswer: null, answeredAt: null }).map((entry) => entry.kind)).toEqual(["FIRST"]);
  });
});

describe("the card always shows the debate's own main answer", () => {
  const map = buildV4Map({ runId: "run-1", answer: STORY_FIXTURE_ANSWER, story: storyFixture("READY") });

  it("its label is the answer's, never a report's, and it takes no report text", () => {
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(
      <V4AnswerCard map={map} mainAnswer={null} answeredAt="2026-10-28T10:00:00.000Z" folded={false} onUnfold={() => {}} catalog={CATALOG} locale="en" />
    );
    expect(root.querySelector(".m4Eyebrow > .mut")!.textContent).toBe(CATALOG["v4.panel.answerRoot"]);
    expect(root.textContent).not.toContain("From your report");
  });
});

/*
 * Intent first, part 3b, Task 2 (plan decisions 1 and 8; spec 2026-12-21 §5 "The finished page, top"): the result the debate built stands
 * directly under the question and above the answer card, outside the map (its arrow keys are the map's own); it is hidden while the debate
 * runs; on a phone with a path selected it folds to its heading. A debate with no result draws the page it drew before, byte for byte.
 */
describe("the result under the question", () => {
  const RECIPE = DebateResultSchema.parse(RESULT_SCENES[0].result);
  const block = (): HTMLElement | null => page().querySelector<HTMLElement>("section.m4Result");
  const withResult = (runId: string): Answer => AnswerSchema.parse(seededAnswer(runId, { result: RECIPE }));
  const follows = (first: Node, second: Node): boolean => (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

  it("stands after the question (the h1) and before the answer card and its heading, outside the map", async () => {
    const runId = crypto.randomUUID();
    harness.answer = withResult(runId);
    await mountMap(1600, runId);
    const shown = block()!;
    expect(shown.querySelector("h2")!.textContent).toBe(CATALOG["v4.result.heading"]);
    const h1 = page().querySelector("h1")!;
    expect(h1.textContent).toContain("Should countries build new nuclear power");
    expect(follows(h1, shown)).toBe(true);
    expect(follows(shown, card())).toBe(true);
    expect(follows(shown, card().querySelector(".m4AnswerHeadline")!)).toBe(true);
    expect(shown.closest(".m4DebMapCol")).toBeNull();
    expect(page().querySelectorAll("section.m4Result")).toHaveLength(1);
    // Its parts, its pages and its labels, as the block draws them.
    expect([...shown.querySelectorAll("h3.m4ResultPartTitle")].map((h3) => h3.textContent)).toEqual(RECIPE.parts.map((part) => part.heading));
    expect(shown.querySelector(".m4ResultBasis")!.textContent).toBe("Builds on: A home panettone, step by step and flourguild.example");
    expect(shown.querySelector(".m4ResultNote")).not.toBeNull();
    // Not folded on a computer, whatever is open.
    await openPath(PATHS.mix);
    expect(block()!.querySelector("h2 button")).toBeNull();
    expect(block()!.querySelector(".m4ResultPart")).not.toBeNull();
  });

  it("on a phone: open on the question's own screen; folded to its heading with a path selected, opened in place by its button", async () => {
    const runId = crypto.randomUUID();
    harness.answer = withResult(runId);
    await mountMap(375, runId);
    expect(block()!.querySelector("h2 button")).toBeNull();
    expect(block()!.querySelectorAll(".m4ResultPart")).toHaveLength(RECIPE.parts.length);
    await click(page().querySelector<HTMLButtonElement>(".m4PathListRow")!);
    expect(page().querySelector(".m4Panel-path")).not.toBeNull();
    const fold = block()!.querySelector<HTMLButtonElement>("h2 button")!;
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    expect(block()!.querySelector(".m4ResultPart")).toBeNull();
    await click(fold);
    expect(block()!.querySelector("h2 button")!.getAttribute("aria-expanded")).toBe("true");
    expect(block()!.querySelectorAll(".m4ResultPart")).toHaveLength(RECIPE.parts.length);
    // Back on the question: open, no button.
    await click(card().querySelector<HTMLButtonElement>(".m4AnswerFoldLine")!);
    expect(page().querySelector(".m4Panel-root")).not.toBeNull();
    expect(block()!.querySelector("h2 button")).toBeNull();
  });

  it("while the debate runs there is no block; once its answer is served, the block is there", async () => {
    const runId = crypto.randomUUID();
    harness.answer = withResult(runId);
    const running: RunProjection = { run_ref: runId, question_line: "Should countries build new nuclear power?", state: "RUNNING", terminal_reason: null, hold_until: null };
    harness.run = running;
    await mountMap(1600, runId);
    expect(block()).toBeNull();
    harness.run = null;
    await advance(5_100);
    await settle(200);
    expect(block()).not.toBeNull();
  });

  it("Task 2 review: an older answer whose short answer is still being written shows no block; once the short answer is ready, it does", async () => {
    const runId = crypto.randomUUID();
    harness.answer = withResult(runId);
    expect(harness.answer.branches).toBeUndefined();
    harness.story = createSeed(storyFixtures).story(harness.answer.answer_id, "WRITING", "2026-10-27T15:41:00.000Z") as never;
    await mountMap(1600, runId);
    expect(page().querySelector(".m4AnswerCard")).not.toBeNull();
    expect(page().querySelector(".m4MapBranch")).toBeNull();
    expect(block()).toBeNull();
    harness.story = createSeed(storyFixtures).story(harness.answer.answer_id, "READY", "2026-10-27T15:41:00.000Z") as never;
    await advance(10_100);
    await settle();
    expect(page().querySelectorAll(".m4MapBranch").length).toBeGreaterThan(0);
    expect(block()).not.toBeNull();
  });

  // The page's markup with ids, the run id and the clock held still (React's own ids differ from one mount to the next).
  const markupOf = (runId: string): string => page().innerHTML.replaceAll(runId, "RUN").replace(/«r[0-9a-z]+»|:r[0-9a-z]+:|_r_[0-9a-z]+_/gu, "ID");
  const NO_RESULT_RUN = "aaaa2121-2121-4121-8121-212121212121";
  const AT = new Date("2026-12-21T09:00:00.000Z");
  // At noon UTC, so the dates the page prints are the same days from UTC-11 to UTC+11 (the Mac, CI).
  const NOON = { as_of: "2026-10-27T12:00:00.000Z" };

  it("a debate with no result draws today's page, byte for byte", async () => {
    vi.setSystemTime(AT);
    harness.answer = AnswerSchema.parse(seededAnswer(NO_RESULT_RUN, NOON));
    await mountMap(1600, NO_RESULT_RUN);
    const markup = markupOf(NO_RESULT_RUN);
    expect(markup).not.toContain("m4Result");
    // The digest of this page as dev draws it, without this branch's result (dev commit bf637dc32: the answer card's index and boxes, PR #678).
    // A page change made on purpose for debates with no result moves it: then read the change, and set the new digest.
    expect(createHash("sha256").update(markup).digest("hex")).toBe(TODAY_NO_RESULT_DIGEST);
  });

  it("the block is the only difference a result makes to the page", async () => {
    vi.setSystemTime(AT);
    harness.answer = AnswerSchema.parse(seededAnswer(NO_RESULT_RUN, NOON));
    await mountMap(1600, NO_RESULT_RUN);
    const without = markupOf(NO_RESULT_RUN);
    await unmountMap();
    resetHarness();
    vi.setSystemTime(AT);
    harness.answer = AnswerSchema.parse(seededAnswer(NO_RESULT_RUN, { ...NOON, result: RECIPE }));
    await mountMap(1600, NO_RESULT_RUN);
    block()!.remove();
    expect(markupOf(NO_RESULT_RUN)).toBe(without);
  });
});

const TODAY_NO_RESULT_DIGEST = "505169df75c0913ec59abcc3dfb10d58ed2b4f2f16fc4dee221f5fd87fc67e34";
