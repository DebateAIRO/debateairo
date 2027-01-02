// @vitest-environment jsdom
import { act } from "react";
import { readFileSync } from "node:fs";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ModerationStatement } from "@debateai/contract";
import { SecuritySettings } from "../../apps/ui/components/SecuritySettings.js";
import { SecurityConfirmation } from "../../apps/ui/components/auth/SecurityConfirmation.js";
import { SubscriptionControls, planStateOf, type SubscriptionClient } from "../../apps/ui/components/billing/SubscriptionControls.js";
import { ModerationNotices } from "../../apps/ui/components/ModerationNotices.js";
import { SettingsNav, SettingsPage, StDialog, type SettingsNavLabels } from "../../apps/ui/components/settings/SettingsFrame.js";
import type { SecurityFirstScreen } from "../../apps/ui/lib/accountFirstScreen.js";
import { takeEmailChangeLink } from "../../apps/ui/components/EmailSettings.js";
import { tellRouterFragmentIsGone } from "../../apps/ui/lib/spentFragment.js";
import settings from "../../apps/ui/messages/en/settings.json" with { type: "json" };
import auth from "../../apps/ui/messages/en/auth.json" with { type: "json" };
import pub from "../../apps/ui/messages/en/public.json" with { type: "json" };
import billing from "../../apps/ui/messages/en/billing.json" with { type: "json" };

/*
 * The account pages are drawn whole from their first look (the flicker pass of 1 January 2027). Their server reads the
 * sign-in gate's checks and the facts the page shows (lib/accountFirstScreen.ts) and hands them on, so a part that has
 * its fact is in the page the server sends and asks the site for nothing when the browser takes the page over. Before,
 * each part arrived when its own read answered and pushed what was under it. Also pinned here: one press pales only the
 * pressed button, the identity check opens at its full size, a dialog keeps its top edge, and the pushed-in door of the
 * page one is on does nothing.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("@/lib/consumerWebAuthn", () => ({ createConsumerWebAuthnBrowser: () => ({ register: vi.fn(), authenticate: vi.fn(), cancel: vi.fn() }) }));

let host: HTMLDivElement;
let root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
const settle = async (): Promise<void> => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };

const FACTOR = "11111111-1111-4111-8111-111111111111";
const METHODS = {
  methods: [{ factor_id: FACTOR, type: "passkey", label: "My key", created_at: "2026-10-01T10:00:00Z", last_used_at: null, removable: true }],
  recovery_codes_remaining: 9, available_step_up_methods: ["passkey", "password_totp"], step_up_providers: [], email_codes: "on"
};
let visit = 0;
/** What the security page's server hands on; `over` leaves a fact out or changes one. A new stamp each time: a new visit. */
function firstScreen(over: Record<string, unknown> = {}): SecurityFirstScreen {
  visit += 1;
  return {
    checks: { legalClear: false }, stamp: `visit-${visit}`, methods: METHODS, providers: { providers: [] }, links: { providers: [] },
    recovery: { state: "absent", email: null, pending: null }, pendingRecovery: { pending: null },
    phone: { phone_present: true, phone_masked: "+40 ••• 678", phone_verified: false, updated_at: null }, ...over
  } as unknown as SecurityFirstScreen;
}
const securityClient = () => ({
  authMethods: vi.fn().mockResolvedValue(METHODS), phoneProfile: vi.fn().mockResolvedValue({ phone_present: false, phone_masked: null, phone_verified: false, updated_at: null }),
  recoveryEmail: vi.fn().mockResolvedValue({ state: "absent", email: null, pending: null }), authProviders: vi.fn().mockResolvedValue({ providers: [] }),
  linkedSocialProviders: vi.fn().mockResolvedValue({ providers: [] }), listSessions: vi.fn().mockResolvedValue({ sessions: [] }), logout: vi.fn(),
  revokeAllSessions: vi.fn(), revokeSession: vi.fn(), pendingMfaRecovery: vi.fn().mockResolvedValue({ pending: null }),
  switchOffEmailCodes: vi.fn().mockResolvedValue(undefined), passkeyGrantAfterSignIn: vi.fn()
});
const security = (client: ReturnType<typeof securityClient>, first?: SecurityFirstScreen) =>
  <SecuritySettings client={client as never} catalog={settings} authCatalog={auth} publicCatalog={pub} locale="en" first={first} />;
const buttonNamed = (name: string): HTMLButtonElement => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === name && !b.closest("[role=dialog]"))!;

describe("the security page, from what its server read", () => {
  it("the page the server sends already holds the passkey row, the codes' count, the phone and Emailed sign-in codes", () => {
    const html = renderToString(security(securityClient(), firstScreen()));
    expect(html).toContain("My key");
    expect(html).toContain('<span class="b num">9</span>');
    expect(html).toContain("+40 ••• 678");
    expect(html).toContain('id="emailcodes"');
  });

  it("with every fact read on the server, the browser asks the site for none of them again", async () => {
    const client = securityClient();
    await act(async () => root.render(security(client, firstScreen())));
    await settle();
    expect(host.textContent).toContain("My key");
    for (const read of [client.authMethods, client.authProviders, client.linkedSocialProviders, client.recoveryEmail, client.pendingMfaRecovery, client.phoneProfile]) {
      expect(read).not.toHaveBeenCalled();
    }
  });

  it("a page drawn again from the same visit's reads (Back, Forward) starts from them and reads again", async () => {
    const client = securityClient(), first = firstScreen();
    await act(async () => root.render(security(client, first)));
    await settle();
    await act(async () => root.unmount());
    root = createRoot(host);
    await act(async () => root.render(security(client, first)));
    // Drawn at once from what it has, before any answer.
    expect(host.textContent).toContain("My key");
    await settle();
    expect(client.authMethods).toHaveBeenCalledOnce();
    expect(client.phoneProfile).toHaveBeenCalledOnce();
    expect(client.pendingMfaRecovery).toHaveBeenCalledOnce();
  });

  it("a fact the server could not read is read in the browser, as before", async () => {
    const client = securityClient();
    await act(async () => root.render(security(client, firstScreen({ recovery: undefined, phone: undefined }))));
    await settle();
    expect(client.recoveryEmail).toHaveBeenCalledOnce();
    expect(client.phoneProfile).toHaveBeenCalledOnce();
  });

  it("one press pales the pressed button alone; the others are locked and turn pale only if the wait is long", async () => {
    const client = securityClient();
    client.switchOffEmailCodes.mockReturnValue(new Promise(() => undefined));
    await act(async () => root.render(security(client, firstScreen())));
    await settle();
    const pressed = host.querySelector<HTMLButtonElement>("#emailcodes button")!;
    await act(async () => pressed.click());
    expect(pressed.classList.contains("off")).toBe(true);
    const others = [...host.querySelectorAll<HTMLButtonElement>(".st-col section:not(#sessions) button.btn")].filter((b) => b !== pressed && !b.closest("#phone"));
    expect(others.length).toBeGreaterThan(2);
    for (const other of others) {
      expect(other.disabled, other.textContent ?? "").toBe(true);
      expect(other.classList.contains("off"), other.textContent ?? "").toBe(false);
      expect(other.classList.contains("st-wait"), other.textContent ?? "").toBe(true);
    }
    const css = readFileSync("apps/ui/app/design/screens/40-settings.css", "utf8");
    expect(css).toMatch(/\.st-col \.btn\.st-wait\{opacity:\.42;pointer-events:none;transition:opacity \.2s var\(--ease\) \.4s\}/);
  });

  it("Create a passkey asks the site first and opens its dialog once, when it knows which dialog it is", async () => {
    const client = securityClient();
    let answer!: (value: { sessions: never[] }) => void;
    client.listSessions.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    await act(async () => root.render(security(client, firstScreen())));
    await settle();
    const create = buttonNamed(auth["auth.passkey.create"]);
    await act(async () => create.click());
    expect(document.querySelector("[role=dialog]")).toBeNull();
    expect(create.disabled).toBe(true);
    expect(create.classList.contains("off")).toBe(true);
    await act(async () => { answer({ sessions: [] }); await Promise.resolve(); });
    await settle();
    expect(document.querySelector("[role=dialog]")).not.toBeNull();
    // The dialog's check is drawn with the ways the page already knows: no "Checking…" line to grow from.
    expect(document.querySelector("[role=dialog]")!.textContent).not.toContain(auth["auth.login.checking"]);
  });
});

describe("the identity check", () => {
  const authorization = { action: "REGENERATE_RECOVERY_CODES" } as const;
  it("given the account's ways to confirm, it is drawn with them at once and still reads them itself", async () => {
    const client = { authMethods: vi.fn().mockReturnValue(new Promise(() => undefined)) };
    await act(async () => root.render(<SecurityConfirmation catalog={auth} client={client as never} authorization={authorization} onConfirmed={vi.fn()} onCancel={vi.fn()} knownMethods={METHODS as never} />));
    expect(host.textContent).not.toContain(auth["auth.login.checking"]);
    expect(host.querySelectorAll("button").length).toBeGreaterThan(1);
    expect(client.authMethods).toHaveBeenCalled();
  });
  it("asks for the same proof with or without them: the same ways for every action, and the site's own list has the last word", async () => {
    const all = { ...METHODS, available_step_up_methods: ["passkey", "password_totp", "email_code", "provider"], step_up_providers: ["google"] };
    const ways = async (action: object, known: unknown, own: unknown): Promise<string[]> => {
      const client = { authMethods: vi.fn().mockResolvedValue(own), sendEmailConfirmCode: vi.fn() };
      await act(async () => root.render(<SecurityConfirmation key={Math.random()} catalog={auth} client={client as never} authorization={action as never} onConfirmed={vi.fn()} onCancel={vi.fn()} knownMethods={known as never} />));
      await settle();
      return [...host.querySelectorAll("button")].map((button) => button.textContent ?? "");
    };
    for (const action of [{ action: "REGENERATE_RECOVERY_CODES" }, { action: "ENABLE_EMAIL_CODES" }, { action: "DELETE_ACCOUNT" }, { action: "CHANGE_EMAIL" }, { action: "ADD_PASSKEY" }, { action: "EXPORT_DATA" }]) {
      expect(await ways(action, all, all), JSON.stringify(action)).toEqual(await ways(action, null, all));
    }
    // An emailed code stays a way for the everyday actions only, whatever the page around handed over.
    expect(await ways({ action: "DELETE_ACCOUNT" }, all, all)).not.toContain(auth["auth.emailCode.choice"]);
    expect(await ways({ action: "EXPORT_DATA" }, all, all)).toContain(auth["auth.emailCode.choice"]);
    // The page's list named the password too; the site no longer offers it, so it goes.
    const fresh = { ...METHODS, available_step_up_methods: ["passkey"] };
    expect(await ways(authorization, all, fresh)).toEqual(await ways(authorization, null, fresh));
  });
  it("drawn from the list it was handed, a press still asks the site for the proof, and nothing is confirmed without its answer", async () => {
    const client = { authMethods: vi.fn().mockReturnValue(new Promise(() => undefined)), beginPasskeyStepUp: vi.fn().mockRejectedValue(new Error("refused")) };
    const onConfirmed = vi.fn();
    await act(async () => root.render(<SecurityConfirmation catalog={auth} client={client as never} authorization={authorization} onConfirmed={onConfirmed} onCancel={vi.fn()} knownMethods={METHODS as never} />));
    await act(async () => [...host.querySelectorAll("button")].find((button) => button.textContent === auth["auth.passkey.use"])!.click());
    await settle();
    expect(client.beginPasskeyStepUp).toHaveBeenCalledWith(authorization);
    expect(onConfirmed).not.toHaveBeenCalled();
  });
  it("given none, it says it is checking, as before", async () => {
    const client = { authMethods: vi.fn().mockReturnValue(new Promise(() => undefined)) };
    await act(async () => root.render(<SecurityConfirmation catalog={auth} client={client as never} authorization={authorization} onConfirmed={vi.fn()} onCancel={vi.fn()} />));
    expect(host.textContent).toContain(auth["auth.login.checking"]);
  });
});

describe("a Settings dialog", () => {
  it("keeps its top edge where it opened, so it grows downward", async () => {
    await act(async () => root.render(<StDialog title="Title" titleId="dialog-title" onClose={vi.fn()}><p>Body</p></StDialog>));
    const scrim = host.querySelector<HTMLElement>(".st-scrim")!;
    expect(scrim.hasAttribute("data-pinned")).toBe(true);
    expect(scrim.style.getPropertyValue("--st-dlg-top")).toMatch(/^\d+px$/);
    const css = readFileSync("apps/ui/app/design/screens/40-settings.css", "utf8");
    expect(css).toContain(".st-scrim[data-pinned]{grid-template-rows:minmax(0,var(--st-dlg-top,0px)) auto minmax(0,1fr)}");
    expect(css).toContain(".st-scrim[data-pinned] > .dlg{grid-row:2;margin-block:0}");
  });
});

describe("the Subscription card, from what its server read", () => {
  const subscription = {
    plan_id: "PLUS", status: "ACTIVE", cancel_requested: false, current_period_end: "2026-10-29T10:00:00.000Z", renews_on: "2026-10-29T10:00:00.000Z",
    renewal_total: "24.20", currency: "USD", scheduled_downgrade_plan_id: null, withdrawal_open_until: "2026-10-13T21:00:00.000Z",
    withdrawal_last_day: "2026-10-13", started_on: "2026-09-29", can_upgrade: true, can_change_card: true, can_revoke_cancel: false, can_buy_new: false
  };
  const client = () => ({ getBillingSubscription: vi.fn(async () => ({ subscription })), getBillingInvoices: vi.fn(async () => ({ invoices: [] })), getBillingPlans: vi.fn(async () => ({ currency: "USD", plans: [] })) });
  const card = (c: ReturnType<typeof client>, seed: unknown) =>
    <SubscriptionControls catalog={billing} locale="en" client={c as unknown as SubscriptionClient} now={() => new Date("2026-10-03T12:00:00.000Z")}
      renewalConsent={{ version: "consent-renewal-1", sha256: "a".repeat(64) }} goToPayment={vi.fn()} seed={seed as never} />;

  it("is drawn whole in the server's page, with no outline, and reads neither the plan nor the invoices again", async () => {
    const seed = { value: { billing: true, subscription, invoices: [] }, stamp: "plan-visit-1" };
    const html = renderToString(card(client(), seed));
    expect(html).not.toContain("data-subscription-outline");
    expect(html).toContain("29 October 2026");
    const c = client();
    await act(async () => root.render(card(c, { ...seed, stamp: "plan-visit-2" })));
    await settle();
    expect(host.querySelector("[data-subscription-outline]")).toBeNull();
    expect(c.getBillingSubscription).not.toHaveBeenCalled();
    expect(c.getBillingInvoices).not.toHaveBeenCalled();
  });

  it("reads in the browser when the server's read lacks the invoices, and shows the outline when it has no read at all", async () => {
    const c = client();
    await act(async () => root.render(card(c, { value: { billing: true, subscription, invoices: null }, stamp: "plan-visit-3" })));
    expect(host.querySelector("[data-subscription-outline]")).toBeNull();
    await settle();
    expect(c.getBillingSubscription).toHaveBeenCalledOnce();
    expect(renderToString(card(client(), undefined))).toContain("data-subscription-outline");
  });

  it("holds the usage block's own room while the usage is read: one meter on Free", async () => {
    await act(async () => root.render(card(client(), { value: { billing: true, subscription: null, invoices: [] }, stamp: "plan-visit-4" })));
    expect(host.querySelector(".st-planP.st-freeP")).not.toBeNull();
    const css = readFileSync("apps/ui/app/design/screens/40-settings.css", "utf8");
    expect(css).toContain(".st-planP [data-usage-outline] .st-uses > *{min-height:68px}");
    expect(css).toContain(".st-freeP [data-usage-outline] .st-uses > :nth-child(n+2){display:none}");
  });

  it("says from the server's read whether the list at the side offers Update your card", () => {
    expect(planStateOf(true, subscription as never)).toEqual({ billing: true, card: true });
    expect(planStateOf(true, { ...subscription, status: "ENDED" } as never).card).toBe(false);
    expect(planStateOf(false, null)).toEqual({ billing: false, card: false });
  });
});

describe("the moderation notices, from what their server read", () => {
  const statement = (n: number): ModerationStatement => ({
    statement_id: `57a7e000-0000-4000-8000-00000000000${n}`, kind: "DEBATE_HIDDEN", public_ref: "f1000000-0000-4000-8000-000000000001",
    happened_at: "2026-11-05T10:00:00.000Z", piece_kind: null, hidden_now: true,
    ground: { recorded: true, interim: true, grounds: ["REVIEW_HOLD"], suspected: ["HATE_SPEECH"], sources: ["REPORT_BUTTON"], automated_detection: true, automated_decision: false, law: null },
    facts: [], facts_deleted: false, quote: null, places: []
  });
  const reader = () => ({ readModerationStatements: vi.fn(async () => ({ statements: [statement(1), statement(2)] })) });

  it("the list is in the server's page, its newest statement open, the clock UTC's; the browser does not read it again", async () => {
    const html = renderToString(<ModerationNotices catalog={pub} locale="en" client={reader()} seed={{ value: [statement(1), statement(2)], stamp: "notices-visit-1" }} />);
    expect(html).not.toContain("data-notices-outline");
    expect(html).toContain("5 November 2026, 10:00");
    const client = reader();
    await act(async () => root.render(<ModerationNotices catalog={pub} locale="en" client={client} seed={{ value: [statement(1), statement(2)], stamp: "notices-visit-2" }} />));
    await settle();
    expect(client.readModerationStatements).not.toHaveBeenCalled();
    const folds = [...host.querySelectorAll(".st-nt .fold")];
    expect(folds.map((fold) => fold.classList.contains("open"))).toEqual([true, false]);
    expect(host.querySelector(".st-nts")!.classList.contains("rise")).toBe(true);
  });

  it("read in the browser, the list takes the outline's place at once, never rising from invisible; the outline has a statement's shape", async () => {
    let answer!: (value: { statements: ModerationStatement[] }) => void;
    const client = { readModerationStatements: vi.fn(() => new Promise<{ statements: ModerationStatement[] }>((resolve) => { answer = resolve; })) };
    await act(async () => root.render(<ModerationNotices catalog={pub} locale="en" client={client} />));
    await settle();
    const outline = host.querySelector("[data-notices-outline]")!;
    expect(outline.querySelector(".panel.st-nt .st-ntBody.st-ntWait")).not.toBeNull();
    expect(outline.querySelector(".st-nts")).toBeNull();
    await act(async () => { answer({ statements: [statement(1)] }); await Promise.resolve(); });
    await settle();
    expect(host.querySelector("[data-notices-outline]")).toBeNull();
    expect(host.querySelector(".st-nts")!.classList.contains("rise")).toBe(false);
    const css = readFileSync("apps/ui/app/design/screens/40-settings.css", "utf8");
    expect(css).toMatch(/\.st-ntWait\{min-height:520px\}/);
  });

  it("a statement's inset is its body's own, on the tile's side in both reading directions, so closing it moves no text", () => {
    const css = readFileSync("apps/ui/app/design/screens/40-settings.css", "utf8");
    expect(css).toContain(".st-nts .fold.open > .foldB > *{padding:0}");
    expect(css).toMatch(/\.st-ntBody\{[^}]*max-width:calc\(68ch \+ 92px\);padding-block:6px 20px;padding-inline:74px 18px;/);
    expect(css).not.toMatch(/\.fold\.open > \.foldB > \*\{padding:6px/);
    expect(css).toMatch(/\.st-nts \.foldH\{[^}]*-webkit-tap-highlight-color:transparent\}/);
  });
});

describe("the door of the page one is on", () => {
  const LABELS: SettingsNavLabels = { label: "Settings", settings: "Settings", security: "Security", card: "Update your card", notices: "Moderation notices" };
  it("does nothing when pressed, and is left to the browser when the press asks for a new tab", async () => {
    await act(async () => root.render(<SettingsPage title="Title" nav={<SettingsNav page="notices" secs={[]} labels={LABELS} card={false} />} pages={{ page: "notices", labels: LABELS, card: false }}><p>Body</p></SettingsPage>));
    const here = host.querySelector<HTMLAnchorElement>('a.st-door.here[aria-current="page"]')!;
    // What the page itself answered is read where the press ends; the test then stops jsdom from following the link.
    const press = (init: MouseEventInit): boolean => {
      let prevented = false;
      document.addEventListener("click", (event) => { prevented = event.defaultPrevented; event.preventDefault(); }, { once: true });
      here.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...init }));
      return prevented;
    };
    expect(press({})).toBe(true);
    expect(press({ metaKey: true })).toBe(false);
  });
});

describe("the link a change-email mail opens", () => {
  afterEach(() => { window.history.replaceState(null, "", "/"); });
  it("takes its bearer out of the address and the history entry, and leaves the router's part, without which Back shows nothing", async () => {
    const token = "A".repeat(43), fragment = `#email-change=confirm&token=${token}`;
    const tree = ["", { children: ["settings", { children: ["__PAGE__", {}, `/settings${fragment}`, "refresh"] }] }, null, null, true];
    window.history.replaceState({ __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: tree }, "", `/settings?tab=1${fragment}`);
    expect(takeEmailChangeLink(window)).toEqual({ action: "confirm", token });
    expect(window.location.href).toMatch(/\/settings\?tab=1$/);
    expect(JSON.stringify(window.history.state)).not.toContain(token);
    expect(window.history.state).toEqual({ __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: ["", { children: ["settings", { children: ["__PAGE__", {}, "/settings", "refresh"] }] }, null, null, true] });
    // Told on the next turn, when the router listens: a write without its own mark is how it learns the clean address.
    const write = vi.spyOn(window.history, "replaceState").mockImplementation(() => undefined);
    tellRouterFragmentIsGone();
    expect(write).not.toHaveBeenCalled();
    await new Promise((resolve) => { setTimeout(resolve, 5); });
    expect(write.mock.calls).toEqual([[null, "", window.location.href]]);
    write.mockRestore();
  });
});
