// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError, PublicDebateSchema, type PublicDebate } from "@debateai/contract";
import publicEnglish from "../../apps/ui/messages/en/public.json" with { type: "json" };
import homeEnglish from "../../apps/ui/messages/en/home.json" with { type: "json" };
import chromeEnglish from "../../apps/ui/messages/en/chrome.json" with { type: "json" };
import v4English from "../../apps/ui/messages/en/v4.json" with { type: "json" };
import { liveLineFetch, LiveLineStandIn } from "../../tools/v4-mock-api/live-line.js";

/*
 * An open public debate follows what other people change, by itself: the tab's line says that something changed, and the page reads itself
 * again. Never under a person who writes; never losing their words; and its parts for a signed-in person end with their session. The line
 * and the page are the real ones; the stand-in for the server is the engine's own.
 */
const lane = vi.hoisted(() => ({
  readPublicDebate: vi.fn(),
  readSession: vi.fn(),
  readOwnPublicDebate: vi.fn(),
  submit: vi.fn(),
  combine: vi.fn(),
  refresh: vi.fn(),
  /** Every read made with the person's session, by name. */
  own: [] as string[],
  /** The page was loaded anew for another person. */
  loadAnew: vi.fn(async () => undefined)
}));
const client = vi.hoisted(() => {
  const withSession = (name: string, answer: () => Promise<unknown>) => () => { lane.own.push(name); return answer(); };
  return {
    readPublicDebate: (...args: unknown[]) => lane.readPublicDebate(...args),
    readSession: withSession("readSession", () => lane.readSession()),
    readOwnPublicDebate: withSession("readOwnPublicDebate", () => lane.readOwnPublicDebate()),
    readRun: withSession("readRun", async () => ({ state: "RUNNING", hold_until: null })),
    readRunAnswer: withSession("readRunAnswer", async () => { throw new Error("not settled"); }),
    readRunVisibility: withSession("readRunVisibility", async () => { throw new Error("not read"); }),
    readAnswerIndex: withSession("readAnswerIndex", async () => { throw new Error("not read"); }),
    digBrief: async () => ({ source: "NONE" }),
    startPathCombine: () => lane.combine(),
    readReadingLevel: async () => ({ reading_level: "plain" }),
    saveReadingLevel: async () => ({ reading_level: "plain" })
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: () => lane.refresh() }) }));
vi.mock("@/components/support/SupportWidget", () => ({ SupportWidget: () => null }));
vi.mock("@/lib/contractClient", async (original) => ({ ...await original<Record<string, unknown>>(), contractClient: client, validateSession: () => namesWho(() => client.readSession()) }));
vi.mock("@/lib/loadPageAnew", () => ({ loadPageForAnotherPerson: () => lane.loadAnew() }));
vi.mock("@/lib/v4/useV4Ask", () => ({
  useV4Ask: () => ({ planTier: "premium", room: null, submit: (...args: unknown[]) => lane.submit(...args), submitting: false, dialogs: "A dialog about the path.",
    flagsCrisis: () => false, ensureConsent: async () => true, offerCrisisHelp: () => false })
}));

import { PublicDebatePageClient } from "../../apps/ui/app/public/debate/[id]/PublicDebatePageClient.js";
import { UnderReviewNote } from "../../apps/ui/app/public/debate/[id]/UnderReviewNote.js";
import { DocumentTitle } from "../../apps/ui/components/DocumentTitle.js";
import { announceSessionChange, installSessionChangeReceiver } from "../../apps/ui/components/support/sessionChange.js";
import { HIDDEN_CLOSE_MS, LINGER_MS, LOOK_EVERY_MS, RETURN_LONGEST_MS, SETTLE_MS, SILENT_DEAD_MS, TELL_GAP_MS } from "../../apps/ui/lib/v4/liveLine.js";
import { addDig, addRefusedDig, DIG_UNDO_MS, readDigUndo, resetDigUndo } from "../../apps/ui/lib/v4/digUndo.js";
import { resetKeptPages } from "../../apps/ui/lib/v4/keptPage.js";
import { publicDigRound, rememberPublicDig, resetPublicDigs } from "../../apps/ui/lib/v4/publicDig.js";
import * as readingPlace from "../../apps/ui/lib/v4/readingPlace.js";
import { SESSION_ANSWER_LATE_MS } from "../../apps/ui/lib/v4/sessionDoubt.js";
import { STILL_HERE_MS } from "../../apps/ui/lib/v4/useOncePersonActs.js";
import { PUBLIC_REF, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";
import { END_GAME_SCENES } from "../../tools/v4-mock-api/seed.js";
import { correctedGame } from "../support/end-game-corrected.js";
import { resetDigKept } from "../../apps/ui/lib/v4/digKept.js";
import { fetchWithSession, loadedAt, namesWho } from "../support/page-door.js";
import { freshTab } from "../support/v4-tab-kept.js";
import { publicReadsDebate } from "../support/publicPageReadsFixture.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const V4 = v4English as Record<string, string>;
const page = (question?: string): PublicDebate => {
  const seeded = PublicDebateSchema.parse(structuredClone(seedPublicDebates().find((debate) => debate.public_ref === PUBLIC_REF)!));
  return question === undefined ? seeded : { ...seeded, question };
};
const NEW = "Should cities make public transport free everywhere?";
const NEWER = "Should every town make public transport free?";
const PATH = "path:p-fares";
/** The words an AI joins two linked cards in. */
const JOINED = { source: "AI", title: "Towns and drivers", question: "Do small towns and drivers change it?", combine_ref: "cmb.sig" };
const TYPED = "Rural towns differ.";
const WAITS = "This debate has changed. The new version appears when you finish here.";
const SESSION = (letter: string): string => `__Host-debateai-csrf=${letter.repeat(43)}`;
const gone = (status: number, code: string): ContractHttpError => new ContractHttpError("NOT_FOUND", status, "x", code);

let server: LiveLineStandIn;
let root: Root | null = null;
let host: HTMLDivElement;
let visibility: DocumentVisibilityState = "visible";
/** The browser's one readable session cookie; "" for none. */
let cookie = "";
let serverHolds: PublicDebate;

const pass = async (ms: number): Promise<void> => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const flush = async (): Promise<void> => { for (let i = 0; i < 6; i += 1) await pass(0); };
async function mount(token = server.publicToken(PUBLIC_REF), drawn = page()): Promise<void> {
  loadedAt(`/public/debate/${PUBLIC_REF}`);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root!.render(<PublicDebatePageClient debate={drawn} liveToken={token} locale="en" storyLocale="en" storyCatalog={publicEnglish}
    publicCatalog={publicEnglish} homeCatalog={homeEnglish} chromeCatalog={chromeEnglish} v4Catalog={V4} newDebateCatalog={{}} />));
  await pass(SETTLE_MS);
  await flush();
}
/** Somebody else's change reaches the page: the server holds a new version, and says so on the line. */
async function changed(next: PublicDebate = page(NEW)): Promise<void> {
  serverHolds = next;
  server.change("PAGE", PUBLIC_REF);
  await flush();
}
/** The page is loaded anew: nothing of the open one is left, and the server draws the page as it is now. */
async function loadedAnew(): Promise<void> {
  await act(async () => root!.unmount());
  host.remove();
  await mount(server.publicToken(PUBLIC_REF), serverHolds);
}
const click = async (target: Element | null): Promise<void> => { await act(async () => { (target as HTMLElement).click(); }); await flush(); };
const title = (): string => host.querySelector("h1")?.textContent ?? "";
const line = (): HTMLElement | null => host.querySelector("[data-page-changed]");
const box = (): HTMLElement | null => host.querySelector("[data-public-dig]");
const view = (): HTMLTextAreaElement => host.querySelector<HTMLTextAreaElement>("[data-public-dig] textarea[aria-describedby$='-public']")!;
const kept = (): string[] => [...host.querySelectorAll<HTMLTextAreaElement>("[data-words-kept] textarea")].map((field) => field.value);
async function write(field: HTMLInputElement | HTMLTextAreaElement, value: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field) as object, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function openBox(): Promise<void> {
  await click(host.querySelector(`[data-row="${PATH}"], [data-row^="${PATH}@"]`));
  await click(host.querySelector("[data-public-panel] [data-public-dig-open]"));
}
const card = (): Element | null => host.querySelector(`[data-row="${PATH}"], [data-row^="${PATH}@"]`);
const startDig = async (): Promise<void> => { await click(host.querySelector("[data-public-dig] .cta")); };
/** All that can be read on the page: its text, what its notes read out, and what stands in its fields. */
const onScreen = (): string => [document.body.textContent, ...[...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")].map((field) => field.value)].join("\n");
/** The path's own line, as every part of the page is given it. */
const LINE = "Free fares for everyone: partly held";
const withLine = (line: string): PublicDebate => JSON.parse(JSON.stringify(page(NEW)).replaceAll(LINE, line)) as PublicDebate;
const leaves = async (why: "UNDER_REVIEW" | "NOT_PUBLIC" = "UNDER_REVIEW"): Promise<void> => {
  lane.readPublicDebate.mockImplementation(async () => { throw why === "UNDER_REVIEW" ? gone(410, "DEBATE_UNDER_REVIEW") : gone(404, "DEBATE_NOT_FOUND"); });
  server.change("PAGE", PUBLIC_REF);
  await flush();
  await pass(TELL_GAP_MS);
};
const ownDig = (first: string) => ({ childRunId: "r-1", publicRef: PUBLIC_REF, pathRef: "p-fares", digRef: null, startedAt: new Date().toISOString(), notJoined: false,
  before: LINE, first, firstIsAi: false } as const);
const see = async (state: DocumentVisibilityState): Promise<void> => {
  visibility = state;
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  await flush();
};
const signIn = (letter: string, account: string): void => {
  cookie = SESSION(letter);
  lane.readSession.mockImplementation(async () => ({ asker_id: account }));
};
const signOutElsewhere = (): void => {
  cookie = "";
  lane.readSession.mockImplementation(async () => { throw new ContractHttpError("SESSION_REQUIRED", 401, "x", "SESSION_REQUIRED"); });
};

beforeEach(() => {
  vi.useFakeTimers();
  server = new LiveLineStandIn();
  visibility = "visible";
  cookie = "";
  window.history.replaceState(null, "", "/");
  serverHolds = page();
  resetDigUndo();
  resetPublicDigs();
  resetKeptPages();
  resetDigKept();
  freshTab();
  lane.refresh.mockReset();
  lane.own = [];
  lane.readPublicDebate.mockReset().mockImplementation(async () => structuredClone(serverHolds));
  lane.readOwnPublicDebate.mockReset().mockImplementation(async () => ({ run_id: null }));
  lane.submit.mockReset();
  lane.combine.mockReset().mockImplementation(async () => JOINED);
  signOutElsewhere();
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  vi.spyOn(document, "cookie", "get").mockImplementation(() => cookie);
  vi.spyOn(document, "cookie", "set").mockImplementation(() => { cookie = ""; });
  vi.stubGlobal("fetch", fetchWithSession(liveLineFetch(server, () => cookie !== ""), () => lane.readSession()));
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  await vi.advanceTimersByTimeAsync(LINGER_MS + SETTLE_MS);
  expect(server.openLines).toBe(0);
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("a change somebody else made", () => {
  it("is on the open page by itself, over one line that starts from the token the page was served with", async () => {
    const token = server.publicToken(PUBLIC_REF);
    await mount();
    expect(server.asked.map(({ path, lastEventId }) => [path, lastEventId])).toEqual([[`/v1/public/debates/${PUBLIC_REF}/live`, token]]);
    expect(lane.readPublicDebate).not.toHaveBeenCalled();
    await changed();
    expect(title()).toBe(NEW);
    expect(line()).toBeNull();
    await pass(TELL_GAP_MS);
    await changed(page(NEWER));
    expect(title()).toBe(NEWER);
    expect(server.asked).toHaveLength(1);
  });

  it("made while the page was on its way is not missed", async () => {
    const token = server.publicToken(PUBLIC_REF);
    server.change("PAGE", PUBLIC_REF);
    serverHolds = page(NEW);
    await mount(token);
    expect(title()).toBe(NEW);
  });

  it("that leaves the page reading the same costs one quiet read, and nothing is drawn or said", async () => {
    await mount();
    const before = host.innerHTML;
    const drawnAgain = vi.fn();
    const watcher = new MutationObserver(drawnAgain);
    watcher.observe(host, { childList: true, subtree: true, characterData: true, attributes: true });
    await changed(page());
    await pass(TELL_GAP_MS);
    watcher.disconnect();
    expect(lane.readPublicDebate).toHaveBeenCalledOnce();
    expect(drawnAgain).not.toHaveBeenCalled();
    expect(host.innerHTML).toBe(before);
  });
});

describe("under a person who writes", () => {
  beforeEach(() => signIn("a", "ana"));

  it("their box, their words and their cursor stay; one quiet line says it, and the new version comes by itself once the box is closed", async () => {
    await mount();
    await openBox();
    const field = view();
    await write(field, TYPED);
    field.focus();
    await changed();
    expect(title()).not.toBe(NEW);
    expect(view()).toBe(field);
    expect(field.value).toBe(TYPED);
    expect(document.activeElement).toBe(field);
    expect(line()!.querySelector(".mp-sToastText")!.textContent).toBe(WAITS);
    expect(line()!.querySelector("[role=status]")!.textContent).toBe(WAITS);
    await pass(TELL_GAP_MS);
    await changed(page(NEWER));
    expect(view().value).toBe(TYPED);
    await click([...box()!.querySelectorAll("button")].find((button) => button.textContent === V4["v4.ask.cancel"] || button.textContent === V4["v4.public.flag.cancel"])!);
    await flush();
    expect(title()).toBe(NEWER);
    expect(line()).toBeNull();
    expect(kept()).toEqual([]);
    // Closed, not lost: the box opened again still has them.
    await click(host.querySelector("[data-public-panel] [data-public-dig-open]"));
    expect(view().value).toBe(TYPED);
  });

  it("a place opened twice before: the change later does not take the cursor out of their words", async () => {
    await mount();
    await click(card());
    await openBox();
    await write(view(), TYPED);
    view().focus();
    await changed();
    expect(line()).not.toBeNull();
    expect(document.activeElement).toBe(view());
  });

  it("\"Show now\" draws it under the open box: the words stay in it, and the cursor goes back to them", async () => {
    await mount();
    await openBox();
    await write(view(), TYPED);
    view().focus();
    await changed();
    const button = line()!.querySelector<HTMLButtonElement>("[data-page-show-now]")!;
    expect(button.textContent).toBe("Show now");
    button.focus();
    await click(button);
    expect(title()).toBe(NEW);
    expect(line()).toBeNull();
    expect(view().value).toBe(TYPED);
    expect(document.activeElement).toBe(view());
  });

  it.each([
    ["the keyboard, past other buttons", (button: HTMLElement) => { host.querySelector<HTMLElement>("[data-public-report]")!.focus(); button.focus(); }],
    ["a press that gives the button no focus", () => { (document.activeElement as HTMLElement).blur(); }]
  ])("\"Show now\" by %s: the cursor goes back to the text field", async (_how, reach) => {
    await mount();
    await openBox();
    await write(view(), TYPED);
    view().focus();
    await changed();
    const button = line()!.querySelector<HTMLButtonElement>("[data-page-show-now]")!;
    act(() => reach(button));
    await click(button);
    expect(title()).toBe(NEW);
    expect(document.activeElement).toBe(view());
  });

  it("\"Show now\" with the cursor in no field: it goes to the one that holds their words", async () => {
    await mount();
    await openBox();
    await write(view(), TYPED);
    view().focus();
    act(() => view().blur());
    await changed();
    await click(line()!.querySelector("[data-page-show-now]"));
    expect(document.activeElement).toBe(view());
  });

  it("the reading place is kept as news is drawn, and not touched when nothing is", async () => {
    signOutElsewhere();
    const scrolled = vi.spyOn(window, "scrollBy").mockImplementation(() => undefined);
    const rects = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const top = this.tagName === "H1" && this.textContent === NEW ? 140 : 100;
      return { x: 0, y: top, top, left: 0, right: 300, bottom: top + 20, width: 300, height: 20, toJSON: () => ({}) } as DOMRect;
    });
    await mount();
    const kept = vi.spyOn(readingPlace, "keepReadingPlace");
    await changed();
    expect(title()).toBe(NEW);
    expect(kept).toHaveBeenCalledOnce();
    rects.mockRestore();
    scrolled.mockRestore();
  });

  it("text they selected on the page holds the new version until it is let go", async () => {
    await mount();
    const selects = (inside: Element): void => {
      const range = document.createRange();
      range.selectNodeContents(inside);
      document.getSelection()!.removeAllRanges();
      document.getSelection()!.addRange(range);
    };
    act(() => selects(host.querySelector("h1")!));
    await changed();
    expect(title()).not.toBe(NEW);
    act(() => { document.getSelection()!.removeAllRanges(); document.dispatchEvent(new Event("selectionchange")); });
    await pass(1);
    expect(title()).toBe(NEW);
  });

  it("a refused press that finds a new version, held by words elsewhere on the page, says so on the same line", async () => {
    await mount();
    await openBox();
    await write(view(), TYPED);
    await click(host.querySelector("[data-public-report]"));
    await write(host.querySelector<HTMLTextAreaElement>("textarea[name=claim]")!, "This is wrong.");
    lane.submit.mockImplementation(async () => ({ kind: "REFUSED", message: "No.", pageChanged: { cause: "PUBLIC_DIG_POINT_CHANGED" } }));
    serverHolds = page(NEW);
    await startDig();
    await pass(DIG_UNDO_MS + 1);
    expect(title()).not.toBe(NEW);
    expect(line()).not.toBeNull();
  });

  it("the site's note of a dig stands beside the line, its Undo in reach", async () => {
    await mount();
    await openBox();
    await write(view(), TYPED);
    await startDig();
    await changed();
    expect(line()).not.toBeNull();
    expect(host.querySelector(".pd-notes .m4Undo")!.textContent).toContain(V4["v4.dig.undo"]);
  });

  it("\"Show now\" when their place is no longer in the debate: the words are on the page to copy", async () => {
    await mount();
    await openBox();
    await write(view(), TYPED);
    const without = page(NEW);
    const { stalePageOf } = await import("../../tools/v4-mock-api/stale-page.js");
    await changed(stalePageOf(without, "PLACE_GONE", { public_ref: PUBLIC_REF, places: [PATH] }) as PublicDebate);
    await click(line()!.querySelector("[data-page-show-now]"));
    expect(title()).toBe(NEW);
    expect(box()).toBeNull();
    expect(kept()).toEqual([TYPED]);
  });

  it("the report form is held too, and its words are in it after the new version came", async () => {
    await mount();
    await click(host.querySelector("[data-public-report]"));
    await write(host.querySelector<HTMLTextAreaElement>("textarea[name=claim]")!, "This is wrong.");
    await changed();
    expect(title()).not.toBe(NEW);
    expect(host.querySelector<HTMLTextAreaElement>("textarea[name=claim]")!.value).toBe("This is wrong.");
    await click([...host.querySelectorAll("[data-public-flag-form] button")].find((button) => button.textContent === V4["v4.public.flag.cancel"])!);
    expect(title()).toBe(NEW);
    await click(host.querySelector("[data-public-report]"));
    expect(host.querySelector<HTMLTextAreaElement>("textarea[name=claim]")!.value).toBe("This is wrong.");
  });
});

describe("words in a box whose dig was refused once", () => {
  beforeEach(async () => {
    signIn("a", "ana");
    lane.submit.mockImplementation(async () => ({ kind: "REFUSED", message: "No.", pageChanged: { cause: "PUBLIC_DIG_POINT_CHANGED" } }));
    await mount();
    await openBox();
    await write(view(), TYPED);
    await startDig();
    await pass(DIG_UNDO_MS + 1);
    expect(lane.submit).toHaveBeenCalledOnce();
    // The box says why, and still has them.
    expect(box()!.querySelector(".err, [role=alert]")).not.toBeNull();
    expect(view().value).toBe(TYPED);
    expect(kept()).toEqual([]);
  });

  it("a sign-out then takes the box away: they are on the page to copy", async () => {
    signOutElsewhere();
    await see("visible");
    expect(box()).toBeNull();
    expect(kept()).toEqual([TYPED]);
  });

  it("\"Show now\" then finds their place gone: they are on the page to copy", async () => {
    await pass(TELL_GAP_MS);
    const { stalePageOf } = await import("../../tools/v4-mock-api/stale-page.js");
    await changed(stalePageOf(page(NEW), "PLACE_GONE", { public_ref: PUBLIC_REF, places: [PATH] }) as PublicDebate);
    await pass(TELL_GAP_MS);
    await click(line()!.querySelector("[data-page-show-now]"));
    expect(box()).toBeNull();
    expect(kept()).toEqual([TYPED]);
  });

  it("the debate then goes: they are on the page to copy", async () => {
    await leaves();
    expect(kept()).toEqual([TYPED]);
  });
});

describe("nothing of a debate that is gone stays on the page", () => {
  beforeEach(() => signIn("a", "ana"));
  const where = (): HTMLInputElement => host.querySelector<HTMLInputElement>("[data-public-panel] input[name=where]")!;
  const openReport = async (): Promise<void> => click(host.querySelector("[data-public-panel] [data-public-flag] button, [data-public-panel] [data-public-flag-open]"));

  it.each(["UNDER_REVIEW", "NOT_PUBLIC"] as const)("the person typed nothing, and a dig had changed the open path's line (%s)", async (why) => {
    await mount();
    await click(card());
    await changed(withLine("Free fares in towns: held up"));
    expect(onScreen()).toContain("Free fares in towns: held up");
    await leaves(why);
    expect(kept()).toEqual([]);
    expect(onScreen()).not.toContain("Free fares");
    expect(onScreen()).not.toContain("A dialog about the path.");
  });

  it("nor is the line handed over at a sign-out, and the report names the line as it is now", async () => {
    await mount();
    await click(card());
    await changed(withLine("Free fares in towns: held up"));
    await openReport();
    expect(where().value).toBe("Free fares in towns");
    signOutElsewhere();
    await see("visible");
    expect(kept()).toEqual([]);
  });

  it("of the report's own line with words put into it, only the words the person typed are left", async () => {
    await mount();
    await click(card());
    await openReport();
    const filled = where().value;
    expect(filled).toBe("Free fares for everyone");
    await write(where(), `${filled} The second half`);
    await leaves();
    expect(kept()).toEqual(["The second half"]);
    expect(onScreen()).not.toContain("Free fares");
  });

  it("the same words, kept whole at a sign-out before that, lose the debate's part when it goes", async () => {
    await mount();
    await click(card());
    await openReport();
    const filled = where().value;
    await write(where(), `${filled} The second half`);
    signOutElsewhere();
    await see("visible");
    expect(kept()).toEqual([`${filled} The second half`]);
    await leaves();
    expect(kept()).toEqual(["The second half"]);
    expect(onScreen()).not.toContain("Free fares");
  });

  it("nor of a dig's question the person only added to", async () => {
    await mount();
    await openBox();
    const question = box()!.querySelector<HTMLTextAreaElement>("[data-dig-brief-edit]")!;
    expect(question.value).toContain("Free fares");
    await write(question, `${question.value} And in villages?`);
    await leaves();
    expect(kept()).toEqual(["And in villages?"]);
    expect(onScreen()).not.toContain("Free fares");
  });

  it("a dig in its Undo seconds is not sent, and its note says so without naming anything", async () => {
    await mount();
    await openBox();
    await write(view(), TYPED);
    await startDig();
    expect(onScreen()).toContain("Digging into");
    await leaves();
    await pass(2 * DIG_UNDO_MS);
    expect(lane.submit).not.toHaveBeenCalled();
    expect(host.querySelector(".pd-notes")!.textContent).toContain(V4["v4.undo.cancelled"]);
    expect(kept()).toEqual([TYPED]);
    expect(onScreen()).not.toContain("Free fares");
    expect(onScreen()).not.toContain("Digging into");
  });

  it("nor in what the note of several digs read out", async () => {
    serverHolds = page();
    serverHolds = { ...serverHolds, answer: { ...serverHolds.answer, residual_objections: ["Small towns were barely studied.", "Drivers were not asked."] } };
    await mount();
    await changed(serverHolds);
    await click(host.querySelector("[data-several-box='o:0']"));
    await click(host.querySelector("[data-several-box='o:1']"));
    lane.submit.mockImplementation(() => new Promise(() => undefined));
    await click(host.querySelector("[data-several-start]"));
    expect(host.querySelector(".pd-notes [role=status]")!.textContent).toContain("Small towns");
    await pass(DIG_UNDO_MS + 1);
    expect(lane.submit).toHaveBeenCalledOnce();
    await leaves();
    expect(host.querySelector(".pd-notes .m4Undo")).not.toBeNull();
    expect(onScreen()).not.toContain("Small towns");
    expect(onScreen()).not.toContain("Drivers were");
  });

  it("a dig whose request was out is refused as the server says, and names nothing", async () => {
    await mount();
    await openBox();
    const question = box()!.querySelector<HTMLTextAreaElement>("[data-dig-brief-edit]")!;
    await write(question, `${question.value} And in villages?`);
    let answer: (outcome: unknown) => void = () => undefined;
    lane.submit.mockImplementation(() => new Promise((done) => { answer = done; }));
    await startDig();
    await pass(DIG_UNDO_MS + 1);
    expect(lane.submit).toHaveBeenCalledOnce();
    await leaves();
    expect(onScreen()).not.toContain("Free fares");
    await act(async () => { answer({ kind: "REFUSED", message: "No.", pageChanged: { cause: "PUBLIC_DIG_UNDER_REVIEW" } }); });
    await flush();
    expect(onScreen()).not.toContain("Free fares");
    expect(onScreen()).toContain("And in villages?");
    expect(JSON.stringify(readDigUndo())).not.toContain("Free fares");
  });

  it("nor of a dig that started on it, even one whose answer comes later", async () => {
    await mount();
    await click(card());
    const sentIn = publicDigRound();
    await act(async () => rememberPublicDig(ownDig("Ana's own")));
    await leaves();
    await act(async () => rememberPublicDig({ ...ownDig("Ana's late one"), childRunId: "r-2" }, sentIn));
    lane.readPublicDebate.mockImplementation(async () => page(NEW));
    server.change("PAGE", PUBLIC_REF);
    await flush();
    await pass(TELL_GAP_MS);
    expect(title()).toBe(NEW);
    await click(card());
    expect(host.querySelector("[data-public-dig-open]")).not.toBeNull();
    expect(onScreen()).not.toContain("Ana's");
  });
});

describe("a debate that comes back after its review", () => {
  it("is on the open page by itself, and followed as before", async () => {
    await mount();
    await leaves();
    expect(host.textContent).toContain(V4["v4.public.underReview"]);
    lane.readPublicDebate.mockImplementation(async () => structuredClone(serverHolds));
    await changed();
    await pass(TELL_GAP_MS);
    expect(title()).toBe(NEW);
    expect(host.textContent).not.toContain(V4["v4.public.underReview"]);
    // A dig there is offered and named again.
    await changed(page(NEWER));
    await pass(TELL_GAP_MS);
    expect(title()).toBe(NEWER);
    signIn("a", "ana");
    await see("visible");
    await openBox();
    await write(view(), TYPED);
    await startDig();
    expect(onScreen()).toContain("Digging into");
  });

  it("does not wait for words the person writes elsewhere on the site's page, such as to the Help", async () => {
    await mount();
    await leaves();
    const help = document.body.appendChild(document.createElement("textarea"));
    help.value = "Why is it gone?";
    help.focus();
    lane.readPublicDebate.mockImplementation(async () => structuredClone(serverHolds));
    await changed();
    expect(title()).toBe(NEW);
    expect(document.activeElement).toBe(help);
    expect(help.value).toBe("Why is it gone?");
    help.remove();
  });

  it("one that stays under review stays away: a change costs one read and shows nothing of it, and it comes once the review is over", async () => {
    await mount();
    await leaves();
    const reads = lane.readPublicDebate.mock.calls.length;
    for (let change = 1; change <= 2; change += 1) {
      server.change("PAGE", PUBLIC_REF);
      await flush();
      await pass(TELL_GAP_MS);
      expect(lane.readPublicDebate).toHaveBeenCalledTimes(reads + change);
      expect(host.textContent).toContain(V4["v4.public.underReview"]);
      expect(onScreen()).not.toContain(page().question);
    }
    await pass(5 * LOOK_EVERY_MS);
    expect(lane.readPublicDebate).toHaveBeenCalledTimes(reads + 2);
    expect(server.openLines).toBe(1);
    lane.readPublicDebate.mockImplementation(async () => structuredClone(serverHolds));
    await changed();
    expect(title()).toBe(NEW);
  });

  it("one made private after its review goes for good, and is not listened to", async () => {
    await mount();
    await leaves();
    await leaves("NOT_PUBLIC");
    expect(host.textContent).toContain(V4["v4.public.refusal.notPublic"]);
    await pass(LINGER_MS + SETTLE_MS);
    expect(server.openLines).toBe(0);
  });

  it("one that was made private is not listened to", async () => {
    await mount();
    await leaves("NOT_PUBLIC");
    await pass(LINGER_MS + SETTLE_MS);
    expect(server.openLines).toBe(0);
  });
});

describe("a page the router kept, on the screen again by Back", () => {
  let drawn: PublicDebate;
  let token: string | null;
  beforeEach(() => {
    drawn = page();
    token = server.publicToken(PUBLIC_REF);
  });
  const leave = async (): Promise<void> => {
    await act(async () => root!.unmount());
    host.remove();
  };
  /** What a person sees of the page: nothing that is hidden. */
  const seen = (): string => (host.querySelector<HTMLElement>("[style*='visibility: hidden'], [style*='display: none']") === null ? onScreen() : "");
  /** The page is on the screen before anything it asks for has answered. */
  const back = async (answer?: Promise<PublicDebate>): Promise<void> => {
    if (answer !== undefined) lane.readPublicDebate.mockImplementation(() => answer);
    await mount(token, drawn);
  };
  const waiting = (): Readonly<{ answer: Promise<PublicDebate>; says: (debate: PublicDebate) => Promise<void>; fails: (why: unknown) => Promise<void> }> => {
    const { promise, resolve, reject } = Promise.withResolvers<PublicDebate>();
    return { answer: promise, says: async (debate) => { resolve(debate); await flush(); }, fails: async (why) => { reject(why); await flush(); } };
  };
  const outline = (): Element | null => host.querySelector("[data-public-loading]");
  const note = (): string | null => host.querySelector("[data-public-note]")?.getAttribute("data-public-note") ?? null;

  it.each([["UNDER_REVIEW", "under-review"], ["NOT_PUBLIC", "no-longer-public"]] as const)("a debate it had seen go (%s) is gone from the first moment, and read once", async (why, kind) => {
    await mount(token, drawn);
    await leaves(why);
    await leave();
    const reads = lane.readPublicDebate.mock.calls.length;
    const read = waiting();
    await back(read.answer);
    expect(note()).toBe(kind);
    expect(onScreen()).not.toContain(drawn.question);
    expect(lane.readPublicDebate).toHaveBeenCalledTimes(reads + 1);
    await read.fails(why === "UNDER_REVIEW" ? gone(410, "DEBATE_UNDER_REVIEW") : gone(404, "DEBATE_NOT_FOUND"));
    expect(note()).toBe(kind);
    expect(onScreen()).not.toContain(drawn.question);
  });

  it("the same while there is no line, which would have told the page a minute later", async () => {
    await mount(token, drawn);
    await leaves();
    server.mode = "OLD";
    server.closeAll();
    await pass(RETURN_LONGEST_MS);
    await leave();
    await back();
    expect(note()).toBe("under-review");
    expect(onScreen()).not.toContain(drawn.question);
  });

  it("a review that ended meanwhile: the debate is back with that one read, and is then remembered as there", async () => {
    await mount(token, drawn);
    await leaves();
    await leave();
    await back(Promise.resolve(page(NEW)));
    expect(title()).toBe(NEW);
    await leave();
    const read = waiting();
    await back(read.answer);
    expect(note()).toBeNull();
    expect(outline()).not.toBeNull();
    await read.says(page(NEW));
    expect(seen()).toContain(NEW);
  });

  it("a debate hidden while the person was elsewhere: nothing of it is seen before the read says so", async () => {
    await mount(token, drawn);
    expect(seen()).toContain(drawn.question);
    await leave();
    const read = waiting();
    await back(read.answer);
    expect(seen()).toBe("");
    expect(outline()).not.toBeNull();
    await read.fails(gone(410, "DEBATE_UNDER_REVIEW"));
    expect(note()).toBe("under-review");
    expect(seen()).toContain(V4["v4.public.underReview"]);
    expect(onScreen()).not.toContain(drawn.question);
    expect(outline()).toBeNull();
  });

  describe("the tab's title", () => {
    let titled: Root;
    const show = async (): Promise<void> => { await act(async () => titled.render(<DocumentTitle brand="Dialectical Engine" />)); };
    beforeEach(() => { titled = createRoot(document.createElement("div")); });
    afterEach(async () => { await act(async () => titled.unmount()); document.title = ""; });

    it("does not name a debate that may not be seen yet, nor one that is gone; it does once it has been read", async () => {
      await mount(token, drawn);
      host.id = "main-content";
      await show();
      expect(document.title).toBe(`${drawn.question} — Dialectical Engine`);
      const read = waiting();
      lane.readPublicDebate.mockImplementation(() => read.answer);
      // Put away by the browser: no timer runs there.
      await act(async () => { window.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: true })); });
      expect(document.title).toBe("Dialectical Engine");
      await act(async () => { window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true })); });
      await flush();
      expect(document.title).toBe("Dialectical Engine");
      await read.says(page(NEW));
      expect(document.title).toBe(`${NEW} — Dialectical Engine`);
    });

    it("nor on a page the router kept, whether the read is on its way or did not come through", async () => {
      await mount(token, drawn);
      await leave();
      const read = waiting();
      await back(read.answer);
      host.id = "main-content";
      await show();
      expect(document.title).toBe("Dialectical Engine");
      await read.fails(new ContractHttpError("SERVER_FAILURE", 503, "x"));
      expect(note()).toBe("could-not-load");
      expect(document.title).toBe(`${V4["v4.public.couldNotLoad"]} — Dialectical Engine`);
    });
  });

  it("a debate that is there: seen as soon as it is read, in its newest version", async () => {
    await mount(token, drawn);
    await leave();
    const read = waiting();
    await back(read.answer);
    await read.says(page(NEW));
    expect(outline()).toBeNull();
    expect(seen()).toContain(NEW);
    expect(host.querySelector("#page-content")).toBe(host.querySelector("[data-public-page]"));
  });

  it("a read that does not come through shows nothing of it and says so; \"Try again\" and time both ask again", async () => {
    await mount(token, drawn);
    await leave();
    lane.readPublicDebate.mockImplementation(async () => { throw new ContractHttpError("SERVER_FAILURE", 503, "x"); });
    await back();
    expect(note()).toBe("could-not-load");
    expect(host.querySelector("[data-public-note]")!.textContent).toContain(V4["v4.public.couldNotLoad"]);
    expect(seen()).toBe("");
    const reads = lane.readPublicDebate.mock.calls.length;
    await pass(2 * TELL_GAP_MS);
    expect(lane.readPublicDebate.mock.calls.length).toBeGreaterThan(reads);
    expect(note()).toBe("could-not-load");
    lane.readPublicDebate.mockImplementation(async () => page(NEW));
    const button = host.querySelector<HTMLButtonElement>("[data-public-retry]")!;
    button.focus();
    await click(button);
    expect(note()).toBeNull();
    expect(seen()).toContain(NEW);
    expect(document.activeElement).toBe(host.querySelector("#page-content"));
  });

  it("a page the server draws anew is shown as it is, whatever was known of its debate", async () => {
    await mount(token, drawn);
    await leaves();
    await leave();
    lane.readPublicDebate.mockClear();
    await mount();
    expect(note()).toBeNull();
    expect(seen()).toContain(drawn.question);
    expect(lane.readPublicDebate).not.toHaveBeenCalled();
  });

  describe("put away and taken out by the browser itself", () => {
    const fires = async (name: "pagehide" | "pageshow", persisted = true): Promise<void> => {
      await act(async () => { window.dispatchEvent(Object.assign(new Event(name), { persisted })); });
    };

    it("nothing of the debate is seen from the moment it is put away until it is read; what stands in its boxes stays", async () => {
      signIn("a", "ana");
      await mount(token, drawn);
      await openBox();
      await write(view(), TYPED);
      const field = view();
      await fires("pagehide");
      expect(seen()).toBe("");
      const read = waiting();
      lane.readPublicDebate.mockImplementation(() => read.answer);
      await fires("pageshow");
      await flush();
      expect(seen()).toBe("");
      await read.says(page());
      expect(seen()).toContain(drawn.question);
      expect(view()).toBe(field);
      expect(field.value).toBe(TYPED);
    });

    it("a debate hidden meanwhile is gone, and never seen", async () => {
      await mount(token, drawn);
      await fires("pagehide");
      lane.readPublicDebate.mockImplementation(async () => { throw gone(410, "DEBATE_UNDER_REVIEW"); });
      await fires("pageshow");
      await flush();
      expect(note()).toBe("under-review");
      expect(onScreen()).not.toContain(drawn.question);
    });

    it("an answer from before it was put away says nothing of now", async () => {
      const [old, now] = [waiting(), waiting()];
      await mount(token, drawn);
      lane.readPublicDebate.mockImplementationOnce(() => old.answer).mockImplementation(() => now.answer);
      await changed();
      await fires("pagehide");
      await fires("pageshow");
      await old.says(page(NEW));
      expect(seen()).toBe("");
      await now.fails(gone(410, "DEBATE_UNDER_REVIEW"));
      expect(note()).toBe("under-review");
    });

    it("a page that is left for good, or loaded, is not touched", async () => {
      await mount(token, drawn);
      await fires("pagehide", false);
      await fires("pageshow", false);
      expect(seen()).toContain(drawn.question);
      expect(lane.readPublicDebate).not.toHaveBeenCalled();
    });
  });
});

describe("the words kept to copy, as their debate goes and comes back", () => {
  beforeEach(() => signIn("a", "ana"));
  const field = (): HTMLTextAreaElement => host.querySelector<HTMLTextAreaElement>("[data-words-kept] textarea")!;
  const wordsBox = (): HTMLElement => host.querySelector<HTMLElement>("[data-words-kept]")!;
  const returns = async (): Promise<void> => {
    lane.readPublicDebate.mockImplementation(async () => structuredClone(serverHolds));
    await changed();
    await pass(TELL_GAP_MS);
    expect(title()).toBe(NEW);
  };
  const scrolled = vi.fn();
  beforeEach(async () => {
    await mount();
    await openBox();
    await write(view(), TYPED);
    await leaves();
    Element.prototype.scrollIntoView = function (this: Element) { scrolled(this); };
    scrolled.mockClear();
  });
  afterEach(() => { delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView; });

  it("the box is the same one: the cursor and what is selected in it stay, and it is brought into view", async () => {
    const [before, around] = [field(), wordsBox()];
    before.focus();
    before.setSelectionRange(2, 7);
    await returns();
    expect(field()).toBe(before);
    expect(document.activeElement).toBe(before);
    expect([before.selectionStart, before.selectionEnd]).toEqual([2, 7]);
    // The map goes to the place in the address as it is drawn again; the box has the last word.
    expect(scrolled.mock.lastCall).toEqual([around]);
  });

  it("text selected beside its fields counts as being in it", async () => {
    (document.activeElement as HTMLElement).blur();
    act(() => document.getSelection()!.selectAllChildren(wordsBox().querySelector("label")!));
    await returns();
    expect(scrolled.mock.lastCall).toEqual([wordsBox()]);
    expect(document.activeElement).toBe(document.body);
    document.getSelection()!.removeAllRanges();
  });

  it("someone who is not in it is not taken to it", async () => {
    (document.activeElement as HTMLElement).blur();
    document.getSelection()!.removeAllRanges();
    await returns();
    expect(kept()).toEqual([TYPED]);
    expect(scrolled.mock.calls.flat()).not.toContain(wordsBox());
  });
});

describe("focus, as a debate goes and comes back", () => {
  it("that was on the part which went rests on the page that took its place, both ways", async () => {
    await mount();
    host.querySelector<HTMLElement>("[data-public-page] button")!.focus();
    await leaves();
    expect(document.activeElement).toBe(host.querySelector("[data-public-note='under-review']"));
    const way = host.querySelector<HTMLElement>("[data-public-note] a")!;
    way.focus();
    lane.readPublicDebate.mockImplementation(async () => structuredClone(serverHolds));
    await changed();
    expect(title()).toBe(NEW);
    expect(document.activeElement).toBe(host.querySelector("[data-public-page]"));
  });
});

describe("a page opened while its debate is under review", () => {
  const drawing = { public_ref: PUBLIC_REF };
  const NOT_PUBLIC = V4["v4.public.refusal.notPublic"]!;
  async function mountNote(of = { ...drawing }, notPublicLine = NOT_PUBLIC): Promise<void> {
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    await act(async () => root!.render(<UnderReviewNote drawing={of} v4Catalog={V4} signedIn={false} notPublicLine={notPublicLine} />));
    await pass(SETTLE_MS);
    await flush();
  }
  const kind = (): string | null => host.querySelector("[data-public-note]")!.getAttribute("data-public-note");
  const hidden = (): void => { lane.readPublicDebate.mockImplementation(async () => { throw gone(410, "DEBATE_UNDER_REVIEW"); }); };
  beforeEach(() => {
    hidden();
    // Its line is refused while the review lasts.
    server.mode = "OLD";
  });

  it("looks once a minute, and asks the server for the debate once it can be read", async () => {
    await mountNote();
    expect(kind()).toBe("under-review");
    await pass(2 * LOOK_EVERY_MS);
    expect(lane.refresh).not.toHaveBeenCalled();
    const reads = lane.readPublicDebate.mock.calls.length;
    expect(reads).toBeGreaterThan(0);
    expect(reads).toBeLessThanOrEqual(3);
    lane.readPublicDebate.mockImplementation(async () => page());
    await pass(LOOK_EVERY_MS + TELL_GAP_MS);
    expect(lane.refresh).toHaveBeenCalledOnce();
  });

  it("one made private after its review is said to be no longer public, and is not looked at again", async () => {
    await mountNote();
    lane.readPublicDebate.mockImplementation(async () => { throw gone(404, "DEBATE_NOT_FOUND"); });
    await pass(LOOK_EVERY_MS + TELL_GAP_MS);
    expect(kind()).toBe("no-longer-public");
    expect(host.textContent).toContain(V4["v4.public.refusal.notPublic"]);
    const reads = lane.readPublicDebate.mock.calls.length;
    await pass(5 * LOOK_EVERY_MS);
    expect(lane.readPublicDebate).toHaveBeenCalledTimes(reads);
    expect(lane.refresh).not.toHaveBeenCalled();
  });

  it("on the report's page it says that the report can't be read, not that the debate can't be dug", async () => {
    const line = V4["v4.publicReport.notPublic"]!;
    await mountNote(undefined, line);
    expect(host.querySelector("[role=status]")!.textContent).toBe(V4["v4.public.underReview"]);
    lane.readPublicDebate.mockImplementation(async () => { throw gone(404, "DEBATE_NOT_FOUND"); });
    await pass(LOOK_EVERY_MS + TELL_GAP_MS);
    expect(host.querySelector("[role=status]")!.textContent).toBe(line);
  });

  it("a server out of reach says nothing of the debate: the note stays, and it is asked again", async () => {
    await mountNote();
    lane.readPublicDebate.mockImplementation(async () => { throw new ContractHttpError("SERVER_FAILURE", 503, "x"); });
    await pass(LOOK_EVERY_MS + TELL_GAP_MS);
    expect(kind()).toBe("under-review");
    expect(lane.refresh).not.toHaveBeenCalled();
    lane.readPublicDebate.mockImplementation(async () => page());
    await pass(2 * LOOK_EVERY_MS);
    expect(lane.refresh).toHaveBeenCalled();
  });

  it("a note the router kept is read at once when it is back on the screen", async () => {
    const kept = { ...drawing };
    await mountNote(kept);
    await act(async () => root!.unmount());
    host.remove();
    await pass(LINGER_MS + SETTLE_MS);
    lane.readPublicDebate.mockReset().mockImplementation(async () => page());
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    await act(async () => root!.render(<UnderReviewNote drawing={kept} v4Catalog={V4} signedIn={false} notPublicLine={NOT_PUBLIC} />));
    await flush();
    expect(lane.readPublicDebate).toHaveBeenCalledOnce();
    expect(lane.refresh).toHaveBeenCalledOnce();
  });
});

describe("the debate leaves the site", () => {
  it.each([
    ["hidden for a review", 410, "DEBATE_UNDER_REVIEW", V4["v4.public.underReview"]!],
    ["made private", 404, "DEBATE_NOT_FOUND", V4["v4.public.refusal.notPublic"]!]
  ])("%s: it goes at once, whatever is open; the words typed are there to copy, and nothing more is read until something is said of it", async (_what, status, code, says) => {
    signIn("a", "ana");
    await mount();
    await openBox();
    await write(view(), TYPED);
    lane.readPublicDebate.mockImplementation(async () => { throw gone(status, code); });
    server.change("PAGE", PUBLIC_REF);
    await flush();
    expect(host.textContent).toContain(says);
    expect(host.textContent).not.toContain(page().question);
    expect(line()).toBeNull();
    expect(kept()).toEqual([TYPED]);
    await pass(LINGER_MS + SETTLE_MS);
    // Only one under review may come back.
    expect(server.openLines).toBe(code === "DEBATE_UNDER_REVIEW" ? 1 : 0);
    const reads = lane.readPublicDebate.mock.calls.length;
    await pass(5 * LOOK_EVERY_MS);
    expect(lane.readPublicDebate).toHaveBeenCalledTimes(reads);
  });

  it("a server that is only out of reach takes nothing off the page, and the read is tried again", async () => {
    await mount();
    lane.readPublicDebate.mockImplementationOnce(async () => { throw new ContractHttpError("SERVER_FAILURE", 503, "x"); });
    await changed();
    expect(title()).toBe(page().question);
    await pass(2 * TELL_GAP_MS);
    expect(title()).toBe(NEW);
  });
});

describe("without a line the page looks once a minute, and says nothing of it", () => {
  it.each(["OVER", "OLD", "DOWN"] as const)("%s", async (mode) => {
    const token = server.publicToken(PUBLIC_REF);
    server.mode = mode;
    await mount(mode === "OLD" ? null : token);
    expect(server.openLines).toBe(0);
    serverHolds = page(NEW);
    server.change("PAGE", PUBLIC_REF);
    await pass(2 * LOOK_EVERY_MS + RETURN_LONGEST_MS);
    expect(title()).toBe(NEW);
    expect(line()).toBeNull();
    // Not oftener than that: no hammering of a server that refuses.
    expect(lane.readPublicDebate.mock.calls.length).toBeLessThanOrEqual(4);
  });

  it("a line that died without a word is given up, and the change comes all the same", async () => {
    server.mode = "HELD";
    await mount();
    serverHolds = page(NEW);
    server.change("PAGE", PUBLIC_REF);
    await pass(SILENT_DEAD_MS + 2 * LOOK_EVERY_MS);
    expect(title()).toBe(NEW);
  });
});

it("a tab out of sight draws nothing and lets its line go; looked at again, it shows what changed meanwhile", async () => {
  await mount();
  await see("hidden");
  await changed();
  expect(lane.readPublicDebate).not.toHaveBeenCalled();
  await pass(HIDDEN_CLOSE_MS + SETTLE_MS);
  expect(server.openLines).toBe(0);
  await pass(10 * LOOK_EVERY_MS);
  expect(title()).toBe(page().question);
  await see("visible");
  await pass(TELL_GAP_MS);
  expect(title()).toBe(NEW);
  expect(server.openLines).toBe(1);
});

describe("the session", () => {
  const signedInParts = (): boolean => host.querySelector("[data-public-dig-open], [data-public-dig]") !== null;

  it("news makes no read with the session: a tab left open does not keep it from running out", async () => {
    signIn("a", "ana");
    await mount();
    lane.own = [];
    for (const question of [NEW, NEWER, NEW]) {
      await changed(page(question));
      await pass(TELL_GAP_MS);
      expect(title()).toBe(question);
    }
    await pass(10 * LOOK_EVERY_MS);
    expect(lane.own).toEqual([]);
  });

  it("the owner's own notes are read again for news only once the owner is there", async () => {
    signIn("a", "ana");
    lane.readOwnPublicDebate.mockImplementation(async () => ({ run_id: "f3100000-0000-4000-8000-000000000001" }));
    await mount();
    await pass(STILL_HERE_MS);
    lane.own = [];
    await changed();
    expect(title()).toBe(NEW);
    await pass(10 * LOOK_EVERY_MS);
    expect(lane.own).toEqual([]);
    await act(async () => { window.dispatchEvent(new Event("pointermove")); });
    await flush();
    expect(lane.own).toContain("readRunAnswer");
  });

  it("a sign-out in another tab: their parts go at once, the words typed there are kept to copy, and the page goes on as anyone's", async () => {
    signIn("a", "ana");
    const stop = installSessionChangeReceiver();
    await mount();
    expect(server.asked.at(-1)!.path).toBe(`/v1/live?publication=${PUBLIC_REF}`);
    await openBox();
    await write(view(), TYPED);
    await changed();
    expect(line()).not.toBeNull();
    signOutElsewhere();
    // What the other tab's message does in this one.
    await act(async () => announceSessionChange());
    expect(signedInParts()).toBe(false);
    expect(kept()).toEqual([TYPED]);
    await flush();
    // Nothing is written any more: the version that waited is drawn.
    expect(title()).toBe(NEW);
    await pass(LINGER_MS + TELL_GAP_MS);
    // One line, and it is the one a browser without a session has.
    expect(server.openLines).toBe(1);
    expect(server.asked.at(-1)!.path).toBe(`/v1/public/debates/${PUBLIC_REF}/live`);
    lane.own = [];
    server.change("LIST");
    await pass(5 * LOOK_EVERY_MS);
    expect(lane.own).toEqual([]);
    await changed(page(NEWER));
    await pass(TELL_GAP_MS);
    expect(title()).toBe(NEWER);
    stop();
  });

  it("a session that ended by itself is noticed when the tab is looked at, and before anything new is drawn", async () => {
    signIn("a", "ana");
    await mount();
    await openBox();
    signOutElsewhere();
    await see("visible");
    expect(signedInParts()).toBe(false);
    signIn("b", "ana");
    await see("visible");
    expect(signedInParts()).toBe(true);
    await openBox();
    signOutElsewhere();
    await changed();
    expect(signedInParts()).toBe(false);
  });

  it("this tab's own sign-out: at once, before the line hears of it", async () => {
    signIn("a", "ana");
    await mount();
    await openBox();
    expect(signedInParts()).toBe(true);
    signOutElsewhere();
    act(() => { window.dispatchEvent(new CustomEvent("debateai:staff-session-ended", { detail: { ended: true } })); });
    expect(signedInParts()).toBe(false);
    await flush();
  });

  it.each([["the tab comes into view", () => document.dispatchEvent(new Event("visibilitychange"))], ["the window is gone back to", () => window.dispatchEvent(new Event("focus"))]])(
    "without a line it is noticed all the same when %s", async (_when, looked) => {
      signIn("a", "ana");
      server.mode = "DOWN";
      await mount();
      await openBox();
      expect(signedInParts()).toBe(true);
      signOutElsewhere();
      act(() => { looked(); });
      expect(signedInParts()).toBe(false);
      await flush();
    });

  it.each(["ON", "DOWN"] as const)("their parts are gone before the page is read again, so nothing new is ever drawn beside them (line %s)", async (mode) => {
    signIn("a", "ana");
    server.mode = mode;
    await mount();
    await openBox();
    expect(signedInParts()).toBe(true);
    const beside: boolean[] = [];
    lane.readPublicDebate.mockImplementation(async () => { beside.push(signedInParts()); return page(NEW); });
    signOutElsewhere();
    await changed();
    if (mode === "DOWN") await pass(2 * LOOK_EVERY_MS + RETURN_LONGEST_MS);
    expect(title()).toBe(NEW);
    expect(beside[0]).toBe(false);
    expect(beside).not.toContain(true);
  });

  it("words in the report form are kept at a sign-out too, the person is taken to them, and the form is closed", async () => {
    signIn("a", "ana");
    const taken: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) { taken.push(this); };
    await mount();
    await click(host.querySelector("[data-public-report]"));
    await write(host.querySelector<HTMLTextAreaElement>("textarea[name=claim]")!, "This is wrong.");
    signOutElsewhere();
    await see("visible");
    expect(host.querySelector("[data-public-flag-form]")).toBeNull();
    expect(kept()).toEqual(["This is wrong."]);
    expect(taken.at(-1)?.hasAttribute("data-words-kept")).toBe(true);
    Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  });

  it("the same person again, with a new session: nothing they have open is touched", async () => {
    signIn("a", "ana");
    await mount();
    await openBox();
    await write(view(), TYPED);
    const field = view();
    signIn("b", "ana");
    await see("visible");
    expect(view()).toBe(field);
    expect(field.value).toBe(TYPED);
    expect(kept()).toEqual([]);
  });

  it("a dig in its Undo seconds is not sent after a sign-out elsewhere, the page says so, and its words are there to copy", async () => {
    signIn("a", "ana");
    await mount();
    await openBox();
    await write(view(), TYPED);
    await startDig();
    expect(readDigUndo()).toHaveLength(1);
    signOutElsewhere();
    await see("visible");
    await pass(2 * DIG_UNDO_MS);
    expect(lane.submit).not.toHaveBeenCalled();
    expect(host.querySelector(".pd-notes")!.textContent).toContain(V4["v4.undo.cancelled"]);
    expect(host.querySelector(".pd-notes")!.textContent).not.toContain("Digging into");
    expect(kept()).toEqual([TYPED]);
    // The same person back: their words are still there.
    signIn("b", "ana");
    await see("visible");
    expect(kept()).toEqual([TYPED]);
  });

  it("a page opened while the server cannot say who is there stops no dig pressed elsewhere", async () => {
    lane.readSession.mockImplementation(async () => { throw new ContractHttpError("SERVER_FAILURE", 503, "x"); });
    cookie = SESSION("a");
    const send = vi.fn(async () => ({ kind: "STOPPED" as const }));
    addDig({ parentRunId: "own", runIds: [], dig: { target: { kind: "open", questions: [] }, mode: "quick", sendsAt: Date.now() + DIG_UNDO_MS }, sharePercent: null,
      showMode: false, failedLine: "", send });
    await mount();
    await pass(DIG_UNDO_MS + 1);
    expect(send).toHaveBeenCalledOnce();
  });

  it.each(["at once", "after a sign-out"])("another person, %s: the last one's dig is not sent, and nothing they typed is on the page or kept", async (when) => {
    signIn("a", "ana");
    await mount();
    await openBox();
    await write(view(), TYPED);
    await startDig();
    if (when !== "at once") {
      signOutElsewhere();
      await see("visible");
      expect(kept()).toEqual([TYPED]);
    }
    lane.loadAnew.mockClear();
    signIn("b", "ben");
    await see("visible");
    expect(lane.loadAnew).toHaveBeenCalledTimes(1);
    expect(readDigUndo()).toEqual([]);
    expect(kept()).toEqual([]);
    expect(onScreen()).not.toContain(TYPED);
    await pass(2 * DIG_UNDO_MS);
    expect(lane.submit).not.toHaveBeenCalled();
    // Nor does it come back once Ben goes too, or in his own box.
    await openBox().catch(() => undefined);
    expect(onScreen()).not.toContain(TYPED);
    signOutElsewhere();
    await see("visible");
    expect(onScreen()).not.toContain(TYPED);
  });

  it("another person: words that only a refused dig's note holds go too", async () => {
    signIn("a", "ana");
    await mount();
    await act(async () => { addRefusedDig({ parentRunId: "p", runIds: [], publicRef: PUBLIC_REF, message: "No.", typed: [{ of: "VIEW", text: TYPED }],
      dig: { target: { kind: "open", questions: [] }, mode: "quick", sendsAt: Date.now() } }); });
    signOutElsewhere();
    await see("visible");
    expect(onScreen()).toContain(TYPED);
    lane.loadAnew.mockClear();
    signIn("b", "ben");
    await see("visible");
    expect(lane.loadAnew).toHaveBeenCalledTimes(1);
    expect(onScreen()).not.toContain(TYPED);
  });

  it("a late answer about a session that is over is not believed", async () => {
    signIn("a", "ana");
    await mount();
    let answer: (who: unknown) => void = () => undefined;
    cookie = SESSION("b");
    lane.readSession.mockImplementation(() => new Promise((done) => { answer = done; }));
    await see("visible");
    signOutElsewhere();
    await see("visible");
    expect(signedInParts()).toBe(false);
    await act(async () => { answer({ asker_id: "ana" }); });
    await flush();
    expect(signedInParts()).toBe(false);
    expect(host.querySelector("[data-public-ask]")).not.toBeNull();
  });

  it("a session ended from elsewhere is noticed by the line alone, with nobody touching the page", async () => {
    // A session of its own: the tab's line does not ask with an ended one again.
    signIn("z", "ana");
    let over = false;
    vi.stubGlobal("fetch", fetchWithSession(liveLineFetch(server, () => cookie !== "" && !over), () => lane.readSession()));
    await mount();
    await openBox();
    over = true;
    lane.readSession.mockImplementation(async () => { throw new ContractHttpError("SESSION_REQUIRED", 401, "x", "SESSION_REQUIRED"); });
    server.closeAll();
    await pass(LOOK_EVERY_MS);
    expect(signedInParts()).toBe(false);
  });

  it("a session renewed in this tab is no sign-out: the box, its words and a dig in its Undo seconds stay", async () => {
    signIn("a", "ana");
    await mount();
    await openBox();
    await write(view(), TYPED);
    await startDig();
    const field = view();
    signIn("b", "ana");
    await act(async () => { window.dispatchEvent(new Event("debateai:staff-session-ended")); });
    await flush();
    expect(view()).toBe(field);
    expect(kept()).toEqual([]);
    await pass(DIG_UNDO_MS + 1);
    expect(lane.submit).toHaveBeenCalledOnce();
  });

  it("another person: nothing read, ticked, pressed or typed by the last one is shown as theirs, and it does not wait for the open box", async () => {
    signIn("a", "ana");
    lane.readOwnPublicDebate.mockImplementation(async () => ({ run_id: "f3100000-0000-4000-8000-000000000001", kept_off_reports: [] }));
    await mount();
    lane.own = [];
    await openBox();
    await write(view(), TYPED);
    await act(async () => rememberPublicDig({ childRunId: "r-1", publicRef: PUBLIC_REF, pathRef: "p-fares", digRef: null, startedAt: new Date().toISOString(), notJoined: false,
      before: "", first: "Ana's own", firstIsAi: false }));
    await flush();
    expect(host.textContent).toContain("Ana's own");
    let answer: (own: unknown) => void = () => undefined;
    lane.readOwnPublicDebate.mockImplementation(() => new Promise((done) => { answer = done; }));
    lane.loadAnew.mockClear();
    signIn("b", "ben");
    lane.own = [];
    await see("visible");
    expect(lane.loadAnew).toHaveBeenCalledTimes(1);
    const nothingOfHers = (): void => {
      expect(box()).toBeNull();
      expect(onScreen()).not.toContain("Ana's own");
      expect(onScreen()).not.toContain(TYPED);
      expect(kept()).toEqual([]);
    };
    nothingOfHers();
    // The open page asks nothing for the next one.
    expect(lane.own.filter((name) => name === "readOwnPublicDebate")).toEqual([]);
    await loadedAnew();
    nothingOfHers();
    expect(host.querySelector("[data-public-dig-open]")).not.toBeNull();
    // Whose page it is, is asked again, and nothing of the owner's is read any more unless that says it is theirs.
    expect(lane.own.filter((name) => name === "readOwnPublicDebate")).toHaveLength(1);
    lane.own = [];
    await act(async () => { answer({ run_id: null }); });
    await pass(2 * LOOK_EVERY_MS);
    expect(lane.own).toEqual([]);
    expect(readDigUndo()).toEqual([]);
  });

  it("cards ticked by one person are not ticked for the next", async () => {
    signIn("a", "ana");
    serverHolds = page();
    serverHolds = { ...serverHolds, answer: { ...serverHolds.answer, residual_objections: ["Small towns were barely studied.", "Drivers were not asked."] } };
    await mount();
    await changed(serverHolds);
    await click(host.querySelector("[data-several-box='o:0']"));
    expect(host.querySelectorAll("[data-several-box]:checked")).toHaveLength(1);
    lane.loadAnew.mockClear();
    signIn("b", "ben");
    await see("visible");
    expect(lane.loadAnew).toHaveBeenCalledTimes(1);
    expect(host.querySelectorAll("[data-several-box]:checked")).toHaveLength(0);
    await loadedAnew();
    expect(host.querySelectorAll("[data-several-box]").length).toBeGreaterThan(1);
    expect(host.querySelectorAll("[data-several-box]:checked")).toHaveLength(0);
  });

  it("a card's dig box that one person opened is closed for the next, on the same card", async () => {
    signIn("a", "ana");
    serverHolds = page();
    serverHolds = { ...serverHolds, answer: { ...serverHolds.answer, residual_objections: ["Small towns were barely studied.", "Drivers were not asked."] } };
    await mount();
    await changed(serverHolds);
    await click(host.querySelector("[data-several-box='o:0']"));
    await click(host.querySelector("[data-several-one]"));
    expect(box()).not.toBeNull();
    lane.loadAnew.mockClear();
    signIn("b", "ben");
    await see("visible");
    expect(lane.loadAnew).toHaveBeenCalledTimes(1);
    expect(box()).toBeNull();
    await loadedAnew();
    expect(box()).toBeNull();
  });

  it("a server that does not answer says nothing of the session: who is on the page stays", async () => {
    signIn("a", "ana");
    await mount();
    await openBox();
    cookie = SESSION("b");
    lane.readSession.mockImplementation(async () => { throw new ContractHttpError("SERVER_FAILURE", 503, "x"); });
    await see("visible");
    expect(signedInParts()).toBe(true);
    signIn("b", "ana");
    await see("visible");
    expect(signedInParts()).toBe(true);
  });

  it("while the server takes long to say whose a new session is: what is one person's steps off, the open box and its words stay, and all is back with the answer", async () => {
    signIn("a", "ana");
    lane.readOwnPublicDebate.mockImplementation(async () => ({ run_id: "f3100000-0000-4000-8000-000000000001", kept_off_reports: [] }));
    await mount();
    await openBox();
    await write(view(), TYPED);
    await act(async () => rememberPublicDig(ownDig("Ana's own")));
    await flush();
    expect(host.textContent).toContain("Ana's own");
    const owners = (): Element | null => host.querySelector("[data-public-owner-notes], [data-public-owner]");
    const field = view();
    signIn("b", "ana");
    let answer: () => void = () => undefined;
    lane.readSession.mockImplementation(() => new Promise((done) => { answer = () => done({ asker_id: "ana" }); }));
    await see("visible");
    expect(host.textContent).toContain("Ana's own");
    lane.own = [];
    await pass(SESSION_ANSWER_LATE_MS);
    expect(host.textContent).not.toContain("Ana's own");
    expect(owners()).toBeNull();
    expect(view()).toBe(field);
    expect(field.value).toBe(TYPED);
    await act(async () => answer());
    await flush();
    expect(host.textContent).toContain("Ana's own");
    expect(lane.own).toContain("readOwnPublicDebate");
    expect(view()).toBe(field);
  });
});

it("without a line, a running dig's card is not read again until somebody is at the page", async () => {
  signIn("a", "ana");
  server.mode = "OLD";
  await mount(null);
  await click(card());
  await act(async () => rememberPublicDig(ownDig(TYPED)));
  // Two minutes without a hand on the page: nobody is there any more.
  await pass(120_000);
  lane.own = [];
  await pass(10 * LOOK_EVERY_MS);
  expect(lane.own).toEqual([]);
  await act(async () => { window.dispatchEvent(new Event("pointermove")); });
  await flush();
  expect(lane.own.filter((name) => name === "readRun")).toHaveLength(1);
});

it("a person's own dig: its card reads again when the line says that something of theirs moved, once", async () => {
  signIn("a", "ana");
  await mount();
  await click(host.querySelector(`[data-row="${PATH}"], [data-row^="${PATH}@"]`));
  await act(async () => rememberPublicDig({ childRunId: "r-1", publicRef: PUBLIC_REF, pathRef: "p-fares", digRef: null, startedAt: new Date().toISOString(), notJoined: false,
    before: "", first: TYPED, firstIsAi: false }));
  // Said by the server, it is read at once, however long ago somebody touched the page.
  await pass(120_000);
  expect(host.querySelector("[data-public-dig-card]")).not.toBeNull();
  lane.own = [];
  server.change("LIST");
  await flush();
  expect(lane.own.filter((name) => name === "readRun")).toHaveLength(1);
});

// The answer is the thing the person asked for, first on the page, with what each path settled for it and the pages it builds on.
describe("a debate whose answer is the thing the person asked for", () => {
  const RECIPE = END_GAME_SCENES.find((scene) => scene.key === "RECIPE")!.endGame;
  const SETTLED = ["Zanzibar cloves at dusk", "Quince paste rests nine days"];
  const LINK = "https://bakery.example/panettone";
  const holding = (holds: Readonly<Record<string, unknown>>, settled: readonly string[] = SETTLED): PublicDebate => {
    const base = publicReadsDebate();
    return { ...PublicDebateSchema.parse({ ...base, ...holds, public_ref: PUBLIC_REF }),
      branches: { ...base.branches!, paths: base.branches!.paths.map((path, at) => (at === 0 ? { ...path, settled: settled.join("\n") } : path)) } } as PublicDebate;
  };
  const wordsOf = (value: unknown): string[] => (typeof value === "string" ? [value]
    : value !== null && typeof value === "object" ? Object.values(value).flatMap(wordsOf) : []);
  const everything = (): string[] => [...new Set([...wordsOf(RECIPE), ...SETTLED, holding({}).question])].filter((words) => words.length > 8);
  /** Every place of the tab that could hold them: the whole document with its attributes and fields, the title, the stores, the history entry. */
  const inTheTab = (): string => [document.documentElement.outerHTML.replaceAll("&amp;", "&"), onScreen(), document.title, JSON.stringify({ ...window.sessionStorage }),
    JSON.stringify({ ...window.localStorage }), JSON.stringify(window.history.state)].join("\n");
  const left = (): string[] => everything().filter((words) => inTheTab().includes(words));
  const concealed = (): boolean => host.querySelector("[style*='visibility: hidden'], [style*='display: none']") !== null;
  /** Everything of it that could be seen after any one change of the document. */
  let seenOfIt: string[];
  let watcher: MutationObserver;
  let titled: Root;
  const watch = (): void => {
    seenOfIt = [];
    const note = (): void => {
      if (host.isConnected && !concealed()) seenOfIt.push(...everything().filter((words) => host.outerHTML.includes(words)));
      seenOfIt.push(...everything().filter((words) => document.title.includes(words)));
    };
    watcher = new MutationObserver(note);
    watcher.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true });
  };
  const showTitle = async (): Promise<void> => {
    host.id = "main-content";
    await act(async () => titled.render(<DocumentTitle brand="Dialectical Engine" />));
  };
  /** The page with every line of the thing in the open, and the first path's panel beside it. */
  const open = async (): Promise<void> => {
    await click(host.querySelector(".m4EndGameAll"));
    await click(host.querySelector(`[data-row="path:${holding({}).branches!.paths[0]!.path_id}"]`));
  };
  const goes = async (why: string): Promise<void> => {
    lane.readPublicDebate.mockImplementation(async () => { throw why === "UNDER_REVIEW" ? gone(410, "DEBATE_UNDER_REVIEW") : gone(404, "DEBATE_NOT_FOUND"); });
  };
  const fires = async (name: "pagehide" | "pageshow"): Promise<void> => {
    await act(async () => { window.dispatchEvent(Object.assign(new Event(name), { persisted: true })); });
    await flush();
  };
  beforeEach(() => { titled = createRoot(document.createElement("div")); });
  afterEach(async () => { watcher?.disconnect(); await act(async () => titled.unmount()); document.title = ""; });

  const FULL = holding({ end_game: RECIPE });
  const NOTES = [["UNDER_REVIEW", "under-review"], ["NOT_PUBLIC", "no-longer-public"]] as const;

  it.each(NOTES)("goes from the open page: nothing of it is left anywhere in the tab (%s)", async (why, note) => {
    signIn("a", "ana");
    await mount(undefined, FULL);
    await showTitle();
    await open();
    for (const words of [RECIPE.title, RECIPE.reasons.why_this_version, "Hang it upside down for 10 hours", LINK, ...SETTLED, FULL.question]) expect(left()).toContain(words);
    await goes(why);
    server.change("PAGE", PUBLIC_REF);
    await flush();
    await pass(TELL_GAP_MS);
    expect(host.querySelector("[data-public-note]")!.getAttribute("data-public-note")).toBe(note);
    expect(left()).toEqual([]);
    expect(host.querySelector("[data-end-game], .m4PathSettledList, a[href^='https:']")).toBeNull();
  });

  it.each(NOTES)("went while the page was kept: nothing of it is seen at any moment by Back, nor left after the read (%s)", async (why) => {
    const token = server.publicToken(PUBLIC_REF);
    await mount(token, FULL);
    await act(async () => root!.unmount());
    host.remove();
    await goes(why);
    watch();
    for (const _visit of ["read again", "known to be gone"]) {
      await mount(token, FULL);
      await showTitle();
      expect(left()).toEqual([]);
      await act(async () => root!.unmount());
      host.remove();
    }
    expect(seenOfIt).toEqual([]);
    await mount(token, FULL);
  });

  it.each(NOTES)("went while the browser had put the page away: the same (%s)", async (why) => {
    await mount(undefined, FULL);
    await showTitle();
    await open();
    await fires("pagehide");
    // As it is put away: what the browser keeps to show first is this.
    expect(concealed()).toBe(true);
    expect(document.title).toBe("Dialectical Engine");
    await goes(why);
    watch();
    await fires("pageshow");
    expect(seenOfIt).toEqual([]);
    expect(left()).toEqual([]);
  });

  it("comes back after its review with the answer as the team corrected it, and nothing of what it said before", async () => {
    await mount(undefined, FULL);
    await showTitle();
    await open();
    await goes("UNDER_REVIEW");
    server.change("PAGE", PUBLIC_REF);
    await flush();
    await pass(TELL_GAP_MS);
    const corrected = holding({ end_game: correctedGame(false) }, []);
    lane.readPublicDebate.mockImplementation(async () => structuredClone(corrected));
    watch();
    await changed(corrected);
    await pass(TELL_GAP_MS);
    expect(host.querySelector("[data-end-game-corrected]")!.textContent).toBe(V4["v4.endGame.corrected"]);
    for (const line of ["Panettone for a home oven", "Bake it at 165 °C", "The lower heat is safer for the middle."]) expect(host.textContent).toContain(line);
    expect(document.title).toContain(corrected.question);
    const said = JSON.stringify(corrected);
    const removed = everything().filter((words) => !said.includes(words));
    expect(removed).toContain(LINK);
    expect(removed.filter((words) => inTheTab().includes(words))).toEqual([]);
    expect(seenOfIt.filter((words) => removed.includes(words))).toEqual([]);
  });
});

describe("a version our team corrected, while the page missed the review", () => {
  /** The words that were corrected: the first path's, which the open dig box repeats. */
  const OLD = "Butter: 180 g";
  const FIXED = "Butter: 190 g";
  const saying = (words: string, more: Partial<PublicDebate> = {}): PublicDebate => {
    const base = page();
    return { ...base, answer: { ...base.answer, residual_objections: [words, "Drivers were not asked."] }, ...more };
  };
  const corrected = (words = FIXED): PublicDebate => saying(words, { changed_after_review: true });
  const select = async (): Promise<void> => {
    await act(async () => { document.getSelection()!.selectAllChildren(host.querySelector("h1")!); });
    expect(document.getSelection()!.toString()).not.toBe("");
  };
  afterEach(() => { document.getSelection()?.removeAllRanges(); });

  it("is drawn at once under selected text, and nothing waits for \"Show now\"", async () => {
    await mount(undefined, saying(OLD));
    expect(onScreen()).toContain(OLD);
    await select();
    await changed(corrected());
    expect(onScreen()).not.toContain(OLD);
    expect(onScreen()).toContain(FIXED);
    expect(line()).toBeNull();
    expect(host.querySelector("[data-public-note]")).toBeNull();
  });

  it("an ordinary new version still waits, also on a page that was corrected before", async () => {
    await mount(undefined, corrected());
    await select();
    await changed({ ...corrected(), main_answer_update: { updated_at: "2026-12-20T10:00:00.000Z", segments: [{ text: "Free, but only in towns." }] } });
    expect(line()?.textContent).toContain(WAITS);
    expect(onScreen()).not.toContain("Free, but only in towns.");
  });

  it("a second correction is drawn at once too, and takes the place of a version that waits", async () => {
    await mount(undefined, corrected(OLD));
    await select();
    await changed({ ...corrected(OLD), main_answer_update: { updated_at: "2026-12-20T10:00:00.000Z", segments: [{ text: "Free, but only in towns." }] } });
    expect(line()).not.toBeNull();
    await pass(TELL_GAP_MS);
    await changed(corrected());
    expect(onScreen()).not.toContain(OLD);
    expect(onScreen()).toContain(FIXED);
    expect(line()).toBeNull();
  });

  it("the words a person is typing are kept to copy, their own part alone, and no field repeats the old ones", async () => {
    signIn("a", "ana");
    await mount(undefined, saying(OLD));
    await click(host.querySelector("[data-several-box='o:0']"));
    await click(host.querySelector("[data-several-one]"));
    await write(view(), TYPED);
    expect(onScreen()).toContain(OLD);
    await changed(corrected());
    expect(onScreen()).not.toContain(OLD);
    expect(box()).toBeNull();
    expect(kept()).toEqual([TYPED]);
  });

  it("a dig on the old words that was not sent yet is not sent", async () => {
    signIn("a", "ana");
    await mount(undefined, saying(OLD));
    await click(host.querySelector("[data-several-box='o:0']"));
    await click(host.querySelector("[data-several-one]"));
    await startDig();
    expect(readDigUndo()).toHaveLength(1);
    await changed(corrected());
    await pass(DIG_UNDO_MS * 2);
    expect(lane.submit).not.toHaveBeenCalled();
    expect(onScreen()).not.toContain(OLD);
  });

  it("several cards in one press: while the first is on its way, the next in line is not sent any more", async () => {
    signIn("a", "ana");
    await mount(undefined, saying(OLD));
    await click(host.querySelector("[data-several-box='o:1']"));
    await click(host.querySelector("[data-several-box='o:0']"));
    const first = Promise.withResolvers<unknown>();
    lane.submit.mockImplementation(() => first.promise);
    await click(host.querySelector("[data-several-start]"));
    await pass(DIG_UNDO_MS + 1);
    expect(lane.submit).toHaveBeenCalledTimes(1);
    await changed(corrected());
    expect(onScreen()).not.toContain(OLD);
    first.resolve({ kind: "STARTED", runId: "r-9" });
    await flush();
    await pass(DIG_UNDO_MS);
    expect(lane.submit).toHaveBeenCalledTimes(1);
    expect(onScreen()).not.toContain(OLD);
  });

  it("a press the server refuses because of the correction: the page is the corrected one, the reason is said, and the typed words are there to copy", async () => {
    signIn("a", "ana");
    await mount(undefined, saying(OLD));
    await click(host.querySelector("[data-several-box='o:0']"));
    await click(host.querySelector("[data-several-one]"));
    await write(view(), TYPED);
    lane.submit.mockImplementation(async () => ({ kind: "REFUSED", message: "It has changed.", typed: [{ of: "VIEW", text: TYPED }], pageChanged: { cause: "PUBLIC_DIG_POINT_CHANGED" } }));
    serverHolds = corrected();
    await startDig();
    await pass(DIG_UNDO_MS + 1);
    await flush();
    expect(lane.submit).toHaveBeenCalledTimes(1);
    expect(onScreen()).toContain(FIXED);
    expect(onScreen()).not.toContain(OLD);
    expect(onScreen()).toContain("It has changed.");
    expect(onScreen()).toContain(TYPED);
  });

  it("the page stays scrolled where it was, though all of it was taken off in between", async () => {
    await mount(undefined, saying(OLD));
    await act(async () => { host.querySelector<HTMLElement>("[data-public-page]")!.focus(); });
    let top = 900;
    vi.spyOn(window, "scrollY", "get").mockImplementation(() => top);
    const scrolled = vi.spyOn(window, "scrollTo").mockImplementation(((to: ScrollToOptions) => { top = to.top!; }) as typeof window.scrollTo);
    // What had focus went; the page that came back takes it, and the browser goes to its top.
    vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(() => { top = 0; });
    await changed(corrected());
    expect(onScreen()).toContain(FIXED);
    expect(scrolled).toHaveBeenCalled();
    expect(top).toBe(900);
  });
});

describe("linked cards under the question, while the page stays open", () => {
  const [ONE, OTHER] = ["Small towns were barely studied.", "Drivers were not asked."] as const;
  const MINE = " Ask the bus drivers first.";
  const linking = (more: Partial<PublicDebate> = {}): PublicDebate => {
    const base = page();
    return { ...base, cards_link: true, held_cards: [], answer: { ...base.answer, residual_objections: [ONE, OTHER, "Winter was left out."] }, ...more };
  };
  const field = (name: "TITLE" | "QUESTION"): HTMLTextAreaElement | null => host.querySelector(`[data-pick-field="${name}"]`);
  const picked = (): number => host.querySelectorAll("[data-pick-box]:checked").length;
  /** Two cards linked, their joined words written by an AI, and a sentence of the person's own added to the question. */
  const linkAndWrite = async (): Promise<void> => {
    await click(host.querySelector('[data-pick-box="o:0"]'));
    await click(host.querySelector('[data-pick-row="o:0"] [data-pick-act="link"]'));
    await click(host.querySelector('[data-pick-target="o:1"]'));
    await click(host.querySelector('[data-pick-act="write"]'));
    await write(field("QUESTION")!, `${field("QUESTION")!.value}${MINE}`);
    expect(picked()).toBe(2);
  };
  beforeEach(() => { signIn("a", "ana"); serverHolds = linking(); });

  it("nothing one person ticked, linked or wrote there is left for the next, and an AI's words for them are asked for anew", async () => {
    await mount(undefined, linking());
    await linkAndWrite();
    signIn("b", "ben");
    await see("visible");
    expect(lane.loadAnew).toHaveBeenCalled();
    expect(onScreen()).not.toContain(MINE.trim());
    await loadedAnew();
    expect(host.querySelectorAll("[data-pick-box]").length).toBeGreaterThan(2);
    expect([picked(), host.querySelector("[data-pick-group]")]).toEqual([0, null]);
    expect(onScreen()).not.toContain(MINE.trim());
    expect(onScreen()).not.toContain("Towns and drivers");
  });

  it("signed out: the words they changed are kept to copy, the title an AI wrote is not among them, and signing in again starts an empty list", async () => {
    await mount(undefined, linking());
    await linkAndWrite();
    signOutElsewhere();
    await see("visible");
    expect(host.querySelector("[data-pick-group]")).toBeNull();
    expect(kept()).toEqual([`Do small towns and drivers change it?${MINE}`]);
    signIn("c", "ana");
    await see("visible");
    expect(host.querySelectorAll("[data-pick-box]").length).toBeGreaterThan(2);
    expect([picked(), host.querySelector("[data-pick-group]")]).toEqual([0, null]);
    // The same two linked again: nothing an AI wrote before the sign-out stands in their boxes.
    await click(host.querySelector('[data-pick-box="o:0"]'));
    await click(host.querySelector('[data-pick-row="o:0"] [data-pick-act="link"]'));
    await click(host.querySelector('[data-pick-target="o:1"]'));
    expect(picked()).toBe(2);
    expect(onScreen()).not.toContain(JOINED.title);
  });

  it("the debate leaves its page: of the joined words only the part the person typed is kept", async () => {
    await mount(undefined, linking());
    await linkAndWrite();
    await leaves();
    expect(kept()).toEqual([MINE.trim()]);
    expect(onScreen()).not.toContain("small towns and drivers");
  });

  it.each([
    ["the person signs out", async () => { signOutElsewhere(); await see("visible"); }, true],
    ["the debate leaves its page", () => leaves(), true],
    ["another person signs in", async () => { signIn("b", "ben"); await see("visible"); }, false]
  ])("%s while an AI writes the words a pressed dig waits for: it is not sent, and is no dig of the page", async (_who, happens, said) => {
    let answer: (words: unknown) => void = () => undefined;
    lane.combine.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    lane.submit.mockImplementation(async () => ({ kind: "STARTED", runId: "99999999-9999-4999-8999-999999999999" }));
    await mount(undefined, linking());
    await click(host.querySelector('[data-pick-box="o:0"]'));
    await click(host.querySelector('[data-pick-row="o:0"] [data-pick-act="link"]'));
    await click(host.querySelector('[data-pick-target="o:1"]'));
    await click(host.querySelector("[data-several-start]"));
    await pass(DIG_UNDO_MS + 1);
    await flush();
    expect(lane.combine).toHaveBeenCalledOnce();
    expect(readDigUndo().map((entry) => entry.phase)).toEqual(["SENDING"]);
    await happens();
    await act(async () => answer(JOINED));
    await flush();
    expect(lane.submit).not.toHaveBeenCalled();
    // The note says so where the page stays; the next person is told nothing of it.
    expect(readDigUndo().map((entry) => entry.result)).toEqual(said ? [expect.objectContaining({ kind: "REFUSED", message: V4["v4.undo.cancelled"] })] : []);
  });

  it("the debate leaves after a refusal that named a card: the note no longer names it", async () => {
    await mount(undefined, linking());
    await linkAndWrite();
    lane.submit.mockImplementation(async () => ({ kind: "REFUSED", message: V4["v4.public.refusal.cardDigging"], pageChanged: { cause: null }, cardTaken: "DIGGING", takenCard: "o:1" }));
    await click(host.querySelector("[data-several-start]"));
    await pass(DIG_UNDO_MS + 1);
    await flush();
    const why = V4["v4.cards.linkedDigging"]!.replace("{card}", OTHER.slice(0, -1));
    expect(document.body.textContent).toContain(why);
    await leaves();
    expect(onScreen()).not.toContain(OTHER.slice(0, -1));
    expect(JSON.stringify(readDigUndo())).not.toContain(OTHER.slice(0, -1));
  });
});
