// tests/unit/reply-reading-routes.test.ts
// Settings' "Help us fix problems" over HTTP (migration 0235), on a fake repository: the signed-in person's own switch only (the
// session's account, never one named in the body); while the server does not offer it, GET answers `{ offered: false }`, with
// `on_since` while the person's own earlier yes is still on, and "on" answers 409 REPLY_READING_NOT_OFFERED; "on" needs the written
// yes and passes the account-security budget; "off" always works, with the budgets spent too; every change needs the CSRF pair;
// nothing is cached. The server's setting defaults to off. Data is made up.
import { describe, expect, it, vi } from "vitest";
import { ReplyReadingStateSchema, contractInventory } from "@debateai/contract";
import { buildApi } from "@debateai/api";
import { parseApiEnvironment } from "@debateai/register";
import type { ReplyReadingApplication } from "../../apps/api/src/reply-reading.js";
import { AuthFlowError } from "../../apps/api/src/registration.js";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";
import { validApiEnvironmentFixture } from "../support/apiEnvironmentFixture.js";

const ON_SINCE = "2026-12-08T03:00:00.000Z";
const LAST_READ = "2026-12-08T04:00:00.000Z";

function world(offered: boolean, refuse?: string, options: Readonly<{ stored?: "on" | "off"; spent?: boolean }> = {}) {
  const httpIdentity = testHttpIdentity(`reply-reading-${String(offered)}`);
  const stored = options.stored ?? "on";
  const repository = {
    read: vi.fn(async () => ({ state: stored, onSince: stored === "on" ? ON_SINCE : null, reads: 2, lastReadAt: LAST_READ })),
    switchOn: vi.fn(async () => { if (refuse !== undefined) throw new Error(refuse); return { state: "on" as const, onSince: ON_SINCE, reads: 0, lastReadAt: null }; }),
    switchOff: vi.fn(async () => ({ state: "off" as const, onSince: null, reads: 2, lastReadAt: LAST_READ }))
  };
  // Spent: the per-address and per-account budgets refuse every admission.
  const admit = vi.fn(async (_operation: string, _scope: string, _source: unknown) => {
    if (options.spent === true) throw new AuthFlowError("MFA_RATE_LIMITED");
    return { retentionKey: "k", challengeCapacity: 1, challengesPerScope: 1 };
  });
  const replyReading: ReplyReadingApplication = { offered, repository, sessions: { admit } };
  const app = buildApi({ application: {} as never, sessions: testSessionApplication([httpIdentity]), allowedOrigin: TEST_APP_ORIGIN, replyReading });
  const headers = (csrf = true) => testSessionHeaders(httpIdentity, csrf);
  const get = () => app.inject({ method: "GET", url: "/v1/account/reply-reading", remoteAddress: "192.0.2.91", headers: headers() });
  const post = (path: "on" | "off", payload: unknown, csrf = true) => app.inject({ method: "POST", url: `/v1/account/reply-reading/${path}`,
    remoteAddress: "192.0.2.91", headers: headers(csrf), payload: payload as never });
  return { app, repository, admit, httpIdentity, get, post };
}

describe("Help us fix problems: the person's own switch", () => {
  it("while offered: reads, turns on with the written yes and off, for the session's own account, never cached", async () => {
    const here = world(true);
    try {
      const read = await here.get();
      expect(read.statusCode).toBe(200);
      expect(read.headers["cache-control"]).toBe("no-store");
      expect(ReplyReadingStateSchema.parse(read.json())).toEqual({ offered: true, state: "on", on_since: ON_SINCE, reads: 2, last_read_at: LAST_READ });
      const own = { userId: here.httpIdentity.authenticated.userId, sessionId: here.httpIdentity.authenticated.session.session_id,
        tokenHash: here.httpIdentity.authenticated.tokenHash };
      expect(here.repository.read).toHaveBeenCalledWith(own);
      const on = await here.post("on", { allow_reading: true });
      expect(on.statusCode).toBe(200);
      expect(on.json()).toEqual({ offered: true, state: "on", on_since: ON_SINCE, reads: 0, last_read_at: null });
      expect(here.repository.switchOn).toHaveBeenCalledWith(own, true, expect.anything());
      const off = await here.post("off", {});
      expect(off.json()).toEqual({ offered: true, state: "off", on_since: null, reads: 2, last_read_at: LAST_READ });
      expect(here.repository.switchOff).toHaveBeenCalledWith(own, expect.anything());
      // Only "on" asks the account-security budget; "off" never does.
      expect(here.admit.mock.calls.map(([operation]) => operation)).toEqual(["REPLY_READING_SWITCH"]);
    } finally { await here.app.close(); }
  });

  it("turns on only with the person's own written yes: no body, false, another account named or any other field is refused, and nothing is written", async () => {
    const here = world(true);
    try {
      for (const payload of [{}, { allow_reading: false }, { allow_reading: "true" }, { allow_reading: true, user_id: "someone-else" }]) {
        const refused = await here.post("on", payload);
        expect(refused.statusCode, JSON.stringify(payload)).toBe(400);
      }
      expect((await here.post("off", { user_id: "someone-else" })).statusCode).toBe(400);
      expect(here.repository.switchOn).not.toHaveBeenCalled();
      expect(here.repository.switchOff).not.toHaveBeenCalled();
    } finally { await here.app.close(); }
  });

  it("needs a signed-in session, and the CSRF pair for each change", async () => {
    const here = world(true);
    try {
      expect((await here.post("on", { allow_reading: true }, false)).statusCode).toBe(403);
      expect((await here.post("off", {}, false)).statusCode).toBe(403);
      const anonymous = await here.app.inject({ method: "GET", url: "/v1/account/reply-reading", remoteAddress: "192.0.2.92", headers: { origin: TEST_APP_ORIGIN } });
      expect(anonymous.statusCode).toBe(401);
      const anonymousOn = await here.app.inject({ method: "POST", url: "/v1/account/reply-reading/on", remoteAddress: "192.0.2.92", headers: { origin: TEST_APP_ORIGIN },
        payload: { allow_reading: true } });
      expect(anonymousOn.statusCode).toBe(401);
      expect(here.repository.switchOn).not.toHaveBeenCalled();
      expect(here.repository.read).not.toHaveBeenCalled();
    } finally { await here.app.close(); }
  });

  it("while not offered and the person's switch is off: GET says only that, and on is refused", async () => {
    const here = world(false, undefined, { stored: "off" });
    try {
      const read = await here.get();
      expect(read.statusCode).toBe(200);
      expect(read.json()).toEqual({ offered: false });
      const on = await here.post("on", { allow_reading: true });
      expect(on.statusCode).toBe(409);
      expect(here.repository.switchOn).not.toHaveBeenCalled();
    } finally { await here.app.close(); }
  });

  it("while not offered and an earlier yes is still on: GET says so and since when, without the count, so it can be taken back; on stays refused; off works", async () => {
    const here = world(false);
    try {
      const read = await here.get();
      expect(read.statusCode).toBe(200);
      expect(ReplyReadingStateSchema.parse(read.json())).toEqual({ offered: false, on_since: ON_SINCE });
      const on = await here.post("on", { allow_reading: true });
      expect(on.statusCode).toBe(409);
      expect(on.json().error).toBe("REPLY_READING_NOT_OFFERED");
      expect(here.repository.switchOn).not.toHaveBeenCalled();
      const off = await here.post("off", {});
      expect(off.statusCode).toBe(200);
      expect(off.json()).toEqual({ offered: false });
      expect(here.repository.switchOff).toHaveBeenCalledTimes(1);
    } finally { await here.app.close(); }
  });

  it("off works with every rate budget spent, on does not; off still needs the CSRF pair", async () => {
    for (const offered of [true, false]) {
      const here = world(offered, undefined, { spent: true });
      try {
        const off = await here.post("off", {});
        expect(off.statusCode, String(offered)).toBe(200);
        expect(here.repository.switchOff).toHaveBeenCalledTimes(1);
        expect((await here.post("off", {}, false)).statusCode).toBe(403);
        if (offered) {
          const on = await here.post("on", { allow_reading: true });
          expect(on.statusCode).toBe(429);
          expect(here.repository.switchOn).not.toHaveBeenCalled();
        }
        expect(here.admit.mock.calls.every(([operation]) => operation === "REPLY_READING_SWITCH")).toBe(true);
        expect(here.admit).toHaveBeenCalledTimes(offered ? 1 : 0);
      } finally { await here.app.close(); }
    }
  });

  it("the database's own refusal of an on reads as not offered; its session refusal stays the API's generic one", async () => {
    const refused = world(true, "REPLY_READING_NOT_OFFERED");
    try {
      const on = await refused.post("on", { allow_reading: true });
      expect(on.statusCode).toBe(409);
      expect(on.json().error).toBe("REPLY_READING_NOT_OFFERED");
    } finally { await refused.app.close(); }
    const stale = world(true, "CONSUMER_SECURITY_INVALID");
    try {
      const on = await stale.post("on", { allow_reading: true });
      expect(on.statusCode).toBe(401);
      expect(on.json().error).toBe("AUTH_CREDENTIALS_INVALID");
    } finally { await stale.app.close(); }
  });

  it("is absent until composed (503), and the server's setting is off unless set to true", async () => {
    const httpIdentity = testHttpIdentity("reply-reading-absent");
    const app = buildApi({ application: {} as never, sessions: testSessionApplication([httpIdentity]), allowedOrigin: TEST_APP_ORIGIN });
    try {
      const read = await app.inject({ method: "GET", url: "/v1/account/reply-reading", remoteAddress: "192.0.2.93", headers: testSessionHeaders(httpIdentity, true) });
      expect(read.statusCode).toBe(503);
    } finally { await app.close(); }
    expect(parseApiEnvironment(validApiEnvironmentFixture()).IMPROVE_READING_OFFERED).toBe("false");
    expect(parseApiEnvironment({ ...validApiEnvironmentFixture(), IMPROVE_READING_OFFERED: "true" }).IMPROVE_READING_OFFERED).toBe("true");
    expect(() => parseApiEnvironment({ ...validApiEnvironmentFixture(), IMPROVE_READING_OFFERED: "yes" })).toThrow();
    for (const route of ["GET /v1/account/reply-reading", "POST /v1/account/reply-reading/on", "POST /v1/account/reply-reading/off"]) {
      expect(contractInventory.routes).toContain(route);
    }
  });

  it("the composition root reads the setting for both sides from the environment", async () => {
    const { readFile } = await import("node:fs/promises");
    const main = await readFile(new URL("../../apps/api/src/main.ts", import.meta.url), "utf8");
    expect(main.match(/offered: environment\.IMPROVE_READING_OFFERED === "true"/gu)).toHaveLength(2);
  });
});
