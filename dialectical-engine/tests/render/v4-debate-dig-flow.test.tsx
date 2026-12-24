// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskParentSchema, DIG_LEVEL_MAX, FREE_DIG_PICKS_MAX } from "../../packages/contract/src/index.js";
import { askedDigBoxId, digBoxKey } from "../../apps/ui/lib/v4/beforeStartId.js";
import { DIG_UNDO_MS, readDigUndo, undoDig } from "../../apps/ui/lib/v4/digUndo.js";
import {
  advance, branch, buttonNamed, buttonsNamed, CATALOG, click, digPart, expandBranch, harness, mountMap, openPath, page, panel, PATHS, readOut,
  resetHarness, seededAnswer, seededStory, settle, text, tray, typeInto, unmountMap, HARNESS_BRIEF, HARNESS_PER_CANDIDATE_NOTE
} from "./v4-debate-harness.js";
import { arrowless } from "../../apps/ui/components/v4/V4DigSuggest.js";

/** The redesign draws the leaf's arrow as an icon: its words are the catalogue's without the "›". */
const CHOOSE_WHAT = arrowless(CATALOG["v4.dig.chooseWhat"]!);

vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));
// The dig brief is the harness's: none unless a test asks for one, so "Dig here" starts the dig as these tests read it.
vi.mock("@/lib/v4/digBrief", async (original) => (await import("./v4-debate-harness.js")).digBriefMock(await original()));

/** The design's dig card (12-map.js digCard): "Your dig" on its own line, then the state's words, the catalogue's " · " cut. */
const cardWords = (line: string): string => line.split(" · ").slice(1).join(" ") || line;

/*
 * The first click test of V4DebateClient's dig flow: a dig starts at once with its Undo window and nothing is sent before
 * the window ends, and the dig is sent with its `parent` (AskParentSchema): the debate it digs, its places (its path
 * first), the mode, and its picks — suggestions with their text as sent, edited or not, and the person's own view. Only
 * the reads and the ask itself are stand-ins (v4-debate-harness.tsx).
 */

const word = (key: string, values: Record<string, string | number> = {}): string =>
  Object.entries(values).reduce((line, [name, value]) => line.replaceAll(`{${name}}`, String(value)), CATALOG[key]!);
const panelBoxes = (): HTMLInputElement[] => [...panel().querySelectorAll<HTMLInputElement>(".m4Sugs input[type=checkbox]")];
/** The picks still ticked on the tree's renewables path (one pick shows no tray, dig-f4). */
const pickedOnTree = (): HTMLInputElement[] =>
  [...branch(PATHS.renew).querySelectorAll<HTMLInputElement>(".m4MapLeafSuggestion input[type=checkbox]")].filter((box) => box.checked);

beforeEach(() => {
  vi.useFakeTimers();
  resetHarness();
});

afterEach(async () => {
  await unmountMap();
  vi.useRealTimers();
});

describe("V4DebateClient's dig flow", () => {
  it("sends the picks of one path once the Undo window ends, with their parent, and shows the dig on the map", async () => {
    const runId = await mountMap();
    await openPath(PATHS.renew);
    await click(buttonNamed(CATALOG["v4.digMode.thorough"]!, panel()));
    await click(buttonsNamed(CATALOG["v4.suggest.edit"]!, panel())[0]!);
    await typeInto(panel().querySelector<HTMLTextAreaElement>(".m4SugEditor textarea")!, "Can batteries cover a windless week here?");
    await click(buttonNamed(CATALOG["v4.suggest.editDone"]!, panel()));
    await click(panelBoxes()[2]!);
    await click(buttonNamed(CATALOG["v4.suggest.ownView"]!, panel()));
    await typeInto(panel().querySelector<HTMLTextAreaElement>(".m4SugEditor textarea")!, "Pumped hydro could carry a windless week.");
    await click(buttonNamed(CATALOG["v4.suggest.ownViewAdd"]!, panel()));
    // The room read is for this dig, so it can say the dig's share of today.
    expect(harness.digRooms.at(-1)).toEqual({ parentRunId: runId, picks: 3 });

    // dig-f4 / map-d4 A: on the picks' own path the panel's pinned button digs them ("Dig into your picks", dig-f5), so
    // the docked tray offers no second one.
    expect(buttonsNamed(CATALOG["v4.dig.trayDigThese"]!, tray()!)).toHaveLength(0);
    await click(buttonNamed(CATALOG["v4.dig.yourPicks.other"]!, panel()));
    await advance(DIG_UNDO_MS - 500);
    expect(harness.submit).not.toHaveBeenCalled();
    await advance(600);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    const [question, mode, origin, parent] = harness.submit.mock.calls[0]!;
    expect(mode).toBe("thorough");
    expect(origin).toBe("dig");
    expect(AskParentSchema.safeParse(parent).success).toBe(true);
    expect(parent).toEqual({
      parent_run_id: runId,
      places: ["path:n-renew", "p:n-renew-storage"],
      mode: "thorough",
      picks: [
        { kind: "CONTRADICTING", suggestion_id: "renew-contradicting", place: "p:n-renew-storage", text: "Can batteries cover a windless week here?" },
        {
          kind: "HELPS_MAIN_QUESTION", suggestion_id: "renew-helps-against", place: "path:n-renew",
          text: "How large would seasonal storage need to be in a northern country that runs on renewables alone?"
        },
        { kind: "OWN_VIEW", suggestion_id: null, place: "path:n-renew", text: "Pumped hydro could carry a windless week." }
      ]
    });
    // The question names the path's line first, then what the person digs into, then the earlier question.
    expect(question).toContain(word("v4.digText.ownView", { text: "Pumped hydro could carry a windless week." }));
    expect(question).toContain(word("v4.digText.suggestion", { text: "Can batteries cover a windless week here?" }));
    expect(question).toContain("This follows from an earlier question:");
    expect(question).not.toMatch(/search words/iu);

    await settle();
    expect(tray()).toBeNull();
    // dig-f10: the note says it started, with its clock time; the person stays on the path they were reading.
    expect(text()).toMatch(/Started \d{2}:\d{2}/u);
    // The design's toast writes the catalogue's " · " as a new sentence.
    expect(text()).toContain(CATALOG["v4.dig.started"]!.split("{time}")[1]!.replace(/^\s*·\s*/u, ""));
    expect(panel().classList.contains("m4Panel-path")).toBe(true);
    expect(branch(PATHS.renew).querySelector(".m4MapDig")).not.toBeNull();
    // A path that now has a dig offers a way to dig there again (journey-f13: "Choose what to dig ›", not "Dig here too").
    expect(buttonsNamed(CHOOSE_WHAT, branch(PATHS.renew))).toHaveLength(1);
  });

  it("with a brief: \"Dig here\" asks for the brief and spends nothing; Start digs the brief's question with the person's answer", async () => {
    harness.brief = "AI";
    const runId = await mountMap();
    await openPath(PATHS.smr);
    await click(buttonNamed(CATALOG["v4.panel.dig"]!, panel()));
    await settle();
    // The page names the point only; the server reads its words.
    expect(harness.briefRequests).toEqual([{ parent_run_id: runId, place: "path:n-smr", before_start_id: expect.any(String) }]);
    const brief = panel().querySelector<HTMLElement>("[data-dig-brief]")!;
    expect(brief.getAttribute("data-dig-brief")).toBe("ready");
    expect(brief.textContent).toContain(CATALOG["v4.digBrief.goalHeading"]!);
    expect(brief.querySelector("[data-dig-brief-goal]")?.textContent).toBe(HARNESS_BRIEF.goal_question);
    expect(brief.textContent).toContain(CATALOG["v4.digBrief.alreadyHeading"]!);
    expect(brief.textContent).toContain(HARNESS_BRIEF.already_found[0]!);
    expect([...brief.querySelectorAll("[data-dig-brief-candidates] li")].map((item) => item.textContent)).toEqual(HARNESS_BRIEF.candidates);
    // A paid plan searches the web: no line about facts.
    expect(brief.querySelector("[data-dig-brief-facts]")).toBeNull();
    // Nothing of the dig is spent before Start.
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).not.toHaveBeenCalled();
    expect(readDigUndo()).toHaveLength(0);
    await click([...brief.querySelectorAll<HTMLLabelElement>("[data-dig-brief-question] label")].find((label) => label.textContent === "A winter week")!
      .querySelector("input")!);
    await click(brief.querySelector<HTMLButtonElement>("[data-dig-brief-start]")!);
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    const [question, , origin, parent] = harness.submit.mock.calls[0]!;
    expect(origin).toBe("dig");
    expect(parent).toEqual({ parent_run_id: runId, places: ["path:n-smr"], mode: "quick" });
    // The brief's question alone (no fixed wording), the earlier question in quotes, then the person's answer as a sentence.
    expect(question.split("\n\n")[0]).toBe(HARNESS_BRIEF.goal_question);
    expect(question).toMatch(/\n\n“[^”]+”\nWhich week do you mean\? A winter week\.\n/u);
    // The brief's note for the debaters goes with the dig as a line of its question, after the person's answer.
    expect(question.split("\n").at(-1)).toBe(HARNESS_BRIEF.note_for_debaters);
    expect(question).not.toContain("Look deeper into this part of the answer");
  });

  it("with a brief, one path for each candidate: the page's own send carries the signed candidates and their note, and the note says that many paths' share", async () => {
    harness.brief = "AI_WIDE";
    // The room read for a dig of this debate, with its share for 1, 2 and 3 paths.
    harness.room = { room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: "PRO", dig_share_percent: 3,
      dig_share_by_paths: [3, 7, 10] } as unknown as NonNullable<typeof harness.room>;
    const runId = await mountMap();
    await openPath(PATHS.smr);
    await click(panel().querySelector<HTMLButtonElement>(".m4PanelDigBtn")!);
    await settle();
    const brief = panel().querySelector<HTMLElement>("[data-dig-brief]")!;
    const choices = [...brief.querySelectorAll<HTMLElement>("[data-dig-brief-wide-choice]")].map((choice) => choice.textContent);
    // Each option says its own share; Start says none.
    expect(choices[0]).toContain("3%");
    expect(choices[1]).toContain("10%");
    expect(brief.querySelector(".m4DigBtnRow .m4DigPeriod")).toBeNull();
    await click(brief.querySelector<HTMLInputElement>("[data-dig-brief-wide-each]")!);
    await click(brief.querySelector<HTMLButtonElement>("[data-dig-brief-start]")!);
    // The Undo note says the share of three paths, never one path's.
    expect(readDigUndo()[0]!.sharePercent).toBe(10);
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    const [question, , origin, parent, , , handOver] = harness.submit.mock.calls[0]! as unknown as [string, string, string, unknown, unknown, unknown, unknown];
    expect(origin).toBe("dig");
    expect(parent).toEqual({ parent_run_id: runId, places: ["path:n-smr"], mode: "quick" });
    const { before_start_id: beforeStartId } = harness.briefRequests.at(-1) as { before_start_id: string };
    expect(handOver).toEqual({ questionLine: question, ownWords: [], countedBefore: true, beforeStartId, startPaths: { source: "DIG_PICKS", width: 3, chosen_by: "PERSON",
      paths: HARNESS_BRIEF.candidates.map((text, at) => ({ title: text, question: text, members: [{ candidate_no: at + 1 }], combine_ref: `cand${String(at)}.sig${String(at)}` })) } });
    // The note for such a dig goes with it; the note that weighs the candidates together does not.
    expect(question.split("\n").at(-1)).toBe(HARNESS_PER_CANDIDATE_NOTE);
    expect(question).not.toContain(HARNESS_BRIEF.note_for_debaters);
  });

  it("with a brief, a room read with no share for that many paths: one path only, never the wider dig at one path's share", async () => {
    harness.brief = "AI_WIDE";
    harness.room = { room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: "PRO", dig_share_percent: 3 } as unknown as NonNullable<typeof harness.room>;
    await mountMap();
    await openPath(PATHS.smr);
    await click(panel().querySelector<HTMLButtonElement>(".m4PanelDigBtn")!);
    await settle();
    const brief = panel().querySelector<HTMLElement>("[data-dig-brief]")!;
    expect(brief.querySelector("[data-dig-brief-wide-each]")).toBeNull();
    expect(brief.querySelector("[data-dig-brief-wide]")!.textContent).toBe(CATALOG["v4.digBrief.onePath"]);
  });

  it("a narrower point a dig left open: dug at the server's place, then said to be dug, with the way to its dig", async () => {
    const runId = crypto.randomUUID();
    const point = { kind: "STILL_OPEN" as const, text: "Whether small reactors can be licensed within five years.",
      would_settle: "Licensing times of recent small reactors.", under: "n-smr", place: "open:n-smr" };
    harness.answer = seededAnswer(runId, { open_now: [point] });
    harness.search = "?open=s:n-smr";
    await mountMap(1600, runId);
    expect(panel().querySelector("[data-still-open-settle]")).not.toBeNull();
    expect(panel().querySelector("[data-still-open-dug]")).toBeNull();
    await click(panel().querySelector<HTMLButtonElement>(".m4PanelDigBtn")!);
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    expect(harness.submit.mock.calls[0]![3]).toEqual({ parent_run_id: runId, places: ["open:n-smr"], mode: "quick" });
    await settle();
    expect(panel().querySelector("[data-still-open-dug]")?.textContent).toBe(CATALOG["v4.panel.dugAlready"]);
    expect([...panel().querySelectorAll("button")].some((button) => button.textContent?.includes(CATALOG["v4.panel.seeDig"]!))).toBe(true);
  });

  it("a dig says which box its brief was written in: the same after Undo, another one once the dig has started, each box its own", async () => {
    harness.brief = "AI";
    const runId = await mountMap();
    const asked = (): string => (harness.briefRequests.at(-1) as { before_start_id: string }).before_start_id;
    const openBrief = async (path: string): Promise<string> => {
      await openPath(path);
      await click(buttonNamed(CATALOG["v4.panel.dig"]!, panel()));
      await settle();
      return asked();
    };
    const start = async (): Promise<void> => click(panel().querySelector<HTMLButtonElement>("[data-dig-brief-start]")!);
    const first = await openBrief(PATHS.smr);
    await start();
    await click(panel().querySelector<HTMLButtonElement>(".m4DigStartingUndo")!);
    expect(await openBrief(PATHS.smr)).toBe(first);
    const other = await openBrief(PATHS.nuclear);
    expect(other).not.toBe(first);
    await openBrief(PATHS.smr);
    await start();
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    expect(harness.submit.mock.calls[0]![6]).toMatchObject({ beforeStartId: first });
    // The box that did not start keeps its own; the one that did has none left.
    expect([askedDigBoxId(digBoxKey(runId, "path:n-nuclear")), askedDigBoxId(digBoxKey(runId, "path:n-smr"))]).toEqual([other, undefined]);
  });

  it("with a brief: an edited question is the person's own words, read for crisis words at Start", async () => {
    harness.brief = "AI";
    await mountMap();
    await openPath(PATHS.smr);
    await click(buttonNamed(CATALOG["v4.panel.dig"]!, panel()));
    await settle();
    await click(buttonNamed(CATALOG["v4.digBrief.edit"]!, panel()));
    await typeInto(panel().querySelector<HTMLTextAreaElement>("[data-dig-brief-edit]")!, "Could small reactors be built here before 2035?");
    await click(panel().querySelector<HTMLButtonElement>("[data-dig-brief-start]")!);
    expect(harness.offerCrisisHelp).toHaveBeenCalledWith(["Could small reactors be built here before 2035?"]);
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit.mock.calls[0]![0].split("\n\n")[0]).toBe("Could small reactors be built here before 2035?");
  });

  it("on Free, a point that needs facts says so, since Free never searches the web", async () => {
    harness.brief = "AI";
    harness.planTier = "free";
    await mountMap();
    await openPath(PATHS.smr);
    await click(buttonNamed(CATALOG["v4.panel.dig"]!, panel()));
    await settle();
    expect(panel().querySelector("[data-dig-brief-facts]")?.textContent).toContain(CATALOG["v4.digBrief.facts"]!);
  });

  it("with no brief: the point's own words are the question, and the dig still starts", async () => {
    harness.brief = "NONE";
    const runId = await mountMap();
    await openPath(PATHS.smr);
    await click(buttonNamed(CATALOG["v4.panel.dig"]!, panel()));
    await settle();
    expect(panel().querySelector("[data-dig-brief-none]")?.textContent).toBe(CATALOG["v4.digBrief.none"]);
    const box = panel().querySelector<HTMLTextAreaElement>("[data-dig-brief-edit]")!;
    expect(box.value.length).toBeGreaterThan(0);
    await click(panel().querySelector<HTMLButtonElement>("[data-dig-brief-start]")!);
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    // Left as they were, the point's words go exactly as a dig without a brief goes: the question written from the point, as before.
    expect(harness.submit.mock.calls[0]![0].split("\n\n")[0]).toBe(word("v4.digText.path", { line: box.value }));
    expect(harness.submit.mock.calls[0]![0]).toContain("This follows from an earlier question:");
    expect(harness.submit.mock.calls[0]![3]).toEqual({ parent_run_id: runId, places: ["path:n-smr"], mode: "quick" });
  });

  it("with no brief and the words changed: the dig asks the person's words, with no fixed wording around them", async () => {
    harness.brief = "NONE";
    await mountMap();
    await openPath(PATHS.smr);
    await click(buttonNamed(CATALOG["v4.panel.dig"]!, panel()));
    await settle();
    await typeInto(panel().querySelector<HTMLTextAreaElement>("[data-dig-brief-edit]")!, "When could small reactors run here?");
    await click(panel().querySelector<HTMLButtonElement>("[data-dig-brief-start]")!);
    await advance(DIG_UNDO_MS + 100);
    const question = harness.submit.mock.calls[0]![0];
    expect(question.split("\n\n")[0]).toBe("When could small reactors run here?");
    expect(question).not.toContain("Look deeper into this part of the answer");
  });

  it("on a phone, the pinned bar's dig on one point opens its brief in the panel, and nothing starts", async () => {
    harness.brief = "AI";
    harness.search = "?open=w";
    await mountMap(375);
    const bar = page().querySelector<HTMLButtonElement>(".m4StackPhone .m4DebPhoneDig")!;
    await click(bar);
    await settle();
    expect(panel().querySelector("[data-dig-brief]")?.getAttribute("data-dig-brief")).toBe("ready");
    expect(harness.briefRequests).toEqual([expect.objectContaining({ place: "w" })]);
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).not.toHaveBeenCalled();
    expect(readDigUndo()).toHaveLength(0);
  });

  it("Cancel closes the brief: nothing is sent, and the dig button is back", async () => {
    harness.brief = "AI";
    await mountMap();
    await openPath(PATHS.smr);
    await click(buttonNamed(CATALOG["v4.panel.dig"]!, panel()));
    await settle();
    await click(panel().querySelector<HTMLButtonElement>("[data-dig-brief-cancel]")!);
    expect(panel().querySelector("[data-dig-brief]")).toBeNull();
    expect(buttonNamed(CATALOG["v4.panel.dig"]!, panel())).toBe(document.activeElement);
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).not.toHaveBeenCalled();
  });

  it("a whole path dug as before sends its place and no picks", async () => {
    const runId = await mountMap();
    await openPath(PATHS.smr);
    await click(buttonNamed(CATALOG["v4.panel.dig"]!, panel()));
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    expect(harness.submit.mock.calls[0]![3]).toEqual({ parent_run_id: runId, places: ["path:n-smr"], mode: "quick" });
  });

  // Leaving the map no longer cancels the dig in silence. It keeps its Undo window and its Undo on the next page (the
  // site-wide note), and is sent only when the window is over.
  it("leaving the map during the Undo time keeps the dig: it is sent once its Undo window is over, not before", async () => {
    const runId = await mountMap();
    await openPath(PATHS.smr);
    await click(buttonNamed(CATALOG["v4.panel.dig"]!, panel()));
    await advance(DIG_UNDO_MS / 2);
    await unmountMap();
    await advance(DIG_UNDO_MS / 2 - 200);
    expect(harness.submit).not.toHaveBeenCalled();
    await advance(400);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    expect(harness.submit.mock.calls[0]![3]).toEqual({ parent_run_id: runId, places: ["path:n-smr"], mode: "quick" });
    expect(readDigUndo().map((entry) => entry.phase)).toEqual(["STARTED"]);
  });

  it("Undo pressed on the next page still means nothing is sent", async () => {
    await mountMap();
    await openPath(PATHS.smr);
    await click(buttonNamed(CATALOG["v4.panel.dig"]!, panel()));
    await unmountMap();
    expect(undoDig(readDigUndo()[0]!.id)).toBe(true);
    await advance(30_000);
    expect(harness.submit).not.toHaveBeenCalled();
  });

  it("a refused dig (two quick clicks past level 10) says so, and the picks stay", async () => {
    harness.submit = vi.fn(async () => ({ kind: "REFUSED" as const, message: CATALOG["v4.nest.tooDeep"]! }));
    await mountMap();
    // map-f22: the path's suggestions show once its leaves are unfolded (about 12 cards at once).
    await expandBranch(PATHS.renew);
    await click(branch(PATHS.renew).querySelector<HTMLInputElement>(".m4MapLeafSuggestion input[type=checkbox]")!);
    // dig-f4: one pick has no tray; its path's panel digs it, "Dig into this" (map-f14, question 1 B of 5 Nov).
    expect(tray()).toBeNull();
    await openPath(PATHS.renew);
    await click(buttonNamed(CATALOG["v4.dig.yourPicks.one"]!, panel()));
    await advance(DIG_UNDO_MS + 100);
    await settle();
    expect(text()).toContain(CATALOG["v4.nest.tooDeep"]);
    expect(pickedOnTree()).toHaveLength(1);
  });

  // R22 W3-8: the two dig refusals with their own codes are said where DIG_TOO_DEEP is, and the picks stay too.
  it.each([["v4.nest.picksOnePath", {}], ["v4.nest.freePicksMax", { count: FREE_DIG_PICKS_MAX }]] as const)(
    "a dig refused with its own code (%s) says so, and the picks stay", async (key, values) => {
      harness.submit = vi.fn(async () => ({ kind: "REFUSED" as const, message: word(key, values) }));
      await mountMap();
      // map-f22: the path's suggestions show once its leaves are unfolded (about 12 cards at once).
      await expandBranch(PATHS.renew);
      await click(branch(PATHS.renew).querySelector<HTMLInputElement>(".m4MapLeafSuggestion input[type=checkbox]")!);
      await openPath(PATHS.renew);
      await click(buttonNamed(CATALOG["v4.dig.yourPicks.one"]!, panel()));
      await advance(DIG_UNDO_MS + 100);
      await settle();
      expect(text()).toContain(word(key, values));
      expect(pickedOnTree()).toHaveLength(1);
    });

  // Dig model revision W4-6 (owner Q-D13): a dig keeps its points and its answer text and writes no story, so its page never
  // reads one or waits for one: it opens with the dig's own paths and answer text at once, and its card on the map above
  // says what became of its rewrite, not that a short answer is still to come.
  it("a dig's own page never reads or waits for a story, and its card says what became of its rewrite", async () => {
    const parentRunId = await mountMap();
    await openPath(PATHS.smr);
    await click(buttonNamed(CATALOG["v4.panel.dig"]!, panel()));
    await advance(DIG_UNDO_MS + 100);
    const childRunId = (await harness.submit.mock.results[0]!.value as { runId: string }).runId;
    await unmountMap();

    harness.story = { ...seededStory(), status: "WRITING", story: null };
    harness.answer = seededAnswer(childRunId, {
      dig: { parent_run_id: parentRunId, position_ref: "n-smr", places: ["path:n-smr"], level: 1, picks: [], rewrite: null }
    });
    harness.loadStory.mockClear();
    await mountMap(1600, childRunId);
    await advance(60_000);
    expect(harness.loadStory).not.toHaveBeenCalled();
    // The old line above the map (its key went with the unused keys), in its words.
    expect(text()).not.toContain("The short answer is still being written. This page updates by itself.");
    expect(text()).not.toContain(CATALOG["v4.panel.fallbackWriting"]);
    expect(readOut()).toContain(harness.answer.composed_text[0]!.text);
    expect(page().querySelectorAll(".m4MapBranch")).toHaveLength(4);
    await unmountMap();

    // Back on the map above, the dig's card reads its rewrite, never "Its short answer is not written yet."
    harness.answer = null;
    harness.story = seededStory();
    harness.digView = (link) => ({ link, state: "DONE", headline: null, counts: null, rewrite: null, points: [] });
    await mountMap(1600, parentRunId);
    expect(branch(PATHS.smr).querySelector(".m4MapDig")!.textContent).toContain(cardWords(CATALOG["v4.rewrite.digCard.DONE"]!));
    await click(branch(PATHS.smr).querySelector<HTMLButtonElement>(".m4MapDig")!);
    expect(panel().textContent).not.toContain(CATALOG["v4.panel.digNoHeadline"]);
  });

  it("the deepest level reads no dig room and offers no dig at all", async () => {
    const runId = crypto.randomUUID();
    harness.answer = seededAnswer(runId, { dig: digPart(crypto.randomUUID(), DIG_LEVEL_MAX) });
    await mountMap(1600, runId);
    expect(harness.digRooms.at(-1)).toBeNull();
    await openPath(PATHS.smr);
    expect(buttonsNamed(CATALOG["v4.panel.dig"]!)).toHaveLength(0);
    expect(harness.submit).not.toHaveBeenCalled();
  });
});
