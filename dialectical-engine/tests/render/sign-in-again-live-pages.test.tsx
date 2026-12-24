// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import { liveLineFetch, LiveLineStandIn } from "../../tools/v4-mock-api/live-line.js";
import { fetchWithSession, loadedAt, namesWho } from "../support/page-door.js";
import { holdSessionCookies } from "../support/sessionCookie.js";

/*
 * A page that follows its person's session, and the dialog that asks for an ended sign-in, together. While the dialog is open it has the page:
 * nothing typed goes, whoever signs in elsewhere. With no dialog, another person's sign-in takes everything of the last one off the page and
 * out of the tab's history, and the page is loaded anew. The pages, their session, the dialog's engine and the emptying are the real ones.
 */
const ROOM = vi.hoisted(() => ({ room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: "PLUS", settings_version: 31,
  start_step: { lists: "ON", widths: { options: [3, 5, 7], default: 5 }, share_by_paths: [6, 9, 12, 15, 18, 21, 24] } }));
const server = vi.hoisted(() => ({ account: null as string | null, load: null as unknown as () => void, reads: [] as string[], refusal: null as unknown as () => Error,
  lists: {} as Record<string, readonly string[]> }));
const client = vi.hoisted(() => {
  const own = (name: string, answer: () => unknown) => async () => {
    // Every request but the one that says who is signed in goes through the page's door, as the real client's do.
    if (name !== "session" && (await (await import("../support/page-door.js")).throughTheDoor()) === "REFUSED") throw server.refusal();
    server.reads.push(`${name} as ${server.account}`);
    if (server.account === null) throw server.refusal();
    return answer();
  };
  const row = (question: string, n: number) => ({ run_ref: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, question_line: question, state: "RUNNING",
    terminal_reason: null, created_at_sequence: n, dug_on_public: false, dug_from: null });
  return {
    readSession: own("session", () => ({ asker_id: server.account })),
    getLegalStatus: async () => ({ must_accept: [] }),
    readAnswerIndex: own("list", () => { const open = (server.lists[server.account!] ?? []).map(row); return { items: [], open_runs: open, limit: 32, offset: 0, total: open.length }; }),
    readDigLinks: async () => ({ parent: null, children: [] }),
    readRun: async () => ({ state: "RUNNING", hold_until: null }),
    listSavedQuestions: async () => ({ questions: [] }),
    readPrivateCopies: async () => ({ copies: [], more: false }),
    readAskRoom: async () => ROOM,
    clarifyAsk: async () => ({ source: "NONE" })
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => "/debates" }));
vi.mock("@/components/AuthGate", () => ({ AuthGate: ({ children }: { children: (marker: string) => ReactNode }) => children("cookie-session") }));
vi.mock("@/lib/ageConfirmation", () => ({ ageConfirmationHref: () => "/", ageConfirmationRequired: async () => false }));
vi.mock("@/components/v4/V4Header", () => ({ V4Header: ({ session }: { session?: string }) => <header data-session={session} /> }));
vi.mock("@/lib/v4/useV4Ask", () => ({
  useV4Ask: () => ({ planTier: "premium", freePublicNotice: false, room: ROOM, submitting: false, dialogs: null, submit: vi.fn(), refreshRoom: async () => ROOM,
    ensureConsent: async () => true, flagsCrisis: () => false, offerCrisisHelp: () => false, readsAsCrisisNow: () => false })
}));
vi.mock("@/lib/contractClient", async (original) => ({ ...await original<Record<string, unknown>>(), contractClient: client, validateSession: () => namesWho(() => client.readSession()) }));
vi.mock("@/lib/loadPageAnew", async (original) => {
  const own = await original<typeof import("../../apps/ui/lib/loadPageAnew.js")>();
  const anew = (): Promise<void> => own.loadPageForAnotherPerson(() => { server.load(); });
  return { ...own, loadPageForAnotherPerson: anew, loadMovedPageAnew: () => { void anew(); } };
});

import { V4AllMaps } from "../../apps/ui/components/v4/V4AllMaps.js";
import { V4AskClient } from "../../apps/ui/components/v4/V4AskClient.js";
import { announceSessionChange, onConversationReset } from "../../apps/ui/components/support/sessionChange.js";
import { askSignInAgain, closeSignInAgain, hostSignInAgain, readSignInAgain, signInAgainPageOpened } from "../../apps/ui/lib/signInAgain.js";
import { signInDialogIsOpen } from "../../apps/ui/lib/signInMoment.js";
import { resetTabKept, TAB_KEPT_ITEM } from "../../apps/ui/lib/v4/tabKept.js";
import { SESSION_ANSWER_LATE_MS } from "../../apps/ui/lib/v4/sessionDoubt.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const messages = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const FERRY = "Should our town build a second ferry pier?";
const MARKET = "Should the market move?";
const TYPED = "Should I move to Lisbon next year?";
const load = vi.fn();
let sessions = 0;
let cookies: Readonly<{ drop(): void }> | null = null;
let unhost: () => void = () => undefined;
let root: Root | null = null;
let host: HTMLDivElement;
/** What the emptied page listens with until it is gone. */
const deaf: EventListenerOrEventListenerObject[] = [];

const settle = async (ms = 0): Promise<void> => {
  await act(async () => { await new Promise((done) => setTimeout(done, ms)); for (let i = 0; i < 10; i += 1) await new Promise((done) => setTimeout(done, 0)); });
};
const holds = (account: string | null): void => {
  cookies?.drop();
  cookies = account === null ? null : holdSessionCookies(sessions += 1);
  server.account = account;
};
/** Somebody signs in (or out) in another tab of this browser. */
const elsewhere = async (account: string | null): Promise<void> => { holds(account); await act(async () => { announceSessionChange(); }); await settle(); };
/** The sign-in ended on the server, and something the person pressed is refused, so the dialog asks. */
const pressRefused = async (): Promise<Readonly<{ answer: Promise<string> }>> => {
  holds(null);
  const answer = askSignInAgain({ pressedAtMs: Date.now() });
  await settle();
  expect(readSignInAgain()?.step).toBe("SIGNED_OUT");
  // In an object: an async function would wait for the answer itself.
  return { answer };
};
const box = (): HTMLTextAreaElement | null => host.querySelector("textarea");
async function type(text: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box()!, text);
    box()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}
const askPage = (): ReactNode => <V4AskClient catalog={messages("v4")} homeCatalog={messages("home")} newDebateCatalog={messages("newDebate")} billingCatalog={{}}
  locale="en" crisisCountryHint={null} initialQuestion="" initialLevel="plain" />;
const myQuestions = (): ReactNode => <V4AllMaps catalog={messages("v4")} newDebateCatalog={messages("newDebate")} locale="en" />;
/** The page as a full load opens it, for whoever is signed in now. */
async function opens(page: () => ReactNode): Promise<void> {
  loadedAt("/debates");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root!.render(page()));
  signInAgainPageOpened("/debates");
  await settle();
}
function historyIsThePagesAgain(): void {
  Reflect.deleteProperty(window.history, "pushState");
  Reflect.deleteProperty(window.history, "replaceState");
  for (const listener of deaf.splice(0)) window.removeEventListener("popstate", listener, { capture: true });
}
async function loadedAnew(page: () => ReactNode): Promise<void> {
  await act(async () => root!.unmount());
  host.remove();
  resetTabKept();
  historyIsThePagesAgain();
  await opens(page);
}
/** Every state of the page from now on, as text and as what stands in its boxes. */
function watched(): () => string[] {
  const texts: string[] = [];
  const note = (): void => { texts.push([document.body.textContent, ...[...document.querySelectorAll("textarea")].map((field) => field.value)].join("\n")); };
  const watcher = new MutationObserver(note);
  watcher.observe(document.body, { childList: true, subtree: true, characterData: true });
  return () => { note(); watcher.disconnect(); return texts; };
}

beforeEach(() => {
  load.mockReset();
  server.load = load;
  server.reads = [];
  server.refusal = () => new ContractHttpError("SESSION_REQUIRED", 401, "x", "SESSION_REQUIRED");
  server.lists = { ana: [FERRY], bogdan: [MARKET] };
  window.history.replaceState(null, "", "/debates");
  holds("ana");
  const line = new LiveLineStandIn();
  vi.stubGlobal("fetch", fetchWithSession(liveLineFetch(line, () => server.account !== null), async () => {
    if (server.account === null) throw server.refusal();
    return { asker_id: server.account };
  }));
  const add = window.addEventListener.bind(window) as typeof window.addEventListener;
  vi.spyOn(window, "addEventListener").mockImplementation((...[name, listener, how]: Parameters<typeof window.addEventListener>) => {
    if (name === "popstate" && typeof how === "object" && how.capture === true) deaf.push(listener);
    add(name, listener, how);
  });
  unhost = hostSignInAgain({
    client: client as never, later: () => () => undefined, loadAnew: load,
    onSignInChange: (listener) => onConversationReset((reason) => { if (reason === "session-change") listener(); })
  });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  unhost();
  document.body.replaceChildren();
  historyIsThePagesAgain();
  cookies?.drop();
  cookies = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the ask page, with the sign-in dialog open", () => {
  it("somebody else signs in elsewhere, and then the page's own person: the words are there all along, and her list is back", async () => {
    await opens(askPage);
    expect(host.textContent).toContain(FERRY);
    await type(TYPED);
    const field = box()!;
    const { answer } = await pressRefused();
    await elsewhere("bogdan");
    await settle(SESSION_ANSWER_LATE_MS + 50);
    expect(signInDialogIsOpen()).toBe(true);
    expect(readSignInAgain()?.step).toBe("OTHER_ACCOUNT");
    expect(load).not.toHaveBeenCalled();
    expect(box()).toBe(field);
    expect(field.value).toBe(TYPED);
    expect(document.body.textContent).not.toContain(MARKET);
    server.lists.ana = [FERRY, "Should the city fund the tram line?"];
    await elsewhere("ana");
    expect(await answer).toBe("GO_ON");
    await settle();
    expect(load).not.toHaveBeenCalled();
    expect(box()).toBe(field);
    expect(field.value).toBe(TYPED);
    expect(host.querySelector("header")!.getAttribute("data-session")).toBe("IN");
    expect(host.textContent).toContain(FERRY);
  });

  it("closed with nobody signed in: the list goes then, once, and the words stay", async () => {
    await opens(askPage);
    await type(TYPED);
    const { answer } = await pressRefused();
    // The tab is looked at meanwhile, twice.
    await act(async () => { window.dispatchEvent(new Event("focus")); window.dispatchEvent(new Event("focus")); });
    await settle();
    expect(host.querySelector("header")!.getAttribute("data-session")).toBe("IN");
    expect(host.textContent).toContain(FERRY);
    await act(async () => { closeSignInAgain(); });
    expect(await answer).toBe("CLOSED");
    await settle();
    expect(host.querySelector("header")!.getAttribute("data-session")).toBe("OUT");
    expect(host.textContent).not.toContain(FERRY);
    expect(box()!.value).toBe(TYPED);
    expect(load).not.toHaveBeenCalled();
  });
});

describe("with no dialog, somebody else signs in", () => {
  it("a question typed and Next pressed: it is not in their box, by Back neither, and nothing of the last person's lists is seen", async () => {
    await opens(askPage);
    await type(TYPED);
    await act(async () => { host.querySelector<HTMLButtonElement>(".a4AskActions .a4StartBarNext")!.click(); });
    await settle();
    // The words are in what this tab keeps; its place in the browser's history names only their key.
    expect(window.sessionStorage.getItem(TAB_KEPT_ITEM)).toContain(TYPED);
    expect(JSON.stringify(window.history.state)).not.toContain(TYPED);
    expect(host.querySelector(".a4AskReadTitle")).not.toBeNull();
    // The browser's list of this tab's places: the first step, and the one it is at.
    vi.stubGlobal("navigation", { currentEntry: { index: 1 }, entries: () => [{ sameDocument: true }, { sameDocument: true }] });
    await elsewhere("bogdan");
    expect(JSON.stringify({ ...window.sessionStorage })).not.toContain(TYPED);
    const texts = watched();
    await act(async () => { await vi.waitFor(() => { expect(load).toHaveBeenCalledTimes(1); }, 4_000); });
    vi.stubGlobal("navigation", undefined);
    await loadedAnew(askPage);
    expect(host.textContent).toContain(MARKET);
    expect(box()!.value).toBe("");
    await act(async () => { const moved = new Promise((done) => window.addEventListener("popstate", done, { once: true })); window.history.back(); await moved; });
    await settle();
    expect(box()!.value).toBe("");
    expect(JSON.stringify([window.history.state, { ...window.sessionStorage }])).not.toContain(TYPED);
    for (const text of texts()) for (const hers of [TYPED, FERRY]) expect(text).not.toContain(hers);
    expect(server.reads.filter((read) => read === "list as bogdan").length).toBeGreaterThan(0);
  });

  it("My questions: the last person's list goes at once, and the load brings the next one's, not a refusal", async () => {
    await opens(myQuestions);
    expect(host.textContent).toContain(FERRY);
    server.reads = [];
    await elsewhere("bogdan");
    expect(host.textContent).toBe("");
    // An open page asks nothing for somebody else.
    expect(server.reads).not.toContain("list as bogdan");
    await vi.waitFor(() => { expect(load).toHaveBeenCalledTimes(1); });
    await loadedAnew(myQuestions);
    expect(host.textContent).toContain(MARKET);
    expect(host.textContent).not.toContain(FERRY);
    expect(host.querySelector(".st-gate")).toBeNull();
  });
});
