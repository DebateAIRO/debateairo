// @vitest-environment jsdom
vi.mock("@/components/auth/TurnstileChallenge", async()=>{const {useEffect}=await import("react");return {TurnstileChallenge:({onToken}:{onToken:(token:string)=>void})=>{useEffect(()=>onToken("test-proof"),[onToken]);return null;}};});

/**
 * The Terms of Service row of the sign-up consent group (design artboard 8a, third row).
 *
 * Added when the Terms became a document in the product: the row is the privacy row's twin
 * and follows the same ONE CLICK RULE — any click on the empty row OPENS the Terms and ticks
 * nothing; the ONLY route that ticks the box is the modal's `I have read it` after the end is
 * reached; every dismissal leaves the box empty. The Terms box is a gate on the same submit,
 * refused from FormData exactly like the privacy box. (The 18+ row that once opened the group
 * is gone: the age gate replaced it with the date-of-birth field, Turn 8 — two rows remain.)
 *
 * The privacy row's own behaviour stays pinned in `consent-signup-modal.test.tsx`; this file
 * pins what is NEW: the third row, the Terms dialog being the one that opens, the two dialogs
 * being distinguishable, and the two-box gate. Idioms are the sign-up suites' — `.click()`
 * inside `act` for every box, the scroll metrics shadowed on `HTMLElement.prototype`.
 */

import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SignUpFlow } from "../../apps/ui/components/SignUpFlow.js";
import { DISPLAYED_LEGAL_EN } from "../support/signupLegal.js";
import { pickRegion } from "../support/signupRegion.js";

/**
 * Locked: natively disabled, or aria-disabled — a locked control that stays in the Tab order so a
 * screen reader can reach it and hear why it is locked. Either way it must not act.
 */
const isLocked = (control: HTMLButtonElement | HTMLSelectElement): boolean =>
  control.disabled || control.getAttribute("aria-disabled") === "true";

const PRIVACY_ROW_TEXT = "I have read the Privacy Policy.";
const TERMS_ROW_TEXT = "I have read and agree to the Terms of Service.";

let root: Root | null = null;

const METRIC_KEYS = ["scrollTop", "clientHeight", "scrollHeight"] as const;
type MetricKey = (typeof METRIC_KEYS)[number];
const TOP: Record<MetricKey, number> = { scrollTop: 0, clientHeight: 200, scrollHeight: 500 };
let metrics: Record<MetricKey, number> = { ...TOP };

function stubScrollMetrics(): void {
  for (const key of METRIC_KEYS) {
    Object.defineProperty(HTMLElement.prototype, key, {
      configurable: true,
      get(this: HTMLElement): number {
        return this.classList.contains("lm-body") ? metrics[key] : 0;
      }
    });
  }
}

function restoreScrollMetrics(): void {
  for (const key of METRIC_KEYS) {
    delete (HTMLElement.prototype as unknown as Record<string, unknown>)[key];
  }
}

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

function field(name: string): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>(`input[name="${name}"]`);
  expect(input, `missing rendered input ${name}`).not.toBeNull();
  return input!;
}

function rows(): readonly HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(".consentGroup .consentRow")];
}

function dialog(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[role="dialog"]');
}

function createAccountButton(): HTMLButtonElement {
  const button = document.querySelector<HTMLButtonElement>("button.authPrimary");
  expect(button, "missing the Create account button").not.toBeNull();
  return button!;
}

/** The single control inside the open dialog whose own text is exactly `label`. */
function dialogButton(label: string): HTMLButtonElement {
  const open = dialog();
  expect(open, `expected an open dialog to find ${label} in`).not.toBeNull();
  const found = [...open!.querySelectorAll<HTMLButtonElement>("button")].filter(
    (button) => button.textContent === label
  );
  expect(found.length, `expected exactly one control labelled ${label}`).toBe(1);
  return found[0]!;
}

/** The dialog's close control: the round button named "Close" (the redesign draws an x icon there, no text). */
function closeControl(): HTMLButtonElement {
  const open = dialog();
  expect(open, "expected an open dialog to find its close control in").not.toBeNull();
  const found = [...open!.querySelectorAll<HTMLButtonElement>("button")].filter(
    (button) => button.getAttribute("aria-label") === "Close"
  );
  expect(found.length, "expected exactly one close control").toBe(1);
  return found[0]!;
}

async function clickElement(element: HTMLElement): Promise<void> {
  await act(async () => {
    element.click();
  });
  await settle();
}

async function driveScrollToEnd(): Promise<void> {
  metrics.scrollTop = metrics.scrollHeight - metrics.clientHeight;
  await act(async () => {
    document.querySelector(".lm-body")!.dispatchEvent(new Event("scroll", { bubbles: false }));
  });
  await settle();
}

async function pressEscape(): Promise<void> {
  await act(async () => {
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })
    );
  });
  await settle();
}

function expectTermsOpen(): void {
  expect(dialog(), "the Terms dialog must be open").not.toBeNull();
  expect(dialog()!.getAttribute("aria-labelledby"), "the Terms, not the policy").toBe(
    "terms-modal-title"
  );
  expect(document.getElementById("terms-modal-title")!.textContent).toBe("What you agree to");
  expect(document.getElementById("policy-modal-title"), "the policy stays closed").toBeNull();
}

/** The one lawful route to a ticked terms box. */
async function acknowledgeTerms(): Promise<void> {
  metrics.scrollTop = TOP.scrollTop;
  await clickElement(field("terms-accepted"));
  expectTermsOpen();
  expect(isLocked(dialogButton("I have read it")), "disabled before the end is reached").toBe(true);
  await driveScrollToEnd();
  expect(isLocked(dialogButton("I have read it")), "enabled once the end is reached").toBe(false);
  await clickElement(dialogButton("I have read it"));
  expect(field("terms-accepted").checked, "acknowledging must tick the terms box").toBe(true);
  expect(dialog(), "acknowledging must close the Terms").toBeNull();
}

/** The privacy row's lawful route, for the cases that need both boxes. */
async function acknowledgePolicy(): Promise<void> {
  metrics.scrollTop = TOP.scrollTop;
  await clickElement(field("privacy-accepted"));
  expect(dialog()!.getAttribute("aria-labelledby")).toBe("policy-modal-title");
  await driveScrollToEnd();
  await clickElement(dialogButton("I have read it"));
  expect(field("privacy-accepted").checked, "acknowledging must tick the privacy box").toBe(true);
}

async function submit(): Promise<void> {
  const form = document.querySelector("form");
  expect(form, "missing the sign-up form").not.toBeNull();
  await act(async () => {
    form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await settle();
}

/** Type into a controlled text input the way React sees it (prototype setter + `input`). */
async function type(name: string, value: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(name), value);
    field(name).dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/* Age gate replaced the 18+ box (Turn 8): an adult date of birth, typed the way React sees it. */
async function fillAdultDateOfBirth(): Promise<void> {
  await type("dob-d", "01");
  await type("dob-m", "01");
  await type("dob-y", "1990");
}

async function mount(client?: {
  register: ReturnType<typeof vi.fn>;
  checkAge: ReturnType<typeof vi.fn>;
}): Promise<void> {
  /* A fresh fake per mount, so `checkAge` is reset exactly like `register`. */
  const stub = client ?? {
    register: vi.fn(),
    checkAge: vi.fn().mockResolvedValue({ outcome: "allowed" })
  };
  await act(async () => root!.render(<SignUpFlow turnstile={{siteKey:"test-site",nonce:"test-nonce"}} client={stub} />));
  await settle();
  await pickRegion("RO");
}

describe("sign-up — the Terms of Service row", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    metrics = { ...TOP };
    stubScrollMetrics();
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    if (root !== null) await act(async () => root!.unmount());
    root = null;
    document.body.replaceChildren();
    restoreScrollMetrics();
    vi.unstubAllGlobals();
  });

  // Rewritten to two rows: the age gate replaced the 18+ row (Turn 8).
  it("renders two rows — privacy, terms — in that order, one required box each", async () => {
    await mount();

    const consentRows = rows();
    expect(consentRows).toHaveLength(2);
    expect(document.querySelector('input[name="adult-affirmed"]'), "the 18+ box is gone").toBeNull();
    const privacy = field("privacy-accepted");
    const terms = field("terms-accepted");
    expect(consentRows[0]!.contains(privacy)).toBe(true);
    expect(consentRows[1]!.contains(terms)).toBe(true);
    expect(consentRows[1]!.contains(privacy)).toBe(false);
    expect(privacy.compareDocumentPosition(terms) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );

    expect(terms.type).toBe("checkbox");
    expect(terms.required).toBe(true);
    expect(isLocked(terms)).toBe(false);
    expect(terms.checked).toBe(false);
    expect(document.querySelectorAll("form")).toHaveLength(1);
  });

  // Two sentences now: the age gate replaced the 18+ row (Turn 8).
  it("carries the two sentences verbatim, each control a non-submitting button", async () => {
    await mount();

    const consentRows = rows();
    // 2026-11-28 redesign: the row also holds the design's line on how to tick the box (auth.signUp.privacyHow and
    // termsHow), so the sentence is read from its own paragraph, the box's name (aria-labelledby).
    expect(consentRows[0]!.querySelector(".consentText")!.textContent?.trim()).toBe(PRIVACY_ROW_TEXT);
    expect(consentRows[1]!.querySelector(".consentText")!.textContent?.trim()).toBe(TERMS_ROW_TEXT);

    const policyControl = consentRows[0]!.querySelector(".consentPolicyLink");
    expect(policyControl!.textContent).toBe("Privacy Policy");
    expect(policyControl!.getAttribute("type")).toBe("button");
    const termsControl = consentRows[1]!.querySelector(".consentPolicyLink");
    expect(termsControl, "missing the Terms of Service control").not.toBeNull();
    expect(termsControl!.textContent).toBe("Terms of Service");
    expect(termsControl!.getAttribute("type")).toBe("button");
  });

  it("names the terms box by its own sentence", async () => {
    await mount();

    const labelledBy = field("terms-accepted").getAttribute("aria-labelledby");
    expect(labelledBy, "terms-accepted has no aria-labelledby").not.toBeNull();
    const named = document.getElementById(labelledBy!);
    expect(named, `aria-labelledby="${labelledBy}" names no element`).not.toBeNull();
    expect(named!.textContent?.trim()).toBe(TERMS_ROW_TEXT);
    expect(labelledBy).not.toBe(field("privacy-accepted").getAttribute("aria-labelledby"));
  });

  it("opens the Terms — never the policy — from the empty box, and ticks nothing", async () => {
    await mount();

    await clickElement(field("terms-accepted"));

    expectTermsOpen();
    expect(field("terms-accepted").checked, "the box must stay unticked").toBe(false);
    expect(field("privacy-accepted").checked, "the privacy box is untouched").toBe(false);
    expect(isLocked(createAccountButton())).toBe(true);
  });

  // The terms row is now the second row: the age gate replaced the 18+ row (Turn 8).
  it("opens the Terms from the row's sentence and from the Terms of Service control", async () => {
    await mount();
    const row = rows()[1]!;

    await clickElement(row.querySelector<HTMLElement>(".consentText")!);
    expectTermsOpen();
    expect(field("terms-accepted").checked).toBe(false);
    await clickElement(closeControl());
    expect(dialog()).toBeNull();

    await clickElement(row.querySelector<HTMLElement>(".consentPolicyLink")!);
    expectTermsOpen();
    expect(field("terms-accepted").checked).toBe(false);
  });

  it("leaves the box empty on every dismissal: the close control, the backdrop, Escape", async () => {
    await mount();

    await clickElement(field("terms-accepted"));
    await clickElement(closeControl());
    expect(dialog(), "× closes the Terms").toBeNull();
    expect(field("terms-accepted").checked).toBe(false);
    expect(document.activeElement, "focus returns to the terms input").toBe(field("terms-accepted"));

    await clickElement(field("terms-accepted"));
    await clickElement(document.querySelector<HTMLElement>(".scrim.cc-in")!);
    expect(dialog(), "a backdrop click closes the Terms").toBeNull();
    expect(field("terms-accepted").checked).toBe(false);

    await clickElement(field("terms-accepted"));
    await pressEscape();
    expect(dialog(), "Escape closes the Terms").toBeNull();
    expect(field("terms-accepted").checked).toBe(false);
    expect(document.activeElement, "focus returns to the terms input").toBe(field("terms-accepted"));
  });

  it("ticks the box only through I have read it after the end, closes, and returns focus", async () => {
    await mount();

    await acknowledgeTerms();

    expect(document.activeElement, "focus returns to the terms input").toBe(field("terms-accepted"));
  });

  // The terms row is now the second row: the age gate replaced the 18+ row (Turn 8).
  it("unchecks a ticked terms row directly, with no modal", async () => {
    await mount();
    await acknowledgeTerms();

    await clickElement(rows()[1]!.querySelector<HTMLElement>(".consentText")!);

    expect(field("terms-accepted").checked, "the box must uncheck").toBe(false);
    expect(dialog(), "unchecking must open no dialog").toBeNull();
  });

  it("resets the read gate on every reopen of the Terms", async () => {
    await mount();
    await clickElement(field("terms-accepted"));
    await driveScrollToEnd();
    expect(isLocked(dialogButton("I have read it"))).toBe(false);
    await clickElement(closeControl());

    metrics.scrollTop = TOP.scrollTop;
    await clickElement(field("terms-accepted"));

    expectTermsOpen();
    expect(isLocked(dialogButton("I have read it")), "disabled again on a fresh read").toBe(true);
    expect(field("terms-accepted").checked).toBe(false);
  });

  // Rewritten to the two-box gate: the age gate replaced the 18+ box (Turn 8), and the date of
  // birth does not gate the button.
  it("keeps Create account disabled until both boxes are ticked", async () => {
    await mount();
    await pickRegion("RO");

    await acknowledgePolicy();
    expect(field("privacy-accepted").checked).toBe(true);
    expect(isLocked(createAccountButton()), "one of two boxes: still disabled").toBe(true);

    await acknowledgeTerms();
    expect(isLocked(createAccountButton()), "both boxes: enabled").toBe(false);

    await clickElement(rows()[1]!.querySelector<HTMLElement>(".consentText")!);
    expect(field("terms-accepted").checked).toBe(false);
    expect(isLocked(createAccountButton()), "unticking the Terms disables it again").toBe(true);
  });

  // Rewritten to both boxes plus an adult date of birth: the age gate replaced the 18+ box (Turn 8).
  it("refuses a scripted submit with the Terms box empty, and registers with both ticked", async () => {
    const register = vi.fn().mockResolvedValue({ message: "sent", retry_after_seconds: 60 });
    const checkAge = vi.fn().mockResolvedValue({ outcome: "allowed" });
    await mount({ register, checkAge });

    // First: its re-renders would reset the controlled fields assigned directly below.
    await fillAdultDateOfBirth();
    await pickRegion("RO");
    field("email").value = "person@example.test";
    field("phone").value = "+40712345678";
    field("password").value = "Correct horse 7!";
    field("privacy-accepted").checked = true;
    await submit();
    expect(register, "an empty Terms box must refuse the registration").not.toHaveBeenCalled();

    field("terms-accepted").checked = true;
    await submit();
    expect(register).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledWith(expect.objectContaining({email:"person@example.test",password:"Correct horse 7!",phone:"+40712345678",country: "RO", date_of_birth:"1990-01-01",...DISPLAYED_LEGAL_EN,turnstile_token:"test-proof"}));
    expect(document.querySelector('input[name="terms-accepted"]')).toBeNull();
  });
});
