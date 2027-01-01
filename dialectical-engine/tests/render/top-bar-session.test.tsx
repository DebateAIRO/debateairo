// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import { setPathname } from "next/navigation";
import { I18nProvider } from "../../apps/ui/lib/i18n/I18nProvider.js";
import chrome from "../../apps/ui/messages/en/chrome.json" with { type: "json" };
import { resetTabKept } from "../../apps/ui/lib/v4/tabKept.js";
import { announceSessionChange, installSessionChangeReceiver } from "../../apps/ui/components/support/sessionChange.js";
import { sessionForgotten } from "../../apps/ui/lib/sessionForgotten.js";
import { holdSessionCookies } from "../support/sessionCookie.js";
import { namesWho } from "../support/page-door.js";

/*
 * Whose name and whose quota figure the site's top bar shows, on a computer that several people use: never the last person's to the next, and
 * neither while nobody can say who is signed in.
 */
const server = vi.hoisted(() => ({
  session: null as unknown as () => Promise<unknown>, account: null as unknown as () => Promise<unknown>, logout: null as unknown as () => Promise<void>,
  usage: null as unknown as () => Promise<unknown>,
  reads: 0, accountReads: 0
}));
vi.mock("@/lib/api", async (original) => ({
  ...await original<typeof import("../../apps/ui/lib/api.js")>(),
  contractClient: {
    readSession: () => { server.reads += 1; return namesWho(() => server.session()); },
    readAccountEmail: () => { server.accountReads += 1; return server.account(); },
    logout: () => server.logout(),
    getBillingUsage: () => server.usage()
  }
}));
import { SESSION_ANSWER_LATE_MS } from "../../apps/ui/lib/v4/sessionDoubt.js";
import { TopBar } from "../../apps/ui/components/TopBar.js";

const failure = (status: number, serverCode: string | null = null): ContractHttpError =>
  new ContractHttpError(status === 0 ? "NETWORK_FAILURE" : "SERVER_FAILURE", status, "made up", serverCode);
const sessionOver = (): ContractHttpError => failure(401, "SESSION_REQUIRED");
const failing = (what: unknown) => async (): Promise<never> => { throw what; };
const isIn = (who: string) => async (): Promise<unknown> => ({ asker_id: who });
const isNamed = (pseudonym: string) => async (): Promise<unknown> => ({ email: "made-up@example.test", recovery_email: null, pending: null, pseudonym });

let root: Root;
let host: HTMLElement;
let cookies: { drop(): void };
let visibility: DocumentVisibilityState;
const pass = (ms: number): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const tell = (event: Event, target: EventTarget = window): Promise<void> => act(async () => { target.dispatchEvent(event); await vi.advanceTimersByTimeAsync(0); });
const holds = (session: number | null): void => { cookies.drop(); cookies = session === null ? { drop: () => undefined } : holdSessionCookies(session); };
const over = (): CustomEvent => new CustomEvent("debateai:staff-session-ended", { detail: { ended: true } });
const show = (hint?: "IN" | "OUT"): Promise<void> => act(async () => {
  root.render(<I18nProvider locale="en" catalog={chrome}><TopBar {...(hint === undefined ? {} : { sessionHint: hint })} /></I18nProvider>);
  await vi.advanceTimersByTimeAsync(0);
});
const account = (): HTMLButtonElement | null => host.querySelector(".topAccount button");
const uses = (percent: number) => async (): Promise<unknown> => ({ plan_id: "FREE", windows: [{ scope: "PERSON_MONTH", percent, resets_at: "2027-01-01T00:00:00.000Z" }] });
/** The quota figure on the bar, in the ring and in its open bars; "EMPTY": its place is held; null: no place. */
const quota = (): string | null => {
  const place = host.querySelector(".topQuota")!;
  return place.querySelector(".quotaHold") !== null ? "EMPTY" : place.querySelector("button.quota .num")?.textContent ?? null;
};
const logIn = (): Element | null => host.querySelector(".topLogIn");
/** What is on the screen: the account and whose, or "Log in", or neither. */
const bar = (): string => {
  expect(account() !== null && logIn() !== null).toBe(false);
  if (account() !== null) return `IN ${account()!.getAttribute("aria-label")!.split(": ")[1] ?? "no name"}`;
  return logIn() === null ? "NEITHER" : "LOG IN";
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
  cookies = holdSessionCookies(1);
  resetTabKept();
  setPathname("/help");
  Object.assign(server, { session: isIn("bogdan"), account: isNamed("Bogdan"), logout: async () => undefined, usage: failing(new Error("404: billing off")), reads: 0, accountReads: 0 });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await tell(over());
  await act(async () => root.unmount());
  cookies.drop();
  document.body.replaceChildren();
  resetTabKept();
  Reflect.deleteProperty(document, "visibilityState");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("whose name the bar shows", () => {
  it.each([
    ["the other tab says so", () => announceSessionChange()],
    ["nobody says so, and the tab is looked at", () => window.dispatchEvent(new Event("focus"))],
    ["nobody says so, and the tab is shown again", () => document.dispatchEvent(new Event("visibilitychange"))]
  ] as const)("Ana signed in in another tab (%s): his name goes and hers comes", async (_name, learns) => {
    await show("IN");
    expect(bar()).toBe("IN Bogdan");
    holds(2);
    Object.assign(server, { session: isIn("ana"), account: isNamed("Ana") });
    await act(async () => { learns(); await vi.advanceTimersByTimeAsync(0); });
    expect(bar()).toBe("IN Ana");
  });

  it.each([
    ["cannot be read", failing(failure(503))], ["is still being read", () => new Promise<unknown>(() => undefined)]
  ] as const)("hers %s: no name stands there, and not his", async (_name, read) => {
    await show("IN");
    holds(2);
    Object.assign(server, { session: isIn("ana"), account: read });
    await tell(new Event("focus"));
    expect(bar()).toBe("IN no name");
  });

  it("the look fails: the account stays, without a name and a figure, and the next look at the tab asks again", async () => {
    server.usage = uses(31);
    await show("IN");
    holds(2);
    server.session = failing(failure(0));
    await tell(new Event("focus"));
    expect([bar(), quota()]).toEqual(["IN no name", "EMPTY"]);
    const reads = server.reads;
    server.session = isIn("bogdan");
    await tell(new Event("focus"));
    expect([bar(), quota(), server.reads]).toEqual(["IN Bogdan", "31%", reads + 1]);
    // A tab with the same session asks nothing.
    await tell(new Event("focus"));
    expect(server.reads).toBe(reads + 1);
  });

  it("an answer about the session before is not taken: it is asked anew whose the one held now is", async () => {
    let answer = (_: unknown): void => undefined;
    await show("IN");
    holds(2);
    server.session = () => new Promise((resolve) => { answer = resolve; });
    await tell(new Event("focus"));
    holds(3);
    Object.assign(server, { session: isIn("ana"), account: isNamed("Ana") });
    await act(async () => { answer({ asker_id: "bogdan" }); await vi.advanceTimersByTimeAsync(0); });
    expect(bar()).toBe("IN Ana");
  });

  it("a late answer to an older question does not give his name and figure another second", async () => {
    server.usage = uses(31);
    await show("IN");
    const answers: ((who: unknown) => void)[] = [];
    server.session = () => new Promise((resolve) => { answers.push(resolve); });
    holds(2);
    await tell(new Event("focus"));
    await pass(300);
    holds(3);
    await tell(new Event("focus"));
    await pass(SESSION_ANSWER_LATE_MS - 400);
    await act(async () => { answers[0]!({ asker_id: "ana" }); await vi.advanceTimersByTimeAsync(0); });
    expect([bar(), quota()]).toEqual(["IN Bogdan", "31%"]);
    // A second after the newer question was asked.
    await pass(400);
    expect([bar(), quota(), answers.length]).toEqual(["IN no name", "EMPTY", 2]);
  });

  it("an older question that fails after a newer one was answered says nothing", async () => {
    let fail = (_: unknown): void => undefined;
    server.session = () => new Promise((_answer, no) => { fail = no; });
    await show("IN");
    server.session = isIn("bogdan");
    await tell(new Event("debateai:session-changed"));
    await act(async () => { fail(failure(0)); await vi.advanceTimersByTimeAsync(0); });
    expect(bar()).toBe("IN Bogdan");
  });

  it("the page comes back by the Back button, and Ana has signed in meanwhile: his name goes, without another sign", async () => {
    const stopHearing = installSessionChangeReceiver();
    await show("IN");
    holds(2);
    Object.assign(server, { session: isIn("ana"), account: isNamed("Ana") });
    await tell(Object.assign(new Event("pageshow"), { persisted: true }));
    stopHearing();
    expect(bar()).toBe("IN Ana");
  });

  it.each([
    ["another tab says so", () => announceSessionChange()],
    ["the server refused another request as over", () => sessionForgotten()],
    ["the tab is looked at", () => window.dispatchEvent(new Event("focus"))]
  ] as const)("logged out elsewhere (%s): the account is off the bar at once, and the next person begins with nothing of his", async (_name, learns) => {
    server.usage = uses(31);
    await show("IN");
    holds(null);
    await act(async () => { learns(); await vi.advanceTimersByTimeAsync(0); });
    expect(bar()).toBe("LOG IN");
    holds(2);
    Object.assign(server, { session: isIn("ana"), account: failing(failure(503)), usage: failing(failure(503)) });
    await tell(new Event("debateai:session-changed"));
    expect([bar(), quota()]).toEqual(["IN no name", null]);
  });

  it("the server says that the new session is over: \"Log in\"", async () => {
    await show("IN");
    holds(2);
    server.session = failing(sessionOver());
    await tell(new Event("focus"));
    expect(bar()).toBe("LOG IN");
  });

  it("as before: a sign-in or a sign-out that this page heard of, and the server cannot be asked: \"Log in\"", async () => {
    await show("IN");
    server.session = failing(failure(0));
    await tell(new Event("debateai:session-changed"));
    expect(bar()).toBe("LOG IN");
  });
});

describe("the quota figure, when another person comes to the same computer", () => {
  /** The bar shows Bogdan with 31%. */
  const bogdans = async (): Promise<void> => {
    server.usage = uses(31);
    await show("IN");
    expect([bar(), quota()]).toEqual(["IN Bogdan", "31%"]);
  };

  it("Ana's own cannot be read: his figure is gone all the same, and stays gone", async () => {
    await bogdans();
    holds(2);
    Object.assign(server, { session: isIn("ana"), account: isNamed("Ana"), usage: failing(failure(401, "SESSION_REQUIRED")) });
    await tell(new Event("focus"));
    expect([bar(), quota()]).toEqual(["IN Ana", null]);
    await tell(new Event("visibilitychange"), document);
    await pass(60_000);
    expect(quota()).toBeNull();
    expect(host.textContent).not.toContain("31");
  });

  it("she sees her own, also when his read was still on its way and is answered later", async () => {
    let answer = (_: unknown): void => undefined;
    await bogdans();
    server.usage = () => new Promise((resolve) => { answer = resolve; });
    await tell(new Event("visibilitychange"), document);
    holds(2);
    Object.assign(server, { session: isIn("ana"), account: isNamed("Ana"), usage: uses(5) });
    await tell(new Event("focus"));
    expect([bar(), quota()]).toEqual(["IN Ana", "5%"]);
    const late = await uses(32)();
    await act(async () => { answer(late); await vi.advanceTimersByTimeAsync(0); });
    expect(quota()).toBe("5%");
  });

  it("the server does not say whose the new session is: after a second nothing is shown; it is back once it says the same person", async () => {
    await bogdans();
    let answer = (_: unknown): void => undefined;
    server.session = () => new Promise((resolve) => { answer = resolve; });
    holds(2);
    await tell(new Event("focus"));
    await pass(SESSION_ANSWER_LATE_MS);
    expect([bar(), quota()]).toEqual(["IN no name", "EMPTY"]);
    await pass(4_000);
    server.usage = uses(33);
    await act(async () => { answer({ asker_id: "bogdan" }); await vi.advanceTimersByTimeAsync(0); });
    expect([bar(), quota()]).toEqual(["IN Bogdan", "33%"]);
  });

  it("the first look was never answered and the next session is another person's: neither the name nor the figure of the first is shown", async () => {
    server.session = () => new Promise(() => undefined);
    await bogdans();
    holds(2);
    Object.assign(server, { session: isIn("ana"), account: failing(failure(503)), usage: failing(failure(503)) });
    await tell(new Event("focus"));
    expect([bar(), quota()]).toEqual(["IN no name", null]);
  });

  it("the same person's session is only renewed: the figure stays where it is", async () => {
    await bogdans();
    const ring = host.querySelector("button.quota");
    holds(2);
    await tell(new Event("focus"));
    expect([bar(), quota(), host.querySelector("button.quota") === ring]).toEqual(["IN Bogdan", "31%", true]);
  });
});
