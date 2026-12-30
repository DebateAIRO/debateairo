// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import auth from "../../apps/ui/messages/en/auth.json";
import v4 from "../../apps/ui/messages/en/v4.json" with { type: "json" };
import romanianAuth from "../../apps/ui/messages/ro/auth.json" with { type: "json" };
import romanian from "../../apps/ui/messages/ro/v4.json" with { type: "json" };
import { AuthCatalogProvider } from "../../apps/ui/components/AuthCatalogProvider.js";
import { SignInAgainHost } from "../../apps/ui/components/SignInAgainHost.js";
import { StaySignedIn } from "../../apps/ui/components/StaySignedIn.js";
import { SUPPORT_CONVERSATION_STORAGE_KEY } from "../../apps/ui/components/support/conversation.js";
import { announceSessionChange, onConversationReset } from "../../apps/ui/components/support/sessionChange.js";
import { V4DigCheck } from "../../apps/ui/components/v4/V4DigCheck.js";
import { V4PublicFlag } from "../../apps/ui/components/v4/V4PublicFlag.js";
import { contractClient, heldSessionCookie } from "../../apps/ui/lib/contractClient.js";
import { pageLoaded } from "../../apps/ui/lib/pageAccount.js";
import { signInDialogIsOpen, signInDialogIsOver } from "../../apps/ui/lib/signInMoment.js";
import { busyForLoad, holdsOnLeaving } from "../../apps/ui/lib/v3/newVersionLoad.js";
import { digCheckReadOf } from "../../tools/v4-mock-api/dig-check-seed.js";
import { mount, unmount } from "./task11-harness.js";

/*
 * The reminder before a sign-in ends, and the button that signs in and sends (lib/signInEnd.ts), with the page's own client, door and sign-in
 * dialog. The stand-in server keeps its own sign-ins, each with a beginning and an end of 30 days or 14 days without a request, by the test's
 * clock, and answers as the real one does.
 */
type Account = "ANA" | "BROTHER";
type Session = { id: string; account: Account; cookie: number; madeAt: number; seenAt: number; over: boolean };
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const net = vi.hoisted(() => {
  const net = { asked: [] as string[], handle: (_method: string, _path: string, _body?: string): Response | Promise<Response> => new Response(null, { status: 503 }) };
  globalThis.fetch = (async (address: string, init?: RequestInit) => {
    const [method, path] = [init?.method ?? "GET", address.replace(/^\/api/u, "")];
    net.asked.push(`${method} ${path}`);
    return await net.handle(method, path, typeof init?.body === "string" ? init.body : undefined);
  }) as typeof fetch;
  return net;
});
const device = vi.hoisted(() => ({ authenticate: null as unknown as ReturnType<typeof vi.fn>, cancel: null as unknown as ReturnType<typeof vi.fn> }));
vi.mock("@/lib/consumerWebAuthn", () => ({ createConsumerWebAuthnBrowser: () => ({ supportsConditional: async () => false,
  authenticate: (...given: unknown[]) => device.authenticate(...given), register: vi.fn(), cancel: () => { device.cancel(); } }) }));
const nav = vi.hoisted(() => ({ path: "/", locale: "en" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.path, useRouter: () => ({ push: vi.fn() }) }));

vi.mock("@/lib/i18n/I18nProvider", () => ({ useChromeI18n: () => ({ locale: nav.locale, catalog: {} }) }));

/** The full load itself, which jsdom has none of; what goes before it is the site's own. */
const load = vi.hoisted(() => ({ page: null as unknown as ReturnType<typeof vi.fn> }));
vi.mock("@/lib/loadPageAnew", async (original) => {
  const own = await original<typeof import("../../apps/ui/lib/loadPageAnew.js")>();
  const anew = () => own.loadPageForAnotherPerson(() => { load.page(); });
  return { ...own, loadPageForAnotherPerson: anew, loadMovedPageAnew: () => { void anew(); } };
});

const RUN = "11111111-1111-4111-8111-111111111111";
const PAGE = "22222222-2222-4222-8222-222222222222";
const HERE = `/debates/${RUN}`;
const C = v4 as Record<string, string>;
const WORDS = { ...C, ...auth };
const HANDLE = "h".repeat(43);
const ID = { ANA: "owner:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", BROTHER: "owner:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" } as const;
/** Ana signed in at 18:40 on a Monday, by the clock of the person's own computer. */
const BEGAN = new Date(2026, 10, 23, 18, 40).getTime();
const ENDS = BEGAN + 30 * DAY;

const cleanups: Array<() => void | Promise<void>> = [];
let sessions: Session[] = [];
let held: Session | null = null;
let methods: readonly string[] = ["passkey"];
let passkeyOf: Account = "ANA";
let reached = true;
/** The answer to a passkey the server took is lost on the way. */
let answerLost = false;
let down: string | null = null;
/** How the dialog's own script is fetched; null: as the site does. */
let script: (() => Promise<never>) | null = null;
/** Whose words the server took, and which. */
const sent: string[] = [];

const hold = (session: Session | null): void => {
  held = session;
};
const begin = (account: Account, madeAt = Date.now()): Session => {
  const n = sessions.length + 1;
  const made: Session = { id: `33333333-3333-4333-8333-${String(n).padStart(12, "0")}`, account, cookie: n, madeAt, seenAt: Date.now(), over: false };
  sessions.push(made);
  return made;
};
const endsAt = (session: Session): number => session.madeAt + 30 * DAY;
const good = (session: Session): boolean => !session.over && Date.now() < endsAt(session) && Date.now() < session.seenAt + 14 * DAY;
const sessionBody = (session: Session) => ({ asker_id: ID[session.account], session_id: session.id, caller_scope: "ASKER", ownership_provenance: "server_session", provisional_identity_model: false });
/** Seen every day, so only the 30 days count. */
const visited = (at: number): void => { sessions.at(-1)!.seenAt = at; };
const refused = (status = 401, error = "SESSION_REQUIRED") => Response.json({ error }, { status });

async function server(method: string, path: string, body?: string): Promise<Response> {
  if (!reached || path === down) throw new TypeError("Failed to fetch");
  if (path === "/v1/auth/passkeys/login/options") {
    return Response.json({ challenge_handle: HANDLE, expires_at: "2099-01-01T00:00:00.000Z", options: { challenge: HANDLE, rpId: "site.test", userVerification: "required" } });
  }
  if (path === "/v1/auth/passkeys/login/complete") {
    hold(begin(passkeyOf));
    if (answerLost) throw new TypeError("Failed to fetch");
    return Response.json({ status: "authenticated", csrf_token: String(held!.cookie).padStart(43, "c"), session: sessionBody(held!) });
  }
  const session = held;
  if (session === null || !good(session)) return refused();
  session.seenAt = Date.now();
  if (path === "/v1/session") return Response.json(sessionBody(session));
  if (path === `/v1/runs/${RUN}/dig-check`) {
    if (method === "GET") return Response.json(digCheckReadOf("REFUSED"));
    sent.push(`${session.account} ${body}`);
    return Response.json({ state: "CHECKING", round: 2 }, { status: 202 });
  }
  if (path === "/v1/auth/logout") { session.over = true; hold(null); return new Response(null, { status: 204 }); }
  if (path === "/v1/account/auth-methods") {
    return Response.json({ methods: methods.map((type) => ({ factor_id: PAGE, type, label: null, created_at: "2026-01-01T00:00:00.000Z", last_used_at: null, removable: true })),
      recovery_codes_remaining: 7, available_step_up_methods: ["password_totp"], step_up_providers: [] });
  }
  if (path === "/v1/auth/sessions") {
    const iso = (ms: number) => new Date(ms).toISOString();
    return Response.json({ sessions: sessions.filter((one) => one.account === session.account && good(one)).map((one) => ({ session_id: one.id, created_at: iso(one.madeAt),
      last_seen_at: iso(one.seenAt), idle_expires_at: iso(Math.min(one.seenAt + 14 * DAY, endsAt(one))), absolute_expires_at: iso(endsAt(one)), last_mfa_at: iso(one.madeAt), current: one === session })) });
  }
  const end = /^\/v1\/auth\/sessions\/(.+)$/u.exec(path);
  if (method === "DELETE" && end !== null) {
    const old = sessions.find((one) => one.id === end[1] && one.account === session.account && !one.over);
    if (old === undefined) return refused(404, "NOT_FOUND");
    old.over = true;
    return new Response(null, { status: 204 });
  }
  return new Response(null, { status: 204 });
}

/** The clock is the test's; everything else that waits is let through. */
const settle = (ms = 0) => act(async () => {
  await vi.advanceTimersByTimeAsync(ms);
  for (let i = 0; i < 12; i += 1) {
    await new Promise((done) => setImmediate(done));
    await vi.advanceTimersByTimeAsync(0);
  }
});
/** Time goes by with the computer asleep: no timer runs, and the person comes back to the tab. */
const cameBack = async (at: number) => {
  vi.setSystemTime(at);
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  await settle();
};
const press = async (selector: string) => {
  await act(async () => {
    const button = document.querySelector<HTMLElement>(selector)!;
    button.focus();
    button.click();
  });
  await settle();
};
const type = async (field: HTMLTextAreaElement, words: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const reminder = () => document.querySelector<HTMLElement>("[data-sign-in-ends]");
const under = () => document.querySelector<HTMLElement>(".staySignedIn");
const dialog = () => document.querySelector<HTMLElement>("[data-sign-in-again]");
/** Every time the dig's words left the page, whatever the server answered. */
const sends = () => asked(/^POST .*dig-check$/u);
const asked = (what: RegExp) => net.asked.filter((one) => what.test(one));

/** The page is opened anew at this moment, as a full load is. */
const open = async (at: number, view: React.ReactNode = null, path = HERE, locale = "en") => {
  vi.setSystemTime(at);
  nav.path = path;
  nav.locale = locale;
  window.history.replaceState(null, "", path);
  pageLoaded(heldSessionCookie, path);
  const words = locale === "ro" ? { ...WORDS, ...romanian, ...romanianAuth } : WORDS;
  const page = () => (
    <AuthCatalogProvider catalog={locale === "ro" ? romanianAuth : auth}>
      <div id="app-announcer" />
      <StaySignedIn catalog={words} /><main id="main-content" tabIndex={-1}>{view}</main><SignInAgainHost catalog={words} {...(script === null ? {} : { load: script })} />
    </AuthCatalogProvider>);
  const { host, root } = await mount(page());
  /** To another page of the site, with no full load. */
  const move = async (to: string) => {
    nav.path = to;
    window.history.replaceState(null, "", to);
    await act(async () => { root.render(page()); });
    await settle();
  };
  let there = true;
  const leave = async () => { if (there) { there = false; await unmount(root, host); vi.stubGlobal("PublicKeyCredential", class {}); } };
  cleanups.push(leave);
  await settle();
  return { host, leave, move };
};

const TYPED = "The dig looked at small towns. A driver says the bus runs emptier.";
/** A dig's form with words typed in it, on a page opened by Ana at this moment; she was here every day before. */
const showDig = async (at: number, locale: "en" | "ro" = "en") => {
  visited(at);
  const { host } = await open(at, <V4DigCheck runId={RUN} publicRef={PAGE} noteState="KEPT_PRIVATE" catalog={locale === "ro" ? { ...C, ...romanian } : C} locale={locale} recheckMs={99 * DAY} />, HERE, locale);
  await press("[data-dig-check-text=summary] [data-dig-check-choice=OWN]");
  const field = () => host.querySelector<HTMLTextAreaElement>("[data-dig-check-text=summary] [data-dig-check-own]")!;
  await type(field(), TYPED);
  return { host, field, send: () => host.querySelector<HTMLButtonElement>("[data-dig-check-send]")!, line: () => host.querySelector<HTMLElement>("[data-sign-in-ended]")!.textContent };
};

// The dialog's script is fetched when it is first asked for; that is not what is tested here.
beforeAll(async () => { await import("../../apps/ui/components/SignInAgainDialog.js"); });
beforeEach(() => {
  // jsdom stores no `__Host-` cookie on its plain-http page. The website takes the readable one away itself once the server says it is over.
  Object.defineProperty(document, "cookie", {
    configurable: true,
    get: () => (held === null ? "" : `__Host-debateai-csrf=${String(held.cookie).padStart(43, "c")}`),
    set: (written: string) => { if (/^__Host-debateai-csrf=;.*Max-Age=0/u.test(written)) held = null; }
  });
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(BEGAN);
  sessions = [];
  sent.length = 0;
  methods = ["passkey"];
  passkeyOf = "ANA";
  reached = true;
  answerLost = false;
  down = null;
  script = null;
  net.asked.length = 0;
  net.handle = server;
  device.authenticate = vi.fn(async () => ({ id: "AQID", rawId: "AQID", type: "public-key", response: { userHandle: "AQID" } }));
  device.cancel = vi.fn();
  load.page = vi.fn();
  vi.stubGlobal("PublicKeyCredential", class {});
  hold(begin("ANA"));
});
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
  hold(null);
  Reflect.deleteProperty(document, "cookie");
  window.sessionStorage.clear();
  // The road to a full load stops the page from writing to the history of the tab.
  for (const written of ["pushState", "replaceState"]) Reflect.deleteProperty(window.history, written);
  // Left to another account, the dialog has the page until a full load, which ends it.
  signInDialogIsOver();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
describe("the reminder, day by day", () => {
  it.each([
    ["the first day", BEGAN + HOUR, null], ["a week before", ENDS - 7 * DAY, null], ["six days before", ENDS - 6 * DAY, null], ["five days before", ENDS - 5 * DAY, null],
    ["four days before", ENDS - 4 * DAY, null], ["a minute more than three days", ENDS - 3 * DAY - MINUTE, null],
    ["three days", ENDS - 3 * DAY, "Your sign-in ends on Wednesday at 18:40."], ["two days and a half", ENDS - 60 * HOUR, "Your sign-in ends on Wednesday at 18:40."],
    ["the evening before", ENDS - 22 * HOUR, "Your sign-in ends tomorrow at 18:40."], ["the same morning", ENDS - 9 * HOUR, "Your sign-in ends today at 18:40."],
    ["the last minute", ENDS - MINUTE, "Your sign-in ends today at 18:40."]
  ] as const)("%s", async (_name, at, says) => {
    visited(at);
    await open(at);
    expect(under()?.querySelector(".b")?.textContent ?? null).toBe(says);
    if (says === null) return;
    expect(under()!.textContent).toContain("A sign-in lasts 30 days, for your safety.");
    expect([...under()!.querySelectorAll("button")].map((button) => button.textContent)).toEqual(["Keep me signed in", "Later"]);
  });

  it("is said to a screen reader once, and goes at the end itself, without any request", async () => {
    visited(ENDS - HOUR);
    await open(ENDS - HOUR);
    await settle(100);
    expect(document.getElementById("app-announcer")!.textContent).toBe("Your sign-in ends today at 18:40.");
    net.asked.length = 0;
    await settle(HOUR + 2_000);
    expect(reminder()).toBeNull();
    expect(net.asked).toEqual([]);
  });

  it("left open over midnight, it says the day it now is", async () => {
    visited(ENDS - 20 * HOUR);
    await open(ENDS - 20 * HOUR);
    expect(reminder()!.dataset.signInEnds).toBe("TOMORROW");
    await settle(2 * HOUR);
    expect(reminder()!.dataset.signInEnds).toBe("TODAY");
  });

  it("14 days without a visit end a sign-in with no reminder: an open page is a visit", async () => {
    await open(BEGAN + 13 * DAY + 23 * HOUR);
    expect(reminder()).toBeNull();
  });
});

describe("the reminder and the work", () => {
  const Box = () => <textarea aria-label="words" />;
  it.each([["three days", ENDS - 70 * HOUR, false], ["the last 24 hours", ENDS - 23 * HOUR, true]] as const)("words typed and not sent, %s before", async (_name, at, shows) => {
    visited(at);
    await open(at - 10 * DAY, <Box />);
    await type(document.querySelector("textarea")!, "Ana's words");
    await cameBack(at);
    expect(reminder() !== null).toBe(shows);
  });

  it("a box the person is in, still empty, and an open dialog count as work too", async () => {
    const at = ENDS - 70 * HOUR;
    visited(at);
    const { host, leave } = await open(at - 10 * DAY, <Box />);
    host.querySelector("textarea")!.focus();
    await cameBack(at);
    expect(reminder()).toBeNull();
    await leave();
    await open(at, <div role="dialog" aria-modal="true" />);
    expect(reminder()).toBeNull();
  });

  it("once shown, nothing typed takes it away", async () => {
    const at = ENDS - 70 * HOUR;
    visited(at);
    const { host } = await open(at, <Box />);
    expect(reminder()).not.toBeNull();
    host.querySelector("textarea")!.focus();
    await type(host.querySelector("textarea")!, "Ana's words");
    await cameBack(at + MINUTE);
    expect(reminder()).not.toBeNull();
  });

  it("beside a dig's words it stands above Send on the last day, once, and never on a day before", async () => {
    visited(ENDS - 70 * HOUR);
    const { host, send } = await showDig(ENDS - 90 * HOUR);
    await cameBack(ENDS - 70 * HOUR);
    expect(reminder()).toBeNull();
    await cameBack(ENDS - HOUR);
    expect(document.querySelectorAll("[data-sign-in-ends]")).toHaveLength(1);
    expect(host.querySelector("form [data-sign-in-ends]")!.compareDocumentPosition(send())).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(send().textContent).toBe("Send my version");
  });

  it.each(["/settings/security", "/pricing", "/help", "/login", "/staff", "/checkout", "/debatesque"])("not on %s", async (path) => {
    visited(ENDS - HOUR);
    await open(ENDS - HOUR, null, path);
    expect(reminder()).toBeNull();
  });
  it.each(["/", "/debates", HERE, `${HERE}/report`, `/debate/${RUN}`, `/public/debate/${PAGE}`])("on %s", async (path) => {
    visited(ENDS - HOUR);
    await open(ENDS - HOUR, null, path);
    expect(reminder()).not.toBeNull();
  });
  it("goes with the person to no page it does not belong on", async () => {
    visited(ENDS - HOUR);
    const { move } = await open(ENDS - HOUR);
    expect(reminder()).not.toBeNull();
    await move("/settings/security");
    expect(reminder()).toBeNull();
    await move("/debates");
    expect(reminder()).not.toBeNull();
  });
  it("on a dig's page before the last day, with nothing typed, it stands under the bar and not in the form", async () => {
    visited(ENDS - 60 * HOUR);
    await open(ENDS - 60 * HOUR, <V4DigCheck runId={RUN} publicRef={PAGE} noteState="KEPT_PRIVATE" catalog={C} locale="en" recheckMs={99 * DAY} />);
    expect(document.querySelector("[data-dig-check-send]")).not.toBeNull();
    expect(document.querySelectorAll("[data-sign-in-ends]")).toHaveLength(1);
    expect(under()).not.toBeNull();
  });
  it("not over a step before the account can be used", async () => {
    visited(ENDS - HOUR);
    await open(ENDS - HOUR, <div data-no-quota="" />);
    expect(reminder()).toBeNull();
  });
  it("it lies in the page and over nothing, on paper it is left out", () => {
    const css = (name: string) => readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design", name), "utf8");
    const rules = [...css("shell.css").matchAll(/([^{}]*)\{([^{}]*)\}/gu)].filter((rule) => rule[1]!.includes(".staySignedIn"));
    expect(rules).toHaveLength(2);
    for (const rule of rules) expect(rule[2]).not.toMatch(/position|z-index|float/u);
    expect(css("screens/22-report.css")).toMatch(/,\.staySignedIn,[^{]*\{display:none!important\}/u);
  });
});

describe("whom it is for", () => {
  it("an account without a passkey, or a browser that can use none, is not promised what the button cannot do", async () => {
    visited(ENDS - HOUR);
    methods = ["totp"];
    const { leave } = await open(ENDS - HOUR);
    expect(reminder()).toBeNull();
    // Nor is the list of sign-ins read for nothing.
    expect(asked(/auth\/sessions/u)).toEqual([]);
    await leave();
    methods = ["passkey"];
    vi.stubGlobal("PublicKeyCredential", undefined);
    await open(ENDS - HOUR);
    expect(reminder()).toBeNull();
  });

  it("beside a dig's words the same, though there the end is read for the button", async () => {
    methods = ["totp"];
    await showDig(ENDS - HOUR);
    expect(asked(/auth\/sessions/u)).not.toEqual([]);
    expect(reminder()).toBeNull();
    await cleanups.pop()!();
    methods = ["passkey"];
    vi.stubGlobal("PublicKeyCredential", undefined);
    await showDig(ENDS - HOUR);
    expect(reminder()).toBeNull();
  });

  it("nobody is signed in: nothing is asked and nothing said", async () => {
    hold(null);
    await open(ENDS - HOUR);
    expect(net.asked).toEqual([]);
    expect(reminder()).toBeNull();
  });

  it("another account signed in meanwhile: the reminder of the page's own sign-in goes", async () => {
    visited(ENDS - HOUR);
    await open(ENDS - HOUR);
    hold(begin("BROTHER"));
    await cameBack(ENDS - HOUR + MINUTE);
    expect(reminder()).toBeNull();
  });

  it("the list cannot be read: nothing is said, and it is read again when the person comes back", async () => {
    visited(ENDS - HOUR);
    down = "/v1/auth/sessions";
    await open(ENDS - HOUR);
    expect(reminder()).toBeNull();
    down = null;
    await cameBack(ENDS - HOUR + MINUTE);
    expect(reminder()).not.toBeNull();
  });
});

describe("Later", () => {
  it("puts it away on this page and the next ones until the next day, and stores nothing", async () => {
    const at = new Date(2026, 11, 21, 10, 0).getTime();
    visited(at);
    const { host } = await open(at, <textarea aria-label="words" />);
    await press("[data-sign-in-later]");
    expect(reminder()).toBeNull();
    await cameBack(at + 13 * HOUR);
    expect(reminder()).toBeNull();
    expect(window.sessionStorage.length + window.localStorage.length).toBe(0);
    expect(asked(/^(?:POST|DELETE)/u)).toEqual([]);
    expect(host.isConnected).toBe(true);
    await cameBack(at + 15 * HOUR);
    expect(reminder()!.dataset.signInEnds).toBe("TOMORROW");
  });

  it("on the next page too, with no full load", async () => {
    visited(ENDS - HOUR);
    const { move } = await open(ENDS - HOUR);
    await press("[data-sign-in-later]");
    await move("/debates");
    expect(reminder()).toBeNull();
  });

  it("pressed five minutes before midnight, it lasts the night", async () => {
    const at = new Date(2026, 11, 21, 23, 55).getTime();
    visited(at);
    await open(at);
    await press("[data-sign-in-later]");
    await cameBack(at + 10 * MINUTE);
    expect(reminder()).toBeNull();
    await cameBack(at + 12 * HOUR - MINUTE);
    expect(reminder()).toBeNull();
    await cameBack(at + 12 * HOUR);
    expect(reminder()).not.toBeNull();
  });

  it("does not hide that the sign-in is over", async () => {
    visited(ENDS - HOUR);
    const { send } = await showDig(ENDS - HOUR);
    await press("[data-sign-in-later]");
    expect(reminder()).toBeNull();
    await settle(HOUR + 2_000);
    expect(send().textContent).toBe("Sign in and send");
  });
});

describe("Keep me signed in", () => {
  it("one press and the device's check: 30 new days, the old sign-in ended, and nothing on any tab cleared or told", async () => {
    visited(ENDS - HOUR);
    const { field } = await showDig(ENDS - HOUR);
    const kept = JSON.stringify({ kept: "a conversation" });
    window.sessionStorage.setItem(SUPPORT_CONVERSATION_STORAGE_KEY, kept);
    const told = vi.fn();
    cleanups.push(onConversationReset(told));
    await press("[data-sign-in-keep]");
    expect(device.authenticate).toHaveBeenCalledTimes(1);
    expect(sessions.map((one) => [one.account, one.over])).toEqual([["ANA", true], ["ANA", false]]);
    expect(held).toBe(sessions[1]);
    expect(asked(/^DELETE/u)).toEqual([`DELETE /v1/auth/sessions/${sessions[0]!.id}`]);
    expect(reminder()).toBeNull();
    expect(dialog()).toBeNull();
    expect(field().value).toBe(TYPED);
    expect(told).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(SUPPORT_CONVERSATION_STORAGE_KEY)).toBe(kept);
    // The old end goes by unnoticed, and the page goes on as the same person's.
    await settle(2 * HOUR);
    expect(document.querySelector("[data-dig-check-send]")!.textContent).toBe("Send my version");
    await press("[data-dig-check-send]");
    expect(sent).toHaveLength(1);
  });

  it("two presses are one sign-in", async () => {
    visited(ENDS - HOUR);
    await open(ENDS - HOUR);
    let answer: (value: unknown) => void = () => undefined;
    device.authenticate = vi.fn(() => new Promise((done) => { answer = done; }));
    await press("[data-sign-in-keep]");
    expect(document.querySelector("[data-sign-in-keep]")!.getAttribute("aria-busy")).toBe("true");
    await press("[data-sign-in-keep]");
    expect(asked(/login\/options/u)).toHaveLength(1);
    answer({ id: "AQID", rawId: "AQID", type: "public-key", response: {} });
    await settle();
    expect(sessions).toHaveLength(2);
    expect(reminder()).toBeNull();
  });

  it("the person leaves the page during the check: it is stopped", async () => {
    visited(ENDS - HOUR);
    const { leave } = await open(ENDS - HOUR);
    device.authenticate = vi.fn(() => new Promise(() => undefined));
    await press("[data-sign-in-keep]");
    device.cancel.mockClear();
    await leave();
    expect(device.cancel).toHaveBeenCalled();
    expect(sessions).toHaveLength(1);
  });

  it("said to a screen reader once, not again at each change of the box", async () => {
    visited(ENDS - HOUR);
    await open(ENDS - HOUR);
    await settle(100);
    const announcer = document.getElementById("app-announcer")!;
    expect(announcer.textContent).toBe("Your sign-in ends today at 18:40.");
    announcer.textContent = "";
    device.authenticate = vi.fn(async () => { throw new DOMException("x", "NotAllowedError"); });
    await press("[data-sign-in-keep]");
    await settle(100);
    expect(reminder()!.querySelector("[role=alert]")!.textContent).not.toBe("");
    expect(announcer.textContent).toBe("");
  });

  it.each([["closed by the person", () => { device.authenticate = vi.fn(async () => { throw new DOMException("x", "NotAllowedError"); }); }],
    ["not reached", () => { down = "/v1/auth/passkeys/login/options"; }],
    ["refused by the server", () => { net.handle = async (method, path) => (path.endsWith("login/complete") ? refused(401, "AUTH_CREDENTIALS_INVALID") : server(method, path)); }]])(
    "the check %s: said in the reminder, the sign-in goes on as it was, and it can be pressed again", async (_name, spoil) => {
      visited(ENDS - HOUR);
      await open(ENDS - HOUR);
      const real = device.authenticate;
      spoil();
      await press("[data-sign-in-keep]");
      expect(reminder()!.querySelector("[role=alert]")!.textContent).toBe("That did not work. Please try again.");
      expect(held).toBe(sessions[0]);
      expect(sessions[0]!.over).toBe(false);
      expect(dialog()).toBeNull();
      device.authenticate = real;
      down = null;
      net.handle = server;
      await press("[data-sign-in-keep]");
      expect(reminder()).toBeNull();
      expect(sessions.map((one) => one.over)).toEqual([true, false]);
    });

  it("another account's passkey: the old sign-in is not ended for it, the page is not theirs, and its own person goes on after", async () => {
    visited(ENDS - HOUR);
    const { field } = await showDig(ENDS - HOUR);
    window.sessionStorage.setItem(SUPPORT_CONVERSATION_STORAGE_KEY, "a conversation");
    const told = vi.fn();
    cleanups.push(onConversationReset(told));
    passkeyOf = "BROTHER";
    await press("[data-sign-in-keep]");
    expect(dialog()!.dataset.signInAgain).toBe("OTHER_ACCOUNT");
    expect(told).toHaveBeenCalled();
    expect(window.sessionStorage.getItem(SUPPORT_CONVERSATION_STORAGE_KEY)).toBeNull();
    expect(asked(/^DELETE/u)).toEqual([]);
    expect(sends()).toHaveLength(0);
    await press("[data-sign-in-again-sign-out]");
    passkeyOf = "ANA";
    await press("[data-sign-in-again-passkey]");
    expect(dialog()).toBeNull();
    expect(sessions.map((one) => [one.account, one.over])).toEqual([["ANA", true], ["BROTHER", true], ["ANA", false]]);
    expect(field().value).toBe(TYPED);
    expect(sent).toEqual([]);
    expect(reminder()).toBeNull();
  });

  it("the answer was lost, but the sign-in was made: the server says whose, and the old one is ended", async () => {
    visited(ENDS - HOUR);
    await open(ENDS - HOUR);
    answerLost = true;
    await press("[data-sign-in-keep]");
    expect(sessions.map((one) => one.over)).toEqual([true, false]);
    expect(reminder()).toBeNull();
  });

  it("another account's passkey, and the answer was lost: nothing is ended or sent, every tab is told, and the page is not theirs", async () => {
    visited(ENDS - HOUR);
    await showDig(ENDS - HOUR);
    window.sessionStorage.setItem(SUPPORT_CONVERSATION_STORAGE_KEY, "a conversation");
    const told = vi.fn();
    cleanups.push(onConversationReset(told));
    passkeyOf = "BROTHER";
    answerLost = true;
    await press("[data-sign-in-keep]");
    expect(dialog()!.dataset.signInAgain).toBe("OTHER_ACCOUNT");
    expect(told).toHaveBeenCalled();
    expect(window.sessionStorage.getItem(SUPPORT_CONVERSATION_STORAGE_KEY)).toBeNull();
    expect(asked(/^DELETE/u)).toEqual([]);
    expect(sessions.map((one) => one.over)).toEqual([false, false]);
    expect(sent).toEqual([]);
  });

  /** A security check in another tab: the same sign-in goes on with a new cookie. */
  const checkedElsewhere = () => { sessions[0]!.cookie = 77; };
  it("a security check in another tab while the device asks, then the check closed: the only sign-in is not ended, and it can be pressed again", async () => {
    visited(ENDS - HOUR);
    await open(ENDS - HOUR);
    const real = device.authenticate;
    device.authenticate = vi.fn(async () => { checkedElsewhere(); throw new DOMException("x", "NotAllowedError"); });
    await press("[data-sign-in-keep]");
    expect(asked(/^DELETE/u)).toEqual([]);
    expect(sessions.map((one) => one.over)).toEqual([false]);
    expect(dialog()).toBeNull();
    expect(reminder()!.querySelector("[role=alert]")!.textContent).toBe("That did not work. Please try again.");
    device.authenticate = real;
    await press("[data-sign-in-keep]");
    expect(sessions.map((one) => one.over)).toEqual([true, false]);
    expect(reminder()).toBeNull();
  });

  it("the same, and the server cannot say which sign-in this browser holds now: none is ended", async () => {
    visited(ENDS - HOUR);
    await open(ENDS - HOUR);
    device.authenticate = vi.fn(async () => { checkedElsewhere(); throw new DOMException("x", "NotAllowedError"); });
    // It says once whose the new cookie is, and is not reached after that.
    let said = 0;
    net.handle = async (method, path) => {
      if (path === "/v1/session" && (said += 1) > 1) throw new TypeError("Failed to fetch");
      return server(method, path);
    };
    await press("[data-sign-in-keep]");
    expect(said).toBeGreaterThan(1);
    expect(asked(/^DELETE/u)).toEqual([]);
    expect(good(held!)).toBe(true);
  });

  it("the other tab's answer comes last and puts the sign-in from before back: that one is not ended either", async () => {
    visited(ENDS - HOUR);
    await open(ENDS - HOUR);
    net.handle = async (method, path) => {
      const answer = await server(method, path);
      if (path.endsWith("login/complete")) { checkedElsewhere(); hold(sessions[0]!); }
      return answer;
    };
    await press("[data-sign-in-keep]");
    expect(asked(/^DELETE/u)).toEqual([]);
    expect(good(held!)).toBe(true);
  });

  it("the old sign-in cannot be ended, or the new end not read: the person goes on all the same, and is not asked again", async () => {
    visited(ENDS - HOUR);
    await open(ENDS - HOUR);
    net.handle = async (method, path) => { if (path.startsWith("/v1/auth/sessions")) throw new TypeError("Failed to fetch"); return server(method, path); };
    await press("[data-sign-in-keep]");
    expect(held).toBe(sessions[1]);
    expect(reminder()).toBeNull();
  });

  it("two tabs: renewed in another one, it goes here as the person comes back, and a press before that asks the device nothing", async () => {
    visited(ENDS - HOUR);
    const { leave } = await open(ENDS - HOUR);
    hold(begin("ANA"));
    await cameBack(ENDS - HOUR + MINUTE);
    expect(reminder()).toBeNull();
    await leave();
    sessions = [];
    hold(begin("ANA", BEGAN));
    await open(ENDS - HOUR);
    hold(begin("ANA"));
    await press("[data-sign-in-keep]");
    expect(device.authenticate).not.toHaveBeenCalled();
    expect(reminder()).toBeNull();
  });
});

describe("Sign in and send", () => {
  it("at the end itself the button and the line change by themselves, by the server's word; one press, the device's check, and the words go once", async () => {
    visited(ENDS - HOUR);
    const { field, send, line } = await showDig(ENDS - HOUR);
    expect(line()).toBe("");
    await settle(HOUR - MINUTE);
    expect(send().textContent).toBe("Send my version");
    await settle(MINUTE + 2_000);
    expect(send().textContent).toBe("Sign in and send");
    expect(line()).toBe("Your 30-day sign-in has ended. Your words are still here.");
    expect(reminder()).toBeNull();
    expect(field().value).toBe(TYPED);
    expect(sent).toEqual([]);
    await press("[data-dig-check-send]");
    expect(device.authenticate).toHaveBeenCalledTimes(1);
    expect(sends()).toHaveLength(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatch(/^ANA .*bus runs emptier/u);
    expect(dialog()).toBeNull();
    expect(document.body.textContent).toContain(C["v4.digCheck.sent"]);
  });

  it("while the device checks, the button keeps its words and nothing has gone; a second press does nothing", async () => {
    const { send } = await showDig(ENDS - HOUR);
    await settle(HOUR + 2_000);
    let answer: (value: unknown) => void = () => undefined;
    device.authenticate = vi.fn(() => new Promise((done) => { answer = done; }));
    await press("[data-dig-check-send]");
    await press("[data-dig-check-send]");
    expect(send().textContent).toBe("Sign in and send");
    expect(sends()).toHaveLength(0);
    expect(dialog()).toBeNull();
    answer({ id: "AQID", rawId: "AQID", type: "public-key", response: {} });
    await settle();
    expect(sent).toHaveLength(1);
  });

  it("the check is closed: the dialog opens with every way in, the words stay, and they go once after it", async () => {
    const { field } = await showDig(ENDS - HOUR);
    await settle(HOUR + 2_000);
    const real = device.authenticate;
    device.authenticate = vi.fn(async () => { throw new DOMException("x", "NotAllowedError"); });
    await press("[data-dig-check-send]");
    expect(dialog()!.dataset.signInAgain).toBe("SIGNED_OUT");
    expect(field().value).toBe(TYPED);
    expect(sent).toEqual([]);
    device.authenticate = real;
    await press("[data-sign-in-again-passkey]");
    expect(sent).toHaveLength(1);
  });

  it("the dialog cancelled: nothing went, and the page still says what the button does, with no second message", async () => {
    methods = ["totp"];
    const { host, field, send, line } = await showDig(ENDS - HOUR);
    await settle(HOUR + 2_000);
    await press("[data-dig-check-send]");
    // No passkey: the device is not asked for one, and the dialog opens at once.
    expect(device.authenticate).not.toHaveBeenCalled();
    await press("[data-sign-in-again-close]");
    expect(sent).toEqual([]);
    expect(field().value).toBe(TYPED);
    expect(host.querySelector("[data-dig-check-form-error]")).toBeNull();
    expect(send().textContent).toBe("Sign in and send");
    expect(line()).toContain("Your words are still here.");
    expect(document.activeElement).toBe(send());
  });

  it("another account's passkey: nothing is sent, and the words go once their own person is back", async () => {
    await showDig(ENDS - HOUR);
    await settle(HOUR + 2_000);
    passkeyOf = "BROTHER";
    await press("[data-dig-check-send]");
    expect(dialog()!.dataset.signInAgain).toBe("OTHER_ACCOUNT");
    expect(sends()).toHaveLength(0);
    await press("[data-sign-in-again-sign-out]");
    passkeyOf = "ANA";
    await press("[data-sign-in-again-passkey]");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatch(/^ANA /u);
  });

  it("the page's clock is wrong: while the server says the sign-in goes on, the button sends; it is asked again later, ever more rarely", async () => {
    const { send } = await showDig(ENDS - HOUR);
    sessions[0]!.madeAt += 5 * DAY;
    net.asked.length = 0;
    await settle(HOUR + 2_000);
    expect(send().textContent).toBe("Send my version");
    expect(asked(/v1\/session$/u)).toHaveLength(1);
    await settle(HOUR);
    expect(send().textContent).toBe("Send my version");
    expect(asked(/v1\/session$/u).length).toBeLessThan(9);
  });

  it("the server cannot be reached at the end: nothing is guessed, and it is asked again", async () => {
    const { send } = await showDig(ENDS - HOUR);
    reached = false;
    await settle(HOUR + 2_000);
    expect(send().textContent).toBe("Send my version");
    reached = true;
    await settle(2 * MINUTE);
    expect(send().textContent).toBe("Sign in and send");
  });

  it("ended from elsewhere: noticed as the person comes back, and not said to be the 30 days", async () => {
    const { send, line } = await showDig(BEGAN + DAY);
    sessions[0]!.over = true;
    await cameBack(BEGAN + DAY + 30_000);
    await cameBack(BEGAN + 2 * DAY);
    expect(send().textContent).toBe("Sign in and send");
    expect(line()).toBe("You were signed out. Everything on this page stays as it is.");
    // What was said does not change when the 30 days would have been over.
    await cameBack(ENDS + DAY);
    expect(line()).toBe("You were signed out. Everything on this page stays as it is.");
  });

  it("14 days without a visit: the same, as the person comes back", async () => {
    const { send, line } = await showDig(BEGAN + DAY);
    await cameBack(BEGAN + 14 * DAY);
    expect(send().textContent).toBe("Send my version");
    await cameBack(BEGAN + 28 * DAY + HOUR);
    expect(send().textContent).toBe("Sign in and send");
    expect(line()).toBe("You were signed out. Everything on this page stays as it is.");
  });

  it("two tabs: signed out in another one, the button changes at once; signed in there, it changes back and sends nothing by itself", async () => {
    const { send, line } = await showDig(BEGAN + DAY);
    hold(null);
    await act(async () => { announceSessionChange(); });
    await settle();
    expect(send().textContent).toBe("Sign in and send");
    expect(line()).toContain("You were signed out.");
    hold(begin("ANA"));
    await act(async () => { announceSessionChange(); });
    await settle();
    expect(send().textContent).toBe("Send my version");
    expect(line()).toBe("");
    expect(sends()).toHaveLength(0);
    await press("[data-dig-check-send]");
    expect(sent).toHaveLength(1);
    expect(device.authenticate).not.toHaveBeenCalled();
  });

  it("signed in again in another tab, and this page has not heard: the press asks the device nothing and sends once", async () => {
    const { send } = await showDig(ENDS - HOUR);
    await settle(HOUR + 2_000);
    hold(begin("ANA"));
    expect(send().textContent).toBe("Sign in and send");
    await press("[data-dig-check-send]");
    expect(device.authenticate).not.toHaveBeenCalled();
    expect(sent).toHaveLength(1);
  });

  it("another account signed in elsewhere: the ordinary button, and nothing goes under that account", async () => {
    const { send } = await showDig(BEGAN + DAY);
    hold(begin("BROTHER"));
    await act(async () => { announceSessionChange(); });
    await settle();
    expect(send().textContent).toBe("Send my version");
    await press("[data-dig-check-send]");
    expect(dialog()!.dataset.signInAgain).toBe("OTHER_ACCOUNT");
    expect(sent).toEqual([]);
  });

  it("the page did not know: the ordinary button sends, is refused, and the dialog asks before the device does", async () => {
    await showDig(BEGAN + DAY);
    sessions[0]!.over = true;
    await press("[data-dig-check-send]");
    expect(sends()).toHaveLength(1);
    expect(device.authenticate).not.toHaveBeenCalled();
    expect(dialog()!.dataset.signInAgain).toBe("SIGNED_OUT");
    await press("[data-sign-in-again-passkey]");
    expect(sent).toHaveLength(1);
  });

  it("the person leaves the page during the check: it is stopped, and nothing goes", async () => {
    await showDig(ENDS - HOUR);
    await settle(HOUR + 2_000);
    device.authenticate = vi.fn(() => new Promise(() => undefined));
    await press("[data-dig-check-send]");
    device.cancel.mockClear();
    await cleanups.pop()!();
    expect(device.cancel).toHaveBeenCalled();
    expect(sends()).toHaveLength(0);
  });

  it("a report about a public debate has the same button, and goes once", async () => {
    const send = vi.fn(async (...given: unknown[]) => { void given; await contractClient.readSession(); return { state: "WITH_A_PERSON" }; });
    visited(ENDS - HOUR);
    await open(ENDS - HOUR, <V4PublicFlag publicRef={PAGE} catalog={C} locale="en" where="The main answer" send={send as never} readSession={async () => ({})} />, `/public/debate/${PAGE}`);
    await press("[data-public-report]");
    await type(document.querySelector<HTMLTextAreaElement>("[data-public-flag-scrim] textarea")!, "The main answer names a person who asked not to be named.");
    await act(async () => { document.querySelector<HTMLInputElement>("[data-public-flag-scrim] input[type=checkbox]")!.click(); });
    const button = () => document.querySelector<HTMLButtonElement>("[data-public-flag-scrim] button[type=submit]");
    expect(button()!.textContent).toBe("Send report");
    await settle(HOUR + 2_000);
    expect(button()!.textContent).toBe("Sign in and send");
    expect(document.querySelector("[data-public-flag-scrim] [data-sign-in-ended]")!.textContent).toBe("Your 30-day sign-in has ended. Your words are still here.");
    const real = device.authenticate;
    device.authenticate = vi.fn(async () => { throw new DOMException("x", "NotAllowedError"); });
    await press("[data-public-flag-scrim] button[type=submit]");
    // Nothing says it is on its way.
    expect(document.querySelector("[data-public-flag-sent]")).toBeNull();
    await press("[data-sign-in-again-close]");
    expect(send).not.toHaveBeenCalled();
    expect(document.querySelector("[data-public-flag-failed]")).toBeNull();
    expect(document.querySelector<HTMLTextAreaElement>("[data-public-flag-scrim] textarea")!.value).toContain("names a person");
    device.authenticate = real;
    vi.setSystemTime(Date.now() + 10);
    await press("[data-public-flag-scrim] button[type=submit]");
    expect(send).toHaveBeenCalledTimes(1);
    expect(document.querySelector("[data-public-flag-sent=WITH_A_PERSON]")).not.toBeNull();
  });
});

describe("another account answers, and the person leaves the page to it", () => {
  const QUESTION = "Should Ana's town close its bus line?";
  it.each([["Keep me signed in", "[data-sign-in-keep]", 0], ["Sign in and send", "[data-dig-check-send]", HOUR + 2_000]] as const)(
    "%s: the tab is emptied of the first person's question first, and then loads, once", async (_name, button, after) => {
      await showDig(ENDS - HOUR);
      window.history.replaceState({ routersOwn: "kept", v4ask: { step: "ask", words: QUESTION } }, "", `/debates?topic=${encodeURIComponent(QUESTION)}`);
      await settle(after);
      passkeyOf = "BROTHER";
      await press(button);
      expect(dialog()!.dataset.signInAgain).toBe("OTHER_ACCOUNT");
      expect(load.page).not.toHaveBeenCalled();
      let atLoad: unknown[] = [];
      load.page.mockImplementation(() => { atLoad = [window.history.state, window.location.search]; });
      await press("[data-sign-in-again-close]");
      expect(load.page).toHaveBeenCalledTimes(1);
      expect(atLoad).toEqual([{ routersOwn: "kept" }, ""]);
      expect(sent).toEqual([]);
      expect(asked(/^DELETE/u)).toEqual([]);
    });

  describe.each([["Keep me signed in", "[data-sign-in-keep]", 0], ["Sign in and send", "[data-dig-check-send]", HOUR + 2_000]] as const)("%s, and the dialog's script cannot be fetched", (_name, button, after) => {
    const unreachable = async (): Promise<never> => { throw new TypeError("Failed to fetch"); };
    it.each([["", false], [", nor the server after it", true]] as const)("the page does not stay for the other person%s: it is emptied and loads, once, and nothing is sent", async (_also, dropped) => {
      script = unreachable;
      const { host } = await showDig(ENDS - HOUR);
      window.history.replaceState({ v4ask: { step: "ask", words: QUESTION } }, "", HERE);
      await settle(after);
      passkeyOf = "BROTHER";
      net.handle = async (method, path, body) => {
        const answer = await server(method, path, body);
        if (dropped && path.endsWith("login/complete")) reached = false;
        return answer;
      };
      let atLoad: unknown[] = [];
      load.page.mockImplementation(() => { atLoad = [window.history.state, document.querySelector("textarea"), document.body.textContent!.includes(TYPED)]; });
      await press(button);
      expect(load.page).toHaveBeenCalledTimes(1);
      expect(atLoad).toEqual([{}, null, false]);
      await settle(31 * MINUTE);
      expect(document.contains(host)).toBe(false);
      expect(load.page).toHaveBeenCalledTimes(1);
      expect(sent).toEqual([]);
    });

    it("the check is closed by the page's own person: the page and the words stay", async () => {
      script = unreachable;
      const { field } = await showDig(ENDS - HOUR);
      await settle(after);
      device.authenticate = vi.fn(async () => { throw new DOMException("x", "NotAllowedError"); });
      await press(button);
      expect(load.page).not.toHaveBeenCalled();
      expect(document.contains(field())).toBe(true);
      expect(field().value).toBe(TYPED);
    });
  });

  describe.each([["Keep me signed in", "[data-sign-in-keep]", 0], ["Sign in and send", "[data-dig-check-send]", HOUR + 2_000]] as const)("%s, and what the server says comes late or not at all", (_name, button, after) => {
    /** Ana's words are on the screen. */
    const herWords = () => [...document.querySelectorAll("textarea")].some((field) => field.value === TYPED);
    /** Who is signed in is answered this much later, from the next sign-in on. */
    const slowFromNow = () => {
      let slow = false;
      net.handle = async (method, path, body) => {
        const answer = await server(method, path, body);
        if (path.endsWith("login/complete")) slow = true;
        if (slow && path === "/v1/session") await new Promise((done) => { setTimeout(done, 1_500); });
        return answer;
      };
    };

    it("the other person's own sign-in says it: the window is there before the server is asked, and \"Cancel\" after a second one gives them no page", async () => {
      await showDig(ENDS - HOUR);
      await settle(after);
      passkeyOf = "BROTHER";
      slowFromNow();
      await press(button);
      expect(dialog()!.dataset.signInAgain).toBe("OTHER_ACCOUNT");
      expect(herWords()).toBe(false);
      await press("[data-sign-in-again-sign-out]");
      await settle(2_000);
      expect(dialog()!.dataset.signInAgain).toBe("SIGNED_OUT");
      await press("[data-sign-in-again-passkey]");
      await press("[data-sign-in-again-close]");
      await settle(6_000);
      expect(held!.account).toBe("BROTHER");
      expect(herWords()).toBe(false);
      expect(load.page).toHaveBeenCalledTimes(1);
      expect(sent).toEqual([]);
    });

    it("the page's own person presses \"Cancel\" there: her page and her words stay, and nothing goes", async () => {
      await showDig(ENDS - HOUR);
      await settle(after);
      passkeyOf = "BROTHER";
      slowFromNow();
      await press(button);
      await press("[data-sign-in-again-sign-out]");
      await settle(2_000);
      passkeyOf = "ANA";
      await press("[data-sign-in-again-passkey]");
      await press("[data-sign-in-again-close]");
      await settle(6_000);
      expect(dialog()).toBeNull();
      expect(herWords()).toBe(true);
      expect(load.page).not.toHaveBeenCalled();
      expect(sent).toEqual([]);
    });

    it("the answer, the server and the window's script are all lost: the page is left to the other person as soon as the server is back, with no press", async () => {
      script = async () => { throw new TypeError("Failed to fetch"); };
      await showDig(ENDS - HOUR);
      await settle(after);
      passkeyOf = "BROTHER";
      answerLost = true;
      net.handle = async (method, path, body) => {
        try {
          return await server(method, path, body);
        } finally {
          if (path.endsWith("login/complete")) reached = false;
        }
      };
      await press(button);
      await settle(20_000);
      expect(load.page).not.toHaveBeenCalled();
      reached = true;
      await settle(MINUTE);
      expect(load.page).toHaveBeenCalledTimes(1);
      expect(sent).toEqual([]);
    });

    it("an answer that names the other person after she signed in again elsewhere is not believed: her tab is not emptied", async () => {
      script = async () => { throw new TypeError("Failed to fetch"); };
      await showDig(ENDS - HOUR);
      await settle(after);
      passkeyOf = "BROTHER";
      net.handle = async (method, path, body) => {
        const answer = await server(method, path, body);
        if (path.endsWith("login/complete")) {
          hold(begin("ANA"));
          reached = false;
        }
        return answer;
      };
      await press(button);
      await settle(500);
      reached = true;
      await settle(MINUTE);
      expect(load.page).not.toHaveBeenCalled();
      expect(herWords()).toBe(true);
    });
  });

  it.each(["BROTHER", "ANA"] as const)("Sign in and send, and the answer was lost (%s): every tab is told, and the words go only as their own person", async (who) => {
    await showDig(ENDS - HOUR);
    await settle(HOUR + 2_000);
    window.sessionStorage.setItem(SUPPORT_CONVERSATION_STORAGE_KEY, "a conversation");
    const told = vi.fn();
    cleanups.push(onConversationReset(told));
    passkeyOf = who;
    answerLost = true;
    await press("[data-dig-check-send]");
    expect(told).toHaveBeenCalled();
    expect(window.sessionStorage.getItem(SUPPORT_CONVERSATION_STORAGE_KEY)).toBeNull();
    expect(dialog()?.dataset.signInAgain).toBe(who === "ANA" ? undefined : "OTHER_ACCOUNT");
    expect(sent).toHaveLength(who === "ANA" ? 1 : 0);
  });

  it("Sign in and send, refused by the server: nobody signed in, so nobody is told and the help chat stays", async () => {
    await showDig(ENDS - HOUR);
    await settle(HOUR + 2_000);
    window.sessionStorage.setItem(SUPPORT_CONVERSATION_STORAGE_KEY, "a conversation");
    const told = vi.fn();
    cleanups.push(onConversationReset(told));
    net.handle = async (method, path) => (path.endsWith("login/complete") ? refused(401, "AUTH_CREDENTIALS_INVALID") : server(method, path));
    await press("[data-dig-check-send]");
    expect(dialog()!.dataset.signInAgain).toBe("SIGNED_OUT");
    expect(told).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(SUPPORT_CONVERSATION_STORAGE_KEY)).toBe("a conversation");
  });
});

describe("a new version of the site and the device's own window", () => {
  /** A device whose window stays open until the page calls it off, as the browser then says it. */
  const staysOpen = () => {
    let stop: (why: unknown) => void = () => undefined;
    device.authenticate = vi.fn(() => new Promise((_done, no) => { stop = no; }));
    device.cancel = vi.fn(() => { stop(new DOMException("x", "AbortError")); });
    return { close: () => { stop(new DOMException("x", "NotAllowedError")); } };
  };
  const held = () => [busyForLoad(), holdsOnLeaving()];

  it("no load by itself while it is open; closed, renewed or left, the load is free again", async () => {
    visited(ENDS - HOUR);
    const { leave } = await open(ENDS - HOUR);
    expect(held()).toEqual([false, false]);
    const { close } = staysOpen();
    await press("[data-sign-in-keep]");
    expect(held()).toEqual([true, true]);
    close();
    await settle();
    expect(held()).toEqual([false, false]);
    await press("[data-sign-in-keep]");
    expect(held()).toEqual([true, true]);
    await leave();
    expect(held()).toEqual([false, false]);
    await open(ENDS - HOUR);
    device.authenticate = vi.fn(async () => ({ id: "AQID", rawId: "AQID", type: "public-key", response: {} }));
    await press("[data-sign-in-keep]");
    expect(reminder()).toBeNull();
    expect(held()).toEqual([false, false]);
  });

  it("one that never closes is called off after five minutes, and the button can be pressed again", async () => {
    visited(ENDS - HOUR);
    await open(ENDS - HOUR);
    staysOpen();
    await press("[data-sign-in-keep]");
    await settle(5 * MINUTE);
    expect(held()).toEqual([true, true]);
    await settle(6_000);
    expect(held()).toEqual([false, false]);
    expect(reminder()!.querySelector("[role=alert]")!.textContent).toBe("That did not work. Please try again.");
    expect(document.querySelector("[data-sign-in-keep]")!.getAttribute("aria-busy")).toBeNull();
  });

  it("a check that was answered is not called off later", async () => {
    visited(ENDS - HOUR);
    await open(ENDS - HOUR, <p />);
    await press("[data-sign-in-keep]");
    device.cancel.mockClear();
    await settle(6 * MINUTE);
    expect(device.cancel).not.toHaveBeenCalled();
  });

  it("Sign in and send holds it from the press until the dialog is over", async () => {
    await showDig(ENDS - HOUR);
    await settle(HOUR + 2_000);
    staysOpen();
    expect(signInDialogIsOpen()).toBe(false);
    await press("[data-dig-check-send]");
    expect(dialog()).toBeNull();
    expect(signInDialogIsOpen()).toBe(true);
    await settle(5 * MINUTE + 6_000);
    expect(dialog()!.dataset.signInAgain).toBe("SIGNED_OUT");
    expect(signInDialogIsOpen()).toBe(true);
    await press("[data-sign-in-again-close]");
    expect(signInDialogIsOpen()).toBe(false);
    expect(sent).toEqual([]);
  });
});

describe("the sentences, as approved", () => {
  /** The first line of the reminder, in this language, this long before the end. */
  const says = async (before: number, locale: string) => {
    visited(ENDS - before);
    await open(ENDS - before, null, HERE, locale);
    return under()!.querySelector(".b")!.textContent;
  };

  it.each([
    ["en", "Your sign-in ends tomorrow at 18:40.", "Your sign-in ends on Saturday at 18:40."],
    ["ro", "Autentificarea dumneavoastră se încheie mâine, la 18:40.", "Autentificarea dumneavoastră se încheie sâmbătă, la 18:40."]
  ] as const)("the days before the last one (%s)", async (locale, tomorrow, saturday) => {
    expect(await says(20 * HOUR, locale)).toBe(tomorrow);
    await cleanups.pop()!();
    // Three days later in the week than Ana's first sign-in: this one ends on a Saturday.
    vi.setSystemTime(BEGAN + 3 * DAY);
    hold(begin("ANA"));
    const at = endsAt(held!) - 60 * HOUR;
    visited(at);
    await open(at, null, HERE, locale);
    expect(under()!.querySelector(".b")!.textContent).toBe(saturday);
  });

  it.each([
    ["en", "Your sign-in ends today at 18:40.", "A sign-in lasts 30 days, for your safety.", "Keep me signed in", "Later",
      "Your 30-day sign-in has ended. Your words are still here.", "Sign in and send"],
    ["ro", "Autentificarea dumneavoastră se încheie astăzi, la 18:40.", "O autentificare durează 30 de zile, pentru siguranța dumneavoastră.", "Păstrați-mă în cont", "Mai târziu",
      "Autentificarea de 30 de zile s-a încheiat. Cuvintele dumneavoastră sunt tot aici.", "Autentificați-vă și trimiteți"]
  ] as const)("the last day, and the end (%s)", async (locale, today, why, keep, later, over, send) => {
    const dig = await showDig(ENDS - HOUR, locale);
    expect([...reminder()!.querySelectorAll("p, button")].map((part) => part.textContent)).toEqual([today, why, keep, later]);
    await settle(HOUR + 2_000);
    expect(dig.line()).toBe(over);
    expect(dig.send().textContent).toBe(send);
  });

  it.each([
    ["en", "That did not work. Please try again.", "You were signed out. Everything on this page stays as it is."],
    ["ro", "Nu a funcționat. Vă rugăm să încercați din nou.", "Ați fost deconectat. Tot ce este pe această pagină rămâne așa cum este."]
  ] as const)("a check that did not work, and a sign-in that ended before its 30 days (%s)", async (locale, failed, out) => {
    const dig = await showDig(ENDS - HOUR, locale);
    device.authenticate = vi.fn(async () => { throw new DOMException("x", "NotAllowedError"); });
    await press("[data-sign-in-keep]");
    expect(reminder()!.querySelector("[role=alert]")!.textContent).toBe(failed);
    // Signed out in another tab.
    held!.over = true;
    hold(null);
    await act(async () => { announceSessionChange(); });
    await settle();
    expect(dig.line()).toBe(out);
    expect(dig.field().value).toBe(TYPED);
  });

  it.each([["en", "Done. You stay signed in until 22 January."], ["ro", "Gata. Rămâneți în cont până pe 22 ianuarie."]] as const)("kept signed in (%s)", async (locale, done) => {
    visited(ENDS - HOUR);
    await open(ENDS - HOUR, null, HERE, locale);
    await press("[data-sign-in-keep]");
    expect(under()!.textContent).toBe(done);
  });
});

describe("kept signed in: said where the reminder stood", () => {
  const stays = () => document.querySelector<HTMLElement>("[data-sign-in-stays]");
  const DONE = "Done. You stay signed in until 22 January.";

  it("above Send on a dig's last day, once, and to a screen reader once; coming back and typing change nothing, the next page ends it", async () => {
    visited(ENDS - HOUR);
    const { host, send, field } = await showDig(ENDS - HOUR);
    await press("[data-sign-in-keep]");
    await settle(100);
    expect(document.querySelectorAll("[data-sign-in-stays]")).toHaveLength(1);
    expect(host.querySelector("form [data-sign-in-stays]")).toBe(stays());
    expect(stays()!.textContent).toBe(DONE);
    expect(stays()!.compareDocumentPosition(send())).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    const announcer = document.getElementById("app-announcer")!;
    expect(announcer.textContent).toBe(DONE);
    announcer.textContent = "";
    await type(field(), `${TYPED} And more.`);
    await cameBack(ENDS);
    await settle(2 * MINUTE);
    expect(stays()!.textContent).toBe(DONE);
    expect(announcer.textContent).toBe("");
    expect(field().value).toBe(`${TYPED} And more.`);
  });

  it("under the bar two days before, with the day of that sign-in; gone on the next page", async () => {
    const at = ENDS - 60 * HOUR;
    visited(at);
    const { move } = await open(at);
    await press("[data-sign-in-keep]");
    expect(under()!.textContent).toBe("Done. You stay signed in until 20 January.");
    await move("/debates");
    expect(stays()).toBeNull();
    expect(reminder()).toBeNull();
  });

  it.each([
    ["the check was closed", () => { device.authenticate = vi.fn(async () => { throw new DOMException("x", "NotAllowedError"); }); }],
    ["the new end cannot be read", () => { down = "/v1/auth/sessions"; }],
    ["it was another account's passkey", () => { passkeyOf = "BROTHER"; }]
  ])("not said when %s", async (_name, prepare) => {
    visited(ENDS - HOUR);
    await open(ENDS - HOUR);
    prepare();
    await press("[data-sign-in-keep]");
    expect(stays()).toBeNull();
  });

  it("not said on a page the reminder does not belong on, when the person went there meanwhile", async () => {
    visited(ENDS - HOUR);
    const { move } = await open(ENDS - HOUR);
    let answer: (value: unknown) => void = () => undefined;
    device.authenticate = vi.fn(() => new Promise((done) => { answer = done; }));
    await press("[data-sign-in-keep]");
    await move("/checkout");
    answer({ id: "AQID", rawId: "AQID", type: "public-key", response: {} });
    await settle();
    expect(sessions.map((one) => one.over)).toEqual([true, false]);
    expect(stays()).toBeNull();
  });

  it("renewed in another tab before the press: said with that sign-in's end", async () => {
    visited(ENDS - HOUR);
    await open(ENDS - HOUR);
    hold(begin("ANA"));
    await press("[data-sign-in-keep]");
    expect(device.authenticate).not.toHaveBeenCalled();
    expect(stays()!.textContent).toBe(DONE);
  });

  it("no longer said once that sign-in is over, or another account is signed in", async () => {
    visited(ENDS - HOUR);
    const { leave } = await open(ENDS - HOUR);
    await press("[data-sign-in-keep]");
    expect(stays()).not.toBeNull();
    held!.over = true;
    hold(null);
    await act(async () => { announceSessionChange(); });
    await settle();
    expect(stays()).toBeNull();
    await leave();
    hold(begin("ANA", ENDS - 29 * DAY - 23 * HOUR));
    visited(ENDS);
    await open(ENDS);
    await press("[data-sign-in-keep]");
    expect(stays()).not.toBeNull();
    hold(begin("BROTHER"));
    await act(async () => { announceSessionChange(); });
    await settle();
    expect(stays()).toBeNull();
  });

  it("the next reminder, on a page left open all month, takes its place, and Later does not bring it back", async () => {
    visited(ENDS - HOUR);
    await open(ENDS - HOUR);
    await press("[data-sign-in-keep]");
    const next = endsAt(held!);
    held!.seenAt = next - HOUR;
    await cameBack(next - HOUR);
    expect(reminder()).not.toBeNull();
    expect(stays()).toBeNull();
    await press("[data-sign-in-later]");
    expect(document.querySelector("[data-sign-in-ends], [data-sign-in-stays]")).toBeNull();
  });
});
