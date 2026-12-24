// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import auth from "../../apps/ui/messages/en/auth.json";
import v4 from "../../apps/ui/messages/en/v4.json" with { type: "json" };
import romanian from "../../apps/ui/messages/ro/v4.json" with { type: "json" };
import { AuthCatalogProvider } from "../../apps/ui/components/AuthCatalogProvider.js";
import { LoginFlow } from "../../apps/ui/components/LoginFlow.js";
import { SignInAgainHost } from "../../apps/ui/components/SignInAgainHost.js";
import { SUPPORT_CONVERSATION_STORAGE_KEY } from "../../apps/ui/components/support/conversation.js";
import { useSessionState } from "../../apps/ui/components/TopBar.js";
import { announceSessionChange, onConversationReset, SESSION_CHANGE_CHANNEL } from "../../apps/ui/components/support/sessionChange.js";
import { contractClient, heldSessionCookie } from "../../apps/ui/lib/contractClient.js";
import { shortEmail } from "../../apps/ui/lib/emailShape.js";
import { accountOfPage, pageLoaded } from "../../apps/ui/lib/pageAccount.js";
import { readSignInAgain, throughSignIn } from "../../apps/ui/lib/signInAgain.js";
import type { TurnstileRenderOptions } from "../../apps/ui/lib/turnstile.js";
import { holdSessionCookies } from "../support/sessionCookie.js";
import { input, mount, unmount } from "./task11-harness.js";

/** Everything the page's own client sends, with what it holds (it takes the browser's fetch as the page loads, so the stand-in is there first). */
type Sent = Readonly<{ route: string; body: Record<string, unknown>; code: string | null }>;
const net = vi.hoisted(() => {
  const net = { sent: [] as Sent[], addresses: [] as string[], answer: async (_route: string, _body: Record<string, unknown>, _code: string | null): Promise<Response> => new Response(null, { status: 503 }) };
  globalThis.fetch = (async (address: string, init?: RequestInit) => {
    net.addresses.push(String(address));
    const route = `${init?.method ?? "GET"} ${String(address).replace(/^\/api/u, "")}`;
    const body = typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : {};
    const code = new Headers(init?.headers).get("x-csrf-token");
    net.sent.push({ route, body, code });
    return new Promise<Response>((answers, fails) => {
      init?.signal?.addEventListener("abort", () => fails(new DOMException("Aborted", "AbortError")));
      net.answer(route, body, code).then(answers, fails);
    });
  }) as typeof fetch;
  return net;
});
const device = vi.hoisted(() => ({ authenticate: null as unknown as ReturnType<typeof vi.fn> }));
vi.mock("@/lib/consumerWebAuthn", () => ({ createConsumerWebAuthnBrowser: () => ({ supportsConditional: async () => false,
  authenticate: (...given: unknown[]) => device.authenticate(...given), register: vi.fn(), cancel: vi.fn() }) }));
vi.mock("next/navigation", () => ({ usePathname: () => "/debates/1", useRouter: () => ({ push: vi.fn() }) }));

/*
 * The password and the codes of an ended sign-in, typed in the dialog over the page (components/SignInAgainWays.tsx): the same steps, the
 * same requests and the same refusals as the sign-in page, and nothing typed outlives its step. The server below answers as the real one
 * does: it says who is signed in on this browser, counts nothing itself, and makes a sign-in only on a right answer.
 */
const C = v4 as Record<string, string>;
const A = auth as Record<string, string>;
const SECRET = "made-up-word-for-this-test";
const EMAIL = "ana.pop@example.org";
const SHORT = "an•••@example.org";
const TOKEN = "t".repeat(43);
const ACCOUNT = { ANA: "owner:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", MARIA: "owner:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" } as const;

type Way = "passkey" | "totp" | "recovery_code" | "email_code";
/** The account of the page, and what the server answers. */
const site = { passkey: false, password: true as boolean | null, emailReads: true, ways: ["totp", "recovery_code", "email_code"] as readonly Way[], remembered: false,
  refuse: {} as Record<string, Array<number | "LOST" | "LOST_BUT_MADE" | readonly [number, string]>>, held: null as Promise<unknown> | null, next: "ANA" as keyof typeof ACCOUNT, keeps: true,
  /** Happens as the answer to a sign-in arrives. */
  entered: null as (() => void) | null };
let who: keyof typeof ACCOUNT | null = null;
let cookies: Readonly<{ drop(): void }> | null = null;
/** Every sign-in makes a session with a cookie value of its own, as the API does. */
let sessions = 0;
/** The sessions the server still takes, by the number each cookie value ends with. */
const live = new Set<number>();
const signedIn = (account: typeof who): void => {
  who = account;
  cookies?.drop();
  cookies = account === null ? null : holdSessionCookies(sessions += 1);
  if (account !== null) live.add(sessions);
};
const idOf = (number: number) => `22222222-2222-4222-8222-${String(number).padStart(12, "0")}`;
const session = (account: keyof typeof ACCOUNT, number = sessions) => ({ asker_id: ACCOUNT[account], session_id: idOf(number), caller_scope: "ASKER", ownership_provenance: "server_session", provisional_identity_model: false });
const minutes = (count: number) => new Date(Date.now() + count * 60_000).toISOString();
const enters = (): Response => {
  if (site.keeps) signedIn(site.next);
  const said = Response.json({ status: "authenticated", csrf_token: String(sessions).padStart(43, "c"), session: session(site.next) });
  site.entered?.();
  return said;
};
const answer = async (route: string, body: Record<string, unknown>, code: string | null): Promise<Response> => {
  if (route === "GET /v1/session") return who === null ? Response.json({ error: "SESSION_REQUIRED" }, { status: 401 }) : Response.json(session(who));
  if (route === "GET /v1/account/auth-methods") return Response.json({ recovery_codes_remaining: 7,
    methods: site.passkey ? [{ factor_id: "22222222-2222-4222-8222-222222222222", type: "passkey", label: null, created_at: "2026-01-01T00:00:00.000Z", last_used_at: null, removable: true }] : [],
    ...(site.password === true ? { available_step_up_methods: [], step_up_providers: [], email_codes: "on" }
      : { available_step_up_methods: ["provider"], step_up_providers: ["google"], ...(site.password === false ? { email_codes: "not_offered" } : {}) }) });
  if (route === "GET /v1/account/email") return site.emailReads ? Response.json({ email: EMAIL, recovery_email: null, pending: null, pseudonym: "QuietHeron" }) : new Response(null, { status: 503 });
  const refused = site.refuse[route]?.shift();
  if (site.held !== null) await site.held;
  if (refused === "LOST") throw new TypeError("Failed to fetch");
  if (refused === "LOST_BUT_MADE") { enters(); throw new TypeError("Failed to fetch"); }
  if (typeof refused === "number") return Response.json({ error: refused === 429 ? "MFA_RATE_LIMITED" : refused === 401 ? "AUTH_CREDENTIALS_INVALID" : "AUTH_TEMPORARILY_UNAVAILABLE" }, { status: refused });
  if (refused !== undefined) return Response.json({ error: refused[1] }, { status: refused[0] });
  if (route === "POST /v1/auth/login") return "challenge_token" in body || site.remembered ? enters()
    : Response.json({ status: "mfa_required", challenge_token: TOKEN, available_methods: site.ways }, { status: 202 });
  if (route === "POST /v1/auth/login/email-code/send") return Response.json({ status: "code_sent", expires_at: minutes(10), resend_after: new Date(Date.now() - 1).toISOString() });
  if (route === "POST /v1/auth/login/email-code/complete" || route === "POST /v1/auth/passkeys/login/complete") return enters();
  if (route === "POST /v1/auth/passkeys/login/options") return Response.json({ challenge_handle: "h".repeat(43), expires_at: "2099-01-01T00:00:00.000Z", options: { challenge: "h".repeat(43), rpId: "site.test", userVerification: "required" } });
  // As the API does: only with the code of the very session the browser sends.
  if (/^(?:POST \/v1\/auth\/logout|DELETE )/u.test(route) && code !== heldSessionCookie()) return Response.json({ error: "CSRF_VALIDATION_FAILED" }, { status: 403 });
  if (route === "POST /v1/auth/logout") { live.delete(Number(/\d+$/u.exec(code!)![0])); signedIn(null); return new Response(null, { status: 204 }); }
  if (route === "DELETE /v1/auth/remembered-devices") return Response.json({ forgotten: 1 });
  const ended = /^DELETE \/v1\/auth\/sessions\/.*?-0*(\d+)$/u.exec(route);
  if (ended !== null) return new Response(null, { status: live.delete(Number(ended[1])) ? 204 : 404 });
  return new Response(null, { status: 404 });
};

const cleanups: Array<() => void | Promise<void>> = [];
beforeEach(() => {
  Object.assign(site, { passkey: false, password: true, emailReads: true, ways: ["totp", "recovery_code", "email_code"], remembered: false, refuse: {}, held: null, next: "ANA", keeps: true, entered: null });
  net.sent.length = 0;
  net.addresses.length = 0;
  net.answer = answer;
  device.authenticate = vi.fn(async () => ({ id: "AQID", rawId: "AQID", type: "public-key", response: {} }));
  vi.stubGlobal("PublicKeyCredential", class {});
  live.clear();
  signedIn("ANA");
  pageLoaded(heldSessionCookie, "/debates/1");
});
afterEach(async () => {
  vi.useRealTimers();
  while (cleanups.length) await cleanups.pop()!();
  signedIn(null);
  delete window.turnstile;
  document.querySelectorAll("script[data-turnstile], script#dialectical-document-bootstrap").forEach((script) => script.remove());
  window.sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const settle = () => act(async () => { for (let i = 0; i < 12; i += 1) await new Promise((resolve) => setTimeout(resolve, 0)); });
const find = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector);
const press = async (selector: string) => {
  await act(async () => { const button = find(selector)!; button.focus(); button.click(); });
  await settle();
};
const dialog = () => find("[data-sign-in-again]");
/** Presses the dialog's button whose words start with `words`. */
const pressWords = async (words: string) => {
  const button = [...dialog()!.querySelectorAll<HTMLButtonElement>("button")].find((one) => one.textContent!.trim().startsWith(words));
  if (button === undefined) throw new Error(`no button "${words}" in: ${dialog()!.textContent}`);
  await act(async () => { button.focus(); button.click(); });
  await settle();
};
const type = async (selector: string, value: string) => { await input(document.body, selector, value); await settle(); };
const submit = async () => { await act(async () => dialog()!.querySelector("form")!.requestSubmit()); await settle(); };
const stage = () => find("[data-sign-in-again-stage]")?.dataset.signInAgainStage ?? null;
const said = () => find("[data-sign-in-again-failed]")!.textContent;
const logins = () => net.sent.filter(({ route }) => route.startsWith("POST /v1/auth/")).map(({ route, body }) => [route.slice("POST /v1/auth/".length), body]);

/** A page with typed words and one request, whose sign-in ends before the press. */
async function showPage(props: Partial<React.ComponentProps<typeof SignInAgainHost>> = {}) {
  const answers: string[] = [];
  const request = vi.fn(async () => {
    if (who === null) throw new ContractHttpError("SESSION_REQUIRED", 401, "x", "SESSION_REQUIRED");
    return "done";
  });
  const Page = () => {
    const button = useRef<HTMLButtonElement | null>(null);
    return <main><h1>Are buses emptier?</h1><input name="beneath" type="text" defaultValue="typed words" /><input name="beneath-password" type="password" autoComplete="current-password" />
      <button type="button" ref={button} data-go="" onClick={() => { void throughSignIn(request, { purpose: "DIG", returnFocus: button }).then(() => answers.push("done"), () => answers.push("refused")); }}>Dig</button></main>;
  };
  const { host, root } = await mount(<AuthCatalogProvider catalog={auth}><SignInAgainHost catalog={C} {...props} /><Page /></AuthCatalogProvider>);
  let gone = false;
  const leave = async () => { if (!gone) { gone = true; await unmount(root, host); } };
  cleanups.push(leave);
  await settle();
  return { host, request, answers, leave };
}
/** The page, its sign-in ended, and the request pressed: the dialog is up. */
async function asked(props: Partial<React.ComponentProps<typeof SignInAgainHost>> = {}) {
  const page = await showPage(props);
  signedIn(null);
  net.sent.length = 0;
  await press("[data-go]");
  // Its script is fetched on the first press of the page.
  for (let i = 0; i < 200 && dialog() === null; i += 1) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); }); }
  await settle();
  return page;
}
const password = async (secret = SECRET) => { await type("[name=password]", secret); await submit(); };
/** Everywhere a page could keep what was typed. */
const kept = () => [document.documentElement.outerHTML, [...document.querySelectorAll("input,textarea")].map((field) => (field as HTMLInputElement).value).join("\n"),
  JSON.stringify({ ...window.sessionStorage, ...window.localStorage }), document.cookie, window.location.href, JSON.stringify(window.history.state), JSON.stringify({ ...readSignInAgain(), returnFocus: null })].join("\n");

describe("an account with a password: the whole sign-in is in the dialog", () => {
  it("shows whose account it is by the shortened address, starts in the password, and needs no other tab", async () => {
    await asked();
    const box = dialog()!;
    expect(stage()).toBe("password");
    expect(find("[data-sign-in-again-email]")!.textContent).toBe(SHORT);
    expect(box.textContent).not.toContain(EMAIL);
    expect(document.activeElement).toBe(find("[name=password]"));
    expect(document.getElementById(box.getAttribute("aria-labelledby")!)!.textContent).toBe(C["v4.signInAgain.title"]);
    expect(document.getElementById(box.getAttribute("aria-describedby")!)!.textContent).toBe(`${C["v4.signInAgain.text"]} ${C["v4.signInAgain.after.DIG"]}`);
    expect(find("[data-sign-in-again-page], [data-sign-in-again-back], [data-sign-in-again-other-email], iframe")).toBeNull();
    // The one link is for a forgotten password, and says that it opens a new tab.
    const links = [...box.querySelectorAll("a")];
    expect(links.map((link) => [link.getAttribute("href"), link.target, link.rel, link.textContent])).toEqual([
      ["/reset-password", "_blank", "noopener", `${A["auth.login.help.passwordLink"]} ${C["v4.common.newTab"]}`]]);
  });

  it("gives the browser's list of passwords one form of its own, with the full address first in it", async () => {
    await asked();
    const form = dialog()!.querySelector("form")!;
    const fields = [...form.querySelectorAll("input")];
    expect(fields.map((field) => [field.name, field.type, field.autocomplete, field.readOnly])).toEqual([
      ["email", "text", "username", true], ["password", "password", "current-password", false]]);
    expect(fields[0]!.value).toBe(EMAIL);
    expect(form.parentElement!.closest("form")).toBeNull();
    expect(dialog()!.contains(find("[name=beneath-password]"))).toBe(false);
  });

  it("the authenticator app's code: the request goes once more by itself, and the page is as it was", async () => {
    const { host, request, answers } = await asked();
    await password();
    expect(stage()).toBe("code");
    expect(dialog()!.querySelector("h2")!.textContent).toBe(A["auth.login.twoStepVerification"]);
    expect(document.activeElement).toBe(find("[name=code]"));
    await type("[name=code]", "123 456");
    expect(logins()).toEqual([["login", { email: EMAIL, password: SECRET }], ["login", { challenge_token: TOKEN, code: "123456" }]]);
    expect(dialog()).toBeNull();
    expect(request).toHaveBeenCalledTimes(2);
    expect(answers).toEqual(["done"]);
    expect(host.querySelector<HTMLInputElement>("[name=beneath]")!.value).toBe("typed words");
    expect(document.activeElement).toBe(find("[data-go]"));
  });

  it("works through the site's own client, a stand-in with no members to copy", async () => {
    // The test runner gives the pages another client in its place, so its shape is made here.
    const real = contractClient as unknown as Record<PropertyKey, unknown>;
    const standIn = new Proxy({}, { get: (_target, name) => (typeof real[name] === "function" ? (...input: unknown[]) => (real[name] as (...given: unknown[]) => unknown)(...input) : undefined) });
    expect(Object.keys(standIn)).toEqual([]);
    const { SignInAgainDialog } = await import("../../apps/ui/components/SignInAgainDialog.js");
    const { host, root } = await mount(<AuthCatalogProvider catalog={auth}>
      <SignInAgainDialog view={{ step: "SIGNED_OUT", purpose: "DIG", mayHavePasskey: false, password: true, email: EMAIL } as never} catalog={{ ...C, ...A }} client={standIn as never} /></AuthCatalogProvider>);
    cleanups.push(() => unmount(root, host));
    await settle();
    await password();
    expect(stage()).toBe("code");
    await pressWords(A["auth.emailCode.choice"]!);
    await type("[name=email-code]", "123456");
    expect(logins().map(([route]) => route)).toEqual(["login", "login/email-code/send", "login/email-code/complete"]);
    expect(stage()).toBe("made");
  });

  it("the emailed code: sent to the shortened address, with the 30 days ticked as on the sign-in page", async () => {
    const { answers } = await asked();
    await password();
    await pressWords(A["auth.emailCode.choice"]!);
    expect(stage()).toBe("email");
    expect(dialog()!.querySelector("h2")!.textContent).toBe(A["auth.emailCode.title"]);
    expect(dialog()!.textContent).toContain(A["auth.emailCode.sentTo"]!.replace("{email}", SHORT));
    expect(dialog()!.textContent).not.toContain(EMAIL);
    expect(document.activeElement).toBe(find("[name=email-code]"));
    await act(async () => find("[name=remember_device]")!.click());
    await type("[name=email-code]", "123456");
    expect(logins().slice(1)).toEqual([["login/email-code/send", { challenge_token: TOKEN }], ["login/email-code/complete", { challenge_token: TOKEN, code: "123456", remember_device: true }]]);
    expect(answers).toEqual(["done"]);
  });

  it("a recovery code; Back from the second step starts again with an empty password", async () => {
    const { answers } = await asked();
    await password();
    await press("[data-sign-in-again-back]");
    expect(stage()).toBe("password");
    expect(find<HTMLInputElement>("[name=password]")!.value).toBe("");
    expect(document.activeElement).toBe(find("[name=password]"));
    await password();
    await pressWords(A["auth.login.useRecoveryCode"]!);
    expect(document.activeElement).toBe(find("[name=code]"));
    expect(find("[name=remember_device]")).toBeNull();
    await type("[name=code]", "AAAA-BBBB");
    await submit();
    expect(logins().at(-1)).toEqual(["login", { challenge_token: TOKEN, code: "AAAA-BBBB" }]);
    expect(answers).toEqual(["done"]);
  });

  it("a remembered device: the password is enough", async () => {
    site.remembered = true;
    const { answers } = await asked();
    await password();
    expect(logins()).toHaveLength(1);
    expect(dialog()).toBeNull();
    expect(answers).toEqual(["done"]);
  });

  it("the sign-in the site has ended offers only to start again, from an empty password", async () => {
    site.refuse["POST /v1/auth/login/email-code/send"] = [401];
    await asked();
    await password();
    await pressWords(A["auth.emailCode.choice"]!);
    expect(stage()).toBe("ended");
    expect(dialog()!.textContent).toContain(A["auth.emailCode.ended"]);
    expect(document.activeElement!.textContent).toBe(A["auth.emailCode.startAgain"]);
    await pressWords(A["auth.emailCode.startAgain"]!);
    expect(stage()).toBe("password");
    expect(find<HTMLInputElement>("[name=password]")!.value).toBe("");
  });
});

describe("an account with a passkey and a password", () => {
  beforeEach(() => { site.passkey = true; site.ways = ["passkey", "totp", "recovery_code", "email_code"]; });

  it("the passkey first and the password as the other way; the way back empties the password", async () => {
    await asked();
    expect(stage()).toBe("ways");
    expect([...dialog()!.querySelectorAll("a, button")].map((one) => one.textContent)).toEqual([A["auth.passkey.signIn"], C["v4.signInAgain.usePassword"], C["v4.makePublic.cancel"]]);
    expect(find("[name=password]")).toBeNull();
    await press("[data-sign-in-again-password]");
    expect(document.activeElement).toBe(find("[name=password]"));
    await type("[name=password]", SECRET);
    await press("[data-sign-in-again-back]");
    expect(stage()).toBe("ways");
    expect(document.activeElement).toBe(find("[data-sign-in-again-passkey]"));
    expect(kept()).not.toContain(SECRET);
    await press("[data-sign-in-again-password]");
    expect(find<HTMLInputElement>("[name=password]")!.value).toBe("");
    expect(logins()).toEqual([]);
  });

  it("the device's own window left open: the password can be chosen, and its late answer signs nobody in", async () => {
    let touched: (credential: unknown) => void = () => undefined;
    device.authenticate = vi.fn(() => new Promise((resolve) => { touched = resolve; }));
    const { answers } = await asked();
    await press("[data-sign-in-again-passkey]");
    await press("[data-sign-in-again-password]");
    await act(async () => { touched({ response: {} }); });
    await settle();
    expect(logins().map(([route]) => route)).toEqual(["passkeys/login/options"]);
    expect(said()).toBe("");
    await password();
    await type("[name=code]", "123456");
    expect(answers).toEqual(["done"]);
  });

  it("the passkey as the second step holds this account's own passkeys, and is not offered where the browser has none", async () => {
    const { answers, leave } = await asked();
    await press("[data-sign-in-again-password]");
    await password();
    await pressWords(A["auth.passkey.signIn"]!);
    expect(logins()[1]).toEqual(["passkeys/login/options", { continuation_token: TOKEN }]);
    expect(answers).toEqual(["done"]);
    await leave();
    signedIn("ANA");
    vi.stubGlobal("PublicKeyCredential", undefined);
    await asked();
    expect(stage()).toBe("password");
    await password();
    expect(stage()).toBe("code");
    expect(dialog()!.textContent).not.toContain(A["auth.passkey.signIn"]);
  });
});

describe("refusals and lockouts", () => {
  const CASES: ReadonlyArray<readonly [string, number | "LOST" | readonly [number, string], string]> = [
    ["a wrong password", 401, A["auth.login.signInFailed"]!],
    ["too many tries", 429, A["auth.login.tooManyAttempts"]!],
    ["the site is down", 503, A["auth.lockout.failed"]!],
    ["the connection went", "LOST", A["auth.lockout.failed"]!],
    ["the bot check refused", [403, "TURNSTILE_REJECTED"], A["auth.botCheck.rejected"]!],
    ["the bot check is down", [503, "TURNSTILE_UNAVAILABLE"], A["auth.botCheck.unavailable"]!],
    ["the country", [451, "COUNTRY_SERVICE_UNAVAILABLE"], A["auth.signUp.countryUnavailable"]!]
  ];
  it.each(CASES)("%s is said for what it is, in the dialog, with the cursor back in the password", async (_name, refusal, sentence) => {
    site.refuse["POST /v1/auth/login"] = [refusal];
    const { request } = await asked();
    await password();
    expect(said()).toBe(sentence);
    expect(find("[data-sign-in-again-failed]")!.getAttribute("role")).toBe("alert");
    expect(document.activeElement).toBe(find("[name=password]"));
    expect(request).toHaveBeenCalledTimes(1);
    expect(find("[data-sign-in-again-other-email]") !== null).toBe(refusal === 401);
  });

  it("each code's own refusal and lockout", async () => {
    site.refuse["POST /v1/auth/login"] = [];
    await asked();
    await password();
    site.refuse["POST /v1/auth/login"] = [401, 429, 503];
    for (const sentence of ["auth.login.authenticationCodeRejected", "auth.login.tooManyAttempts", "auth.login.verificationFailed"]) {
      await type("[name=code]", "111111");
      expect(said()).toBe(A[sentence]);
      expect([find<HTMLInputElement>("[name=code]")!.value, document.activeElement === find("[name=code]")]).toEqual(["", true]);
    }
    await pressWords(A["auth.emailCode.choice"]!);
    site.refuse["POST /v1/auth/login/email-code/complete"] = [401, 429];
    for (const sentence of ["auth.emailCode.wrong", "auth.emailCode.tooManyTries"]) {
      await type("[name=email-code]", "111111");
      expect(said()).toBe(A[sentence]);
    }
    site.refuse["POST /v1/auth/login/email-code/send"] = [429];
    await pressWords(A["auth.emailCode.resend"]!);
    expect(said()).toBe(A["auth.emailCode.tooManyCodes"]);
  });

  it("counts as on the sign-in page: the same tries are the same requests, one for each press, and nothing is tried again by itself", async () => {
    const walk = async (within: () => HTMLElement, email: boolean) => {
      site.refuse = { "POST /v1/auth/login": [401, 401, 429] };
      net.sent.length = 0;
      if (email) await input(within(), "[name=email]", EMAIL);
      for (const secret of ["one", "two", "three", SECRET]) {
        await input(within(), "[name=password]", secret);
        await act(async () => within().querySelector("form")!.requestSubmit());
        await settle();
      }
      return logins();
    };
    const page = await mount(<LoginFlow catalog={auth} onAuthenticated={() => undefined} />);
    signedIn(null);
    const there = await walk(() => page.host, true);
    await unmount(page.root, page.host);
    signedIn("ANA");
    pageLoaded(heldSessionCookie, "/debates/1");
    vi.stubGlobal("PublicKeyCredential", class {});
    await asked();
    const here = await walk(() => dialog()!, false);
    expect(there).toHaveLength(4);
    expect(here).toEqual(there);
  });

  it("a second press while the site checks sends nothing more", async () => {
    let let_go: (value: unknown) => void = () => undefined;
    site.held = new Promise((resolve) => { let_go = resolve; });
    await asked();
    await type("[name=password]", SECRET);
    await submit();
    await submit();
    expect(find<HTMLInputElement>("[name=password]")!.disabled).toBe(true);
    expect(logins()).toHaveLength(1);
    await act(async () => { let_go(null); });
    await settle();
    expect(stage()).toBe("code");
  });

  it("after a wrong password another address can be typed, for an account whose address has changed", async () => {
    site.refuse["POST /v1/auth/login"] = [401];
    const { answers } = await asked();
    await password("old");
    await press("[data-sign-in-again-other-email]");
    expect(find("[data-sign-in-again-email]")).toBeNull();
    const field = find<HTMLInputElement>("[name=email]")!;
    expect([field.type, field.readOnly, field.value, document.activeElement === field, find<HTMLInputElement>("[name=password]")!.value, said()]).toEqual(["email", false, "", true, "", ""]);
    await type("[name=email]", "new@example.org");
    site.refuse["POST /v1/auth/login"] = [401];
    await password("older");
    // The cursor is back in the password, not in the address that was typed.
    expect(document.activeElement).toBe(find("[name=password]"));
    await password();
    await type("[name=code]", "123456");
    expect(logins()[2]).toEqual(["login", { email: "new@example.org", password: SECRET }]);
    expect(answers).toEqual(["done"]);
  });

  it.each([["the password on a remembered device", async () => { site.remembered = true; site.refuse["POST /v1/auth/login"] = ["LOST_BUT_MADE"]; await password(); }],
    ["the emailed code", async () => { await password(); await pressWords(A["auth.emailCode.choice"]!); site.refuse["POST /v1/auth/login/email-code/complete"] = ["LOST_BUT_MADE"]; await type("[name=email-code]", "123456"); }]])(
    "the answer to %s was lost but the sign-in was made: the server is asked, and the request goes", async (_name, walk) => {
      const { answers } = await asked();
      window.sessionStorage.setItem(SUPPORT_CONVERSATION_STORAGE_KEY, "a chat with the helper");
      await walk();
      expect(window.sessionStorage.getItem(SUPPORT_CONVERSATION_STORAGE_KEY)).toBeNull();
      expect(dialog()).toBeNull();
      expect(answers).toEqual(["done"]);
    });
});

it("the network fails at the password and nobody was signed in: the person's chat with the helper stays, as on the sign-in page", async () => {
  await asked();
  window.sessionStorage.setItem(SUPPORT_CONVERSATION_STORAGE_KEY, "a chat with the helper");
  site.refuse["POST /v1/auth/login"] = ["LOST"];
  await password();
  expect(logins()).toHaveLength(1);
  expect(stage()).toBe("password");
  expect(window.sessionStorage.getItem(SUPPORT_CONVERSATION_STORAGE_KEY)).toBe("a chat with the helper");
});

describe("the password never outlives its step", () => {
  it.each([["Cancel", async () => { await type("[name=password]", SECRET); await press("[data-sign-in-again-close]"); }],
    ["Escape", async () => { await type("[name=password]", SECRET); await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await settle(); }],
    ["the second step", async () => { await password(); expect(stage()).toBe("code"); }],
    ["the sign-in", async () => { await password(); await type("[name=code]", "123456"); expect(dialog()).toBeNull(); }],
    ["another account's sign-in", async () => { site.next = "MARIA"; site.remembered = true; await password(); expect(dialog()!.dataset.signInAgain).toBe("OTHER_ACCOUNT"); }],
    ["leaving the page", async () => { await type("[name=password]", SECRET); }]])("after %s it is nowhere on the page, in the browser's storage or in the address", async (name, walk) => {
    const { leave } = await asked();
    await walk();
    if (name === "leaving the page") await leave();
    expect(kept()).not.toContain(SECRET);
    // Asked again, the form is empty.
    if (name === "Cancel") {
      await press("[data-go]");
      expect(find<HTMLInputElement>("[name=password]")!.value).toBe("");
    }
  });

  it.each(["Cancel", "Escape"])("%s lets go of its box before the box is gone, so nothing holds on to it, and the pressed button has the focus", async (way) => {
    await asked();
    await type("[name=password]", SECRET);
    const field = find<HTMLInputElement>("[name=password]")!;
    await act(async () => field.focus());
    const letGo = vi.fn(() => field.isConnected);
    field.addEventListener("blur", letGo);
    if (way === "Cancel") await act(async () => find("[data-sign-in-again-close]")!.click());
    else await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await settle();
    expect(dialog()).toBeNull();
    expect(letGo.mock.results.map(({ value }) => value)).toEqual([true]);
    expect(document.activeElement).toBe(find("[data-go]"));
  });

  it("on a remembered device, where it signs in alone: a sign-in the browser did not keep is asked for again with an empty box", async () => {
    site.remembered = true;
    site.keeps = false;
    await asked();
    await type("[name=password]", SECRET);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await act(async () => dialog()!.querySelector("form")!.requestSubmit());
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(stage()).toBe("made");
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(stage()).toBe("password");
    expect(find<HTMLInputElement>("[name=password]")!.value).toBe("");
    expect(kept()).not.toContain(SECRET);
  });

  it("is sent only to this site, in one request, and never in an address", async () => {
    await asked();
    await password();
    await type("[name=code]", "123456");
    expect(net.addresses.every((address) => address.startsWith("/api/v1/"))).toBe(true);
    expect(net.addresses.join()).not.toContain(SECRET);
    expect(net.sent.filter(({ body }) => JSON.stringify(body).includes(SECRET))).toHaveLength(1);
  });

  it("no module of the dialog holds a place for it outside its component", () => {
    for (const file of ["components/SignInAgainWays.tsx", "components/SignInAgainDialog.tsx", "lib/signInAgain.ts"]) {
      const text = readFileSync(resolve(import.meta.dirname, "../../apps/ui", file), "utf8");
      expect([...text.matchAll(/^(?:let|var) .*$/gmu)].map(([line]) => line).filter((line) => /password|secret/iu.test(line) && !line.startsWith("let ways:")), file).toEqual([]);
      expect(text, file).not.toMatch(/localStorage|sessionStorage|useRef[^;]*password\.password/u);
    }
  });

  it("Cancel while the site checks the code: the sign-in made after it is over at once, and the request is not sent", async () => {
    const heard = vi.fn();
    cleanups.push(onConversationReset(heard));
    window.sessionStorage.setItem(SUPPORT_CONVERSATION_STORAGE_KEY, "a chat with the helper");
    const { request, answers } = await asked();
    await password();
    let let_go: (value: unknown) => void = () => undefined;
    site.held = new Promise((resolve) => { let_go = resolve; });
    await type("[name=code]", "123456");
    await press("[data-sign-in-again-close]");
    expect(answers).toEqual(["refused"]);
    heard.mockClear();
    await act(async () => { let_go(null); });
    await settle();
    expect(heard).toHaveBeenCalledWith("session-change");
    expect(window.sessionStorage.getItem(SUPPORT_CONVERSATION_STORAGE_KEY)).toBeNull();
    expect(who).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe("Cancel means cancel: nobody walks away signed in", () => {
  const FIELD = { code: "POST /v1/auth/login", email: "POST /v1/auth/login/email-code/complete", passkey: "POST /v1/auth/passkeys/login/complete" } as const;
  /** Goes to the last request of each way of signing in, and leaves it on its way. Answers what lets it arrive. */
  const upTo = {
    "the app's code": async () => { await password(); return [FIELD.code, () => type("[name=code]", "123456")] as const; },
    "a recovery code": async () => { await password(); await pressWords(A["auth.login.useRecoveryCode"]!); return [FIELD.code, async () => { await type("[name=code]", "AAAA-BBBB"); await submit(); }] as const; },
    "the emailed code": async () => { await password(); await pressWords(A["auth.emailCode.choice"]!); return [FIELD.email, () => type("[name=email-code]", "123456")] as const; },
    "the password on a remembered device": async () => { site.remembered = true; return [FIELD.code, () => password()] as const; },
    "the passkey": async () => [FIELD.passkey, () => press("[data-sign-in-again-passkey]")] as const
  };
  function Bar() { return <i data-bar={useSessionState("IN")} />; }
  /** What the site's top bar goes by; it has heard that somebody was signed out here. */
  const bar = () => document.querySelector("[data-bar]")!.getAttribute("data-bar");
  const midway = async (way: keyof typeof upTo, ticked = false, props: Parameters<typeof asked>[0] = {}) => {
    const told = vi.fn();
    const otherTab = new BroadcastChannel(SESSION_CHANGE_CHANNEL);
    const tabs: unknown[] = [];
    otherTab.onmessage = (event: MessageEvent) => { tabs.push(event.data); };
    cleanups.push(() => otherTab.close(), onConversationReset(told));
    if (way === "the passkey") site.passkey = true;
    const page = await asked(props);
    const top = await mount(<Bar />);
    cleanups.push(() => unmount(top.root, top.host));
    await act(async () => { window.dispatchEvent(new CustomEvent("debateai:staff-session-ended", { detail: { ended: true } })); });
    expect(bar()).toBe("OUT");
    const [route, send] = await upTo[way]();
    if (ticked) await act(async () => find("[name=remember_device]")!.click());
    let arrives: (value: unknown) => void = () => undefined;
    // Held at its last request only, once that one has left.
    const held = new Promise((resolve) => { arrives = resolve; });
    const before = net.answer;
    net.answer = async (asking, body, code) => { if (asking === route) await held; return before(asking, body, code); };
    await send();
    expect(net.sent.at(-1)!.route).toBe(route);
    window.sessionStorage.setItem(SUPPORT_CONVERSATION_STORAGE_KEY, "a chat with the helper");
    return { ...page, route, tabs, told, comes: () => act(async () => { arrives(null); }), arrives: async () => { await act(async () => { arrives(null); }); await settle(); await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); }); } };
  };
  const chat = () => window.sessionStorage.getItem(SUPPORT_CONVERSATION_STORAGE_KEY);
  const WAYS = Object.keys(upTo) as Array<keyof typeof upTo>;

  const LOGOUT = "POST /v1/auth/logout";
  const FORGET = "DELETE /v1/auth/remembered-devices";
  /** What the page asked the site for since the dialog was closed, but for who is signed in. */
  const endings = () => net.sent.map(({ route }) => route).filter((route) => route === LOGOUT || route.startsWith("DELETE "));
  const escape = async () => {
    await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await settle();
  };
  const after = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
  /** The sign-outs of the site fail in this way, `times` in a row. */
  const failing = (route: string, times: number, how: "NETWORK" | "NEVER" | 503) => {
    const before = net.answer;
    let left = times;
    net.answer = (asking, body, code) => {
      if (asking !== route || left === 0) return before(asking, body, code);
      left -= 1;
      return how === "NEVER" ? new Promise(() => undefined) : how === 503 ? Promise.resolve(new Response(null, { status: 503 })) : Promise.reject(new TypeError("Failed to fetch"));
    };
  };

  it.each(WAYS)("%s: the late sign-in is ended at once, this page and the other tabs are told once, and what was pressed is not sent", async (way) => {
    const { request, answers, tabs, told, arrives } = await midway(way);
    live.clear();
    await press("[data-sign-in-again-close]");
    expect([answers, chat(), told.mock.calls, tabs]).toEqual([["refused"], "a chat with the helper", [], []]);
    await arrives();
    expect([who, [...live], endings()]).toEqual([null, [], [LOGOUT]]);
    expect(chat()).toBeNull();
    expect(told.mock.calls).toEqual([["session-change"]]);
    expect(tabs).toEqual([{ type: "session-change" }]);
    expect(bar()).toBe("OUT");
    expect(dialog()).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
    // What the page says is true: the next press asks for the sign-in.
    await press("[data-go]");
    expect(dialog()!.dataset.signInAgain).toBe("SIGNED_OUT");
  });

  it.each(WAYS)("%s: the same when the site made the sign-in and its answer was lost", async (way) => {
    const { route, answers, tabs, told, arrives } = await midway(way);
    live.clear();
    site.refuse = { [route]: ["LOST_BUT_MADE"] };
    await escape();
    expect(answers).toEqual(["refused"]);
    await arrives();
    expect([who, [...live], chat(), told.mock.calls, tabs]).toEqual([null, [], null, [["session-change"]], [{ type: "session-change" }]]);
    expect([bar(), dialog()]).toEqual(["OUT", null]);
  });

  it.each(["the app's code", "the emailed code"] as const)("%s with the 30 days ticked: the device is forgotten first, while the server still takes the sign-in's word", async (way) => {
    const { arrives } = await midway(way, true);
    await press("[data-sign-in-again-close]");
    await arrives();
    expect([who, endings()]).toEqual([null, [FORGET, LOGOUT]]);
    expect(new Set(net.sent.filter(({ route }) => endings().includes(route)).map(({ code }) => code)).size).toBe(1);
  });

  it("the device cannot be forgotten: tried again, and the sign-out does not wait for it for ever", async () => {
    const { comes } = await midway("the app's code", true);
    failing(FORGET, 9, 503);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await act(async () => find("[data-sign-in-again-close]")!.click());
    await comes();
    await after(200);
    expect([who, endings()]).toEqual(["ANA", [FORGET]]);
    await after(10_000);
    expect([who, endings()]).toEqual([null, [FORGET, FORGET, FORGET, LOGOUT]]);
  });

  it.each([["the network fails", "NETWORK", 200], ["the site cannot", 503, 200], ["no answer comes", "NEVER", 5_200]] as const)(
    "the sign-out does not succeed (%s): the page says that they are signed in, and it is tried again until it does", async (_name, how, soon) => {
      const { answers, told, tabs, comes } = await midway("the app's code");
      failing(LOGOUT, 2, how);
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      await act(async () => find("[data-sign-in-again-close]")!.click());
      await comes();
      await after(soon);
      expect([who, bar(), dialog()?.dataset.signInAgain]).toEqual(["ANA", "IN", "PRESS_AGAIN"]);
      expect(dialog()!.textContent).toContain(C["v4.signInAgain.pressAgain"]);
      expect([told.mock.calls.length, answers]).toEqual([1, ["refused"]]);
      await after(20_000);
      expect([who, bar(), dialog(), told.mock.calls.length]).toEqual([null, "OUT", null, 2]);
      expect(endings()).toEqual([LOGOUT, LOGOUT, LOGOUT]);
      vi.useRealTimers();
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
      expect(tabs).toHaveLength(2);
    });

  it("once the person has read that they are signed in and closed it, nobody signs them out behind their back", async () => {
    const { request, answers, comes } = await midway("the app's code");
    failing(LOGOUT, 1, 503);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await act(async () => find("[data-sign-in-again-close]")!.click());
    await comes();
    await after(200);
    await act(async () => find("[data-sign-in-again-close]")!.click());
    await after(60_000);
    expect([who, bar(), dialog(), endings()]).toEqual(["ANA", "IN", null, [LOGOUT]]);
    vi.useRealTimers();
    await press("[data-go]");
    expect([answers, request.mock.calls.length]).toEqual([["refused", "done"], 2]);
  });

  it("it is not tried for ever", async () => {
    const { comes } = await midway("the app's code");
    failing(LOGOUT, 99, 503);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await act(async () => find("[data-sign-in-again-close]")!.click());
    await comes();
    await after(600_000);
    expect([who, endings().length, dialog()?.dataset.signInAgain]).toEqual(["ANA", 8, "PRESS_AGAIN"]);
  });

  const inAnotherTab = async (account: keyof typeof ACCOUNT) => {
    signedIn(account);
    await act(async () => { announceSessionChange(); });
    await settle();
  };

  it.each([false, true])("the same person signed in on this browser after Cancel: they stay signed in, and of the late one no device stays (ticked: %s)", async (ticked) => {
    const { request, told, arrives } = await midway("the app's code", ticked);
    await press("[data-sign-in-again-close]");
    await inAnotherTab("ANA");
    told.mockClear();
    await arrives();
    expect([who, endings(), bar(), dialog()]).toEqual(["ANA", ticked ? [FORGET] : [], "IN", null]);
    expect(told).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("another tab says that something changed before the answer is read: the late sign-in is not taken for one of their own, and is ended", async () => {
    const { arrives } = await midway("the app's code");
    live.clear();
    site.entered = () => { site.entered = null; announceSessionChange(); };
    await press("[data-sign-in-again-close]");
    await arrives();
    expect([who, [...live], endings(), dialog()]).toEqual([null, [], [LOGOUT], null]);
  });

  it("another person signed in after Cancel: the late one took their place in this browser, so it is ended and both are out", async () => {
    const { arrives } = await midway("the app's code");
    await press("[data-sign-in-again-close]");
    await inAnotherTab("MARIA");
    await arrives();
    expect([who, endings()]).toEqual([null, [LOGOUT]]);
  });

  it.each(["ANA", "MARIA"] as const)("%s signs in right after the late answer: that sign-in stays, and only the late one is ended", async (account) => {
    const { arrives } = await midway("the app's code");
    live.clear();
    site.entered = () => { site.entered = null; signedIn(account); };
    await press("[data-sign-in-again-close]");
    await arrives();
    expect(who).toBe(account);
    expect(endings()).toEqual([`DELETE /v1/auth/sessions/${idOf(sessions - 1)}`]);
    expect([...live]).toEqual([sessions]);
  });

  it("a session the browser did not keep, and one the server has ended by itself, need nothing", async () => {
    const { arrives } = await midway("the app's code");
    site.keeps = false;
    await press("[data-sign-in-again-close]");
    await arrives();
    expect([who, endings(), dialog()]).toEqual([null, [], null]);
  });

  it("the dialog asked for again meanwhile stays, and does not go on with the sign-in that was cancelled", async () => {
    const { answers, request, arrives } = await midway("the app's code");
    await press("[data-sign-in-again-close]");
    await press("[data-go]");
    await arrives();
    expect([who, dialog()!.dataset.signInAgain, answers]).toEqual([null, "SIGNED_OUT", ["refused"]]);
    expect(request).toHaveBeenCalledTimes(2);
  });

  /** From now on who is signed in is asked, and the answer waits (LATE), or the server is not reached (GONE). Answers what ends that. */
  const nobodySays = (how: "LATE" | "GONE") => {
    const before = net.answer;
    let ends: () => void = () => undefined;
    const over = new Promise<void>((done) => { ends = done; });
    net.answer = async (asking, body, code) => {
      if (asking !== "GET /v1/session") return before(asking, body, code);
      if (how === "GONE") throw new TypeError("Failed to fetch");
      await over;
      return before(asking, body, code);
    };
    return async () => {
      await act(async () => { net.answer = before; ends(); });
      await settle();
    };
  };
  /** The next time the page asks by itself. */
  const later = (ms = 1_300) => act(async () => { await new Promise((done) => setTimeout(done, ms)); });
  const words = () => find<HTMLInputElement>("main [name=beneath]")?.value ?? null;

  it.each(WAYS)("%s, made with another account: the page is theirs no longer before the server is asked who is signed in, and Cancel does not bring it back", async (way) => {
    const loadAnew = vi.fn();
    const { answers, arrives } = await midway(way, false, { loadAnew });
    site.next = "MARIA";
    const says = nobodySays("LATE");
    await arrives();
    expect([who, dialog()!.dataset.signInAgain, words()]).toEqual(["MARIA", "OTHER_ACCOUNT", null]);
    expect(find("[data-sign-in-again-stage]")).toBeNull();
    await escape();
    expect([dialog()!.dataset.signInAgain, words(), answers]).toEqual(["OTHER_ACCOUNT", null, []]);
    await says();
    expect([dialog()!.dataset.signInAgain, words(), answers]).toEqual(["OTHER_ACCOUNT", null, []]);
  });

  it.each(WAYS)("%s, made with the page's own account, and Cancel while the server is asked who is signed in: the page stays as it was, and nothing is sent", async (way) => {
    const loadAnew = vi.fn();
    const { answers, request, arrives } = await midway(way, false, { loadAnew });
    const says = nobodySays("LATE");
    await arrives();
    expect([dialog()!.dataset.signInAgain, stage()]).toEqual(["SIGNED_OUT", "made"]);
    await press("[data-sign-in-again-close]");
    expect([who, dialog(), words(), answers]).toEqual(["ANA", null, "typed words", ["refused"]]);
    await says();
    await later();
    expect([who, dialog(), words()]).toEqual(["ANA", null, "typed words"]);
    expect(request).toHaveBeenCalledTimes(1);
    expect(loadAnew).not.toHaveBeenCalled();
  });

  it.each(WAYS.flatMap((way) => [[way, "MARIA", 1], [way, "ANA", 0]] as const))("%s by %s, its answer lost and the server gone, and Cancel: once the server says who it is, a page of another account's is left (%i)", async (way, account, times) => {
    const loadAnew = vi.fn();
    const { route, arrives } = await midway(way, false, { loadAnew });
    site.next = account;
    site.refuse = { [route]: ["LOST_BUT_MADE"] };
    const says = nobodySays("GONE");
    await arrives();
    await press("[data-sign-in-again-close]");
    expect([who, dialog()]).toEqual([account, null]);
    await later();
    expect(loadAnew).not.toHaveBeenCalled();
    await says();
    await later(2_300);
    expect(loadAnew).toHaveBeenCalledTimes(times);
    // Said once, it is not asked for again: what the tab keeps has had its three reads by then (lib/v4/tabKept.ts).
    await later();
    const asks = net.sent.length;
    await later(4_300);
    expect([net.sent.length, loadAnew.mock.calls.length]).toEqual([asks, times]);
    if (account === "ANA") expect(words()).toBe("typed words");
  }, 20_000);

  it("the answer names another account, but the person signed in again in another tab meanwhile: it is not believed, and their page and words stay", async () => {
    const loadAnew = vi.fn();
    const { arrives } = await midway("the passkey", false, { loadAnew });
    site.next = "MARIA";
    site.entered = () => { signedIn("ANA"); };
    const says = nobodySays("GONE");
    await arrives();
    expect([who, dialog()!.dataset.signInAgain, words()]).toEqual(["ANA", "SIGNED_OUT", "typed words"]);
    await press("[data-sign-in-again-close]");
    await says();
    await later();
    expect([dialog(), words(), loadAnew.mock.calls.length]).toEqual([null, "typed words", 0]);
  });

  it("the same on a page nobody was signed in on: it is not given to the account of an answer that is not held any more", async () => {
    signedIn(null);
    pageLoaded(heldSessionCookie, "/debates/1");
    site.passkey = true;
    await asked();
    site.next = "MARIA";
    site.entered = () => { signedIn("ANA"); };
    await press("[data-sign-in-again-passkey]");
    expect(accountOfPage()).toBe(ACCOUNT.ANA);
  });

  it("the page heard that another account is signed in, and this dialog has not: Cancel says whose the page is in place of closing over it", async () => {
    const { answers } = await asked();
    const says = nobodySays("GONE");
    signedIn("MARIA");
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await says();
    expect(dialog()!.dataset.signInAgain).toBe("SIGNED_OUT");
    await contractClient.readSession();
    await press("[data-sign-in-again-close]");
    expect([dialog()!.dataset.signInAgain, words(), answers]).toEqual(["OTHER_ACCOUNT", null, []]);
  });

  it("the dialog cannot be fetched and the server is gone: once it says that another account is signed in, the page is left to them", async () => {
    const loadAnew = vi.fn();
    const page = await showPage({ loadAnew, load: async () => { throw new TypeError("Failed to fetch"); } });
    page.request.mockImplementation(async () => { throw new ContractHttpError("SESSION_REQUIRED", 401, "x", "SESSION_REQUIRED"); });
    signedIn("MARIA");
    const says = nobodySays("GONE");
    await press("[data-go]");
    expect([page.answers, loadAnew.mock.calls.length]).toEqual([["refused"], 0]);
    await says();
    await later();
    expect(loadAnew).toHaveBeenCalledTimes(1);
  });

  it("the page left while the site checks is a Cancel too", async () => {
    const { leave, arrives } = await midway("the app's code");
    await leave();
    await arrives();
    expect([who, endings()]).toEqual([null, [LOGOUT]]);
  });

  it.each(WAYS)("%s: a refusal that comes after tells nobody anything", async (way) => {
    const { route, tabs, told, arrives } = await midway(way);
    site.refuse = { [route]: [401] };
    await press("[data-sign-in-again-close]");
    await arrives();
    expect([who, chat(), told.mock.calls, tabs, bar()]).toEqual([null, "a chat with the helper", [], [], "OUT"]);
  });

  it("with the dialog still open, a sign-in whose answer was lost is told to the other tabs too, and the request goes", async () => {
    const { route, answers, tabs, arrives } = await midway("the app's code");
    site.refuse = { [route]: ["LOST_BUT_MADE"] };
    await arrives();
    expect([answers, tabs, chat()]).toEqual([["done"], [{ type: "session-change" }], null]);
  });
});

it("never opens over a page that has the sign-in form itself", async () => {
  await showPage();
  signedIn(null);
  pageLoaded(heldSessionCookie, "/login");
  await press("[data-go]");
  expect(dialog()).toBeNull();
  expect(readSignInAgain()).toBeNull();
});

describe("the page beneath", () => {
  it("is inert while the dialog is up, and takes the focus back once it is not", async () => {
    const { host } = await asked();
    expect(host.hasAttribute("inert")).toBe(true);
    expect(find("[data-sign-in-again-scrim]")!.closest("[inert]")).toBeNull();
    const focused: boolean[] = [];
    find("[data-go]")!.addEventListener("focus", () => { focused.push(host.hasAttribute("inert")); });
    await press("[data-sign-in-again-close]");
    expect(host.hasAttribute("inert")).toBe(false);
    expect(focused).toEqual([false]);
  });

  it("a part that was inert before stays so", async () => {
    const other = document.body.appendChild(document.createElement("div"));
    other.setAttribute("inert", "");
    cleanups.push(() => other.remove());
    await asked();
    await press("[data-sign-in-again-close]");
    expect(other.hasAttribute("inert")).toBe(true);
  });

  it("a second request while the password is typed is the same dialog, and the typing stays", async () => {
    await asked();
    await type("[name=password]", SECRET);
    await press("[data-go]");
    expect(document.querySelectorAll("[data-sign-in-again]")).toHaveLength(1);
    expect(find<HTMLInputElement>("[name=password]")!.value).toBe(SECRET);
  });
});

describe("the bot check of the sign-in page", () => {
  const SITE_KEY = "1x00000000000000000000AA";
  const widgets: Array<{ options: TurnstileRenderOptions; container: HTMLElement; resets: number; removed: boolean }> = [];
  beforeEach(() => {
    widgets.length = 0;
    const bootstrap = document.head.appendChild(document.createElement("script"));
    bootstrap.id = "dialectical-document-bootstrap";
    bootstrap.type = "text/plain";
    bootstrap.nonce = "abcdefghijklmnopqrstuv==";
    window.turnstile = {
      render: (container, options) => { widgets.push({ options, container, resets: 0, removed: false }); return String(widgets.length - 1); },
      reset: (id) => { widgets[Number(id)]!.resets += 1; },
      remove: (id) => { widgets[Number(id)]!.removed = true; }
    };
  });

  it("runs inside the form, its proof goes with the password once, and it goes with the form", async () => {
    site.refuse["POST /v1/auth/login"] = [401];
    await asked({ botCheckSiteKey: SITE_KEY });
    expect(widgets).toHaveLength(1);
    expect(dialog()!.querySelector("form")!.contains(widgets[0]!.container)).toBe(true);
    expect([widgets[0]!.options.sitekey, widgets[0]!.options.action]).toEqual([SITE_KEY, "login"]);
    expect(find<HTMLScriptElement>("script[data-turnstile]")!.nonce).toBe("abcdefghijklmnopqrstuv==");
    await act(async () => { widgets[0]!.options.callback("proof-1"); });
    await password("wrong");
    expect(widgets[0]!.resets).toBe(1);
    await act(async () => { widgets[0]!.options.callback("proof-2"); });
    await password();
    expect(logins()).toEqual([["login", { email: EMAIL, password: "wrong", turnstile_token: "proof-1" }], ["login", { email: EMAIL, password: SECRET, turnstile_token: "proof-2" }]]);
    expect(stage()).toBe("code");
    expect(widgets[0]!.removed).toBe(true);
  });

  it("asks nothing of the other company until the person chooses the password", async () => {
    site.passkey = true;
    await asked({ botCheckSiteKey: SITE_KEY });
    expect(find("script[data-turnstile]")).toBeNull();
    expect(widgets).toHaveLength(0);
    await press("[data-sign-in-again-password]");
    expect(widgets).toHaveLength(1);
  });

  it("Cancel while it still works: the password is never sent", async () => {
    await asked({ botCheckSiteKey: SITE_KEY });
    await type("[name=password]", SECRET);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await act(async () => dialog()!.querySelector("form")!.requestSubmit());
    await act(async () => find("[data-sign-in-again-close]")!.click());
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(logins()).toEqual([]);
    expect(widgets[0]!.removed).toBe(true);
  });

  it("a site without the check draws none", async () => {
    await asked();
    expect(find("[data-turnstile-challenge]")).toBeNull();
    expect(widgets).toHaveLength(0);
  });
});

describe("an account that signs in with Google alone, or could not say", () => {
  it("Google alone: no password is asked, and its address is not even read; the sign-in page opens in a new tab", async () => {
    site.password = false;
    await showPage();
    expect(net.sent.map(({ route }) => route)).not.toContain("GET /v1/account/email");
    signedIn(null);
    await press("[data-go]");
    expect(find("[name=password], [data-sign-in-again-password], [data-sign-in-again-passkey]")).toBeNull();
    const link = find<HTMLAnchorElement>("[data-sign-in-again-page]")!;
    expect([link.target, link.className]).toEqual(["_blank", "btn wide"]);
  });

  it("Google alone with a passkey: the passkey first, the new tab beside it", async () => {
    site.password = false;
    site.passkey = true;
    await asked();
    expect([...dialog()!.querySelectorAll("a, button")].map((one) => one.textContent)).toEqual([A["auth.passkey.signIn"], C["v4.digCheck.signIn"], C["v4.makePublic.cancel"]]);
  });

  it("not known: the form asks for the address too, and the new tab stays for an account of Google's", async () => {
    site.password = null;
    site.emailReads = false;
    vi.stubGlobal("PublicKeyCredential", undefined);
    const { answers } = await asked();
    expect(find<HTMLInputElement>("[name=email]")!.type).toBe("email");
    expect(document.activeElement).toBe(find("[name=email]"));
    expect(find("[data-sign-in-again-page]")!.className).toBe("link sm");
    await type("[name=email]", EMAIL);
    await password();
    await type("[name=code]", "123456");
    expect(answers).toEqual(["done"]);
  });
});

it("a sign-in the browser did not keep: the dialog says it is checking, then asks again, with the 30 days not ticked", async () => {
  site.keeps = false;
  await asked();
  await password();
  await act(async () => find("[name=remember_device]")!.click());
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await input(document.body, "[name=code]", "123456");
  await act(async () => { await vi.advanceTimersByTimeAsync(100); });
  expect(stage()).toBe("made");
  expect(dialog()!.textContent).toContain(A["auth.login.checking"]);
  await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
  expect(stage()).toBe("password");
  vi.useRealTimers();
  await password();
  expect(find<HTMLInputElement>("[name=remember_device]")!.checked).toBe(false);
  await type("[name=code]", "654321");
  expect(logins().slice(-1)).toEqual([["login", { challenge_token: TOKEN, code: "654321" }]]);
});

describe("words", () => {
  it("the layout hands over every word of v4 the dialog says", () => {
    const layout = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/layout.tsx"), "utf8");
    const keys = new RegExp(/const SIGN_IN_AGAIN_KEYS = \/(.+)\/u;/u.exec(layout)![1]!, "u");
    const used = ["SignInAgainDialog", "SignInAgainWays"].flatMap((file) => [...readFileSync(resolve(import.meta.dirname, `../../apps/ui/components/${file}.tsx`), "utf8").matchAll(/"((?:v4|auth)\.[A-Za-z.]+)"/gu)].map(([, key]) => key!));
    expect(used.length).toBeGreaterThan(12);
    for (const key of used) {
      if (key.startsWith("auth.")) expect(A[key], key).toBeTypeOf("string");
      else expect([keys.test(key), typeof C[key]], key).toEqual([true, "string"]);
    }
  });

  it("the two new ones, in English and Romanian", () => {
    const ro = romanian as Record<string, string>;
    expect(["usePassword", "otherEmail"].map((key) => [C[`v4.signInAgain.${key}`], ro[`v4.signInAgain.${key}`]])).toEqual([
      ["Use your password", "Folosiți parola"], ["Use another email address", "Folosiți altă adresă de e-mail"]]);
  });

  it("an address is shortened to what its own person knows it by", () => {
    expect(["ana@example.org", "ab@example.org", "x@example.org", "ștefan.p@example.org", "no-at", ""].map(shortEmail)).toEqual([
      "an•••@example.org", "a•••@example.org", "x•••@example.org", "șt•••@example.org", "no-at", ""]);
  });
});
