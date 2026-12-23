// Migration 0281 on real PostgreSQL, on the product's own logins: a debate or dig whose AIs cannot be reached waits for them in the line, and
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
import type { PersonWindow } from "@debateai/budget";
import { PublicDebateSchema, type AskRequest, type Session } from "@debateai/contract";
import { ContentCipher, FileRunContentKeyStore, FileUserDekStore, MemoryPublicationKeyStore, PublicationCipher, generateDek, loadKek } from "../../packages/crypto/src/index.js";
import { configureContentEncryption, contentCipherFor, crossAccountPool, EntitlementRepository, migrate, PostgresPublicTreeRepository, ProviderProbeRepository,
  RunWaitRepository } from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import { parsePreviewProviderTestConfig, previewModelRow, type PreviewGateRemaining, type PreviewGateState } from "@debateai/providers";
import { createWaitingAis, WAITING_PANEL_EVIDENCE } from "../../apps/api/src/waiting-for-ais.js";
import type { PreviewBudgetGateSettings } from "../../apps/api/src/preview-budget-estimate.js";
import { inAccountRequest, provisionRlsLogins, seedLiveSession, type ApiTestPools, type RlsLogins } from "../support/rls-logins.js";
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

/** Who answers, what the one gate has counted, and what is left of its day. `asked` is every check of an AI anyone sent. */
const world = { down: new Set<string>(), count: 0, halted: false, dayLeft: true, asked: [] as string[], lookups: 0 };
const GATE = previewModelRow(GLM)!.provider;
const stateOf = (): PreviewGateState => ({ provider: GATE, state: world.halted ? "halted" : "active", reason: null, haltedAt: null, activatedAt: null, openUntilUtc: null,
  windowOpen: true, today: "2034-05-01", enabledModels: [GLM, DEEPSEEK], halts: [], haltsTotal: 0, haltEntry: null, reopens: [], serverCommand: "none",
  reopen: { offered: false, allowedNow: false, refusal: null, usedToday: 0, dayLimit: 0 },
  counts: { today_posts: 0, max_paid_posts_per_day: 1_000, today_booked_max: 0, today_unbilled_releases: 0, today_uncertain: 0, today_refused_or_lost: 0,
    today_undelivered: 0, undelivered_streak: 0, today_vendor_cost_unreported: 0, vendor_cost_unreported_streak: 0, unsent_streak: world.count, in_flight: 0 } });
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

/** One look at the AIs per release, kept as one process keeps it. */
let looks = new Map<string, ReturnType<typeof createWaitingAis>>();
let addresses: readonly (typeof ADDRESSES)[number][] = ADDRESSES;
function api(release: string, input: WaitingLineApiInput = {}): PostgresAskApplication {
  const known = looks.get(release) ?? createWaitingAis({ addresses, gates: { [GATE]: { state: async () => stateOf() } },
    readLatest: (refs) => new ProviderProbeRepository(pools.runtime).readLatest(refs), clock: () => now });
  looks.set(release, known);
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
    ["INSERT INTO core.run_wait_start (run_id, started_at) SELECT run_id, clock_timestamp() FROM core.run_waiting_v", []]]);
  later(24 * 60);
  Object.assign(world, { count: 0, halted: false, dayLeft: true, asked: [], lookups: 0 });
  world.down.clear();
  looks = new Map();
  addresses = ADDRESSES;
  monthSpent = false;
  await pickup();
});

describe("0281: a debate whose AIs cannot be reached waits for them and starts on its own", () => {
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

describe("0281: what the waker may do at a gate", () => {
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
    world.count = 0;
    world.down.clear();
    const started = await tick();
    expect(started).toHaveLength(1);
    await pickup();
    expect(await tick()).toHaveLength(1);
    expect(await Promise.all(waiting.map(waits))).toEqual([false, false]);
    expect(world.halted).toBe(false);
  });

  it("nobody else asks the AIs: after a quiet time one run alone starts, never a second beside it, and longer waits follow longer spells", async () => {
    const [ana, bo] = [await account(), await account()];
    world.down.add(DEEPSEEK).add(GLM);
    await press(ana);
    await press(bo);
    // The gate counted the Starts; the Owner opens it again, so its count is gone.
    world.count = 0;
    let started: readonly string[] = [];
    let minutes = 0;
    while (started.length === 0 && minutes < 60) { started = await tick(); minutes += 1; }
    expect([started.length, minutes]).toEqual([1, 3]);
    for (let minute = 0; minute < 10; minute += 1) expect(await tick()).toEqual([]);
    // Its runner found nobody there: two calls counted, and the gate stays open.
    await pickup();
    expect([world.count, world.halted]).toEqual([2, false]);
    for (let minute = 0; minute < 90; minute += 1) expect(await tick()).toEqual([]);
  });
});

describe("0281: what changed while it waited", () => {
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
    // One at a look: the second waits for what the first one's checks say, so no gate is asked more than it can lose.
    // They began to wait at one moment here, so either may be first.
    const first = await tick(NEW);
    expect(first).toHaveLength(1);
    expect(await tick(NEW)).toEqual([]);
    await pickup();
    expect([...first, ...await tick(NEW)].sort()).toEqual([debate, dig].sort());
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

describe("0281: the step itself", () => {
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
