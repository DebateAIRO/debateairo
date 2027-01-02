// .tsx, not .ts: apps/ui/lib/billing/serverBilling.ts imports next/headers, which the root tsc (NodeNext,
// tests/**/*.ts only, no next in the root node_modules) cannot resolve; vitest's alias stubs it. The same reason
// tests/unit/t9-age-return-path.test.tsx is .tsx.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";

const mocks = vi.hoisted(() => ({
  getBillingPlans: vi.fn(),
  readAgeConfirmation: vi.fn(),
  readSession: vi.fn(),
  getGeoAvailability: vi.fn(),
  getBillingCharge: vi.fn(),
  getBillingCardDetails: vi.fn(),
  getBillingSubscription: vi.fn(),
  sessions: [] as Array<string | undefined>
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "user-agent": "server-billing-test" }) }));
vi.mock("../../apps/ui/lib/serverApi.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/ui/lib/serverApi.js")>()),
  createServerContractClient: (_fetch: unknown, sessionCookie?: string) => {
    mocks.sessions.push(sessionCookie);
    return {
      getBillingPlans: mocks.getBillingPlans, readAgeConfirmation: mocks.readAgeConfirmation, readSession: mocks.readSession,
      getGeoAvailability: mocks.getGeoAvailability, getBillingCharge: mocks.getBillingCharge,
      getBillingCardDetails: mocks.getBillingCardDetails, getBillingSubscription: mocks.getBillingSubscription
    };
  }
}));

import {
  ageConfirmationOwed, billingIsOn, billingState, chargeNow, connectionCountry, readCardPage, sessionConfirmed
} from "../../apps/ui/lib/billing/serverBilling.js";

describe("P19 the billing pages exist only while billing is on", () => {
  beforeEach(() => {
    mocks.getBillingPlans.mockReset();
    mocks.readAgeConfirmation.mockReset();
    mocks.readSession.mockReset();
    mocks.sessions = [];
  });

  it("is on when the public plans answer, off when they answer 404, and on for any other failure", async () => {
    mocks.getBillingPlans.mockResolvedValue({ currency: "USD", plans: [] });
    expect(await billingIsOn()).toBe(true);
    mocks.getBillingPlans.mockRejectedValue(new ContractHttpError("NOT_FOUND", 404, "Not found"));
    expect(await billingIsOn()).toBe(false);
    // A 503 is not "billing off": the page renders, and its own calls say "try again in a minute".
    mocks.getBillingPlans.mockRejectedValue(new ContractHttpError("SERVER_FAILURE", 503, "Unavailable"));
    expect(await billingIsOn()).toBe(true);
    // The public plans are read without the person's session.
    expect(mocks.sessions.every((session) => session === undefined)).toBe(true);
  });

  it("says payments are test-only exactly while the plans name NETOPIA's sandbox, read again at every request", async () => {
    mocks.getBillingPlans.mockResolvedValue({ currency: "USD", plans: [], environment: "sandbox" });
    expect(await billingState()).toEqual({ on: true, testMode: true });
    // The server switched to live payments: the same page, with no new upload, shows no note.
    mocks.getBillingPlans.mockResolvedValue({ currency: "USD", plans: [], environment: "live" });
    expect(await billingState()).toEqual({ on: true, testMode: false });
    // An answer that names no environment (an older server) shows no note either.
    mocks.getBillingPlans.mockResolvedValue({ currency: "USD", plans: [] });
    expect(await billingState()).toEqual({ on: true, testMode: false });
    mocks.getBillingPlans.mockRejectedValue(new ContractHttpError("NOT_FOUND", 404, "Not found"));
    expect(await billingState()).toEqual({ on: false, testMode: false });
    mocks.getBillingPlans.mockRejectedValue(new ContractHttpError("SERVER_FAILURE", 503, "Unavailable"));
    expect(await billingState()).toEqual({ on: true, testMode: false });
    expect(mocks.getBillingPlans).toHaveBeenCalledTimes(5);
  });

  it("asks the age gate with the person's own session, and a failed read owes nothing, as on the home page (R3-2)", async () => {
    const token = "t".repeat(43);
    mocks.readAgeConfirmation.mockResolvedValue({ status: "required" });
    expect(await ageConfirmationOwed(token)).toBe(true);
    mocks.readAgeConfirmation.mockResolvedValue({ status: "confirmed" });
    expect(await ageConfirmationOwed(token)).toBe(false);
    mocks.readAgeConfirmation.mockRejectedValue(new ContractHttpError("SERVER_FAILURE", 503, "Unavailable"));
    expect(await ageConfirmationOwed(token)).toBe(false);
    expect(mocks.sessions).toEqual([token, token, token]);
  });

  it("confirms the session with the person's own cookie: only a 401 means signed out, an outage keeps the page (spec §2.10)", async () => {
    const token = "s".repeat(43);
    mocks.readSession.mockResolvedValue({ user: { id: "u" } });
    expect(await sessionConfirmed(token)).toBe(true);
    mocks.readSession.mockRejectedValue(new ContractHttpError("SESSION_REQUIRED", 401, "Session required"));
    expect(await sessionConfirmed(token)).toBe(false);
    // A 503 is not "signed out": the page renders, and its own calls say "try again".
    mocks.readSession.mockRejectedValue(new ContractHttpError("SERVER_FAILURE", 503, "Unavailable"));
    expect(await sessionConfirmed(token)).toBe(true);
    expect(mocks.readSession).toHaveBeenCalledTimes(3);
    expect(mocks.sessions).toEqual([token, token, token]);
  });

  // The reads below put in a page's first paint what it used to ask for from the browser (flicker pass, 2 Jan 2027). None
  // of them may stand in the way of the page: a failure is null, and the browser asks as it did.
  it("names the connection's country for the checkout, and none it could not place, does not know or could not read", async () => {
    mocks.getGeoAvailability.mockResolvedValue({ available: true, country: "FR" });
    expect(await connectionCountry()).toBe("FR");
    mocks.getGeoAvailability.mockResolvedValue({ available: true });
    expect(await connectionCountry()).toBeNull();
    mocks.getGeoAvailability.mockResolvedValue({ available: true, country: "XX" });
    expect(await connectionCountry()).toBeNull();
    mocks.getGeoAvailability.mockRejectedValue(new ContractHttpError("SERVER_FAILURE", 503, "Unavailable"));
    expect(await connectionCountry()).toBeNull();
    expect(mocks.sessions.every((session) => session === undefined)).toBe(true);
  });

  it("reads a charge once with the person's session, and says nothing when it cannot", async () => {
    const token = "s".repeat(43), ref = "0".repeat(32);
    mocks.getBillingCharge.mockResolvedValue({ state: "SUCCEEDED", reason_code: null, kind: "INITIAL" });
    expect(await chargeNow(token, ref)).toEqual({ state: "SUCCEEDED", reason_code: null, kind: "INITIAL" });
    expect(mocks.getBillingCharge.mock.calls).toEqual([[ref]]);
    mocks.getBillingCharge.mockRejectedValue(new ContractHttpError("NOT_FOUND", 404, "Not found"));
    expect(await chargeNow(token, ref)).toBeNull();
    expect(mocks.sessions).toEqual([token, token]);
  });

  it("reads the card page's two facts, knows an account with no plan, and leaves every other failure to the browser", async () => {
    const token = "s".repeat(43), details = { country: "RO" }, subscription = { renewal_total: "24.20", currency: "USD" };
    mocks.getBillingCardDetails.mockResolvedValue(details);
    mocks.getBillingSubscription.mockResolvedValue({ subscription });
    expect(await readCardPage(token)).toEqual({ kind: "DETAILS", details, subscription });
    mocks.getBillingCardDetails.mockRejectedValue(new ContractHttpError("HTTP_ERROR", 409, "No plan", "NOT_SUBSCRIBED"));
    expect(await readCardPage(token)).toEqual({ kind: "NOT_SUBSCRIBED" });
    for (const failure of [new ContractHttpError("SESSION_REQUIRED", 401, "signed out"), new ContractHttpError("SERVER_FAILURE", 503, "Unavailable")]) {
      mocks.getBillingCardDetails.mockRejectedValue(failure);
      expect(await readCardPage(token)).toBeNull();
    }
    expect(mocks.sessions).toEqual([token, token, token, token]);
  });
});
