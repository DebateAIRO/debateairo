// @vitest-environment jsdom
vi.mock("@/components/auth/TurnstileChallenge", async()=>{const {useEffect}=await import("react");return {TurnstileChallenge:({onToken}:{onToken:(token:string)=>void})=>{useEffect(()=>onToken("test-proof"),[onToken]);return null;}};});

import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError, createContractClient } from "@debateai/contract";
import { SignUpFlow } from "../../apps/ui/components/SignUpFlow.js";
import { AgeConfirmationFlow } from "../../apps/ui/components/AgeConfirmationFlow.js";
import english from "../../apps/ui/messages/en/auth.json";
import german from "../../apps/ui/messages/de/auth.json";
import { pickRegion } from "../support/signupRegion.js";
import "./legal-texts-loaded.js";

/**
 * Locked: natively disabled, or aria-disabled — a locked control that stays in the Tab order so a
 * screen reader can reach it and hear why it is locked. Either way it must not act.
 */
const isLocked = (control: HTMLButtonElement | HTMLSelectElement): boolean =>
  control.disabled || control.getAttribute("aria-disabled") === "true";

/* Age gate — sign-up and the existing-account check ask the age with one required "I am 18 or over." box, empty at
   first. No date of birth is asked, and nothing is checked before register. */

const REGISTRATION_MESSAGE =
  "If this address can be registered, verification instructions will arrive. Check your spam folder.";

let root: Root;
let host: HTMLDivElement;
let requests: { path: string; body: unknown }[];

/** A real contract client over a recording fetch: the assertions are about the network. */
function networkClient(registerStatus = 202, registerBody: unknown = { message: REGISTRATION_MESSAGE, retry_after_seconds: 60 }) {
  return createContractClient("https://app.debateai.test", (async (url: URL | string, init: RequestInit = {}) => {
    const path = new URL(String(url)).pathname;
    if(path==="/v1/auth/providers")return Response.json({providers:[]});
    requests.push({ path, body: init.body === undefined ? undefined : JSON.parse(String(init.body)) });
    if (path === "/v1/auth/register") return Response.json(registerBody, { status: registerStatus });
    return Response.json({ error: "NOT_FOUND" }, { status: 404 });
  }) as typeof fetch);
}

const field = (name: string) => host.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;

async function setValue(name: string, value: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(name), value);
    field(name).dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** Fills the form and ticks both document boxes with one click each; the age box only when `ageBox` says so. */
async function fillForm(ageBox: boolean): Promise<void> {
  await setValue("email", "adult@example.test");
  await setValue("phone", "+40712345678");
  await setValue("password", "Correct horse 7!");
  await pickRegion("RO");
  for (const name of ["privacy-accepted", "terms-accepted", ...(ageBox ? ["age-confirmed"] : [])]) {
    await act(async () => field(name).click());
    expect(field(name).checked).toBe(true);
  }
  expect(host.querySelector('[role="dialog"]'), "no document had to be opened").toBeNull();
}

async function submit(): Promise<void> {
  await act(async () => {
    host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await act(async () => { await Promise.resolve(); });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  requests = [];
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("sign-up with the age box", () => {
  it("asks no date of birth: one required, empty \"I am 18 or over.\" box opens the consent group", async () => {
    await act(async () => root.render(<SignUpFlow turnstile={{siteKey:"test-site",nonce:"test-nonce"}} client={networkClient()} />));
    const form = host.querySelector("form")!;
    expect(form.querySelector("fieldset"), "no date-of-birth fieldset").toBeNull();
    expect(form.querySelectorAll('input[name^="dob-"]')).toHaveLength(0);
    const rows = form.querySelectorAll(".consentGroup .consentRow");
    expect(rows).toHaveLength(3);
    const box = field("age-confirmed");
    expect(rows[0]!.contains(box)).toBe(true);
    expect(box.type).toBe("checkbox");
    expect(box.required).toBe(true);
    expect(box.checked, "never pre-ticked").toBe(false);
    expect(box.defaultChecked, "never pre-ticked").toBe(false);
    const name = host.querySelector(`#${box.getAttribute("aria-labelledby")}`)!;
    expect(name.textContent).toBe("I am 18 or over.");
    expect(field("password").compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("keeps Create account unavailable while the age box is empty, and says to tick the boxes", async () => {
    await act(async () => root.render(<SignUpFlow turnstile={{siteKey:"test-site",nonce:"test-nonce"}} client={networkClient()} />));
    await fillForm(false);
    const button = host.querySelector<HTMLButtonElement>("button.authPrimary")!;
    expect(isLocked(button)).toBe(true);
    expect(host.querySelector("#signup-submit-hint")!.textContent).toBe(english["auth.signUp.consentHint"]);
    expect(english["auth.signUp.consentHint"]).toBe("To create your account, tick the boxes above.");
    await act(async () => field("age-confirmed").click());
    expect(isLocked(button)).toBe(false);
    expect(host.querySelector("#signup-submit-hint")).toBeNull();
  });

  it("refuses a scripted submit with the age box empty: the reason under the box, focus on it, no request", async () => {
    await act(async () => root.render(<SignUpFlow turnstile={{siteKey:"test-site",nonce:"test-nonce"}} client={networkClient()} />));
    await fillForm(false);
    await submit();
    expect(requests).toEqual([]);
    expect(host.querySelector("#signup-age-confirmed-error")!.textContent).toBe(english["auth.age.required"]);
    expect(field("age-confirmed").getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(field("age-confirmed"));
    await act(async () => field("age-confirmed").click());
    expect(host.querySelector("#signup-age-confirmed-error"), "ticking clears the reason").toBeNull();
  });

  it("registers at once with age_confirmed: true and no date of birth, and asks nothing before", async () => {
    await act(async () => root.render(<SignUpFlow turnstile={{siteKey:"test-site",nonce:"test-nonce"}} client={networkClient()} />));
    await fillForm(true);
    await submit();
    expect(requests.map((request) => request.path)).toEqual(["/v1/auth/register"]);
    expect(requests[0]!.body).toMatchObject({ age_confirmed: true });
    expect(requests[0]!.body).not.toHaveProperty("date_of_birth");
    expect(requests[0]!.body).not.toHaveProperty("adult_affirmed");
    expect(host.querySelector('[role="status"]')!.textContent).toContain(english["auth.signUp.registrationSent"]);
  });

  it("says the box in the reader's language, with the English sentence until it is translated (de)", async () => {
    await act(async () => root.render(<SignUpFlow turnstile={{siteKey:"test-site",nonce:"test-nonce"}} catalog={german} client={networkClient()} />));
    const box = field("age-confirmed");
    expect(host.querySelector(`#${box.getAttribute("aria-labelledby")}`)!.textContent).toBe(german["auth.age.confirm"]);
  });

  it("has no refusal screen: an old AUTH_AGE_REFUSED answer is one more failed sign-up", async () => {
    await act(async () => root.render(
      <SignUpFlow turnstile={{siteKey:"test-site",nonce:"test-nonce"}} client={networkClient(403, { error: "AUTH_AGE_REFUSED", message: "AUTH_AGE_REFUSED" })} />
    ));
    await fillForm(true);
    await submit();
    expect(host.querySelector('[data-screen="age-refusal"]')).toBeNull();
    expect(host.querySelector("form")).not.toBeNull();
    expect(host.querySelector('[role="alert"]')!.textContent).toBe(english["auth.signUp.creationFailed"]);
  });
});

describe("the existing-account check", () => {
  function fakeClient(overrides: Partial<{
    readAgeConfirmation: () => Promise<{ status: "required" | "confirmed" }>;
    confirmAge: () => Promise<{ outcome: "allowed" }>;
  }> = {}) {
    return {
      readAgeConfirmation: vi.fn(overrides.readAgeConfirmation ?? (async () => ({ status: "required" as const }))),
      confirmAge: vi.fn(overrides.confirmAge ?? (async () => ({ outcome: "allowed" as const })))
    };
  }

  it("shows the heading, what is kept, the empty age box and one Confirm button", async () => {
    const client = fakeClient();
    await act(async () => root.render(<AgeConfirmationFlow client={client} onConfirmed={vi.fn()} onSignedOut={vi.fn()} />));
    expect(host.querySelector("h1")!.textContent).toBe("Confirm your age to keep using Dialectical Engine");
    expect(host.querySelector(".note.tell")!.textContent).toBe("We ask once and keep only your answer.");
    expect(host.querySelector("fieldset")).toBeNull();
    const box = field("age-confirmed");
    expect(box.checked).toBe(false);
    expect(box.required).toBe(true);
    expect(host.querySelector(`#${box.getAttribute("aria-labelledby")}`)!.textContent).toBe("I am 18 or over.");
    const buttons = host.querySelectorAll('button[type="submit"]');
    expect(buttons).toHaveLength(1);
    expect(buttons[0]!.textContent).toBe("Confirm");
  });

  it("sends the ticked box and continues", async () => {
    const onConfirmed = vi.fn();
    const client = fakeClient();
    await act(async () => root.render(<AgeConfirmationFlow client={client} onConfirmed={onConfirmed} onSignedOut={vi.fn()} />));
    await act(async () => field("age-confirmed").click());
    await submit();
    expect(client.confirmAge).toHaveBeenCalledTimes(1);
    expect(client.confirmAge).toHaveBeenCalledWith();
    expect(onConfirmed).toHaveBeenCalledTimes(1);
  });

  it("sends nothing while the box is empty, says why under it and focuses it", async () => {
    const client = fakeClient();
    await act(async () => root.render(<AgeConfirmationFlow client={client} onConfirmed={vi.fn()} onSignedOut={vi.fn()} />));
    await submit();
    expect(client.confirmAge).not.toHaveBeenCalled();
    expect(host.querySelector("#age-check-age-confirmed-error")!.textContent).toBe(english["auth.age.required"]);
    expect(document.activeElement).toBe(field("age-confirmed"));
  });

  it("moves on when the account has nothing left to confirm, and to sign-in when signed out", async () => {
    const onConfirmed = vi.fn();
    await act(async () => root.render(<AgeConfirmationFlow client={fakeClient({ readAgeConfirmation: async () => ({ status: "confirmed" }) })} onConfirmed={onConfirmed} onSignedOut={vi.fn()} />));
    expect(onConfirmed).toHaveBeenCalledTimes(1);
    await act(async () => root.unmount());
    root = createRoot(host);
    const onSignedOut = vi.fn();
    await act(async () => root.render(<AgeConfirmationFlow client={fakeClient({ readAgeConfirmation: async () => { throw new ContractHttpError("UNAUTHORIZED", 401, "no session"); } })} onConfirmed={vi.fn()} onSignedOut={onSignedOut} />));
    expect(onSignedOut).toHaveBeenCalledTimes(1);
  });

  it("signs out when the session ended meanwhile", async () => {
    const onSignedOut = vi.fn();
    const client = fakeClient({ confirmAge: async () => { throw new ContractHttpError("COOKIE_SESSION_REQUIRED", 409, "no session"); } });
    await act(async () => root.render(<AgeConfirmationFlow client={client} onConfirmed={vi.fn()} onSignedOut={onSignedOut} />));
    await act(async () => field("age-confirmed").click());
    await submit();
    expect(onSignedOut).toHaveBeenCalledTimes(1);
  });

  it("says so when the check itself fails, and keeps the form", async () => {
    const client = fakeClient({ confirmAge: async () => { throw new ContractHttpError("NETWORK_FAILURE", 0, "offline"); } });
    await act(async () => root.render(<AgeConfirmationFlow client={client} onConfirmed={vi.fn()} onSignedOut={vi.fn()} />));
    await act(async () => field("age-confirmed").click());
    await submit();
    expect(host.querySelector('[role="alert"]')!.textContent).toBe("The check could not be completed. Try again.");
    expect(host.querySelector("form")).not.toBeNull();
  });
});
