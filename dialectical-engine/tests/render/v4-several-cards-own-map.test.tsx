// @vitest-environment jsdom


import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnswerSchema, ContractHttpError, type Answer, type AnswerBranch, type AnswerBranches, type AskParent } from "@debateai/contract";
import type { AskRoom } from "../../apps/ui/lib/billing/room.js";
import type { V4AskOutcome } from "../../apps/ui/lib/v4/useV4Ask.js";
import { DIG_ANSWERS, DIG_RUNS } from "../../tools/v4-mock-api/rewrite-seed.js";
import { DIG_UNDO_MS, readDigUndo } from "../../apps/ui/lib/v4/digUndo.js";
import { advance, buttonNamed, buttonsNamed, CATALOG, click, harness, mountMap, openPath, page, panel, PATHS, resetHarness, seededAnswer, settle, tray, unmountMap } from "./v4-debate-harness.js";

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
const stage = vi.hoisted(() => ({ public: true, running: 0, reads: 0, again: null as null | (() => Promise<unknown>) }));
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
    if (name === "readOwnerPublicChanges") return () => (stage.again ?? (() => Promise.reject(new Error("offline"))))();
    return Reflect.get(target, name, self) as unknown;
  } }) };
});

const word = (key: string, values: Record<string, string | number> = {}): string =>
  Object.entries(values).reduce((line, [name, value]) => line.replaceAll(`{${name}}`, String(value)), CATALOG[key]!);
const flat = (node: Element | null | undefined): string => (node?.textContent ?? "").replace(/\s+/gu, " ").trim();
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
const boxes = (): HTMLInputElement[] => [...panel().querySelectorAll<HTMLInputElement>(".mp-pRows input[type=checkbox]")];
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

async function mount(width: 1600 | 375 = 1600, more: Readonly<{ privateCopyOn?: boolean }> = {}): Promise<string> {
  const runId = crypto.randomUUID();
  harness.answer = ownAnswer(runId);
  await mountMap(width, runId, null, "background", null, undefined, more);
  await settle();
  return runId;
}

beforeEach(() => {
  vi.useFakeTimers();
  resetHarness();
  Object.assign(stage, { public: true, running: 0, reads: 0, again: null });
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
    // "Keep this dig private" speaks of one dig.
    expect(page().querySelector("[data-private-copy-keep]")).toBeNull();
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
});

describe("the box on keeping a dig private, which speaks of one dig", () => {
  it.each([1600, 375] as const)("at %i px it is offered for one card and not for several, in the panel, the tray and the bar", async (width) => {
    await mount(width, { privateCopyOn: true });
    await tick(0);
    expect(page().querySelectorAll("[data-private-copy-keep]")).toHaveLength(1);
    await tick(1);
    expect(page().querySelector("[data-private-copy-keep]")).toBeNull();
    if (width === 1600) {
      await click(page().querySelector<HTMLButtonElement>('[data-path-card="b2"] .m4PathCardMain')!);
      expect(tray()!.querySelector("[data-private-copy-keep]")).toBeNull();
    }
  });
});

describe("the same picks where they still go together in one dig", () => {
  it("on a private debate: one dig, a path for each card, and nothing is said of separate digs", async () => {
    stage.public = false;
    await mount();
    expect(panel().querySelector("[data-several-each]")).toBeNull();
    await tick(0, 1);
    expect(flat(digButton())).toBe(CATALOG["v4.dig.yourPicks.other"]);
    expect(panel().querySelector(".m4DigPaths")).not.toBeNull();
    expect(tray()?.getAttribute("aria-label")).toBe(CATALOG["v4.dig.trayLabel"]);
    expect(flat(tray()?.querySelector(".m4DebTrayHint"))).toBe(CATALOG["v4.suggest.onePath"]);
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
    expect(flat(tray()?.querySelector(".m4DebTrayHint"))).toBe(CATALOG["v4.suggest.onePath"]);
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    expect(parents()[0]!.picks).toHaveLength(2);
  });
});
