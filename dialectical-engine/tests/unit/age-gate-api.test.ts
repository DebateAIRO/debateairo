import { canonicalSignup, passedTurnstile } from "../support/turnstileFixtures.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApi, type AskApplication } from "@debateai/api";
import { AGE_RULE_VERSION, MIN_AGE } from "@debateai/kernel";
import {
  REGISTRATION_PUBLIC_RESPONSE,
  RESEND_PUBLIC_RESPONSE,
  type RegisterInput,
  type RegistrationApplication
} from "../../apps/api/src/registration.js";
import type { SessionApplication } from "../../apps/api/src/sessions.js";
import type { AuthSourceContext } from "@debateai/db";
import {
  TEST_APP_ORIGIN,
  testHttpIdentity,
  testSessionApplication,
  testSessionHeaders
} from "../support/httpSession.js";

/* Age gate — the API half: register and the Google and Apple sign-up need the ticked "I am 18 or
   over." box (`age_confirmed: true`) and nothing else about age; the one-time check of an existing
   account takes the same box and records the check as passed, at 18, under the current rule version. */

const TODAY = new Date(Date.UTC(2026, 8, 28, 12));

function askApplication(): AskApplication {
  return new Proxy({}, { get: () => async () => null }) as AskApplication;
}

function registrationSpy(): { app: RegistrationApplication; calls: RegisterInput[]; sources: AuthSourceContext[] } {
  const calls: RegisterInput[] = [];
  const sources: AuthSourceContext[] = [];
  return {
    calls,
    sources,
    app: {
      register: async (input, source) => { calls.push(input); sources.push(source); return REGISTRATION_PUBLIC_RESPONSE; },
      verifyEmail: async () => ({ status: "mfa_required" }),
      resendVerification: async () => RESEND_PUBLIC_RESPONSE
    }
  };
}

function setCookies(response: { headers: Record<string, unknown> }): string[] {
  const raw = response.headers["set-cookie"];
  return raw === undefined ? [] : Array.isArray(raw) ? raw.map(String) : [String(raw)];
}

afterEach(() => { vi.useRealTimers(); });

describe("POST /v1/auth/age-check", () => {
  it("is gone: no date of birth is checked before sign-up any more", async () => {
    const { app } = registrationSpy();
    const api = buildApi({ application: askApplication(), turnstile: passedTurnstile, registration: app, allowedOrigin: TEST_APP_ORIGIN });
    try {
      const response = await api.inject({ method: "POST", url: "/v1/auth/age-check", headers: { origin: TEST_APP_ORIGIN }, payload: { date_of_birth: "1990-01-01" } });
      expect(response.statusCode).toBe(404);
      expect(setCookies(response)).toEqual([]);
    } finally {
      await api.close();
    }
  });
});

describe("POST /v1/auth/register behind the age gate", () => {
  const body = () => ({
    ...canonicalSignup,
    email: "alice@example.test", password: "password-123",
    phone: "+40722123456", country: "RO", age_confirmed: true
  });

  it("passes the ticked box through with the canonical public acknowledgement", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: TODAY });
    const { app, calls } = registrationSpy();
    const api = buildApi({ application: askApplication(), turnstile: passedTurnstile, registration: app, allowedOrigin: TEST_APP_ORIGIN });
    try {
      const response = await api.inject({ method: "POST", url: "/v1/auth/register", headers: { origin: TEST_APP_ORIGIN }, payload: body() });
      expect(response.statusCode).toBe(202);
      expect(response.json()).toEqual({ ...REGISTRATION_PUBLIC_RESPONSE, retry_after_seconds: 60 });
      expect(response.body).toBe(
        '{"message":"If this address can be registered, verification instructions will arrive. Check your spam folder.","retry_after_seconds":60}'
      );
      expect(calls).toHaveLength(1);
      // The service learns only that the gate passed.
      expect(calls[0]).toEqual({
        email: "alice@example.test", password: "password-123",
        phone: "+40722123456", recoveryEmail: null, adultAffirmed: true
      });
    } finally {
      await api.close();
    }
  });

  // Owner ruling 2026-10-09: the phone is optional. Absent, the service gets no phone; given, it
  // is still normalized at the edge and a malformed one is still refused before the service.
  it("registers a person who gives no phone, and the service receives no phone", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: TODAY });
    const { app, calls } = registrationSpy();
    const api = buildApi({ application: askApplication(), turnstile: passedTurnstile, registration: app, allowedOrigin: TEST_APP_ORIGIN });
    try {
      const { phone: _omitted, ...withoutPhone } = body();
      const response = await api.inject({ headers: { origin: TEST_APP_ORIGIN }, method: "POST", url: "/v1/auth/register", payload: withoutPhone });
      expect(response.statusCode).toBe(202);
      // "" is the S04 register mount's "no phone" (its bytes are pinned); the service stores none for it.
      expect(calls).toEqual([{ email: "alice@example.test", password: "password-123", phone: "", recoveryEmail: null, adultAffirmed: true }]);
    } finally {
      await api.close();
    }
  });

  it("still normalizes a given phone and refuses a malformed one before the service", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: TODAY });
    const { app, calls } = registrationSpy();
    const api = buildApi({ application: askApplication(), turnstile: passedTurnstile, registration: app, allowedOrigin: TEST_APP_ORIGIN });
    try {
      const spaced = await api.inject({ headers: { origin: TEST_APP_ORIGIN }, method: "POST", url: "/v1/auth/register", payload: { ...body(), phone: "+40 722 123 456" } });
      expect(spaced.statusCode).toBe(202);
      expect(calls[0]).toMatchObject({ phone: "+40722123456" });
      for (const phone of ["0712345678", "   "]) {
        const refused = await api.inject({ headers: { origin: TEST_APP_ORIGIN }, method: "POST", url: "/v1/auth/register", payload: { ...body(), phone } });
        expect(refused.statusCode).toBe(400);
        expect(refused.json()).toMatchObject({ error: "AUTH_INPUT_INVALID" });
      }
      expect(calls).toHaveLength(1);
    } finally {
      await api.close();
    }
  });

  it("records the edge country when one is reported, and nothing when it is unknown", async () => {
    const { app, sources } = registrationSpy();
    // NV-03: the edge country is honoured only from the proven UI.
    const proof = "a".repeat(43);
    const api = buildApi({ application: askApplication(), turnstile: passedTurnstile, registration: app, allowedOrigin: TEST_APP_ORIGIN, uiApiProof: Buffer.from(proof) });
    try {
      await api.inject({ method: "POST", url: "/v1/auth/register", headers: { origin: TEST_APP_ORIGIN, "cf-ipcountry": "RO", "x-debateai-ui-proof": proof }, payload: body() });
      await api.inject({ method: "POST", url: "/v1/auth/register", headers: { origin: TEST_APP_ORIGIN, "cf-ipcountry": "XX", "x-debateai-ui-proof": proof }, payload: body() });
      expect(sources.map((source) => source.countryCode)).toEqual(["RO", undefined]);
      expect(sources[1]).not.toHaveProperty("countryCode");
    } finally {
      await api.close();
    }
  });

  it("ignores a lockout cookie an older date-of-birth refusal left in the browser", async () => {
    const { app, calls } = registrationSpy();
    const api = buildApi({ application: askApplication(), turnstile: passedTurnstile, registration: app, allowedOrigin: TEST_APP_ORIGIN });
    try {
      const response = await api.inject({
        method: "POST", url: "/v1/auth/register",
        headers: { origin: TEST_APP_ORIGIN, cookie: "__Host-debateai-age-refusal=refused" }, payload: body()
      });
      expect(response.statusCode).toBe(202);
      expect(calls).toHaveLength(1);
    } finally {
      await api.close();
    }
  });

  it.each([
    ["no box at all", {}],
    ["no box, only the old affirmation", { adult_affirmed: true }],
    ["an unticked box", { age_confirmed: false }],
    ["a box sent as text", { age_confirmed: "true" }],
    ["a box sent as a number", { age_confirmed: 1 }],
    ["a date of birth instead of the box", { date_of_birth: "1990-01-01" }],
    ["a date of birth beside the box", { age_confirmed: true, date_of_birth: "1990-01-01" }]
  ])("treats %s as invalid input and never reaches the service", async (_label, extra) => {
    const { app, calls } = registrationSpy();
    const api = buildApi({ application: askApplication(), turnstile: passedTurnstile, registration: app, allowedOrigin: TEST_APP_ORIGIN });
    try {
      const { age_confirmed: _box, ...withoutBox } = body();
      const response = await api.inject({
        method: "POST", url: "/v1/auth/register", headers: { origin: TEST_APP_ORIGIN },
        payload: { ...withoutBox, ...extra }
      });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: "AUTH_INPUT_INVALID" });
      expect(setCookies(response)).toEqual([]);
      expect(calls).toHaveLength(0);
    } finally {
      await api.close();
    }
  });
});

describe("the one-time confirmation for existing accounts", () => {
  const identity = testHttpIdentity("age-gate-existing");
  function sessions(record: { outcome: "required" | "passed" | "refused"; calls: unknown[] }): SessionApplication {
    return Object.freeze<SessionApplication>({
      ...testSessionApplication([identity]),
      readAgeConfirmation: async () => (record.outcome === "required" ? "required" as const : "confirmed" as const),
      confirmAccountAge: async (_session, input) => {
        record.calls.push(input);
        if (record.outcome !== "required") return record.outcome;
        record.outcome = input.passed ? "passed" : "refused";
        return record.outcome;
      }
    });
  }

  it("reports required, then confirmed after the ticked box, recorded as passed at 18 under the current rule", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: TODAY });
    const record = { outcome: "required" as "required" | "passed" | "refused", calls: [] as unknown[] };
    const api = buildApi({ application: askApplication(), sessions: sessions(record), allowedOrigin: TEST_APP_ORIGIN });
    try {
      const before = await api.inject({ method: "GET", url: "/v1/auth/age-confirmation", headers: testSessionHeaders(identity) });
      expect(before.json()).toEqual({ status: "required" });
      const confirm = await api.inject({
        method: "POST", url: "/v1/auth/age-confirmation",
        headers: testSessionHeaders(identity, true), payload: { age_confirmed: true }
      });
      expect(confirm.json()).toEqual({ outcome: "allowed" });
      expect(record.calls).toEqual([{ passed: true, minAgeApplied: MIN_AGE, countryCode: null, ruleVersion: AGE_RULE_VERSION }]);
      expect(MIN_AGE).toBe(18);
      expect(AGE_RULE_VERSION).toBe("age-gate/v2-single-min-age-18");
      const after = await api.inject({ method: "GET", url: "/v1/auth/age-confirmation", headers: testSessionHeaders(identity) });
      expect(after.json()).toEqual({ status: "confirmed" });
    } finally {
      await api.close();
    }
  });

  it.each([
    ["no box", {}],
    ["an unticked box", { age_confirmed: false }],
    ["a box sent as text", { age_confirmed: "true" }],
    ["a date of birth", { date_of_birth: "1990-01-01" }],
    ["a date of birth beside the box", { age_confirmed: true, date_of_birth: "1990-01-01" }]
  ])("refuses %s as a bad request and records nothing", async (_label, payload) => {
    const record = { outcome: "required" as "required" | "passed" | "refused", calls: [] as unknown[] };
    const api = buildApi({ application: askApplication(), sessions: sessions(record), allowedOrigin: TEST_APP_ORIGIN });
    try {
      const response = await api.inject({
        method: "POST", url: "/v1/auth/age-confirmation", headers: testSessionHeaders(identity, true), payload
      });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
      expect(record.calls).toHaveLength(0);
    } finally {
      await api.close();
    }
  });

  it("answers an account refused by an older date-of-birth check as signed out", async () => {
    const record = { outcome: "refused" as "required" | "passed" | "refused", calls: [] as unknown[] };
    const api = buildApi({ application: askApplication(), sessions: sessions(record), allowedOrigin: TEST_APP_ORIGIN });
    try {
      const response = await api.inject({
        method: "POST", url: "/v1/auth/age-confirmation", headers: testSessionHeaders(identity, true), payload: { age_confirmed: true }
      });
      expect(response.statusCode).toBe(409);
      expect(response.json()).toEqual({ error: "COOKIE_SESSION_REQUIRED" });
      expect(setCookies(response).some((cookie) => cookie.startsWith("__Host-debateai-session=;"))).toBe(true);
      expect(setCookies(response).some((cookie) => cookie.startsWith("__Host-debateai-age-refusal"))).toBe(false);
    } finally {
      await api.close();
    }
  });

  it("needs a session and the CSRF pair", async () => {
    const record = { outcome: "required" as "required" | "passed" | "refused", calls: [] as unknown[] };
    const api = buildApi({ application: askApplication(), sessions: sessions(record), allowedOrigin: TEST_APP_ORIGIN });
    try {
      const anonymous = await api.inject({ method: "GET", url: "/v1/auth/age-confirmation" });
      expect(anonymous.statusCode).toBe(401);
      const noCsrf = await api.inject({
        method: "POST", url: "/v1/auth/age-confirmation",
        headers: testSessionHeaders(identity), payload: { age_confirmed: true }
      });
      expect(noCsrf.statusCode).toBe(403);
      expect(record.calls).toHaveLength(0);
    } finally {
      await api.close();
    }
  });
});
