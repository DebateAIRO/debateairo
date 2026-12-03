// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "../../packages/contract/src/http-error.js";
import { createPasswordResetClient } from "../../packages/contract/src/password-reset.js";
import { createMfaRecoveryClient, createRecoveryPermitClient } from "../../packages/contract/src/mfa-recovery.js";
import { LoginFlow } from "../../apps/ui/components/LoginFlow.js";
import { PasswordResetFlow } from "../../apps/ui/components/PasswordResetFlow.js";
import { MfaRecoveryFlow } from "../../apps/ui/components/MfaRecoveryFlow.js";
import { RecoveryFlow } from "../../apps/ui/components/auth/RecoveryFlow.js";
import { RecoveryHelpFlow } from "../../apps/ui/components/auth/RecoveryHelpFlow.js";
import { BOT_CHECK_WAIT_MS } from "../../apps/ui/components/auth/BotCheck.js";
import type { TurnstileAction, TurnstilePublicConfig, TurnstileRenderOptions } from "../../apps/ui/lib/turnstile.js";
import auth from "../../apps/ui/messages/en/auth.json";
import reset from "../../apps/ui/messages/en/password-reset.json";
import mfa from "../../apps/ui/messages/en/mfa-recovery.json";

/*
 * The bot check on the four screens whose server asks for it only while its own setting is on: sign-in's email and
 * password step (TURNSTILE_LOGIN_REQUIRED), and the recovery starts (TURNSTILE_RECOVERY_REQUIRED): password reset,
 * lost second step, account recovery and its request for the Owner's help. The page cannot know whether the setting
 * is on, so each case runs against a server in one of three states: off (the proof is ignored), on (a request without
 * a proof is refused as the API refuses it) and on but unable to verify. The three recovery clients are the real
 * ones over a fake fetch, so the proof is read off the wire and the refusal code must survive the client.
 */
vi.mock("@/lib/consumerWebAuthn", () => ({ createConsumerWebAuthnBrowser: () => ({ supportsConditional: async () => false, authenticate: vi.fn(), register: vi.fn(), cancel: vi.fn() }) }));

const CONFIG: TurnstilePublicConfig = { siteKey: "1x00000000000000000000AA", nonce: "abcdefghijklmnopqrstuv==" };
type Verdict = "accepted" | "TURNSTILE_REJECTED" | "TURNSTILE_UNAVAILABLE";
type Gate = (proof: string | undefined) => Verdict;
const off: Gate = () => "accepted";
const on: Gate = proof => proof === undefined ? "TURNSTILE_REJECTED" : "accepted";
const down: Gate = () => "TURNSTILE_UNAVAILABLE";
const generic = { message: "If this account can be recovered, instructions will arrive through an eligible channel." };

let host: HTMLDivElement, root: Root;
const widgets = new Map<string, { options: TurnstileRenderOptions; resets: number }>();
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  widgets.clear();
  window.turnstile = {
    render: (_container, options) => { widgets.set(options.action, { options, resets: 0 }); return options.action; },
    reset: id => { widgets.get(id)!.resets++; },
    remove: () => undefined
  };
});
afterEach(async () => {
  await act(async () => root.unmount());
  delete window.turnstile;
  document.head.querySelectorAll("script[data-turnstile]").forEach(script => script.remove());
  document.body.replaceChildren();
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

const settle = async () => { for (let turn = 0; turn < 8; turn++) await Promise.resolve(); };
async function render(view: ReactNode) { await act(async () => { root.render(view); await settle(); }); }
async function type(selector: string, value: string) {
  const field = host.querySelector<HTMLInputElement>(selector)!;
  expect(field, selector).not.toBeNull();
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value); field.dispatchEvent(new Event("input", { bubbles: true })); });
}
const form = () => host.querySelector<HTMLInputElement>("[name=email]")!.closest("form")!;
async function submit() { await act(async () => { form().dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); await settle(); }); }
/** The fake recovery API: records the proof each start carried and answers as the gate decides. */
function fakeStart(prefix: string, gate: Gate, proofs: Array<string | undefined>): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path !== `/api/v1/auth/${prefix}/start`) return Response.json({ error: "UNEXPECTED" }, { status: 500 });
    const body = JSON.parse(String(init?.body)) as { turnstile_token?: string };
    proofs.push(body.turnstile_token);
    const verdict = gate(body.turnstile_token);
    return verdict === "accepted" ? Response.json(generic, { status: 202 })
      : Response.json({ error: verdict, message: verdict }, { status: verdict === "TURNSTILE_REJECTED" ? 400 : 503 });
  }) as typeof fetch;
}
const refusal = (verdict: Verdict) => new ContractHttpError(verdict === "TURNSTILE_REJECTED" ? "MALFORMED_REQUEST" : "SERVER_FAILURE", verdict === "TURNSTILE_REJECTED" ? 400 : 503, verdict, verdict);

type Screen = Readonly<{
  name: string; action: TurnstileAction;
  open(gate: Gate, proofs: Array<string | undefined>, config: TurnstilePublicConfig | undefined): Promise<void>;
  fill(): Promise<void>;
  done(): boolean;
  rejected: string; unavailable: string;
}>;
const SCREENS: readonly Screen[] = [
  {
    name: "sign-in", action: "login",
    open: async (gate, proofs, config) => {
      const client = {
        // The proof is a third argument only when there is one.
        beginLogin: async (...args: string[]) => {
          expect(args.length === 3 || args.length === 2).toBe(true);
          proofs.push(args[2]);
          const verdict = gate(args[2]);
          if (verdict !== "accepted") throw refusal(verdict);
          return { status: "mfa_required" as const, challenge_token: "a".repeat(43), available_methods: ["totp" as const] };
        },
        completeLogin: vi.fn()
      };
      await render(<LoginFlow client={client as never} onAuthenticated={vi.fn()} turnstile={config} />);
    },
    fill: async () => { await type("[name=email]", "person@example.test"); await type("[name=password]", "existing-password"); },
    done: () => host.querySelector("[name=code]") !== null,
    rejected: auth["auth.botCheck.rejected"], unavailable: auth["auth.botCheck.unavailable"]
  },
  {
    name: "password reset", action: "password-reset",
    open: async (gate, proofs, config) => {
      window.history.replaceState(null, "", "/reset-password");
      await render(<PasswordResetFlow client={createPasswordResetClient(fakeStart("password-reset", gate, proofs), "/api", () => undefined)} turnstile={config} />);
    },
    fill: () => type("[name=email]", "person@example.test"),
    done: () => (host.textContent ?? "").includes(reset["sent.title"]),
    rejected: reset["error.botCheck.rejected"], unavailable: reset["error.botCheck.unavailable"]
  },
  {
    name: "lost second step", action: "mfa-recovery",
    open: async (gate, proofs, config) => {
      window.history.replaceState(null, "", "/recover-authenticator");
      await render(<MfaRecoveryFlow client={createMfaRecoveryClient(fakeStart("mfa-recovery", gate, proofs), "/api", () => undefined)} turnstile={config} />);
    },
    fill: () => type("[name=email]", "person@example.test"),
    done: () => (host.textContent ?? "").includes(mfa["sent.title"]),
    // This page shares the password-reset texts' two sentences.
    rejected: reset["error.botCheck.rejected"], unavailable: reset["error.botCheck.unavailable"]
  },
  {
    name: "account recovery", action: "account-recovery",
    open: async (gate, proofs, config) => {
      window.history.replaceState(null, "", "/recover");
      const client = {
        startRecovery: async (...args: string[]) => {
          proofs.push(args[1]);
          const verdict = gate(args[1]);
          if (verdict !== "accepted") throw refusal(verdict);
          return generic;
        }
      };
      await render(<RecoveryFlow catalog={auth} locale="en" client={client as never} turnstile={config} />);
    },
    fill: () => type("[name=email]", "person@example.test"),
    done: () => (host.textContent ?? "").includes(auth["auth.recovery.sent"]),
    rejected: auth["auth.botCheck.rejected"], unavailable: auth["auth.botCheck.unavailable"]
  },
  {
    name: "the Owner's help", action: "account-recovery",
    open: async (gate, proofs, config) => {
      window.history.replaceState(null, "", "/recover/help");
      await render(<RecoveryHelpFlow catalog={auth} locale="en" client={createRecoveryPermitClient(fakeStart("recovery-permit", gate, proofs), "/api")} turnstile={config} />);
    },
    fill: () => type("[name=email]", "person@example.test"),
    done: () => (host.textContent ?? "").includes(auth["auth.recoveryHelp.sent.status"]),
    rejected: auth["auth.botCheck.rejected"], unavailable: auth["auth.botCheck.unavailable"]
  }
];
const widget = (screen: Screen) => widgets.get(screen.action)!;
const button = () => form().querySelector<HTMLButtonElement>("button[type=submit], button:not([type])")!;

describe.each(SCREENS)("the bot check on $name", screen => {
  it("sends the widget's proof, bound to its action", async () => {
    const proofs: Array<string | undefined> = [];
    await screen.open(on, proofs, CONFIG);
    expect(host.querySelector(`[data-turnstile-challenge="${screen.action}"]`)).not.toBeNull();
    expect(widget(screen).options.action).toBe(screen.action);
    await act(async () => widget(screen).options.callback("proof-one"));
    await screen.fill();
    await submit();
    expect(proofs).toEqual(["proof-one"]);
    expect(screen.done()).toBe(true);
  });

  it("with the server setting off, goes through without a proof when the widget fails", async () => {
    const proofs: Array<string | undefined> = [];
    await screen.open(off, proofs, CONFIG);
    await act(async () => widget(screen).options["error-callback"]("blocked"));
    await screen.fill();
    expect(button().disabled).toBe(false);
    await submit();
    expect(proofs).toEqual([undefined]);
    expect(screen.done()).toBe(true);
    expect(host.textContent).not.toContain(screen.rejected);
  });

  it("with the setting on and no proof, says why and keeps the form usable; a new proof then goes through", async () => {
    const proofs: Array<string | undefined> = [];
    await screen.open(on, proofs, CONFIG);
    await act(async () => widget(screen).options["error-callback"]("blocked"));
    await screen.fill();
    await submit();
    expect(proofs).toEqual([undefined]);
    expect(host.textContent).toContain(screen.rejected);
    expect(screen.done()).toBe(false);
    expect(button().disabled).toBe(false);
    expect(widget(screen).resets).toBe(1);
    // The widget ran again after its reset and passed this time.
    await act(async () => widget(screen).options.callback("proof-two"));
    await screen.fill();
    await submit();
    expect(proofs).toEqual([undefined, "proof-two"]);
    expect(screen.done()).toBe(true);
  });

  it("when the server cannot verify the proof, says to try again later", async () => {
    const proofs: Array<string | undefined> = [];
    await screen.open(down, proofs, CONFIG);
    await act(async () => widget(screen).options.callback("proof-one"));
    await screen.fill();
    await submit();
    expect(proofs).toEqual(["proof-one"]);
    expect(host.textContent).toContain(screen.unavailable);
    expect(button().disabled).toBe(false);
    expect(widget(screen).resets).toBe(1);
  });

  it("without public config draws no widget and sends no proof, at once", async () => {
    const proofs: Array<string | undefined> = [];
    await screen.open(off, proofs, undefined);
    expect(host.querySelector("[data-turnstile-challenge]")).toBeNull();
    await screen.fill();
    await submit();
    expect(proofs).toEqual([undefined]);
    expect(screen.done()).toBe(true);
  });

  it("a submit while the widget is still working waits for its proof", async () => {
    const proofs: Array<string | undefined> = [];
    await screen.open(on, proofs, CONFIG);
    await screen.fill();
    await submit();
    expect(proofs).toEqual([]);
    await act(async () => { widget(screen).options.callback("late-proof"); await settle(); });
    expect(proofs).toEqual(["late-proof"]);
    expect(screen.done()).toBe(true);
  });

  it("a submit goes on without a proof once the widget has given none for the whole wait", async () => {
    vi.useFakeTimers();
    const proofs: Array<string | undefined> = [];
    await screen.open(off, proofs, CONFIG);
    await screen.fill();
    await submit();
    await act(async () => { await vi.advanceTimersByTimeAsync(BOT_CHECK_WAIT_MS - 1); });
    expect(proofs).toEqual([]);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); await settle(); });
    expect(proofs).toEqual([undefined]);
    expect(screen.done()).toBe(true);
  });
});
