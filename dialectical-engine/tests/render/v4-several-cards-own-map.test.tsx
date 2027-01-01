// @vitest-environment jsdom


import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnswerSchema, ContractHttpError, type Answer, type AnswerBranch, type AnswerBranches, type AskParent } from "@debateai/contract";
import type { AskRoom } from "../../apps/ui/lib/billing/room.js";
import { formatDate } from "../../apps/ui/lib/i18n/translate.js";
import { quotaChanged } from "../../apps/ui/lib/v4/quotaPulse.js";
import type { V4AskOutcome } from "../../apps/ui/lib/v4/useV4Ask.js";
import { busyForLoad, holdsOnLeaving } from "../../apps/ui/lib/v3/newVersionLoad.js";
import { END_GAME_SCENES } from "../../tools/v4-mock-api/end-game-seed.js";
import { DIG_ANSWERS, DIG_RUNS } from "../../tools/v4-mock-api/rewrite-seed.js";
import { digQuestion } from "../../apps/ui/lib/v4/askText.js";
import { DIG_UNDO_MS, readDigUndo, resetDigUndo } from "../../apps/ui/lib/v4/digUndo.js";
import { buildV4Map } from "../../apps/ui/lib/v4/mapModel.js";
import type { V4OpenQuestion } from "../../apps/ui/lib/v4/types.js";
import { advance, buttonNamed, buttonsNamed, CATALOG, click, harness, mountMap, openPath, page, panel, PATHS, resetHarness, seededAnswer, seededStory, settle, tray, unmountMap } from "./v4-debate-harness.js";
import { toGoogleAndBack } from "../support/sign-in-trip.js";

vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));
vi.mock("@/lib/v4/digBrief", async (original) => (await import("./v4-debate-harness.js")).digBriefMock(await original()));

/*
 * The person's own map (V4DebateClient). On their public debate, each card ticked under the main question is a dig of its own that adds a
 * path of its own: one press, one consent and one Undo for all of them, and what they take together said before the press. On a private
 * debate the same picks stay one dig, a path for each. The page's own code runs; its reads and the ask are stand-ins; figures are made up.
 */
const PUBLIC_REF = "f1000000-0000-4000-8000-000000000001";
const stage = vi.hoisted(() => ({ public: true, running: 0, reads: 0, again: null as null | (() => Promise<unknown>), cancels: [] as string[] }));
vi.mock("@/lib/v4/publicState", async (original) => {
  const real = await original<Record<string, unknown>>();
  const here = { kind: "PUBLIC" as const, publicRef: "f1000000-0000-4000-8000-000000000001" };
  return { ...real, usePublicStage: (runId: string | null) => (runId !== null && stage.public ? here : null), useOwnerPublicChanges: () => undefined };
});
vi.mock("@/lib/v4/privateCopy", async (original) => ({ ...(await original<Record<string, unknown>>()),
  usePrivateCopyOfferRead: (on: boolean) => (on ? { kind: "ANSWERED", offered: true } : null) }));
vi.mock("@/lib/contractClient", async (original) => {
  const real = await original<typeof import("../../apps/ui/lib/contractClient.js")>();
  return { ...real, contractClient: new Proxy(real.contractClient, { get: (target, name, self) => {
    if (name === "readAnswerIndex") {
      return async () => {
        stage.reads += 1;
        return { items: [], open_runs: Array.from({ length: stage.running }, (_, at) => ({ run_ref: `r${String(at)}`, state: "RUNNING" })), limit: 30, offset: 0, total: stage.running };
      };
    }
    if (name === "cancelRun") return async (runId: string) => { stage.cancels.push(runId); return { state: "CANCELLED", question_kept: false }; };
    if (name === "readOwnerPublicChanges") return () => (stage.again ?? (() => Promise.reject(new Error("offline"))))();
    return Reflect.get(target, name, self) as unknown;
  } }) };
});

const word = (key: string, values: Record<string, string | number> = {}): string =>
  Object.entries(values).reduce((line, [name, value]) => line.replaceAll(`{${name}}`, String(value)), CATALOG[key]!);
const flat = (node: Element | null | undefined): string => (node?.textContent ?? "").replace(/\s+/gu, " ").trim();
const RESET = "2026-11-05T08:00:00.000Z";
/** Today's quota is used up: a new dig waits for the reset. */
const FULL_DAY = { room: "FULL", scope: "PERSON_DAY", resets_at: RESET, new_starts: "BLOCKED_UNTIL_RESET" } as const;
const START = (count: number): string => word("v4.cards.start", { count });

function branch(n: number, root: string): AnswerBranch {
  return { path_id: `b${n}`, order: n, title: `Path ${n}`, question: `Question of path ${n}?`, author: "AI_SUGGESTION",
    viewpoints: [{ title: `Path ${n}`, question: `Question of path ${n}?`, own: false }], state: "ARGUED", root_node_id: root,
    outcome: { state: "READY", text: { line: `Line ${n}.`, summary: `Summary ${n}.`, fate: "HELD_UP" }, what_changed: [], view: null, trust: "SURE", rests_on: [] } } as AnswerBranch;
}
const MORE = ["Falling prices", "Building delays", "Water use", "Grid balance"]
  .map((title, at) => ({ more_id: `more-kp0${String(at + 1)}`, title, question: `What about ${title.toLowerCase()}?`, is_new: false }));

/** A path debate with four paths left out before Start, two objections and what would change the answer. */
function ownAnswer(runId: string): Answer {
  const branches: AnswerBranches = { source: "MENU", width: 3, paths: [branch(1, "n-mix"), branch(2, "n-renew"), branch(3, "n-nuclear")],
    more: MORE, also_raised: [], main_trust: "SURE", carry_on_to_report: false };
  return AnswerSchema.parse({ ...seededAnswer(runId), branches });
}

function room(extra: Partial<AskRoom> = {}): AskRoom {
  return { room: "ROOM", scope: "PERSON_DAY", resets_at: "2026-10-28T06:00:00.000Z", new_starts: "ALLOWED", plan_id: "PLUS", length_settings: true, ...extra } as AskRoom;
}

/** Every pick box under the main question, in the order drawn. */
const boxes = (): HTMLInputElement[] => [...panel().querySelectorAll<HTMLInputElement>(".mp-pRows input[type=checkbox], [data-pick-box]")];
const tick = async (...at: number[]): Promise<void> => {
  for (const one of at) await click(boxes()[one]!);
};
/** The tree's own pick box of the first open card of the main question. */
const boxOnMap = (): HTMLInputElement => page().querySelector<HTMLInputElement>(".m4MapRootLeaves .m4MapPick input[type=checkbox]")!;
const digButton = (): HTMLButtonElement => panel().querySelector<HTMLButtonElement>(".m4PanelDigBtn")!;
const note = (): HTMLElement | null => page().querySelector<HTMLElement>(".m4Undo");
const parents = (): Omit<AskParent, "parent_run_id">[] => harness.submit.mock.calls.map((call) => {
  const { parent_run_id: _run, ...rest } = call[3] as AskParent;
  return rest;
});
const LEFT_OUT = (at: number): Omit<AskParent, "parent_run_id"> => ({ places: [MORE[at]!.more_id], mode: "quick",
  picks: [{ kind: "HELPS_MAIN_QUESTION", suggestion_id: MORE[at]!.more_id, place: MORE[at]!.more_id, text: MORE[at]!.question }] });

async function mount(width: 1600 | 375 = 1600, more: Readonly<{ privateCopyOn?: boolean; goTo?: (href: string) => void }> = {}): Promise<string> {
  const runId = crypto.randomUUID();
  harness.answer = ownAnswer(runId);
  await mountMap(width, runId, null, "background", null, undefined, more);
  await settle();
  return runId;
}

beforeEach(() => {
  vi.useFakeTimers();
  resetHarness();
  Object.assign(stage, { public: true, running: 0, reads: 0, again: null, cancels: [] });
});
afterEach(async () => {
  await unmountMap();
  vi.useRealTimers();
});

describe("several cards under the main question of the person's own public debate", () => {
  it("what a tick means is said above the cards; one card keeps its own words and its own box", async () => {
    await mount(1600, { privateCopyOn: true });
    expect(flat(panel().querySelector("[data-several-each]"))).toBe(CATALOG["v4.cards.each"]);
    await tick(0);
    expect(flat(digButton())).toBe(CATALOG["v4.dig.yourPicks.one"]);
    expect(panel().querySelector("[data-several-no-link]")).toBeNull();
    expect(panel().querySelector("[data-private-copy-keep]")).not.toBeNull();
    // Neither the rows of one dig's paths nor their "Combine" are offered: these cards cannot go together.
    await tick(1, 2);
    expect(panel().querySelector(".m4DigPaths")).toBeNull();
    expect(flat(digButton())).toBe(START(3));
    expect(flat(panel().querySelector("[data-several-no-link]"))).toBe(CATALOG["v4.cards.noLink"]);
    expect(page().querySelectorAll("[data-private-copy-keep]")).toHaveLength(1);
  });

  it("on a page that holds a private dig, the list of the paths left out says it too, once, and a card pressed there stays private", async () => {
    const runId = crypto.randomUUID();
    harness.answer = { ...ownAnswer(runId), holds_private_dig: true };
    await mountMap(1600, runId, null, "background", null, undefined, { privateCopyOn: true });
    await settle();
    await click(buttonNamed(`${MORE.length} more to explore`));
    expect(panel().classList.contains("m4Panel-more")).toBe(true);
    expect([...panel().querySelectorAll("[data-dig-only-you]")].map(flat))
      .toStrictEqual([["v4.privateCopy.dig.onlyYou", "v4.privateCopy.dig.fromHoldingPage", "v4.privateCopy.toPublic"].map((key) => CATALOG[key]!).join(" ")]);
    await click(panel().querySelector<HTMLButtonElement>("button.m4MoreCard")!);
    await advance(DIG_UNDO_MS + 100);
    expect(parents()).toStrictEqual([{ ...LEFT_OUT(0), stays_private: true }]);
  });

  it("no ticked card is said to be picked to dig together, in sight or read out: each keeps its own line", async () => {
    await mount();
    const kinds = (): string[] => [...page().querySelectorAll("[data-pick-note]")].map(flat);
    const before = kinds();
    expect(before.length).toBeGreaterThan(0);
    await tick(0, 1, MORE.length, MORE.length + 1);
    expect(boxes().filter((box) => box.checked)).toHaveLength(4);
    expect(kinds()).toStrictEqual(before);
    const together = [CATALOG["v4.map.picked"]!, CATALOG["v4.dig.trayLabel"]!];
    const named = [...page().querySelectorAll("[aria-label]")].map((node) => node.getAttribute("aria-label"));
    for (const words of together) {
      expect(page().textContent).not.toContain(words);
      expect(named).not.toContain(words);
    }
    const root = [...panel().querySelectorAll(".mp-pRows .m4PanelPick .sr"), ...page().querySelectorAll('.m4MapRootLeaves .m4MapPick .sr')].map(flat).filter((name) => name.length > 0);
    expect(root.length).toBeGreaterThanOrEqual(8);
    for (const name of root) expect(name.startsWith(word("v4.suggest.pick", { text: "" }).trim())).toBe(true);
  });

  it("three ticked cards are three digs, each naming its own card alone, after one consent and one Undo window", async () => {
    const runId = await mount();
    await tick(0, 1);
    const open = boxes()[MORE.length]!;
    await click(open);
    await click(digButton());
    expect(harness.ensureConsent).toHaveBeenCalledTimes(1);
    expect(readDigUndo()).toHaveLength(3);
    expect(page().querySelectorAll(".m4Undo")).toHaveLength(1);
    expect(harness.submit).not.toHaveBeenCalled();
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).toHaveBeenCalledTimes(3);
    const sent = parents();
    expect(sent.slice(0, 2)).toStrictEqual([LEFT_OUT(0), LEFT_OUT(1)]);
    expect(sent[2]!.places).toHaveLength(1);
    expect(sent[2]!.places[0]).toMatch(/^(?:w|o:\d+)$/u);
    expect(sent[2]).not.toHaveProperty("picks");
    // No dig carries paths of its own: nothing was typed or put together.
    for (const call of harness.submit.mock.calls) expect((call[6] as { startPaths?: unknown } | undefined)?.startPaths).toBeUndefined();
    expect(harness.submit.mock.calls.every((call) => (call[3] as AskParent).parent_run_id === runId)).toBe(true);
    // Started: none of them stays ticked, and the note says so once.
    expect(boxes().some((box) => box.checked)).toBe(false);
    expect(flat(note())).toContain(flat(page().querySelector("[data-several-started]")));
    expect(page().querySelector("[data-several-started]")).not.toBeNull();
  });

  it("Undo stops all of them, and the cards stay ticked", async () => {
    await mount();
    await tick(0, 2, 3);
    await click(digButton());
    await click(buttonNamed(CATALOG["v4.dig.undo"]!, note()!));
    await advance(DIG_UNDO_MS + 1_000);
    expect(harness.submit).not.toHaveBeenCalled();
    expect(boxes().filter((box) => box.checked)).toHaveLength(3);
    expect(flat(digButton())).toBe(START(3));
  });

  it("one of them waits for busy AIs and is taken back while the next is being sent: each other one still goes, once and in order", async () => {
    const ids = [1, 2, 3].map((n) => `d8000000-0000-4000-8000-00000000000${String(n)}`);
    harness.digView = (link) => (stage.cancels.includes(link.childRunId)
      ? { link, state: "FAILED", headline: null, counts: null, terminalReason: "RUN_SETUP_FAILED:CANCELLED_BY_PERSON" }
      : { link, state: link.childRunId === ids[0] ? "WAITING" : "RUNNING", headline: null, counts: null });
    let secondStarts: () => void = () => {};
    const held = new Promise<void>((resolve) => { secondStarts = resolve; });
    let at = 0;
    harness.submit = vi.fn(async () => {
      const mine = at;
      at += 1;
      if (mine === 1) await held;
      return { kind: "STARTED", runId: ids[mine]! } as V4AskOutcome;
    });
    await mount();
    await tick(0, 1, 2);
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    await settle();
    expect(harness.submit).toHaveBeenCalledTimes(2);
    await click(page().querySelector<HTMLElement>(".m4MapDig")!);
    await click(buttonNamed(CATALOG["v4.wait.cancel"]!, panel()));
    await settle();
    expect(stage.cancels).toEqual([ids[0]]);
    expect(flat(page().querySelector("[data-dig-taken-back]"))).toBe(CATALOG["v4.undo.cancelled"]);
    expect(harness.submit).toHaveBeenCalledTimes(2);
    secondStarts();
    await settle();
    await advance(1_000);
    expect(parents()).toStrictEqual([LEFT_OUT(0), LEFT_OUT(1), LEFT_OUT(2)]);
    expect(stage.cancels).toEqual([ids[0]]);
    // The one taken back is no dig of this map; the two others are.
    expect(page().querySelectorAll(".m4MapDig")).toHaveLength(2);
  });

  it("the consent refused starts nothing", async () => {
    harness.ensureConsent = vi.fn(async () => false);
    await mount();
    await tick(0, 1);
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(readDigUndo()).toHaveLength(0);
    expect(harness.submit).not.toHaveBeenCalled();
  });

  it("while they wait the button says they start, and a second press adds nothing", async () => {
    await mount();
    await tick(0, 1);
    await click(digButton());
    expect(digButton().getAttribute("aria-disabled")).toBe("true");
    await click(digButton());
    expect(readDigUndo()).toHaveLength(2);
    expect(harness.ensureConsent).toHaveBeenCalledTimes(1);
  });

  it("a card pressed alone and then among others, before the consent is answered, is dug once", async () => {
    let answer: (yes: boolean) => void = () => {};
    harness.ensureConsent = vi.fn(() => new Promise<boolean>((resolve) => { answer = resolve; }));
    await mount();
    await tick(0);
    await click(digButton());
    await tick(1);
    await click(digButton());
    expect(readDigUndo()).toHaveLength(0);
    answer(true);
    await settle();
    expect(readDigUndo().map((entry) => entry.targetKey)).toStrictEqual([`picks:root/more:${MORE[0]!.more_id}`]);
  });

  it("a card dug alone while others wait is a dig of its own; one that waits already is never dug twice", async () => {
    await mount();
    await tick(0, 1);
    await click(digButton());
    await tick(0, 1, 2);
    await click(digButton());
    expect(readDigUndo()).toHaveLength(3);
    await tick(1, 2);
    await tick(1);
    expect(readDigUndo().map((entry) => entry.targetKey)).toStrictEqual([0, 1, 2].map((at) => `picks:root/more:${MORE[at]!.more_id}`));
  });

  it("what they take together is said before the press: each dig's own share, added up, on the button, in the line and in the note", async () => {
    harness.room = room({ dig_share_percent: 11, dig_share_by_paths: [11, 22, 33, 44] });
    await mount();
    await tick(0);
    expect(flat(digButton())).toBe(`${CATALOG["v4.dig.yourPicks.one"]!} · ${word("v4.undo.barShare", { percent: 11 })}`);
    // The room is read for one of these digs, never for one dig of them all.
    await tick(1, 2);
    expect(harness.digRooms.at(-1)).toMatchObject({ picks: 1 });
    expect(flat(digButton())).toBe(`${START(3)} · ${word("v4.undo.barShare", { percent: 33 })}`);
    expect(flat(panel().querySelector(".m4DigPeriod"))).toBe(word("v4.dig.shareLine.PERSON_DAY", { percent: 33 }));
    await click(digButton());
    expect(readDigUndo().map((entry) => entry.sharePercent)).toStrictEqual([11, 11, 11]);
    expect(flat(note())).toContain(word("v4.undo.digShare", { percent: 33 }));
  });

  it("no room beside the debates and digs running: the button rests and says why, until enough cards are unticked", async () => {
    stage.running = 3;
    await mount();
    await tick(0, 1, 2);
    await settle(50);
    expect(digButton().getAttribute("aria-disabled")).toBe("true");
    const why = panel().querySelector(`[id="${digButton().getAttribute("aria-describedby")!}"]`);
    expect(flat(why)).toBe(word("v4.cards.full", { count: 3 }));
    await click(digButton());
    expect(readDigUndo()).toHaveLength(0);
    await tick(2);
    await settle(50);
    expect(digButton().getAttribute("aria-disabled")).toBeNull();
    await click(digButton());
    expect(readDigUndo()).toHaveLength(2);
  });

  it("on Free more than three cards can be ticked: the cap is on the picks of one dig, and these are a dig each", async () => {
    harness.planTier = "free";
    await mount();
    await tick(0, 1, 2, 3, MORE.length);
    expect(boxes().filter((box) => box.checked)).toHaveLength(5);
    expect(flat(digButton())).toBe(START(5));
  });

  it("a card another dig took is named with its reason and unticked; one refused for another reason stays ticked", async () => {
    stage.again = async () => ({ public_ref: PUBLIC_REF, added_paths: [] });
    const answers: V4AskOutcome[] = [{ kind: "STARTED", runId: crypto.randomUUID() },
      { kind: "REFUSED", message: "taken", pageChanged: { cause: "PUBLIC_DIG_CARD_DIGGING" } as never, cardTaken: "DIGGING" },
      { kind: "REFUSED", message: "Something else." }];
    harness.submit = vi.fn(async () => answers.shift()!);
    await mount();
    await tick(0, 1, 2);
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    await settle(20_000);
    const taken = page().querySelector("[data-several-taken]");
    expect(flat(taken)).toBe(word("v4.cards.digging.one", { count: 1, total: 3, card: MORE[1]!.question }));
    expect(flat(page().querySelector("[data-several-refused]"))).toContain("Something else.");
    const ticked = boxes().filter((box) => box.checked).map((box) => flat(box.closest("li")));
    expect(ticked).toHaveLength(1);
    expect(ticked[0]).toContain(MORE[2]!.title);
  });

  it("a card already dug is said to have its path on the page only once the map was read again", async () => {
    const dug = (): V4AskOutcome => ({ kind: "REFUSED", message: "Already dug.", pageChanged: { cause: "PUBLIC_DIG_CARD_DUG" } as never, cardTaken: "DUG" });
    harness.submit = vi.fn(async () => dug());
    await mount();
    await tick(0, 1);
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    await settle(30_000);
    expect(page().querySelector("[data-several-taken]")).toBeNull();
    expect(flat(page().querySelector("[data-several-refused]"))).toContain("Already dug.");
    // Taken all the same: neither stays ticked.
    expect(boxes().some((box) => box.checked)).toBe(false);
  });

  it("the debate left its public page meanwhile: the reason is said once for all of them, and no card is named", async () => {
    stage.again = () => Promise.reject(new ContractHttpError("SERVER_FAILURE", 410, "DEBATE_UNDER_REVIEW", "gone"));
    harness.submit = vi.fn(async () => ({ kind: "REFUSED", message: "Under review.", pageChanged: { cause: "PUBLIC_DIG_UNDER_REVIEW" } as never }) as V4AskOutcome);
    await mount();
    await tick(0, 1);
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    await settle(30_000);
    const refused = page().querySelectorAll("[data-several-refused]");
    expect(refused).toHaveLength(1);
    for (const at of [0, 1]) expect(flat(note())).not.toContain(MORE[at]!.question);
  });

  it("a left-out path that one of the person's own digs has is no longer offered; a dig that failed leaves it", async () => {
    const runId = crypto.randomUUID();
    const child = "d7000000-0000-4000-8000-000000000001";
    harness.records = { parent: null, children: [{ parent_run_id: runId, child_run_id: child, places: [MORE[0]!.more_id], mode: "quick", created_at: "2026-10-28T10:00:00.000Z" }] };
    harness.answer = ownAnswer(runId);
    await mountMap(1600, runId);
    await settle();
    expect(panel().querySelectorAll(".m4MorePick")).toHaveLength(3);
    await unmountMap();
    harness.digView = (link) => ({ link, state: "FAILED", headline: null, counts: null });
    await mountMap(1600, runId);
    await settle();
    expect(panel().querySelectorAll(".m4MorePick")).toHaveLength(4);
  });

  it("from another place the tray starts them too, with what is true of these cards in place of the lines on one dig", async () => {
    harness.planTier = "free";
    await mount();
    await tick(0, 1);
    // Where the panel's own block starts them, that block says it, once.
    expect(panel().querySelector("[data-several-no-link]")).not.toBeNull();
    expect(tray()!.querySelector(".m4DebTrayHint")).toBeNull();
    await click(page().querySelector<HTMLButtonElement>('[data-path-card="b2"] .m4PathCardMain')!);
    expect(panel().classList.contains("m4Panel-root")).toBe(false);
    expect(flat(tray()!.querySelector(".m4DebTrayHint"))).toBe(CATALOG["v4.cards.noLink"]);
    stage.running = 4;
    await settle(61_000);
    await click(boxOnMap());
    await click(boxOnMap());
    await settle(50);
    const start = buttonNamed(START(2), tray()!);
    expect(start.getAttribute("aria-disabled")).toBe("true");
    expect(flat(tray()!.querySelector("[data-dig-rest]"))).toBe(word("v4.cards.full", { count: 4 }));
    await click(start);
    expect(readDigUndo()).toHaveLength(0);
    stage.running = 0;
    await settle(11_000);
    await click(buttonNamed(START(2), tray()!));
    await advance(DIG_UNDO_MS + 100);
    expect(parents()).toStrictEqual([LEFT_OUT(0), LEFT_OUT(1)]);
  });

  it("on a phone the pinned bar starts them, and with no room it says why", async () => {
    stage.running = 4;
    await mount(375);
    await tick(0, 1);
    await settle(50);
    const bar = (): HTMLButtonElement => page().querySelector<HTMLButtonElement>(".m4DebPhoneDig")!;
    expect(flat(bar())).toBe(START(2));
    expect(bar().getAttribute("aria-disabled")).toBe("true");
    expect(flat(page().querySelector("[data-bar-why]"))).toBe(word("v4.cards.full", { count: 4 }));
    stage.running = 1;
    await settle(11_000);
    expect(bar().getAttribute("aria-disabled")).toBeNull();
    await click(bar());
    await advance(DIG_UNDO_MS + 100);
    expect(parents()).toStrictEqual([LEFT_OUT(0), LEFT_OUT(1)]);
  });

  it("on a phone the list of the picks is not named as picked to dig together either", async () => {
    await mount(375);
    await tick(0, 1);
    await click(page().querySelector<HTMLButtonElement>(".m4DebPhoneMap")!);
    const list = page().querySelector(".m4DebTrayList");
    expect(list?.getAttribute("aria-label")).toBe(CATALOG["v4.bar.yourPicks"]);
    expect(list?.querySelector("ul")?.getAttribute("aria-label")).toBe(CATALOG["v4.bar.yourPicks"]);
  });

  it("only one company's AIs can be reached: the notice is said once, for both, and one press starts both", async () => {
    const held = { code: "HELD" } as never;
    harness.submit = vi.fn(async (...args: unknown[]) => ((args[7] as { oneCompany?: unknown } | undefined)?.oneCompany === undefined
      ? { kind: "STOPPED", oneCompany: held } as V4AskOutcome : { kind: "STARTED", runId: crypto.randomUUID() } as V4AskOutcome)) as never;
    await mount();
    await tick(0, 1);
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(page().querySelectorAll("[data-several-held]")).toHaveLength(1);
    expect(flat(note())).toContain(flat(Object.assign(document.createElement("p"), { textContent: CATALOG["v4.oneCompany.digs.body"] })));
    await click(buttonNamed(CATALOG["v4.oneCompany.start"] ?? CATALOG["v4.oneCompany.ask.start"]!, note()!));
    await settle(100);
    expect(harness.submit).toHaveBeenCalledTimes(4);
  });

  it("Start pressed again beside the one-company notice takes the notice away: each card is sent once more, not twice", async () => {
    harness.submit = vi.fn(async () => ({ kind: "STOPPED", oneCompany: { code: "HELD" } } as unknown as V4AskOutcome)) as never;
    await mount();
    await tick(0, 1, 2);
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(page().querySelectorAll("[data-several-held]")).toHaveLength(1);
    await click(digButton());
    expect(page().querySelectorAll("[data-several-held]")).toHaveLength(0);
    expect(readDigUndo().map((entry) => entry.phase)).toStrictEqual(["COUNTING", "COUNTING", "COUNTING"]);
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).toHaveBeenCalledTimes(6);
    expect(page().querySelectorAll("[data-several-held]")).toHaveLength(1);
    // One of the three pressed again: the notice stays for the other two.
    await tick(1, 2);
    await click(digButton());
    expect(readDigUndo().map((entry) => entry.phase)).toStrictEqual(["REFUSED", "REFUSED", "COUNTING"]);
  });

  it("the quota fills up while the consent is asked: the yes starts none of them, and the button then rests with the reset time", async () => {
    let answer: (yes: boolean) => void = () => {};
    harness.ensureConsent = vi.fn(() => new Promise<boolean>((resolve) => { answer = resolve; }));
    harness.room = room({ dig_share_percent: 11 });
    harness.roomAgain = room(FULL_DAY);
    await mount();
    await tick(0, 1);
    await click(digButton());
    expect(harness.ensureConsent).toHaveBeenCalledTimes(1);
    await act(async () => quotaChanged());
    await settle();
    answer(true);
    await settle();
    expect(readDigUndo()).toHaveLength(0);
    expect(digButton().getAttribute("aria-disabled")).toBe("true");
    await click(digButton());
    await settle();
    expect(harness.ensureConsent).toHaveBeenCalledTimes(1);
  });
});

describe("a dig of several cards made before the debate was public", () => {
  const CHILD = "d7000000-0000-4000-8000-000000000002";
  const LATER = "d7000000-0000-4000-8000-000000000003";
  /** The later digs' depth: "quick" ones failed. */
  let laterMode: "quick" | "thorough" = "thorough";
  beforeEach(() => {
    laterMode = "thorough";
    // The digs of these tests are Thorough and the switch says Quick look: their depth's own read says the same figures here.
    harness.roomFor = () => room({ dig_share_percent: 11, dig_share_by_paths: [11, 22, 33] });
  });
  /** The debate with such a dig of its three open cards, that dig open in the panel. */
  async function open(state: "FAILED" | "DONE", later: readonly (readonly string[])[] = [], roomNow: Partial<AskRoom> = {}): Promise<readonly V4OpenQuestion[]> {
    const runId = crypto.randomUUID();
    const answer = ownAnswer(runId);
    const cards = buildV4Map({ runId, answer, story: seededStory() }).open.filter((question) => ["w", "o:0", "o:1"].includes(question.id));
    expect(cards).toHaveLength(3);
    const child = (id: string, places: readonly string[]) => ({ parent_run_id: runId, child_run_id: id, places: [...places], mode: id === CHILD ? "thorough" as const : laterMode, created_at: "2026-10-28T10:00:00.000Z" });
    harness.records = { parent: null, children: [child(CHILD, cards.map((card) => card.id)), ...later.map((places, at) => child(LATER.replace(/3$/u, String(at + 3)), places))] };
    harness.digView = (link) => (link.childRunId === CHILD
      ? { link, state, headline: "What it found.", counts: null, questionLine: digQuestion({ kind: "open", questions: cards }, answer.question_line, CATALOG, "en") }
      : { link, state: link.mode === "quick" ? "FAILED" : "DONE", headline: "x", counts: null });
    harness.answer = answer;
    harness.room = room({ dig_share_percent: 11, dig_share_by_paths: [11, 22, 33], ...roomNow });
    await mountMap(1600, runId);
    await settle();
    await click(page().querySelector<HTMLButtonElement>(".m4MapRootLeaves .m4MapDig, .m4MapDig")!);
    await settle(50);
    return cards;
  }
  const retry = (): HTMLButtonElement | null => panel().querySelector<HTMLButtonElement>(".m4DigFailedRetry");

  it("tried again, it says how many digs start and their whole share, and starts a dig for each card, as deep as it was", async () => {
    const cards = await open("FAILED");
    expect(flat(retry())).toBe(`${START(3)}, ${word("v4.undo.barShare", { percent: 33 })}`);
    await click(retry()!);
    expect(flat(note())).toContain(word("v4.undo.digShare", { percent: 33 }));
    await advance(DIG_UNDO_MS + 100);
    expect(parents()).toStrictEqual(cards.map((card) => ({ places: [card.id], mode: "thorough" })));
  });

  it("only the cards no later dig looked into are left to try; with none left nothing more is offered", async () => {
    const cards = await open("FAILED", [["w"]]);
    expect(flat(retry())).toBe(`${START(2)}, ${word("v4.undo.barShare", { percent: 22 })}`);
    await unmountMap();
    await open("FAILED", [["w", "o:0"]]);
    expect(flat(retry())).toBe(`${CATALOG["v4.dig.yourPicks.one"]!}, ${word("v4.undo.barShare", { percent: 11 })}`);
    await click(retry()!);
    expect(readDigUndo().map((entry) => entry.sharePercent)).toStrictEqual([11]);
    await advance(DIG_UNDO_MS + 100);
    expect(parents()).toStrictEqual([{ places: [cards.find((card) => card.id !== "w" && card.id !== "o:0")!.id], mode: "thorough" }]);
    await unmountMap();
    await open("FAILED", [["o:1"], ["w", "o:0"]]);
    expect(retry()).toBeNull();
  });

  it("a later dig that failed too leaves its card to try", async () => {
    laterMode = "quick";
    await open("FAILED", [["w"]]);
    expect(flat(retry())).toBe(`${START(3)}, ${word("v4.undo.barShare", { percent: 33 })}`);
  });

  it("the share is read for the depth it goes at, not the switch's; not known, the button and the note say none", async () => {
    // The switch says Quick look; this dig was a Thorough one.
    const asked: unknown[] = [];
    harness.roomFor = (query) => { asked.push(query.dig_mode); return room({ dig_share_percent: 22, dig_share_by_paths: [22, 44, 66] }); };
    await open("FAILED");
    expect(asked).toContain("thorough");
    expect(flat(retry())).toBe(`${START(3)}, ${word("v4.undo.barShare", { percent: 66 })}`);
    await click(retry()!);
    expect(readDigUndo().map((entry) => entry.sharePercent)).toStrictEqual([22, 22, 22]);
    expect(flat(note())).toContain(word("v4.undo.digShare", { percent: 66 }));
    await unmountMap();
    // A read without a figure per path count: its one figure is a dig of one path's, as each of these is.
    harness.roomFor = () => room({ dig_share_percent: 22 });
    await open("FAILED");
    expect(flat(retry())).toBe(`${START(3)}, ${word("v4.undo.barShare", { percent: 66 })}`);
    await unmountMap();
    harness.roomFor = () => null;
    await open("FAILED");
    expect(flat(retry())).toBe(START(3));
  });

  it("with no room beside the ones running, or while a reset is awaited, the button rests and says why", async () => {
    stage.running = 3;
    await open("FAILED");
    expect(retry()!.getAttribute("aria-disabled")).toBe("true");
    expect(flat(panel().querySelector(`[id="${retry()!.getAttribute("aria-describedby")!}"]`))).toBe(word("v4.cards.full", { count: 3 }));
    await click(retry()!);
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).not.toHaveBeenCalled();
    await unmountMap();
    stage.running = 0;
    await open("FAILED", [], FULL_DAY);
    expect(retry()!.getAttribute("aria-disabled")).toBe("true");
    expect(flat(panel().querySelector(`[id="${retry()!.getAttribute("aria-describedby")!}"]`))).toBe(word("v4.dig.quotaDayUsed", { time: formatDate("en", RESET, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }) }));
  });

  it("finished, and dug again from its panel: the same, a dig for each card", async () => {
    const cards = await open("DONE");
    const again = panel().querySelector<HTMLButtonElement>(".m4PanelDigBtn")!;
    expect(flat(again)).toBe(`${START(3)} · ${word("v4.undo.barShare", { percent: 33 })}`);
    await click(again);
    await advance(DIG_UNDO_MS + 100);
    expect(parents().map((parent) => parent.places)).toStrictEqual(cards.map((card) => [card.id]));
    await unmountMap();
    harness.submit.mockClear();
    // A card a later dig has added to the page is not promised again; with none left, no button.
    await open("DONE", [["w"]]);
    await click(panel().querySelector<HTMLButtonElement>(".m4PanelDigBtn")!);
    await advance(DIG_UNDO_MS + 100);
    expect(parents().map((parent) => parent.places)).toStrictEqual([["o:0"], ["o:1"]]);
    await unmountMap();
    await open("DONE", [cards.map((card) => card.id)]);
    expect(panel().querySelector(".m4PanelDigBtn")).toBeNull();
  });

  it("on a private debate it is still one dig, with a path for each card and the share of them all on the button", async () => {
    stage.public = false;
    const cards = await open("FAILED");
    expect(flat(retry())).toBe(`${CATALOG["v4.digFailed.retry"]!}, ${word("v4.undo.barShare", { percent: 33 })}`);
    await click(retry()!);
    await advance(DIG_UNDO_MS + 100);
    expect(parents()).toMatchObject([{ places: cards.map((card) => card.id), mode: "thorough", picks: cards.map((card) => ({ place: card.id })) }]);
    // Dug again there, it names every card, whatever was dug since: a card can be dug any number of times.
    await unmountMap();
    harness.submit.mockClear();
    await open("DONE", [["w"]]);
    const again = panel().querySelector<HTMLButtonElement>(".m4PanelDigBtn")!;
    expect(flat(again)).toBe(`${CATALOG["v4.panel.dig"]!} · ${word("v4.undo.barShare", { percent: 33 })}`);
    await click(again);
    await advance(DIG_UNDO_MS + 100);
    expect(parents()).toMatchObject([{ places: cards.map((card) => card.id), picks: cards.map((card) => ({ place: card.id })) }]);
  });
});

describe("the box on keeping digs private, for one ticked card and for several", () => {
  const COPY = `/public/debate/${PUBLIC_REF}/private-copy`;
  const keepBoxes = () => [...page().querySelectorAll<HTMLInputElement>("[data-private-copy-keep]")];
  const keepWords = () => flat(page().querySelector("[data-private-copy-box]"));
  const terms = () => flat(page().querySelector("[data-private-copy-dig-terms]"));
  const bar = () => page().querySelector<HTMLButtonElement>(".m4StackPhone .m4DebPhoneDig")!;
  const openAnotherPath = async (): Promise<void> => { await click(page().querySelector<HTMLButtonElement>('[data-path-card="b2"] .m4PathCardMain')!); };
  const PRIVATE = (at: number) => ({ ...LEFT_OUT(at), keep_private: true });
  const startedPrivate = (n: number): V4AskOutcome => ({ kind: "STARTED", runId: `f6100000-0000-4000-8000-0000000000${String(10 + n)}`, onPrivateCopy: true });
  /** Whether the browser would ask before the page is left, at each time the page left for the private copy. */
  const leaving = () => {
    const asked: boolean[] = [];
    return { asked, goTo: vi.fn(() => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      asked.push(event.defaultPrevented);
    }) };
  };

  it.each([1600, 375] as const)("at %i px the box stays when a second card is ticked, and its words speak of all the digs", async (width) => {
    await mount(width, { privateCopyOn: true });
    await tick(0);
    expect(keepWords()).toBe(CATALOG["v4.privateCopy.dig.keepPrivate"]);
    await tick(1);
    expect(keepBoxes()).toHaveLength(1);
    expect(keepWords()).toBe(CATALOG["v4.privateCopy.digs.keepPrivate"]);
    expect(terms()).toBe("");
    await click(keepBoxes()[0]!);
    expect(terms()).toBe(CATALOG["v4.privateCopy.digs.terms"]);
    expect([CATALOG["v4.privateCopy.digs.keepPrivate"], CATALOG["v4.privateCopy.digs.terms"]]).toStrictEqual(["Keep these digs private",
      "These use your own quota. They go on your private copy of this debate, which only you can see. The public page does not change."]);
    if (width === 1600) {
      await openAnotherPath();
      expect(flat(tray()!.querySelector("[data-private-copy-box]"))).toBe(CATALOG["v4.privateCopy.digs.keepPrivate"]);
    }
  });

  it.each([1600, 375] as const)("at %i px a ticked box stays ticked when another card is ticked or unticked, and the words follow the count", async (width) => {
    await mount(width, { privateCopyOn: true });
    await tick(0);
    await click(keepBoxes()[0]!);
    expect(terms()).toBe(CATALOG["v4.privateCopy.dig.terms"]);
    await tick(1);
    expect(keepBoxes()[0]!.checked).toBe(true);
    expect(terms()).toBe(CATALOG["v4.privateCopy.digs.terms"]);
    await tick(2);
    expect(keepBoxes()[0]!.checked).toBe(true);
    await tick(2);
    await tick(0);
    expect(keepBoxes()[0]!.checked).toBe(true);
    expect(terms()).toBe(CATALOG["v4.privateCopy.dig.terms"]);
    await click(width === 1600 ? digButton() : bar());
    await advance(DIG_UNDO_MS + 100);
    expect(parents()).toStrictEqual([PRIVATE(1)]);
  });

  it("with no card left ticked the tick goes, and does not come back with the next card", async () => {
    await mount(1600, { privateCopyOn: true });
    await tick(0, 1);
    await click(keepBoxes()[0]!);
    await tick(0, 1);
    await tick(2);
    expect(keepBoxes().map((box) => box.checked)).toStrictEqual([false]);
  });

  it("the tick stays while the person opens a path to read it, and is the ticked cards' alone: that path's own box is unticked", async () => {
    await mount(1600, { privateCopyOn: true });
    await tick(0, 1);
    await click(keepBoxes()[0]!);
    await openAnotherPath();
    const inTray = tray()!.querySelector<HTMLInputElement>("[data-private-copy-keep]")!;
    expect(inTray.checked).toBe(true);
    expect(panel().querySelector<HTMLInputElement>("[data-private-copy-keep]")?.checked ?? false).toBe(false);
    // "This adds to your public debate." is not said of digs kept private.
    expect(tray()!.querySelector(".m4DebTrayPublic")).toBeNull();
    await click(inTray);
    expect(flat(tray()!.querySelector(".m4DebTrayPublic"))).toBe(CATALOG["v4.publicMark.addsToPublic"]);
  });

  it("one of the ticked cards, dug alone from its own panel, is not taken for all of them: its own box is unticked, and it goes as that box says", async () => {
    await mount(1600, { privateCopyOn: true });
    const own = page().querySelector<HTMLButtonElement>(".m4MapRootLeaves .m4MapOpenMain")!;
    await tick(0, MORE.length);
    await click(keepBoxes()[0]!);
    await click(own);
    const box = panel().querySelector<HTMLInputElement>("[data-private-copy-keep]")!;
    expect(box.checked).toBe(false);
    expect(tray()!.querySelector<HTMLInputElement>("[data-private-copy-keep]")!.checked).toBe(true);
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(parents()).toHaveLength(1);
    expect(parents()[0]!.places[0]).toMatch(/^(?:w|o:\d+)$/u);
    expect(parents()[0]).not.toHaveProperty("keep_private");
  });

  it.each([1600, 375] as const)("at %i px after Undo the box is still ticked, and the digs pressed again are private again", async (width) => {
    await mount(width, { privateCopyOn: true });
    await tick(0, 1);
    await click(keepBoxes()[0]!);
    await click(width === 1600 ? digButton() : bar());
    await click(buttonNamed(CATALOG["v4.dig.undo"]!, note()!));
    await settle();
    expect(harness.submit).not.toHaveBeenCalled();
    expect(keepBoxes().map((box) => box.checked)).toStrictEqual([true]);
    await click(width === 1600 ? digButton() : bar());
    await advance(DIG_UNDO_MS + 100);
    expect(parents()).toStrictEqual([PRIVATE(0), PRIVATE(1)]);
  });

  it("the consent refused leaves the box ticked", async () => {
    harness.ensureConsent = vi.fn(async () => false);
    await mount(1600, { privateCopyOn: true });
    await tick(0, 1);
    await click(keepBoxes()[0]!);
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).not.toHaveBeenCalled();
    expect(keepBoxes().map((box) => box.checked)).toStrictEqual([true]);
  });

  it("the cards unticked while their digs still wait: after Undo the tick does not come back with the next card", async () => {
    await mount(1600, { privateCopyOn: true });
    await tick(0, 1);
    await click(keepBoxes()[0]!);
    await click(digButton());
    await tick(0, 1);
    await click(buttonNamed(CATALOG["v4.dig.undo"]!, note()!));
    await settle();
    await tick(2);
    expect(keepBoxes().map((box) => box.checked)).toStrictEqual([false]);
  });

  it("another place dug meanwhile goes as its own box says, and leaves the cards' box ticked", async () => {
    await mount(1600, { privateCopyOn: true });
    await tick(0, 1);
    await click(keepBoxes()[0]!);
    await openAnotherPath();
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(parents()).toHaveLength(1);
    expect(parents()[0]).not.toHaveProperty("keep_private");
    expect(tray()!.querySelector<HTMLInputElement>("[data-private-copy-keep]")!.checked).toBe(true);
  });

  it.each([1600, 375] as const)("at %i px every dig of the press asks to be kept private; the page leaves for the copy once, after the last has started", async (width) => {
    const { asked, goTo } = leaving();
    const waiting: ((outcome: V4AskOutcome) => void)[] = [];
    harness.submit.mockImplementation(() => new Promise<V4AskOutcome>((done) => { waiting.push(done); }));
    await mount(width, { privateCopyOn: true, goTo });
    await tick(0, 1, 2);
    await click(keepBoxes()[0]!);
    const share = width === 1600 ? flat(panel().querySelector(".m4DigPeriod")) : flat(bar());
    await click(keepBoxes()[0]!);
    expect(width === 1600 ? flat(panel().querySelector(".m4DigPeriod")) : flat(bar())).toBe(share);
    await click(keepBoxes()[0]!);
    await click(width === 1600 ? digButton() : bar());
    expect(readDigUndo()).toHaveLength(3);
    await advance(DIG_UNDO_MS + 100);
    for (const at of [0, 1, 2]) {
      expect(harness.submit).toHaveBeenCalledTimes(at + 1);
      expect(goTo).not.toHaveBeenCalled();
      await act(async () => { waiting[at]!(startedPrivate(at)); await Promise.resolve(); });
      await advance(50);
    }
    expect(parents()).toStrictEqual([PRIVATE(0), PRIVATE(1), PRIVATE(2)]);
    expect(goTo.mock.calls).toStrictEqual([[COPY]]);
    expect(asked).toStrictEqual([false]);
  });

  it.each([[true, "kept private: the page leaves for the copy once, after the last has started"], [false, "public: each is a dig of its own"]] as const)(
    "the tab went to Google for a sign-in and came back: one press again, with one Undo; private: %s, %s", async (keep) => {
      const { goTo } = leaving();
      harness.submit = vi.fn(() => new Promise<V4AskOutcome>(() => undefined));
      const runId = await mount(1600, { privateCopyOn: true, goTo });
      await tick(0, 1, 2);
      if (keep) await click(keepBoxes()[0]!);
      await click(digButton());
      await advance(DIG_UNDO_MS + 100);
      let sent = 0;
      harness.submit = vi.fn<typeof harness.submit>(async () => { sent += 1; return keep ? startedPrivate(sent) : { kind: "STARTED", runId: `f6200000-0000-4000-8000-00000000001${String(sent)}` }; });
      const trip = await toGoogleAndBack({ purpose: "DIG", leave: async () => { await unmountMap(); resetDigUndo(); },
        load: async () => { await mountMap(1600, runId, null, "background", null, undefined, { privateCopyOn: true, goTo, reload: true }); await settle(); } });
      expect([trip.left, trip.after]).toStrictEqual([true, null]);
      expect(readDigUndo()).toHaveLength(3);
      expect(new Set(readDigUndo().map((entry) => entry.batch?.id)).size).toBe(1);
      expect(page().querySelectorAll(".m4Undo")).toHaveLength(1);
      expect(harness.submit).not.toHaveBeenCalled();
      await advance(DIG_UNDO_MS + 200);
      expect(parents()).toStrictEqual([0, 1, 2].map(keep ? PRIVATE : LEFT_OUT));
      expect(goTo.mock.calls).toStrictEqual(keep ? [[COPY]] : []);
    });

  it("one dig kept private: the page leaves without the browser asking whether to", async () => {
    const { asked, goTo } = leaving();
    harness.submit.mockResolvedValue(startedPrivate(0));
    await mount(1600, { privateCopyOn: true, goTo });
    await tick(0);
    await click(keepBoxes()[0]!);
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(goTo.mock.calls).toStrictEqual([[COPY]]);
    expect(asked).toStrictEqual([false]);
  });

  it("unticked, the digs go as they do today", async () => {
    await mount(1600, { privateCopyOn: true });
    await tick(0, 1);
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(parents()).toStrictEqual([LEFT_OUT(0), LEFT_OUT(1)]);
  });

  it("when one of them is refused the page stays: the note says why and offers the copy, and only that card is still ticked", async () => {
    const { goTo } = leaving();
    harness.submit.mockResolvedValueOnce(startedPrivate(0))
      .mockResolvedValueOnce({ kind: "REFUSED", message: CATALOG["v4.privateCopy.refused.PRIVATE_COPY_UNAVAILABLE"]! } as V4AskOutcome)
      .mockResolvedValueOnce(startedPrivate(2));
    await mount(1600, { privateCopyOn: true, goTo });
    await tick(0, 1, 2);
    await click(keepBoxes()[0]!);
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).toHaveBeenCalledTimes(3);
    expect(goTo).not.toHaveBeenCalled();
    expect(flat(note())).toContain(word("v4.cards.started.other", { count: 2, total: 3 }));
    expect(flat(note())).toContain(CATALOG["v4.privateCopy.refused.PRIVATE_COPY_UNAVAILABLE"]!);
    const link = note()!.querySelector<HTMLAnchorElement>("[data-private-copy-note-link]")!;
    expect([flat(link), link.getAttribute("href")]).toStrictEqual([CATALOG["v4.privateCopy.openCopy"], COPY]);
    expect(boxes().map((box) => box.checked).slice(0, 3)).toStrictEqual([false, true, false]);
    // It is still asked to be private, so that pressing again does not send it to the public debate.
    expect(keepBoxes().map((box) => box.checked)).toStrictEqual([true]);
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(parents().at(-1)).toStrictEqual(PRIVATE(1));
  });

  it("held for the one-company notice and then started with it, each is still private, and the page then leaves for the copy", async () => {
    const { goTo } = leaving();
    const held = { kind: "STOPPED", oneCompany: { code: "HELD" } } as unknown as V4AskOutcome;
    harness.submit.mockResolvedValueOnce(held).mockResolvedValueOnce(held);
    await mount(1600, { privateCopyOn: true, goTo });
    await tick(0, 1);
    await click(keepBoxes()[0]!);
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(goTo).not.toHaveBeenCalled();
    harness.submit.mockResolvedValueOnce(startedPrivate(0)).mockResolvedValueOnce(startedPrivate(1));
    await click(buttonNamed(CATALOG["v4.oneCompany.ask.start"]!, note()!));
    await advance(100);
    expect(parents()).toStrictEqual([PRIVATE(0), PRIVATE(1), PRIVATE(0), PRIVATE(1)]);
    expect(goTo.mock.calls).toStrictEqual([[COPY]]);
  });
});

describe("several digs of one press, sent one after another", () => {
  /** Each ask waits until the test answers it. */
  const waitingAsks = (): ((outcome: V4AskOutcome) => void)[] => {
    const waiting: ((outcome: V4AskOutcome) => void)[] = [];
    harness.submit.mockImplementation(() => new Promise<V4AskOutcome>((done) => { waiting.push(done); }));
    return waiting;
  };
  const answer = async (done: (outcome: V4AskOutcome) => void, outcome: V4AskOutcome = { kind: "STARTED", runId: crypto.randomUUID() }): Promise<void> => {
    await act(async () => { done(outcome); await Promise.resolve(); });
    await advance(50);
  };

  it.each([1600, 375] as const)("at %i px, where the answer is the thing the person asked for, each ticked card is asked for once, however often the button is pressed", async (width) => {
    const waiting = waitingAsks();
    const runId = crypto.randomUUID();
    harness.answer = AnswerSchema.parse({ ...ownAnswer(runId), end_game: END_GAME_SCENES.find((scene) => scene.key === "RECIPE")!.endGame });
    await mountMap(width, runId);
    await settle();
    expect(page().querySelector("section[data-end-game]")).not.toBeNull();
    const press = async (): Promise<void> => {
      const button = width === 1600 ? digButton() : page().querySelector<HTMLButtonElement>(".m4StackPhone .m4DebPhoneDig");
      if (button !== null) await click(button);
    };
    await tick(0, 1, MORE.length);
    await press();
    await press();
    await advance(DIG_UNDO_MS + 100);
    for (const at of [0, 1, 2]) {
      expect(harness.submit).toHaveBeenCalledTimes(at + 1);
      await press();
      await answer(waiting[at]!);
    }
    await advance(60_000);
    const sent = parents();
    expect(sent).toHaveLength(3);
    expect(sent.slice(0, 2)).toStrictEqual([LEFT_OUT(0), LEFT_OUT(1)]);
    expect(sent[2]!.places).toHaveLength(1);
    expect(sent[2]!.places[0]).toMatch(/^(?:w|o:\d+)$/u);
    expect(harness.ensureConsent).toHaveBeenCalledTimes(1);
  });

  it("the page does not load a newer version by itself, nor at a link, until the last of them has its answer", async () => {
    const waiting = waitingAsks();
    const held = (): readonly boolean[] => [busyForLoad(), holdsOnLeaving()];
    await mount();
    expect(held()).toStrictEqual([false, false]);
    await tick(0, 1, 2);
    await click(digButton());
    expect(held()).toStrictEqual([true, true]);
    await advance(DIG_UNDO_MS + 100);
    // Between two of them, and after a refused one, the rest are still to be sent.
    const answers: readonly V4AskOutcome[] = [{ kind: "STARTED", runId: crypto.randomUUID() }, { kind: "REFUSED", message: "Not this one." }, { kind: "STARTED", runId: crypto.randomUUID() }];
    for (const [at, outcome] of answers.entries()) {
      expect(harness.submit).toHaveBeenCalledTimes(at + 1);
      expect(held()).toStrictEqual([true, true]);
      await answer(waiting[at]!, outcome);
    }
    expect(harness.submit).toHaveBeenCalledTimes(3);
    // All answered: a link may bring the newer version. The note with the refusal still waits to be read, so nothing loads by itself.
    expect(held()).toStrictEqual([true, false]);
  });
});

describe("the same picks where they still go together in one dig", () => {
  it("on a private debate: one dig, a path for each card, and nothing is said of separate digs", async () => {
    stage.public = false;
    await mount();
    expect(panel().querySelector("[data-several-each]")).toBeNull();
    await tick(0, 1);
    expect(flat(digButton())).toBe(CATALOG["v4.dig.yourPicks.other"]);
    expect(panel().querySelector("[data-dig-cards]")).not.toBeNull();
    // The list is right there, so no tray repeats it.
    expect(tray()).toBeNull();
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    expect((harness.submit.mock.calls[0]![3] as AskParent).picks).toHaveLength(2);
    expect((harness.submit.mock.calls[0]![6] as { startPaths: { paths: unknown[] } }).startPaths.paths).toHaveLength(2);
    expect(stage.reads).toBe(0);
  });

  it("on a private debate open questions and left-out paths together: one dig, a path for each of them", async () => {
    stage.public = false;
    await mount();
    await tick(0, MORE.length, MORE.length + 1);
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    const parent = harness.submit.mock.calls[0]![3] as AskParent;
    expect(parent.picks!.map((pick) => pick.place)).toStrictEqual(parent.places);
    expect(parent.picks).toHaveLength(3);
    expect((harness.submit.mock.calls[0]![6] as { startPaths: { paths: { members: unknown }[] } }).startPaths.paths.map((path) => path.members))
      .toStrictEqual([[{ pick_no: 1 }], [{ pick_no: 2 }], [{ pick_no: 3 }]]);
  });

  it("on the map of a dig, whatever its debate's stage", async () => {
    const runId = crypto.randomUUID();
    // A dig of the debate that is public, as the dig's own answer says.
    const dig = DIG_ANSWERS[DIG_RUNS.levelOne]!;
    harness.ancestors = { [dig.parent_run_id]: seededAnswer(dig.parent_run_id) };
    harness.answer = AnswerSchema.parse({ ...ownAnswer(runId), dig });
    await mountMap(1600, runId);
    await settle();
    expect(panel().querySelector("[data-several-each]")).toBeNull();
    await tick(0, 1);
    expect(flat(digButton())).toBe(CATALOG["v4.dig.yourPicks.other"]);
  });

  it("under a path of a public debate: one dig, a path for each suggestion", async () => {
    const runId = crypto.randomUUID();
    harness.answer = seededAnswer(runId);
    await mountMap(1600, runId);
    await settle();
    await openPath(PATHS.renew);
    const suggestions = [...panel().querySelectorAll<HTMLInputElement>(".m4Sugs input[type=checkbox]")];
    await click(suggestions[0]!);
    await click(suggestions[1]!);
    expect(buttonsNamed(CATALOG["v4.dig.yourPicks.other"]!, panel())).toHaveLength(1);
    expect(flat(tray()?.querySelector(".m4DebTrayHint"))).toBe(CATALOG["v4.suggest.oneGroup"]);
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    expect(parents()[0]!.picks).toHaveLength(2);
  });
});
