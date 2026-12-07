// @vitest-environment jsdom
vi.mock("@/components/auth/TurnstileChallenge", async()=>{const {useEffect}=await import("react");return {TurnstileChallenge:({onToken}:{onToken:(token:string)=>void})=>{useEffect(()=>onToken("test-proof"),[onToken]);return null;}};});
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import { SignUpFlow } from "../../apps/ui/components/SignUpFlow.js";
import { PRIVACY_POLICY } from "../../apps/ui/lib/privacyPolicy.js";
import { TERMS_OF_SERVICE } from "../../apps/ui/lib/termsOfService.js";
import { DISPLAYED_LEGAL_EN } from "../support/signupLegal.js";
import { pickRegion } from "../support/signupRegion.js";

let root: Root | null = null;

function field(name: string): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>(`input[name="${name}"]`);
  expect(input, `missing ${name}`).not.toBeNull();
  return input!;
}

/* The age box is React state, so it is ticked with a real click FIRST: its re-renders would reset the fields
   assigned directly below. The two document boxes are ticked directly, with no document opened. */
async function fillAndSubmit(): Promise<void> {
  await act(async () => { field("age-confirmed").click(); });
  await pickRegion("RO");
  field("email").value = "person@example.test";
  field("phone").value = "+40712345678";
  field("password").value = "Correct horse 7!";
  field("privacy-accepted").checked = true;
  field("terms-accepted").checked = true;
  const form = document.querySelector<HTMLFormElement>('form[data-form="signup"]')!;
  await act(async () => { form.requestSubmit(); });
  await act(async () => { await Promise.resolve(); });
}

describe("sign-up sends the pairs of the documents it displayed (paid plans L3b)", () => {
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

  it("passes the Terms and Privacy version and hash, and the locale, with the ticked age box", async () => {
    const register = vi.fn().mockResolvedValue({ message: "ok", retry_after_seconds: 60 });
    await act(async () => root!.render(<SignUpFlow turnstile={{siteKey:"test-site",nonce:"test-nonce"}} client={{ register }} />));
    await fillAndSubmit();
    expect(register).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledWith(expect.objectContaining({email:"person@example.test",password:"Correct horse 7!",phone:"+40712345678",country: "RO", age_confirmed:true,terms:{version:TERMS_OF_SERVICE.version,sha256:TERMS_OF_SERVICE.sha256},privacy:{version:PRIVACY_POLICY.version,sha256:PRIVACY_POLICY.sha256},locale:"en",ui_locale:"en",turnstile_token:"test-proof"}));
    // The shared fixture the four pinned render tests use is exactly this argument.
    expect(register.mock.calls[0]![0]).toMatchObject(DISPLAYED_LEGAL_EN);
  });

  it("says the documents changed, withdraws both acknowledgements and offers the reload, on LEGAL_DOCUMENT_STALE", async () => {
    const register = vi.fn().mockRejectedValue(
      new ContractHttpError("SERVER_FAILURE", 409, "LEGAL_DOCUMENT_STALE", "LEGAL_DOCUMENT_STALE")
    );
    const reloadPage = vi.fn();
    await act(async () => root!.render(<SignUpFlow turnstile={{siteKey:"test-site",nonce:"test-nonce"}} client={{ register }} reloadPage={reloadPage} />));
    await fillAndSubmit();
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      "The Terms of Service or the Privacy Policy were updated while you were reading. Reload the page to read the current version, then try again."
    );
    // Spec §2.3.2: "The UI then reloads the document." The documents ship with the page, so the page
    // is what reloads; until then the stale acknowledgements cannot be sent again.
    expect(field("privacy-accepted").checked).toBe(false);
    expect(field("terms-accepted").checked).toBe(false);
    // The age box is about the person, not the documents: it stays ticked.
    expect(field("age-confirmed").checked).toBe(true);
    expect(document.querySelector('form[data-form="signup"]')).not.toBeNull();
    const reload = [...document.querySelectorAll<HTMLButtonElement>("button")]
      .filter((node) => node.textContent === "Reload the page");
    expect(reload).toHaveLength(1);
    await act(async () => { reload[0]!.click(); });
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  it("offers no reload for any other failure", async () => {
    const register = vi.fn().mockRejectedValue(new Error("offline"));
    await act(async () => root!.render(<SignUpFlow turnstile={{siteKey:"test-site",nonce:"test-nonce"}} client={{ register }} reloadPage={vi.fn()} />));
    await fillAndSubmit();
    expect(document.querySelector('[role="alert"]')?.textContent).toBe("Account creation could not be completed.");
    expect([...document.querySelectorAll("button")].some((node) => node.textContent === "Reload the page")).toBe(false);
  });

  it("sends the pair of the edition the page shows even when no document was opened", async () => {
    const register = vi.fn().mockResolvedValue({ message: "ok", retry_after_seconds: 60 });
    await act(async () => root!.render(<SignUpFlow turnstile={{siteKey:"test-site",nonce:"test-nonce"}} client={{ register }} />));
    await fillAndSubmit();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(register.mock.calls[0]![0]).toMatchObject(DISPLAYED_LEGAL_EN);
  });
});
