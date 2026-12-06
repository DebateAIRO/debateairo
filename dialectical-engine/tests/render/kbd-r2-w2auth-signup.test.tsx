// @vitest-environment jsdom
vi.mock("@/components/auth/TurnstileChallenge", async () => { const { useEffect } = await import("react"); return { TurnstileChallenge: ({ onToken }: { onToken: (token: string) => void }) => { useEffect(() => onToken("test-proof"), [onToken]); return null; } }; });
// Keyboard audit, wave 2 (AUTH-5, AUTH-6, AUTH-14): email sign-up and the one-time age check under the site's
// focus guard. Every field is switched off while Create account / Confirm runs; the guard gives focus back to the field
// it came from, and a refusal whose fix is elsewhere on the card sends it there. The form is filled as in
// signup-legal-pairs.test.tsx and the age check's client is stood in as in age-gate-flow.test.tsx.
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import auth from "../../apps/ui/messages/en/auth.json";
import { SignUpFlow } from "../../apps/ui/components/SignUpFlow.js";
import { AgeConfirmationFlow } from "../../apps/ui/components/AgeConfirmationFlow.js";
import { pickRegion } from "../support/signupRegion.js";
import { installFocusFixup } from "./kbd-focus-fixup";
import { guardSettled, pressByKeyboard, startFocusGuard, submitByKeyboard } from "./kbd-guard-harness";

let root: Root | null = null;
let stop: () => void = () => undefined;
// KBD_NO_GUARD=1 runs the same steps without the guard, to see the loss the audit found.
const guarded = process.env.KBD_NO_GUARD !== "1";
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); stop = guarded ? startFocusGuard() : installFocusFixup(); });
afterEach(async () => {
  stop();
  if (root !== null) await act(async () => root!.unmount());
  root = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

async function mount(view: ReactNode) {
  const main = document.createElement("main");
  main.id = "main-content";
  document.body.append(main);
  root = createRoot(main);
  await act(async () => { root!.render(view); });
  await settled();
}
async function settled() {
  await act(async () => { for (let index = 0; index < 8; index += 1) await Promise.resolve(); });
  await guardSettled();
}
const field = (name: string) => document.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
async function type(name: string, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(name), value);
    field(name).dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((node) => node.textContent === label)!;

/** A filled sign-up form, sent by Enter in the password box (as signup-legal-pairs.test.tsx fills it). */
async function signUp(register: ReturnType<typeof vi.fn>, region: [string, string?] = ["RO"]) {
  await mount(<SignUpFlow turnstile={{ siteKey: "test-site", nonce: "test-nonce" }} client={{ register }} reloadPage={vi.fn()} />);
  await act(async () => { field("age-confirmed").click(); });
  await pickRegion(...region);
  field("email").value = "person@example.test";
  field("password").value = "Correct horse 7!";
  field("privacy-accepted").checked = true;
  field("terms-accepted").checked = true;
  submitByKeyboard(field("password"));
  await settled();
}
const refusal = (code: string, status = 422) => vi.fn().mockRejectedValue(new ContractHttpError("UNPROCESSABLE", status, code, code));

// Round 4 (D5): a refusal that names no field now sends focus to the alert that says it (it was: back to the password
// box Enter was pressed in, far below the alert; off screen on a phone). See kbd-r4-d-signup-refusal-alert.test.tsx.
it("AUTH-5: a sign-up that could not be created gives focus to the alert that says so", async () => {
  const register = vi.fn().mockRejectedValue(new Error("offline"));
  await signUp(register);
  expect(register).toHaveBeenCalledOnce();
  expect(document.querySelector("[role=alert]")?.textContent).toBe(auth["auth.signUp.creationFailed"]);
  expect(document.activeElement).not.toBe(document.body);
  expect(document.activeElement).toBe(document.querySelector(".authAlert[role=alert]"));
});

it("AUTH-5: an address the server cannot deliver to sends focus to the email box", async () => {
  await signUp(refusal("EMAIL_INVALID"));
  expect(document.querySelector("[role=alert]")?.textContent).toBe(auth["auth.emailUndeliverable"]);
  expect(document.activeElement).toBe(document.querySelector("#signup-email"));
});

it("AUTH-5: a country the service is not offered in sends focus to the region picker", async () => {
  await signUp(refusal("COUNTRY_SIGNUP_UNAVAILABLE", 403));
  expect(document.querySelector("[role=alert]")?.textContent).toBe(auth["auth.signUp.countryUnavailable"]);
  expect(document.activeElement).toBe(document.querySelector("#signup-region-trigger"));
});

it("AUTH-5: a US state the service is not offered in sends focus to the state list", async () => {
  await signUp(refusal("STATE_SIGNUP_UNAVAILABLE", 403), ["US", "TX"]);
  expect(document.querySelector("[role=alert]")?.textContent).toBe(auth["auth.signUp.stateUnavailable"]);
  expect(document.activeElement).toBe(document.querySelector("#signup-region-state"));
});

it("AUTH-5: documents updated meanwhile send focus to Reload the page, next to the alert at the top", async () => {
  await signUp(refusal("LEGAL_DOCUMENT_STALE", 409));
  expect(document.querySelector("[role=alert]")?.textContent).toBe(auth["auth.signUp.documentsUpdated"]);
  expect(document.activeElement).toBe(button(auth["auth.signUp.reloadDocuments"]));
});

it("AUTH-6: Create account pressed with the age box empty sends nothing and gives focus to the age box", async () => {
  const register = vi.fn();
  await mount(<SignUpFlow turnstile={{ siteKey: "test-site", nonce: "test-nonce" }} client={{ register }} reloadPage={vi.fn()} />);
  await pickRegion("RO");
  for (const name of ["privacy-accepted", "terms-accepted"]) await act(async () => { field(name).click(); });
  pressByKeyboard(button(auth["auth.signUp.createAccount"]));
  await settled();
  expect(register).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(field("age-confirmed"));
});

const ageClient = (confirmAge: ReturnType<typeof vi.fn>) => ({ readAgeConfirmation: vi.fn(async () => ({ status: "required" as const })), confirmAge });
async function ageCheck(confirmAge: ReturnType<typeof vi.fn>) {
  await mount(<AgeConfirmationFlow client={ageClient(confirmAge)} onConfirmed={vi.fn()} onSignedOut={vi.fn()} />);
  await act(async () => { field("age-confirmed").click(); });
}

it("AUTH-14: a failed Confirm on the age check gives focus back to Confirm", async () => {
  const confirmAge = vi.fn().mockRejectedValue(new Error("offline"));
  await ageCheck(confirmAge);
  pressByKeyboard(button(auth["auth.ageCheck.confirm"]));
  await settled();
  expect(confirmAge).toHaveBeenCalledOnce();
  expect(document.querySelector("[role=alert]")?.textContent).toBe(auth["auth.ageCheck.failed"]);
  expect(document.activeElement).not.toBe(document.body);
  expect(document.activeElement).toBe(button(auth["auth.ageCheck.confirm"]));
});

it("AUTH-14: Enter on the age box on a failed age check gives focus back to the age box", async () => {
  await ageCheck(vi.fn().mockRejectedValue(new Error("offline")));
  submitByKeyboard(field("age-confirmed"));
  await settled();
  expect(document.activeElement).not.toBe(document.body);
  expect(document.activeElement).toBe(field("age-confirmed"));
});
