// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnswerIndexSchema, ContractHttpError, type AnswerIndex } from "@debateai/contract";
import { liveLineFetch, LiveLineStandIn } from "../../tools/v4-mock-api/live-line.js";
import { fetchWithSession, loadedAt, namesWho } from "../support/page-door.js";

/*
 * "My questions" follows what happens elsewhere by itself: a debate asked on the phone, one that ends, one deleted in another tab, a question
 * kept or started, a private copy. The tab's line says that the person's list changed, and each part of the page reads itself again, quietly.
 * And the page ends with its person's session. The line, the page and its parts are the real ones; the server is stood in, texts are made up.
 */
const api = vi.hoisted(() => ({
  index: null as unknown as (limit: number, offset: number) => Promise<unknown>,
  saved: null as unknown as () => Promise<unknown>,
  copies: null as unknown as () => Promise<unknown>,
  answer: null as unknown as (runId: string) => Promise<unknown>,
  session: null as unknown as () => Promise<unknown>,
  /** Every read made with the person's session, by name. */
  reads: [] as string[],
  loads: 0
}));
const client = vi.hoisted(() => {
  const read = (name: string, answer: (...args: never[]) => Promise<unknown>) => (...args: unknown[]) => { api.reads.push(name); return answer(...(args as never[])); };
  return {
    // With no session cookie the real client asks nothing (lib/contractClient.ts holdsNoSession).
    readSession: async () => {
      if (document.cookie !== "") api.reads.push("session");
      return api.session();
    },
    readAnswerIndex: read("list", (limit: number, offset: number) => api.index(limit, offset)),
    readDigLinks: read("links", async () => ({ parent: null, children: [] })),
    readRun: read("run", async () => ({ state: "RUNNING", hold_until: null })),
    readRunAnswer: read("answer", (runId: string) => api.answer(runId)),
    listSavedQuestions: read("saved", () => api.saved()),
    deleteSavedQuestion: read("delete", async () => undefined),
    keepSavedQuestion: read("keep", async () => undefined),
    readPrivateCopies: read("copies", () => api.copies())
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => "/debates" }));
vi.mock("@/components/AuthGate", () => ({ AuthGate: ({ children }: { children: (marker: string) => ReactNode }) => children("cookie-session") }));
vi.mock("@/lib/contractClient", async (original) => ({ ...await original<Record<string, unknown>>(), contractClient: client, validateSession: () => namesWho(() => client.readSession()) }));
vi.mock("@/lib/loadPageAnew", () => ({ loadPageForAnotherPerson: async () => { api.loads += 1; } }));

import { V4AllMaps } from "../../apps/ui/components/v4/V4AllMaps.js";
import { announceSessionChange } from "../../apps/ui/components/support/sessionChange.js";
import { HIDDEN_CLOSE_MS, LINGER_MS, LOOK_EVERY_MS, RETURN_LONGEST_MS, SETTLE_MS, TELL_GAP_MS } from "../../apps/ui/lib/v4/liveLine.js";
import { SESSION_ANSWER_LATE_MS } from "../../apps/ui/lib/v4/sessionDoubt.js";
import { SESSION_AGAIN_MS } from "../../apps/ui/lib/v4/usePageSession.js";
import { resetTabKept } from "../../apps/ui/lib/v4/tabKept.js";
import { freshTab } from "../support/v4-tab-kept.js";
import { useOwnListNews } from "../../apps/ui/lib/v4/useOwnListNews.js";
import { READ_AGAIN_LONGEST_MS, READ_AGAIN_MS } from "../../apps/ui/lib/v4/liveReading.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const EN = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/v4.json"), "utf8")) as Record<string, string>;
const NEW_DEBATE = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/newDebate.json"), "utf8")) as Record<string, string>;
const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const FERRY = "Should our town build a second ferry pier?";
const TRAM = "Should the city fund the tram line?";
const LIBRARY = "Should our library open on Sundays?";
const PAGE = "f1000000-0000-4000-8000-000000000001";

const done = (n: number, question: string, extra: Record<string, unknown> = {}) => ({
  answer_id: `a${id(n).slice(1)}`, run_ref: id(n), answer_version: 1, question_line: question, verdict_state: null, abstention: null, serve_state: "COMPOSED",
  staleness_state: "FRESH", builds_on_previous: false, created_at_sequence: n, models: ["m1"], dug_on_public: false, dug_from: null, ...extra
});
const open = (n: number, question: string, state = "RUNNING") =>
  ({ run_ref: id(n), question_line: question, state, terminal_reason: null, created_at_sequence: n, dug_on_public: false, dug_from: null });
const listOf = (items: unknown[], runs: unknown[] = []): AnswerIndex =>
  AnswerIndexSchema.parse({ items, open_runs: runs, limit: 32, offset: 0, total: items.length + runs.length });
const keptQuestion = (n: number, question: string) => ({ id: `5a1c0f3e-2b7d-4c9e-8f00-${String(n).padStart(12, "0")}`, question, saved_at: "2026-10-20T09:00:00.000Z" });

let line: LiveLineStandIn;
let root: Root | null = null;
let host: HTMLDivElement;
let visibility: DocumentVisibilityState = "visible";
/** The browser's one readable session cookie; "" for none. */
let cookie = "";
let serverList: AnswerIndex;
let serverSaved: unknown[];

const pass = async (ms: number): Promise<void> => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const flush = async (): Promise<void> => { for (let i = 0; i < 8; i += 1) await pass(0); };
async function mount(privateCopyOn = false): Promise<void> {
  loadedAt("/debates");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root!.render(<V4AllMaps catalog={EN} newDebateCatalog={NEW_DEBATE} locale="en" privateCopyOn={privateCopyOn} />));
  await flush();
  await pass(SETTLE_MS);
  await flush();
  api.reads = [];
}
/** Something of the person's list changed elsewhere, and the line says so. */
async function changed(): Promise<void> {
  line.change("LIST");
  await flush();
}
const cards = (): string[] => [...host.querySelectorAll("[data-maps-list] .mq-card a.cardLink")].map((link) => link.textContent ?? "");
const stateOf = (question: string): string | null => [...host.querySelectorAll("[data-maps-list] .mq-card")]
  .find((card) => card.querySelector("a.cardLink")?.textContent === question)?.querySelector(".mq-end [data-state]")?.getAttribute("data-state") ?? null;
const notStarted = (): string[] => [...host.querySelectorAll("[data-saved-line] h3")].map((one) => one.textContent ?? "");
const SESSION = (letter: string): string => `__Host-debateai-csrf=${letter.repeat(43)}`;
const signIn = (letter: string, account: string): void => {
  cookie = SESSION(letter);
  api.session = async () => ({ asker_id: account });
};
const signOutElsewhere = (): void => {
  cookie = "";
  api.session = async () => { throw new ContractHttpError("SESSION_REQUIRED", 401, "x", "SESSION_REQUIRED"); };
};
/** The browser puts the whole page away (pagehide), or takes it out again as it was (pageshow), at Back or Forward. */
const browserKeeps = (type: "pagehide" | "pageshow", persisted = true): void => {
  act(() => { window.dispatchEvent(Object.assign(new Event(type), { persisted })); });
};
/** The page is loaded anew: nothing of the open one is left. */
async function loadedAnew(): Promise<void> {
  await act(async () => root!.unmount());
  host.remove();
  resetTabKept();
  await mount();
}
/** What another tab's message, that who is signed in changed, does in this one. */
async function anotherTabSays(): Promise<void> {
  await act(async () => announceSessionChange());
  await flush();
}

beforeEach(() => {
  vi.useFakeTimers();
  freshTab();
  line = new LiveLineStandIn();
  visibility = "visible";
  signIn("a", "ana");
  api.reads = [];
  api.loads = 0;
  serverList = listOf([done(20, FERRY)], [open(30, TRAM)]);
  serverSaved = [];
  api.index = async () => structuredClone(serverList);
  api.saved = async () => ({ questions: structuredClone(serverSaved) });
  api.copies = async () => ({ copies: [], more: false });
  api.answer = async () => ({});
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  vi.spyOn(document, "cookie", "get").mockImplementation(() => cookie);
  vi.spyOn(document, "cookie", "set").mockImplementation(() => { cookie = ""; });
  vi.stubGlobal("fetch", fetchWithSession(liveLineFetch(line, () => cookie !== ""), () => api.session()));
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  await vi.advanceTimersByTimeAsync(LINGER_MS + SETTLE_MS);
  expect(line.openLines).toBe(0);
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("a change made elsewhere", () => {
  it("a question asked on another device is on the list by itself, over one line for the whole page, with nothing blinking away", async () => {
    await mount(true);
    expect(cards()).toEqual([TRAM, FERRY]);
    const [tram] = host.querySelectorAll(".mq-card");
    const seen: string[] = [];
    const watcher = new MutationObserver(() => seen.push(host.textContent ?? ""));
    watcher.observe(host, { childList: true, subtree: true, characterData: true });
    serverList = listOf([done(20, FERRY)], [open(40, LIBRARY, "WAITING"), open(30, TRAM)]);
    await changed();
    watcher.disconnect();
    expect(cards()).toEqual([LIBRARY, TRAM, FERRY]);
    expect(seen.length).toBeGreaterThan(0);
    for (const text of seen) expect(text).toContain(FERRY);
    expect(host.contains(tram!)).toBe(true);
    expect(line.openLines).toBe(1);
    expect(line.asked.filter((one) => !one.once)).toHaveLength(1);
  });

  it("a debate that ends says so; one that waits says it waits", async () => {
    await mount();
    expect(stateOf(TRAM)).toBe("WORKING");
    serverList = listOf([done(20, FERRY)], [open(30, TRAM, "WAITING")]);
    await changed();
    expect(stateOf(TRAM)).toBe("WAITING");
    serverList = listOf([done(30, TRAM), done(20, FERRY)]);
    await pass(TELL_GAP_MS);
    await changed();
    expect(stateOf(TRAM)).toBe("READY");
  });

  it("a debate deleted elsewhere leaves the list", async () => {
    await mount();
    serverList = listOf([done(20, FERRY)]);
    await changed();
    expect(cards()).toEqual([FERRY]);
    expect(host.textContent).not.toContain(TRAM);
  });

  it("the last one deleted: the page says there is none, as it does when it opens so", async () => {
    await mount();
    serverList = listOf([]);
    await changed();
    expect(host.textContent).toContain(EN["v4.maps.empty"]);
  });

  it("a question kept elsewhere joins \"Not started yet\", and one started or deleted elsewhere leaves it", async () => {
    serverSaved = [keptQuestion(1, LIBRARY)];
    await mount();
    expect(notStarted()).toEqual([LIBRARY]);
    serverSaved = [keptQuestion(2, "Should Bucharest build a second metro ring?"), keptQuestion(1, LIBRARY)];
    await changed();
    expect(notStarted()).toEqual(["Should Bucharest build a second metro ring?", LIBRARY]);
    serverSaved = [keptQuestion(2, "Should Bucharest build a second metro ring?")];
    await pass(TELL_GAP_MS);
    await changed();
    expect(notStarted()).toEqual(["Should Bucharest build a second metro ring?"]);
  });

  it("a question deleted on this page is not brought back by a read that was on its way", async () => {
    serverSaved = [keptQuestion(1, LIBRARY)];
    await mount();
    let answer: (list: unknown) => void = () => undefined;
    api.saved = () => new Promise((resolved) => { answer = resolved; });
    await changed();
    await act(async () => { host.querySelector<HTMLElement>("[data-saved-delete]")!.click(); });
    await pass(6_000);
    await flush();
    expect(api.reads).toContain("delete");
    expect(notStarted()).toEqual([]);
    answer({ questions: [keptQuestion(1, LIBRARY)] });
    await flush();
    expect(notStarted()).toEqual([]);
  });

  it("a Delete undone after a read had left the question out: it is back in its place, and the next read keeps it", async () => {
    const metro = keptQuestion(2, "Should Bucharest build a second metro ring?");
    serverSaved = [metro, keptQuestion(1, LIBRARY)];
    await mount();
    await act(async () => { host.querySelector<HTMLElement>(`[data-saved-id="${metro.id}"] [data-saved-delete]`)!.click(); });
    serverSaved = [keptQuestion(1, LIBRARY)];
    await changed();
    expect(notStarted()).toEqual([LIBRARY]);
    await act(async () => { host.querySelector<HTMLElement>(".v4Undo button")!.click(); });
    await flush();
    expect(notStarted()).toHaveLength(2);
    serverSaved = [metro, keptQuestion(1, LIBRARY)];
    await pass(TELL_GAP_MS);
    await changed();
    expect(notStarted()).toEqual([metro.question, LIBRARY]);
  });

  it("a private copy kept elsewhere joins the page", async () => {
    await mount(true);
    expect(host.querySelector("[data-private-copy-card]")).toBeNull();
    api.copies = async () => ({ copies: [{ public_ref: PAGE, question: "Should cities make public transport free?", page_state: "OPEN", copy: "KEPT", running: true, waiting: false }], more: false });
    await changed();
    expect(host.querySelector("[data-private-copy-card] a.cardLink")!.textContent).toBe("Should cities make public transport free?");
    api.copies = async () => { throw new ContractHttpError("SERVER_FAILURE", 500, "x", "SERVER_FAILURE"); };
    await pass(TELL_GAP_MS);
    await changed();
    // A read that fails takes nothing away, and says nothing.
    expect(host.querySelector("[data-private-copy-card]")).not.toBeNull();
    expect(host.querySelector("[data-private-copies-failed]")).toBeNull();
  });

  it("a dig on a public debate that its check then keeps private moves to the part after the list, with why", async () => {
    serverList = listOf([done(50, "Look deeper into this path.", { dug_on_public: true, dig_pick: "Fares pay the drivers" })]);
    api.answer = async () => ({ contribution: { public_ref: PAGE, state: "CHECKING" } });
    await mount();
    expect(host.querySelector("[data-maps-kept-off]")).toBeNull();
    api.answer = async () => ({ contribution: { public_ref: PAGE, state: "KEPT_PRIVATE_BY_REVIEW" } });
    await changed();
    expect(host.querySelector("[data-maps-kept-off] [data-shelf-kept-off]")!.textContent).toBe(EN["v4.public.digCard.keptByReview"]);
    api.reads = [];
    // Known now: it is not asked about again.
    await pass(TELL_GAP_MS);
    await changed();
    expect(api.reads).not.toContain("answer");
  });

  it("that leaves the page reading the same draws nothing", async () => {
    await mount();
    const drawnAgain = vi.fn();
    const watcher = new MutationObserver(drawnAgain);
    watcher.observe(host, { childList: true, subtree: true, characterData: true, attributes: true });
    await changed();
    watcher.disconnect();
    expect(api.reads.filter((name) => name === "list")).toHaveLength(1);
    expect(drawnAgain).not.toHaveBeenCalled();
  });

  it("focus stays on the card it was on, and an open \"Show all\" stays open", async () => {
    serverSaved = Array.from({ length: 7 }, (_, at) => keptQuestion(at + 1, `Question number ${at + 1}?`));
    await mount();
    await act(async () => { host.querySelector<HTMLElement>(".mq-all")!.click(); });
    const card = [...host.querySelectorAll<HTMLElement>("a.cardLink")].find((link) => link.textContent === FERRY)!;
    card.focus();
    serverList = listOf([done(20, FERRY)], [open(40, LIBRARY), open(30, TRAM)]);
    serverSaved = [keptQuestion(9, "One more?"), ...serverSaved];
    await changed();
    expect(document.activeElement).toBe(card);
    expect(notStarted()).toHaveLength(8);
  });

  it("a passage being selected, to copy it, stays selected while cards come and change around it", async () => {
    await mount();
    const title = [...host.querySelectorAll<HTMLElement>("a.cardLink")].find((link) => link.textContent === TRAM)!;
    window.getSelection()!.selectAllChildren(title);
    serverList = listOf([done(20, FERRY)], [open(40, LIBRARY), open(30, TRAM, "WAITING")]);
    await changed();
    expect([cards()[0], stateOf(TRAM)]).toEqual([LIBRARY, "WAITING"]);
    expect(window.getSelection()!.toString()).toBe(TRAM);
    expect(title.contains(window.getSelection()!.anchorNode)).toBe(true);
    window.getSelection()!.removeAllRanges();
  });

  it("while the tab is hidden nothing is read; it is up to date as the person comes back, also after the line had closed", async () => {
    await mount();
    visibility = "hidden";
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    serverList = listOf([done(20, FERRY)], [open(40, LIBRARY), open(30, TRAM)]);
    await changed();
    await pass(HIDDEN_CLOSE_MS + 60_000);
    expect(line.openLines).toBe(0);
    expect(api.reads.filter((name) => name === "list")).toEqual([]);
    visibility = "visible";
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await pass(RETURN_LONGEST_MS);
    await flush();
    expect(cards()).toEqual([LIBRARY, TRAM, FERRY]);
    expect(line.openLines).toBe(1);
  });
});

describe("the read again itself", () => {
  const read = vi.fn<() => Promise<string>>();
  const draw = vi.fn();
  function Part() {
    useOwnListNews({ on: true, read, same: (next) => next === "as before", draw });
    return null;
  }
  beforeEach(async () => {
    read.mockReset().mockResolvedValue("as before");
    draw.mockReset();
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    await act(async () => root!.render(<Part />));
    await pass(SETTLE_MS);
    await flush();
    read.mockClear();
  });

  it("what the page already shows is not put on it again; anything else is", async () => {
    await changed();
    expect(read).toHaveBeenCalledTimes(1);
    expect(draw).not.toHaveBeenCalled();
    read.mockResolvedValue("something new");
    await pass(TELL_GAP_MS);
    await changed();
    expect(draw.mock.calls).toEqual([["something new"]]);
  });

  it("the browser holds no session any more, and nobody has said so yet: a read put off for later is not sent", async () => {
    read.mockRejectedValue(new Error("offline"));
    await changed();
    expect(read).toHaveBeenCalledTimes(1);
    cookie = "";
    await pass(READ_AGAIN_LONGEST_MS * 4);
    expect(read).toHaveBeenCalledTimes(1);
  });
});

describe("a read that fails", () => {
  it("busy (429): the list stays as it is without a word, and the read is tried again later", async () => {
    await mount();
    serverList = listOf([done(20, FERRY)], [open(40, LIBRARY), open(30, TRAM)]);
    api.index = async () => { throw new ContractHttpError("RATE_LIMITED", 429, "x", "RATE_LIMITED"); };
    await changed();
    expect(cards()).toEqual([TRAM, FERRY]);
    expect(host.textContent).not.toContain(EN["v4.maps.failed"]);
    api.index = async () => structuredClone(serverList);
    await pass(READ_AGAIN_MS * 1.25);
    await flush();
    expect(cards()).toEqual([LIBRARY, TRAM, FERRY]);
  });

  it("the session is over (401): it is not tried again", async () => {
    await mount();
    api.index = async () => { throw new ContractHttpError("SESSION_REQUIRED", 401, "x", "SESSION_REQUIRED"); };
    await changed();
    api.reads = [];
    await pass(READ_AGAIN_LONGEST_MS * 4);
    expect(api.reads.filter((name) => name === "list")).toEqual([]);
  });

  it("a page whose first read failed heals by itself", async () => {
    api.index = async () => { throw new Error("offline"); };
    await mount();
    expect(host.textContent).toContain(EN["v4.maps.failed"]);
    api.index = async () => structuredClone(serverList);
    await changed();
    expect(cards()).toEqual([TRAM, FERRY]);
    expect(host.textContent).not.toContain(EN["v4.maps.failed"]);
  });

  it("an answer that comes in after a newer one is not drawn over it", async () => {
    const answers: ((list: AnswerIndex) => void)[] = [];
    const old = serverList;
    api.index = () => new Promise((resolved) => { answers.push(resolved as (list: AnswerIndex) => void); });
    await mount();
    expect(answers).toHaveLength(1);
    await changed();
    expect(answers).toHaveLength(2);
    await act(async () => { answers[1]!(listOf([done(20, FERRY)])); });
    await flush();
    expect(cards()).toEqual([FERRY]);
    await act(async () => { answers[0]!(old); });
    await flush();
    expect(cards()).toEqual([FERRY]);
  });
});

describe("who is signed in", () => {
  const nothingOfTheirs = (): void => {
    for (const text of [FERRY, TRAM, LIBRARY]) expect(host.textContent).not.toContain(text);
  };

  it("signed out in another tab: all of the page leaves at once for the way to sign in, and nothing more is read", async () => {
    serverSaved = [keptQuestion(1, LIBRARY)];
    await mount();
    signOutElsewhere();
    await anotherTabSays();
    nothingOfTheirs();
    expect(api.reads).toEqual([]);
    expect(host.querySelector<HTMLAnchorElement>(".st-gate a.btn")!.getAttribute("href")).toMatch(/^\/login/u);
    api.reads = [];
    await changed();
    await pass(READ_AGAIN_LONGEST_MS * 4);
    expect(api.reads).toEqual([]);
  });

  it("the session ended and no tab says so: the line hears it, the page leaves at once, and the next person sees nothing of it", async () => {
    // A session of its own: the tab's line does not ask with an ended one again.
    signIn("y", "ana");
    let over = false;
    vi.stubGlobal("fetch", fetchWithSession(liveLineFetch(line, () => cookie !== "" && !over), () => api.session()));
    await mount();
    over = true;
    api.session = async () => { throw new ContractHttpError("SESSION_REQUIRED", 401, "x", "SESSION_REQUIRED"); };
    line.closeAll();
    await pass(LOOK_EVERY_MS);
    nothingOfTheirs();
    expect(host.querySelector(".st-gate")).not.toBeNull();
    expect(api.reads).toEqual([]);
    // Whoever signs in next, in another tab: every step of the page on the way to their list is looked at.
    over = false;
    signIn("x", "bogdan");
    const seen: string[] = [];
    const watcher = new MutationObserver(() => seen.push(host.textContent ?? ""));
    watcher.observe(host, { childList: true, subtree: true, characterData: true });
    serverList = listOf([done(70, "Should the harbour be dredged?")]);
    await anotherTabSays();
    watcher.disconnect();
    // The next person's page is another load's.
    expect(api.loads).toBe(1);
    expect(host.textContent).toBe("");
    expect(api.reads).not.toContain("list");
    await loadedAnew();
    expect(cards()).toEqual(["Should the harbour be dredged?"]);
    for (const text of seen) for (const words of [TRAM, FERRY]) expect(text).not.toContain(words);
  });

  it("signed out in this tab: the page is empty until the sign-out itself has left it", async () => {
    await mount();
    signOutElsewhere();
    await act(async () => { window.dispatchEvent(new CustomEvent("debateai:staff-session-ended", { detail: { ended: true } })); });
    await flush();
    nothingOfTheirs();
    expect(host.querySelector(".st-gate")).toBeNull();
  });

  it("somebody else signed in: the last person's list goes, nothing is read for the next one here, and the page is loaded anew for them", async () => {
    await mount();
    serverList = listOf([done(70, "Should the harbour be dredged?")]);
    signIn("b", "bogdan");
    await anotherTabSays();
    expect(host.textContent).toBe("");
    expect(api.loads).toBe(1);
    // Who is signed in is asked, by the page and for what the tab keeps, and nothing else.
    expect([...new Set(api.reads)]).toEqual(["session"]);
    await loadedAnew();
    expect(cards()).toEqual(["Should the harbour be dredged?"]);
    nothingOfTheirs();
  });

  it("put away by the browser and taken out again: nothing of the list is on the page until it has been read again", async () => {
    serverSaved = [keptQuestion(1, LIBRARY)];
    await mount(true);
    expect(notStarted()).toEqual([LIBRARY]);
    browserKeeps("pagehide");
    for (const words of [TRAM, FERRY, LIBRARY]) expect(host.textContent).not.toContain(words);
    serverList = listOf([done(20, FERRY)]);
    serverSaved = [];
    // A browser may show the page without having told it that it was put away.
    browserKeeps("pageshow");
    expect(host.textContent).not.toContain(TRAM);
    await flush();
    expect(cards()).toEqual([FERRY]);
    expect(notStarted()).toEqual([]);
  });

  it("a session only renewed changes nothing", async () => {
    await mount();
    const before = host.innerHTML;
    signIn("c", "ana");
    await anotherTabSays();
    expect(host.innerHTML).toBe(before);
    expect(api.reads.filter((name) => name === "list")).toEqual([]);
  });

  it("signed out in this tab: the list is off the page before the sign-out goes on", async () => {
    await mount();
    signOutElsewhere();
    let left = "";
    await act(async () => {
      window.dispatchEvent(new CustomEvent("debateai:staff-session-ended", { detail: { ended: true } }));
      left = host.textContent ?? "";
    });
    for (const words of [TRAM, FERRY]) expect(left).not.toContain(words);
  });

  it("the server takes long to say whose a new session is, or cannot: the list steps off, and the right one comes with the answer", async () => {
    await mount();
    signIn("b", "bogdan");
    let answer: () => void = () => undefined;
    api.session = () => new Promise((_done, failed) => { answer = () => failed(new ContractHttpError("BUSY", 503, "x", "BUSY")); });
    await anotherTabSays();
    await pass(SESSION_ANSWER_LATE_MS - 1);
    expect(cards()).toEqual([TRAM, FERRY]);
    await pass(1);
    nothingOfTheirs();
    expect(host.textContent).toBe(NEW_DEBATE["newDebate.checkingSession"]);
    await act(async () => answer());
    await flush();
    nothingOfTheirs();
    serverList = listOf([done(70, LIBRARY)]);
    api.session = async () => ({ asker_id: "bogdan" });
    await pass(2 * SESSION_AGAIN_MS);
    await flush();
    expect(api.loads).toBe(1);
    nothingOfTheirs();
    await loadedAnew();
    expect(cards()).toEqual([LIBRARY]);
  });

  it("the new session was given up again before the answer came: the page shows whose it is", async () => {
    await mount();
    signIn("b", "bogdan");
    api.session = () => new Promise(() => undefined);
    await anotherTabSays();
    await pass(SESSION_ANSWER_LATE_MS);
    nothingOfTheirs();
    signIn("a", "ana");
    // Nobody has to say again who that is.
    api.session = () => new Promise(() => undefined);
    await anotherTabSays();
    expect(cards()).toEqual([TRAM, FERRY]);
  });

  it("a session that could not be read as the page opened is no sign-out", async () => {
    api.session = async () => { throw new Error("offline"); };
    await mount();
    expect(cards()).toEqual([TRAM, FERRY]);
    signOutElsewhere();
    await anotherTabSays();
    nothingOfTheirs();
    expect(host.querySelector(".st-gate")).not.toBeNull();
  });
});
