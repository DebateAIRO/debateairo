// @vitest-environment jsdom
// Continue's fill and the wrong-answer shake (V, 8 Dec 2026, draft "C + 2": ui_designs/auth-wrong-and-loading-draft.html).
// jsdom draws nothing and has no Element.animate, so the page's own suites run as before (the helper answers null and
// does nothing there). These stand an animate() in, as a browser has one, and read what was asked of it: which parts
// shook, the red ring, the button's "no", and the fill's states on the button (data-fill), with the next step coming
// only once the fill has finished. The CSS half (the fill drawn by transform, its still twin) is read from the sheet.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import { LoginFlow } from "../../apps/ui/components/LoginFlow.js";
import { EmailCodeForm } from "../../apps/ui/components/auth/EmailCodeForm.js";
import { useContinueFeedback, type ContinueFeedback } from "../../apps/ui/components/auth/continueFeedback.js";
import auth from "../../apps/ui/messages/en/auth.json";

vi.mock("@/lib/consumerWebAuthn", () => ({ createConsumerWebAuthnBrowser: () => ({ supportsConditional: async () => false, authenticate: vi.fn(), register: vi.fn(), cancel: vi.fn() }) }));

type Asked = { el: Element; keyframes: Keyframe[]; options: KeyframeAnimationOptions };
let asked: Asked[] = [];
let root: Root | null = null;

function standInAnimate() {
  asked = [];
  const animate = vi.fn(function (this: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
    asked.push({ el: this, keyframes, options });
    return { finished: Promise.resolve(), cancel: vi.fn() } as unknown as Animation;
  });
  Object.defineProperty(HTMLElement.prototype, "animate", { value: animate, configurable: true, writable: true });
  document.documentElement.style.setProperty("--bad", "#B42318");
  document.documentElement.style.setProperty("--bad-bg", "#FBEAE7");
}
function dropAnimate() {
  delete (HTMLElement.prototype as { animate?: unknown }).animate;
}
const sways = (el: Element | null) => asked.filter((a) => a.el === el && a.keyframes.some((k) => String(k.transform ?? "").startsWith("translateX")));
const rings = (el: Element | null) => asked.filter((a) => a.el === el && a.keyframes.some((k) => String(k.boxShadow ?? "").includes("#b42318") || String(k.boxShadow ?? "").includes("#B42318")));
const flashes = (el: Element | null) => asked.filter((a) => a.el === el && a.keyframes.some((k) => k.backgroundColor !== undefined));

beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); });
afterEach(async () => {
  if (root !== null) await act(async () => root!.unmount());
  root = null;
  document.body.replaceChildren();
  document.documentElement.removeAttribute("style");
  dropAnimate();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function mount(node: React.ReactNode) {
  const main = document.createElement("main");
  main.id = "main-content";
  document.body.append(main);
  root = createRoot(main);
  await act(async () => { root!.render(node); });
  return main;
}
async function type(selector: string, value: string) {
  const field = document.querySelector<HTMLInputElement>(selector)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function submit(selector: string) {
  await act(async () => { document.querySelector<HTMLFormElement>(selector)!.requestSubmit(); });
}
async function flush() {
  await act(async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); });
}
async function pass(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}
const loginButton = () => document.querySelector<HTMLButtonElement>("form.authForm button[type=submit]")!;

describe("log in: Continue fills while the answer is checked", () => {
  it("a refused email and password: the fill shows its least time, drains in red, and both fields shake with a red ring", async () => {
    vi.useFakeTimers();
    standInAnimate();
    const client = { beginLogin: vi.fn().mockRejectedValue(new ContractHttpError("UNAUTHORIZED", 401, "refused", "REFUSED")), completeLogin: vi.fn() };
    await mount(<LoginFlow client={client as never} onAuthenticated={vi.fn()} />);
    await type("[name=email]", "person@example.test");
    await type("[name=password]", "wrong-password");
    await submit("form.authForm");
    await flush();
    expect(client.beginLogin).toHaveBeenCalledOnce();
    // Refused at once, but the fill stays its 0.6 s: nothing is said yet, the button is still checking.
    expect(loginButton().dataset.fill).toBe("on");
    expect(document.querySelector(".authAlert")).toBeNull();
    await pass(600);
    expect(loginButton().dataset.fill).toBe("no");
    expect(document.querySelector(".authAlert")?.textContent).toBe(auth["auth.login.signInFailed"]);
    const email = document.querySelector("#login-email")!, password = document.querySelector("#login-password")!;
    // Both shake together (the message never says which was wrong), each with its red ring; the button says "no".
    expect(sways(email.closest(".field"))).toHaveLength(1);
    expect(sways(password.closest(".field"))).toHaveLength(1);
    expect(rings(email)).toHaveLength(1);
    expect(rings(password)).toHaveLength(1);
    expect(sways(loginButton())).toHaveLength(1);
    expect(sways(document.querySelector(".authAlert"))).toHaveLength(0);
    // The red fill drains away and leaves the button as it was.
    await pass(320);
    expect(loginButton().dataset.fill).toBeUndefined();
    expect(loginButton().textContent).toBe(auth["auth.continue"]);
  });

  it("a right email and password: the fill reaches the end and the tick shows before the code step comes", async () => {
    vi.useFakeTimers();
    standInAnimate();
    const client = { beginLogin: vi.fn().mockResolvedValue({ status: "mfa_required", challenge_token: "t".repeat(32), available_methods: ["totp", "recovery_code"] }), completeLogin: vi.fn() };
    await mount(<LoginFlow client={client as never} onAuthenticated={vi.fn()} />);
    await type("[name=email]", "person@example.test");
    await type("[name=password]", "right-password");
    await submit("form.authForm");
    await flush();
    expect(loginButton().dataset.fill).toBe("on");
    await pass(600);
    expect(loginButton().dataset.fill).toBe("done");
    expect(document.querySelector("#login-code")).toBeNull();
    await pass(720);
    expect(document.querySelector("#login-code")).not.toBeNull();
    // Right: nothing shook.
    expect(asked.filter((a) => a.keyframes.some((k) => String(k.transform ?? "").startsWith("translateX")))).toEqual([]);
  });

  it("a mistake the page sees by itself shakes at once, only the field it is about, and nothing is sent", async () => {
    standInAnimate();
    const client = { beginLogin: vi.fn(), completeLogin: vi.fn() };
    await mount(<LoginFlow client={client as never} onAuthenticated={vi.fn()} />);
    await type("[name=email]", "person@example.test");
    await submit("form.authForm");
    await flush();
    expect(client.beginLogin).not.toHaveBeenCalled();
    expect(loginButton().dataset.fill).toBeUndefined();
    expect(sways(document.querySelector("#login-password")!.closest(".field"))).toHaveLength(1);
    expect(sways(document.querySelector("#login-email")!.closest(".field"))).toHaveLength(0);
    expect(rings(document.querySelector("#login-password"))).toHaveLength(1);
  });

  it("a refused authenticator code: the emptied field shakes with its ring", async () => {
    vi.useFakeTimers();
    standInAnimate();
    const client = {
      beginLogin: vi.fn().mockResolvedValue({ status: "mfa_required", challenge_token: "t".repeat(32), available_methods: ["totp"] }),
      completeLogin: vi.fn().mockRejectedValue(new ContractHttpError("UNAUTHORIZED", 401, "refused", "REFUSED"))
    };
    await mount(<LoginFlow client={client as never} onAuthenticated={vi.fn()} />);
    await type("[name=email]", "person@example.test");
    await type("[name=password]", "right-password");
    await submit("form.authForm");
    await flush();
    await pass(1400);
    asked = [];
    await type("#login-code", "123456");
    await flush();
    await pass(600);
    const code = document.querySelector<HTMLInputElement>("#login-code")!;
    expect(code.value).toBe("");
    expect(document.querySelector(".authAlert")?.textContent).toBe(auth["auth.login.authenticationCodeRejected"]);
    expect(sways(code.closest(".field"))).toHaveLength(1);
    expect(rings(code)).toHaveLength(1);
  });

  it("with less motion asked for: no fill, nothing moves, the boxes flash red", async () => {
    standInAnimate();
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduce"), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    const client = { beginLogin: vi.fn().mockRejectedValue(new ContractHttpError("UNAUTHORIZED", 401, "refused", "REFUSED")), completeLogin: vi.fn() };
    await mount(<LoginFlow client={client as never} onAuthenticated={vi.fn()} />);
    await type("[name=email]", "person@example.test");
    await type("[name=password]", "wrong-password");
    await submit("form.authForm");
    await flush();
    expect(document.querySelector(".authAlert")?.textContent).toBe(auth["auth.login.signInFailed"]);
    expect(loginButton().dataset.fill).toBeUndefined();
    expect(asked.filter((a) => a.keyframes.some((k) => k.transform !== undefined || k.boxShadow !== undefined))).toEqual([]);
    expect(flashes(document.querySelector("#login-email"))).toHaveLength(1);
    expect(flashes(document.querySelector("#login-password"))).toHaveLength(1);
  });
});

describe("where a browser cannot animate (jsdom), the page goes on exactly as before", () => {
  it("right() and wrong() answer null and nothing is marked", async () => {
    let feedback: ContinueFeedback | null = null;
    function Probe() {
      feedback = useContinueFeedback();
      return <form><button ref={feedback.button} type="submit">Continue</button></form>;
    }
    await mount(<Probe />);
    act(() => feedback!.start());
    expect(document.querySelector("button")!.dataset.fill).toBeUndefined();
    expect(feedback!.right()).toBeNull();
    expect(feedback!.wrong()).toBeNull();
    act(() => feedback!.shake());
  });
});

describe("the emailed code form", () => {
  it("a refused code (the page empties the field) shakes the field, in the form's own feedback when the page gives none", async () => {
    standInAnimate();
    const sent = { expires_at: new Date(Date.now() + 600_000).toISOString(), resend_after: null };
    const ref = { current: null as HTMLInputElement | null };
    const view = (clear: number) => <EmailCodeForm catalog={auth as never} id="x" sent={sent} busy={false} clear={clear} inputRef={ref} submitLabel="Continue" onCode={vi.fn()} onResend={vi.fn()} />;
    await mount(view(0));
    expect(asked).toEqual([]);
    await act(async () => { root!.render(view(1)); });
    await flush();
    expect(sways(document.querySelector("#x-code")!.closest(".field"))).toHaveLength(1);
    expect(rings(document.querySelector("#x-code"))).toHaveLength(1);
  });
});

describe("the fill in the sheet (30-auth.css)", () => {
  const sheet = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/30-auth.css"), "utf8");
  it("is the button's ::before, moved by transform only, from its start edge in either direction", () => {
    expect(sheet).toMatch(/\.btn\[data-fill\]::before\{[^}]*transform-origin:left center/);
    expect(sheet).toMatch(/\.btn\[data-fill\]:dir\(rtl\)::before\{transform-origin:right center\}/);
    for (const name of ["auFillCreep", "auFillEnd", "auFillDrain", "auFillTick"]) {
      const body = new RegExp(`@keyframes ${name}\\{(.*?\\})\\}`).exec(sheet)?.[1] ?? "";
      expect(body, name).not.toBe("");
      expect(body.replace(/transform:[^;}]*|opacity:[^;}]*/g, ""), name).not.toMatch(/[a-z-]+:/);
    }
  });
  it("a checking button keeps its full colour, and less motion stills the fill and the tick", () => {
    expect(sheet).toMatch(/\.btn\[data-fill\]:disabled,\.au-flow \.btn\[data-fill\]:disabled:not\(\.lm \*\)\{opacity:1/);
    expect(sheet).toMatch(/@media \(prefers-reduced-motion: reduce\)\{\s*\.btn\[data-fill\]::before,\.btn\[data-fill="done"\]::after\{animation:none\}/);
  });
});
