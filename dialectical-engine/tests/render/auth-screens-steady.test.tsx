// @vitest-environment jsdom
// Flicker pass, January 2027: what a person sees on the sign-in screens before, between and after their steps. A page
// opened from an emailed link shows that link's step first and nothing else, a shown alert stays through the next try,
// and the screen that signed a person in stays until what follows takes its place.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import { LINK_ARRIVING, LinkArrivalScript } from "../../apps/ui/components/auth/linkArrival";
import { RecoveryFlow } from "../../apps/ui/components/auth/RecoveryFlow";
import { RecoveryHelpFlow } from "../../apps/ui/components/auth/RecoveryHelpFlow";
import EnrollMfaPage from "../../apps/ui/app/enroll-mfa/page";
import { LockoutPrompt } from "../../apps/ui/components/auth/LockoutPrompt";
import { AuthShell } from "../../apps/ui/components/AuthShell";
import { LoginFlow } from "../../apps/ui/components/LoginFlow";
import { SignUpFlow } from "../../apps/ui/components/SignUpFlow";
import { MfaRecoveryFlow } from "../../apps/ui/components/MfaRecoveryFlow";
import { PasswordResetFlow } from "../../apps/ui/components/PasswordResetFlow";
import { BackupEmailConfirmation } from "../../apps/ui/components/BackupEmailVerification";
import { pickRegion } from "../support/signupRegion.js";
import "./legal-texts-loaded.js";
import { holdReadableCookies, PASSWORD_RESET_CSRF_COOKIE } from "../support/sessionCookie.js";
import auth from "../../apps/ui/messages/en/auth.json";
import mfa from "../../apps/ui/messages/en/mfa-recovery.json";
import reset from "../../apps/ui/messages/en/password-reset.json";

/** What a test makes the page's own client answer: /verify-email takes none as a prop. */
const own = vi.hoisted(() => ({ answers: {} as Record<string, unknown> }));
vi.mock("@/lib/contractClient", async original => {
  const real = await original<{ contractClient: object }>();
  return { ...real, contractClient: new Proxy(real.contractClient, { get: (client, name) => own.answers[String(name)] ?? Reflect.get(client, name) }) };
});
vi.mock("@/components/auth/TurnstileChallenge", async () => {
  const { useEffect } = await import("react");
  return { TurnstileChallenge: ({ onToken, resetKey }: { onToken: (token: string) => void; resetKey?: number }) => { useEffect(() => onToken("test-proof"), [onToken, resetKey]); return null; } };
});

const TOKEN = "k".repeat(43);
const RESET_COOKIE = "__Host-debateai-password-reset-csrf";
let root: Root;
const never = () => new Promise<never>(() => { });
const title = () => document.querySelector("#auth-title")?.textContent ?? null;
const marked = () => document.documentElement.hasAttribute(LINK_ARRIVING);
const alertBox = () => document.querySelector<HTMLElement>(".authAlert");
const render = (element: ReactElement) => act(async () => root.render(element));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.documentElement.removeAttribute(LINK_ARRIVING);
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  own.answers = {};
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

/** Runs the script the server draws, against this document's address. */
function runScript(element: ReactElement): string {
  const code = /<script[^>]*>([\s\S]*)<\/script>/u.exec(renderToStaticMarkup(element))![1]!;
  vi.useFakeTimers();
  try { new Function(code)(); } finally { vi.useRealTimers(); }
  return code;
}

it("the page's script marks the document for a link, a held step, or a page that only links lead to, and for nothing else", () => {
  window.history.replaceState(null, "", "/reset-password");
  runScript(<LinkArrivalScript nonce="n" held={RESET_COOKIE} />);
  expect(marked()).toBe(false);
  runScript(<LinkArrivalScript nonce="n" always />);
  expect(marked()).toBe(true);
  document.documentElement.removeAttribute(LINK_ARRIVING);
  vi.spyOn(document, "cookie", "get").mockReturnValue(`a=1; ${RESET_COOKIE}=x`);
  runScript(<LinkArrivalScript nonce="n" held={RESET_COOKIE} />);
  expect(marked()).toBe(true);
  document.documentElement.removeAttribute(LINK_ARRIVING);
  window.history.replaceState(null, "", `/recover#token=${TOKEN}`);
  const code = runScript(<LinkArrivalScript nonce="n" />);
  expect(marked()).toBe(true);
  // It only asks whether there is a fragment: it changes no address and writes none of it into the page.
  expect(window.location.hash).toBe(`#token=${TOKEN}`);
  expect(code).not.toMatch(/replaceState|innerHTML|fetch|console/u);
  expect(document.documentElement.outerHTML).not.toContain(TOKEN);
  // No nonce, no script: the site's policy would refuse it.
  expect(renderToStaticMarkup(<LinkArrivalScript nonce={undefined} />)).toBe("");
});

const noClient = {} as never;
const flows: readonly (readonly [string, string, string, ReactElement])[] = [
  ["/recover", "token", auth["auth.recovery.title"], <RecoveryFlow catalog={auth} locale="en" client={noClient} />],
  ["/recover/help", "token", auth["auth.recoveryHelp.request.title"], <RecoveryHelpFlow catalog={auth} locale="en" client={noClient} />],
  ["/recover-authenticator", "token", mfa["link.title"], <MfaRecoveryFlow client={noClient} />],
  ["/reset-password", "cancel", reset["cancel.title"], <PasswordResetFlow client={noClient} />],
  ["/verify-backup-email", "token", mfa["backup.link.title"], <BackupEmailConfirmation client={noClient} />]
];
it.each(flows)("%s opened from a #%s link draws that step alone, takes the link out of the address and keeps the entry's state", async (path, name, heading, element) => {
  // What Next writes on the entry: its tree names the page by the whole address the visit began with, token and all.
  const entry = (address: string) => ({ __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: { tree: ["", { children: ["page", {}, address] }] } });
  window.history.replaceState(entry(`${path}#${name}=${TOKEN}`), "", `${path}#${name}=${TOKEN}`);
  document.documentElement.setAttribute(LINK_ARRIVING, "");
  // Every headline that was in the page while it could be seen.
  const seen: (string | null)[] = [];
  const look = new MutationObserver(() => { if (!marked()) seen.push(title()); });
  look.observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  const written = vi.spyOn(window.history, "replaceState");
  await render(element);
  look.disconnect();
  expect(title()).toBe(heading);
  expect(new Set(seen)).toEqual(new Set([heading]));
  expect(marked()).toBe(false);
  // The person opened the page on this step, so the headline takes no focus.
  expect(document.activeElement).toBe(document.body);
  expect(window.location.hash).toBe("");
  // Next's own state stays on the entry, without the token: with no state there, Back to this page changed the address
  // and not the screen; with the token in it, the router's next refresh could put it back in the address.
  expect(written.mock.calls[0]).toEqual([entry(path), "", path]);
  // Then the router is told: the same address once more, without its own mark.
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
  expect(written).toHaveBeenLastCalledWith(null, "", window.location.href);
  expect(JSON.stringify(written.mock.calls)).not.toContain(TOKEN);
  expect(document.documentElement.outerHTML).not.toContain(TOKEN);
});

it("a browser that holds a reset waits on the shell alone, then opens on the step the server names", async () => {
  window.history.replaceState(null, "", "/reset-password");
  holdReadableCookies(PASSWORD_RESET_CSRF_COOKIE);
  let answer!: (state: unknown) => void;
  const client = { status: () => new Promise(resolve => { answer = resolve; }) };
  await render(<PasswordResetFlow client={client as never} />);
  expect(marked()).toBe(true);
  await act(async () => answer({ status: "password_required", password_min_length: 8, password_max_length: 1024, expires_at: new Date(Date.now() + 1_800_000).toISOString() }));
  expect(marked()).toBe(false);
  expect(title()).toBe(reset["password.title"]);
  expect(document.activeElement).toBe(document.body);
});

it("a held step the server never names is waited for five seconds, then the page shows its first form", async () => {
  window.history.replaceState(null, "", "/reset-password");
  holdReadableCookies(PASSWORD_RESET_CSRF_COOKIE);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await render(<PasswordResetFlow client={{ status: never } as never} />);
    expect(marked()).toBe(true);
    await act(async () => { vi.advanceTimersByTime(5_000); });
    expect(marked()).toBe(false);
    expect(title()).toBe(reset["request.title"]);
  } finally { vi.useRealTimers(); }
});

it("a shown alert stays through the next try: replaced by another refusal, gone with a right answer", async () => {
  window.history.replaceState(null, "", `/recover/help#token=${TOKEN}`);
  let settle!: Readonly<{ ok: () => void; no: () => void }>;
  const client = { request: () => new Promise<void>((resolve, reject) => { settle = { ok: resolve, no: () => reject(new ContractHttpError("UNAUTHORIZED", 401, "refused", "RECOVERY_PERMIT_PROOF_INVALID")) }; }) };
  await render(<RecoveryHelpFlow catalog={auth} locale="en" client={client as never} />);
  const press = async () => {
    const field = document.querySelector<HTMLInputElement>("[name=current-password]")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "a password");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  };
  await press();
  expect(alertBox()).toBeNull();
  await act(async () => settle.no());
  const first = alertBox();
  const line = first!.querySelector("p");
  expect(first!.textContent).toBe(auth["auth.recoveryHelp.wrongPassword"]);
  await press();
  expect(alertBox()).toBe(first);
  await act(async () => settle.no());
  // The same box, so nothing under it moved; a new line in it, so a screen reader hears the refusal again.
  expect(alertBox()).toBe(first);
  expect(first!.querySelector("p")).not.toBe(line);
  expect(first!.textContent).toBe(auth["auth.recoveryHelp.wrongPassword"]);
  await press();
  await act(async () => settle.ok());
  expect(title()).toBe(auth["auth.recoveryHelp.requested.title"]);
  expect(alertBox()).toBeNull();
});

/** A request whose answers the test gives, one by one. */
function answered<Answer>() {
  const waiting: { yes: (value: Answer) => void; no: (why: unknown) => void }[] = [];
  return { ask: vi.fn(() => new Promise<Answer>((yes, no) => { waiting.push({ yes, no }); })), next: () => waiting.shift()! };
}
const wrong = (code = "AUTH_CREDENTIALS_INVALID") => new ContractHttpError("UNAUTHORIZED", 401, "refused", code);
const fill = (name: string, value: string) => act(async () => {
  const box = document.querySelector<HTMLInputElement>(`[name=${name}]`)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, value);
  box.dispatchEvent(new Event("input", { bubbles: true }));
});
const send = () => act(async () => document.querySelector<HTMLInputElement>("form input")!.form!.requestSubmit());
const press = (text: string) => act(async () => [...document.querySelectorAll("button")].find(button => button.textContent!.trim().startsWith(text))!.click());

/** Refused twice with the same answer: the alert stays up through the second try, and its line is new for it. */
async function refusedTwice(sentence: string, again: () => Promise<void>, refuse: () => void) {
  await again();
  expect(alertBox()).toBeNull();
  await act(async () => refuse());
  const first = alertBox()!, line = first.querySelector("p");
  expect(first.textContent).toBe(sentence);
  await again();
  expect(alertBox()).toBe(first);
  expect(first.querySelector("p")).toBe(line);
  await act(async () => refuse());
  expect(alertBox()).toBe(first);
  expect(first.querySelector("p")).not.toBe(line);
  expect(first.textContent).toBe(sentence);
}

it("signing in: a refusal stays through the next try of every step, and goes with a right answer, another step or another way", async () => {
  const password = answered<unknown>(), code = answered<unknown>(), sent = answered<unknown>(), emailed = answered<unknown>(), passkey = answered<unknown>();
  const done = vi.fn();
  await render(<LoginFlow onAuthenticated={done} browser={{ supportsConditional: async () => false, authenticate: vi.fn(), register: vi.fn(), cancel: vi.fn() } as never} client={{
    beginLogin: password.ask, completeLogin: code.ask, sendEmailSignInCode: sent.ask, completeEmailSignInCode: emailed.ask, beginPasskeyLogin: passkey.ask, completePasskeyLogin: vi.fn()
  } as never} />);
  await refusedTwice(auth["auth.passkey.cancelled"], () => press(auth["auth.passkey.signIn"]), () => passkey.next().no(new Error("offline")));
  await fill("email", "person@example.com");
  await fill("password", "not-a-real-one");
  // The refusal of one way stays while another way is tried, and is replaced by that one's own.
  await send();
  expect(alertBox()!.textContent).toBe(auth["auth.passkey.cancelled"]);
  await act(async () => password.next().no(wrong()));
  const refused = alertBox()!.textContent;
  expect(refused).not.toBe(auth["auth.passkey.cancelled"]);
  await send();
  expect(alertBox()!.textContent).toBe(refused);
  await act(async () => password.next().yes({ status: "mfa_required", challenge_token: TOKEN, available_methods: ["totp", "recovery_code", "email_code"] }));
  expect(title()).toBe(auth["auth.login.twoStepVerification"]);
  expect(alertBox()).toBeNull();

  await refusedTwice(auth["auth.login.authenticationCodeRejected"], () => fill("code", "123456"), () => code.next().no(wrong()));
  // The other ways in stay drawn while a code is checked, switched off: gone for that moment, they moved the page's foot.
  const ways = document.querySelector(".authHelp")!;
  expect(ways.closest("[inert]")).toBeNull();
  await fill("code", "123456");
  expect(document.querySelector(".authHelp")).toBe(ways);
  expect(ways.closest("[inert]")).not.toBeNull();
  await act(async () => code.next().no(wrong()));
  expect(ways.closest("[inert]")).toBeNull();
  await press(auth["auth.login.useRecoveryCode"]);
  expect(alertBox()).toBeNull();

  const choice = auth["auth.emailCode.choice"];
  await refusedTwice(auth["auth.emailCode.sendFailed"], () => press(choice), () => sent.next().no(new Error("offline")));
  await press(choice);
  expect(alertBox()).not.toBeNull();
  await act(async () => sent.next().yes({ status: "code_sent", expires_at: new Date(Date.now() + 600_000).toISOString(), resend_after: new Date(Date.now() + 60_000).toISOString() }));
  expect(title()).toBe(auth["auth.emailCode.title"]);
  expect(alertBox()).toBeNull();

  const other = () => act(async () => emailed.next().no(wrong()));
  await fill("email-code", "123456");
  await other();
  const box = alertBox()!;
  await fill("email-code", "654321");
  expect(alertBox()).toBe(box);
  await act(async () => emailed.next().yes({ status: "authenticated" }));
  // The screen that signed the person in stays up, without the old refusal.
  expect(done).toHaveBeenCalledOnce();
  expect(title()).toBe(auth["auth.emailCode.title"]);
  expect(alertBox()).toBeNull();
});

it("signing up: a refusal and its reload stay through the next try, and are gone with a right answer and after coming back", async () => {
  const register = answered<unknown>(), reload = vi.fn();
  await render(<SignUpFlow turnstile={{ siteKey: "test-site", nonce: "n" }} client={{ register: register.ask } as never} reloadPage={reload} />);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  await pickRegion("RO");
  const ready = async () => {
    for (const name of ["age-confirmed", "privacy-accepted", "terms-accepted"]) {
      const box = document.querySelector<HTMLInputElement>(`[name=${name}]`)!;
      if (!box.checked) await act(async () => box.click());
    }
    await fill("email", "person@example.test");
    await fill("password", "Correct horse 7!");
  };
  const again = async () => { await ready(); await act(async () => document.querySelector<HTMLFormElement>("[data-form=signup]")!.requestSubmit()); };
  await refusedTwice(auth["auth.signUp.creationFailed"], again, () => register.next().no(new Error("offline")));
  const reloadButton = () => [...document.querySelectorAll("button")].find(button => button.textContent === auth["auth.signUp.reloadDocuments"]);
  await again();
  await act(async () => register.next().no(new ContractHttpError("CONFLICT", 409, "x", "LEGAL_DOCUMENT_STALE")));
  expect(alertBox()!.textContent).toBe(auth["auth.signUp.documentsUpdated"]);
  const button = reloadButton()!;
  await again();
  expect(reloadButton()).toBe(button);
  button.click();
  expect(reload).not.toHaveBeenCalled();
  await act(async () => register.next().no(new Error("offline")));
  expect(alertBox()!.textContent).toBe(auth["auth.signUp.creationFailed"]);
  expect(reloadButton()).toBeUndefined();
  await again();
  await act(async () => register.next().yes({ status: "accepted", retry_after_seconds: 60 }));
  expect(document.querySelector("[data-form=signup]")).toBeNull();
  expect(alertBox()).toBeNull();
  await press(auth["auth.pending.different"]);
  expect(document.querySelector("[data-form=signup]")).not.toBeNull();
  expect(alertBox()).toBeNull();
});

it("the lock-out card's page keeps one screen: before the card is wanted, while the account is read, and when no card is needed", async () => {
  const done = vi.fn();
  const methods = { methods: [], recovery_codes_remaining: 10, available_step_up_methods: [], step_up_providers: [] };
  const authMethods = vi.fn(async () => methods);
  const card = (active: boolean) => <LockoutPrompt active={active} moment="sign-in" catalog={auth} client={{ authMethods } as never} onDone={done} frame={(head, body) => <main data-head={head === null ? "own" : "card"}>{body}</main>} />;
  await render(card(false));
  const screen = document.querySelector("main")!;
  expect(authMethods).not.toHaveBeenCalled();
  await render(card(true));
  expect(done).toHaveBeenCalledOnce();
  expect(document.querySelector("main")).toBe(screen);
  expect(screen.dataset.head).toBe("own");
});

it("the sign-in shell alone is drawn under the mark, and a button's words change with its fill", () => {
  const css = (file: string) => readFileSync(join(process.cwd(), "apps/ui/app/design", file), "utf8");
  expect(css("screens/30-auth.css")).toContain(`html[${LINK_ARRIVING}] :is(.au-flow,.authSay){display:none}`);
  const button = /\n\.btn\{[^}]*\}/u.exec(css("app.css"))![0];
  expect(button).toMatch(/background-color \.2s/u);
  expect(button).toMatch(/,color 0s \.035s\}/u);
});

/**
 * jsdom lays nothing out, so the boxes are made up: a room of 764 px under the top row and, centred in it while nothing
 * holds it, a block of `height()` px.
 */
function layOut(height: () => number): void {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const body = this.classList.contains("authBody"), flow = this.classList.contains("au-flow");
    const top = flow ? 64 + (764 - height()) / 2 : 64;
    return { top, height: body ? 764 : flow ? height() : 0 } as DOMRect;
  });
}
const held = () => document.querySelector<HTMLElement>(".authBody")!.style;

it("the block is held where it was centred: one that grows takes the room under it, and only another step or window moves its top", async () => {
  let height = 500;
  const watched = vi.fn();
  vi.stubGlobal("ResizeObserver", class { observe = watched; unobserve() { } disconnect() { } });
  layOut(() => height);
  const shell = (title: string, alert = false, step?: string) => <AuthShell eyebrow="e" title={title} description="" footer={null} step={step}>{alert ? <p>alert</p> : null}</AuthShell>;
  await render(shell("One"));
  expect(held().paddingTop).toBe("132px");
  height = 600;
  await render(shell("One", true));
  expect(held().paddingTop).toBe("132px");
  // The room under the block is the stylesheet's to give, down to this much. Nothing watches the block's height: a
  // padding set from a ResizeObserver changed the page while it was being told of a change, an error in Safari.
  expect(held().paddingBottom).toBe("16px");
  expect(watched.mock.calls.filter(([element]) => (element as Element).closest(".authBody"))).toEqual([]);
  height = 300;
  await render(shell("Two"));
  expect(held().paddingTop).toBe("232px");
  height = 400;
  window.innerWidth += 200;
  window.dispatchEvent(new Event("resize"));
  expect(held().paddingTop).toBe("182px");
  // A named step: under the same title another one is centred for itself, and one whose title changes keeps its top.
  height = 700;
  await render(shell("Two", false, "tall"));
  expect(held().paddingTop).toBe("32px");
  height = 500;
  await render(shell("Three", false, "tall"));
  expect(held().paddingTop).toBe("32px");
});

it("a page taller than its window keeps the length it was drawn with while its block grows into the room under it", async () => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (this.classList.contains("auth")) return { top: 0, height: 1100 } as DOMRect;
    if (this.classList.contains("authBody")) return { top: 64, height: 1000 } as DOMRect;
    return { top: 104, height: this.classList.contains("au-flow") ? 888 : 0 } as DOMRect;
  });
  const style = document.createElement("style");
  style.textContent = ".auth{min-height:900px}";
  document.body.append(style);
  await render(<AuthShell eyebrow="e" title="One" description="" footer={null}>{null}</AuthShell>);
  expect([held().paddingTop, held().paddingBottom, held().minHeight]).toEqual(["40px", "16px", "1000px"]);
});

const totp = (token: "enrollment_token" | "challenge_handle") => ({ secret: "JBSWY3DPEHPK3PXP", otpauthUri: "otpauth://totp/x?secret=JBSWY3DPEHPK3PXP", expires_at: new Date(Date.now() + 300_000).toISOString(), [token]: "c".repeat(43) });
const nothingOwed = { age_confirmation_required: false, legal_acceptance_required: false };
const setUps: readonly (readonly [string, string, string, () => ReactElement])[] = [
  ["/verify-email", "password", "Inbox owner pass 1", () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ status: "mfa_required" }), { status: 200 })));
    own.answers = {
      pendingOnboardingStatus: async () => ({ status: "pending_mfa", ...nothingOwed }),
      beginTotpEnrollment: async () => totp("enrollment_token"),
      completeTotpEnrollment: async () => { throw wrong(); }
    };
    return <EnrollMfaPage />;
  }],
  ["/recover", "code", "SAVED-CODE", () => <RecoveryFlow catalog={auth} locale="en" client={{
    recoveryProve: async () => ({ status: "RECOVERY_ENROLL_ONLY", recovery_capability: TOKEN, expires_at: new Date(Date.now() + 300_000).toISOString(), available_methods: ["passkey", "totp"], totp_unavailable_reason: null }),
    recoveryEnrollmentStatus: async () => ({ status: "RECOVERY_ENROLL_ONLY", ...nothingOwed }),
    beginRecoveryEnrollment: async () => ({ method: "totp", ...totp("challenge_handle") }),
    completeRecoveryEnrollment: async () => { throw wrong(); }
  } as never} />]
];
it.each(setUps)("%s: the QR step, much the taller under the same title, is centred for itself, and a wrong code there moves nothing", async (path, field, typed, element) => {
  const qr = () => document.querySelector(".au-qrRow") !== null;
  const refused = () => document.querySelector(".authEnrollment .note.bad") !== null;
  layOut(() => refused() ? 800 : qr() ? 700 : 400);
  window.history.replaceState(null, "", `${path}#token=${TOKEN}`);
  await render(element());
  const pressed = async (text: string) => {
    await act(async () => [...document.querySelectorAll("button")].find(button => button.textContent!.trim().startsWith(text))!.click());
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
  };
  await fill(field, typed);
  await pressed(auth["auth.continue"]);
  const heading = title();
  expect(held().paddingTop).toBe("182px");
  await pressed(auth["auth.enroll.useAuthenticator"]);
  expect(qr()).toBe(true);
  expect(title()).toBe(heading);
  expect(held().paddingTop).toBe("32px");
  await fill("code", "123456");
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
  expect(refused()).toBe(true);
  expect(held().paddingTop).toBe("32px");
});
