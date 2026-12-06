// @vitest-environment jsdom
vi.mock("@/components/auth/TurnstileChallenge", async()=>{const {useEffect}=await import("react");return {TurnstileChallenge:({onToken}:{onToken:(token:string)=>void})=>{useEffect(()=>onToken("test-proof"),[onToken]);return null;}};});

/**
 * The sign-up card and its Privacy Policy.
 *
 * Both document boxes start empty and one click ticks each, with no document opened. The name
 * "Privacy Policy" in the sentence opens the policy for whoever wants to read it; opening it ticks
 * nothing, and its own "I have read it" ticks the box too.
 *
 * THE ONE IDIOM for every assertion about the `Create account` BUTTON is
 * `element.click()` wrapped in `await act(async () => { … })`.
 * `field(x).checked = true` fires no React change event and can never move that button.
 * `.click()` TOGGLES.
 */

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SignUpFlow } from "../../apps/ui/components/SignUpFlow.js";
import { pickRegion } from "../support/signupRegion.js";
import "./legal-texts-loaded.js";

/**
 * Locked: natively disabled, or aria-disabled — a locked control that stays in the Tab order so a
 * screen reader can reach it and hear why it is locked. Either way it must not act.
 */
const isLocked = (control: HTMLButtonElement | HTMLSelectElement): boolean =>
  control.disabled || control.getAttribute("aria-disabled") === "true";

let root: Root | null = null;
let container: HTMLDivElement | null = null;

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function mount(): Promise<void> {
  const stub = { register: vi.fn() };
  await act(async () => {
    root!.render((<SignUpFlow turnstile={{siteKey:"test-site",nonce:"test-nonce"}} client={stub} />) as ReactNode);
  });
  await settle();
  await pickRegion("RO");
}

function field(name: string): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>(`input[name="${name}"]`);
  expect(input, `missing rendered input ${name}`).not.toBeNull();
  return input!;
}

function createAccountButton(): HTMLButtonElement {
  const button = document.querySelector<HTMLButtonElement>("button.authPrimary");
  expect(button, "missing the Create account button").not.toBeNull();
  return button!;
}

/* Three rows: the age box, then privacy, then terms. */
function privacyRow(): HTMLElement {
  const rows = [...document.querySelectorAll<HTMLElement>(".consentGroup .consentRow")];
  expect(rows.length, "expected three consent rows").toBe(3);
  return rows[1]!;
}

function privacyText(): HTMLElement {
  const text = privacyRow().querySelector<HTMLElement>(".consentText");
  expect(text, "missing the privacy row's sentence").not.toBeNull();
  return text!;
}

function policyControl(): HTMLElement {
  const control = privacyRow().querySelector<HTMLElement>(".consentPolicyLink");
  expect(control, "missing the Privacy Policy control").not.toBeNull();
  return control!;
}

function dialog(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[role="dialog"]');
}

function policyButton(label: string): HTMLButtonElement {
  const open = dialog();
  expect(open, `expected an open dialog to find ${label} in`).not.toBeNull();
  const found = [...open!.querySelectorAll<HTMLButtonElement>("button")].filter((button) => button.textContent === label);
  expect(found.length, `expected exactly one control labelled ${label}`).toBe(1);
  return found[0]!;
}

function closeControl(): HTMLButtonElement {
  const open = dialog();
  expect(open, "expected an open dialog to find its close control in").not.toBeNull();
  const found = [...open!.querySelectorAll<HTMLButtonElement>("button")].filter((button) => button.getAttribute("aria-label") === "Close");
  expect(found.length, "expected exactly one close control").toBe(1);
  return found[0]!;
}

/** Type into one of the card's controlled text inputs, the way React sees it. */
async function type(name: string, value: string): Promise<void> {
  const input = field(name);
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  await act(async () => {
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}

async function clickElement(element: HTMLElement): Promise<void> {
  await act(async () => {
    element.click();
  });
  await settle();
}

describe("sign-up card ↔ privacy policy modal", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    if (root !== null) await act(async () => root!.unmount());
    root = null;
    container?.remove();
    container = null;
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("starts with every box empty", async () => {
    await mount();
    for (const name of ["age-confirmed", "privacy-accepted", "terms-accepted"]) {
      expect(field(name).checked, `${name} starts empty`).toBe(false);
      expect(field(name).defaultChecked, `${name} is never pre-ticked`).toBe(false);
    }
    expect(isLocked(createAccountButton())).toBe(true);
  });

  it("ticks the privacy box with one click on the box, opening no document", async () => {
    await mount();
    await clickElement(field("privacy-accepted"));
    expect(field("privacy-accepted").checked, "one click ticks it").toBe(true);
    expect(dialog(), "and opens nothing").toBeNull();
  });

  it("ticks the privacy box with one click on its sentence, opening no document", async () => {
    await mount();
    await clickElement(privacyText());
    expect(field("privacy-accepted").checked).toBe(true);
    expect(dialog()).toBeNull();
  });

  it("unticks a ticked box with one more click, and Create account locks again", async () => {
    await mount();
    await clickElement(field("age-confirmed"));
    await clickElement(field("terms-accepted"));
    await clickElement(field("privacy-accepted"));
    expect(isLocked(createAccountButton()), "all three ticked").toBe(false);
    await clickElement(field("privacy-accepted"));
    expect(field("privacy-accepted").checked).toBe(false);
    expect(dialog()).toBeNull();
    expect(isLocked(createAccountButton()), "the privacy box is empty again").toBe(true);
  });

  /* A real user click on the ticked box: the row handler runs once and the box toggles once. A dispatched MouseEvent sets
     no "click in progress" flag, unlike `.click()`, so it is the one idiom that sees a second, synthesised toggle. */
  it("runs the row handler once for a dispatched click on the ticked box, and unticks it", async () => {
    await mount();
    await clickElement(field("privacy-accepted"));
    const input = field("privacy-accepted");
    expect(input.checked, "precondition: ticked").toBe(true);
    let handlerRuns = 0;
    privacyRow().addEventListener("click", () => { handlerRuns += 1; }, { capture: true });
    await act(async () => {
      input.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    await settle();
    expect(handlerRuns, "the row handler must run exactly once per user click").toBe(1);
    expect(input.checked, "a click on the ticked box unticks it").toBe(false);
    expect(dialog(), "and unticking opens no dialog").toBeNull();
  });

  it("opens the policy from the Privacy Policy name, ticks nothing, and returns focus to the box", async () => {
    await mount();
    await clickElement(policyControl());
    expect(dialog(), "the policy modal must be open").not.toBeNull();
    expect(dialog()!.getAttribute("aria-labelledby")).not.toBe("terms-modal-title");
    expect(field("privacy-accepted").checked, "opening the document ticks nothing").toBe(false);
    await clickElement(closeControl());
    expect(dialog()).toBeNull();
    expect(document.activeElement, "focus returns to the privacy box").toBe(field("privacy-accepted"));
    expect(field("privacy-accepted").checked, "and closing ticks nothing").toBe(false);
  });

  it("leaves a ticked box ticked when its document is opened and closed", async () => {
    await mount();
    await clickElement(field("privacy-accepted"));
    await clickElement(policyControl());
    expect(field("privacy-accepted").checked, "opening the document unticks nothing").toBe(true);
    await clickElement(closeControl());
    expect(field("privacy-accepted").checked).toBe(true);
  });

  it("ticks the box from the opened policy's I have read it, closes it, and returns focus", async () => {
    await mount();
    await clickElement(policyControl());
    expect(isLocked(policyButton("I have read it")), "enabled at once").toBe(false);
    await clickElement(policyButton("I have read it"));
    expect(field("privacy-accepted").checked).toBe(true);
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(field("privacy-accepted"));
  });

  it("enables Create account once the three boxes are ticked directly, without opening a document", async () => {
    await mount();
    await clickElement(field("privacy-accepted"));
    await clickElement(field("terms-accepted"));
    expect(isLocked(createAccountButton()), "the age box is still empty").toBe(true);
    await clickElement(field("age-confirmed"));
    expect(isLocked(createAccountButton()), "all three ticked").toBe(false);
    expect(dialog(), "no document was ever opened").toBeNull();
  });

  it("announces nothing on assignment, and enables only after real activations", async () => {
    await mount();
    for (const name of ["age-confirmed", "privacy-accepted", "terms-accepted"]) field(name).checked = true;
    expect(isLocked(createAccountButton()), "assignment announces nothing to React").toBe(true);
    for (const name of ["age-confirmed", "privacy-accepted", "terms-accepted"]) field(name).checked = false;
    for (const name of ["age-confirmed", "privacy-accepted", "terms-accepted"]) await clickElement(field(name));
    expect(isLocked(createAccountButton()), "Create account after three real activations").toBe(false);
  });

  it("closes on one Escape and nothing else acts on that event", async () => {
    await mount();
    await type("email", "person@example.test");
    await type("phone", "+40712345678");
    await type("password", "Correct horse 7!");
    await clickElement(field("age-confirmed"));
    await clickElement(field("terms-accepted"));
    await clickElement(policyControl());
    expect(dialog(), "the policy modal must be open").not.toBeNull();
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    await settle();
    expect(dialog(), "Escape must close the policy").toBeNull();
    expect(document.querySelectorAll("form"), "the sign-up form survives").toHaveLength(1);
    expect(field("email").value).toBe("person@example.test");
    expect(field("phone").value).toBe("+40712345678");
    expect(field("password").value).toBe("Correct horse 7!");
    expect(field("age-confirmed").checked, "the age box stays ticked").toBe(true);
    expect(field("privacy-accepted").checked, "the privacy box stays empty").toBe(false);
    expect(field("terms-accepted").checked, "the terms box stays ticked").toBe(true);
    expect(document.activeElement, "focus returns to the privacy input").toBe(field("privacy-accepted"));
    expect(isLocked(createAccountButton()), "Create account after Escape").toBe(true);
  });

  it("renders the policy OUTSIDE the sign-up form", async () => {
    await mount();
    await clickElement(policyControl());
    const form = document.querySelector<HTMLFormElement>("form");
    const open = dialog();
    expect(open, "the policy modal must be open").not.toBeNull();
    expect(form!.contains(open!), "the dialog must not be inside the form").toBe(false);
  });
});
