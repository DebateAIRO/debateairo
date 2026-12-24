// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError, PublicDebateSchema, type PublicDebate } from "@debateai/contract";

/*
 * Cards under the main question of a public debate, where the page's read lets them be linked: each ticked card is a dig of its own, linked
 * ones are one dig that adds one path. One press, one consent, one Undo. The page is the whole public page, as a signed-in reader has it.
 */
const lane = vi.hoisted(() => ({
  submit: vi.fn(),
  readPublicDebate: vi.fn(),
  readAnswerIndex: vi.fn(),
  readRun: vi.fn(),
  cancelRun: vi.fn(),
  combine: vi.fn(),
  signIn: vi.fn(async (): Promise<boolean> => true),
  declinedAt: Number.NEGATIVE_INFINITY,
  crisis: vi.fn((_words: readonly string[]) => false),
  digBrief: vi.fn(async (): Promise<unknown> => ({ source: "NONE" })),
  ensureConsent: vi.fn(async () => true),
  signedIn: true,
  planTier: "free" as "free" | "premium",
  room: null as Record<string, unknown> | null,
  // The dig rooms, one object for as long as nothing in them changes, as the page's own read keeps them.
  rooms: { quick: null, thorough: null } as Record<"quick" | "thorough", Record<string, unknown> | null>
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/components/support/SupportWidget", () => ({ SupportWidget: () => null }));
vi.mock("@/lib/consumerWebAuthn", () => ({ createConsumerWebAuthnBrowser: () => ({ supportsConditional: async () => false, authenticate: vi.fn(), register: vi.fn(), cancel: vi.fn() }) }));
const client = vi.hoisted(() => ({
  readOwnPublicDebate: async () => ({ run_id: null }),
  readPublicDebate: (...args: unknown[]) => lane.readPublicDebate(...args),
  readAnswerIndex: (...args: unknown[]) => lane.readAnswerIndex(...args),
  readRun: (...args: unknown[]) => lane.readRun(...args),
  cancelRun: (...args: unknown[]) => lane.cancelRun(...args),
  readRunAnswer: async () => { throw new Error("not settled"); },
  digBrief: () => lane.digBrief(),
  startPathCombine: (...args: unknown[]) => lane.combine(...args),
  readReadingLevel: async () => ({ reading_level: "plain" }),
  saveReadingLevel: async () => ({ reading_level: "plain" })
}));
vi.mock("@/lib/contractClient", async (original) => ({ ...await original<Record<string, unknown>>(), contractClient: client }));
vi.mock("@/lib/api", async (original) => ({ ...await original<Record<string, unknown>>(),
  validateSession: async () => { if (!lane.signedIn) throw new Error("no session"); }, contractClient: client }));
vi.mock("@/lib/v4/useV4Ask", () => ({
  useV4Ask: () => ({ planTier: lane.planTier, room: lane.room, submit: (...args: unknown[]) => lane.submit(...args), submitting: false, dialogs: null,
    flagsCrisis: () => false, ensureConsent: () => lane.ensureConsent(), offerCrisisHelp: (words: readonly string[]) => lane.crisis(words) })
}));
// The dialog itself has its own tests: here a request whose sign-in ended asks once, and goes again after a yes.
vi.mock("@/lib/signInAgain", async (original) => ({ ...await original<Record<string, unknown>>(),
  signInWasDeclinedSince: (at: number) => at <= lane.declinedAt,
  throughSignIn: async (request: () => Promise<unknown>) => {
    try { return await request(); } catch (failure) {
      if ((failure as { code?: string }).code !== "SESSION_REQUIRED") throw failure;
      if (await lane.signIn()) return request();
      lane.declinedAt = Date.now();
      throw failure;
    }
  } }));
vi.mock("@/lib/v4/useDigQuota", async (original) => ({ ...await original<Record<string, unknown>>(),
  usePublicDigRooms: () => lane.rooms }));

import { PublicDebatePageClient } from "../../apps/ui/app/public/debate/[id]/PublicDebatePageClient.js";
import { DIG_STARTED_SHOWN_MS, DIG_UNDO_MS, readDigUndo, resetDigUndo } from "../../apps/ui/lib/v4/digUndo.js";
import { resetPublicDigs } from "../../apps/ui/lib/v4/publicDig.js";
import { PUBLIC_REF, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";
import { rulesFor, stylesheet } from "./kbd-r4-e-css.js";
import { holdSessionCookies } from "../support/sessionCookie.js";
import { toGoogleAndBack } from "../support/sign-in-trip.js";
import { anyWordsInBoxes, wordsLostTo } from "../../apps/ui/lib/v4/wordsInBoxes.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const messages = (name: string, locale = "en") =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/${locale}/${name}.json`), "utf8")) as Record<string, string>;
const V4 = messages("v4");
const [PUBLIC, HOME, CHROME] = [messages("public"), messages("home"), messages("chrome")] as const;
const OBJECTIONS = ["Small towns were barely studied.", "Drivers were not asked.", "Winter was left out.", "Tourists were left out.", "Night buses were left out."];
/** The first seeded page with five objections under its question, so it has six cards there. */
const page = (): PublicDebate => {
  const seeded = structuredClone(seedPublicDebates().find((debate) => debate.public_ref === PUBLIC_REF)!);
  return PublicDebateSchema.parse({ ...seeded, answer: { ...seeded.answer, residual_objections: OBJECTIONS }, cards_link: true, held_cards: [] });
};
/** The same once somebody's dig on the card "o:1" is on the page. */
const withPathOf = (card: string): PublicDebate => {
  const before = page();
  return { ...before, contributions: [...before.contributions!, { position_ref: `added:${card}`, contributor: "Gentle Finch", contributed_on: "2026-11-04",
    line: "Drivers want it too: held up.", summary: "A dig looked at the card.", fate: "HELD_UP", what_changed: ["A new path."], own_rewrite: true, on_ref: null,
    added_path: true, update_ref: "f2000000-0000-4000-8000-0000000000a2", dig_paths: [] }] };
};
const openRuns = (...states: string[]) => ({ items: [], open_runs: states.map((state, at) => ({ run_ref: `r${String(at)}`, state })), limit: 30, offset: 0, total: states.length });

let root: Root | null = null;
let host: HTMLDivElement | null = null;
const flush = async (): Promise<void> => { await act(async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); }); };
const arrive = async (): Promise<void> => {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await flush();
  }
};
async function mount(debate = page(), v4 = V4, locale: "en" | "ro" = "en"): Promise<void> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  lane.rooms = { quick: lane.room, thorough: lane.room };
  await act(async () => root!.render(<PublicDebatePageClient debate={debate} locale={locale} storyLocale="en" storyCatalog={PUBLIC} publicCatalog={PUBLIC}
    homeCatalog={HOME} chromeCatalog={CHROME} v4Catalog={v4} newDebateCatalog={{}} />));
  await arrive();
}
const find = <T extends HTMLElement = HTMLElement>(selector: string): T | null => host!.querySelector<T>(selector);
const click = async (target: HTMLElement | null): Promise<void> => {
  if (target === null) throw new Error("nothing to press");
  await act(async () => { target.focus(); target.click(); });
  await flush();
};
const box = (card: string): HTMLInputElement => find<HTMLInputElement>(`[data-pick-box="${card}"]`)!;
const tick = async (...cards: readonly string[]): Promise<void> => { for (const card of cards) await click(box(card)); };
const ticked = (): string[] => [...host!.querySelectorAll<HTMLInputElement>("[data-pick-box]:checked")].map((one) => one.getAttribute("data-pick-box")!);
const startButton = (): HTMLButtonElement | null => find<HTMLButtonElement>("[data-several-start]");
const notes = (): HTMLElement[] => [...host!.querySelectorAll<HTMLElement>(".m4Undo")];
const undoRunsOut = async (): Promise<void> => { await act(async () => { vi.advanceTimersByTime(DIG_UNDO_MS); }); await flush(); };
const placesSent = (): unknown[] => lane.submit.mock.calls.map((call) => call[3]);
const started = (n: number) => ({ kind: "STARTED", runId: `99999999-9999-4999-8999-99999999999${String(n)}` });
/** Each dig's answer by its card. */
const answers = (byCard: Readonly<Record<string, unknown>>): void => {
  let n = 0;
  lane.submit = vi.fn(async (...args: unknown[]) => byCard[(args[3] as { places: string[] }).places[0]!] ?? started(n += 1));
};
const [AI_TITLE, AI_QUESTION, REF] = ["Drivers and winter", "Do drivers and winter change the answer?", "cmb.sig"];
const WOULD_CHANGE = seedPublicDebates().find((debate) => debate.public_ref === PUBLIC_REF)!.story_short!.change.text;
const row = (card: string): HTMLElement => find(`[data-pick-row="${card}"]`)!;
const act_ = (scope: HTMLElement | null, name: string): HTMLButtonElement => scope!.querySelector<HTMLButtonElement>(`[data-pick-act="${name}"]`)!;
/** Links `card` with `other`, as a person does: Link on the one, then a press on the other. */
const link = async (card: string, other: string): Promise<void> => {
  await click(act_(row(card), "link"));
  await click(find(`[data-pick-target="${other}"]`));
};
const group = (): HTMLElement | null => find("[data-pick-group]");
const inGroup = (): string[] => [...group()?.querySelectorAll("[data-pick-row]") ?? []].map((one) => one.getAttribute("data-pick-row")!);
const field = (name: "TITLE" | "QUESTION"): HTMLTextAreaElement | null => find<HTMLTextAreaElement>(`[data-pick-field="${name}"]`);
const type = async (at: HTMLTextAreaElement, text: string): Promise<void> => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(at, text);
    at.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await flush();
};
/** What each dig was sent with: its places, and the one path a linked dig carries. */
const sent = () => lane.submit.mock.calls.map((call) => {
  const [parent, handOver] = [call[3] as { places: string[]; picks?: { place: string; text: string }[] }, call[6] as { startPaths?: { paths: unknown[] }; ownWords: string[]; countedBefore?: true } | undefined];
  return { places: parent.places, picks: parent.picks?.map((pick) => pick.place), paths: handOver?.startPaths?.paths, own: handOver?.ownWords, counted: handOver?.countedBefore };
});
const DIGGING = { kind: "REFUSED", message: V4["v4.public.refusal.cardDigging"], pageChanged: { cause: null }, cardTaken: "DIGGING" };
const DUG = { kind: "REFUSED", message: V4["v4.public.refusal.cardDug"], pageChanged: { cause: null }, cardTaken: "DUG" };

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-11-20T10:00:00Z") });
  holdSessionCookies();
  resetDigUndo();
  resetPublicDigs();
  lane.signedIn = true;
  lane.planTier = "free";
  lane.room = null;
  lane.digBrief = vi.fn(async (): Promise<unknown> => ({ source: "NONE" }));
  lane.ensureConsent = vi.fn(async () => true);
  lane.readPublicDebate = vi.fn(async () => page());
  lane.readAnswerIndex = vi.fn(async () => openRuns());
  lane.combine = vi.fn(async () => ({ source: "AI", title: AI_TITLE, question: AI_QUESTION, combine_ref: REF }));
  lane.signIn = vi.fn(async () => true);
  lane.declinedAt = Number.NEGATIVE_INFINITY;
  lane.crisis = vi.fn(() => false);
  lane.readRun = vi.fn(async () => ({ state: "RUNNING", hold_until: null }));
  answers({});
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  resetDigUndo();
  resetPublicDigs();
  vi.useRealTimers();
  window.history.replaceState(null, "", "/");
});


describe("the list", () => {
  it("with linking offered, the cards are the ticked list, with its own way to say it", async () => {
    await mount();
    expect([...host!.querySelectorAll("[data-pick-box]")].map((one) => one.getAttribute("data-pick-box"))).toEqual(["o:0", "o:1", "o:2", "o:3", "o:4", "w"]);
    expect(find(".pk-intro")!.textContent).toBe(V4["v4.pick.digIntro"]);
    expect(find("[data-several-cards]")!.textContent).toContain(V4["v4.cards.none"]);
    expect(find("[data-several-cards]")!.textContent).not.toContain(V4["v4.cards.noLink"]);
    expect(startButton()).toBeNull();
    await click(find("[data-pick-row='o:1'] [data-public-open]"));
    expect(find("[data-public-panel] h2")!.textContent).toContain("Drivers were not asked.");
  });

  it("without it, the list is as it was: no Link, and the line that says so", async () => {
    const { cards_link: _link, ...rest } = page();
    await mount(rest);
    await click(find("[data-several-box='o:0']"));
    await click(find("[data-several-box='w']"));
    expect(find("[data-several-no-link]")!.textContent).toBe(V4["v4.cards.noLink"]);
    expect(find("[data-pick-act]")).toBeNull();
    await click(startButton());
    await undoRunsOut();
    expect(sent().map((one) => one.places)).toEqual([["o:0"], ["w"]]);
  });

  it("nothing linked: each ticked card is a dig of its own, sent once, in the list's order, with nothing asked of an AI", async () => {
    await mount();
    await tick("w", "o:2", "o:0");
    expect(startButton()!.textContent).toBe("Start 3 digs");
    expect(find("[data-several-writes]")).toBeNull();
    await click(startButton());
    expect(lane.submit).not.toHaveBeenCalled();
    await undoRunsOut();
    expect(sent()).toEqual([["o:0"], ["o:2"], ["w"]].map((places) => ({ places, picks: undefined, paths: undefined, own: undefined, counted: undefined })));
    expect(lane.combine).not.toHaveBeenCalled();
    expect(ticked()).toEqual([]);
    expect(lane.ensureConsent).toHaveBeenCalledTimes(1);
  });

  it("one card alone goes from its own box, where its brief is", async () => {
    await mount();
    await tick("o:1");
    expect(startButton()).toBeNull();
    await click(find("[data-several-one]"));
    expect(find("[data-public-dig]")!.getAttribute("data-public-dig-place")).toBe("|o:1");
    expect(lane.digBrief).toHaveBeenCalledTimes(1);
  });

  it("the ticks, the link and the words stay while a card is read", async () => {
    await mount();
    await tick("o:1", "o:4");
    await link("o:1", "o:2");
    await click(act_(group(), "write"));
    await type(field("TITLE")!, "Mine");
    await click(find("[data-pick-row='o:3'] [data-public-open]"));
    expect(find("[data-several-cards]")).toBeNull();
    await click(find(".mp-pCrumb"));
    expect(inGroup()).toEqual(["o:1", "o:2"]);
    expect(ticked()).toEqual(["o:1", "o:2", "o:4"]);
    expect(field("TITLE")!.value).toBe("Mine");
  });

  it("Free links up to 3 cards and says so; a paid plan up to 4", async () => {
    await mount();
    await tick("o:0");
    await link("o:0", "o:1");
    await click(act_(group(), "more"));
    await click(find("[data-pick-target='o:2']"));
    expect(inGroup()).toHaveLength(3);
    await click(act_(group(), "more"));
    await click(find("[data-pick-target='o:3']"));
    expect(inGroup()).toHaveLength(3);
    expect(find("[data-several-cards]")!.textContent).toContain("On the Free plan a dig combines up to 3 picks.");
    await act(async () => root!.unmount());
    host!.remove();
    lane.planTier = "premium";
    await mount();
    await tick("o:0");
    await link("o:0", "o:1");
    for (const card of ["o:2", "o:3", "o:4"]) {
      await click(act_(group(), "more"));
      await click(find(`[data-pick-target='${card}']`));
    }
    expect(inGroup()).toHaveLength(4);
    expect(find("[data-several-cards]")!.textContent).toContain(V4["v4.pick.ownFull"]);
  });
});

describe("linked cards", () => {
  it("two are one dig: both places, each card a pick in the site's order, and the words an AI wrote at the press on their button", async () => {
    await mount();
    await tick("o:1");
    await link("o:1", "w");
    expect(startButton()!.textContent).toBe("Start the dig");
    expect(find("[data-several-writes]")!.textContent).toBe(V4["v4.start.ticked.written.one"]);
    expect(lane.combine).not.toHaveBeenCalled();
    await click(act_(group(), "write"));
    expect(lane.combine).toHaveBeenCalledTimes(1);
    expect(lane.combine.mock.calls[0]![0]).toEqual({ context: { kind: "PUBLIC_DIG", public_ref: PUBLIC_REF, places: ["w", "o:1"], before_start_id: expect.any(String) }, reading_level: "background",
      members: [{ viewpoint_id: null, pick_no: 1, title: null, question: WOULD_CHANGE }, { viewpoint_id: null, pick_no: 2, title: null, question: OBJECTIONS[1] }] });
    expect([field("TITLE")!.value, field("QUESTION")!.value]).toEqual([AI_TITLE, AI_QUESTION]);
    expect(field("TITLE")!.getAttribute("data-ai-generated")).toBe("true");
    // Written already: Start asks for nothing more.
    expect(find("[data-several-writes]")).toBeNull();
    await click(startButton());
    await undoRunsOut();
    expect(sent()).toEqual([{ places: ["w", "o:1"], picks: ["w", "o:1"], own: [], counted: true,
      paths: [{ title: AI_TITLE, question: AI_QUESTION, combine_ref: REF, members: [{ pick_no: 2 }, { pick_no: 1 }] }] }]);
    expect(lane.combine).toHaveBeenCalledTimes(1);
    expect(notes()).toHaveLength(1);
    // Under the first card, how the dig stands; under the other, whose dig it is part of. Neither can be ticked.
    expect(row("w").querySelector("[data-public-dig-card]")).not.toBeNull();
    expect(row("o:1").querySelector("[data-public-dig-with='w']")!.textContent).toContain("Your dig");
    expect([box("w"), box("o:1")]).toEqual([null, null]);
    expect(document.activeElement).toBe(find("[data-several-cards]"));
  });

  it("a link and a single card go in one press: words nobody wrote are asked for once, after the Undo time, and each dig goes once, in order", async () => {
    const order: string[] = [];
    lane.combine = vi.fn(async () => { order.push("combine"); return { source: "AI", title: AI_TITLE, question: AI_QUESTION, combine_ref: REF }; });
    lane.submit = vi.fn(async (...args: unknown[]) => { order.push((args[3] as { places: string[] }).places.join("+")); return started(order.length); });
    await mount();
    await tick("o:0", "o:3");
    await link("o:0", "o:2");
    expect(startButton()!.textContent).toBe("Start 2 digs");
    expect(find("[data-several-writes]")!.textContent).toBe(V4["v4.start.ticked.written.one"]);
    await click(startButton());
    expect(notes()[0]!.textContent).toContain("and 2 more");
    expect(notes()[0]!.textContent).not.toContain("and 1 more");
    expect(order).toEqual([]);
    await undoRunsOut();
    expect(order).toEqual(["combine", "o:0+o:2", "o:3"]);
    expect(sent()[0]!.paths).toEqual([{ title: AI_TITLE, question: AI_QUESTION, combine_ref: REF, members: [{ pick_no: 1 }, { pick_no: 2 }] }]);
    expect(sent()[1]!.paths).toBeUndefined();
    expect(ticked()).toEqual([]);
  });

  it("held for the one-company notice, then told to wait for the others: the same linked dig goes again with its words, asked for once, and waits", async () => {
    const [heldAsk, runs] = [{ args: ["held"] }, [] as unknown[][]];
    lane.submit = vi.fn(async (...args: unknown[]) => { runs.push(args); return runs.length === 1 ? { kind: "STOPPED", oneCompany: heldAsk } : { ...started(1), waitsForAis: "ONE_COMPANY" }; });
    await mount();
    await tick("o:0");
    await link("o:0", "o:1");
    await click(startButton());
    await undoRunsOut();
    const wait = [...notes()[0]!.querySelectorAll("button")].find((button) => button.textContent === V4["v4.oneCompany.ask.wait"])!;
    await click(wait);
    await arrive();
    expect(runs).toHaveLength(2);
    expect(runs[1]![7]).toEqual({ oneCompany: heldAsk, waitForOthers: true });
    expect(runs[1]!.slice(0, 7)).toEqual(runs[0]!.slice(0, 7));
    expect(sent()[1]!.paths).toEqual([{ title: AI_TITLE, question: AI_QUESTION, combine_ref: REF, members: [{ pick_no: 1 }, { pick_no: 2 }] }]);
    expect(lane.combine).toHaveBeenCalledTimes(1);
    expect(notes()[0]!.textContent).toContain(V4["v4.wait.ais.dig.oneCompany"]);
    expect([box("o:0"), box("o:1")]).toEqual([null, null]);
  });

  it("Undo stops all of them: nothing is asked, nothing is sent, and the list is as it was", async () => {
    await mount();
    await tick("o:0", "o:3");
    await link("o:0", "o:2");
    await click(startButton());
    await click(find("[data-several-cards] .m4DigStartingUndo"));
    await undoRunsOut();
    expect(lane.combine).not.toHaveBeenCalled();
    expect(lane.submit).not.toHaveBeenCalled();
    expect(inGroup()).toEqual(["o:0", "o:2"]);
    expect(ticked()).toEqual(["o:0", "o:2", "o:3"]);
  });

  it("no AI could write the words: the cards go in their own words, joined, with no word of an AI's own and no sign of one", async () => {
    lane.combine = vi.fn(async () => ({ source: "NONE", reason: "TOO_SLOW" }));
    await mount();
    await tick("o:1");
    await link("o:1", "w");
    await click(startButton());
    await undoRunsOut();
    expect(lane.combine).toHaveBeenCalledTimes(1);
    const [path] = sent()[0]!.paths as { question: string; members: { pick_no: number }[]; combine_ref?: string }[];
    expect(path!.question).toBe(`1. ${OBJECTIONS[1]}\n2. ${WOULD_CHANGE}`);
    // The members are named in the order their words were joined in: so the server knows them for the cards' own, never the person's.
    expect(path!.members).toEqual([{ pick_no: 2 }, { pick_no: 1 }]);
    expect(path!.combine_ref).toBeUndefined();
    expect(sent()[0]!.own).toEqual([]);
  });

  it("the person's own words go as theirs: never marked as an AI's, checked at the press, and never written over", async () => {
    await mount();
    await tick("o:1");
    await link("o:1", "o:2");
    await click(act_(group(), "write"));
    await type(field("QUESTION")!, "What do drivers say in winter?");
    expect(field("QUESTION")!.getAttribute("data-ai-generated")).toBeNull();
    await click(startButton());
    expect(lane.crisis.mock.calls.at(-1)![0]).toEqual([AI_TITLE, "What do drivers say in winter?"]);
    await undoRunsOut();
    expect(lane.combine).toHaveBeenCalledTimes(1);
    expect(sent()[0]).toMatchObject({ own: [AI_TITLE, "What do drivers say in winter?"], counted: true,
      paths: [{ title: AI_TITLE, question: "What do drivers say in winter?", members: [{ pick_no: 1 }, { pick_no: 2 }] }] });
    expect((sent()[0]!.paths as { combine_ref?: string }[])[0]!.combine_ref).toBeUndefined();
  });

  it("an emptied box: nothing starts, and the box has the focus and says why", async () => {
    await mount();
    await tick("o:1");
    await link("o:1", "o:2");
    await click(act_(group(), "write"));
    await type(field("QUESTION")!, "");
    await click(startButton());
    expect(notes()).toHaveLength(0);
    expect(document.activeElement).toBe(field("QUESTION"));
    expect(field("QUESTION")!.getAttribute("aria-invalid")).toBe("true");
  });

  it("the same cards linked again have the words an AI wrote for them, with nothing asked again", async () => {
    await mount();
    await tick("o:1");
    await link("o:1", "o:2");
    await click(act_(group(), "write"));
    await click(act_(group(), "apart"));
    expect(group()).toBeNull();
    await link("o:2", "o:1");
    expect(field("TITLE")!.value).toBe(AI_TITLE);
    expect(lane.combine).toHaveBeenCalledTimes(1);
  });

  it("signed words Start no longer takes: said, and the next press has them written again", async () => {
    answers({ "o:1": { kind: "REFUSED", message: "stale", startPathsStale: true } });
    await mount();
    await tick("o:1");
    await link("o:1", "o:2");
    await click(act_(group(), "write"));
    await click(startButton());
    await undoRunsOut();
    expect(notes()[0]!.textContent).toContain(V4["v4.dig.failed"]);
    expect(inGroup()).toEqual(["o:1", "o:2"]);
    answers({});
    await click(startButton());
    await undoRunsOut();
    expect(lane.combine).toHaveBeenCalledTimes(2);
    expect(lane.submit).toHaveBeenCalledTimes(1);
  });
});

describe("a card another dig took", () => {
  it("a card being dug rests in the list and in its own place, and says why; it is no reload that helps", async () => {
    await mount({ ...page(), held_cards: ["o:1"] });
    expect(box("o:1")).toBeNull();
    expect(row("o:1").querySelector("[data-card-held]")!.textContent).toBe(V4["v4.cards.held"]);
    await tick("o:0");
    await click(act_(row("o:0"), "link"));
    expect(find("[data-pick-target='o:1']")).toBeNull();
    expect(find("[data-pick-target='o:2']")).not.toBeNull();
    await click(act_(row("o:0"), "cancel"));
    await click(find("[data-pick-row='o:1'] [data-public-open]"));
    expect(find("[data-public-open-held]")!.textContent).toBe(V4["v4.cards.held"]);
    expect(find("[data-public-open-dig]")).toBeNull();
  });

  it("a refusal of a link names the card, keeps the link and its words, and Start rests until that card is taken out", async () => {
    answers({ "o:1": { ...DIGGING, takenCard: "o:2" } });
    lane.readPublicDebate = vi.fn(async () => ({ ...page(), held_cards: ["o:2"] }));
    await mount();
    await tick("o:1");
    await link("o:1", "o:2");
    await click(act_(group(), "more"));
    await click(find("[data-pick-target='o:3']"));
    await click(act_(group(), "write"));
    await type(field("TITLE")!, "Mine");
    await click(startButton());
    await undoRunsOut();
    const said = V4["v4.cards.linkedDigging"]!.replace("{card}", "Winter was left out");
    expect(notes()[0]!.textContent).toContain(said);
    expect(inGroup()).toEqual(["o:1", "o:2", "o:3"]);
    expect(field("TITLE")!.value).toBe("Mine");
    expect(find("[data-several-stopped]")!.textContent).toBe(said);
    expect(startButton()!.getAttribute("aria-disabled")).toBe("true");
    await click(startButton());
    await undoRunsOut();
    expect(lane.submit).toHaveBeenCalledTimes(1);
    expect(act_(row("o:2"), "out")!.getAttribute("aria-label")).toBe("Take out: Winter was left out");
    await click(act_(row("o:2"), "out"));
    expect(inGroup()).toEqual(["o:1", "o:3"]);
    expect(find("[data-several-stopped]")).toBeNull();
    expect(ticked()).toEqual(["o:1", "o:3"]);
    expect(startButton()!.getAttribute("aria-disabled")).toBeNull();
  });

  it("one of two linked cards was dug: it stays in the link, said, until it is taken out; the other is then a card of its own", async () => {
    answers({ "o:0": { ...DUG, takenCard: "o:1" } });
    lane.readPublicDebate = vi.fn(async () => withPathOf("o:1"));
    await mount();
    await tick("o:0");
    await link("o:0", "o:1");
    await click(startButton());
    await undoRunsOut();
    expect(find("[data-several-stopped='DUG']")!.textContent).toBe(V4["v4.cards.linkedDug"]!.replace("{card}", "Drivers were not asked"));
    expect(row("o:1").querySelector("[data-card-dug]")!.textContent).toBe(V4["v4.public.card.dug"]);
    await click(act_(row("o:1"), "out"));
    expect(find("[data-pick-row='o:1']")).toBeNull();
    expect(ticked()).toEqual(["o:0"]);
    // Read out as what it is: its tick went, it is no path of its own. Focus stays in the list, on the card that is left.
    expect(find("[data-several-cards] p.sr[role=status]")!.textContent).toBe("Unticked: Drivers were not asked. 1 path in all.");
    expect(row("o:0").contains(document.activeElement)).toBe(true);
    expect(find("[data-several-one]")).not.toBeNull();
  });

  it("of several digs, the note names the very card, not the first of its link; the others start", async () => {
    answers({ "o:0": { ...DIGGING, takenCard: "o:2" } });
    lane.readPublicDebate = vi.fn(async () => ({ ...page(), held_cards: ["o:2"] }));
    await mount();
    await tick("o:0", "o:3");
    await link("o:0", "o:2");
    await click(startButton());
    await undoRunsOut();
    expect(find("[data-several-taken]")!.textContent).toBe(`1 of 2 digs started. “${OBJECTIONS[2]}” did not: someone is already digging into it.`);
    expect(lane.submit).toHaveBeenCalledTimes(2);
    expect(inGroup()).toEqual(["o:0", "o:2"]);
  });

  it("refused while its words were being written: the page is read again and shows the card", async () => {
    lane.combine = vi.fn(async () => { throw new ContractHttpError("SERVER_FAILURE", 409, "refused", "PUBLIC_DIG_CARD_DIGGING", null, null, null, null, null, "o:2"); });
    lane.readPublicDebate = vi.fn(async () => ({ ...page(), held_cards: ["o:2"] }));
    await mount();
    await tick("o:0");
    await link("o:0", "o:2");
    await click(act_(group(), "write"));
    await arrive();
    expect(lane.readPublicDebate).toHaveBeenCalled();
    expect(find("[data-several-stopped]")!.textContent).toContain("“Winter was left out”");
  });
});

describe("the sign-in", () => {
  const ENDED = () => new ContractHttpError("SESSION_REQUIRED", 401, "ended");
  it("ended in the middle of several digs, and declined: the rest are not sent, are not asked for again, and stay ticked with their words", async () => {
    let n = 0;
    lane.submit = vi.fn(async () => {
      n += 1;
      if (n === 1) return started(1);
      lane.declinedAt = Date.now();
      return { kind: "REFUSED", message: V4["v4.undo.cancelled"], signInEnded: true };
    });
    await mount();
    await tick("o:0", "o:1", "o:3");
    await link("o:1", "o:2");
    await click(act_(group(), "write"));
    await type(field("TITLE")!, "Mine");
    await tick("w");
    await click(startButton());
    await undoRunsOut();
    // The single one went, the link was refused for its sign-in, and the last two were never sent.
    expect(sent().map((one) => one.places)).toEqual([["o:0"], ["o:1", "o:2"]]);
    expect(ticked()).toEqual(["o:1", "o:2", "o:3", "w"]);
    expect(field("TITLE")!.value).toBe("Mine");
  });

  it("ended when the words are asked for at the send: after the sign-in the same call goes once more, then the dig, once", async () => {
    lane.combine = vi.fn(async () => {
      if (lane.combine.mock.calls.length === 1) throw ENDED();
      return { source: "AI", title: AI_TITLE, question: AI_QUESTION, combine_ref: REF };
    });
    await mount();
    await tick("o:0");
    await link("o:0", "o:2");
    await click(startButton());
    await undoRunsOut();
    expect(lane.signIn).toHaveBeenCalledTimes(1);
    expect(lane.combine).toHaveBeenCalledTimes(2);
    expect(sent()).toHaveLength(1);
    expect(sent()[0]!.paths).toMatchObject([{ combine_ref: REF }]);
  });

  it("declined there: nothing is sent, and it is asked for once", async () => {
    lane.combine = vi.fn(async () => { throw ENDED(); });
    lane.signIn = vi.fn(async () => false);
    await mount();
    await tick("o:0", "o:3");
    await link("o:0", "o:2");
    await click(startButton());
    await undoRunsOut();
    expect(lane.signIn).toHaveBeenCalledTimes(1);
    expect(lane.submit).not.toHaveBeenCalled();
    expect(inGroup()).toEqual(["o:0", "o:2"]);
    expect(ticked()).toEqual(["o:0", "o:2", "o:3"]);
  });

  it("another person on the page opens it with nothing of the first one's list", async () => {
    await mount();
    await tick("o:0");
    await link("o:0", "o:2");
    await act(async () => root!.unmount());
    host!.remove();
    await mount();
    expect(ticked()).toEqual([]);
    expect(group()).toBeNull();
  });
});

describe("the tab goes to Google for the sign-in and comes back", () => {
  const leave = async (): Promise<void> => { await act(async () => root!.unmount()); host!.remove(); resetDigUndo(); resetPublicDigs(); };
  const REPORT = { call: "writePublicReport", args: [PUBLIC_REF] } as const;
  beforeEach(() => { window.history.replaceState(null, "", `/public/debate/${PUBLIC_REF}`); });

  it("the ticks, the link and its words are there again, with which of them are the person's; nothing is asked or sent", async () => {
    await mount();
    await tick("o:0", "o:3");
    await link("o:0", "o:1");
    await click(act_(group(), "write"));
    await type(field("QUESTION")!, "Ask the bus drivers first.");
    const trip = await toGoogleAndBack({ purpose: "REQUEST", request: REPORT, leave, load: mount });
    expect([trip.left, trip.after]).toEqual([true, null]);
    expect(inGroup()).toEqual(["o:0", "o:1"]);
    expect(ticked()).toEqual(["o:0", "o:1", "o:3"]);
    expect([field("TITLE")!.value, field("QUESTION")!.value]).toEqual([AI_TITLE, "Ask the bus drivers first."]);
    expect(wordsLostTo(() => undefined)).toEqual([]);
    expect(anyWordsInBoxes()).toBe(true);
    const lost = wordsLostTo(() => { act(() => root!.unmount()); });
    expect(lost).toEqual([{ of: "QUESTION", text: "Ask the bus drivers first." }]);
    await undoRunsOut();
    expect(lane.combine).toHaveBeenCalledTimes(1);
    expect(lane.submit).not.toHaveBeenCalled();
  });

  it("a dig of linked cards that waits cannot be pressed again by a page loaded anew: this one is not left", async () => {
    lane.submit = vi.fn(() => new Promise(() => undefined));
    await mount();
    await tick("o:0");
    await link("o:0", "o:1");
    await click(startButton());
    await undoRunsOut();
    expect(lane.submit).toHaveBeenCalledTimes(1);
    expect((await toGoogleAndBack({ purpose: "DIG", leave, load: mount })).left).toBe(false);
  });
});

describe("once the page is left", () => {
  const leave = async (): Promise<void> => { await act(async () => root!.unmount()); host!.remove(); };
  const MINE = "Ask the bus drivers first.";
  /** Two linked cards with an AI's words, the question of which the person wrote over, pressed. */
  const pressed = async (): Promise<void> => {
    await mount();
    await tick("o:0");
    await link("o:0", "o:1");
    await click(act_(group(), "write"));
    await type(field("QUESTION")!, MINE);
    await click(startButton());
  };

  it.each([
    ["a plain reason", { kind: "REFUSED", message: "Not now." }, "Not now."],
    ["a change of the page", DIGGING, V4["v4.public.refusal.cardDigging"]],
    ["a screen nobody saw", { kind: "STOPPED" }, V4["v4.public.dig.notStartedAway"]]
  ])("refused for %s: the note keeps what the person typed for the link, and not the title an AI wrote", async (_why, answer, message) => {
    answers({ "o:0": answer });
    await pressed();
    await leave();
    await undoRunsOut();
    expect(lane.submit).toHaveBeenCalledTimes(1);
    expect(readDigUndo()[0]!.result).toMatchObject({ kind: "REFUSED", message, typed: [{ of: "QUESTION", text: MINE }] });
  });

  it("a send that breaks off keeps them too; on the page the list has them, and the note does not repeat them", async () => {
    lane.submit = vi.fn(async () => { throw new Error("broken off"); });
    await pressed();
    await undoRunsOut();
    expect(readDigUndo()[0]!.result).toEqual({ kind: "REFUSED", message: V4["v4.dig.failed"] });
    expect(field("QUESTION")!.value).toBe(MINE);
    await click(startButton());
    await leave();
    await undoRunsOut();
    expect(lane.submit).toHaveBeenCalledTimes(2);
    expect(readDigUndo().at(-1)!.result).toMatchObject({ message: V4["v4.dig.failed"], typed: [{ of: "QUESTION", text: MINE }] });
  });

  it("the words an AI is writing for a pressed dig are waited for: it goes once, with the AI's sign, and the next to open the page finds nothing of it", async () => {
    let answer: (words: unknown) => void = () => undefined;
    let stopped = false;
    lane.combine = vi.fn((_ask: unknown, signal: AbortSignal) => new Promise((resolve) => { answer = resolve; signal.addEventListener("abort", () => { stopped = true; }); }));
    await mount();
    await tick("o:0");
    await link("o:0", "o:1");
    await click(startButton());
    await undoRunsOut();
    expect(lane.combine).toHaveBeenCalledTimes(1);
    await leave();
    expect(stopped).toBe(false);
    await act(async () => answer({ source: "AI", title: AI_TITLE, question: AI_QUESTION, combine_ref: REF }));
    await flush();
    expect(sent()).toMatchObject([{ places: ["o:0", "o:1"], paths: [{ title: AI_TITLE, combine_ref: REF }] }]);
    await mount();
    expect([ticked(), group()]).toEqual([[], null]);
  });
});

describe("beside the counting and the taking back of a waiting dig", () => {
  const idsAsked = (): (string | undefined)[] => lane.combine.mock.calls.map((call) => (call[0] as { context: { before_start_id?: string } }).context.before_start_id);
  const idsSent = (): (string | undefined)[] => lane.submit.mock.calls.map((call) => (call[6] as { beforeStartId?: string } | undefined)?.beforeStartId);

  it("the call for a link's words says the same id as the dig of those cards, each link its own; a single card says none", async () => {
    await mount();
    await tick("o:0", "o:2", "w");
    await link("o:0", "o:1");
    await link("o:2", "o:3");
    await click(act_(find("[data-pick-group]"), "write"));
    await click(startButton());
    await undoRunsOut();
    expect(lane.combine).toHaveBeenCalledTimes(2);
    const [first, second] = idsAsked();
    expect(first).toMatch(/^[0-9a-f-]{36}$/u);
    expect(second).toMatch(/^[0-9a-f-]{36}$/u);
    expect(second).not.toBe(first);
    expect(sent().map((one) => one.places)).toEqual([["o:0", "o:1"], ["o:2", "o:3"], ["w"]]);
    expect(idsSent()).toEqual([first, second, undefined]);
  });

  it.each([["w", "o:1"], ["o:1", "w"]])("linked %s first, then %s: the call and the dig say one id, whatever the order, and the AI's sign goes", async (card, other) => {
    await mount();
    await tick(card);
    await link(card, other);
    await click(act_(group(), "write"));
    await click(startButton());
    await undoRunsOut();
    expect(idsSent()).toEqual(idsAsked());
    expect((sent()[0]!.paths as { combine_ref?: string }[])[0]!.combine_ref).toBe(REF);
  });

  it("linked the other way round between the call and the dig: still that one id", async () => {
    await mount();
    await tick("w");
    await link("w", "o:1");
    await click(act_(group(), "write"));
    await click(act_(group(), "apart"));
    await link("o:1", "w");
    await click(startButton());
    await undoRunsOut();
    expect(lane.combine).toHaveBeenCalledTimes(1);
    expect(idsSent()).toEqual(idsAsked());
  });

  it("a refused dig tried again says the same id; once it has started, the next dig of these cards does not", async () => {
    answers({ "o:0": { kind: "REFUSED", message: "Not now." } });
    await mount();
    await tick("o:0");
    await link("o:0", "o:1");
    await click(act_(group(), "write"));
    await click(startButton());
    await undoRunsOut();
    lane.submit.mockImplementation(async () => started(1));
    await click(startButton());
    await undoRunsOut();
    const [id] = idsAsked();
    expect(idsSent()).toEqual([id, id]);
    await act(async () => { resetPublicDigs(); resetDigUndo(); });
    await tick("o:0");
    await link("o:0", "o:1");
    await click(startButton());
    await undoRunsOut();
    expect(lane.submit).toHaveBeenCalledTimes(3);
    expect(idsSent()[2]).not.toBe(id);
  });

  it("a dig of linked cards that waits in line is taken back: every card of it can be ticked again, the line that says so stands under the first", async () => {
    const back = new Set<string>();
    lane.cancelRun = vi.fn(async (runId: string) => { back.add(runId); return { state: "CANCELLED", question_kept: false }; });
    lane.readRun = vi.fn(async (runId: string) => back.has(runId)
      ? { state: "FAILED", terminal_reason: "RUN_SETUP_FAILED:CANCELLED_BY_PERSON", hold_until: null } : { state: "WAITING", terminal_reason: null, hold_until: null });
    await mount();
    await tick("o:0", "o:3");
    await link("o:0", "o:1");
    await click(startButton());
    await undoRunsOut();
    await arrive();
    expect([box("o:0"), box("o:1"), box("o:3")]).toEqual([null, null, null]);
    // The page was read while the dig still held its cards; read again, it no longer says so.
    lane.readPublicDebate = vi.fn(async () => page());
    await click(row("o:0").querySelector<HTMLElement>("[data-wait-cancel] button"));
    await arrive();
    expect(lane.cancelRun).toHaveBeenCalledTimes(1);
    expect(row("o:0").querySelector("[data-public-dig-taken-back]")!.textContent).toBe(V4["v4.undo.cancelled"]);
    expect(row("o:1").querySelector("[data-public-dig-with]")).toBeNull();
    expect([box("o:0"), box("o:1")]).not.toContain(null);
    expect(box("o:3")).toBeNull();
    await tick("o:1");
    await link("o:1", "o:0");
    expect(inGroup()).toEqual(["o:0", "o:1"]);
  });

  it("the page was read while that dig held its cards: it is read again, once, when the dig is taken back, and they can be ticked", async () => {
    const back = new Set<string>();
    lane.cancelRun = vi.fn(async (runId: string) => { back.add(runId); return { state: "CANCELLED", question_kept: false }; });
    lane.readRun = vi.fn(async (runId: string) => back.has(runId)
      ? { state: "FAILED", terminal_reason: "RUN_SETUP_FAILED:CANCELLED_BY_PERSON", hold_until: null } : { state: "WAITING", terminal_reason: null, hold_until: null });
    // Another dig of the press is refused, so the page is read again while the linked cards are held.
    answers({ "o:3": DIGGING });
    lane.readPublicDebate = vi.fn(async () => ({ ...page(), held_cards: back.size === 0 ? ["o:0", "o:1", "o:3"] : ["o:3"] }));
    await mount();
    await tick("o:0", "o:3");
    await link("o:0", "o:1");
    await click(startButton());
    await undoRunsOut();
    await arrive();
    expect(row("o:3").querySelector("[data-card-held]")).not.toBeNull();
    const reads = lane.readPublicDebate.mock.calls.length;
    await click(row("o:0").querySelector<HTMLElement>("[data-wait-cancel] button"));
    await arrive();
    expect(lane.readPublicDebate).toHaveBeenCalledTimes(reads + 1);
    expect([box("o:0"), box("o:1")]).not.toContain(null);
    expect(box("o:3")).toBeNull();
  });

  it("three linked cards whose dig started are all let go: nothing of the link stays on the list, and nothing stops the next press", async () => {
    await mount();
    await tick("o:0", "o:4");
    await link("o:0", "o:1");
    await click(act_(group(), "more"));
    await click(find("[data-pick-target='o:2']"));
    answers({ "o:4": { kind: "REFUSED", message: "Not now." } });
    await click(startButton());
    await undoRunsOut();
    expect(sent().map((one) => one.places)).toEqual([["o:0", "o:1", "o:2"], ["o:4"]]);
    expect(group()).toBeNull();
    expect(ticked()).toEqual(["o:4"]);
    expect(find("[data-several-stopped]")).toBeNull();
  });

  it("the words an AI was writing come during the Undo time: the dig goes with them, and no second call is made", async () => {
    let answer: (words: unknown) => void = () => undefined;
    lane.combine = vi.fn(() => new Promise((resolve) => { answer = resolve; }));
    await mount();
    await tick("o:0");
    await link("o:0", "o:1");
    await click(act_(group(), "write"));
    await click(startButton());
    await act(async () => answer({ source: "AI", title: AI_TITLE, question: AI_QUESTION, combine_ref: REF }));
    await flush();
    await undoRunsOut();
    expect(lane.combine).toHaveBeenCalledTimes(1);
    expect(sent()[0]!.paths).toEqual([{ title: AI_TITLE, question: AI_QUESTION, combine_ref: REF, members: [{ pick_no: 1 }, { pick_no: 2 }] }]);
  });
});

describe("the path linked cards added", () => {
  // As the server says it: how many always, and which cards only while the person's account is there.
  const joined = (contributor: string | null, count = 2): PublicDebate => {
    const debate = withPathOf("w");
    const cards = ["w", "o:1", "o:2"].slice(0, count);
    return PublicDebateSchema.parse({ ...debate, contributions: debate.contributions!.map((one) => (one.position_ref !== "added:w" ? one
      : { ...one, contributor, joined_count: count, ...(contributor === null ? {} : { joined_cards: cards }) })) });
  };
  it.each([["Gentle Finch", "Gentle Finch added this path on 4 November, by putting 2 cards together"],
    [null, "A contributor added this path on 4 November, by putting 2 cards together"]] as const)("says from how many cards it was made (%s)", async (name, words) => {
    await mount(joined(name));
    await click(find("[data-row='path:added:w'] button") ?? find("[data-row='path:added:w']"));
    expect(host!.textContent).toContain(words);
    expect(host!.textContent).not.toContain("by digging into what would change the answer");
  });

  it("a server that names the cards and says no count: as many as it names", async () => {
    const debate = joined("Gentle Finch", 3);
    await mount({ ...debate, contributions: debate.contributions!.map(({ joined_count: _count, ...one }) => one) } as PublicDebate);
    await click(find("[data-row='path:added:w'] button") ?? find("[data-row='path:added:w']"));
    expect(host!.textContent).toContain("Gentle Finch added this path on 4 November, by putting 3 cards together");
  });

  // A read of a server that keeps no count: once an account is gone it no longer knows which cards that person joined.
  it.each([["not said", undefined], ["none", []], ["one", ["w"]]] as const)("its author is gone and the count is %s: the line of any path whose author is gone, with no count", async (_name, cards) => {
    const debate = joined(null);
    await mount({ ...debate, contributions: debate.contributions!.map(({ joined_cards: _cards, joined_count: _count, ...one }) => (cards === undefined || one.position_ref !== "added:w" ? one : { ...one, joined_cards: [...cards] })) } as PublicDebate);
    await click(find("[data-row='path:added:w'] button") ?? find("[data-row='path:added:w']"));
    expect(host!.textContent).toContain("A contributor added this path on 4 November, by digging into what would change the answer");
    expect(host!.textContent).not.toMatch(/cards together|undefined|\{count\}/u);
  });

  it("a later dig on that path does not say it added it from its own cards", async () => {
    const debate = withPathOf("w");
    const first = debate.contributions!.at(-1)!;
    const { added_path: _added, ...later } = first;
    await mount({ ...debate, contributions: [...debate.contributions!, { ...later, contributor: "Quiet Heron", update_ref: "f2000000-0000-4000-8000-0000000000a3", joined_cards: ["w", "o:1", "o:2"] }] } as PublicDebate);
    expect(host!.textContent).not.toContain("cards together");
  });
});
