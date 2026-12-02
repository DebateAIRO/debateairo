// @vitest-environment jsdom

import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnswerSchema, type Answer, type MainAnswerVersion } from "../../packages/contract/src/index.js";
import { answerVersions, V4AnswerCard, type V4ReportAnswer } from "../../apps/ui/components/v4/V4AnswerCard.js";
import { STORY_FIXTURE_ANSWER, storyFixture } from "../../apps/ui/lib/v3/storyFixture.js";
import { buildV4Map } from "../../apps/ui/lib/v4/mapModel.js";
import { formatDate } from "../../apps/ui/lib/i18n/translate.js";
import { CATALOG, click, harness, mountMap, openPath, page, PATHS, resetHarness, seededAnswer, unmountMap } from "./v4-debate-harness.js";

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
  const main = (at: string, text: string): MainAnswerVersion => ({ ...version(1, text), updated_at: at });
  it("the newest of a rewrite and a report's answer; the first answer always last", () => {
    const rewrite = main("2026-10-30T10:00:00.000Z", "Rewritten.");
    const kinds = (report: string | null) => answerVersions({
      mainAnswer: { current: rewrite, history: [rewrite] },
      reportAnswer: { version: 1, segments: ["Report."], writtenAt: report },
      answeredAt: "2026-11-02T10:00:00.000Z"
    }).map((entry) => entry.kind);
    expect(kinds("2026-10-31T10:00:00.000Z")).toEqual(["REPORT", "MAIN", "FIRST"]);
    expect(kinds("2026-10-29T10:00:00.000Z")).toEqual(["MAIN", "REPORT", "FIRST"]);
    expect(kinds(null)).toEqual(["MAIN", "REPORT", "FIRST"]);
    expect(answerVersions({ mainAnswer: null, reportAnswer: null, answeredAt: null }).map((entry) => entry.kind)).toEqual(["FIRST"]);
  });
});

describe("a report's answer on top of the card", () => {
  const LONG = "The whole report answer, paragraph one. ".repeat(20).trim();
  const map = buildV4Map({ runId: "run-1", answer: STORY_FIXTURE_ANSWER, story: storyFixture("READY") });
  const render = (report: V4ReportAnswer): HTMLElement => {
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(
      <V4AnswerCard map={map} mainAnswer={null} reportAnswer={report} answeredAt="2026-10-28T10:00:00.000Z" folded={false} onUnfold={() => {}}
        catalog={CATALOG} locale="en" />
    );
    return root;
  };

  it("sets the report's short answer as the headline and the whole answer under it in body type, labelled as the report's", () => {
    const root = render({ version: 2, segments: [LONG, "Second segment."], shortAnswer: "Short: mostly yes.", writtenAt: "2026-11-30T10:00:00.000Z" });
    expect(root.querySelector(".m4Eyebrow > .mut")!.textContent).toBe(CATALOG["v4.investigation.fromReport"]!.replace("{n}", "2"));
    expect([...root.querySelectorAll(".m4AnswerHeadline")].map((line) => line.textContent)).toEqual(["Short: mostly yes."]);
    const body = [...root.querySelectorAll(".m4AnswerInner .mp-ansL p.m4AnswerText")].map((line) => line.textContent);
    expect(body).toEqual([LONG, "Second segment."]);
    expect(root.querySelector(".m4AnswerHeadline")!.textContent).not.toContain(LONG);
    // The folded line names it by its short answer too.
    expect(root.querySelector(".m4AnswerFoldWords")!.textContent).toBe("Short: mostly yes.");
  });

  it("a report with no short answer: no headline at all, the whole answer in body type", () => {
    for (const shortAnswer of [null, "   "]) {
      const root = render({ version: 1, segments: [LONG], shortAnswer, writtenAt: "2026-11-30T10:00:00.000Z" });
      expect(root.querySelector(".m4AnswerHeadline")).toBeNull();
      expect([...root.querySelectorAll(".m4AnswerInner .mp-ansL p.m4AnswerText")].map((line) => line.textContent)).toEqual([LONG]);
    }
  });
});
