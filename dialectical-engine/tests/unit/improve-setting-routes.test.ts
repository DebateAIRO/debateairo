// tests/unit/improve-setting-routes.test.ts
// Settings' "Help us improve" over HTTP (migration 0235), on a fake repository: the signed-in person's own switch only (the session's
// account, never one named in the body); while the server does not offer the reading, GET answers `{ offered: false }` without asking
// the database, and "on" answers 409 IMPROVE_SETTING_NOT_OFFERED; "on" passes the account-security budget; "off" always works, with
// the budgets spent too; every change needs the CSRF pair; nothing is cached. The server's setting defaults to off. Data is made up.
import { describe, expect, it, vi } from "vitest";
import { ImproveSettingSchema, contractInventory } from "@debateai/contract";
import { buildApi } from "@debateai/api";
import { parseApiEnvironment } from "@debateai/register";
import type { ImproveSettingApplication } from "../../apps/api/src/improve-setting.js";
import { AuthFlowError } from "../../apps/api/src/registration.js";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";
import { validApiEnvironmentFixture } from "../support/apiEnvironmentFixture.js";

const OFF_SINCE = "2026-12-08T03:00:00.000Z";

function world(offered: boolean, refuse?: string, options: Readonly<{ stored?: "on" | "off"; spent?: boolean; shown?: boolean }> = {}) {
  const httpIdentity = testHttpIdentity(`improve-setting-${String(offered)}`);
  const stored = options.stored ?? "on";
  const shown = options.shown ?? true;
  const repository = {
    read: vi.fn(async () => ({ state: stored, offSince: stored === "off" ? OFF_SINCE : null, shown })),
    turnOn: vi.fn(async () => { if (refuse !== undefined) throw new Error(refuse); return { state: "on" as const, offSince: null, shown: true }; }),
    turnOff: vi.fn(async () => ({ state: "off" as const, offSince: OFF_SINCE, shown: true }))
  };
  // Spent: the per-address and per-account budgets refuse every admission.
  const admit = vi.fn(async (_operation: string, _scope: string, _source: unknown) => {
    if (options.spent === true) throw new AuthFlowError("MFA_RATE_LIMITED");
    return { retentionKey: "k", challengeCapacity: 1, challengesPerScope: 1 };
  });
  const improveSetting: ImproveSettingApplication = { offered, repository, sessions: { admit } };
  const app = buildApi({ application: {} as never, sessions: testSessionApplication([httpIdentity]), allowedOrigin: TEST_APP_ORIGIN, improveSetting });
  const headers = (csrf = true) => testSessionHeaders(httpIdentity, csrf);
  const get = () => app.inject({ method: "GET", url: "/v1/account/help-improve", remoteAddress: "192.0.2.91", headers: headers() });
  const post = (path: "on" | "off", payload: unknown, csrf = true) => app.inject({ method: "POST", url: `/v1/account/help-improve/${path}`,
    remoteAddress: "192.0.2.91", headers: headers(csrf), payload: payload as never });
  return { app, repository, admit, httpIdentity, get, post };
}

describe("Help us improve: the person's own switch", () => {
  it("while offered: reads, turns off and back on, for the session's own account, never cached", async () => {
    const here = world(true);
    try {
      const read = await here.get();
      expect(read.statusCode).toBe(200);
      expect(read.headers["cache-control"]).toBe("no-store");
      expect(ImproveSettingSchema.parse(read.json())).toEqual({ offered: true, shown: true, state: "on", off_since: null });
      const own = { userId: here.httpIdentity.authenticated.userId, sessionId: here.httpIdentity.authenticated.session.session_id,
        tokenHash: here.httpIdentity.authenticated.tokenHash };
      expect(here.repository.read).toHaveBeenCalledWith(own);
      const off = await here.post("off", {});
      expect(off.statusCode).toBe(200);
      expect(off.json()).toEqual({ offered: true, shown: true, state: "off", off_since: OFF_SINCE });
      expect(here.repository.turnOff).toHaveBeenCalledWith(own, expect.anything());
      const on = await here.post("on", {});
      expect(on.json()).toEqual({ offered: true, shown: true, state: "on", off_since: null });
      expect(here.repository.turnOn).toHaveBeenCalledWith(own, true, expect.anything());
      // Only "on" asks the account-security budget; "off" never does.
      expect(here.admit.mock.calls.map(([operation]) => operation)).toEqual(["IMPROVE_SETTING_ON"]);
    } finally { await here.app.close(); }
  });

  it("says whether Settings shows it, as the database answers", async () => {
    const here = world(true, undefined, { shown: false });
    try {
      expect((await here.get()).json()).toEqual({ offered: true, shown: false, state: "on", off_since: null });
    } finally { await here.app.close(); }
  });

  it("takes an empty body only: another account named or any other field is refused, and nothing is written", async () => {
    const here = world(true);
    try {
      for (const payload of [{ user_id: "someone-else" }, { allow_reading: true }, { state: "off" }]) {
        expect((await here.post("on", payload)).statusCode, JSON.stringify(payload)).toBe(400);
        expect((await here.post("off", payload)).statusCode, JSON.stringify(payload)).toBe(400);
      }
      expect(here.repository.turnOn).not.toHaveBeenCalled();
      expect(here.repository.turnOff).not.toHaveBeenCalled();
    } finally { await here.app.close(); }
  });

  it("needs a signed-in session, and the CSRF pair for each change", async () => {
    const here = world(true);
    try {
      expect((await here.post("on", {}, false)).statusCode).toBe(403);
      expect((await here.post("off", {}, false)).statusCode).toBe(403);
      const anonymous = await here.app.inject({ method: "GET", url: "/v1/account/help-improve", remoteAddress: "192.0.2.92", headers: { origin: TEST_APP_ORIGIN } });
      expect(anonymous.statusCode).toBe(401);
      const anonymousOff = await here.app.inject({ method: "POST", url: "/v1/account/help-improve/off", remoteAddress: "192.0.2.92", headers: { origin: TEST_APP_ORIGIN },
        payload: {} });
      expect(anonymousOff.statusCode).toBe(401);
      expect(here.repository.turnOff).not.toHaveBeenCalled();
      expect(here.repository.read).not.toHaveBeenCalled();
    } finally { await here.app.close(); }
  });

  it("while not offered: GET says only that, without asking the database; on is refused; off still works", async () => {
    for (const stored of ["on", "off"] as const) {
      const here = world(false, undefined, { stored });
      try {
        const read = await here.get();
        expect(read.statusCode).toBe(200);
        expect(read.json()).toEqual({ offered: false });
        expect(here.repository.read).not.toHaveBeenCalled();
        const on = await here.post("on", {});
        expect(on.statusCode).toBe(409);
        expect(on.json().error).toBe("IMPROVE_SETTING_NOT_OFFERED");
        expect(here.repository.turnOn).not.toHaveBeenCalled();
        const off = await here.post("off", {});
        expect(off.statusCode).toBe(200);
        expect(off.json()).toEqual({ offered: false });
        expect(here.repository.turnOff).toHaveBeenCalledTimes(1);
      } finally { await here.app.close(); }
    }
  });

  it("off works with every rate budget spent, on does not; off still needs the CSRF pair", async () => {
    for (const offered of [true, false]) {
      const here = world(offered, undefined, { spent: true });
      try {
        const off = await here.post("off", {});
        expect(off.statusCode, String(offered)).toBe(200);
        expect(here.repository.turnOff).toHaveBeenCalledTimes(1);
        expect((await here.post("off", {}, false)).statusCode).toBe(403);
        if (offered) {
          const on = await here.post("on", {});
          expect(on.statusCode).toBe(429);
          expect(here.repository.turnOn).not.toHaveBeenCalled();
        }
        expect(here.admit.mock.calls.every(([operation]) => operation === "IMPROVE_SETTING_ON")).toBe(true);
        expect(here.admit).toHaveBeenCalledTimes(offered ? 1 : 0);
      } finally { await here.app.close(); }
    }
  });

  it("the database's own refusal of an on reads as not offered; its session refusal stays the API's generic one", async () => {
    const refused = world(true, "IMPROVE_SETTING_NOT_OFFERED");
    try {
      const on = await refused.post("on", {});
      expect(on.statusCode).toBe(409);
      expect(on.json().error).toBe("IMPROVE_SETTING_NOT_OFFERED");
    } finally { await refused.app.close(); }
    const stale = world(true, "CONSUMER_SECURITY_INVALID");
    try {
      const on = await stale.post("on", {});
      expect(on.statusCode).toBe(401);
      expect(on.json().error).toBe("AUTH_CREDENTIALS_INVALID");
    } finally { await stale.app.close(); }
  });

  it("is absent until composed (503), and the server's setting is off unless set to true", async () => {
    const httpIdentity = testHttpIdentity("improve-setting-absent");
    const app = buildApi({ application: {} as never, sessions: testSessionApplication([httpIdentity]), allowedOrigin: TEST_APP_ORIGIN });
    try {
      const read = await app.inject({ method: "GET", url: "/v1/account/help-improve", remoteAddress: "192.0.2.93", headers: testSessionHeaders(httpIdentity, true) });
      expect(read.statusCode).toBe(503);
    } finally { await app.close(); }
    expect(parseApiEnvironment(validApiEnvironmentFixture()).IMPROVE_READING_OFFERED).toBe("false");
    expect(parseApiEnvironment({ ...validApiEnvironmentFixture(), IMPROVE_READING_OFFERED: "true" }).IMPROVE_READING_OFFERED).toBe("true");
    expect(() => parseApiEnvironment({ ...validApiEnvironmentFixture(), IMPROVE_READING_OFFERED: "yes" })).toThrow();
    for (const route of ["GET /v1/account/help-improve", "POST /v1/account/help-improve/off", "POST /v1/account/help-improve/on"]) {
      expect(contractInventory.routes).toContain(route);
    }
  });

  it("the composition root reads the setting for the person's side, the reading and the AI problems page from the environment", async () => {
    const { readFile } = await import("node:fs/promises");
    const main = await readFile(new URL("../../apps/api/src/main.ts", import.meta.url), "utf8");
    // The person's side, the reading of one reply (0235) and the door to a failed task's content (0257).
    expect(main.match(/offered: environment\.IMPROVE_READING_OFFERED === "true"/gu)).toHaveLength(3);
    // The AI problems page, the stories and reports that did not finish behind the same door (0242), the debates and digs that did not
    // finish (0256) and the team alarms (0257).
    expect(main.match(/readingOffered: environment\.IMPROVE_READING_OFFERED === "true"/gu)).toHaveLength(4);
  });
});
