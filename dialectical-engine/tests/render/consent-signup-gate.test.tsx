// @vitest-environment jsdom

/**
 * S02-C4 — the create-account gate: the boxes' onChange mirrors and the button's
 * `disabled`, computed from the region and all three boxes: "I am 18 or over.", the
 * Privacy Policy and the Terms of Service. Each box ticks with one click, no document opened.
 *
 * THE ONE IDIOM for every assertion about the BUTTON is
 * `field(name).click()` wrapped in `await act(async () => { … })`.
 * `field(x).checked = true` fires no React change event and can never move this
 * button. `.click()` TOGGLES.
 */

import { act } from "react";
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

async function mount(): Promise<void> {
  const client = { register: vi.fn() };
  await act(async () =>
    root!.render(<SignUpFlow client={client} />)
  );
}

async function tick(name: string): Promise<void> {
  await act(async () => { field(name).click(); });
}

describe("create-account gate on the three boxes", () => {
  beforeEach(async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await mount();
    await pickRegion("RO");
  });

  afterEach(async () => {
    if (root !== null) await act(async () => root!.unmount());
    root = null;
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  /* S02-S25 — R17 case 1. */
  it("keeps Create account disabled with no box ticked", () => {
    expect(isLocked(createAccountButton())).toBe(true);
  });

  /* S02-S26 — R17 case 2: the age box alone does not open the gate, and no date of birth is asked. */
  it("keeps Create account disabled with only the age box ticked", async () => {
    await tick("age-confirmed");

    expect(document.querySelectorAll('input[name^="dob-"]'), "no date of birth is asked").toHaveLength(0);
    expect(field("age-confirmed").checked).toBe(true);
    expect(isLocked(createAccountButton())).toBe(true);
  });

  /* S02-S27 — R17 case 3: one click ticks the privacy box, with no document opened, and leaves its sibling alone. */
  it("keeps Create account disabled with only the privacy box ticked", async () => {
    await tick("privacy-accepted");

    expect(document.querySelector('[role="dialog"]'), "no document opens").toBeNull();
    expect(field("privacy-accepted").checked).toBe(true);
    expect(field("terms-accepted").checked).toBe(false);
    expect(isLocked(createAccountButton())).toBe(true);
  });

  it("keeps Create account disabled with both document boxes ticked and the age box empty, and opens it once the age box is ticked", async () => {
    await tick("privacy-accepted");
    await tick("terms-accepted");
    expect(isLocked(createAccountButton()), "the age box is still empty").toBe(true);

    await tick("age-confirmed");
    expect(isLocked(createAccountButton()), "all three ticked").toBe(false);
  });

  /* S02-S30 — R17 case 6: the document boxes stay uncontrolled. The click on the OTHER box is what forces a React
     re-render; the surviving `.checked` is the discriminating assertion. */
  it("keeps an assigned box ticked across a re-render and the button disabled", async () => {
    field("terms-accepted").checked = true;

    await tick("privacy-accepted");

    expect(isLocked(createAccountButton())).toBe(true);
    expect(field("terms-accepted").checked).toBe(true);
  });
});
