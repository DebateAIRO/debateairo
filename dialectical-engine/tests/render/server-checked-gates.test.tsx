// @vitest-environment jsdom
import { act } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TERMS_OF_SERVICE } from "../../apps/ui/lib/termsOfService.js";
import newDebateEnglish from "../../apps/ui/messages/en/newDebate.json" with { type: "json" };

/*
 * The map page's server reads the session, the one-time age check and the legal status with the session cookie and hands
 * the answer to the gates. With the server's confirmation the gates show the page without asking any of the three again;
 * without it (no cookie, a failed read, the age check owed, something to accept) they check in the browser exactly as
 * before. Phone loading (6 Dec 2026): with the confirmation the server draws the page itself into what it sends, not the
 * checking view, so the page shows before its scripts arrive; the browser's first render has the same confirmation and
 * draws the same, so nothing differs at hydration.
 */

const mocks = vi.hoisted(() => ({
  validateSession: vi.fn(),
  ageRequired: vi.fn(),
  client: { getLegalStatus: vi.fn(), acceptLegal: vi.fn(), logout: vi.fn() }
}));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/ui/lib/api.js")>()),
  COOKIE_SESSION_MARKER: "cookie-session",
  validateSession: mocks.validateSession,
  contractClient: mocks.client
}));
vi.mock("@/lib/ageConfirmation", () => ({
  ageConfirmationRequired: mocks.ageRequired,
  ageConfirmationHref: () => "#age-confirmation"
}));

import { AuthGate } from "../../apps/ui/components/AuthGate.js";
import { LegalAcceptGate } from "../../apps/ui/components/billing/LegalAcceptGate.js";

const OWED_TERMS = { must_accept: [{ kind: "TERMS", version: TERMS_OF_SERVICE.version, sha256: TERMS_OF_SERVICE.sha256 }] };
let root: Root | null = null;

async function settle(): Promise<void> {
  for (let round = 0; round < 3; round += 1) {
    await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
  }
}

function noReads(): void {
  expect(mocks.validateSession).not.toHaveBeenCalled();
  expect(mocks.ageRequired).not.toHaveBeenCalled();
  expect(mocks.client.getLegalStatus).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.validateSession.mockReset().mockResolvedValue(undefined);
  mocks.ageRequired.mockReset().mockResolvedValue(false);
  for (const method of Object.values(mocks.client)) method.mockReset();
  mocks.client.getLegalStatus.mockResolvedValue({ must_accept: [] });
  window.location.hash = "";
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  if (root !== null) await act(async () => root!.unmount());
  root = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("AuthGate with the server's confirmation", () => {
  it("shows the page at once and asks for no session, age or legal read", async () => {
    await act(async () => root!.render(
      <AuthGate catalog={newDebateEnglish} serverChecks={{ legalClear: true }} checkingView={<p>outline</p>}>
        {() => <p>the page</p>}
      </AuthGate>
    ));
    expect(document.body.textContent).toContain("the page");
    expect(document.body.textContent).not.toContain("outline");
    await settle();
    noReads();
  });

  it("draws the page on the server, never the checking view, so it shows before the page's scripts arrive", () => {
    const html = renderToString(
      <AuthGate catalog={newDebateEnglish} serverChecks={{ legalClear: true }} checkingView={<p>outline</p>}>
        {() => <p>the page</p>}
      </AuthGate>
    );
    expect(html).toContain("the page");
    expect(html).not.toContain("outline");
  });

  it("draws the checking view on the server when the legal status is not known to be clear", () => {
    const html = renderToString(
      <AuthGate catalog={newDebateEnglish} serverChecks={{ legalClear: false }} checkingView={<p>outline</p>}>
        {() => <p>the page</p>}
      </AuthGate>
    );
    expect(html).toContain("outline");
    expect(html).not.toContain("the page");
  });

  it("draws the checking view on the server without the confirmation, as before", () => {
    const html = renderToString(
      <AuthGate catalog={newDebateEnglish} checkingView={<p>outline</p>}>{() => <p>the page</p>}</AuthGate>
    );
    expect(html).toContain("outline");
    expect(html).not.toContain("the page");
  });

  it("the browser's first render over the server's page changes nothing and reports no mismatch", async () => {
    const page = (
      <AuthGate catalog={newDebateEnglish} serverChecks={{ legalClear: true }} checkingView={<p>outline</p>}>
        {() => <p>the page</p>}
      </AuthGate>
    );
    const host = document.createElement("div");
    host.innerHTML = renderToString(page);
    document.body.append(host);
    const before = host.innerHTML;
    const mismatches: unknown[] = [];
    let hydrated: Root | null = null;
    await act(async () => { hydrated = hydrateRoot(host, page, { onRecoverableError: (error) => mismatches.push(error) }); });
    expect(mismatches).toEqual([]);
    expect(host.innerHTML).toBe(before);
    noReads();
    await act(async () => hydrated!.unmount());
  });

  it("still reads the legal status in the browser when the server could not say it is clear", async () => {
    mocks.client.getLegalStatus.mockResolvedValue(OWED_TERMS);
    await act(async () => root!.render(
      <AuthGate catalog={newDebateEnglish} serverChecks={{ legalClear: false }}>{() => <p>the page</p>}</AuthGate>
    ));
    await settle();
    expect(mocks.validateSession).not.toHaveBeenCalled();
    expect(mocks.ageRequired).not.toHaveBeenCalled();
    expect(mocks.client.getLegalStatus).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).not.toContain("the page");
    expect(document.querySelector('[data-screen="legal-gate"]')).not.toBeNull();
  });
});

describe("AuthGate without the server's confirmation (as before)", () => {
  it("checks the session and the age check, then the legal status, in the browser", async () => {
    await act(async () => root!.render(<AuthGate catalog={newDebateEnglish}>{() => <p>the page</p>}</AuthGate>));
    await settle();
    expect(mocks.validateSession).toHaveBeenCalledTimes(1);
    expect(mocks.ageRequired).toHaveBeenCalledTimes(1);
    expect(mocks.client.getLegalStatus).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain("the page");
  });

  it("sends an account that owes the age check to it, and never shows the page", async () => {
    mocks.ageRequired.mockResolvedValue(true);
    await act(async () => root!.render(<AuthGate catalog={newDebateEnglish}>{() => <p>the page</p>}</AuthGate>));
    await settle();
    expect(window.location.hash).toBe("#age-confirmation");
    expect(document.body.textContent).not.toContain("the page");
    expect(mocks.client.getLegalStatus).not.toHaveBeenCalled();
  });

  it("never shows the page to a browser whose session is not valid", async () => {
    mocks.validateSession.mockRejectedValue(new Error("SESSION_REQUIRED"));
    await act(async () => root!.render(<AuthGate catalog={newDebateEnglish}>{() => <p>the page</p>}</AuthGate>));
    await settle();
    expect(document.body.textContent).not.toContain("the page");
    // The waiting line stays while the browser goes to the sign-in page; the card with the link comes only when that
    // takes a second or more (flicker check, 1 Jan 2027: shown at once, it flashed before the sign-in page).
    expect(document.body.textContent).toBe(newDebateEnglish["newDebate.checkingSession"]);
    await act(async () => { await new Promise((done) => setTimeout(done, 1_050)); });
    expect(document.body.textContent).toContain(newDebateEnglish["newDebate.continueToLogIn"]);
  });
});

describe("LegalAcceptGate with the server's answer", () => {
  it("lets the page through at once and does not read the status again when the server found nothing to accept", async () => {
    const client = { getLegalStatus: vi.fn(), acceptLegal: vi.fn(), logout: vi.fn() };
    await act(async () => root!.render(
      <LegalAcceptGate catalog={newDebateEnglish} client={client} serverClear><p>inside</p></LegalAcceptGate>
    ));
    expect(document.body.textContent).toContain("inside");
    await settle();
    expect(client.getLegalStatus).not.toHaveBeenCalled();
  });

  it("reads the status itself and blocks while documents are owed when the server gave no answer", async () => {
    const client = { getLegalStatus: vi.fn().mockResolvedValue(OWED_TERMS), acceptLegal: vi.fn(), logout: vi.fn() };
    await act(async () => root!.render(
      <LegalAcceptGate catalog={newDebateEnglish} client={client}><p>inside</p></LegalAcceptGate>
    ));
    await settle();
    expect(client.getLegalStatus).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).not.toContain("inside");
  });
});
