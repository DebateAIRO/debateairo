// Migration 0294 on real PostgreSQL, on the product's own logins: a debate or dig whose AIs cannot be reached waits for them in the line, and
// the waker starts it when they can, without asking any AI. The AIs are made up: `world` says who answers, and every check of an AI is
// written down with the gate's count, so "the waker asked nobody" is counted, not assumed. Proven here: the wait at Start and the start
// after; a waiting run holds nobody else's debate back; five waits a person; what changed meanwhile (the month, the public debate); an
// upload with a waiting debate, a waiting dig and a running one; a spell that opens, closes and returns; the gates' day used up; the
// step's own functions, their counts and who may call what. Every person, debate and dig is made up.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PostgresAskApplication } from "@debateai/api";
import { costEnvelopeDay, PostgresModelSpendStore, readRunQuotaUsed, withSpendDecisionLock, type PersonWindow } from "@debateai/budget";
import { PublicDebateSchema, type AskRequest, type Session } from "@debateai/contract";
import { ContentCipher, FileRunContentKeyStore, FileUserDekStore, MemoryPublicationKeyStore, PublicationCipher, generateDek, hashToken, loadKek } from "../../packages/crypto/src/index.js";
import { PostgresDebateDeletionRepository } from "../../packages/db/src/debate-deletion.js";
import { configureContentEncryption, contentCipherFor, crossAccountPool, EntitlementRepository, migrate, PostgresPublicTreeRepository, ProviderProbeRepository,
  PostgresRightNowRepository, RunWaitRepository } from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import { LedgerRepository } from "@debateai/ledger";
import { parsePreviewProviderTestConfig, previewModelRow, type PreviewGateRemaining, type PreviewGateState } from "@debateai/providers";
import { createWaitingAis, WAITING_PANEL_EVIDENCE } from "../../apps/api/src/waiting-for-ais.js";
import { PREVIEW_UNFINISHED_RUNS_SQL, previewUnfinishedRunFrom, type PreviewBudgetGateSettings } from "../../apps/api/src/preview-budget-estimate.js";
import { inAccountRequest, provisionRlsLogins, runnerPoolOrSuperuser, seedLiveSession, type ApiTestPools, type RlsLogins } from "../support/rls-logins.js";
import { persistTerminalRun } from "../support/settledRun.js";
import { createEncryptedStoryRun, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";
import { waitingLineApi, type WaitingLineApiInput } from "../support/waitingLineApi.js";

// Built from pieces, so no line pairs a *_KEY name with a literal (gitleaks).
const OLD = ["r16", "0123456789ab"].join("-");
const NEW = ["r17", "0123456789ab"].join("-");
const MONTH = 100_000;
const FACTS = { facts: [], residualObjections: [], badges: [], conditionMarks: ["DEFECT"], reversalPoint: "none",
  buildsOnPrevious: { value: false, answerRef: null }, memoryDisclosure: null } as const;
const GLM = "zai-org/GLM-5.3-Flash";
const DEEPSEEK = "deepseek-ai/DeepSeek-V4.1-Flash-1017";
const CONFIG = parsePreviewProviderTestConfig(JSON.stringify({ deployment: "v3-preview", free_model_ids: [GLM, DEEPSEEK], premium_model_ids: [GLM, DEEPSEEK], requested_thinking_level: "high",
  budget_socket: "/run/debateai-v3-preview/provider-budget.sock", scope_id: "waiting-for-ais-fixture" }))!;
const ADDRESSES = [GLM, DEEPSEEK].map((model) => ({ providerRef: `fixture:${model}`, maker: previewModelRow(model)!.maker, model }));

let database: TestDatabase;
let logins: RlsLogins | undefined;
let pools: ApiTestPools;
let secretRoot: string;
let runKeys: FileRunContentKeyStore;
let userDeks: FileUserDekStore;
const kek = generateDek();
let now = new Date("2034-05-01T10:00:00.000Z");
let monthSpent = false;
const users = new Map<string, string>();
const tokens = new Map<string, string>();
const publicationCipher = new PublicationCipher(new MemoryPublicationKeyStore(loadKek(generateDek())));

/** Who answers, what the one gate has counted and whether it clears that by itself, and what is left of its day. `asked` is every check of an AI anyone sent. */
const world = { clears: true, down: new Set<string>(), count: 0, halted: false, dayLeft: true, asked: [] as string[], lookups: 0 };
const GATE = previewModelRow(GLM)!.provider;
const stateOf = (): PreviewGateState => ({ provider: GATE, state: world.halted ? "halted" : "active", reason: null, haltedAt: null, activatedAt: null, openUntilUtc: null,
  windowOpen: true, today: "2034-05-01", enabledModels: [GLM, DEEPSEEK], halts: [], haltsTotal: 0, haltEntry: null, reopens: [], serverCommand: "none",
  reopen: { offered: false, allowedNow: false, refusal: null, usedToday: 0, dayLimit: 0 },
  counts: { today_posts: 0, max_paid_posts_per_day: 1_000, today_booked_max: 0, today_unbilled_releases: 0, today_uncertain: 0, today_refused_or_lost: 0,
    today_undelivered: 0, undelivered_streak: 0, today_vendor_cost_unreported: 0, vendor_cost_unreported_streak: 0, unsent_streak: world.count, in_flight: 0 },
  ...(world.clears ? { trials: { clearsFrom: 1 } as unknown as NonNullable<PreviewGateState["trials"]> } : {}) });
/** The gate's own small call to its company, which nobody's debate sends: answered, its count is gone; not answered, nothing changes. */
const gateAsks = (): void => { if (world.down.size < ADDRESSES.length) world.count = 0; };
/** One health check of one AI, as a Start or a pickup sends it: the gate counts it when it never reaches the company. */
async function check(model: string): Promise<boolean> {
  // Each check at its own moment, so the newest is never in doubt.
  now = new Date(now.getTime() + 1);
  world.asked.push(model);
  const up = !world.down.has(model) && !world.halted;
  if (!world.halted) world.count = up ? 0 : world.count + 1;
  if (world.count >= 5) world.halted = true;
  const address = ADDRESSES.find((entry) => entry.model === model)!;
  await new ProviderProbeRepository(crossAccountPool(pools.runtime, "X37")).record({ probeEvidenceRef: randomUUID(), providerRef: address.providerRef, maker: address.maker,
    state: up ? "HEALTHY" : "ABSENT", modelId: up ? model : null, failureCode: up ? null : "PROVIDER_PROBE_TIMED_OUT", probedAt: now });
  return up;
}
/** What the runner does first with a started run, a second after its start: each AI of its panel once. */
const pickup = async (): Promise<void> => {
  now = new Date(now.getTime() + 1_000);
  for (const { model } of ADDRESSES) await check(model);
};
const TERMS = Object.freeze({ roleModels: { answerWriter: GLM, answerChecker: DEEPSEEK, storyteller: GLM, storyChecker: DEEPSEEK }, roleProviderRefs: [], storyRounds: 2,
  callOutputTokens: { debate: 8192, storyteller: 32_768, storytellerRetry: 65_536, storyChecker: 8192 }, maxCooldownHoldsPerRun: 1 });
const ROOM: PreviewBudgetGateSettings = Object.freeze({ ...TERMS, askProbeModelIds: [], readUnfinishedRuns: async () => [], termsForVersion: async () => TERMS,
  remaining: { [GATE]: async (): Promise<PreviewGateRemaining> => {
    world.lookups += 1;
    if (world.halted) throw new TypedDomainError("PREVIEW_GATE_UNREACHABLE", "test");
    return { state: "active", windowOpen: true, remainingNanoUsd: world.dayLeft ? 10n ** 15n : 0n, remainingCalls: world.dayLeft ? 10_000_000 : 0,
      maxConcurrentCalls: 0, largestReservationNanoUsd: 0n, enabledModels: [GLM, DEEPSEEK] };
  } } });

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


const month = (): readonly PersonWindow[] => [Object.freeze({ scope: "PERSON_MONTH" as const, limitMicros: MONTH,
  periodStart: monthSpent ? new Date(now.getTime() - 86_400_000 * 20) : now, resetsAt: new Date(now.getTime() + 86_400_000), closeBasisPoints: 9_500, finishBasisPoints: 11_500 })];

let addresses: readonly (typeof ADDRESSES)[number][] = ADDRESSES;
/** One process of a release; every call here is a new one, so nothing it does rests on what an earlier one remembers. */
function api(release: string, input: WaitingLineApiInput = {}): PostgresAskApplication {
  const known = createWaitingAis({ addresses, gates: { [GATE]: { state: async () => stateOf() } },
    readLatest: (refs) => new ProviderProbeRepository(pools.runtime).readLatest(refs),
    readAbsentSince: (ref) => new RunWaitRepository(pools.runtime).absentSince(ref), clock: () => now });
  return waitingLineApi(pools, { release, now: () => now, month }, { ...input, extra: {
    previewProviderTestConfig: CONFIG, previewAsksOpen: true, previewBudgetGate: ROOM, waitingAis: known,
    roleRotation: { readCounts: async () => ({}) as never },
    resolveDiscoveredPanel: async (models = []) => {
      const up: string[] = [];
      for (const model of models) if (await check(model)) up.push(model);
      return Object.assign(ADDRESSES.filter((entry) => up.includes(entry.model)).map((entry) => ({ provider_ref: entry.providerRef, maker: entry.maker,
        model_id: entry.model, probe_evidence_ref: randomUUID(), probed_at: now.toISOString() })), { busyModelIds: models.filter((model) => !up.includes(model)) });
    }, ...input.extra } });
}

const ASK: AskRequest = {
  question_line: "Would winter ridership fill the second pier?", risk_tier: "casual", tier_source: "ASKER", tier_provenance_ref: "asker-declaration:waits-for-ais",
  composition_budget_tier: "low", depth_params: { depth: 1, depthMode: "adaptive", scrutiny: "standard", answerLength: "standard" },
  decision_scope: "waiting for AIs test", as_of: "2026-10-22T00:00:00.000Z", steering_presets: [], plan_tier: "free", steering_annotations: [], may_wait: true
};
const sessionOf = (who: StoryEncryptedOwner): Session => ({ asker_id: `owner:${who.ownerRef}`, session_id: who.sessionId, caller_scope: "ASKER",
  ownership_provenance: "server_session", provisional_identity_model: false } as unknown as Session);
const press = (who: StoryEncryptedOwner, more: Partial<AskRequest> = {}, input: WaitingLineApiInput = {}, release = OLD) => inside(who, () =>
  api(release, input).submit({ ...ASK, ...more }, sessionOf(who), { kind: "server", userId: who.userId, ownerRef: who.ownerRef }));
const read = (who: StoryEncryptedOwner, run: string) => inside(who, () => api(OLD).readRun(run, sessionOf(who), { ownerRef: who.ownerRef, legacyAskerId: null }));
/** The waker's next look, a minute later: what it started, and what it asked of anyone (nobody, ever). */
async function tick(release = OLD): Promise<readonly string[]> {
  now = new Date(now.getTime() + 60_000);
  const [asked, count, dispatched]: [number, number, string[]] = [world.asked.length, world.count, []];
  await api(release, { dispatched }).wakeWaitingRuns();
  expect(world.asked, "the waker asked an AI").toHaveLength(asked);
  expect(world.count, "the waker moved the gate's count").toBe(count);
  return dispatched;
}
const later = (minutes: number): void => { now = new Date(now.getTime() + minutes * 60_000); };
/** Someone else's debate gets an answer from every AI: the gate's count is gone and the last check of each is good. */
const othersAreAnswered = async (): Promise<void> => { world.down.clear(); await pickup(); };
const one = async <T>(sql: string, values: readonly unknown[] = []): Promise<T> => (await database.pool.query<{ value: T }>(sql, [...values])).rows[0]!.value;
const waits = (run: string) => one<boolean>("SELECT EXISTS (SELECT 1 FROM core.run_waiting_v WHERE run_id=$1) AS value", [run]);
const forAis = (run: string) => one<string | null>("SELECT core.run_waits_for_ais($1) AS value", [run]);
const reason = (run: string) => one<string>("SELECT waits_for AS value FROM core.run_waiting_v WHERE run_id=$1", [run]);
const marks = async (run: string) => (await database.pool.query<{ waits_for: string }>("SELECT waits_for FROM core.run_ais_wait WHERE run_id=$1 ORDER BY mark_no", [run])).rows.map((row) => row.waits_for);
const jobs = async (run: string) => (await database.pool.query<{ state: string; terminal_reason: string | null }>(
  "SELECT state, terminal_reason FROM core.work_item WHERE run_id=$1 ORDER BY created_at_seq", [run])).rows;
const rows = (relation: string, run: string) => one<number>(`SELECT count(*)::int AS value FROM ${relation} WHERE run_id=$1`, [run]);
const switchTo = async (release: string, from: string | null) => {
  if (await one<string | null>("SELECT (SELECT state FROM core.read_release_state($1)) AS value", [release]) !== "STAGED") {
    await database.pool.query("SELECT core.record_release_event($1,'STAGED','test',NULL)", [release]);
  }
  await database.pool.query("SELECT core.record_release_switch($1,$2,now(),'test',NULL)", [release, from]);
};

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  secretRoot = await mkdtemp(join(tmpdir(), "debateai-waiting-for-ais-"));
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
  for (const release of [OLD, NEW]) await database.pool.query("SELECT core.record_release_event($1,'STAGED','test',NULL)", [release]);
  await switchTo(OLD, null);
}, 600_000);

afterAll(async () => {
  await logins?.end();
  await database?.stop();
  if (secretRoot !== undefined) await rm(secretRoot, { recursive: true, force: true });
});

beforeEach(async () => {
  vi.restoreAllMocks();
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  if (await one<string>("SELECT release_key AS value FROM core.read_current_release()") !== OLD) await switchTo(OLD, NEW);
  await seeded([["UPDATE core.work_item SET state='DONE', claimed_by=NULL, claim_deadline=NULL WHERE state IN ('READY','CLAIMED')", []],
    ["INSERT INTO core.run_wait_start (run_id, started_at) SELECT run_id, clock_timestamp() FROM core.run_waiting_v", []],
    ["INSERT INTO core.run_line_restart (return_no, started_at) SELECT max(return_no), '2000-01-01' FROM core.run_line_return WHERE core.run_is_back_in_line(run_id) GROUP BY run_id", []]]);
  later(24 * 60);
  Object.assign(world, { clears: true, count: 0, halted: false, dayLeft: true, asked: [], lookups: 0 });
  world.down.clear();
  addresses = ADDRESSES;
  monthSpent = false;
  await pickup();
});

describe("0294: gates that do not clear their own counts", () => {
  it("nobody is offered to wait, a debate that waited for its month starts without a look, and so does one that waited for AIs", async () => {
    const [ana, bo] = [await account(), await account()];
    world.down.add(DEEPSEEK).add(GLM);
    const waited = (await press(ana)).run_ref;
    world.clears = false;
    world.count = 0;
    await expect(press(bo)).rejects.toMatchObject({ code: "ASK_PLAN_TIER_MODEL_UNAVAILABLE" });
    world.down.delete(GLM);
    await expect(press(bo)).rejects.toMatchObject({ code: "ASK_ONE_COMPANY_NOTICE_REQUIRED" });
    // Asked to wait on that notice, it is not shown the notice again.
    await expect(press(bo, { wait_for_others: true })).rejects.toMatchObject({ code: "ASK_PLAN_TIER_MODEL_UNAVAILABLE" });
    world.down.clear();
    monthSpent = true;
    const month = await press(bo);
    expect(month).toMatchObject({ status: "WAITING" });
    expect(month).not.toHaveProperty("waits_for_ais");
    monthSpent = false;
    // Nobody but another debate's call would ever clear this count, so nobody waits for it.
    world.count = 3;
    later(24 * 60);
    expect([...await tick()].sort()).toEqual([waited, month.run_ref].sort());
    expect(await marks(month.run_ref)).toEqual([]);
  });
});

describe("0294: a debate whose AIs cannot be reached waits for them and starts on its own", () => {
  it("waits instead of being refused, uses nothing, is told to its person, and starts once two companies answer again", async () => {
    const ana = await account();
    world.down.add(DEEPSEEK).add(GLM);
    const accepted = await press(ana);
    expect(accepted).toMatchObject({ status: "WAITING", waits_for_ais: "BUSY" });
    expect(accepted).not.toHaveProperty("waits_for");
    const run = accepted.run_ref;
    expect([await forAis(run), await reason(run), await marks(run)]).toEqual(["BUSY", "PERSON", ["BUSY"]]);
    expect(await read(ana, run)).toMatchObject({ state: "WAITING", waits_for_ais: "BUSY" });
    // Its panel is the plan's whole line-up, never checked, so whichever AIs are back take part.
    expect((await one<{ model_id: string; probe_evidence_ref: string }[]>("SELECT discovered_panel AS value FROM core.run WHERE run_id=$1", [run]))
      .map((member) => [member.model_id, member.probe_evidence_ref])).toEqual([[GLM, WAITING_PANEL_EVIDENCE], [DEEPSEEK, WAITING_PANEL_EVIDENCE]]);
    for (let minute = 0; minute < 20; minute += 1) expect(await tick()).toEqual([]);
    expect([await rows("ledger.model_spend_hold", run), await rows("ledger.model_spend", run), await jobs(run)]).toEqual([0, 0, []]);
    // Its reason is written again now and then, so no release's line takes it for one whose wait is over.
    expect(await one<number>("SELECT count(*)::int AS value FROM core.run_wait_reason WHERE run_id=$1", [run])).toBe(3);
    await othersAreAnswered();
    expect(await tick()).toEqual([run]);
    expect([await waits(run), await rows("ledger.model_spend_hold", run), await rows("core.run_wait_start", run)]).toEqual([false, 1, 1]);
    expect(await tick()).toEqual([]);
  });

  it("a page that cannot show the wait is refused as before, and one company's AIs answering still asks its person", async () => {
    const ana = await account();
    world.down.add(DEEPSEEK).add(GLM);
    await expect(press(ana, { may_wait: undefined })).rejects.toMatchObject({ code: "ASK_PLAN_TIER_MODEL_UNAVAILABLE" });
    world.down.delete(GLM);
    await expect(press(ana)).rejects.toMatchObject({ code: "ASK_ONE_COMPANY_NOTICE_REQUIRED" });
    const accepted = await press(ana, { wait_for_others: true });
    expect(accepted).toMatchObject({ status: "WAITING", waits_for_ais: "ONE_COMPANY" });
    expect(await tick()).toEqual([]);
    expect(await forAis(accepted.run_ref)).toBe("ONE_COMPANY");
    await othersAreAnswered();
    expect(await tick()).toEqual([accepted.run_ref]);
  });

  it("holds nobody back: with one waiting for AIs, even past its next look, another person's debate starts at once", async () => {
    const [ana, bo] = [await account(), await account()];
    world.down.add(DEEPSEEK).add(GLM);
    const { run_ref: run } = await press(ana);
    later(25 * 60);
    await othersAreAnswered();
    expect(await new RunWaitRepository(pools.runtime).siteLineBlocking(now)).toBe(false);
    expect(await press(bo)).toMatchObject({ status: "QUEUED" });
    expect(await forAis(run)).toBe("BUSY");
    // The control: a run that waits for the site's day does hold a new one back.
    await database.pool.query("SELECT core.record_run_ais_wait($1,'REACHED',$2)", [run, now]);
    expect(await new RunWaitRepository(pools.runtime).siteLineBlocking(now)).toBe(true);
  });

  it("five of one person's can wait; the sixth is refused with its own reason, and nothing of it is written", async () => {
    const ana = await account();
    world.halted = true;
    for (let no = 0; no < 5; no += 1) expect(await press(ana)).toMatchObject({ waits_for_ais: "BUSY" });
    const before = await one<number>("SELECT count(*)::int AS value FROM core.run");
    await expect(press(ana)).rejects.toMatchObject({ name: "AskRefusal", code: "ASK_WAITING_LIMIT" });
    expect(await one<number>("SELECT count(*)::int AS value FROM core.run")).toBe(before);
    // One of a person's starts at each look, and their place in line is their order.
    world.halted = false;
    world.count = 0;
    await othersAreAnswered();
    expect(await tick()).toHaveLength(1);
  });

  it("the gates' day used up: the debate waits, and starts when a gate has room again", async () => {
    const ana = await account();
    world.dayLeft = false;
    const { run_ref: run, waits_for_ais: waitsFor } = await press(ana);
    expect(waitsFor).toBe("BUSY");
    expect(await tick()).toEqual([]);
    world.dayLeft = true;
    expect(await tick()).toEqual([run]);
  });
});

describe("0294: what the waker may do at a gate", () => {
  it("a spell that opens, closes and returns: it starts nothing at a gate that is shut or has counted, and the gate is never shut by it", async () => {
    const people = await Promise.all([account(), account(), account(), account(), account(), account()]);
    world.down.add(DEEPSEEK).add(GLM);
    const waiting: string[] = [];
    for (const who of people.slice(0, 2)) waiting.push((await press(who)).run_ref);
    // Two Starts of two AIs each: four calls counted. The next one would shut the gate, and the waker never makes it.
    expect(world.count).toBe(4);
    for (let minute = 0; minute < 90; minute += 1) expect(await tick()).toEqual([]);
    // Back for one debate, and gone again before the next look.
    await othersAreAnswered();
    world.down.add(DEEPSEEK).add(GLM);
    world.count = 2;
    expect(await tick()).toEqual([]);
    // The gate's own call was answered, and the last checks were good: everyone who waited starts in one look.
    world.down.clear();
    gateAsks();
    expect([...await tick()].sort()).toEqual([...waiting].sort());
    expect(await Promise.all(waiting.map(waits))).toEqual([false, false]);
    expect(world.halted).toBe(false);
  });

  it("one call that never arrived, a night without debates: the gate asks again by itself, and the debate starts", async () => {
    const ana = await account();
    world.down.add(DEEPSEEK).add(GLM);
    const { run_ref: run } = await press(ana);
    for (let minute = 0; minute < 40; minute += 1) { gateAsks(); expect(await tick()).toEqual([]); }
    world.down.clear();
    expect(await tick()).toEqual([]);
    gateAsks();
    expect(await tick()).toEqual([run]);
  });

  it("nobody else asks the AIs: after a quiet time one run alone starts, never a second beside it from any process, and longer waits follow longer spells", async () => {
    const [ana, bo] = [await account(), await account()];
    world.down.add(DEEPSEEK).add(GLM);
    await press(ana);
    await press(bo);
    const untilOneStarts = async (): Promise<readonly [readonly string[], number]> => {
      for (let minute = 1; minute <= 60; minute += 1) {
        const started = await tick();
        if (started.length > 0) return [started, minute];
      }
      return [[], 0];
    };
    // The gate counted the Starts; one of its own calls got through, and the company went again.
    world.count = 0;
    const [first, minutes] = await untilOneStarts();
    expect([first.length, minutes]).toEqual([1, 3]);
    // Two processes look at one moment, and one more after a restart: the first start is still out.
    now = new Date(now.getTime() + 60_000);
    const dispatched: string[] = [];
    await Promise.all([api(OLD, { dispatched }).wakeWaitingRuns(), api(OLD, { dispatched }).wakeWaitingRuns()]);
    expect(dispatched).toEqual([]);
    for (let minute = 0; minute < 10; minute += 1) expect(await tick()).toEqual([]);
    // Its runner found nobody there: two calls counted, the debate is closed, and the gate stays open.
    await pickup();
    await seeded([["UPDATE core.work_item SET state='FAILED', terminal_reason='RUN_SETUP_FAILED:TEST', claimed_by=NULL, claim_deadline=NULL WHERE run_id=$1", [first[0]!]]]);
    expect([world.count, world.halted]).toEqual([2, false]);
    for (let minute = 0; minute < 90; minute += 1) expect(await tick()).toEqual([]);
    // The company was away for a quarter of an hour by its checks, so the next try would have waited that long; it did.
    world.count = 0;
    expect(await untilOneStarts()).toEqual([[expect.any(String)], 1]);
  });

  it("two processes at the moment a try is due: one debate starts, not two", async () => {
    const people = [await account(), await account()];
    world.down.add(DEEPSEEK).add(GLM);
    for (const who of people) await press(who);
    world.count = 0;
    later(5);
    const dispatched: string[] = [];
    await Promise.all([api(OLD, { dispatched }).wakeWaitingRuns(), api(OLD, { dispatched }).wakeWaitingRuns()]);
    expect(dispatched).toHaveLength(1);
    // It asked its first AI and was answered: it is out no more, and the other may start.
    await seeded([["UPDATE core.work_item SET state='DONE', claimed_by=NULL, claim_deadline=NULL WHERE run_id=$1", [dispatched[0]!]]]);
    expect(await tick()).toHaveLength(1);
  });

  it("a debate that waited for its month and finds its AIs away is looked at once in that look", async () => {
    const ana = await account();
    monthSpent = true;
    const { run_ref: run } = await press(ana);
    monthSpent = false;
    world.count = 1;
    later(24 * 60);
    expect(await api(OLD).wakeWaitingRuns()).toMatchObject({ waiting: 1, started: 0, skipped: 1 });
    expect(await marks(run)).toEqual(["BUSY"]);
  });
});

describe("0294: what changed while it waited", () => {
  it("the month filled: it waits for the month as any debate does, and for AIs no more; back in the month with the AIs away, for them again", async () => {
    const ana = await account();
    world.down.add(DEEPSEEK).add(GLM);
    const { run_ref: run } = await press(ana);
    monthSpent = true;
    later(15);
    expect(await tick()).toEqual([]);
    expect([await forAis(run), await marks(run)]).toEqual([null, ["BUSY", "REACHED"]]);
    expect(await read(ana, run)).not.toHaveProperty("waits_for_ais");
    monthSpent = false;
    later(24 * 60);
    world.count = 2;
    expect(await tick()).toEqual([]);
    expect([await forAis(run), await marks(run)]).toEqual(["BUSY", ["BUSY", "REACHED", "BUSY"]]);
    // The day it waited for the month is not counted as a wait for AIs.
    expect((await new RunWaitRepository(pools.runtime).countWaitingForAis(now)).oldestSeconds).toBeLessThan(120);
    await othersAreAnswered();
    expect(await tick()).toEqual([run]);
  });

  it("an upload: a waiting debate and a waiting dig start in the new release as the same runs once the AIs are back, and the debate that ran through it is as it was", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const parked = (await press(cy)).run_ref;
    world.down.add(DEEPSEEK).add(GLM);
    const debate = (await press(ana)).run_ref;
    const { dig } = await publicDigOf(bo, cy);
    // How long they have waited is counted from when they took their places, straight through the upload and its undoing.
    const line = new RunWaitRepository(pools.runtime);
    const sinceTheyWait = async () => {
      const began = await one<Date>("SELECT min(waiting_since) AS value FROM core.run_wait WHERE run_id = ANY($1::uuid[])", [[debate, dig]]);
      const seconds = Math.floor((now.getTime() - began.getTime()) / 1_000);
      expect(await line.countWaitingForAis(now)).toEqual({ debates: 1, digs: 1, people: 2, oldestSeconds: seconds });
      return seconds;
    };
    later(5);
    expect(await sinceTheyWait()).toBeGreaterThanOrEqual(300);
    await switchTo(NEW, OLD);
    expect(await tick(NEW)).toEqual([]);
    expect([await forAis(debate), await forAis(dig)]).toEqual(["BUSY", "BUSY"]);
    await switchTo(OLD, NEW);
    expect(await tick(OLD)).toEqual([]);
    await switchTo(NEW, OLD);
    expect(await tick(NEW)).toEqual([]);
    // The new release looks at each whole and writes its reason again; that is no new beginning.
    later(6);
    expect(await tick(NEW)).toEqual([]);
    expect(await one<number>("SELECT count(*)::int AS value FROM core.run_wait_reason WHERE run_id = $1", [debate])).toBeGreaterThan(1);
    later(1);
    expect(await sinceTheyWait()).toBeGreaterThanOrEqual(720);
    await othersAreAnswered();
    expect([...await tick(NEW)].sort()).toEqual([debate, dig].sort());
    for (const run of [debate, dig]) expect(await one<string>("SELECT identity.run_release_now($1) AS value", [run])).toBe(NEW);
    expect([await one<string>("SELECT identity.run_release_now($1) AS value", [parked]), (await jobs(parked)).length]).toEqual([OLD, 1]);
  });

  it("the new release asks its AIs at other addresses: the debate is admitted again on the plan's own, without a check; the dig is closed, never started", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    world.down.add(DEEPSEEK).add(GLM);
    const debate = (await press(ana)).run_ref;
    const { dig } = await publicDigOf(bo, cy);
    await switchTo(NEW, OLD);
    addresses = ADDRESSES.map((entry) => ({ ...entry, providerRef: `moved:${entry.model}` }));
    world.count = 0;
    const started = await tick(NEW);
    expect(started).toHaveLength(1);
    expect(started).not.toContain(debate);
    expect(await one<string>("SELECT new_run_id::text AS value FROM core.run_supersession WHERE old_run_id=$1", [debate])).toBe(started[0]);
    expect(await jobs(dig)).toEqual([{ state: "FAILED", terminal_reason: "RUN_SETUP_FAILED:CHOICE_UNAVAILABLE" }]);
  });

  it("a debate admitted again on the plan's own AIs is looked at on those: only a try, it starts alone", async () => {
    const [ana, bo] = [await account(), await account()];
    world.down.add(DEEPSEEK).add(GLM);
    const debates = [(await press(ana)).run_ref, (await press(bo)).run_ref];
    await switchTo(NEW, OLD);
    addresses = ADDRESSES.map((entry) => ({ ...entry, providerRef: `moved:${entry.model}` }));
    // At its new address DeepSeek did not answer the last check, some minutes ago.
    await new ProviderProbeRepository(crossAccountPool(pools.runtime, "X37")).record({ probeEvidenceRef: randomUUID(), providerRef: `moved:${DEEPSEEK}`,
      maker: previewModelRow(DEEPSEEK)!.maker, state: "ABSENT", modelId: null, failureCode: "PROVIDER_PROBE_TIMED_OUT", probedAt: now });
    world.count = 0;
    later(5);
    expect(await tick(NEW)).toHaveLength(1);
    expect(await tick(NEW)).toEqual([]);
    expect(await one<number>("SELECT count(*)::int AS value FROM core.run_supersession WHERE old_run_id = ANY($1::uuid[])", [debates])).toBe(1);
  });

  it("its public debate hidden while the AIs are still away: the dig is closed with that reason at the next whole look", async () => {
    const [bo, cy] = [await account(), await account()];
    world.down.add(DEEPSEEK).add(GLM);
    const { dig, ref } = await publicDigOf(bo, cy);
    await database.pool.query("SELECT identity.public_review_apply($1,'HIDE',$2,NULL,NULL,NULL,NULL,NULL,0,$3,$4)",
      [randomUUID(), ref, randomUUID(), randomBytes(32).toString("hex")]);
    later(10);
    expect(await tick()).toEqual([]);
    expect(await jobs(dig)).toEqual([{ state: "FAILED", terminal_reason: "RUN_SETUP_FAILED:PUBLIC_DIG_UNDER_REVIEW" }]);
    expect(await waits(dig)).toBe(false);
  });
});

/** The runner's own login, and one job of a run taken by it, as its first claim takes it. */
const runnerLine = async () => new RunWaitRepository(await runnerPoolOrSuperuser(database));
const WORKER = "runner:waits-for-ais";
async function claimed(run: string, worker = WORKER): Promise<Readonly<{ runId: string; workItemId: string; workerId: string }>> {
  await seeded([["UPDATE core.work_item SET state='CLAIMED', claimed_by=$2, claim_deadline=clock_timestamp()+interval '5 minutes' WHERE run_id=$1 AND state='READY'", [run, worker]]]);
  return { runId: run, workItemId: await one<string>("SELECT work_item_id AS value FROM core.work_item WHERE run_id=$1", [run]), workerId: worker };
}
/** The run is picked up, finds its AIs away, and goes back in line. */
async function foundThemAway(run: string): Promise<void> {
  await pickup();
  expect(await (await runnerLine()).returnToLine({ ...await claimed(run), at: now })).toBe(true);
}
const inLine = (run: string) => one<boolean>("SELECT EXISTS (SELECT 1 FROM core.run_in_line_v WHERE run_id=$1) AS value", [run]);
const openRuns = async (who: StoryEncryptedOwner) => (await inside(who, () => api(OLD).readAnswerIndex(sessionOf(who), 50, 0, { ownerRef: who.ownerRef, legacyAskerId: null }))).open_runs
  .filter((run) => run.question_line === ASK.question_line).map((run) => [run.run_ref, run.state]);

describe("0294: a debate that started and found its AIs away goes back in line", () => {
  it("one that never waited: no job, no place, nothing used; it is shown as waiting; and it starts again as itself, as often as it takes", async () => {
    const [ana, bo] = [await account(), await account()];
    const { run_ref: run, status } = await press(ana);
    expect(status).toBe("QUEUED");
    const spend = new PostgresModelSpendStore(pools.runtime);
    const held = () => spend.readOwnerLiveHoldsMicros(ana.ownerRef);
    expect(await held()).toBeGreaterThan(0);
    world.down.add(DEEPSEEK).add(GLM);
    await foundThemAway(run);
    expect([await inLine(run), await forAis(run), await jobs(run), await held()]).toEqual([true, "BUSY", [], 0]);
    expect(await readRunQuotaUsed(database.pool, { ownerRef: ana.ownerRef, runId: run })).toBe("NONE");
    // Its place is the moment it started, in whole milliseconds: the site pages through the line by them, and a finer one would come back for ever.
    expect(await one<boolean>(`SELECT line.waiting_since = date_trunc('milliseconds', hold.opened_at) AS value FROM core.run_in_line_v AS line
      JOIN ledger.model_spend_hold AS hold ON hold.run_id = line.run_id WHERE line.run_id = $1`, [run])).toBe(true);
    // Its earlier release, which reads the line without this, sees a run that started, and leaves it alone.
    expect(await waits(run)).toBe(false);
    expect(await read(ana, run)).toMatchObject({ state: "WAITING", waits_for_ais: "BUSY" });
    expect(await openRuns(ana)).toEqual([[run, "WAITING"]]);
    expect(await new RunWaitRepository(pools.runtime).countWaitingForAis(now)).toMatchObject({ debates: 1, people: 1 });
    // The counts of each minute read 0123's view, which does not show it: so the site hands them the count above.
    const minute = new Date(Math.ceil(now.getTime() / 60_000) * 60_000);
    const { waiting } = await new PostgresRightNowRepository(pools.runtime).measure(minute, {}, null, minute, 100);
    expect(waiting.some(({ reason }) => reason === "AIS")).toBe(false);
    // It holds nobody else back, and the waker leaves it while the gate counts.
    expect(await new RunWaitRepository(pools.runtime).siteLineBlocking(now)).toBe(false);
    expect(world.count).toBe(2);
    expect(await tick()).toEqual([]);
    await othersAreAnswered();
    expect(await press(bo)).toMatchObject({ status: "QUEUED" });
    expect(await tick()).toEqual([run]);
    expect([await inLine(run), (await jobs(run)).map((job) => job.state), await rows("ledger.model_spend_hold", run), await rows("core.run_wait_start", run)])
      .toEqual([false, ["READY"], 1, 1]);
    expect(await read(ana, run)).toMatchObject({ state: "QUEUED" });
    expect(await held()).toBeGreaterThan(0);
    // Away again, and back again.
    world.down.add(DEEPSEEK).add(GLM);
    await foundThemAway(run);
    expect(await tick()).toEqual([]);
    await othersAreAnswered();
    expect(await tick()).toEqual([run]);
    expect([await one("SELECT count(*)::int AS value FROM core.run_line_return WHERE run_id=$1", [run]), await rows("ledger.model_spend_hold", run)]).toEqual([2, 1]);
  });

  it("a night of tries: each spell of the AIs costs its gate one pickup's checks at most, and the gate is never shut by a start", async () => {
    const [ana, bo] = [await account(), await account()];
    world.down.add(DEEPSEEK).add(GLM);
    const both = [(await press(ana)).run_ref, (await press(bo)).run_ref];
    let tries = 0;
    for (let minute = 0; minute < 240; minute += 1) {
      // The gate's own small call gets through now and then, while the AIs answer no debate.
      if (minute % 5 === 0) world.count = 0;
      const started = await tick();
      expect(started.length).toBeLessThanOrEqual(1);
      for (const run of started) { tries += 1; expect(both).toContain(run); await foundThemAway(run); }
      expect([world.count <= 2, world.halted]).toEqual([true, false]);
    }
    expect(tries).toBeGreaterThan(0);
    // The longer they are away, the longer the line lets them rest: about a try in a quarter of an hour, not one a minute.
    expect(tries).toBeLessThanOrEqual(20);
    expect(await Promise.all(both.map(inLine))).toEqual([true, true]);
    await othersAreAnswered();
    expect([...await tick()].sort()).toEqual([...both].sort());
  });

  it("started again, it is out like any start: the other waits until it asked its first AI", async () => {
    const [ana, bo] = [await account(), await account()];
    const { run_ref: run } = await press(ana);
    world.down.add(DEEPSEEK).add(GLM);
    await foundThemAway(run);
    await press(bo);
    world.count = 0;
    later(20);
    const first = await tick();
    expect(first).toHaveLength(1);
    world.count = 0;
    expect(await tick()).toEqual([]);
    const client = await pools.roomDecision.connect();
    try { expect(await new RunWaitRepository(pools.runtime).startsOut(client, now)).toBe(1); } finally { client.release(); }
  });

  it("an upload while it is back in line: the same debate goes on in the new release; where its AIs are gone from that release, it is closed", async () => {
    const [ana, bo] = [await account(), await account()];
    const [kept, gone] = [(await press(ana)).run_ref, (await press(bo)).run_ref];
    world.down.add(DEEPSEEK).add(GLM);
    await foundThemAway(kept);
    await switchTo(NEW, OLD);
    await othersAreAnswered();
    expect(await tick(NEW)).toEqual([kept]);
    expect([await one<string>("SELECT identity.run_release_now($1) AS value", [kept]), await rows("ledger.model_spend_hold", kept)]).toEqual([NEW, 1]);
    await switchTo(OLD, NEW);
    world.down.add(DEEPSEEK).add(GLM);
    await foundThemAway(gone);
    await switchTo(NEW, OLD);
    addresses = ADDRESSES.map((entry) => ({ ...entry, providerRef: `moved:${entry.model}` }));
    world.count = 0;
    later(20);
    expect(await tick(NEW)).toEqual([]);
    expect(await jobs(gone)).toEqual([{ state: "FAILED", terminal_reason: "RUN_SETUP_FAILED:CHOICE_UNAVAILABLE" }]);
    expect(await one<number>("SELECT count(*)::int AS value FROM core.run_supersession WHERE old_run_id=$1", [gone])).toBe(0);
    expect(await readRunQuotaUsed(database.pool, { ownerRef: bo.ownerRef, runId: gone })).toBe("NONE");
  });

  it("where nothing can be handed over to the release in front, it is closed: no new debate ever takes its place", async () => {
    const ana = await account();
    const { run_ref: run } = await press(ana);
    world.down.add(DEEPSEEK).add(GLM);
    await foundThemAway(run);
    await switchTo(NEW, OLD);
    await othersAreAnswered();
    // The rule of which releases take a hand-over (waiting-handover.ts) says no.
    const test = RegExp.prototype.test;
    vi.spyOn(RegExp.prototype, "test").mockImplementation(function (this: RegExp, value: string) {
      return this.source === "^r[1-9][0-9]*-[0-9a-f]{12}$" && String(new Error().stack).includes("releaseTakesHandovers") ? false : test.call(this, value);
    });
    const debates = await one<number>("SELECT count(*)::int AS value FROM core.run");
    expect(await tick(NEW)).toEqual([]);
    vi.restoreAllMocks();
    expect(await jobs(run)).toEqual([{ state: "FAILED", terminal_reason: "RUN_SETUP_FAILED:CHOICE_UNAVAILABLE" }]);
    expect([await one<number>("SELECT count(*)::int AS value FROM core.run"), await one<number>("SELECT count(*)::int AS value FROM core.run_supersession WHERE old_run_id=$1", [run])])
      .toEqual([debates, 0]);
  });

  it("a dig goes back too, and starts again as the same dig on its public debate", async () => {
    const [bo, cy] = [await account(), await account()];
    world.down.add(DEEPSEEK).add(GLM);
    const { dig } = await publicDigOf(bo, cy);
    await othersAreAnswered();
    expect(await tick()).toEqual([dig]);
    world.down.add(DEEPSEEK).add(GLM);
    await foundThemAway(dig);
    expect(await new RunWaitRepository(pools.runtime).countWaitingForAis(now)).toMatchObject({ debates: 0, digs: 1 });
    await othersAreAnswered();
    expect(await tick()).toEqual([dig]);
    expect([await one<boolean>("SELECT identity.run_is_dig($1) AS value", [dig]), await rows("core.run_wait_start", dig)]).toEqual([true, 1]);
  });

  it("may not go back, and nothing is written: another worker, a lapsed claim, an AI already asked, no hold, or an account that closed", async () => {
    const line = await runnerLine();
    const refused = async (change: (job: Readonly<{ runId: string; workItemId: string; workerId: string }>, who: StoryEncryptedOwner) => Promise<object | void>) => {
      const ana = await account();
      const job = await claimed((await press(ana)).run_ref);
      const over = await change(job, ana) ?? {};
      expect(await line.returnToLine({ ...job, ...over, at: now })).toBe(false);
      expect([await rows("core.run_line_return", job.runId), await rows("core.run_wait", job.runId), (await jobs(job.runId)).map(({ state }) => state)]).toEqual([0, 0, ["CLAIMED"]]);
    };
    await refused(async () => ({ workerId: "runner:another" }));
    await refused(async ({ runId }) => seeded([["UPDATE core.work_item SET claim_deadline=clock_timestamp()-interval '1 second' WHERE run_id=$1", [runId]]]));
    await refused(async ({ runId }) => seeded([["INSERT INTO ledger.call_prompt (attempt_id, run_id, prompt_text) VALUES (gen_random_uuid(), $1, 'a prompt sent')", [runId]]]));
    // An answered call alone is enough, too: its prompt may have been taken off the record since.
    await refused(async ({ runId }) => seeded([[`INSERT INTO ledger.ledger_entry (sequence, run_id, attempt_id, action_kind, call_site_key, subject_item_id, stance_at_action, outcome, actor_ref, input_hash, contract_hash, started_at, finished_at)
      VALUES (ledger.allocate_sequence(),$1,gen_random_uuid(),'MODEL_CALL','JUDGE:x','report-1','UNASSIGNED','OK','provider-1','input','contract',now(),now())`, [runId]]]));
    await refused(async ({ runId }) => seeded([["DELETE FROM ledger.model_spend_hold WHERE run_id=$1", [runId]]]));
    await refused(async (_job, who) => seeded([["UPDATE identity.\"user\" SET state='suspended' WHERE owner_ref=$1", [who.ownerRef]]]));
  });

  it("of two starts at one moment one goes, and only its own login can call each part", async () => {
    const [ana, bo] = [await account(), await account()];
    const { run_ref: run } = await press(ana);
    world.down.add(DEEPSEEK).add(GLM);
    await foundThemAway(run);
    const line = new RunWaitRepository(pools.runtime);
    const start = async (runId = run) => {
      const client = await pools.roomDecision.connect();
      try {
        await client.query("BEGIN");
        const outcome = await line.startReturned(client, { runId, at: now, to: null });
        await client.query("COMMIT");
        return outcome;
      } finally { client.release(); }
    };
    expect(await inside(bo, () => line.backInLine([run]))).toEqual(new Set());
    expect(await inside(ana, () => line.backInLine([run]))).toEqual(new Set([run]));
    expect((await Promise.all([start(), start()])).sort()).toEqual(["NOT_WAITING", "STARTED"]);
    // One that waits for its first start is in line, but not back in it: that start is 0279's.
    const { run_ref: first } = await press(ana, { question_line: "Would a second ferry fill?" });
    expect([await inLine(first), await start(first)]).toEqual([true, "NOT_WAITING"]);
    await expect(inside(ana, () => pools.runtime.query("SELECT core.return_run_to_line($1,$1,'w',now())", [run]))).rejects.toMatchObject({ code: "42501" });
    await expect(inside(ana, () => pools.runtime.query("SELECT * FROM core.runs_restarted_since(now())"))).rejects.toMatchObject({ code: "42501" });
    for (const table of ["core.run_line_return", "core.run_line_restart"]) {
      await expect(pools.roomDecision.query(`SELECT * FROM ${table}`)).rejects.toMatchObject({ code: "42501" });
      await expect(database.pool.query(`DELETE FROM ${table}`)).rejects.toThrow();
    }
  });
});

describe("0294: a person takes back a debate that is back in line", () => {
  const CANCELLED = "RUN_SETUP_FAILED:CANCELLED_BY_PERSON";
  /** A question the person keeps: its row alone, as sealed words nobody opens here. */
  async function keptQuestion(who: StoryEncryptedOwner): Promise<string> {
    const id = randomUUID();
    const sealed = JSON.stringify({ v: 1, keyId: `saved-question:${id}:v1`, nonce: "bm9uY2U", ct: "Y3Q", tag: "dGFn" });
    await seeded([["INSERT INTO identity.saved_question (saved_question_id,owner_ref,revision,title_ciphertext,content_ciphertext) VALUES ($1,$2,1,$3::jsonb,$3::jsonb)",
      [id, who.ownerRef, sealed]]]);
    return id;
  }
  const line = () => new RunWaitRepository(pools.runtime);
  const cancelled = (who: StoryEncryptedOwner, run: string) => inside(who, () => line().cancel(who.ownerRef, run));
  const hold = (who: StoryEncryptedOwner, question: string, run: string) => inside(who, () => line().holdQuestion(who.ownerRef, question, run));
  const away = async (who: StoryEncryptedOwner) => [...await inside(who, () => line().questionsAway(who.ownerRef))];
  const served = async (question: string) => (await new RunWaitRepository(pools.system).servedQuestions(100)).some((each) => each.savedQuestionId === question);
  const askedAnAi = (run: string) => seeded([["INSERT INTO ledger.call_prompt (attempt_id, run_id, prompt_text) VALUES (gen_random_uuid(), $1, 'a prompt sent')", [run]]]);
  /** A debate from a kept question that started at once, and found its AIs away before it asked any. */
  async function backAgain(who: StoryEncryptedOwner): Promise<Readonly<{ run: string; question: string }>> {
    const question = await keptQuestion(who);
    const { run_ref: run, status } = await press(who);
    expect(status).toBe("QUEUED");
    expect(await hold(who, question, run)).toBe("HELD");
    world.down.add(DEEPSEEK).add(GLM);
    await foundThemAway(run);
    return { run, question };
  }
  const lockWaits = (count: number) => vi.waitFor(async () => expect(await one<number>(
    "SELECT count(*)::int AS value FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND state='active'")).toBeGreaterThanOrEqual(count),
  { timeout: 60_000, interval: 20 });

  it("it never starts, nothing is used or held, a second press says the same, and its question is back", async () => {
    const ana = await account();
    const { run, question } = await backAgain(ana);
    expect([await away(ana), await served(question)]).toEqual([[question], false]);
    expect(await cancelled(ana, run)).toEqual({ outcome: "CANCELLED", questionKept: true });
    expect(await cancelled(ana, run)).toEqual({ outcome: "CANCELLED", questionKept: true });
    expect([await away(ana), await served(question), await inLine(run)]).toEqual([[], false, false]);
    await othersAreAnswered();
    expect(await tick()).toEqual([]);
    expect(await jobs(run)).toEqual([{ state: "FAILED", terminal_reason: CANCELLED }]);
    expect(await readRunQuotaUsed(database.pool, { ownerRef: ana.ownerRef, runId: run })).toBe("NONE");
    expect(await new PostgresModelSpendStore(pools.runtime).readOwnerLiveHoldsMicros(ana.ownerRef)).toBe(0);
    // Started again from there, under another debate: the first one's Cancel says nothing of it any more.
    const next = (await press(ana)).run_ref;
    expect(await hold(ana, question, next)).toBe("HELD");
    expect(await cancelled(ana, run)).toEqual({ outcome: "CANCELLED", questionKept: false });
    expect(await away(ana)).toEqual([question]);
  });

  /** The person's own Delete, as 0295 keeps it, and its first pass: the debate can be read by nobody any more. */
  async function deleteDebate(who: StoryEncryptedOwner, run: string): Promise<void> {
    const deletions = new PostgresDebateDeletionRepository(pools.erasure), grant = `waiting-delete-${randomUUID()}`;
    await seeded([[`INSERT INTO identity.step_up_grant (step_up_grant_id,token_hash,session_id,user_id,action,target_run_id,issued_at,expires_at)
      VALUES (gen_random_uuid(),$1,$2,$3,'DELETE_PRIVATE_DEBATE',$4,now(),now()+interval '10 minutes')`, [hashToken("step-up-grant", grant), who.sessionId, who.userId, run]]]);
    expect(await deletions.press({ runId: run, userId: who.userId, ownerRef: who.ownerRef, sessionId: who.sessionId, grantTokenHash: hashToken("step-up-grant", grant) }, 5_000)).toBe("KEPT");
    expect(await deletions.advance(run)).toMatchObject({ state: "MARKED" });
    expect(await one<boolean>("SELECT debate_deletion.is_leaving($1) AND NOT core.run_private_content_is_live($1) AS value", [run])).toBe(true);
  }

  it("taken back and then deleted: its kept question stays the person's, no pass takes it before or after, and started again it runs and is counted once", async () => {
    const ana = await account();
    const held = () => new PostgresModelSpendStore(pools.runtime).readOwnerLiveHoldsMicros(ana.ownerRef);
    const first = await backAgain(ana);
    // The same for one that waited from the first moment and never started.
    const waited = await press(ana);
    expect(waited).toMatchObject({ status: "WAITING", waits_for_ais: "BUSY" });
    const other = await keptQuestion(ana);
    expect(await hold(ana, other, waited.run_ref)).toBe("HELD");
    for (const { run, question } of [first, { run: waited.run_ref, question: other }]) {
      expect(await cancelled(ana, run)).toEqual({ outcome: "CANCELLED", questionKept: true });
      expect([(await away(ana)).includes(question), await served(question)]).toEqual([false, false]);
      await deleteDebate(ana, run);
      expect([(await away(ana)).includes(question), await served(question)]).toEqual([false, false]);
      expect(await jobs(run)).toEqual([{ state: "FAILED", terminal_reason: CANCELLED }]);
    }
    await othersAreAnswered();
    expect([await tick(), await held()]).toEqual([[], 0]);
    const next = await press(ana);
    expect(next.status).toBe("QUEUED");
    expect(await hold(ana, first.question, next.run_ref)).toBe("HELD");
    expect([(await jobs(next.run_ref)).map(({ state }) => state), await rows("ledger.model_spend_hold", next.run_ref)]).toEqual([["READY"], 1]);
    expect(await held()).toBe(await one<number>("SELECT held_micros::int AS value FROM ledger.model_spend_hold WHERE run_id=$1", [next.run_ref]));
    await askedAnAi(next.run_ref);
    expect([await served(first.question), await served(other)]).toEqual([true, false]);
  });

  it("deleted while it still waits, for the first time or back in line: its question has served, and the pass that removes such questions takes it", async () => {
    const ana = await account();
    const first = await backAgain(ana);
    const waited = await press(ana), other = await keptQuestion(ana);
    expect(waited.status).toBe("WAITING");
    expect(await hold(ana, other, waited.run_ref)).toBe("HELD");
    for (const { run, question } of [first, { run: waited.run_ref, question: other }]) {
      expect(await served(question)).toBe(false);
      await deleteDebate(ana, run);
      expect([(await away(ana)).includes(question), await served(question)]).toEqual([true, true]);
      expect(await cancelled(ana, run)).toEqual({ outcome: "NOT_FOUND", questionKept: false });
    }
  });

  it("its question has served only once an AI was asked for the debate, or the debate failed; started and not yet asked, Cancel says so", async () => {
    const [ana, bo] = [await account(), await account()];
    const { run, question } = await backAgain(ana);
    await othersAreAnswered();
    expect(await tick()).toEqual([run]);
    expect([await away(ana), await served(question)]).toEqual([[question], false]);
    expect(await cancelled(ana, run)).toEqual({ outcome: "STARTED", questionKept: false });
    expect((await jobs(run)).map(({ state }) => state)).toEqual(["READY"]);
    // Away again: the question is there still, and so is the way back to it.
    world.down.add(DEEPSEEK).add(GLM);
    await foundThemAway(run);
    expect(await served(question)).toBe(false);
    await othersAreAnswered();
    expect(await tick()).toEqual([run]);
    await askedAnAi(run);
    expect([await away(ana), await served(question)]).toEqual([[question], true]);
    const his = await keptQuestion(bo);
    const failed = (await press(bo)).run_ref;
    await hold(bo, his, failed);
    expect(await served(his)).toBe(false);
    await seeded([["UPDATE core.work_item SET state='FAILED', terminal_reason='RUN_SETUP_FAILED:TEST', failed_at=now() WHERE run_id=$1", [failed]]]);
    expect(await served(his)).toBe(true);
  });

  it("closed by us while it was back in line: Cancel says closed, and the question is the person's again; deleted by its person: not found, and the question goes", async () => {
    const [ana, bo] = [await account(), await account()];
    const [closed, deleted] = [await backAgain(ana), await (async () => { world.down.clear(); world.count = 0; later(1); await pickup(); return backAgain(bo); })()];
    await seeded([[`INSERT INTO core.work_item (work_item_id,run_id,battery_row_id,command_key,state,terminal_reason,created_at_seq,node_set,failed_at)
      VALUES ($1,$2,'Q1',$3,'FAILED','RUN_SETUP_FAILED:PLAN_CHANGED',ledger.allocate_sequence(),'[]'::jsonb,now())`, [randomUUID(), closed.run, `S00:${closed.run}:Q1`]]]);
    expect(await cancelled(ana, closed.run)).toEqual({ outcome: "CLOSED", questionKept: false });
    expect([await away(ana), await served(closed.question)]).toEqual([[], false]);
    await seeded([["INSERT INTO serve.private_run_key_cleanup_intent (request_ref,user_id,run_id,requested_at,cleanup_publication_refs) VALUES ($1,$2,$3,clock_timestamp(),'{}')",
      [randomUUID(), bo.userId, deleted.run]]]);
    expect(await cancelled(bo, deleted.run)).toEqual({ outcome: "NOT_FOUND", questionKept: false });
    expect([await jobs(deleted.run), await served(deleted.question)]).toEqual([[], true]);
  });

  it("being deleted by its person: nothing starts it, Cancel does not find it, and its question has served", async () => {
    const ana = await account();
    const { run, question } = await backAgain(ana);
    const client = await database.pool.connect();
    // Its person's Delete as 0295 keeps it, taken back with the transaction.
    const ask = async (sql: string, values: readonly unknown[] = [run]) => (await client.query<{ value: unknown }>(sql, [...values])).rows[0]!.value;
    try {
      await client.query("BEGIN");
      expect([await ask("SELECT core.run_is_leaving($1) AS value"), await ask("SELECT identity.run_question_state($1) AS value")]).toEqual([false, "WAITING"]);
      await client.query("INSERT INTO debate_deletion.request (run_id,owner_ref,user_id,session_id,grant_id,asked_at,next_try_at) VALUES ($1,$2,$3,gen_random_uuid(),gen_random_uuid(),now(),now())",
        [run, ana.ownerRef, ana.userId]);
      await client.query("INSERT INTO debate_deletion.member (run_id,request_run_id,own) VALUES ($1,$1,true)", [run]);
      expect(await ask("SELECT core.start_returned_run($1,now(),NULL,NULL) AS value")).toBe("NOT_WAITING");
      expect(await ask("SELECT identity.take_back_waiting_run($2,$1) AS value", [run, ana.ownerRef])).toEqual({ outcome: "NOT_FOUND", question_kept: false });
      expect(await ask("SELECT identity.run_question_state($1) AS value")).toBe("SERVED");
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
    expect([await inLine(run), await jobs(run), await served(question)]).toEqual([true, [], false]);
  });

  it("admitted again under another address, and that one is back in line: Cancel on either address takes it back, with the question the first was started from", async () => {
    const ana = await account();
    const question = await keptQuestion(ana);
    const again = (await press(ana)).run_ref;
    const first = await createEncryptedStoryRun(database.pool, ana, "The same debate, before an upload?");
    expect(await hold(ana, question, first)).toBe("HELD");
    await seeded([["INSERT INTO core.run_wait (run_id, waiting_since) VALUES ($1,$2)", [first, now]], ["INSERT INTO core.run_supersession (old_run_id,new_run_id,reason) VALUES ($1,$2,'READMITTED')", [first, again]]]);
    expect(await served(question)).toBe(false);
    world.down.add(DEEPSEEK).add(GLM);
    await foundThemAway(again);
    expect(await cancelled(ana, first)).toEqual({ outcome: "CANCELLED", questionKept: true });
    expect(await cancelled(ana, again)).toEqual({ outcome: "CANCELLED", questionKept: true });
    expect([await jobs(first), (await jobs(again)).map((job) => job.terminal_reason), await away(ana)]).toEqual([[], [CANCELLED], []]);
  });

  it("the cancel and the next start at the same moment, in both orders: one of them happens, and the other is told", async () => {
    const [ana, bo] = [await account(), await account()];
    const { run: first } = await backAgain(ana);
    await othersAreAnswered();
    later(1);
    let cancel!: Promise<unknown>;
    let start!: Promise<unknown>;
    const dispatched: string[] = [];
    await withSpendDecisionLock(pools.roomDecision, { day: costEnvelopeDay(now), ownerRef: ana.ownerRef }, async () => {
      cancel = cancelled(ana, first);
      await lockWaits(1);
      start = api(OLD, { dispatched }).wakeWaitingRuns();
      await lockWaits(2);
    });
    expect(await cancel).toEqual({ outcome: "CANCELLED", questionKept: true });
    await expect(start).resolves.toMatchObject({ started: 0, failed: 0 });
    expect([dispatched, (await jobs(first)).map((job) => job.terminal_reason)]).toEqual([[], [CANCELLED]]);
    const { run: second } = await backAgain(bo);
    await othersAreAnswered();
    later(1);
    const { WorkItemRepository } = await import("@debateai/battery");
    const queue = WorkItemRepository.prototype.enqueueOn;
    let late: Promise<unknown> | undefined;
    vi.spyOn(WorkItemRepository.prototype, "enqueueOn").mockImplementation(async function (this: InstanceType<typeof WorkItemRepository>, ...args) {
      late ??= cancelled(bo, second);
      await lockWaits(1);
      return queue.apply(this, args);
    });
    await expect(api(OLD).wakeWaitingRuns()).resolves.toMatchObject({ started: 1, failed: 0 });
    expect(await late).toEqual({ outcome: "STARTED", questionKept: false });
    expect((await jobs(second)).map((job) => job.state)).toEqual(["READY"]);
  }, 120_000);

  it("nobody takes back, holds or reads another person's, and the pass over every account is the system login's alone", async () => {
    const [ana, eve] = [await account(), await account()];
    const { run, question } = await backAgain(ana);
    const notFound = { outcome: "NOT_FOUND", questionKept: false };
    expect(await cancelled(eve, run)).toEqual(notFound);
    expect(await inside(eve, () => line().cancel(ana.ownerRef, run))).toEqual(notFound);
    expect(await hold(eve, question, run)).toBe("GONE");
    expect(await hold(eve, await keptQuestion(eve), run)).toBe("GONE");
    expect(await inside(eve, () => line().holdQuestion(ana.ownerRef, question, run))).toBe("GONE");
    expect([...await inside(eve, () => line().questionsAway(ana.ownerRef))]).toEqual([]);
    expect(await inLine(run)).toBe(true);
    await expect(inside(ana, () => line().servedQuestions(10))).rejects.toMatchObject({ code: "42501" });
    for (const inner of ["identity.run_question_state($1)", "core.run_last_successor($1)"]) {
      await expect(inside(ana, () => pools.runtime.query(`SELECT ${inner}`, [run]))).rejects.toMatchObject({ code: "42501" });
    }
    await expect(new RunWaitRepository(pools.system).servedQuestions(0)).rejects.toMatchObject({ code: "22023" });
  });
});

describe("0294: the step itself", () => {
  it("how long an AI is away: from its first failed check after its last good one, whatever failed before that", async () => {
    const line = new RunWaitRepository(pools.runtime);
    const { providerRef } = ADDRESSES[1]!;
    expect(await line.absentSince("nobody:asked")).toBeNull();
    world.down.add(DEEPSEEK);
    await check(DEEPSEEK);
    world.down.clear();
    await check(DEEPSEEK);
    expect(await line.absentSince(providerRef)).toBeNull();
    world.down.add(DEEPSEEK);
    await check(DEEPSEEK);
    const began = now;
    later(7);
    await check(DEEPSEEK);
    expect(await line.absentSince(providerRef)).toEqual(began);
    expect(await line.absentSince(ADDRESSES[0]!.providerRef)).toBeNull();
  });

  it("counts who waits for AIs, since they began to; one more row only when the answer changes; and the rows never change", async () => {
    const ana = await account();
    const line = new RunWaitRepository(pools.runtime);
    expect(await line.countWaitingForAis(now)).toEqual({ debates: 0, digs: 0, people: 0, oldestSeconds: null });
    world.down.add(DEEPSEEK).add(GLM);
    const first = (await press(ana)).run_ref;
    const { dig } = await publicDigOf(ana, await account());
    later(2);
    expect(await line.countWaitingForAis(now)).toEqual({ debates: 1, digs: 1, people: 1, oldestSeconds: 120 });
    const mark = (run: string, what: string) => one<boolean>("SELECT core.record_run_ais_wait($1,$2,$3) AS value", [run, what, now]);
    expect([await mark(first, "BUSY"), await mark(first, "REACHED"), await mark(first, "REACHED"), await mark(first, "BUSY")]).toEqual([false, true, false, true]);
    later(1);
    expect(await line.countWaitingForAis(now)).toMatchObject({ debates: 1, digs: 1, oldestSeconds: 180 });
    await mark(dig, "REACHED");
    expect(await line.countWaitingForAis(now)).toEqual({ debates: 1, digs: 0, people: 1, oldestSeconds: 60 });
    await seeded([["INSERT INTO core.run_wait_start (run_id, started_at) VALUES ($1, now())", [first]]]);
    expect(await mark(first, "ONE_COMPANY")).toBe(false);
    for (const bad of [[null, "BUSY", now], [first, "SITE", now], [first, "BUSY", "infinity"]]) {
      await expect(database.pool.query("SELECT core.record_run_ais_wait($1,$2,$3)", bad)).rejects.toMatchObject({ message: "RUN_AIS_WAIT_INVALID" });
    }
    await expect(database.pool.query("DELETE FROM core.run_ais_wait")).rejects.toThrow();
    await expect(database.pool.query("UPDATE core.run_ais_wait SET waits_for='BUSY'")).rejects.toThrow();
    await expect(database.pool.query("TRUNCATE core.run_ais_wait")).rejects.toThrow();
  });

  it("only the system login writes and counts, nobody reads the table, and a request is told of its own person's run alone", async () => {
    const [ana, bo] = [await account(), await account()];
    world.down.add(DEEPSEEK).add(GLM);
    const { run_ref: run } = await press(ana);
    const asRequest = (who: StoryEncryptedOwner, sql: string, values: readonly unknown[] = []) => inside(who, () => pools.runtime.query(sql, [...values]));
    expect((await asRequest(ana, "SELECT core.run_waits_for_ais($1) AS value", [run])).rows).toEqual([{ value: "BUSY" }]);
    expect((await asRequest(bo, "SELECT core.run_waits_for_ais($1) AS value", [run])).rows).toEqual([{ value: null }]);
    await expect(asRequest(ana, "SELECT core.record_run_ais_wait($1,'REACHED',now())", [run])).rejects.toMatchObject({ code: "42501" });
    await expect(asRequest(ana, "SELECT * FROM core.count_ais_wait(now())")).rejects.toMatchObject({ code: "42501" });
    for (const pool of [pools.runtime, pools.roomDecision]) await expect(pool.query("SELECT * FROM core.run_ais_wait")).rejects.toMatchObject({ code: "42501" });
  });
});

describe("debates paused because their person's month is used up", () => {
  /** The unfinished debates as the check before Start reads them: on the system login, with the product's own statement. */
  const held = async () => (await crossAccountPool(pools.runtime, "X21").query(PREVIEW_UNFINISHED_RUNS_SQL, [true, 3_600])).rows.map((row) => previewUnfinishedRunFrom(row as never));
  const start = async () => press(await account(), {}, { extra: { previewBudgetGate: { ...ROOM, readUnfinishedRuns: held } } });
  /** The site's money kept for debates today, asked inside a person's request, as the room asks it. */
  const keptToday = (who: StoryEncryptedOwner) => inside(who, () => new PostgresModelSpendStore(pools.runtime).readSiteCountedHoldsMicros(costEnvelopeDay(new Date())));
  const over = (run: string) => seeded([["UPDATE core.work_item SET state='DONE', claimed_by=NULL, claim_deadline=NULL WHERE run_id=$1", [run]]]);
  const pauseRow = (run: string, who: StoryEncryptedOwner, no: number): readonly [string, readonly unknown[]] => [
    "INSERT INTO identity.run_pause_event (run_id,event_no,owner_ref,kind,reason,resumable_at,planned_calls,planned_searches,planned_micros) VALUES ($1,$2,$3,'PAUSED','MONTH_WALL',now()+interval '20 days',1,0,1)",
    [run, no, who.ownerRef]];
  const goesOn = (run: string, who: StoryEncryptedOwner, no: number) => seeded([
    ["INSERT INTO identity.run_pause_event (run_id,event_no,owner_ref,kind) VALUES ($1,$2,$3,'RESUMED')", [run, no, who.ownerRef]]]);

  it("hold no place in the check before Start and none of the site's day, however many they are; each counts again once it goes on", async () => {
    const owners: StoryEncryptedOwner[] = [];
    for (let no = 0; no < 13; no += 1) owners.push(await account());
    const first = await start();
    expect(first.status).toBe("QUEUED");
    await over(first.run_ref);
    const paused: { run: string; who: StoryEncryptedOwner }[] = [];
    const pauseUpTo = async (count: number): Promise<void> => {
      while (paused.length < count) {
        const who = owners[paused.length % owners.length]!;
        const run = await createEncryptedStoryRun(database.pool, who, "Would winter ridership fill the pier?");
        await seeded([
          ["UPDATE core.run AS run SET (discovered_panel,envelope_basis,agent_count,register_version)=(SELECT discovered_panel,envelope_basis,agent_count,register_version FROM core.run WHERE run_id=$2) WHERE run_id=$1", [run, first.run_ref]],
          ["INSERT INTO core.work_item (work_item_id,run_id,battery_row_id,node_set,command_key,state,created_at_seq) VALUES ($1,$2,'Q1','[]'::jsonb,$3,'READY',ledger.allocate_sequence())", [randomUUID(), run, `month:${run}`]],
          ["INSERT INTO ledger.model_spend_hold (hold_id,run_id,held_micros,opened_at) VALUES ($1,$2,1000,clock_timestamp()-interval '1 minute')", [randomUUID(), run]],
          pauseRow(run, who, 1)]);
        paused.push({ run, who });
      }
    };
    for (const count of [64, 65]) {
      await pauseUpTo(count);
      const accepted = await start();
      expect([count, accepted.status]).toEqual([count, "QUEUED"]);
      await over(accepted.run_ref);
    }
    expect(await held()).toEqual([]);
    expect(await keptToday(owners[0]!)).toBe(0);

    // One goes on: it is held again, whole, with its money.
    await goesOn(paused[0]!.run, paused[0]!.who, 2);
    expect((await held()).map((run) => run.phase)).toEqual(["DEBATE"]);
    expect(await keptToday(owners[0]!)).toBe(1_000);
    // Paused again while a runner still has it, its last calls on their way: held until the runner lets go or its time runs out.
    await seeded([pauseRow(paused[0]!.run, paused[0]!.who, 3),
      ["UPDATE core.work_item SET state='CLAIMED', claimed_by='worker:test', claim_deadline=clock_timestamp()+interval '1 hour' WHERE run_id=$1", [paused[0]!.run]]]);
    expect(await held()).toHaveLength(1);
    expect(await keptToday(owners[0]!)).toBe(1_000);
    await seeded([["UPDATE core.work_item SET claim_deadline=clock_timestamp()-interval '1 second' WHERE run_id=$1", [paused[0]!.run]]]);
    expect(await held()).toEqual([]);
    expect(await keptToday(owners[0]!)).toBe(0);

    // The bound itself stands: sixty-five that are not paused are still too many, and the next question waits.
    await goesOn(paused[0]!.run, paused[0]!.who, 4);
    for (const one of paused.slice(1)) await goesOn(one.run, one.who, 2);
    expect(await held()).toHaveLength(65);
    expect(await start()).toMatchObject({ status: "WAITING", waits_for_ais: "BUSY" });
  }, 240_000);

  it("one that has an answer already, and paused again while more was written for it, is not held as one writing its report either", async () => {
    const who = await account();
    const run = await createEncryptedStoryRun(database.pool, who, "Would winter ridership fill the pier?");
    await persistTerminalRun({ pool: database.pool, runId: run, fixtureKey: randomUUID(), factBundle: FACTS });
    await new LedgerRepository(database.pool).append({ runId: run, actionKind: "MODEL_CALL", subjectItemId: `story:${run}`, callSiteKey: "STORY:STORYTELLER:1", stanceAtAction: "UNASSIGNED",
      outcome: "OK", actorRef: "preview:fixture-a", inputHash: "fixture-input", contractHash: "fixture-contract", startedAt: new Date(Date.now() - 1_000), finishedAt: new Date() });
    const listed = async () => (await crossAccountPool(pools.runtime, "X21").query(PREVIEW_UNFINISHED_RUNS_SQL, [true, 3_600])).rows.map((row) => (row as { phase: string }).phase);
    expect(await listed()).toEqual(["STORY"]);
    await seeded([["INSERT INTO core.work_item (work_item_id,run_id,battery_row_id,node_set,command_key,state,created_at_seq) VALUES ($1,$2,'Q1','[]'::jsonb,$3,'READY',ledger.allocate_sequence())", [randomUUID(), run, `month:${run}`]],
      pauseRow(run, who, 1)]);
    expect(await listed()).toEqual([]);
    // Its report is written, so the tests after this one do not find it held.
    await seeded([[`INSERT INTO serve.answer_story (story_id,run_id,answer_id,answer_version,outcome,failure_code,rounds,artifact_refs,content)
      SELECT $1,run_id,answer_id,answer_version,'FAILED','STORY_FIXTURE_FAILED',0,'[]'::jsonb,'{}'::jsonb FROM serve.answer WHERE run_id=$2`, [randomUUID(), run]]]);
    await over(run);
    expect(await listed()).toEqual([]);
  });
});

/** A dig that waits for AIs, on a public debate of `author`'s. */
async function publicDigOf(who: StoryEncryptedOwner, author: StoryEncryptedOwner): Promise<Readonly<{ dig: string; ref: string }>> {
  const root = await createEncryptedStoryRun(database.pool, author, "Should Harbour Town build a second ferry pier?");
  await persistTerminalRun({ pool: database.pool, runId: root, fixtureKey: randomUUID(), factBundle: FACTS });
  const ref = randomUUID();
  const at = new Date();
  const prepared = await publicationCipher.create(ref, root);
  const content = prepared.encrypt(PublicDebateSchema.parse({ public_ref: ref, author_pseudonym: `name-${author.userId.slice(0, 8)}`, published_at: at.toISOString(),
    question: "Should Harbour Town build a second ferry pier?",
    answer: { terminal: "COMPONENTS_ONLY", verdict: null, verdict_available: false, confidence_band: null, summary_segments: [{ text: "The first answer." }], badges: [],
      residual_objections: ["Winter storms close the pier."], reversal_point: "none", as_of: at.toISOString(), nodes: [], edges: [], tree_included: false } }));
  prepared.close();
  await seeded([
    ["INSERT INTO core.publication_ref_tombstone (ref,ref_kind,created_at) VALUES ($1,'publication_ref',now())", [ref]],
    ["INSERT INTO serve.publication_snapshot (publication_ref,run_id,format_version,content_ciphertext,created_at) VALUES ($1,$2,1,$3::jsonb,$4)", [ref, root, JSON.stringify(content), at]],
    [`INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
      VALUES ($1,$2,$3,'PUBLISHED',$4,2,'PUBLIC_INDEXED_V1',now(),ledger.allocate_sequence())`, [randomUUID(), root, ref, randomUUID()]]]);
  const accepted = await press(who, { public_parent: { public_ref: ref, places: ["path:b1"], mode: "quick",
    picks: [{ kind: "OWN_VIEW" as const, suggestion_id: null, place: "path:b1", text: "Storms close it for days." }] } } as never);
  expect(accepted).toMatchObject({ status: "WAITING", waits_for_ais: "BUSY" });
  expect(await inside(who, () => new PostgresPublicTreeRepository(pools.runtime).join({ ownerRef: who.ownerRef, publicationRef: ref, parentRunId: root,
    childRunId: accepted.run_ref, positionRef: "b1" }))).toEqual({ outcome: "JOINED", digLevel: 1 });
  return { dig: accepted.run_ref, ref };
}
