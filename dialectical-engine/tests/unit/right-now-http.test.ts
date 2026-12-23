import { randomBytes, randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApi, type AskApplication } from "@debateai/api";
import { isAuthorityFault } from "../../apps/api/src/authority-fault.js";
import { rightNowLineUpOf } from "../../apps/api/src/right-now-writer.js";
import { apiOperationalErrorDiagnostic } from "../../apps/api/src/index.js";
import { SessionService } from "../../apps/api/src/sessions.js";
import { registerRightNowRoutes } from "../../apps/api/src/staff/right-now.js";
import { StaffAccessService, staffTokenHash } from "../../apps/api/src/staff/access.js";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";
import { DAY, NEXT_MIDNIGHT, ROSTER, afternoonFacts, afternoonGates, at } from "../support/rightNowAfternoon.js";

/**
 * The team opens "Right now" while something fails. A fault of the database, wherever in the request it falls, is a 503 the page tries
 * again after; 401 and 403 are for a session or a membership that is gone, because the page then takes itself away.
 */
const account = testHttpIdentity("right-now-http");
const application = { withContentLease: async (_id: string, use: () => unknown) => use(), events: async function* () {} } as unknown as AskApplication;
const token = randomBytes(32).toString("base64url"), csrf = randomBytes(32).toString("base64url");
const lineUp = rightNowLineUpOf(afternoonGates(() => at("14:10")), { free: ROSTER, premium: ROSTER });
const record = Object.freeze({
  context: Object.freeze({
    staffId: randomUUID(), userId: account.authenticated.userId, ordinarySessionId: account.authenticated.session.session_id, privilegeSessionId: randomUUID(),
    designation: "OWNER" as const, securityEpoch: 1, accountSecurityEpoch: 1, grantRevision: 1,
    capabilities: Object.freeze(["TEAM_READ", "TEAM_INVITE", "TEAM_GRANT", "TEAM_DISABLE", "EMERGENCY_DISABLE", "AUDIT_READ"] as const)
  }),
  csrfTokenHash: staffTokenHash(csrf)!, expiresAt: new Date(Date.now() + 600_000)
});

/** One read of `url`, and every question it asked the database, in order. `wrong.at` names the one that goes wrong, by its place. */
async function ask(url: string, wrong?: Readonly<{ at: number; error?: Error; says?: unknown }>) {
  const asked: string[] = [];
  const step = <T,>(name: string, answer: T) => async (): Promise<T> => {
    asked.push(name);
    if (wrong === undefined || asked.length !== wrong.at) return answer;
    if (wrong.error !== undefined) throw wrong.error;
    return wrong.says as T;
  };
  const real = { dependencies: { repository: { assertSessionCurrent: step("session", true) } } };
  const sessions = { ...testSessionApplication([account]), assertCurrent: (session: never, signal?: AbortSignal) => SessionService.prototype.assertCurrent.call(real, session, signal) };
  const access = new StaffAccessService({
    readAuthentication: step("staff", record), readCurrentContext: step("membership", record), authorize: step("capability", true),
    readActionProof: async () => null, readInvitationContext: async () => null, readOwnerPossessionContext: async () => null
  } as never, sessions as never);
  const server = buildApi({ application, sessions, allowedOrigin: TEST_APP_ORIGIN, staffPolicyVersion: 2, staffAccess: access,
    staff: { access, sessions, rightNow: { repository: { read: step("counts", afternoonFacts("14:10")) }, lineUp, diagnosticOf: apiOperationalErrorDiagnostic, clock: () => at("14:10") },
      publicationReviews: { list: async () => ({ items: [], order: "ASKED_AT_ASC" }) } } } as never);
  try {
    const base = testSessionHeaders(account);
    const answer = await server.inject({ method: "GET", url, headers: { ...base, cookie: `${base.cookie}; __Host-debateai-staff=${token}` } });
    return { status: answer.statusCode, body: answer.json() as Record<string, unknown>, asked };
  } finally { await server.close(); }
}
const RIGHT_NOW = "/v1/admin/right-now", REVIEWS = "/v1/admin/publication-reviews";
const secret = "a sentence that must stay inside";
const coded = (code: string) => Object.assign(new Error(secret), { code });
const FAULTS: readonly (readonly [string, Error])[] = [
  ["too many connections", coded("53300")], ["the connection cut", coded("ECONNRESET")], ["the database stopped", coded("57P01")],
  ["no place in the pool in time", new Error("timeout exceeded when trying to connect")], ["a function that is not there yet", coded("42883")],
  ["the time limit", coded("57014")], ["the check's own time limit", new Error("AUTHORITY_CHECK_UNAVAILABLE")]
];

let logged: string[] = [];
beforeEach(() => { logged = []; vi.spyOn(console, "error").mockImplementation((line: unknown) => { logged.push(String(line)); }); });
afterEach(() => { vi.restoreAllMocks(); });

describe("the read of the right-now page", () => {
  it("answers the page, and asks who is there before and after the counts", async () => {
    const { status, body, asked } = await ask(RIGHT_NOW);
    expect([status, body.as_of]).toEqual([200, at("14:10").toISOString()]);
    expect(asked.filter((step) => step === "counts")).toHaveLength(1);
    const place = asked.indexOf("counts");
    expect(asked.slice(0, place)).toEqual(expect.arrayContaining(["staff", "session", "membership"]));
    expect(asked.slice(place + 1)).toEqual(expect.arrayContaining(["session", "membership"]));
  });
  it.each(FAULTS)("never tells a fault as a refusal, wherever it falls: %s", async (_name, error) => {
    const { asked } = await ask(RIGHT_NOW);
    for (let place = 1; place <= asked.length; place += 1) {
      const { status, body } = await ask(RIGHT_NOW, { at: place, error });
      expect([place, asked[place - 1], status, body]).toEqual([place, asked[place - 1], 503, { error: "STAFF_UNAVAILABLE" }]);
    }
    expect(logged.join("\n")).toContain("api.right_now.read_failed");
    expect(logged.join("\n")).not.toContain(secret);
  });
  it("says 401 or 403 to a session or a membership that is gone, wherever that is found out", async () => {
    const { asked } = await ask(RIGHT_NOW);
    for (let place = 1; place <= asked.length; place += 1) {
      const name = asked[place - 1]!;
      const wrong = name === "counts" ? { at: place, error: Object.assign(new Error("STAFF_AUTHORITY_INVALID"), { code: "42501" }) }
        : { at: place, says: name === "session" || name === "capability" ? false : null };
      expect([401, 403], `${place} ${name}`).toContain((await ask(RIGHT_NOW, wrong)).status);
    }
    expect(logged).toEqual([]);
  });
  it("a database error that only sounds like the door's refusal is a fault", async () => {
    const counts = (await ask(RIGHT_NOW)).asked.indexOf("counts") + 1;
    const permission = Object.assign(new Error("permission denied for function read_right_now"), { code: "42501" });
    for (const error of [permission, new Error("STAFF_AUTHORITY_INVALID or not")]) expect((await ask(RIGHT_NOW, { at: counts, error })).status).toBe(503);
  });
  it("says when the limits start again from the day of the counts, also in the first minute after it", async () => {
    let handler: ((request: never, reply: never) => Promise<unknown>) | undefined;
    const late = new Date(NEXT_MIDNIGHT.getTime() + 30_000);
    registerRightNowRoutes((_method, _path, value) => { handler = value as never; }, () => ({ repository: { read: async () => afternoonFacts("23:59") }, lineUp, clock: () => late }) as never,
      () => ({ context: record.context, baseSession: account.authenticated }) as never);
    const page = await handler!({} as never, { header: () => undefined } as never) as { day: string; resets_at: string };
    expect([page.day, page.resets_at]).toEqual([DAY, NEXT_MIDNIGHT.toISOString()]);
  });
  it("another staff read answers a fault of its checks as it always did", async () => {
    const { status, asked } = await ask(REVIEWS);
    expect(status).toBe(200);
    const said = new Set<number>();
    for (let place = 1; place <= asked.length; place += 1) said.add((await ask(REVIEWS, { at: place, error: coded("53300") })).status);
    expect([...said].sort()).toEqual([401, 403]);
  });
});

describe("a refusal and a fault", () => {
  it("are told apart by what is underneath", () => {
    const refusal = (cause?: unknown): Error => new Error("STAFF_AUTHORITY_INVALID", cause === undefined ? undefined : { cause });
    expect(isAuthorityFault(new Error("SESSION_REQUIRED"))).toBe(false);
    expect(isAuthorityFault(refusal(new Error("SESSION_REQUIRED", { cause: refusal() })))).toBe(false);
    expect(isAuthorityFault(refusal(new Error("SESSION_REQUIRED", { cause: new Error("ECONNRESET") })))).toBe(true);
    expect(isAuthorityFault(refusal("text"))).toBe(true);
    expect(isAuthorityFault(null)).toBe(true);
    const round = refusal();
    round.cause = round;
    expect(isAuthorityFault(round)).toBe(true);
  });
});
