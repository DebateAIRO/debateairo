// tests/integration/waiting-run-handover-0279.test.ts
// Migration 0279 on real PostgreSQL, on the product's own logins: a debate or a dig that waits in line while the site is uploaded starts in
// the new release on the SAME run. Two applications share one database, as two releases do beside each other: r16 places the work in line
// (its person has no quota left), r17 becomes current and its waker starts it once there is quota. Every table of the database that names the
// run is compared before and after, so whatever is stored about a dig (its link, its picks, its place on a public debate or on a private copy,
// the copy of the page its AIs read, the small charges made before it started, its email tick) is proven to be there untouched. Also: the
// upload undone before the start and after it; two processes at once; a choice or the dig's AIs gone; a public debate hidden or taken back
// while the dig waited; what an open page is told of a start and of a closed dig (0276's marks); what becomes of the calls made before Start
// (0277's rule); who may call what. People, debates and digs are made up; no AI is asked anything.
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PostgresAskApplication } from "@debateai/api";
import { WorkItemRepository } from "@debateai/battery";
import { costEnvelopeDay, preStartSpendRef, recordPreStartCharge, withSpendDecisionLock, type PersonWindow } from "@debateai/budget";
import { PLAN_TIER_ROSTERS, PublicDebateSchema, type AskRequest, type PathId, type PurposeLines, type Session } from "@debateai/contract";
import {
  ContentCipher, FileRunContentKeyStore, FileUserDekStore, MemoryPublicationKeyStore, PublicationCipher, generateDek, loadKek
} from "../../packages/crypto/src/index.js";
import {
  configureContentEncryption, contentCipherFor, EntitlementRepository, migrate, PostgresDigModelRepository, PostgresDigPicksRepository,
  PostgresInvestigationRepository, PostgresPublicTreeRepository, PostgresStartPathsStore, RunRepository, RunWaitRepository, type Pool
} from "@debateai/db";
import { END_GAME_ATTACKERS_START, debateShapePolicyStartValues, debateShapeStartStepStartValues, parseDebateShapePolicy } from "@debateai/register";
import { DEBATE_ROLES } from "@debateai/kernel";
import { PostgresAskAdmissionGate } from "../../apps/api/src/release-state.js";
import { ASK_CLARIFY_SPEND_REF } from "../../apps/api/src/ask-clarify.js";
import { RUN_STOP_CODES_NOT_OURS } from "../../apps/api/src/failed-tasks.js";
import { PostgresLiveMarksRepository } from "../../apps/api/src/live/marks.js";
import { postgresPurposeLines } from "../../apps/api/src/purpose-lines.js";
import { purposeLinesOf } from "../../apps/runner/src/path-rewrite-sources.js";
import { digEndGameOfAskContract, digOnPageOfAskContract } from "../../apps/runner/src/result-debate.js";
import { postgresRunnerRetirementStore } from "../../apps/runner/src/runner-retirement.js";
import { PostgresHeldCopyRepository } from "../../packages/db/src/held-copy.js";
import { fixtureDiscoveredPanel, fixtureStructuralCeiling } from "../support/discoveredPanel.js";
import { inAccountRequest, provisionRlsLogins, seedLiveSession, type ApiTestPools, type RlsLogins } from "../support/rls-logins.js";
import { persistTerminalRun } from "../support/settledRun.js";
import { createEncryptedStoryRun, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { roleNumbers, testCandidate, testEntry, testScorecard } from "../support/scorecardFixtures.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";
import { WAITING_LINE_ESTIMATE, waitingLineApi, type WaitingLineApiInput } from "../support/waitingLineApi.js";
import type { WakerOrders } from "../support/waitingLineWakerChild.js";

// Built from pieces, so no line pairs a *_KEY name with a literal (gitleaks).
const OLD = ["r16", "0123456789ab"].join("-");
const NEW = ["r17", "0123456789ab"].join("-");
/** The month's credit in these cases, which the person's earlier debate used up. */
const MONTH = 100_000;
const FACTS = { facts: [], residualObjections: [], badges: [], conditionMarks: ["DEFECT"], reversalPoint: "none",
  buildsOnPrevious: { value: false, answerRef: null }, memoryDisclosure: null } as const;

let database: TestDatabase;
let logins: RlsLogins | undefined;
let pools: ApiTestPools;
let runner: Pool;
let secretRoot: string;
let runKeys: FileRunContentKeyStore;
let userDeks: FileUserDekStore;
/** The key every process of the site opens the people's keys with. */
const kek = generateDek();
let now = new Date("2034-05-01T10:00:00.000Z");
/** Whether the clock is still in the month every person here has used up; else in the next one, which begins now. */
let monthSpent = true;
const users = new Map<string, string>();
const tokens = new Map<string, string>();
const publicationCipher = new PublicationCipher(new MemoryPublicationKeyStore(loadKek(generateDek())));
type Debate = Readonly<{ root: string; ref: string }>;

async function account(): Promise<StoryEncryptedOwner> {
  const userId = randomUUID();
  const ownerRef = randomUUID();
  await database.pool.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,phone_ciphertext,password_hash,pseudonym,audit_token,owner_ref,state,adult_affirmed_at,created_at)
    VALUES ($1,$2,'{}'::jsonb,'{}'::jsonb,NULL,'test-password-hash',$3,$4,$5,'active',now(),now())`, [userId, randomBytes(32), `name-${userId.slice(0, 8)}`, randomUUID(), ownerRef]);
  const sessionId = randomUUID();
  await database.pool.query(`INSERT INTO identity.session(session_id,user_id,token_hash,csrf_token_hash,binding_context,created_at,last_seen_at,idle_expires_at,absolute_expires_at,last_mfa_at)
    VALUES ($1,$2,$3,$4,'{}'::jsonb,now(),now(),now()+interval '1 hour',now()+interval '2 hours',now())`, [sessionId, userId, `sha256:${randomBytes(32).toString("hex")}`, `sha256:${randomBytes(32).toString("hex")}`]);
  await userDeks.store(userId, generateDek());
  users.set(ownerRef, userId);
  tokens.set(ownerRef, await seedLiveSession(database.pool, userId));
  const owner = Object.freeze({ userId, ownerRef, sessionId, secretRoot, runKeys });
  // What the person has used this month: one earlier debate, pinned to their plan and charged.
  const entitlements = new EntitlementRepository(database.pool);
  const earlier = await createEncryptedStoryRun(database.pool, owner, "An earlier debate?");
  const { planId, eventId } = await entitlements.current(ownerRef, now);
  const client = await database.pool.connect();
  try { await entitlements.recordRunChargeScope(client, { runId: earlier, ownerRef, planId, entitlementEventId: eventId, admittedAt: now }); } finally { client.release(); }
  await seeded([[`INSERT INTO ledger.model_spend (spend_id,spend_source,run_id,provider_ref,charged_on,charge_micros,input_tokens,output_tokens,recorded_at)
    VALUES ($1,'RUN',$2,'provider-1',$3::date,$4,1,1,$3)`, [randomUUID(), earlier, now, MONTH]]]);
  return owner;
}
const inside = <T>(who: StoryEncryptedOwner, use: () => Promise<T>) => inAccountRequest(tokens.get(who.ownerRef)!, use);

async function seeded(statements: ReadonlyArray<readonly [string, readonly unknown[]]>): Promise<void> {
  const seed = await database.pool.connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    for (const [sql, values] of statements) await seed.query(sql, [...values]);
    await seed.query("COMMIT");
  } catch (error) { await seed.query("ROLLBACK"); throw error; } finally { seed.release(); }
}

/** A finished debate of `author`'s, published as the transition publishes it. */
async function publishedDebate(author: StoryEncryptedOwner): Promise<Debate> {
  const root = await createEncryptedStoryRun(database.pool, author, "Should Harbour Town build a second ferry pier?");
  await persistTerminalRun({ pool: database.pool, runId: root, fixtureKey: randomUUID(), factBundle: FACTS });
  const ref = randomUUID();
  const at = new Date();
  const snapshot = PublicDebateSchema.parse({ public_ref: ref, author_pseudonym: `name-${author.userId.slice(0, 8)}`, published_at: at.toISOString(),
    question: "Should Harbour Town build a second ferry pier?",
    answer: { terminal: "COMPONENTS_ONLY", verdict: null, verdict_available: false, confidence_band: null, summary_segments: [{ text: "The first answer." }], badges: [],
      residual_objections: ["Winter storms close the pier."], reversal_point: "none", as_of: at.toISOString(), nodes: [], edges: [], tree_included: false } });
  const prepared = await publicationCipher.create(ref, root);
  const content = prepared.encrypt(snapshot);
  prepared.close();
  await seeded([
    ["INSERT INTO core.publication_ref_tombstone (ref,ref_kind,created_at) VALUES ($1,'publication_ref',now())", [ref]],
    ["INSERT INTO serve.publication_snapshot (publication_ref,run_id,format_version,content_ciphertext,created_at) VALUES ($1,$2,1,$3::jsonb,$4)", [ref, root, JSON.stringify(content), at]],
    [`INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
      VALUES ($1,$2,$3,'PUBLISHED',$4,2,'PUBLIC_INDEXED_V1',now(),ledger.allocate_sequence())`, [randomUUID(), root, ref, randomUUID()]]]);
  return { root, ref };
}
/** The team hides the public debate, by the database's own step. */
const hide = (debate: Debate) => database.pool.query("SELECT identity.public_review_apply($1,'HIDE',$2,NULL,NULL,NULL,NULL,NULL,0,$3,$4)",
  [randomUUID(), debate.ref, randomUUID(), randomBytes(32).toString("hex")]);
/** The team puts the hidden debate back on the public page. */
const putBack = (debate: Debate) => seeded([[`INSERT INTO identity.public_review_event (publication_ref,revision,action,actor_staff_id,operation_id,request_sha256)
  SELECT $1,max(revision)+1,'REPUBLISH',$2,$3,$4 FROM identity.public_review_event WHERE publication_ref=$1`, [debate.ref, randomUUID(), randomUUID(), "b".repeat(64)]]]);
/** Its author takes the public debate back. */
const takeBack = (debate: Debate) => seeded([[`INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
  VALUES ($1,$2,$3,'PRIVATE',$4,2,'COPIES_MAY_PERSIST_V1',now(),ledger.allocate_sequence())`, [randomUUID(), debate.root, debate.ref, randomUUID()]]]);

const month = (): readonly PersonWindow[] => [Object.freeze({ scope: "PERSON_MONTH" as const, limitMicros: MONTH,
  periodStart: monthSpent ? new Date(now.getTime() - 86_400_000) : now, resetsAt: new Date(now.getTime() + 86_400_000), closeBasisPoints: 9_500, finishBasisPoints: 11_500 })];

/** One release's API on this file's logins, clock and month (tests/support/waitingLineApi.ts). */
const api = (release: string, input: WaitingLineApiInput = {}): PostgresAskApplication => waitingLineApi(pools, { release, now: () => now, month }, input);

const ASK: AskRequest = {
  question_line: "Would winter ridership fill the second pier?", risk_tier: "casual", tier_source: "ASKER", tier_provenance_ref: "asker-declaration:handover",
  composition_budget_tier: "low", depth_params: { depth: 1, depthMode: "adaptive", scrutiny: "standard", answerLength: "standard" },
  decision_scope: "waiting hand-over test", as_of: "2026-10-22T00:00:00.000Z", steering_presets: [], plan_tier: "free", steering_annotations: []
};
const sessionOf = (who: StoryEncryptedOwner): Session => ({ asker_id: `owner:${who.ownerRef}`, session_id: who.sessionId, caller_scope: "ASKER",
  ownership_provenance: "server_session", provisional_identity_model: false } as unknown as Session);

/** What the person presses Start on: a debate, a dig on their own debate, on a public one, or on their private copy of it. */
async function pressed(release: string, who: StoryEncryptedOwner, parent: Pick<AskRequest, "parent" | "public_parent"> = {}, runId?: string): Promise<string> {
  const accepted = await inside(who, () => api(release).submit({ ...ASK, ...parent }, sessionOf(who),
    { kind: "server", userId: who.userId, ownerRef: who.ownerRef }, undefined, runId === undefined ? undefined : { runId }));
  expect(accepted.status).toBe("WAITING");
  return accepted.run_ref;
}
const pick = { kind: "OWN_VIEW" as const, suggestion_id: null, place: "path:b1", text: "Storms close it for days." };
/** The person's email tick, a small charge made before Start and given to this run, and its chosen paths: as each is stored. */
async function belongings(who: StoryEncryptedOwner, run: string, debateRun: string, source: "DIG_PICKS" | "MENU" = "DIG_PICKS"): Promise<void> {
  const charge = randomUUID();
  const tryRef = randomBytes(32).toString("hex");
  await seeded([
    ["INSERT INTO identity.finished_mail_wish (owner_ref,run_id,debate_run_id,dig,mail_locale) VALUES ($1,$2,$3,$4,'en')", [who.ownerRef, run, debateRun, source === "DIG_PICKS"]],
    ["INSERT INTO identity.pre_start_try (charge_id,owner_ref,try_ref,run_id,linked_at) VALUES ($1,$2,$3,$4,now())", [charge, who.ownerRef, tryRef, run]]]);
  expect(await new PostgresStartPathsStore(pools.runtime).recordStartPaths(Object.freeze({ runId: run, source, width: source === "MENU" ? 3 : 2, chosenBy: "PERSON",
    carryOnToReport: false, menu: null, paths: Object.freeze([1, 2].map((no) => Object.freeze({
      pathId: `b${String(no)}` as PathId, pathNo: no, author: "AI_SUGGESTION" as const, title: `Path ${String(no)}`, question: `What does path ${String(no)} weigh?`,
      ownWords: Object.freeze([]), viewpoints: Object.freeze([{ viewpointId: `pt1${String(no)}`, pickNo: null, title: `Path ${String(no)}`,
        question: `What does path ${String(no)} weigh?`, own: false }]) }))) }) as never)).toBe("RECORDED");
}
async function privateDig(release: string, who: StoryEncryptedOwner): Promise<string> {
  const parent = await createEncryptedStoryRun(database.pool, who, "Should Harbour Town build a second ferry pier?");
  await persistTerminalRun({ pool: database.pool, runId: parent, fixtureKey: randomUUID(), factBundle: FACTS });
  const run = await pressed(release, who, { parent: { run_ref: parent, places: ["path:b1"], mode: "quick", picks: [pick] } } as never);
  await inside(who, async () => {
    expect((await new PostgresInvestigationRepository(pools.runtime).join({ ownerRef: who.ownerRef, parentRunId: parent, childRunId: run, places: ["path:b1"], mode: "quick" })).outcome).toBe("JOINED");
    expect(await new PostgresDigPicksRepository(pools.runtime).record({ ownerRef: who.ownerRef, runId: run, parentRunId: parent, positionRef: "b1",
      picks: [{ kind: "OWN_VIEW", suggestionId: null, place: "path:b1", author: "PERSON_OWN_VIEW", text: pick.text }] })).toBe("RECORDED");
  });
  await belongings(who, run, parent);
  return run;
}
async function publicDig(release: string, who: StoryEncryptedOwner, debate: Debate, position = "b1"): Promise<string> {
  const run = await pressed(release, who, { public_parent: { public_ref: debate.ref, places: [`path:${position}`], mode: "quick", picks: [pick] } } as never);
  await inside(who, async () => {
    expect(await new PostgresPublicTreeRepository(pools.runtime).join({ ownerRef: who.ownerRef, publicationRef: debate.ref, parentRunId: debate.root, childRunId: run,
      positionRef: position })).toEqual({ outcome: "JOINED", digLevel: 1 });
  });
  // The copy of the page its AIs read, sealed (its bytes are never opened here).
  await seeded([[`INSERT INTO identity.public_material (material_id,run_id,owner_ref,publication_ref,kind,content_ciphertext,content_attestation) VALUES ($1,$1,$2,$3,'DIG','{"v":"1"}'::jsonb,$4)`, [run, who.ownerRef, debate.ref, randomBytes(32)]]]);
  await belongings(who, run, debate.root);
  return run;
}
async function copyDig(release: string, who: StoryEncryptedOwner, debate: Debate, on?: Readonly<{ run: string; ref: string }>): Promise<string> {
  const runId = randomUUID();
  const reserved = await inside(who, () => new PostgresHeldCopyRepository(pools.runtime).reserveDig({ ownerRef: who.ownerRef, publicationRef: debate.ref,
    parentRunId: on?.run ?? debate.root, parentRef: on?.ref ?? null, positionRef: "b1", runId }));
  expect(reserved.outcome).toBe("RESERVED");
  const run = await pressed(release, who, { public_parent: { public_ref: debate.ref, places: ["path:b1"], mode: "quick", picks: [pick] } } as never, runId);
  expect((await inside(who, () => new PostgresHeldCopyRepository(pools.runtime).joinReserved(who.ownerRef, reserved.reservationId!, run))).outcome).toBe("JOINED");
  await belongings(who, run, debate.root);
  return run;
}

/** Every row of every table that names the run in a uuid column, digested: what "everything stored about it" means. */
async function everythingAbout(run: string): Promise<ReadonlyMap<string, readonly string[]>> {
  const columns = (await database.pool.query<{ relation: string; columns: string[] }>(
    `SELECT pg_catalog.format('%I.%I', n.nspname, c.relname) AS relation, pg_catalog.array_agg(pg_catalog.quote_ident(a.attname) ORDER BY a.attnum) AS columns
     FROM pg_catalog.pg_class AS c JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
     JOIN pg_catalog.pg_attribute AS a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped AND a.atttypid = 'uuid'::regtype
     WHERE c.relkind = 'r' AND n.nspname NOT IN ('pg_catalog','information_schema') GROUP BY 1`)).rows;
  const found = new Map<string, readonly string[]>();
  for (const { relation, columns: names } of columns) {
    const rows = (await database.pool.query<{ digest: string }>(
      `SELECT pg_catalog.md5(pg_catalog.to_jsonb(t)::text) AS digest FROM ${relation} AS t WHERE ${names.map((name) => `t.${name} = $1::uuid`).join(" OR ")} ORDER BY 1`, [run])).rows;
    if (rows.length > 0) found.set(relation, rows.map((row) => row.digest));
  }
  return found;
}
/** What a start wrote about the run: the rows added, table by table; and that no row there before is gone or changed. */
function added(before: ReadonlyMap<string, readonly string[]>, after: ReadonlyMap<string, readonly string[]>): Record<string, number> {
  const more: Record<string, number> = {};
  for (const [relation, rows] of before) for (const row of rows) expect(after.get(relation) ?? [], relation).toContain(row);
  for (const [relation, rows] of after) {
    const extra = rows.length - (before.get(relation)?.length ?? 0);
    if (extra !== 0) more[relation] = extra;
  }
  return more;
}
const one = async <T>(sql: string, values: readonly unknown[] = []): Promise<T> => (await database.pool.query<{ value: T }>(sql, [...values])).rows[0]!.value;
const releaseNow = (run: string) => one<string>("SELECT identity.run_release_now($1) AS value", [run]);
const versionNow = (run: string) => one<number>("SELECT identity.run_settings_version_now($1)::int AS value", [run]);
const runs = () => one<number>("SELECT count(*)::int AS value FROM core.run");
const waits = (run: string) => one<boolean>("SELECT EXISTS (SELECT 1 FROM core.run_waiting_v WHERE run_id=$1) AS value", [run]);
const jobs = async (run: string) => (await database.pool.query<{ state: string; terminal_reason: string | null }>(
  "SELECT state, terminal_reason FROM core.work_item WHERE run_id=$1 ORDER BY created_at_seq", [run])).rows;
const rows = (relation: string, column: string, run: string) => one<number>(`SELECT count(*)::int AS value FROM ${relation} WHERE ${column}=$1`, [run]);
const switchTo = async (release: string, from: string | null) => {
  // A way back stages the older release again first, as the upload tool does.
  if (await one<string | null>("SELECT (SELECT state FROM core.read_release_state($1)) AS value", [release]) !== "STAGED") {
    await database.pool.query("SELECT core.record_release_event($1,'STAGED','test',NULL)", [release]);
  }
  await database.pool.query("SELECT core.record_release_switch($1,$2,now(),'test',NULL)", [release, from]);
};
const minuteLater = (): void => { now = new Date(now.getTime() + 60_000); };
type WakerDone = Readonly<{ pid: number; tick: Readonly<{ started: number; failed: number }>; dispatched: readonly string[] }>;
/** One release's API in an operating-system process of its own (tests/support/waitingLineWakerChild.ts), at this file's hour and month. */
function wakerProcess(name: string, release: string): Readonly<{ ready: Promise<unknown>; done: Promise<WakerDone>; go: () => void; stop: () => void }> {
  const child = spawn(process.execPath, ["--import", "tsx", fileURLToPath(new URL("../support/waitingLineWakerChild.ts", import.meta.url))], { stdio: ["pipe", "pipe", "pipe"] });
  let errors = "";
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => { errors += chunk; });
  const answers = new Map<string, (value: unknown) => void>();
  const answer = <T>(word: string) => new Promise<T>((resolve, reject) => {
    answers.set(word, resolve as (value: unknown) => void);
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`${name} ended (${String(code)}) before ${word}: ${errors}`)));
  });
  const [ready, done] = [answer<number>("READY"), answer<WakerDone>("DONE")];
  // Awaited one after the other: a process that ends early must not leave the second one unhandled.
  done.catch(() => undefined);
  createInterface({ input: child.stdout }).on("line", (line) => {
    const space = line.indexOf(" ");
    answers.get(line.slice(0, space))?.(JSON.parse(line.slice(space + 1)));
  });
  const orders: WakerOrders = { name, release, now: now.toISOString(),
    month: month().map((window) => ({ ...window, periodStart: window.periodStart.toISOString(), resetsAt: window.resetsAt.toISOString() })),
    urls: { runtime: logins!.url("DATABASE_URL"), system: logins!.url("API_SYSTEM_DATABASE_URL"), contentProvision: logins!.url("CONTENT_PROVISION_DATABASE_URL") },
    secretRoot, kek: Buffer.from(kek).toString("base64"), users: [...users] };
  child.stdin.write(`${JSON.stringify(orders)}\n`);
  return Object.freeze({ ready, done, go: () => { child.stdin.write("GO\n"); }, stop: () => { if (child.exitCode === null) child.kill("SIGKILL"); } });
}
/** What a start of a waiting run writes about it in the release that admitted it. */
const OWN_START = { "core.run_wait_start": 1, "core.work_item": 1, "ledger.model_spend_hold": 1 };

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  secretRoot = await mkdtemp(join(tmpdir(), "debateai-waiting-handover-"));
  userDeks = new FileUserDekStore(secretRoot, loadKek(new Uint8Array(kek)));
  runKeys = new FileRunContentKeyStore(secretRoot, userDeks, async (candidate) => {
    const userId = users.get(candidate);
    if (userId === undefined) throw new Error("OWNER_REF_UNRESOLVED");
    return userId;
  });
  configureContentEncryption(database.pool, new ContentCipher(runKeys));
  logins = await provisionRlsLogins(database);
  pools = logins.apiPools();
  for (const pool of new Set(Object.values(pools))) if (contentCipherFor(pool) === undefined) configureContentEncryption(pool, contentCipherFor(database.pool)!);
  runner = logins.loginPool("RUNNER_DATABASE_URL");
  for (const release of [OLD, NEW]) await database.pool.query("SELECT core.record_release_event($1,'STAGED','test',NULL)", [release]);
  await switchTo(OLD, null);
}, 600_000);

afterAll(async () => {
  await logins?.end();
  await database?.stop();
  if (secretRoot !== undefined) await rm(secretRoot, { recursive: true, force: true });
});

/** Each case begins on r16, current, with nobody else's work in line or running. */
beforeEach(async () => {
  vi.restoreAllMocks();
  if (await one<string>("SELECT release_key AS value FROM core.read_current_release()") !== OLD) await switchTo(OLD, NEW);
  await seeded([["UPDATE core.work_item SET state='DONE', claimed_by=NULL, claim_deadline=NULL WHERE state IN ('READY','CLAIMED')", []],
    ["INSERT INTO core.run_wait_start (run_id, started_at) SELECT run_id, clock_timestamp() FROM core.run_waiting_v", []]]);
  minuteLater();
  monthSpent = true;
});

describe("0279: work that waits through an upload starts in the new release on the same run", () => {
  it("a stranger's dig on a public debate, a private dig, a dig on a private copy and a debate: same run, everything stored about it untouched, one start, one hold, one job, no new run and no AI asked", async () => {
    const [ana, bo, cy, di, ed] = [await account(), await account(), await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const work = { public: await publicDig(OLD, bo, debate), private: await privateDig(OLD, cy), copy: await copyDig(OLD, di, debate), debate: await pressed(OLD, ed) };
    const before = new Map<string, ReadonlyMap<string, readonly string[]>>();
    for (const run of Object.values(work)) before.set(run, await everythingAbout(run));
    for (const [run, tables] of [[work.public, ["identity.dig_run", "identity.dig_pick_set", "identity.public_contribution", "identity.public_material"]],
      [work.private, ["identity.dig_run", "identity.dig_link", "identity.dig_pick_set", "identity.dig_pick"]], [work.copy, ["identity.dig_run", "held_copy.dig"]]] as const) {
      for (const table of [...tables.filter((name) => !(run === work.public && name === "identity.dig_pick_set")), "identity.finished_mail_wish", "identity.pre_start_try", "core.start_path_set", "billing.run_charge_scope"]) {
        expect([...before.get(run)!.keys()], table).toContain(table);
      }
    }
    // The upload: r17 is current. While the month is spent nothing moves.
    await switchTo(NEW, OLD);
    const count = await runs();
    const [dispatched, probes]: [string[], string[]] = [[], []];
    minuteLater();
    await expect(api(NEW, { dispatched, probes }).wakeWaitingRuns()).resolves.toMatchObject({ started: 0, failed: 0 });
    for (const run of Object.values(work)) {
      expect(await releaseNow(run)).toBe(OLD);
      expect(await waits(run)).toBe(true);
    }
    // The new month.
    monthSpent = false;
    minuteLater();
    await expect(api(NEW, { dispatched, probes }).wakeWaitingRuns()).resolves.toMatchObject({ started: 4, failed: 0, skipped: 0 });
    expect([...dispatched].sort()).toEqual(Object.values(work).sort());
    expect(probes).toEqual([]);
    expect(await runs()).toBe(count);
    for (const [kind, run] of Object.entries(work)) {
      const written = added(before.get(run)!, await everythingAbout(run));
      // The wait's own reasons are recorded again while it waits; the start itself writes what any start writes, and the one hop.
      delete written["core.run_wait_reason"];
      expect(written, kind).toEqual({ ...OWN_START, "identity.run_handover": 1 });
      // Only its person's own quota was ever its reason: a hand-over never says that the site is full or busy.
      expect((await database.pool.query<{ reason: string }>("SELECT DISTINCT waits_for AS reason FROM core.run_wait_reason WHERE run_id=$1", [run])).rows).toEqual([{ reason: "PERSON" }]);
      expect(await jobs(run)).toEqual([{ state: "READY", terminal_reason: null }]);
      expect([await releaseNow(run), await versionNow(run), await waits(run)]).toEqual([NEW, 17, false]);
      expect(await one<string>("SELECT held_micros::text AS value FROM ledger.model_spend_hold WHERE run_id=$1", [run])).toBe(String(WAITING_LINE_ESTIMATE));
      expect(await rows("core.run_supersession", "old_run_id", run)).toBe(0);
    }
    // The runner of the new release takes it, the old one's does not: both ask the same reader before a claim.
    expect((await runner.query<{ value: string }>("SELECT identity.run_release_now($1) AS value", [work.public])).rows[0]!.value).toBe(NEW);
    // Nobody's second tick starts anything again.
    minuteLater();
    await expect(api(NEW, { dispatched }).wakeWaitingRuns()).resolves.toMatchObject({ waiting: 0, started: 0 });
  }, 300_000);

  it("a debate that asked for a thing: the wish, the assumed answer, the harm mark, its paths and its receipt go with it, under a version that writes no such answers", async () => {
    const [bo, cy] = [await account(), await account()];
    const lines: PurposeLines = { harm: true, answers: [{ question: "What do you want to get?", answer: "A full plan", result: true, brief: "Every step, with its date" },
      { question: "Who is it for?", answer: "The whole town", assumed: true }] };
    const policy = { ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues() };
    const store = postgresPurposeLines(pools.runtime);
    // The release before writes such answers: its receipt says so.
    const asks = async (who: StoryEncryptedOwner): Promise<string> => {
      const accepted = await inside(who, () => api(OLD, { extra: { debateShapePolicy: { ...policy, endGameAttackers: END_GAME_ATTACKERS_START } } })
        .submit({ ...ASK, purpose_lines: lines }, sessionOf(who), { kind: "server", userId: who.userId, ownerRef: who.ownerRef }));
      expect(accepted.status).toBe("WAITING");
      expect(await one<string>("SELECT envelope_basis->>'formula_version' AS value FROM core.run WHERE run_id=$1", [accepted.run_ref])).toBe("DR-185-shape-v2-end-game");
      await belongings(who, accepted.run_ref, accepted.run_ref, "MENU");
      return accepted.run_ref;
    };
    const [run, lost] = [await asks(bo), await asks(cy)];
    // The route stores the lines right after the ask (cy's never landed).
    expect(await inside(bo, () => store.record(bo.ownerRef, run, lines))).toBe("RECORDED");
    const [before, receipt] = [await everythingAbout(run), await one<unknown>("SELECT envelope_basis AS value FROM core.run WHERE run_id=$1", [run])];
    expect([...before.keys()]).toEqual(expect.arrayContaining(["identity.run_purpose_lines", "core.start_path_set"]));
    await switchTo(NEW, OLD);
    monthSpent = false;
    minuteLater();
    const said = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const [dispatched, probes]: [string[], string[]] = [[], []];
    await expect(api(NEW, { dispatched, probes, extra: { debateShapePolicy: policy, purposeLines: store } }).wakeWaitingRuns()).resolves.toMatchObject({ started: 1, failed: 1 });
    expect([dispatched, probes]).toEqual([[run], []]);
    const written = added(before, await everythingAbout(run));
    delete written["core.run_wait_reason"];
    expect(written).toEqual({ ...OWN_START, "identity.run_handover": 1 });
    expect(await one<unknown>("SELECT envelope_basis AS value FROM core.run WHERE run_id=$1", [run])).toEqual(receipt);
    // The new release's runner opens them as the person left them.
    if (contentCipherFor(runner) === undefined) configureContentEncryption(runner, contentCipherFor(database.pool)!);
    expect(await purposeLinesOf(runner, run)).toEqual(lines);
    // Never an ordinary debate in its place: closed at its turn, uncharged, and the operator reads why.
    expect(await jobs(lost)).toEqual([{ state: "FAILED", terminal_reason: "RUN_SETUP_FAILED:CHOICE_UNAVAILABLE" }]);
    expect([await rows("identity.run_handover", "run_id", lost), await rows("core.run_supersession", "old_run_id", lost), await rows("ledger.model_spend_hold", "run_id", lost)]).toEqual([0, 0, 0]);
    expect(said.mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>).filter((line) => line.event === "api.wait.readmission_ask_again"))
      .toEqual([{ event: "api.wait.readmission_ask_again", runId: lost, code: "READMISSION_END_GAME_NOT_KEPT" }]);
  }, 300_000);

  it("a dig that works for its debate's answer: handed over as the same run, its stored ask is the one it was placed in line with, mark included", async () => {
    const plain = { ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues() };
    // Each its own person's: a person's quota starts one of their waiting works at a time.
    const asks = async (rootResult: boolean): Promise<string> => {
      const bo = await account();
      const parent = await createEncryptedStoryRun(database.pool, bo, "Should Harbour Town build a second ferry pier?");
      await persistTerminalRun({ pool: database.pool, runId: parent, fixtureKey: randomUUID(), factBundle: FACTS });
      const accepted = await inside(bo, () => api(OLD, { extra: { debateShapePolicy: { ...plain, endGameAttackers: END_GAME_ATTACKERS_START } } }).submit(
        { ...ASK, parent: { parent_run_id: parent, places: ["path:b1"], mode: "quick" } } as never, sessionOf(bo), { kind: "server", userId: bo.userId, ownerRef: bo.ownerRef },
        undefined, { digLevel: 1, ...(rootResult ? { rootResult: true as const } : {}) }));
      expect(accepted.status).toBe("WAITING");
      return accepted.run_ref;
    };
    const [marked, other] = [await asks(true), await asks(false)];
    // Read as the runner reads it.
    if (contentCipherFor(runner) === undefined) configureContentEncryption(runner, contentCipherFor(database.pool)!);
    const askOf = async (run: string) => (await new RunRepository(runner).readStoredAsk(run))!.askContract;
    const before = await askOf(marked);
    expect(before).toMatchObject({ dig_run: true, dig_end_game: { version: null, ref: null }, dig_on_page: false });
    expect(await askOf(other)).toMatchObject({ dig_run: true });
    expect(await askOf(other)).not.toHaveProperty("dig_end_game");
    await switchTo(NEW, OLD);
    monthSpent = false;
    minuteLater();
    const [count, dispatched]: [number, string[]] = [await runs(), []];
    // Under a version that writes no such answers either: the dig keeps the side it was asked on, as a debate does.
    await expect(api(NEW, { dispatched, extra: { debateShapePolicy: plain } }).wakeWaitingRuns()).resolves.toMatchObject({ started: 2, failed: 0 });
    expect([[...dispatched].sort(), await runs()]).toEqual([[marked, other].sort(), count]);
    expect(await releaseNow(marked)).toBe(NEW);
    expect(await askOf(marked)).toEqual(before);
    expect(digEndGameOfAskContract(await askOf(marked))).toEqual({ version: null, ref: null });
    expect(digOnPageOfAskContract(await askOf(marked))).toBe(false);
  }, 300_000);

  it("without an upload the same dig writes the same about itself, so a hand-over charges and counts nothing more", async () => {
    const bo = await account();
    const run = await privateDig(OLD, bo);
    const before = await everythingAbout(run);
    monthSpent = false;
    minuteLater();
    await expect(api(OLD).wakeWaitingRuns()).resolves.toMatchObject({ started: 1 });
    const written = added(before, await everythingAbout(run));
    delete written["core.run_wait_reason"];
    expect(written).toEqual(OWN_START);
  }, 300_000);

  it("the person's places at once are counted as before: at their share the dig keeps waiting, unmoved, and starts when a place is free", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const run = await publicDig(OLD, bo, debate);
    const busy = await createEncryptedStoryRun(database.pool, bo, "A debate already running?");
    await seeded([[`INSERT INTO core.work_item (work_item_id,run_id,battery_row_id,command_key,state,created_at_seq,node_set)
      VALUES ($1,$2,'Q1',$3,'READY',ledger.allocate_sequence(),'["root"]'::jsonb)`, [randomUUID(), busy, `S00:${busy}:Q1`]]]);
    await switchTo(NEW, OLD);
    monthSpent = false;
    minuteLater();
    const gate = () => new PostgresAskAdmissionGate({ releaseKey: NEW, hosted: true, siteVersion: 17, ownerConcurrentDebates: 1 });
    await expect(api(NEW, { room: { gate: gate() } }).wakeWaitingRuns()).resolves.toMatchObject({ started: 0, failed: 0 });
    expect([await waits(run), await releaseNow(run)]).toEqual([true, OLD]);
    await seeded([["UPDATE core.work_item SET state='DONE' WHERE run_id=$1", [busy]]]);
    minuteLater();
    await expect(api(NEW, { room: { gate: gate() } }).wakeWaitingRuns()).resolves.toMatchObject({ started: 1 });
    expect(await releaseNow(run)).toBe(NEW);
  }, 300_000);

  it("the upload undone before the start: the old release finds its waiting dig untouched and starts it as it would have", async () => {
    const [ana, bo] = [await account(), await account()];
    const run = await publicDig(OLD, bo, await publishedDebate(ana));
    const before = await everythingAbout(run);
    await switchTo(NEW, OLD);
    minuteLater();
    await api(NEW).wakeWaitingRuns();
    await switchTo(OLD, NEW);
    monthSpent = false;
    minuteLater();
    await expect(api(OLD).wakeWaitingRuns()).resolves.toMatchObject({ started: 1, failed: 0 });
    const written = added(before, await everythingAbout(run));
    delete written["core.run_wait_reason"];
    expect(written).toEqual(OWN_START);
    expect(await releaseNow(run)).toBe(OLD);
  }, 300_000);

  it("the upload undone after the start: the dig is the new release's, set aside when that release retires, and the old release's Continue takes the same run back with everything it is", async () => {
    const bo = await account();
    const run = await privateDig(OLD, bo);
    await switchTo(NEW, OLD);
    monthSpent = false;
    minuteLater();
    await expect(api(NEW).wakeWaitingRuns()).resolves.toMatchObject({ started: 1 });
    const started = await everythingAbout(run);
    await switchTo(OLD, NEW);
    // Not the old release's to claim while it is the new one's.
    expect(await releaseNow(run)).toBe(NEW);
    // The new release's own runner sets its open work aside as it retires; then the person's Continue in the old release.
    const retiring = postgresRunnerRetirementStore(runner, { releaseKey: NEW, workerId: "handover-test" });
    expect(await retiring.setAsideOpenWork(NEW, "BACKSTOP")).toBe(1);
    expect(await jobs(run)).toEqual([{ state: "FAILED", terminal_reason: "RUN_SET_ASIDE:BACKSTOP" }]);
    const outcome = await inside(bo, () => new PostgresDigModelRepository(pools.runtime).continueFailedRun(bo.ownerRef, run, OLD, 16));
    expect(outcome).toBe("RECORDED");
    expect([await releaseNow(run), await versionNow(run)]).toEqual([OLD, 16]);
    // Open again: a lapsed claim, which the old release's runner takes up from what was saved.
    expect(await one<boolean>("SELECT bool_and(state='CLAIMED' AND claim_deadline <= clock_timestamp()) AS value FROM core.work_item WHERE run_id=$1", [run])).toBe(true);
    for (const table of ["identity.dig_run", "identity.dig_link", "identity.dig_pick_set", "identity.dig_pick", "identity.finished_mail_wish", "identity.pre_start_try", "core.start_path_set"]) {
      expect((await everythingAbout(run)).get(table), table).toEqual(started.get(table));
    }
  }, 300_000);

  it("three applications of the new release at once in one process: one hand-over, one start, one job, one hold", async () => {
    const [ana, bo] = [await account(), await account()];
    const run = await publicDig(OLD, bo, await publishedDebate(ana));
    await switchTo(NEW, OLD);
    monthSpent = false;
    minuteLater();
    const dispatched: string[] = [];
    const ticks = await Promise.all([1, 2, 3].map(() => api(NEW, { dispatched }).wakeWaitingRuns()));
    expect(ticks.reduce((sum, tick) => sum + tick.started, 0)).toBe(1);
    expect(ticks.reduce((sum, tick) => sum + tick.failed, 0)).toBe(0);
    expect(dispatched).toEqual([run]);
    expect([await rows("identity.run_handover", "run_id", run), await rows("core.run_wait_start", "run_id", run), await rows("core.work_item", "run_id", run),
      await rows("ledger.model_spend_hold", "run_id", run)]).toEqual([1, 1, 1, 1]);
  }, 300_000);

  it("two operating-system processes of the new release, both waiting for the same decision: one hand-over, one start, one job, one hold", async () => {
    const [ana, bo] = [await account(), await account()];
    const run = await publicDig(OLD, bo, await publishedDebate(ana));
    await switchTo(NEW, OLD);
    monthSpent = false;
    minuteLater();
    const names = ["waker-one", "waker-two"];
    const wakers = names.map((name) => wakerProcess(name, NEW));
    try {
      await Promise.all(wakers.map((waker) => waker.ready));
      // Both are let go while this process holds the lock a start is decided under, and it lets go only once both wait for it: neither
      // pass can be over before the other has begun.
      await withSpendDecisionLock(pools.roomDecision, { day: costEnvelopeDay(now), ownerRef: null }, async () => {
        for (const waker of wakers) waker.go();
        await vi.waitFor(async () => expect((await database.pool.query<{ name: string }>(
          "SELECT application_name AS name FROM pg_stat_activity WHERE application_name = ANY($1) AND wait_event_type='Lock' ORDER BY 1", [names])).rows.map((row) => row.name)).toEqual(names),
        { timeout: 60_000, interval: 50 });
      });
      const done = await Promise.all(wakers.map((waker) => waker.done));
      expect(new Set([process.pid, ...done.map((each) => each.pid)]).size).toBe(3);
      expect(done.map((each) => each.tick.started).sort()).toEqual([0, 1]);
      expect(done.map((each) => each.tick.failed)).toEqual([0, 0]);
      expect(done.flatMap((each) => each.dispatched)).toEqual([run]);
    } finally {
      for (const waker of wakers) waker.stop();
    }
    expect(await releaseNow(run)).toBe(NEW);
    expect([await rows("identity.run_handover", "run_id", run), await rows("core.run_wait_start", "run_id", run), await rows("core.work_item", "run_id", run),
      await rows("ledger.model_spend_hold", "run_id", run)]).toEqual([1, 1, 1, 1]);
  }, 300_000);

  it("a start whose first job cannot be queued moves nothing: the dig waits as before and the next tick starts it", async () => {
    const bo = await account();
    const run = await privateDig(OLD, bo);
    const before = await everythingAbout(run);
    await switchTo(NEW, OLD);
    monthSpent = false;
    minuteLater();
    const { WorkItemRepository } = await import("@debateai/battery");
    vi.spyOn(WorkItemRepository.prototype, "enqueueOn").mockRejectedValueOnce(new Error("test: the first job could not be queued"));
    await expect(api(NEW).wakeWaitingRuns()).resolves.toMatchObject({ started: 0, failed: 1 });
    expect(added(before, await everythingAbout(run))).toEqual({});
    expect([await waits(run), await releaseNow(run)]).toEqual([true, OLD]);
    minuteLater();
    await expect(api(NEW).wakeWaitingRuns()).resolves.toMatchObject({ started: 1, failed: 0 });
  }, 300_000);

  it("a re-admission of the same run that a crash left unstarted is closed before the run itself starts, and never shows as a second debate", async () => {
    const bo = await account();
    const run = await privateDig(OLD, bo);
    await switchTo(NEW, OLD);
    const orphan = await new RunRepository(database.pool).startReadmittedRun({ fromRunId: run, principal: { kind: "readmitted-owner", ownerRef: bo.ownerRef },
      questionLine: ASK.question_line, asOf: new Date(ASK.as_of), askerRiskTier: "casual", effectiveRiskTier: "casual", tierSource: "ASKER",
      tierProvenanceRef: "asker:handover", compositionBudgetTier: "low", planTier: "free", depthParams: { depth: 1 }, discoveredPanel: fixtureDiscoveredPanel(2),
      strangerSampleRate: 0, envelopeBasis: fixtureStructuralCeiling(4), registerVersion: 17, releaseKey: NEW, batteryVersion: "waiting-handover",
      askContract: { decision_scope: "waiting hand-over test", steering_presets: [], steering_annotations: [] }, batteryRows: [] });
    monthSpent = false;
    minuteLater();
    await expect(api(NEW).wakeWaitingRuns()).resolves.toMatchObject({ started: 1, failed: 0 });
    expect(await jobs(orphan)).toEqual([{ state: "FAILED", terminal_reason: "RUN_SETUP_FAILED:READMISSION" }]);
    expect(await jobs(run)).toEqual([{ state: "READY", terminal_reason: null }]);
    expect(await releaseNow(run)).toBe(NEW);
  }, 300_000);

  it("a choice the new release no longer offers, or a dig whose AIs it no longer has: closed CHOICE_UNAVAILABLE, never moved, never a new run, the card free again", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const [choice, ais] = [await publicDig(OLD, bo, debate, "added:w"), await privateDig(OLD, cy)];
    const card = () => inside(ana, async () => (await new PostgresPublicTreeRepository(pools.runtime).readCards(debate.ref))?.taken.get("added:w") ?? "FREE");
    expect(await card()).toBe("DIGGING");
    await switchTo(NEW, OLD);
    monthSpent = false;
    const count = await runs();
    // cy's dig: none of its AIs is this release's; bo's: the new release's row no longer offers its thinking style.
    await seeded([["UPDATE core.run SET discovered_panel=(SELECT jsonb_agg(m || jsonb_build_object('model_id', 'gone:' || (m->>'model_id'))) FROM jsonb_array_elements(discovered_panel) m) WHERE run_id=$1", [ais]]]);
    const start = debateShapePolicyStartValues();
    const debateShapePolicy = parseDebateShapePolicy({ ...start, startStep: { ...debateShapeStartStepStartValues() } });
    minuteLater();
    await seeded([["UPDATE core.run SET depth_params=depth_params || '{\"scrutiny\":\"deep\"}'::jsonb WHERE run_id=$1", [choice]]]);
    const dispatched: string[] = [];
    await expect(api(NEW, { dispatched, extra: { debateShapePolicy } }).wakeWaitingRuns()).resolves.toMatchObject({ started: 0, failed: 2 });
    for (const run of [choice, ais]) {
      expect(await jobs(run)).toEqual([{ state: "FAILED", terminal_reason: "RUN_SETUP_FAILED:CHOICE_UNAVAILABLE" }]);
      expect([await rows("identity.run_handover", "run_id", run), await rows("ledger.model_spend_hold", "run_id", run), await rows("ledger.model_spend", "run_id", run)]).toEqual([0, 0, 0]);
      expect(await rows("identity.dig_run", "run_id", run)).toBe(1);
    }
    expect(await runs()).toBe(count);
    expect(dispatched).toEqual([]);
    expect(await card()).toBe("FREE");
  }, 300_000);

  it("a debate whose AIs the new release no longer has is re-admitted as a new run on that release's AIs, as before", async () => {
    const bo = await account();
    const run = await pressed(OLD, bo);
    await seeded([["UPDATE core.run SET discovered_panel=(SELECT jsonb_agg(m || jsonb_build_object('model_id', 'gone:' || (m->>'model_id'))) FROM jsonb_array_elements(discovered_panel) m) WHERE run_id=$1", [run]]]);
    await switchTo(NEW, OLD);
    monthSpent = false;
    minuteLater();
    await expect(api(NEW).wakeWaitingRuns()).resolves.toMatchObject({ started: 1, failed: 0 });
    expect([await rows("core.run_supersession", "old_run_id", run), await rows("identity.run_handover", "run_id", run)]).toEqual([1, 0]);
  }, 300_000);

  it("a run handed over is held at the figure its person was asked with", async () => {
    const bo = await account();
    const run = await privateDig(OLD, bo);
    await seeded([["INSERT INTO ledger.run_expected_figure (run_id,typical_micros,low_micros,high_micros,basis,measured_runs) VALUES ($1,3000,2000,4321,'MEASURED',5)", [run]]]);
    await switchTo(NEW, OLD);
    monthSpent = false;
    minuteLater();
    await expect(api(NEW).wakeWaitingRuns()).resolves.toMatchObject({ started: 1, failed: 0 });
    expect(await releaseNow(run)).toBe(NEW);
    expect(await one<string>("SELECT held_micros::text AS value FROM ledger.model_spend_hold WHERE run_id=$1", [run])).toBe("4321");
  }, 300_000);

  it("while a scorecard picks the seats, a debate is asked again as a new run whose seats it picks, never started on its old ones", async () => {
    const bo = await account();
    const debate = await pressed(OLD, bo);
    const candidates = PLAN_TIER_ROSTERS.free.map((modelId, no) => testCandidate(modelId, `maker:h:${String(no)}`, { modelId }));
    const scorecard = testScorecard(candidates, Object.fromEntries(DEBATE_ROLES.map((role) => [role, candidates.map((each) => testEntry(each.candidateId, 90, 1))])));
    await switchTo(NEW, OLD);
    monthSpent = false;
    minuteLater();
    const probes: string[] = [];
    await expect(api(NEW, { probes, extra: { modelPicker: { scorecard: { state: "VALID", scorecard, sourceRef: "test:handover" }, mode: "LOCAL", targetFacts: new Map(),
      perRunCeilingMicros: null, answerTokenCeilings: roleNumbers({}, 2048) } } }).wakeWaitingRuns()).resolves.toMatchObject({ started: 1, failed: 0, skipped: 0 });
    expect(probes).toEqual([NEW]);
    expect([await rows("core.run_supersession", "old_run_id", debate), await rows("identity.run_handover", "run_id", debate)]).toEqual([1, 0]);
  }, 300_000);

  /** Work that this release itself admitted, on an earlier settings version of its own; 17 is the active one now. */
  const EARLIER = 1016;
  const onEarlierSettings = (run: string) => seeded([["UPDATE core.run SET release_key=$2, register_version=$3 WHERE run_id=$1", [run, NEW, EARLIER]]]);
  const verdict = (word: "PASS" | "FAIL") => seeded([
    ["INSERT INTO register.settings_verdict(release_key,register_version,verdict,digest) VALUES ($1,$2,$3,$4)", [NEW, EARLIER, word, "c".repeat(64)]]]);

  it("a debate this release admitted on an earlier settings version is asked again on the active one, as before, and never stops the line behind it", async () => {
    const [bo, cy] = [await account(), await account()];
    const first = await pressed(OLD, bo);
    minuteLater();
    const behind = await pressed(OLD, cy);
    await switchTo(NEW, OLD);
    await onEarlierSettings(first);
    await verdict("PASS");
    monthSpent = false;
    minuteLater();
    await expect(api(NEW).wakeWaitingRuns()).resolves.toMatchObject({ started: 2, failed: 0, stopped: false });
    expect([await rows("core.run_supersession", "old_run_id", first), await rows("identity.run_handover", "run_id", first)]).toEqual([1, 0]);
    expect([await rows("identity.run_handover", "run_id", behind), await releaseNow(behind)]).toEqual([1, NEW]);
  }, 300_000);

  it("a dig on an earlier settings version whose newest check failed is closed when its turn comes: nobody's new debate waits behind it, its person pays nothing and can dig again", async () => {
    const [bo, cy] = [await account(), await account()];
    const dig = await privateDig(OLD, bo);
    const parent = await one<string>("SELECT parent_run_id::text AS value FROM identity.dig_link WHERE child_run_id=$1", [dig]);
    minuteLater();
    const later = await pressed(OLD, bo);
    await switchTo(NEW, OLD);
    await onEarlierSettings(dig);
    await verdict("PASS");
    await verdict("FAIL");
    const line = new RunWaitRepository(pools.runtime);
    // Its person's quota is still used up: it waits as any run, with a fresh reason, and holds nobody back.
    minuteLater();
    await expect(api(NEW).wakeWaitingRuns()).resolves.toMatchObject({ started: 0, failed: 0, stopped: false });
    expect([await waits(dig), await line.siteLineBlocking(now)]).toEqual([true, false]);
    // The quota renews.
    monthSpent = false;
    now = new Date(now.getTime() + 2 * 86_400_000);
    await expect(api(NEW).wakeWaitingRuns()).resolves.toMatchObject({ started: 0, failed: 1, stopped: false });
    expect(await jobs(dig)).toEqual([{ state: "FAILED", terminal_reason: "RUN_SETUP_FAILED:CHOICE_UNAVAILABLE" }]);
    expect([await rows("ledger.model_spend_hold", "run_id", dig), await rows("ledger.model_spend", "run_id", dig), await rows("identity.run_handover", "run_id", dig)]).toEqual([0, 0, 0]);
    // The same person's next debate has its turn at the next look, and then nothing holds the line.
    minuteLater();
    await expect(api(NEW).wakeWaitingRuns()).resolves.toMatchObject({ started: 1, failed: 0 });
    expect([await waits(later), await line.siteLineBlocking(now)]).toEqual([false, false]);
    const ask = (who: StoryEncryptedOwner, more: Partial<AskRequest> = {}) => inside(who, () => api(NEW).submit({ ...ASK, ...more }, sessionOf(who),
      { kind: "server", userId: who.userId, ownerRef: who.ownerRef }));
    expect((await ask(cy)).status).toBe("QUEUED");
    expect((await ask(bo, { parent: { run_ref: parent, places: ["path:b1"], mode: "quick", picks: [pick] } } as never)).status).toBe("QUEUED");
  }, 300_000);

  it("the public debate hidden or taken back while the dig waited: closed with that reason, never started", async () => {
    const [ana, bo, cy, di, ed] = [await account(), await account(), await account(), await account(), await account()];
    const [hidden, taken] = [await publishedDebate(ana), await publishedDebate(ana)];
    const own = await publicDig(OLD, bo, hidden);
    const work = { hidden: await publicDig(OLD, cy, hidden), taken: await publicDig(OLD, di, taken), copy: await copyDig(OLD, ed, hidden) };
    await hide(hidden);
    await takeBack(taken);
    monthSpent = false;
    minuteLater();
    // What the database answers for each, before any start is tried.
    const place = (run: string) => new RunWaitRepository(pools.runtime).readWaitingDig(pools.roomDecision, run);
    expect([await place(own), await place(work.taken), await place(work.copy)]).toEqual(["UNDER_REVIEW", "NOT_PUBLIC", "UNDER_REVIEW"]);
    await switchTo(NEW, OLD);
    const dispatched: string[] = [];
    await expect(api(NEW, { dispatched }).wakeWaitingRuns()).resolves.toMatchObject({ started: 0, failed: 4 });
    expect(dispatched).toEqual([]);
    const reason = async (run: string) => (await jobs(run)).map((job) => job.terminal_reason);
    expect(await reason(own)).toEqual(["RUN_SETUP_FAILED:PUBLIC_DIG_UNDER_REVIEW"]);
    expect(await reason(work.hidden)).toEqual(["RUN_SETUP_FAILED:PUBLIC_DIG_UNDER_REVIEW"]);
    expect(await reason(work.copy)).toEqual(["RUN_SETUP_FAILED:PUBLIC_DIG_UNDER_REVIEW"]);
    expect(await reason(work.taken)).toEqual(["RUN_SETUP_FAILED:PUBLIC_DIG_NOT_PUBLIC"]);
    for (const run of [own, ...Object.values(work)]) {
      expect([await rows("identity.run_handover", "run_id", run), await rows("ledger.model_spend_hold", "run_id", run)]).toEqual([0, 0]);
      expect(await rows("identity.dig_run", "run_id", run)).toBe(1);
    }
  }, 300_000);

  it("a public debate put back before the dig's turn: the page is there again and the dig's place on it is not, so it is closed, never started", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const run = await publicDig(OLD, bo, debate);
    await hide(debate);
    await putBack(debate);
    expect(await one<boolean>("SELECT identity.public_review_held($1) AS value", [debate.ref])).toBe(false);
    // The page takes digs again: a new one on it is open, and may start.
    const later = await publicDig(OLD, cy, debate, "b2");
    expect(await new RunWaitRepository(pools.runtime).readWaitingDig(pools.roomDecision, later)).toBe("OPEN");
    await switchTo(NEW, OLD);
    monthSpent = false;
    minuteLater();
    await expect(api(NEW).wakeWaitingRuns()).resolves.toMatchObject({ started: 1, failed: 1 });
    expect(await jobs(run)).toEqual([{ state: "FAILED", terminal_reason: "RUN_SETUP_FAILED:PUBLIC_DIG_UNDER_REVIEW" }]);
    expect(await rows("identity.run_handover", "run_id", run)).toBe(0);
    expect(await jobs(later)).toEqual([{ state: "READY", terminal_reason: null }]);
  }, 300_000);

  it("the same in the release that admitted the dig, and even while the person's month is spent", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const run = await publicDig(OLD, bo, debate);
    await hide(debate);
    minuteLater();
    await expect(api(OLD).wakeWaitingRuns()).resolves.toMatchObject({ started: 0 });
    expect(await jobs(run)).toEqual([{ state: "FAILED", terminal_reason: "RUN_SETUP_FAILED:PUBLIC_DIG_UNDER_REVIEW" }]);
  }, 300_000);
});

/** What an open page of a run's person is told by (0276): their list, the run's own page, for a private dig its first debate's page; and the public debate's page. */
async function marksOf(who: StoryEncryptedOwner, run: string, page?: Debate) {
  const reader = new PostgresLiveMarksRepository(pools.system);
  const first = (await database.pool.query<{ run_id: string }>(`SELECT other.run_id FROM identity.investigation_member AS mine JOIN identity.investigation_member AS other
    USING (investigation_id) WHERE mine.run_id=$1 AND other.run_id<>$1`, [run])).rows.map((row) => row.run_id);
  return {
    list: (await reader.ownMarks([who.ownerRef])).get(who.ownerRef),
    own: (await reader.debateMarks([run, ...first].map((runId) => ({ ownerRef: who.ownerRef, runId })))).map((mark) => mark.mark),
    public: page === undefined ? [] : (await reader.publicMarks([page.ref])).map((mark) => `${mark.state} ${mark.mark}`)
  };
}

describe("0279: what an open page is told of it", () => {
  it.each([["in the release that admitted it", false], ["in the new release", true]] as const)(
    "a start %s: its person's list and every page of theirs that shows the work, never the public debate's page; an upload alone tells nobody", async (_, upload) => {
      const [ana, bo, cy, di, ed] = [await account(), await account(), await account(), await account(), await account()];
      const debate = await publishedDebate(ana);
      const work = [{ who: bo, run: await publicDig(OLD, bo, debate), pages: 1 }, { who: cy, run: await privateDig(OLD, cy), pages: 2 },
        { who: di, run: await copyDig(OLD, di, debate), pages: 1 }, { who: ed, run: await pressed(OLD, ed), pages: 1 }];
      const look = () => Promise.all(work.map(({ who, run }) => marksOf(who, run, debate)));
      const waiting = await look();
      for (const [index, { pages }] of work.entries()) expect([waiting[index]!.own.length, waiting[index]!.public.length]).toEqual([pages, 1]);
      const release = upload ? NEW : OLD;
      if (upload) {
        await switchTo(NEW, OLD);
        // Asked again in the new release while the month is still spent: it waits for the same thing, and reads the same.
        minuteLater();
        await expect(api(NEW).wakeWaitingRuns()).resolves.toMatchObject({ started: 0, failed: 0 });
        expect(await look()).toEqual(waiting);
      }
      monthSpent = false;
      minuteLater();
      await expect(api(release).wakeWaitingRuns()).resolves.toMatchObject({ started: 4, failed: 0 });
      const started = await look();
      for (const [index, { run }] of work.entries()) {
        expect(await releaseNow(run)).toBe(release);
        expect(started[index]!.list).not.toBe(waiting[index]!.list);
        for (const [page, mark] of started[index]!.own.entries()) expect(mark).not.toBe(waiting[index]!.own[page]);
        expect(started[index]!.public).toEqual(waiting[index]!.public);
      }
    }, 300_000);

  it("a waiting dig closed because its AIs are gone: its person's list and both pages", async () => {
    const bo = await account();
    const run = await privateDig(OLD, bo);
    await switchTo(NEW, OLD);
    await seeded([["UPDATE core.run SET discovered_panel=(SELECT jsonb_agg(m || jsonb_build_object('model_id', 'gone:' || (m->>'model_id'))) FROM jsonb_array_elements(discovered_panel) m) WHERE run_id=$1", [run]]]);
    const waiting = await marksOf(bo, run);
    monthSpent = false;
    minuteLater();
    await expect(api(NEW).wakeWaitingRuns()).resolves.toMatchObject({ started: 0, failed: 1 });
    const closed = await marksOf(bo, run);
    expect(closed.list).not.toBe(waiting.list);
    expect(closed.own).toHaveLength(2);
    for (const [page, mark] of closed.own.entries()) expect(mark).not.toBe(waiting.own[page]);
  }, 300_000);

  it("the hop alone moves nothing: no page shows which release a debate is in, so only the start is told", async () => {
    const bo = await account();
    const run = await privateDig(OLD, bo);
    await switchTo(NEW, OLD);
    const waiting = await marksOf(bo, run);
    expect(await one<string>("SELECT identity.record_run_handover($1,$2,17) AS value", [run, NEW])).toBe("MOVED");
    expect(await marksOf(bo, run)).toEqual(waiting);
  }, 300_000);
});

/** One question's calls before Start, by the product's own writers: a clarifying question or a dig's brief, and a path list. */
const [SMALL_CALL, PATH_LIST] = [22, 33];
async function askedBeforeStart(who: StoryEncryptedOwner): Promise<string> {
  const tryRef = randomBytes(32).toString("hex");
  const chargedOn = new Date().toISOString().slice(0, 10);
  expect((await pools.system.query<{ outcome: string }>("SELECT identity.record_ask_clarify_try_charge($1,$2,NULL,NULL,$3,$4::date,$5,7,9,$6) AS outcome",
    [randomUUID(), who.ownerRef, ASK_CLARIFY_SPEND_REF, chargedOn, SMALL_CALL, tryRef])).rows[0]!.outcome).toBe("RECORDED");
  await recordPreStartCharge(pools.system, { spendId: randomUUID(), ownerRef: who.ownerRef, grant: null, kind: "LIST",
    providerRef: preStartSpendRef("LIST", "deepinfra", "zai-org/GLM-5.3-Flash"), chargedOn, chargeMicros: PATH_LIST, inputTokens: 7, outputTokens: 9, tryRef });
  return tryRef;
}
const given = (who: StoryEncryptedOwner, tryRef: string, run: string) => inside(who, async () =>
  (await pools.runtime.query<{ given: number }>("SELECT identity.link_before_start_calls($1,$2,$3) AS given", [who.ownerRef, tryRef, run])).rows[0]!.given);
/** What the person is told: how much of their quota the calls before Start took, and whether this run took any. */
const beforeStart = (who: StoryEncryptedOwner, run: string) => inside(who, async () => {
  const read = (await pools.runtime.query<{ spent: string; quota: string }>(`SELECT identity.read_before_start_spent($1,now()-interval '1 hour',now()+interval '1 hour')::text AS spent,
    identity.read_run_quota_used_v2($1,$2) AS quota`, [who.ownerRef, run])).rows[0]!;
  return [Number(read.spent), read.quota];
});
const [COUNTED, GIVEN_BACK] = [[SMALL_CALL + PATH_LIST, "SOME"], [0, "NONE"]];
const finish = (run: string) => seeded([["UPDATE core.work_item SET state='DONE', claimed_by=NULL, claim_deadline=NULL WHERE run_id=$1", [run]]]);

describe("0279: the calls made before Start, through a hand-over (0277's rule)", () => {
  /** Each kind of work asked, its calls given to it, through the upload to its start in the new release; they count at every point. */
  async function handedOver(kinds: ReadonlyArray<"debate" | "private" | "public" | "copy">) {
    const page = await publishedDebate(await account());
    const work: Array<Readonly<{ who: StoryEncryptedOwner; run: string; tryRef: string }>> = [];
    for (const kind of kinds) {
      const who = await account();
      const tryRef = await askedBeforeStart(who);
      const run = kind === "debate" ? await pressed(OLD, who) : kind === "private" ? await privateDig(OLD, who)
        : kind === "public" ? await publicDig(OLD, who, page) : await copyDig(OLD, who, page);
      expect(await given(who, tryRef, run)).toBe(2);
      expect(await beforeStart(who, run)).toEqual(COUNTED);
      work.push({ who, run, tryRef });
    }
    await switchTo(NEW, OLD);
    for (const { who, run } of work) expect(await beforeStart(who, run)).toEqual(COUNTED);
    monthSpent = false;
    minuteLater();
    await expect(api(NEW).wakeWaitingRuns()).resolves.toMatchObject({ started: kinds.length, failed: 0 });
    for (const { who, run, tryRef } of work) {
      expect([await releaseNow(run), await one<number>("SELECT count(*)::int AS value FROM core.run_line($1)", [run])]).toEqual([NEW, 1]);
      expect(await beforeStart(who, run)).toEqual(COUNTED);
      // The link asked again after the hand-over gives nothing a second time: the calls are this run's already.
      expect(await given(who, tryRef, run)).toBe(0);
    }
    return work;
  }

  it("set aside by us after the start: they come back once, and stay back through the person's Continue in the older release and to the end", async () => {
    const work = await handedOver(["debate", "private", "public", "copy"]);
    await switchTo(OLD, NEW);
    expect(await postgresRunnerRetirementStore(runner, { releaseKey: NEW, workerId: "handover-test" }).setAsideOpenWork(NEW, "BACKSTOP")).toBe(4);
    for (const { who, run, tryRef } of work) {
      expect(await beforeStart(who, run)).toEqual(GIVEN_BACK);
      expect(await given(who, tryRef, run)).toBe(0);
      expect(await inside(who, () => new PostgresDigModelRepository(pools.runtime).continueFailedRun(who.ownerRef, run, OLD, 16))).toBe("RECORDED");
      expect([await releaseNow(run), await rows("identity.run_handover", "run_id", run)]).toEqual([OLD, 2]);
      expect(await beforeStart(who, run)).toEqual(GIVEN_BACK);
      await finish(run);
      expect(await beforeStart(who, run)).toEqual(GIVEN_BACK);
    }
  }, 300_000);

  it("finished in the new release: they stay counted", async () => {
    for (const { who, run } of await handedOver(["debate", "private", "public", "copy"])) {
      await finish(run);
      expect(await beforeStart(who, run)).toEqual(COUNTED);
    }
  }, 300_000);

  it("stopped on our side in the new release: counted while it can still continue, back once when it is ended", async () => {
    const reason = "RUNNER_EXECUTION_FAILED:PROVIDER_PAGE_TEXT_UNPLACED";
    const failure = { code: "PROVIDER_PAGE_TEXT_UNPLACED", step: "ARGUING", pathRef: "b1", callSiteKey: "JUDGE", place: ["packages/providers/src/sent-form.ts:10 unplaced"], refusedPromptId: null };
    const items = new WorkItemRepository(runner, { releaseKey: NEW, workerId: "handover-test" });
    for (const { who, run } of await handedOver(["debate", "private"])) {
      const workItemId = await one<string>("SELECT work_item_id AS value FROM core.work_item WHERE run_id=$1", [run]);
      // The start, then the person's two Continues, each stopped on our side: the third time it is with the team.
      for (let stop = 0; stop < 3; stop += 1) {
        if (stop > 0) expect(await inside(who, () => new PostgresDigModelRepository(pools.runtime).continueFailedRun(who.ownerRef, run, null, null))).toBe("RECORDED");
        await seeded([["UPDATE core.work_item SET state='CLAIMED', claimed_by='handover-test', claim_deadline=clock_timestamp()+interval '5 minutes' WHERE run_id=$1", [run]]]);
        expect(await items.recordTerminalFailure({ runId: run, workItemId, reason, failure } as never)).toBe(true);
        expect(await beforeStart(who, run)).toEqual(COUNTED);
      }
      expect((await one<{ outcome: string }>("SELECT core.end_failed_run_internal($1,$2,$3,'WAITED_A_YEAR','YEAR',NULL,NULL) AS value", [run, reason, RUN_STOP_CODES_NOT_OURS])).outcome).toBe("ENDED");
      expect(await beforeStart(who, run)).toEqual(GIVEN_BACK);
    }
  }, 300_000);

  it("a waiting dig closed when its turn comes in the new release: they come back", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const page = await publishedDebate(ana);
    const work: Array<readonly [StoryEncryptedOwner, string]> = [];
    for (const [who, press] of [[bo, () => publicDig(OLD, bo, page)], [cy, () => privateDig(OLD, cy)]] as const) {
      const tryRef = await askedBeforeStart(who);
      const run = await press();
      expect(await given(who, tryRef, run)).toBe(2);
      work.push([who, run]);
    }
    await takeBack(page);
    await seeded([["UPDATE core.run SET discovered_panel=(SELECT jsonb_agg(m || jsonb_build_object('model_id', 'gone:' || (m->>'model_id'))) FROM jsonb_array_elements(discovered_panel) m) WHERE run_id=$1", [work[1]![1]]]]);
    await switchTo(NEW, OLD);
    for (const [who, run] of work) expect(await beforeStart(who, run)).toEqual(COUNTED);
    monthSpent = false;
    minuteLater();
    await expect(api(NEW).wakeWaitingRuns()).resolves.toMatchObject({ started: 0, failed: 2 });
    for (const [who, run] of work) expect(await beforeStart(who, run)).toEqual(GIVEN_BACK);
  }, 300_000);

  it("a debate asked again as a new run, because its AIs are gone: they follow it, counted when it finishes and back when it is set aside", async () => {
    for (const end of ["finished", "set aside"] as const) {
      const bo = await account();
      const tryRef = await askedBeforeStart(bo);
      const run = await pressed(OLD, bo);
      expect(await given(bo, tryRef, run)).toBe(2);
      await seeded([["UPDATE core.run SET discovered_panel=(SELECT jsonb_agg(m || jsonb_build_object('model_id', 'gone:' || (m->>'model_id'))) FROM jsonb_array_elements(discovered_panel) m) WHERE run_id=$1", [run]]]);
      await switchTo(NEW, OLD);
      monthSpent = false;
      minuteLater();
      await expect(api(NEW).wakeWaitingRuns()).resolves.toMatchObject({ started: 1, failed: 0 });
      const next = await one<string>("SELECT new_run_id AS value FROM core.run_supersession WHERE old_run_id=$1", [run]);
      expect(await rows("identity.run_handover", "run_id", run)).toBe(0);
      expect(await beforeStart(bo, next)).toEqual(COUNTED);
      if (end === "finished") await finish(next);
      await switchTo(OLD, NEW);
      expect(await postgresRunnerRetirementStore(runner, { releaseKey: NEW, workerId: "handover-test" }).setAsideOpenWork(NEW, "BACKSTOP")).toBe(end === "finished" ? 0 : 1);
      expect(await beforeStart(bo, next)).toEqual(end === "finished" ? COUNTED : GIVEN_BACK);
      monthSpent = true;
      minuteLater();
    }
  }, 300_000);
});

describe("0279's functions", () => {
  const start = (run: string, release: string, version: number, pool: Pick<Pool, "query"> = database.pool) =>
    pool.query<{ outcome: string }>("SELECT identity.start_waiting_run_in_release($1,now(),$2,$3) AS outcome", [run, release, version]).then((read) => read.rows[0]!.outcome);
  const hop = (run: string, release: string, version: number) =>
    database.pool.query<{ outcome: string }>("SELECT identity.record_run_handover($1,$2,$3) AS outcome", [run, release, version]).then((read) => read.rows[0]!.outcome);

  it("start only a waiting run, only in the current release, only on a version it passed, and write nothing otherwise", async () => {
    const [bo, cy] = [await account(), await account()];
    const run = await pressed(OLD, bo);
    expect(await start(run, NEW, 17)).toBe("NOT_CURRENT");
    await switchTo(NEW, OLD);
    expect(await start(run, NEW, 16)).toBe("VERSION_NOT_PASSED");
    expect(await start(randomUUID(), NEW, 17)).toBe("NOT_WAITING");
    await expect(start(run, "legacy", 17)).rejects.toMatchObject({ message: "RUN_HANDOVER_INVALID" });
    // Another person's request, or their own login outside any request, moves nothing of hers.
    expect(await inside(cy, () => start(run, NEW, 17, pools.runtime))).toBe("NOT_WAITING");
    expect([await waits(run), await rows("identity.run_handover", "run_id", run)]).toEqual([true, 0]);
    expect(await start(run, NEW, 17, pools.roomDecision)).toBe("STARTED");
    expect(await start(run, NEW, 17, pools.roomDecision)).toBe("NOT_WAITING");
    expect(await rows("identity.run_handover", "run_id", run)).toBe(1);
  }, 300_000);

  it("the hop alone, for a run whose move another definer has found right: MOVED once, then ALREADY; a run of the same release on another version is said, not moved", async () => {
    const bo = await account();
    const run = await pressed(OLD, bo);
    await switchTo(NEW, OLD);
    expect(await hop(run, NEW, 17)).toBe("MOVED");
    expect(await hop(run, NEW, 17)).toBe("ALREADY");
    expect(await hop(randomUUID(), NEW, 17)).toBe("NOT_FOUND");
    await seeded([["INSERT INTO register.settings_verdict (release_key,register_version,verdict,digest) VALUES ($1,16,'PASS',$2)", [NEW, "d".repeat(64)]]]);
    expect(await hop(run, NEW, 16)).toBe("VERSION_FIXED");
    expect((await database.pool.query("SELECT hop,from_release_key,from_register_version::int AS from_version,to_release_key,to_register_version::int AS to_version FROM identity.run_handover WHERE run_id=$1", [run])).rows)
      .toEqual([{ hop: 1, from_release_key: OLD, from_version: 16, to_release_key: NEW, to_version: 17 }]);
  }, 300_000);

  it("a dig's place: null for a debate and for someone else's dig, open for a private dig; on a private copy, gone when a review hid what it stands on or the copy was deleted", async () => {
    const [ana, bo, cy, di] = [await account(), await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const [plain, dig, copy] = [await pressed(OLD, bo), await privateDig(OLD, cy), await copyDig(OLD, di, debate)];
    const place = (run: string) => new RunWaitRepository(pools.runtime).readWaitingDig(pools.roomDecision, run);
    expect([await place(plain), await place(dig), await place(copy)]).toEqual([null, "OPEN", "OPEN"]);
    expect(await inside(bo, () => new RunWaitRepository(pools.runtime).readWaitingDig(pools.runtime, dig))).toBeNull();
    expect(await inside(cy, () => new RunWaitRepository(pools.runtime).readWaitingDig(pools.runtime, dig))).toBe("OPEN");
    // Ana's own public dig, one di dug on inside her copy, taken off the page by a review: a copy's dig on it has nothing to stand on.
    const shownOn = await publishedDebate(ana);
    const shown = await createEncryptedStoryRun(database.pool, ana, "Would a night ferry pay?");
    const [pageRow, publicRef] = [randomUUID(), randomUUID()];
    await seeded([
      [`INSERT INTO identity.public_contribution (dig_run_id,owner_ref,publication_ref,root_run_id,parent_run_id,position_ref,outcome,check_ref,checked_at)
        VALUES ($1,$2,$3,$4,$4,'b1','ALLOWED',$5,clock_timestamp())`, [shown, ana.ownerRef, shownOn.ref, shownOn.root, randomUUID()]],
      [`INSERT INTO identity.path_update_turn (update_id,run_id,owner_ref,parent_run_id,position_ref,kind,climb_step,cause_kind,cause_id,taken_at)
        VALUES ($1,$2,$3,$4,'b1','PUBLIC_DIG',0,'DIG_SETTLED',NULL,clock_timestamp())`, [pageRow, shown, ana.ownerRef, shownOn.root]],
      [`INSERT INTO identity.public_debate_update (publication_ref,update_seq,update_id,kind,position_ref,dig_run_id,content_ciphertext)
        VALUES ($1,1,$2,'PATH','b1',$3,'{"v":"1"}'::jsonb)`, [shownOn.ref, pageRow, shown]],
      ["INSERT INTO identity.public_update_ref (update_id, public_ref) VALUES ($1,$2)", [pageRow, publicRef]]]);
    const onIt = await copyDig(OLD, di, shownOn, { run: shown, ref: publicRef });
    expect(await place(onIt)).toBe("OPEN");
    await seeded([[`INSERT INTO identity.public_review_event (publication_ref,revision,action,piece_kind,piece_id,actor_staff_id,operation_id,request_sha256)
      VALUES ($1,1,'REMOVE_DIG','DIG',$2,$3,$4,$5)`, [shownOn.ref, shown, randomUUID(), randomUUID(), "e".repeat(64)]]]);
    expect(await place(onIt)).toBe("PARENT_GONE");
    await takeBack(debate);
    expect(await place(copy)).toBe("NOT_PUBLIC");
  }, 300_000);

  it("only the API's login may start a run or read a dig's place, and nobody may record a hop", async () => {
    for (const role of ["public", "debateai_runtime", "debateai_billing_runtime", "debateai_authorization_runtime", "debateai_erasure_runtime", "debateai_replay", "debateai_data_export_worker"]) {
      const may = async (name: string) => one<boolean>("SELECT has_function_privilege($1,$2,'EXECUTE') AS value", [role, name]);
      expect([role, await may("identity.record_run_handover(uuid,text,bigint)"), await may("identity.start_waiting_run_in_release(uuid,timestamptz,text,bigint)"), await may("identity.read_waiting_dig(uuid)")])
        .toEqual([role, false, role === "debateai_billing_runtime", role === "debateai_billing_runtime"]);
    }
  });

  it("applies a second time over itself", async () => {
    await database.pool.query(await readFile(new URL("../../migrations/0279_waiting_run_handover.sql", import.meta.url), "utf8"));
  });
});
