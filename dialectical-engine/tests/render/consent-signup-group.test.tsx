// @vitest-environment jsdom
vi.mock("@/components/auth/TurnstileChallenge", async()=>{const {useEffect}=await import("react");return {TurnstileChallenge:({onToken}:{onToken:(token:string)=>void})=>{useEffect(()=>onToken("test-proof"),[onToken]);return null;}};});

/**
 * S02-C3 — the sign-up consent checkbox group (design artboard 8a).
 *
 * Steps pinned here: S02-S17 (structure), S02-S18 (byte-exact copy),
 * S02-S19 (form semantics), S02-S20 (accessible names). The group holds three rows: the
 * required "I am 18 or over." box, then privacy, then terms.
 *
 * This file deliberately asserts NOTHING about the privacy row's click behaviour
 * (cluster S02-C7) and NOTHING about the submit button's `disabled` state
 * (cluster S02-C4) — an assertion about either would be one a later cluster rewrites.
 */

import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SignUpFlow } from "../../apps/ui/components/SignUpFlow.js";
import { pickRegion } from "../support/signupRegion.js";

/** Copy — byte-exact from SPEC.md §Copy / turn-8a-checkbox-group.html:4,8. */
const PRIVACY_ROW_TEXT = "I have read the Privacy Policy.";
const TERMS_ROW_TEXT = "I have read and agree to the Terms of Service.";
const POLICY_CONTROL_TEXT = "Privacy Policy";
const TERMS_CONTROL_TEXT = "Terms of Service";

let root: Root | null = null;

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

async function mount(client?: { register: ReturnType<typeof vi.fn> }): Promise<void> {
  const stub = client ?? { register: vi.fn() };
  await act(async () => root!.render(<SignUpFlow turnstile={{siteKey:"test-site",nonce:"test-nonce"}} client={stub} />));
}

/** Drive the card into its `sent` state the way a real registration does. */
async function registerSuccessfully(): Promise<void> {
  const register = vi.fn().mockResolvedValue({ message: "sent", retry_after_seconds: 60 });
  await mount({ register });
  await pickRegion("RO");
  field("email").value = "person@example.test";
  field("phone").value = "+40712345678";
  field("password").value = "Correct horse 7!";
  field("age-confirmed").checked = true;
  field("privacy-accepted").checked = true;
  field("terms-accepted").checked = true;
  const form = document.querySelector<HTMLFormElement>("form");
  expect(form).not.toBeNull();
  await act(async () => {
    form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await settle();
  expect(register).toHaveBeenCalledTimes(1);
  expect(register.mock.calls[0]![0].age_confirmed, "the ticked age box, and no date of birth").toBe(true);
  expect(register.mock.calls[0]![0]).not.toHaveProperty("date_of_birth");
}

describe("sign-up consent checkbox group", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    if (root !== null) await act(async () => root!.unmount());
    root = null;
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  /* S02-S17 — structure: three rows, the age box first, then privacy, then terms. */
  it("renders one bordered group holding exactly three rows, one input in each, the age box first", async () => {
    await mount();

    const groups = document.querySelectorAll(".consentGroup");
    expect(groups).toHaveLength(1);

    const consentRows = rows();
    expect(consentRows).toHaveLength(3);
    expect(document.querySelector('input[name="adult-affirmed"]'), "the old 18+ box name is gone").toBeNull();
    expect(document.querySelector("fieldset"), "no date-of-birth fieldset").toBeNull();

    const age = field("age-confirmed");
    const privacy = field("privacy-accepted");
    const terms = field("terms-accepted");
    expect(consentRows[0].contains(age)).toBe(true);
    expect(consentRows[1].contains(privacy)).toBe(true);
    expect(consentRows[2].contains(terms)).toBe(true);
    expect(consentRows[1].contains(terms)).toBe(false);
    expect(consentRows[2].contains(privacy)).toBe(false);
    for (const row of consentRows) expect(row.querySelectorAll("input")).toHaveLength(1);
    expect(privacy.compareDocumentPosition(terms) & Node.DOCUMENT_POSITION_FOLLOWING)
      .toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  /* S02-S18 — copy is byte-exact: the age sentence, then the two document sentences. */
  it("carries the three sentences and the two document controls verbatim", async () => {
    await mount();

    const consentRows = rows();
    expect(consentRows[0].querySelector(".consentText")!.textContent?.trim()).toBe("I am 18 or over.");
    expect(consentRows[1].querySelector(".consentText")!.textContent?.trim()).toBe(PRIVACY_ROW_TEXT);
    expect(consentRows[2].querySelector(".consentText")!.textContent?.trim()).toBe(TERMS_ROW_TEXT);
    // Nothing tells the person to open a document before ticking its box.
    expect(document.querySelectorAll(".consentGroup .help")).toHaveLength(0);

    const termsControl = consentRows[2].querySelector(".consentPolicyLink");
    expect(termsControl, "missing the Terms of Service control").not.toBeNull();
    expect(termsControl!.textContent).toBe(TERMS_CONTROL_TEXT);
    expect(termsControl!.getAttribute("type"), "Terms of Service control type").toBe("button");

    const control = consentRows[1].querySelector(".consentPolicyLink");
    expect(control, "missing the Privacy Policy control").not.toBeNull();
    expect(control!.textContent).toBe(POLICY_CONTROL_TEXT);
    /* The control sits INSIDE the sign-up form, so its `type` is what stops an
       activation from submitting the registration. Asserted as the ATTRIBUTE:
       jsdom performs no form submission from a button activation, so a
       behavioural pin here would be green against a submit button too. */
    expect(control!.getAttribute("type"), "Privacy Policy control type").toBe("button");
  });

  /* S02-S19 — form semantics: three required boxes, each empty at first. */
  it("keeps required consent controls in the form and removes them after acknowledgement", async () => {
    await mount();

    for (const name of ["age-confirmed", "privacy-accepted", "terms-accepted"]) {
      const input = field(name);
      expect(input.type, `${name} type`).toBe("checkbox");
      expect(input.required, `${name} required`).toBe(true);
      expect(input.disabled, `${name} disabled at idle`).toBe(false);
      expect(input.checked, `${name} starts empty`).toBe(false);
    }
    expect(document.querySelector('input[name="age-confirmed"]')!.closest("form")).not.toBeNull();
    expect(document.querySelectorAll("form")).toHaveLength(1);

    await registerSuccessfully();

    expect(document.querySelector('input[name="privacy-accepted"]')).toBeNull();
    expect(document.querySelector('input[name="terms-accepted"]')).toBeNull();
    expect(document.querySelector('input[name="age-confirmed"]')).toBeNull();
    expect(document.querySelectorAll("form")).toHaveLength(0);
  });

  /* S02-S20 — every accessible name resolves through aria-labelledby. */
  it("gives each input its own sentence as an accessible name", async () => {
    await mount();

    const ageLabelledBy = field("age-confirmed").getAttribute("aria-labelledby");
    expect(document.getElementById(ageLabelledBy!)!.textContent?.trim()).toBe("I am 18 or over.");

    const labelledBy = field("privacy-accepted").getAttribute("aria-labelledby");
    expect(labelledBy, "privacy-accepted has no aria-labelledby").not.toBeNull();
    const named = document.getElementById(labelledBy!);
    expect(named, `aria-labelledby="${labelledBy}" names no element`).not.toBeNull();
    expect(named!.textContent?.trim()).toBe(PRIVACY_ROW_TEXT);

    const termsLabelledBy = field("terms-accepted").getAttribute("aria-labelledby");
    expect(termsLabelledBy, "terms-accepted has no aria-labelledby").not.toBeNull();
    const termsNamed = document.getElementById(termsLabelledBy!);
    expect(termsNamed, `aria-labelledby="${termsLabelledBy}" names no element`).not.toBeNull();
    expect(termsNamed!.textContent?.trim()).toBe(TERMS_ROW_TEXT);
  });

  /* S02-S21 and S02-S70 — the age box toggles from its input and from its sentence, opening no dialog. */
  it("toggles the age box from its input and its sentence, opening nothing", async () => {
    await mount();
    const age = field("age-confirmed");
    await act(async () => age.click());
    expect(age.checked).toBe(true);
    await act(async () => rows()[0]!.querySelector<HTMLElement>(".consentText")!.click());
    expect(age.checked).toBe(false);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});
