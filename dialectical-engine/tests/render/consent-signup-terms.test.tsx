// @vitest-environment jsdom
vi.mock("@/components/auth/TurnstileChallenge", async()=>{const {useEffect}=await import("react");return {TurnstileChallenge:({onToken}:{onToken:(token:string)=>void})=>{useEffect(()=>onToken("test-proof"),[onToken]);return null;}};});

/**
 * The Terms of Service row of the sign-up consent group (its third row, under the age box and the
 * privacy row).
 *
 * The row is the privacy row's twin: it starts empty and one click on the box or on its sentence
 * ticks it, with no document opened. The name "Terms of Service" opens the Terms for whoever wants
 * to read them; opening and closing them ticks nothing, and their own `I have read it` ticks the
 * box too. The Terms box is a gate on the same submit, refused from FormData like the privacy box.
 *
 * The privacy row's own behaviour stays pinned in `consent-signup-modal.test.tsx`; this file pins
 * the third row, the Terms dialog being the one that opens, the two dialogs being distinguishable,
 * and the three-box gate. Idioms are the sign-up suites' — `.click()` inside `act` for every box.
 */

import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SignUpFlow } from "../../apps/ui/components/SignUpFlow.js";
import { DISPLAYED_LEGAL_EN } from "../support/signupLegal.js";
import { pickRegion } from "../support/signupRegion.js";
import "./legal-texts-loaded.js";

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

/** The Terms row's own document control: the one way the Terms open from the form. */
function termsControl(): HTMLElement {
  return rows()[2]!.querySelector<HTMLElement>(".consentPolicyLink")!;
}

/** The Terms read and accepted through their own `I have read it`. */
async function acknowledgeTerms(): Promise<void> {
  metrics.scrollTop = TOP.scrollTop;
  await clickElement(termsControl());
  expectTermsOpen();
  expect(isLocked(dialogButton("I have read it")), "enabled on arrival, without scrolling").toBe(false);
  await clickElement(dialogButton("I have read it"));
  expect(field("terms-accepted").checked, "acknowledging must tick the terms box").toBe(true);
  expect(dialog(), "acknowledging must close the Terms").toBeNull();
}

async function submit(): Promise<void> {
  const form = document.querySelector("form");
  expect(form, "missing the sign-up form").not.toBeNull();
  await act(async () => {
    form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await settle();
}

async function mount(client?: { register: ReturnType<typeof vi.fn> }): Promise<void> {
  const stub = client ?? { register: vi.fn() };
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

  it("renders three rows — age, privacy, terms — in that order, one required empty box each", async () => {
    await mount();

    const consentRows = rows();
    expect(consentRows).toHaveLength(3);
    expect(document.querySelector('input[name="adult-affirmed"]'), "the old 18+ box name is gone").toBeNull();
    const age = field("age-confirmed");
    const privacy = field("privacy-accepted");
    const terms = field("terms-accepted");
    expect(consentRows[0]!.contains(age)).toBe(true);
    expect(consentRows[1]!.contains(privacy)).toBe(true);
    expect(consentRows[2]!.contains(terms)).toBe(true);
    expect(consentRows[2]!.contains(privacy)).toBe(false);
    expect(privacy.compareDocumentPosition(terms) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
    for (const box of [age, privacy, terms]) {
      expect(box.type).toBe("checkbox");
      expect(box.required).toBe(true);
      expect(isLocked(box)).toBe(false);
      expect(box.checked).toBe(false);
    }
    expect(consentRows[0]!.textContent?.trim()).toBe("I am 18 or over.");
    expect(document.querySelectorAll('input[name^="dob-"]'), "no date of birth is asked").toHaveLength(0);
    expect(document.querySelectorAll("form")).toHaveLength(1);
  });

  it("carries the two document sentences verbatim, each control a non-submitting button, and no line on how to tick", async () => {
    await mount();

    const consentRows = rows();
    expect(consentRows[1]!.querySelector(".consentText")!.textContent?.trim()).toBe(PRIVACY_ROW_TEXT);
    expect(consentRows[2]!.querySelector(".consentText")!.textContent?.trim()).toBe(TERMS_ROW_TEXT);
    expect(document.body.textContent, "nothing asks to open a document before ticking").not.toMatch(/To tick this box|open and tick/);

    const policyControl = consentRows[1]!.querySelector(".consentPolicyLink");
    expect(policyControl!.textContent).toBe("Privacy Policy");
    expect(policyControl!.getAttribute("type")).toBe("button");
    const termsLink = consentRows[2]!.querySelector(".consentPolicyLink");
    expect(termsLink, "missing the Terms of Service control").not.toBeNull();
    expect(termsLink!.textContent).toBe("Terms of Service");
    expect(termsLink!.getAttribute("type")).toBe("button");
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

  it("ticks the Terms box from the empty box with one click, opening nothing", async () => {
    await mount();

    await clickElement(field("terms-accepted"));

    expect(dialog(), "no document opens").toBeNull();
    expect(field("terms-accepted").checked, "one click ticks it").toBe(true);
    expect(field("privacy-accepted").checked, "the privacy box is untouched").toBe(false);
  });

  it("ticks from the row's sentence, and opens the Terms — never the policy — from the Terms of Service control", async () => {
    await mount();
    const row = rows()[2]!;

    await clickElement(row.querySelector<HTMLElement>(".consentText")!);
    expect(dialog()).toBeNull();
    expect(field("terms-accepted").checked).toBe(true);
    await clickElement(row.querySelector<HTMLElement>(".consentText")!);
    expect(field("terms-accepted").checked, "a second click unticks").toBe(false);

    await clickElement(termsControl());
    expectTermsOpen();
    expect(field("terms-accepted").checked, "opening the Terms ticks nothing").toBe(false);
  });

  it("leaves the box as it was on every dismissal: the close control, the backdrop, Escape", async () => {
    await mount();

    await clickElement(termsControl());
    await clickElement(closeControl());
    expect(dialog(), "× closes the Terms").toBeNull();
    expect(field("terms-accepted").checked).toBe(false);
    expect(document.activeElement, "focus returns to the terms input").toBe(field("terms-accepted"));

    await clickElement(termsControl());
    await clickElement(document.querySelector<HTMLElement>(".scrim.cc-in")!);
    expect(dialog(), "a backdrop click closes the Terms").toBeNull();
    expect(field("terms-accepted").checked).toBe(false);

    await clickElement(field("terms-accepted"));
    await clickElement(termsControl());
    await pressEscape();
    expect(dialog(), "Escape closes the Terms").toBeNull();
    expect(field("terms-accepted").checked, "a ticked box stays ticked").toBe(true);
    expect(document.activeElement, "focus returns to the terms input").toBe(field("terms-accepted"));
  });

  it("ticks the box from the opened Terms' I have read it too, closes, and returns focus", async () => {
    await mount();

    await acknowledgeTerms();

    expect(document.activeElement, "focus returns to the terms input").toBe(field("terms-accepted"));
  });

  it("keeps Create account disabled until the three boxes are ticked, each with one click", async () => {
    await mount();
    await pickRegion("RO");

    await clickElement(field("age-confirmed"));
    await clickElement(field("privacy-accepted"));
    expect(isLocked(createAccountButton()), "two of three boxes: still disabled").toBe(true);

    await clickElement(field("terms-accepted"));
    expect(isLocked(createAccountButton()), "all three: enabled").toBe(false);
    expect(dialog(), "no document was opened").toBeNull();

    await clickElement(rows()[2]!.querySelector<HTMLElement>(".consentText")!);
    expect(field("terms-accepted").checked).toBe(false);
    expect(isLocked(createAccountButton()), "unticking the Terms disables it again").toBe(true);
  });

  it("refuses a scripted submit with the Terms box empty, and registers with all three ticked", async () => {
    const register = vi.fn().mockResolvedValue({ message: "sent", retry_after_seconds: 60 });
    await mount({ register });

    await pickRegion("RO");
    field("email").value = "person@example.test";
    field("phone").value = "+40712345678";
    field("password").value = "Correct horse 7!";
    field("age-confirmed").checked = true;
    field("privacy-accepted").checked = true;
    await submit();
    expect(register, "an empty Terms box must refuse the registration").not.toHaveBeenCalled();

    // The refused submit re-rendered the controlled age box back to its state; it is ticked again here.
    field("age-confirmed").checked = true;
    field("terms-accepted").checked = true;
    await submit();
    expect(register).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledWith(expect.objectContaining({email:"person@example.test",password:"Correct horse 7!",phone:"+40712345678",country: "RO", age_confirmed:true,...DISPLAYED_LEGAL_EN,turnstile_token:"test-proof"}));
    expect(document.querySelector('input[name="terms-accepted"]')).toBeNull();
  });
});
