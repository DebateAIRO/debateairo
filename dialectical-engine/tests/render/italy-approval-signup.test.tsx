// @vitest-environment jsdom
/**
 * S01-C6 (mission italy-clause-approval, PLAN P21): the Italy approval box on email sign-up.
 *
 * The picked leg (Region Italy) is decided in the browser at once, with no request; the IP leg is the server's
 * 409 ITALY_APPROVAL_REQUIRED, which reveals the box for the rest of the visit. The box starts unticked, is never
 * stored, opens nothing, and its tick is sent as `italy_approval: true` only while it is shown.
 */

// Installed before any import, so `@/lib/api` builds its module-level contract client over this spy: a pick that
// reached the network through that client, or through any other, would be counted (ARCH-REV p2 N1).
const network = vi.hoisted(() => {
  const spy = vi.fn(async (..._args: unknown[]): Promise<Response> => { throw new Error("T1_NO_NETWORK"); });
  globalThis.fetch = spy as unknown as typeof fetch;
  return spy;
});
// The bot check hands out a new token after every reset (`resetKey` moves after every attempt): Siteverify spends a
// token even on a refusal, so a resubmit after the 409 must carry a fresh one (C3 carried finding).
vi.mock("@/components/auth/TurnstileChallenge", async () => {
  const { useEffect } = await import("react");
  return {
    TurnstileChallenge: ({ onToken, resetKey }: { onToken: (token: string) => void; resetKey: string | number }) => {
      useEffect(() => onToken(`proof-${resetKey}`), [onToken, resetKey]);
      return null;
    }
  };
});
// T7-it renders the form inside an Italian I18n provider; every other case reads the render stub's English.
vi.mock("@/lib/i18n/I18nProvider", async (importOriginal) => {
  const original = await importOriginal<typeof import("./stubs/i18n-provider.js")>();
  return {
    I18nProvider({ locale, catalog, children }: Readonly<{ locale: LocaleCode; catalog: MessageCatalog; children: ReactNode }>) {
      return <I18nTestContext.Provider value={{ locale, catalog }}>{children}</I18nTestContext.Provider>;
    },
    useChromeI18n() {
      return useContext(I18nTestContext) ?? original.useChromeI18n();
    }
  };
});

import { act, createContext, useContext, type ReactElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import { ITALY_APPROVAL_CLAUSES } from "@debateai/kernel";
import { I18nProvider } from "@/lib/i18n/I18nProvider";
import { SignUpFlow } from "../../apps/ui/components/SignUpFlow.js";
import { LegalDocumentsProvider } from "../../apps/ui/components/consent/LegalDocumentsProvider.js";
import { summarizeLegalDocument } from "../../apps/ui/lib/legal/summary.js";
import { ConsentCatalogProvider } from "../../apps/ui/components/consent/useConsentCatalog.js";
import type { LocaleCode } from "../../apps/ui/lib/i18n/locales.js";
import type { MessageCatalog } from "../../apps/ui/lib/i18n/translate.js";
import type { LegalDocument } from "../../apps/ui/lib/legalDocument.js";
import { TERMS_OF_SERVICE } from "../../apps/ui/lib/termsOfService.js";
import { PRIVACY_POLICY as PRIVACY_IT } from "../../apps/ui/lib/legal/it/privacyPolicy.js";
import { TERMS_OF_SERVICE as TERMS_IT } from "../../apps/ui/lib/legal/it/termsOfService.js";
import english from "../../apps/ui/messages/en/auth.json";
import consentEnglish from "../../apps/ui/messages/en/consent.json";
import { pickRegion } from "../support/signupRegion.js";

const I18nTestContext = createContext<Readonly<{ locale: LocaleCode; catalog: MessageCatalog }> | null>(null);

const TURNSTILE = { siteKey: "test-site", nonce: "test-nonce" };
const C1 = english["auth.signUp.italyApproval"];
const HINT = english["auth.signUp.italyApprovalHint"];
const REQUIRED = english["auth.signUp.italyApprovalRequired"];
const SEPARATOR = english["auth.signUp.italyApprovalClauseSeparator"];
const ACCEPTED = { message: "ok", retry_after_seconds: 60 };

let root: Root | null = null;

async function settle(): Promise<void> {
  await act(async () => { for (let index = 0; index < 6; index += 1) await Promise.resolve(); });
}

async function mount(element: ReactElement): Promise<void> {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(element));
  await settle();
}

async function unmount(): Promise<void> {
  if (root !== null) await act(async () => root!.unmount());
  root = null;
  document.body.replaceChildren();
}

function field(name: string): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>(`input[name="${name}"]`);
  expect(input, `missing ${name}`).not.toBeNull();
  return input!;
}

const italyBoxes = (): HTMLInputElement[] => [...document.querySelectorAll<HTMLInputElement>('input[name="italy-approval"]')];
const italyBox = (): HTMLInputElement => {
  expect(italyBoxes(), "expected exactly one Italy box").toHaveLength(1);
  return italyBoxes()[0]!;
};
const italyLabel = (): HTMLLabelElement => document.querySelector<HTMLLabelElement>('label[for="signup-italy-approval"]')!;
const createAccount = (): HTMLButtonElement => document.querySelector<HTMLButtonElement>('form[data-form="signup"] button.authPrimary')!;
const form = (): HTMLFormElement => document.querySelector<HTMLFormElement>('form[data-form="signup"]')!;

/** A controlled field, typed the way React sees it: the prototype setter, then an `input` event. */
async function type(name: string, value: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(name), value);
    field(name).dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function click(element: HTMLElement): Promise<void> {
  await act(async () => element.click());
  await settle();
}

/** Privacy and Terms tick only through their document's own "I have read it", once its text has been fetched. */
async function acknowledge(name: "privacy-accepted" | "terms-accepted"): Promise<void> {
  await click(field(name));
  const read = () => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
    .find((candidate) => candidate.textContent === "I have read it");
  for (let round = 0; round < 200 && read() === undefined; round += 1) {
    await act(async () => { await new Promise((done) => setTimeout(done, 5)); });
  }
  const button = read();
  expect(button, `missing the ${name} acknowledgement`).toBeDefined();
  await click(button!);
  expect(field(name).checked, `${name} ticked`).toBe(true);
}

async function fillValid(country: string): Promise<void> {
  await type("dob-d", "01");
  await type("dob-m", "01");
  await type("dob-y", "1990");
  await type("email", "person@example.test");
  await type("phone", "+40712345678");
  await type("password", "Correct horse 7!");
  await pickRegion(country);
  await settle();
  await acknowledge("privacy-accepted");
  await acknowledge("terms-accepted");
}

function client(register = vi.fn().mockResolvedValue(ACCEPTED)) {
  return { checkAge: vi.fn().mockResolvedValue({ outcome: "allowed" }), register };
}

const italyRefusal = () => new ContractHttpError("FORBIDDEN", 409, "ITALY_APPROVAL_REQUIRED", "ITALY_APPROVAL_REQUIRED");

function clauseText(number: number, title: string): string {
  return english["auth.signUp.italyApprovalClause"].replace("{number}", String(number)).replace("{title}", title);
}

function expectedLabel(document: LegalDocument): string {
  const titles = ITALY_APPROVAL_CLAUSES.map((number) =>
    clauseText(number, document.sections.find((section) => section.no === String(number).padStart(2, "0"))!.title));
  return `${C1} ${titles.join(SEPARATOR)}`;
}

describe("the Italy approval box on email sign-up (S01-C6, P21)", () => {
  beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); });
  afterEach(async () => {
    await unmount();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("T1 picking Italy shows one unticked box, the third row under Terms, and asks nothing of the client or the network", async () => {
    const stub = client(vi.fn());
    await mount(<SignUpFlow turnstile={TURNSTILE} client={stub}/>);
    expect(italyBoxes()).toHaveLength(0);
    const clientCalls = (): number => Object.values(stub).reduce((sum, fn) => sum + fn.mock.calls.length, 0);
    const before = { client: clientCalls(), network: network.mock.calls.length };
    await pickRegion("IT");
    await settle();
    const box = italyBox();
    expect(box.checked).toBe(false);
    expect({ client: clientCalls(), network: network.mock.calls.length }).toEqual(before);
    const rows = [...document.querySelectorAll(".consentGroup > .consentRow")];
    expect(rows).toHaveLength(3);
    expect(rows[1]!.contains(field("terms-accepted"))).toBe(true);
    expect(rows[2]!.contains(box)).toBe(true);
  });

  it("T2 picking France shows no box", async () => {
    await mount(<SignUpFlow turnstile={TURNSTILE} client={client()}/>);
    await pickRegion("FR");
    await settle();
    expect(italyBoxes()).toHaveLength(0);
    expect(document.querySelectorAll(".consentGroup > .consentRow")).toHaveLength(2);
  });

  it("T3 a tick does not survive leaving Italy: Italy, tick, France, Italy shows the box unticked", async () => {
    await mount(<SignUpFlow turnstile={TURNSTILE} client={client()}/>);
    await pickRegion("IT");
    await click(italyBox());
    expect(italyBox().checked).toBe(true);
    await pickRegion("FR");
    await settle();
    expect(italyBoxes()).toHaveLength(0);
    await pickRegion("IT");
    await settle();
    expect(italyBox().checked).toBe(false);
  });

  it("T3b ticking the box, on the box or on its label, opens no document and no window", async () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    await mount(<SignUpFlow turnstile={TURNSTILE} client={client()}/>);
    await pickRegion("IT");
    await click(italyBox());
    expect(italyBox().checked).toBe(true);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await click(italyLabel());
    expect(italyBox().checked).toBe(false);
    await click(italyLabel());
    expect(italyBox().checked).toBe(true);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(open).not.toHaveBeenCalled();
  });

  it("T4 with the box unticked, Create account stays aria-disabled, says the hint, focuses the box and sends nothing", async () => {
    const stub = client();
    await mount(<SignUpFlow turnstile={TURNSTILE} client={stub}/>);
    await fillValid("IT");
    expect(createAccount().getAttribute("aria-disabled")).toBe("true");
    expect(document.querySelector("#signup-submit-hint")?.textContent).toBe(HINT);
    await click(createAccount());
    expect(stub.register).not.toHaveBeenCalled();
    expect(stub.checkAge).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(italyBox());
    await click(italyBox());
    expect(createAccount().hasAttribute("aria-disabled")).toBe(false);
    expect(document.querySelector("#signup-submit-hint")).toBeNull();
  });

  it("T4b a submit with no submitter and the box unticked shows the hint under the box, focuses it and sends nothing", async () => {
    const stub = client();
    await mount(<SignUpFlow turnstile={TURNSTILE} client={stub}/>);
    await fillValid("IT");
    await act(async () => form().requestSubmit());
    await settle();
    expect(document.querySelector("#signup-italy-approval-error")?.textContent).toBe(HINT);
    expect(italyBox().getAttribute("aria-invalid")).toBe("true");
    expect(italyBox().getAttribute("aria-describedby")).toBe("signup-italy-approval-error");
    expect(document.activeElement).toBe(italyBox());
    expect(stub.register).not.toHaveBeenCalled();
    expect(stub.checkAge).not.toHaveBeenCalled();
    // Ticking the box takes the message away.
    await click(italyBox());
    expect(document.querySelector("#signup-italy-approval-error")).toBeNull();
  });

  it("T5 the tick is sent as italy_approval: true with Italy, and France sends no italy_approval key", async () => {
    const italy = client();
    await mount(<SignUpFlow turnstile={TURNSTILE} client={italy}/>);
    await fillValid("IT");
    await click(italyBox());
    await click(createAccount());
    expect(italy.register).toHaveBeenCalledTimes(1);
    expect(italy.register.mock.calls[0]![0]).toMatchObject({ country: "IT", italy_approval: true });
    await unmount();
    const france = client();
    await mount(<SignUpFlow turnstile={TURNSTILE} client={france}/>);
    await fillValid("FR");
    await click(createAccount());
    expect(france.register).toHaveBeenCalledTimes(1);
    expect(france.register.mock.calls[0]![0]).toMatchObject({ country: "FR" });
    expect(Object.hasOwn(france.register.mock.calls[0]![0] as object, "italy_approval")).toBe(false);
  });

  it("T6 the server's ITALY_APPROVAL_REQUIRED reveals the box unticked, says why, focuses it and keeps every field", async () => {
    const stub = client(vi.fn().mockRejectedValueOnce(italyRefusal()).mockResolvedValue(ACCEPTED));
    await mount(<SignUpFlow turnstile={TURNSTILE} client={stub}/>);
    await fillValid("FR");
    const region = document.querySelector("#signup-region-value")!.textContent;
    await click(createAccount());
    expect(stub.register).toHaveBeenCalledTimes(1);
    expect(italyBox().checked).toBe(false);
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(REQUIRED);
    expect(document.activeElement).toBe(italyBox());
    expect(field("email").value).toBe("person@example.test");
    expect(field("phone").value).toBe("+40712345678");
    expect(field("password").value).toBe("Correct horse 7!");
    expect(document.querySelector("#signup-region-value")!.textContent).toBe(region);
    expect([field("dob-d").value, field("dob-m").value, field("dob-y").value]).toEqual(["01", "01", "1990"]);
    expect(field("privacy-accepted").checked).toBe(true);
    expect(field("terms-accepted").checked).toBe(true);
    // The box is shown and unticked: a second press right after the refusal sends nothing.
    await click(createAccount());
    expect(stub.register).toHaveBeenCalledTimes(1);
    expect(stub.checkAge).toHaveBeenCalledTimes(1);
    // Ticked, the resubmit carries the approval and a fresh bot-check token (the first one was spent on the 409).
    await click(italyBox());
    await click(createAccount());
    expect(stub.register).toHaveBeenCalledTimes(2);
    const [first, second] = stub.register.mock.calls.map((call) => call[0] as Record<string, unknown>);
    expect(Object.hasOwn(first!, "italy_approval")).toBe(false);
    expect(second).toMatchObject({ country: "FR", italy_approval: true });
    expect(second!.turnstile_token).toEqual(expect.any(String));
    expect(second!.turnstile_token).not.toBe(first!.turnstile_token);
  });

  it("T6b once revealed, the box stays shown and unticked when Region changes, and its tick is sent", async () => {
    const stub = client(vi.fn().mockRejectedValueOnce(italyRefusal()).mockResolvedValue(ACCEPTED));
    await mount(<SignUpFlow turnstile={TURNSTILE} client={stub}/>);
    await fillValid("FR");
    await click(createAccount());
    expect(italyBox().checked).toBe(false);
    await pickRegion("DE");
    await settle();
    expect(italyBox().checked).toBe(false);
    await click(italyBox());
    await click(createAccount());
    expect(stub.register).toHaveBeenCalledTimes(2);
    expect(stub.register.mock.calls[1]![0]).toMatchObject({ country: "DE", italy_approval: true });
  });

  it("T7 the label is the box sentence, then the five clauses from the Terms headings, with no §", async () => {
    await mount(<SignUpFlow turnstile={TURNSTILE} client={client()}/>);
    await pickRegion("IT");
    await settle();
    expect(italyLabel().textContent).toBe(expectedLabel(TERMS_OF_SERVICE));
    expect(italyLabel().textContent).not.toContain("§");
  });

  it("T7-it in Italian the clauses come from the Italian Terms the form shows, and that document's pair is sent", async () => {
    const stub = client();
    await mount(
      <I18nProvider locale="it" catalog={{}}>
        <ConsentCatalogProvider catalog={consentEnglish}>
          <LegalDocumentsProvider locale="it" privacy={summarizeLegalDocument(PRIVACY_IT)} terms={summarizeLegalDocument(TERMS_IT)}>
            <SignUpFlow turnstile={TURNSTILE} client={stub}/>
          </LegalDocumentsProvider>
        </ConsentCatalogProvider>
      </I18nProvider>
    );
    await fillValid("IT");
    expect(italyLabel().textContent).toBe(expectedLabel(TERMS_IT));
    for (const number of ITALY_APPROVAL_CLAUSES) {
      const no = String(number).padStart(2, "0");
      const italian = TERMS_IT.sections.find((section) => section.no === no)!.title;
      const englishTitle = TERMS_OF_SERVICE.sections.find((section) => section.no === no)!.title;
      expect(italian).not.toBe(englishTitle);
      expect(document.querySelector(`.consentClause[data-clause="${number}"]`)?.textContent).toContain(italian);
    }
    await click(italyBox());
    await click(createAccount());
    expect(stub.register).toHaveBeenCalledTimes(1);
    expect(stub.register.mock.calls[0]![0]).toMatchObject({
      italy_approval: true,
      terms: { version: TERMS_IT.version, sha256: TERMS_IT.sha256 }
    });
  });

  it("a Terms text fetched as another edition than the page names is never accepted: the page asks for a reload", async () => {
    const stub = client();
    const reloadPage = vi.fn();
    // The page was rendered before a release that changed the Terms: its summary names an older edition.
    const older = { ...summarizeLegalDocument(TERMS_IT), sha256: "0".repeat(64) };
    await mount(
      <I18nProvider locale="it" catalog={{}}>
        <ConsentCatalogProvider catalog={consentEnglish}>
          <LegalDocumentsProvider locale="it" privacy={summarizeLegalDocument(PRIVACY_IT)} terms={older}>
            <SignUpFlow turnstile={TURNSTILE} client={stub} reloadPage={reloadPage}/>
          </LegalDocumentsProvider>
        </ConsentCatalogProvider>
      </I18nProvider>
    );
    await click(field("terms-accepted"));
    const reload = () => [...document.querySelectorAll<HTMLButtonElement>("button")]
      .find((candidate) => candidate.textContent === english["auth.signUp.reloadDocuments"]);
    for (let round = 0; round < 200 && reload() === undefined; round += 1) {
      await act(async () => { await new Promise((done) => setTimeout(done, 5)); });
    }
    // The text was not offered for consent: no dialog, no tick, the "updated" notice and the reload in its place.
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(field("terms-accepted").checked).toBe(false);
    expect(document.body.textContent).toContain(english["auth.signUp.documentsUpdated"]);
    await click(reload()!);
    expect(reloadPage).toHaveBeenCalledTimes(1);
    expect(stub.register).not.toHaveBeenCalled();
  });

  it("T8 the box's accessible name is its label's text", async () => {
    await mount(<SignUpFlow turnstile={TURNSTILE} client={client()}/>);
    await pickRegion("IT");
    await settle();
    const named = document.getElementById(italyBox().getAttribute("aria-labelledby")!);
    expect(named).toBe(italyLabel());
    expect(named!.textContent).toBe(italyLabel().textContent);
    expect(named!.textContent!.startsWith(C1)).toBe(true);
    expect(italyBox().hasAttribute("aria-label")).toBe(false);
  });

  it("T9 the Italy box and the Privacy and Terms boxes never tick or untick each other", async () => {
    await mount(<SignUpFlow turnstile={TURNSTILE} client={client()}/>);
    await pickRegion("IT");
    await acknowledge("privacy-accepted");
    await acknowledge("terms-accepted");
    expect(italyBox().checked).toBe(false);
    await click(field("terms-accepted"));
    await click(field("privacy-accepted"));
    expect([field("privacy-accepted").checked, field("terms-accepted").checked]).toEqual([false, false]);
    expect(italyBox().checked).toBe(false);
    await acknowledge("privacy-accepted");
    await acknowledge("terms-accepted");
    await click(italyBox());
    expect(italyBox().checked).toBe(true);
    expect([field("privacy-accepted").checked, field("terms-accepted").checked]).toEqual([true, true]);
    await click(italyBox());
    expect(italyBox().checked).toBe(false);
    expect([field("privacy-accepted").checked, field("terms-accepted").checked]).toEqual([true, true]);
  });

  it("T10 the tick is never stored in the browser", async () => {
    const before = { local: localStorage.length, session: sessionStorage.length };
    const stub = client();
    await mount(<SignUpFlow turnstile={TURNSTILE} client={stub}/>);
    await fillValid("IT");
    await click(italyBox());
    await click(createAccount());
    expect(stub.register).toHaveBeenCalledTimes(1);
    expect({ local: localStorage.length, session: sessionStorage.length }).toEqual(before);
  });
});
