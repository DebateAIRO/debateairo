// tests/integration/waiting-alarms-handover.test.ts
// The alarms (0284) while work in line meets an upload (0279), on real PostgreSQL and the product's own logins. Two releases' applications
// share one database. r16 places a debate and a dig in line because the site's day is used up; r17 becomes current, the upload is undone, and
// r17 comes again and starts both on the same runs. Each is one wait from the moment its person pressed Start, so the team hears of ten
// minutes and of one hour once, whichever release looks. People, debates and digs are made up; no AI is asked anything.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { PersonWindow } from "@debateai/budget";
import type { AskRequest, Session } from "@debateai/contract";
import { EntitlementRepository, PostgresWorkAlarmRepository, RunWaitRepository, configureContentEncryption, contentCipherFor, migrate } from "@debateai/db";
import { WorkAlarms, waitingLineSources } from "../../apps/api/src/work-alarms.js";
import { ContentCipher, FileRunContentKeyStore, FileUserDekStore, generateDek, loadKek } from "../../packages/crypto/src/index.js";
import { inAccountRequest, provisionRlsLogins, seedLiveSession, type ApiTestPools, type RlsLogins } from "../support/rls-logins.js";
import { persistTerminalRun } from "../support/settledRun.js";
import { createEncryptedStoryRun, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";
import { waitingLineApi } from "../support/waitingLineApi.js";

// Built from pieces, so no line pairs a *_KEY name with a literal (gitleaks).
const [OLD, NEW] = [["r16", "0123456789ab"].join("-"), ["r17", "0123456789ab"].join("-")];
/** What each person's earlier debate used of the site's day. Their own month has room for it many times over. */
const USED = 100_000;
/** "10:01" of a day that is over. */
const at = (minute: number): Date => new Date(Date.parse("2026-12-16T08:00:00.000Z") + minute * 60_000);
const FACTS = { facts: [], residualObjections: [], badges: [], conditionMarks: ["DEFECT"], reversalPoint: "none", buildsOnPrevious: { value: false, answerRef: null }, memoryDisclosure: null } as const;
const ASK: AskRequest = {
  question_line: "Would winter ridership fill the second pier?", risk_tier: "casual", tier_source: "ASKER", tier_provenance_ref: "asker-declaration:alarms",
  composition_budget_tier: "low", depth_params: { depth: 1, depthMode: "adaptive", scrutiny: "standard", answerLength: "standard" },
  decision_scope: "alarms hand-over test", as_of: "2026-10-22T00:00:00.000Z", steering_presets: [], plan_tier: "free", steering_annotations: []
};

let database: TestDatabase, logins: RlsLogins | undefined, pools: ApiTestPools, secretRoot: string, runKeys: FileRunContentKeyStore, userDeks: FileUserDekStore;
let now = at(0);
/** Whether the site's own day is used up, so that it holds every new debate back. */
let siteFull = true;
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
/** A person with one earlier debate, which used some of the site's day. */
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
    VALUES ($1,'RUN',$2,'provider-1',$3::date,$4,1,1,$3)`, [randomUUID(), earlier, now, USED]]]);
  return owner;
}
const month = (): readonly PersonWindow[] => [Object.freeze({ scope: "PERSON_MONTH" as const, limitMicros: 100 * USED,
  periodStart: new Date(now.getTime() - 86_400_000), resetsAt: new Date(now.getTime() + 86_400_000), closeBasisPoints: 9_500, finishBasisPoints: 11_500 })];
const api = (release: string) => waitingLineApi(pools, { release, now: () => now, month }, { room: { dailyCeilingMicros: siteFull ? 1 : 100 * USED } });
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

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  secretRoot = await mkdtemp(join(tmpdir(), "debateai-alarms-handover-"));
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

it("counts a wait that meets an upload, an undone one and a second one as one wait from its own beginning", async () => {
  const [ed, cy] = [await account(), await account()];
  const parent = await createEncryptedStoryRun(database.pool, cy, "Should Harbour Town build a second ferry pier?");
  await persistTerminalRun({ pool: database.pool, runId: parent, fixtureKey: randomUUID(), factBundle: FACTS });
  now = at(1);
  const debate = await pressed(OLD, ed);
  now = at(3);
  const dig = await pressed(OLD, cy, parent);

  const said: unknown[] = [];
  const alarmsOf = (release: string) => {
    const rows = new PostgresWorkAlarmRepository(pools.runtime);
    return new WorkAlarms({ repository: rows, sources: [...waitingLineSources({ readLine: (moment) => rows.waitingLine(moment) })], clock: () => now,
      diagnosticOf: (error) => String(error), log: (line) => { throw new Error(line); },
      raise: (_alarm, facts) => { said.push([(now.getTime() - at(0).getTime()) / 60_000, release, facts?.code, facts?.level ?? "OVER", facts?.items ?? null, facts?.since ?? null, facts?.runId ?? null]); } });
  };
  const loops = new Map([OLD, NEW].map((release) => [release, alarmsOf(release)]));
  const switches = new Map<number, readonly [string, string]>([[6, [NEW, OLD]], [30, [OLD, NEW]], [40, [NEW, OLD]]]);
  let current = OLD;
  const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
  try {
    for (let minute = 4; minute <= 80; minute += 1) {
      now = at(minute);
      const change = switches.get(minute);
      if (change !== undefined) {
        await switchTo(...change);
        current = change[0];
        // The release that comes looks at each and writes its reason again: that begins no new wait.
        for (const run of [debate, dig]) await new RunWaitRepository(pools.runtime).recordReason(database.pool as never, run, { waitsFor: "SITE", personRecheckAt: null, at: now });
      }
      if (minute === 65) siteFull = false;
      await api(current).wakeWaitingRuns();
      await loops.get(current)!.pass();
    }
  } finally { info.mockRestore(); }

  const since = at(1).toISOString();
  expect(said).toEqual([
    [11, NEW, "DEBATES_HELD_BY_SITE", "TEN_MINUTES", 2, since, debate],
    [61, NEW, "DEBATES_HELD_BY_SITE", "ONE_HOUR", 2, since, debate],
    [74, NEW, "DEBATES_HELD_BY_SITE", "OVER", null, null, null]
  ]);
  expect((await database.pool.query("SELECT waiting_since, run_id, closed_at FROM core.work_alarm")).rows).toEqual([{ waiting_since: at(1), run_id: debate, closed_at: at(74) }]);
  // Both started on the runs that waited, in the minute the site had room again.
  expect((await database.pool.query("SELECT run_id, started_at FROM core.run_wait_start ORDER BY run_id")).rows)
    .toEqual([debate, dig].sort().map((run_id) => ({ run_id, started_at: at(65) })));
}, 600_000);
