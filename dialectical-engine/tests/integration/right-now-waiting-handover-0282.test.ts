// tests/integration/right-now-waiting-handover-0282.test.ts
// The counts of each minute (0282) while work in line meets an upload (0279), on real PostgreSQL and the product's own logins. Two releases'
// applications share one database: r16 places a debate and a dig in line because their people have no quota left, r17 becomes current and
// its waker starts the same runs in the next month. Each release's own writer counts every minute it is current. The debate and the dig
// are one wait each, as old as they are, before the upload, after it and until they start, and so says the alarm email. People, debates
// and digs are made up; no AI is asked anything.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PersonWindow } from "@debateai/budget";
import type { AskRequest, Session } from "@debateai/contract";
import { EntitlementRepository, PostgresRightNowRepository, configureContentEncryption, contentCipherFor, migrate, type RightNowFacts } from "@debateai/db";
import { apiOperationalErrorDiagnostic as diagnosticOf } from "../../apps/api/src/index.js";
import { alarmFactsOf, alarmReadFrom, tenMinutesMail } from "../../apps/api/src/right-now-mail.js";
import { RightNowWriter, gateOfEveryRef, rightNowLineUpOf } from "../../apps/api/src/right-now-writer.js";
import { ContentCipher, FileRunContentKeyStore, FileUserDekStore, generateDek, loadKek } from "../../packages/crypto/src/index.js";
import { NEXT_MIDNIGHT, ROSTER, SEARCH, afternoonGates, at } from "../support/rightNowAfternoon.js";
import { inAccountRequest, provisionRlsLogins, seedLiveSession, type ApiTestPools, type RlsLogins } from "../support/rls-logins.js";
import { persistTerminalRun } from "../support/settledRun.js";
import { createEncryptedStoryRun, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";
import { waitingLineApi } from "../support/waitingLineApi.js";

// Built from pieces, so no line pairs a *_KEY name with a literal (gitleaks).
const [OLD, NEW] = [["r16", "0123456789ab"].join("-"), ["r17", "0123456789ab"].join("-")];
/** The month's credit in these cases, which each person's earlier debate used up. */
const MONTH = 100_000;
const FACTS = { facts: [], residualObjections: [], badges: [], conditionMarks: ["DEFECT"], reversalPoint: "none", buildsOnPrevious: { value: false, answerRef: null }, memoryDisclosure: null } as const;
const ASK: AskRequest = {
  question_line: "Would winter ridership fill the second pier?", risk_tier: "casual", tier_source: "ASKER", tier_provenance_ref: "asker-declaration:right-now",
  composition_budget_tier: "low", depth_params: { depth: 1, depthMode: "adaptive", scrutiny: "standard", answerLength: "standard" },
  decision_scope: "right-now hand-over test", as_of: "2026-10-22T00:00:00.000Z", steering_presets: [], plan_tier: "free", steering_annotations: []
};

let database: TestDatabase, logins: RlsLogins | undefined, pools: ApiTestPools, secretRoot: string, runKeys: FileRunContentKeyStore, userDeks: FileUserDekStore;
let now = at("10:00");
/** Whether the clock is still in the month every person here has used up; else in the next one, which begins now. */
let monthSpent = true;
const users = new Map<string, string>(), tokens = new Map<string, string>();

async function seeded(statements: ReadonlyArray<readonly [string, readonly unknown[]]>): Promise<void> {
  const seed = await database.pool.connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    for (const [sql, values] of statements) await seed.query(sql, [...values]);
    await seed.query("COMMIT");
  } catch (error) { await seed.query("ROLLBACK"); throw error; } finally { seed.release(); }
}
/** A person who used the whole month on one earlier debate. */
async function account(): Promise<StoryEncryptedOwner> {
  const [userId, ownerRef, sessionId] = [randomUUID(), randomUUID(), randomUUID()], token = () => `sha256:${randomBytes(32).toString("hex")}`;
  await database.pool.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,phone_ciphertext,password_hash,pseudonym,audit_token,owner_ref,state,adult_affirmed_at,created_at)
    VALUES ($1,$2,'{}'::jsonb,'{}'::jsonb,NULL,'test-password-hash',$3,$4,$5,'active',$6,$6)`, [userId, randomBytes(32), `name-${userId.slice(0, 8)}`, randomUUID(), ownerRef, new Date(now.getTime() - 86_400_000)]);
  await database.pool.query(`INSERT INTO identity.session(session_id,user_id,token_hash,csrf_token_hash,binding_context,created_at,last_seen_at,idle_expires_at,absolute_expires_at,last_mfa_at)
    VALUES ($1,$2,$3,$4,'{}'::jsonb,now(),now(),now()+interval '1 hour',now()+interval '2 hours',now())`, [sessionId, userId, token(), token()]);
  await userDeks.store(userId, generateDek());
  users.set(ownerRef, userId);
  tokens.set(ownerRef, await seedLiveSession(database.pool, userId));
  const owner = Object.freeze({ userId, ownerRef, sessionId, secretRoot, runKeys });
  const entitlements = new EntitlementRepository(database.pool), earlier = await createEncryptedStoryRun(database.pool, owner, "An earlier debate?");
  const { planId, eventId } = await entitlements.current(ownerRef, now), client = await database.pool.connect();
  try { await entitlements.recordRunChargeScope(client, { runId: earlier, ownerRef, planId, entitlementEventId: eventId, admittedAt: now }); } finally { client.release(); }
  await seeded([[`INSERT INTO ledger.model_spend (spend_id,spend_source,run_id,provider_ref,charged_on,charge_micros,input_tokens,output_tokens,recorded_at)
    VALUES ($1,'RUN',$2,'provider-1',$3::date,$4,1,1,$3)`, [randomUUID(), earlier, now, MONTH]]]);
  return owner;
}
const month = (): readonly PersonWindow[] => [Object.freeze({ scope: "PERSON_MONTH" as const, limitMicros: MONTH,
  periodStart: monthSpent ? new Date(now.getTime() - 86_400_000) : now, resetsAt: new Date(now.getTime() + 86_400_000), closeBasisPoints: 9_500, finishBasisPoints: 11_500 })];
const api = (release: string) => waitingLineApi(pools, { release, now: () => now, month });
/** The person presses Start and is placed in line: on a new debate, or on a dig of `parent`. */
async function pressed(release: string, who: StoryEncryptedOwner, parent?: string): Promise<string> {
  const dig = parent === undefined ? {} : { parent: { run_ref: parent, places: ["path:b1"], mode: "quick",
    picks: [{ kind: "OWN_VIEW", suggestion_id: null, place: "path:b1", text: "Storms close it for days." }] } };
  const session = { asker_id: `owner:${who.ownerRef}`, session_id: who.sessionId, caller_scope: "ASKER", ownership_provenance: "server_session", provisional_identity_model: false };
  const accepted = await inAccountRequest(tokens.get(who.ownerRef)!, () => api(release).submit({ ...ASK, ...dig } as AskRequest, session as unknown as Session,
    { kind: "server", userId: who.userId, ownerRef: who.ownerRef }, undefined, undefined));
  expect(accepted.status).toBe("WAITING");
  return accepted.run_ref;
}
const switchTo = async (release: string, from: string | null): Promise<void> => {
  const staged = (await database.pool.query<{ state: string | null }>("SELECT (SELECT state FROM core.read_release_state($1)) AS state", [release])).rows[0]!.state;
  if (staged !== "STAGED") await database.pool.query("SELECT core.record_release_event($1,'STAGED','test',NULL)", [release]);
  await database.pool.query("SELECT core.record_release_switch($1,$2,now(),'test',NULL)", [release, from]);
};

const lineUp = rightNowLineUpOf(afternoonGates(() => now), { free: ROSTER, premium: ROSTER });
const repository = () => new PostgresRightNowRepository(pools.runtime);
const measured = async (minute: Date) => (await repository().measure(minute, gateOfEveryRef(), SEARCH, minute, 5000)).waiting;
/**
 * One release's own writer. No reason of the line says yet that a wait is for AIs, which is all the alarm email counts, so the waits of these
 * people are handed to it as such, exactly as the database measured them.
 */
const writerOf = (release: string) => new RightNowWriter({
  repository: repository(), gates: afternoonGates(() => now), gateOfRef: gateOfEveryRef(), releaseKey: release, places: 16, lineUp, diagnosticOf, clock: () => now, askAgainMs: 0,
  waitingForAis: async (minute) => {
    const found = (await measured(minute)).find((row) => row.reason === "PERSON");
    if (found === undefined) return { debates: 0, digs: 0, people: 0, oldest_seconds: null };
    const { reason: _reason, ...row } = found;
    return row;
  }
});
/** Goes to `clock`, lets the current release look at its line and count the minute, and gives back what the database keeps of it. */
async function minuteAt(clock: string, release: string, writer: RightNowWriter): Promise<RightNowFacts> {
  now = at(clock);
  await api(release).wakeWaitingRuns();
  expect(await writer.pass()).toBe("WRITTEN");
  return repository().read(now, alarmReadFrom(now));
}

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  secretRoot = await mkdtemp(join(tmpdir(), "debateai-right-now-handover-"));
  userDeks = new FileUserDekStore(secretRoot, loadKek(generateDek()));
  runKeys = new FileRunContentKeyStore(secretRoot, userDeks, async (candidate) => {
    const userId = users.get(candidate);
    if (userId === undefined) throw new Error("OWNER_REF_UNRESOLVED");
    return userId;
  });
  configureContentEncryption(database.pool, new ContentCipher(runKeys));
  logins = await provisionRlsLogins(database);
  pools = logins.apiPools();
  for (const pool of new Set(Object.values(pools))) if (contentCipherFor(pool) === undefined) configureContentEncryption(pool, contentCipherFor(database.pool)!);
  for (const release of [OLD, NEW]) await database.pool.query("SELECT core.record_release_event($1,'STAGED','test',NULL)", [release]);
  await switchTo(OLD, null);
}, 600_000);
afterAll(async () => {
  await logins?.end();
  await database?.stop();
  if (secretRoot !== undefined) await rm(secretRoot, { recursive: true, force: true });
});

describe("0282: a wait that meets an upload", () => {
  it("is one wait with its own beginning, before the upload, after it and until it starts on the same run", async () => {
    const [ed, cy] = [await account(), await account()];
    const parent = await createEncryptedStoryRun(database.pool, cy, "Should Harbour Town build a second ferry pier?");
    await persistTerminalRun({ pool: database.pool, runId: parent, fixtureKey: randomUUID(), factBundle: FACTS });
    let writer = writerOf(OLD);
    expect((await minuteAt("10:00", OLD, writer)).waiting.filter((row) => row.debates + row.digs > 0)).toEqual([]);
    now = at("10:01");
    const debate = await pressed(OLD, ed), dig = await pressed(OLD, cy, parent);
    const counted: unknown[] = [];
    for (let minute = 2; minute <= 15; minute += 1) {
      const release = minute < 6 ? OLD : NEW, clock = `10:${String(minute).padStart(2, "0")}`;
      if (minute === 6) { await switchTo(NEW, OLD); writer = writerOf(NEW); }
      const facts = await minuteAt(clock, release, writer);
      counted.push([(await database.pool.query("SELECT release_key FROM core.right_now_minute WHERE minute=$1", [now])).rows[0].release_key, facts.waiting.filter((row) => row.reason === "AIS").map(({ debates, digs, people, oldest_seconds }) => [debates, digs, people, oldest_seconds])]);
    }
    expect(counted).toEqual(Array.from({ length: 14 }, (_, index) => [index < 4 ? OLD : NEW, [[1, 1, 2, (index + 1) * 60]]]));
    // The email of 10:15: the wait began at 10:01 and the line in the first minute counted after that; the upload began neither again.
    const facts = alarmFactsOf(await repository().read(now, alarmReadFrom(now)), lineUp, now, NEXT_MIDNIGHT);
    expect([facts.waiting, facts.lineSince, facts.mostWaiting, facts.trend, facts.lastUpload]).toEqual([{ debates: 1, digs: 1, people: 2, oldestMinutes: 14 }, at("10:02"), 2, "STEADY", at("10:06")]);
    expect(facts.changes.filter(({ kind }) => kind === "LINE_STARTED" || kind === "LINE_EMPTY" || kind === "UPLOAD").map(({ kind, at: when }) => [kind, new Date(when).toISOString()]))
      .toEqual([["LINE_STARTED", at("10:02").toISOString()], ["UPLOAD", at("10:06").toISOString()]]);
    expect(JSON.stringify(tenMinutesMail(facts, "https://dezbatere.ro").blocks[0])).toContain("14 minutes");
    // The next month: the new release starts both on the same runs, and the wait ends once, for good.
    monthSpent = false;
    const said: string[] = [], spy = vi.spyOn(console, "info").mockImplementation((line: unknown) => { said.push(String(line)); });
    const after = await minuteAt("10:16", NEW, writer).finally(() => spy.mockRestore());
    expect(said.filter((line) => line.includes('"api.wait.handed_over"')).map((line) => (JSON.parse(line) as { runId: string }).runId).sort()).toEqual([debate, dig].sort());
    expect([await measured(now), after.waiting.filter((row) => row.debates + row.digs > 0), after.minute!.running]).toEqual([[], [], 2]);
    expect(alarmFactsOf(after, lineUp, now, NEXT_MIDNIGHT).changes.at(-1)!.kind).toBe("LINE_EMPTY");
    expect((await minuteAt("10:17", NEW, writer)).waiting.filter((row) => row.debates + row.digs > 0)).toEqual([]);
  }, 600_000);
  it("keeps its beginning when the upload is undone, and a debate asked again as a new run is no new wait", async () => {
    monthSpent = true;
    now = at("10:20");
    const ana = await account(), run = await pressed(NEW, ana), oldest = async (clock: string) => (await measured(at(clock))).map((row) => [row.reason, row.debates, row.oldest_seconds]);
    now = at("10:22");
    await switchTo(OLD, NEW);
    await api(OLD).wakeWaitingRuns();
    expect(await oldest("10:22")).toEqual([["PERSON", 1, 120]]);
    // The release that is current now has none of its AIs any more, so it asks the debate again as a new run when its turn comes.
    await seeded([["UPDATE core.run SET discovered_panel=(SELECT jsonb_agg(member || jsonb_build_object('model_id', 'gone:' || (member->>'model_id'))) FROM jsonb_array_elements(discovered_panel) AS member) WHERE run_id=$1", [run]]]);
    now = at("10:24");
    await api(OLD).wakeWaitingRuns();
    expect(await oldest("10:24")).toEqual([["PERSON", 1, 240]]);
    monthSpent = false;
    now = at("10:25");
    await expect(api(OLD).wakeWaitingRuns()).resolves.toMatchObject({ started: 1, failed: 0 });
    expect((await database.pool.query("SELECT count(*)::int AS renewed FROM core.run_supersession WHERE old_run_id=$1", [run])).rows[0].renewed).toBe(1);
    expect([await oldest("10:25"), await oldest("10:26")]).toEqual([[], []]);
  }, 600_000);
});
