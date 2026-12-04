import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { buildApi, DEVICE_COOKIE_NAME, SESSION_COOKIE_NAME, type AskApplication } from "@debateai/api";
import type { AuthenticatedSession, LoginResult, SessionApplication } from "../../apps/api/src/sessions.js";

/**
 * Remember this device (0208) over HTTP: the device cookie is read only by the password step, set only when the person
 * ticked the box and the service remembered the browser, and cleared by "Forget remembered devices" and "Sign out
 * everywhere". The service is a fake; the database's own rules are tests/integration/remembered-device-0208.test.ts.
 */
const SESSION_TOKEN = "s".repeat(43);
const CSRF_TOKEN = "c".repeat(43);
const DEVICE_TOKEN = "d".repeat(43);
const NEW_DEVICE_TOKEN = "n".repeat(43);
const CHALLENGE = "m".repeat(43);
const ORIGIN = "https://app.debateai.test";
const DEVICE_SET = `${DEVICE_COOKIE_NAME}=${NEW_DEVICE_TOKEN}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Strict`;
const DEVICE_CLEARED = `${DEVICE_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`;

const application = { withContentLease: async (_runId: string, use: () => unknown) => use() } as unknown as AskApplication;
const ownerRef = "33333333-3333-4333-8333-333333333333";
const auth: AuthenticatedSession = Object.freeze({
  session: Object.freeze({ asker_id: `owner:${ownerRef}`, session_id: "22222222-2222-4222-8222-222222222222", caller_scope: "ASKER" as const,
    ownership_provenance: "server_session" as const, provisional_identity_model: false as const }),
  userId: "11111111-1111-4111-8111-111111111111", ownerRef,
  tokenHash: "sha256:" + createHash("sha256").update(SESSION_TOKEN).digest("hex"),
  csrfTokenHash: "sha256:" + createHash("sha256").update(CSRF_TOKEN).digest("hex"),
  authKind: "cookie" as const
});
const signedIn: LoginResult = Object.freeze({ status: "authenticated", sessionToken: SESSION_TOKEN, csrfToken: CSRF_TOKEN, session: auth.session });

function sessions(overrides: Partial<SessionApplication> = {}) {
  const service = {
    authenticate: async (token: string) => token === SESSION_TOKEN ? auth : null,
    verifyCsrf: (_resolved: AuthenticatedSession, supplied: string) => supplied === CSRF_TOKEN,
    beginLogin: vi.fn(async () => ({ status: "mfa_required" as const, challengeToken: CHALLENGE, availableMethods: ["totp" as const] })),
    completeLogin: vi.fn(async () => signedIn),
    completeEmailCodeLogin: vi.fn(async () => signedIn),
    finishOnRememberedDevice: vi.fn(async () => null as LoginResult | null),
    rememberDevice: vi.fn(async () => ({ deviceToken: NEW_DEVICE_TOKEN, expiresAt: new Date(Date.now() + 2_592_000_000) })),
    forgetRememberedDevices: vi.fn(async () => 2),
    countRememberedDevices: vi.fn(async () => 2),
    logout: async () => true,
    listSessions: async () => [],
    revokeSession: async () => true,
    revokeAllSessions: vi.fn(async () => 3),
    ...overrides
  };
  return service;
}
const cookiesOf = (response: { headers: Record<string, unknown> }): string[] => {
  const value = response.headers["set-cookie"];
  return value === undefined ? [] : Array.isArray(value) ? value as string[] : [value as string];
};
const signedInHeaders = { origin: ORIGIN, cookie: `${SESSION_COOKIE_NAME}=${SESSION_TOKEN}; __Host-debateai-csrf=${CSRF_TOKEN}`, "x-csrf-token": CSRF_TOKEN };

describe("0208 over HTTP: the password step on a remembered browser", () => {
  it("with the device cookie, a remembered browser gets the session itself (200), not the second step", async () => {
    const service = sessions({ finishOnRememberedDevice: vi.fn(async () => signedIn) });
    const api = buildApi({ application, sessions: service as SessionApplication, allowedOrigin: ORIGIN });
    try {
      const response = await api.inject({ method: "POST", url: "/v1/auth/login", headers: { origin: ORIGIN, cookie: `${DEVICE_COOKIE_NAME}=${DEVICE_TOKEN}` },
        payload: { email: "person@example.test", password: "correct horse battery staple" } });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ status: "authenticated", csrf_token: CSRF_TOKEN });
      expect(service.finishOnRememberedDevice).toHaveBeenCalledWith({ challengeToken: CHALLENGE, deviceToken: DEVICE_TOKEN }, expect.anything());
      expect(cookiesOf(response).join("\n")).toContain(`${SESSION_COOKIE_NAME}=${SESSION_TOKEN}`);
    } finally { await api.close(); }
  });

  it("without the cookie, with a malformed or repeated one, or one the service refuses, the second step is asked as before (202)", async () => {
    const service = sessions();
    const api = buildApi({ application, sessions: service as SessionApplication, allowedOrigin: ORIGIN });
    try {
      for (const cookie of [undefined, `${DEVICE_COOKIE_NAME}=short`, `${DEVICE_COOKIE_NAME}=${DEVICE_TOKEN}; ${DEVICE_COOKIE_NAME}=${DEVICE_TOKEN}`]) {
        const response = await api.inject({ method: "POST", url: "/v1/auth/login", headers: { origin: ORIGIN, ...(cookie === undefined ? {} : { cookie }) },
          payload: { email: "person@example.test", password: "correct horse battery staple" } });
        expect(response.statusCode, cookie).toBe(202);
        expect(response.json()).toMatchObject({ status: "mfa_required", challenge_token: CHALLENGE });
      }
      expect(service.finishOnRememberedDevice).not.toHaveBeenCalled();
      const refused = await api.inject({ method: "POST", url: "/v1/auth/login", headers: { origin: ORIGIN, cookie: `${DEVICE_COOKIE_NAME}=${DEVICE_TOKEN}` },
        payload: { email: "person@example.test", password: "correct horse battery staple" } });
      expect(refused.statusCode).toBe(202);
      expect(service.finishOnRememberedDevice).toHaveBeenCalledTimes(1);
    } finally { await api.close(); }
  });

  it("a failure checking the device asks for the second step instead of failing the sign-in", async () => {
    const service = sessions({ finishOnRememberedDevice: vi.fn(async () => { throw new Error("database down"); }) });
    const api = buildApi({ application, sessions: service as SessionApplication, allowedOrigin: ORIGIN });
    try {
      const response = await api.inject({ method: "POST", url: "/v1/auth/login", headers: { origin: ORIGIN, cookie: `${DEVICE_COOKIE_NAME}=${DEVICE_TOKEN}` },
        payload: { email: "person@example.test", password: "correct horse battery staple" } });
      expect(response.statusCode).toBe(202);
      expect(response.json()).toMatchObject({ status: "mfa_required", challenge_token: CHALLENGE });
      expect(cookiesOf(response).join("\n")).not.toContain(SESSION_COOKIE_NAME);
    } finally { await api.close(); }
  });
});

describe("0208 over HTTP: ticking the box", () => {
  it("sets the device cookie only when remember_device is true, for the authenticator code and the emailed code, replacing the browser's earlier one", async () => {
    const service = sessions();
    const api = buildApi({ application, sessions: service as SessionApplication, allowedOrigin: ORIGIN });
    try {
      const plain = await api.inject({ method: "POST", url: "/v1/auth/login", headers: { origin: ORIGIN }, payload: { challenge_token: CHALLENGE, code: "123456" } });
      expect(plain.statusCode).toBe(200);
      expect(cookiesOf(plain).join("\n")).not.toContain(DEVICE_COOKIE_NAME);
      expect(service.rememberDevice).not.toHaveBeenCalled();
      const notTrue = await api.inject({ method: "POST", url: "/v1/auth/login", headers: { origin: ORIGIN }, payload: { challenge_token: CHALLENGE, code: "123456", remember_device: "true" } });
      expect(cookiesOf(notTrue).join("\n")).not.toContain(DEVICE_COOKIE_NAME);

      const totp = await api.inject({ method: "POST", url: "/v1/auth/login", headers: { origin: ORIGIN, cookie: `${DEVICE_COOKIE_NAME}=${DEVICE_TOKEN}` },
        payload: { challenge_token: CHALLENGE, code: "123456", remember_device: true } });
      expect(totp.statusCode).toBe(200);
      expect(cookiesOf(totp)).toContain(DEVICE_SET);
      expect(service.rememberDevice).toHaveBeenLastCalledWith({ result: signedIn, replacesDeviceToken: DEVICE_TOKEN }, expect.anything());

      const emailed = await api.inject({ method: "POST", url: "/v1/auth/login/email-code/complete", headers: { origin: ORIGIN },
        payload: { challenge_token: CHALLENGE, code: "654321", remember_device: true } });
      expect(emailed.statusCode).toBe(200);
      expect(cookiesOf(emailed)).toContain(DEVICE_SET);
      expect(service.rememberDevice).toHaveBeenLastCalledWith({ result: signedIn, replacesDeviceToken: null }, expect.anything());
    } finally { await api.close(); }
  });

  it("a browser the service would not remember, or a failure remembering it, still signs in, without a device cookie", async () => {
    for (const rememberDevice of [vi.fn(async () => null), vi.fn(async () => { throw new Error("database down"); })]) {
      const api = buildApi({ application, sessions: sessions({ rememberDevice }) as SessionApplication, allowedOrigin: ORIGIN });
      try {
        const response = await api.inject({ method: "POST", url: "/v1/auth/login", headers: { origin: ORIGIN },
          payload: { challenge_token: CHALLENGE, code: "123456", remember_device: true } });
        expect(response.statusCode).toBe(200);
        expect(cookiesOf(response).join("\n")).toContain(`${SESSION_COOKIE_NAME}=${SESSION_TOKEN}`);
        expect(cookiesOf(response).join("\n")).not.toContain(DEVICE_COOKIE_NAME);
      } finally { await api.close(); }
    }
  });
});

describe("0208 over HTTP: Settings and signing out everywhere", () => {
  it("reads the count, forgets them all with the CSRF pair and clears this browser's cookie; refused without a session", async () => {
    const service = sessions();
    const api = buildApi({ application, sessions: service as SessionApplication, allowedOrigin: ORIGIN });
    try {
      const count = await api.inject({ method: "GET", url: "/v1/auth/remembered-devices", headers: { cookie: signedInHeaders.cookie } });
      expect(count.statusCode).toBe(200);
      expect(count.json()).toEqual({ remembered: 2 });
      const forget = await api.inject({ method: "DELETE", url: "/v1/auth/remembered-devices", headers: signedInHeaders });
      expect(forget.statusCode).toBe(200);
      expect(forget.json()).toEqual({ forgotten: 2 });
      expect(service.forgetRememberedDevices).toHaveBeenCalledWith(auth, "FORGOTTEN", expect.anything());
      expect(cookiesOf(forget)).toContain(DEVICE_CLEARED);
      const withoutCsrf = await api.inject({ method: "DELETE", url: "/v1/auth/remembered-devices", headers: { origin: ORIGIN, cookie: signedInHeaders.cookie } });
      expect(withoutCsrf.statusCode).toBeGreaterThanOrEqual(400);
      const anonymous = await api.inject({ method: "GET", url: "/v1/auth/remembered-devices" });
      expect(anonymous.statusCode).toBeGreaterThanOrEqual(400);
      expect(service.forgetRememberedDevices).toHaveBeenCalledTimes(1);
    } finally { await api.close(); }
  });

  it("signing out everywhere clears the device cookie with the session's", async () => {
    const service = sessions();
    const api = buildApi({ application, sessions: service as SessionApplication, allowedOrigin: ORIGIN });
    try {
      const response = await api.inject({ method: "DELETE", url: "/v1/auth/sessions", headers: signedInHeaders });
      expect(response.statusCode).toBe(200);
      expect(cookiesOf(response)).toContain(DEVICE_CLEARED);
      expect(cookiesOf(response).join("\n")).toContain(`${SESSION_COOKIE_NAME}=;`);
    } finally { await api.close(); }
  });
});
