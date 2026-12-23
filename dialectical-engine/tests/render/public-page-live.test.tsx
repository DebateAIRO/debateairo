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
  /** Every read made with the person's session, by name. */
  own: [] as string[]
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
    readReadingLevel: async () => ({ reading_level: "plain" }),
    saveReadingLevel: async () => ({ reading_level: "plain" })
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/components/support/SupportWidget", () => ({ SupportWidget: () => null }));
vi.mock("@/lib/contractClient", async (original) => ({ ...await original<Record<string, unknown>>(), contractClient: client, validateSession: () => client.readSession() }));
vi.mock("@/lib/v4/useV4Ask", () => ({
  useV4Ask: () => ({ planTier: "premium", room: null, submit: (...args: unknown[]) => lane.submit(...args), submitting: false, dialogs: null,
    flagsCrisis: () => false, ensureConsent: async () => true, offerCrisisHelp: () => false })
}));

import { PublicDebatePageClient } from "../../apps/ui/app/public/debate/[id]/PublicDebatePageClient.js";
import { announceSessionChange, installSessionChangeReceiver } from "../../apps/ui/components/support/sessionChange.js";
import { HIDDEN_CLOSE_MS, LINGER_MS, LOOK_EVERY_MS, RETURN_LONGEST_MS, SETTLE_MS, SILENT_DEAD_MS, TELL_GAP_MS } from "../../apps/ui/lib/v4/liveLine.js";
import { readDigUndo, resetDigUndo } from "../../apps/ui/lib/v4/digUndo.js";
import { rememberPublicDig, resetPublicDigs } from "../../apps/ui/lib/v4/publicDig.js";
import { STILL_HERE_MS } from "../../apps/ui/lib/v4/useOncePersonActs.js";
import { PUBLIC_REF, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const V4 = v4English as Record<string, string>;
const page = (question?: string): PublicDebate => {
  const seeded = PublicDebateSchema.parse(structuredClone(seedPublicDebates().find((debate) => debate.public_ref === PUBLIC_REF)!));
  return question === undefined ? seeded : { ...seeded, question };
};
const NEW = "Should cities make public transport free everywhere?";
const NEWER = "Should every town make public transport free?";
const PATH = "path:p-fares";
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
async function mount(token = server.publicToken(PUBLIC_REF)): Promise<void> {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root!.render(<PublicDebatePageClient debate={page()} liveToken={token} locale="en" storyLocale="en" storyCatalog={publicEnglish}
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
  lane.own = [];
  lane.readPublicDebate.mockReset().mockImplementation(async () => structuredClone(serverHolds));
  lane.readOwnPublicDebate.mockReset().mockImplementation(async () => ({ run_id: null }));
  lane.submit.mockReset();
  signOutElsewhere();
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  vi.spyOn(document, "cookie", "get").mockImplementation(() => cookie);
  vi.spyOn(document, "cookie", "set").mockImplementation(() => { cookie = ""; });
  vi.stubGlobal("fetch", liveLineFetch(server, () => cookie !== ""));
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
    const card = (): Element | null => host.querySelector(`[data-row="${PATH}"], [data-row^="${PATH}@"]`);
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

describe("the debate leaves the site", () => {
  it.each([
    ["hidden for a review", 410, "DEBATE_UNDER_REVIEW", V4["v4.public.underReview"]!],
    ["made private", 404, "DEBATE_NOT_FOUND", V4["v4.public.refusal.notPublic"]!]
  ])("%s: it goes at once, whatever is open; the words typed are there to copy, and the page stops listening", async (_what, status, code, says) => {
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
    expect(server.openLines).toBe(0);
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
    signIn("b", "ben");
    lane.own = [];
    await see("visible");
    expect(box()).toBeNull();
    expect(host.querySelector("[data-public-dig-open]")).not.toBeNull();
    expect(host.textContent).not.toContain("Ana's own");
    expect(kept()).toEqual([TYPED]);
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
    signIn("b", "ben");
    await see("visible");
    expect(host.querySelectorAll("[data-several-box]").length).toBeGreaterThan(1);
    expect(host.querySelectorAll("[data-several-box]:checked")).toHaveLength(0);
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
});

it("a person's own dig: its card reads again when the line says that something of theirs moved, once", async () => {
  signIn("a", "ana");
  await mount();
  await click(host.querySelector(`[data-row="${PATH}"], [data-row^="${PATH}@"]`));
  await act(async () => rememberPublicDig({ childRunId: "r-1", publicRef: PUBLIC_REF, pathRef: "p-fares", digRef: null, startedAt: new Date().toISOString(), notJoined: false,
    before: "", first: TYPED, firstIsAi: false }));
  await pass(SETTLE_MS);
  expect(host.querySelector("[data-public-dig-card]")).not.toBeNull();
  lane.own = [];
  server.change("LIST");
  await flush();
  expect(lane.own.filter((name) => name === "readRun")).toHaveLength(1);
});
