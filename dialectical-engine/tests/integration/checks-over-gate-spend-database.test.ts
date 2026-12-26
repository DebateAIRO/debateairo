// tests/integration/checks-over-gate-spend-database.test.ts
// What the two checks before Start cost the site, on a site with the gates: pressed on the site's own Next, the real checks over stand-in gates, the
// site's own writers on the API's production logins, over real PostgreSQL. A call the site pays is one row, seen once by the site's own day (which
// its ceiling reads) and once by the Owner's cost page, under the check that made it; the person's month takes only what it took before. Data is made up.
import { createHash, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  PostgresCostReadoutReader, PostgresModelSpendStore, costEnvelopeDay, linkBeforeStartCalls, recordAskClarifyCharge, recordLanguageCheckSpend,
  recordQuestionCheckSpend, type AskClarifyChargeEntry, type LanguageCheckSpendEntry
} from "@debateai/budget";
import { crossAccountPool, migrate, type Pool } from "@debateai/db";
import { createCheckCharges } from "../../apps/api/src/check-charge.js";
import { createBeforeStartLinks } from "../../apps/api/src/start-step/before-start.js";
import { beforeStartServer, type BeforeStartServer } from "../support/before-start-server.js";
import { TWO_LANGUAGES, checksOverGate, type CheckCall, type Says } from "../support/checks-over-gate.js";
import { TEST_APP_ORIGIN, persistLiveSession, testHttpIdentity, type TestHttpIdentity } from "../support/httpSession.js";
import { apiTestPools, runnerPoolOrSuperuser, type ApiTestPools } from "../support/rls-logins.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let pools: ApiTestPools;
let runner: Pool;
let server: BeforeStartServer | null = null;

async function person(): Promise<TestHttpIdentity> {
  const identity = testHttpIdentity(`checks-over-gate-${randomUUID()}`);
  const { userId, ownerRef } = identity.authenticated;
  await database.pool.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,password_hash,pseudonym,owner_ref,state,adult_affirmed_at)
    VALUES ($1,$2,'{}','{}','fixture-password',$3,$4,'active',now())`, [userId, createHash("sha256").update(userId).digest(), `checks-${userId}`, ownerRef]);
  await persistLiveSession(database.pool, identity);
  return identity;
}
/** The two checks as main.ts wires them: each records on its own site of the system login. */
const checksOf = (says: (call: CheckCall, nth: number) => Says) => checksOverGate({ says, record: (check, entry) => check === "QUESTION"
  ? recordQuestionCheckSpend(crossAccountPool(pools.runtime, "X31"), entry)
  : recordLanguageCheckSpend(crossAccountPool(pools.runtime, "X30"), entry as LanguageCheckSpendEntry) });
async function site(who: TestHttpIdentity, checks: Awaited<ReturnType<typeof checksOf>>) {
  const beforeStart = createBeforeStartLinks({ give: (input) => linkBeforeStartCalls(pools.runtime, input),
    giveLate: (input) => linkBeforeStartCalls(crossAccountPool(pools.runtime, "X32"), input), report: () => undefined });
  const record = (entry: AskClarifyChargeEntry) => recordAskClarifyCharge(crossAccountPool(pools.runtime, "X32"), entry);
  server = await beforeStartServer({ identities: [who], checks: { ...checks, charges: createCheckCharges({ record, making: beforeStart.making, clock: () => new Date(), report: () => undefined }) },
    money: { record: async () => undefined, beforeStart } });
  const fetchHere = server.fetchAs(who);
  return { next: async (line: string): Promise<string> => {
    const answer = await fetchHere("http://127.0.0.1/v1/asks/paths/check", { method: "POST", headers: { "content-type": "application/json", origin: TEST_APP_ORIGIN },
      body: JSON.stringify({ question_line: line, reading_level: "plain", site_language: "ro", before_start_id: randomUUID() }) });
    expect(answer.status).toBe(200);
    return answer.text();
  } };
}
type Count = Readonly<{ calls: number; micros: number }>;
/** The site's day as its ceiling reads it; what the Owner's page shows, whole and for each of the two checks; and the person's month. */
async function books(who: TestHttpIdentity): Promise<Readonly<{ rows: number; day: number; shown: number; question: Count; language: Count; month: number }>> {
  const today = costEnvelopeDay(new Date());
  const page = await new PostgresCostReadoutReader(database.pool).readDays({ from: today, to: today });
  const store = new PostgresModelSpendStore(runner);
  const step = (code: string): Count => {
    const line = page.steps.find((one) => one.code === code);
    return { calls: line?.charges ?? 0, micros: line?.chargeMicros ?? 0 };
  };
  return { rows: page.total.charges, day: await store.readDaySpentMicros(today), shown: page.total.chargeMicros, question: step("QUESTION_CHECK"), language: step("LANGUAGE_CHECK"),
    month: await store.readOwnerSpentMicros(who.authenticated.ownerRef, new Date(Date.now() - 86_400_000), new Date(Date.now() + 60_000)) };
}
/** What one press on Next added to each book. */
async function pressed(says: (call: CheckCall, nth: number) => Says) {
  const who = await person();
  const checks = await checksOf(says);
  const here = await site(who, checks);
  const before = await books(who);
  const answer = await here.next(TWO_LANGUAGES);
  /** What was added once `rows` calls are written: a call's cost is written beside the answer, not before it. Read a moment later, so one too many shows. */
  const added = async (rows: number) => {
    await expect.poll(async () => (await books(who)).rows - before.rows, { timeout: 30_000 }).toBeGreaterThanOrEqual(rows);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const after = await books(who);
    expect(after.rows - before.rows).toBe(rows);
    const less = (now: Count, then: Count): Count => ({ calls: now.calls - then.calls, micros: now.micros - then.micros });
    return { day: after.day - before.day, shown: after.shown - before.shown, question: less(after.question, before.question), language: less(after.language, before.language), month: after.month };
  };
  return { answer, checks, added };
}

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  pools = await apiTestPools(database, import.meta.url);
  runner = await runnerPoolOrSuperuser(database);
}, 600_000);
afterEach(async () => { await server?.close(); server = null; });
afterAll(async () => { await database?.stop(); });

describe("the two checks before Start, on a site with the gates", () => {
  const NONE: Count = { calls: 0, micros: 0 };

  it("a question that is refused: both calls are the site's, once in its day and once on the Owner's page, each under its own check", async () => {
    const one = await pressed(({ check }) => (check === "QUESTION" ? "REFUSE" : "PASS"));
    expect(one.answer).not.toContain("check_ref");
    expect(one.checks.calls.map((call) => call.check).sort()).toEqual(["LANGUAGE", "QUESTION"]);
    const added = await one.added(2);
    expect([added.question.calls, added.language.calls]).toEqual([1, 1]);
    expect(added.question.micros).toBeGreaterThan(0);
    expect(added.language.micros).toBeGreaterThan(0);
    expect([added.day, added.shown]).toEqual([added.question.micros + added.language.micros, added.question.micros + added.language.micros]);
    expect(added.month).toBe(0);
    expect(one.checks.reports).toEqual([]);
  }, 300_000);

  it("a question that passes: both are the person's, and the site's own part stays as it was", async () => {
    const one = await pressed(() => "PASS");
    expect(one.answer).toContain("check_ref");
    const added = await one.added(2);
    expect([added.question, added.language]).toEqual([NONE, NONE]);
    expect(added.month).toBeGreaterThan(0);
    expect([added.day, added.shown]).toEqual([added.month, added.month]);
  }, 300_000);

  it("no AI could check it: every paid try is the site's; a call the gates refused is nobody's", async () => {
    const unread = await pressed(({ check }) => (check === "QUESTION" ? "NOT_JSON" : "PASS"));
    const added = await unread.added(3);
    expect([added.question.calls, added.language.calls, added.month]).toEqual([2, 1, 0]);
    expect(added.day).toBe(added.question.micros + added.language.micros);
    await server?.close();
    server = null;
    const halted = await (await pressed(() => "HALTED")).added(0);
    expect(halted).toEqual({ day: 0, shown: 0, question: NONE, language: NONE, month: 0 });
  }, 300_000);

  it("the language check's answer that comes too late is the site's when it comes, and never the person's", async () => {
    const one = await pressed(({ check }) => (check === "LANGUAGE" ? "LATE" : "PASS"));
    const before = await one.added(1);
    expect([before.language, before.question]).toEqual([NONE, NONE]);
    await one.checks.lateAnswersCome();
    const after = await one.added(2);
    expect(after.language.calls).toBe(1);
    expect([after.month, after.day - before.day]).toEqual([before.month, after.language.micros]);
  }, 300_000);
});
