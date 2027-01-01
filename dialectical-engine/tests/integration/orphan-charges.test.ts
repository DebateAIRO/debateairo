// A charge whose call was never recorded (apps/runner/src/orphan-charges.ts), on real PostgreSQL. The recording gateway and the real money
// guard make each charge; the process "ends" where the call's record would be written. Then: who pays, on the person's month, the site's day,
// the team's allowance and the Owner's cost page. Amounts are made up.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { insertCallPrompt } from "@debateai/db";
import { buildAiCostDebate, CostEnvelopeGuard, PostgresModelSpendStore, type AiCostDebateAnswer } from "@debateai/budget";
import { buildFramedPrompt, type ProviderCallRequest } from "@debateai/providers";
import { TypedDomainError } from "@debateai/kernel";
import { canonicalPromptFingerprint } from "@debateai/scorecard";
import { createPostgresProviderGateway } from "../../apps/runner/src/index.js";
import { answerRecordReader, ORPHAN_CHARGES, takeOverOrphanCharges } from "../../apps/runner/src/orphan-charges.js";
import { createRunInFlight } from "../../apps/runner/src/run-in-flight.js";
import { waiveRedoneCalls } from "../../apps/runner/src/run-replay.js";
import { startContentRunFixture, type ContentRunFixture } from "../support/contentRunFixture.js";
import { seedSessionAccount, type RlsTestAccount } from "../support/rls-logins.js";

let fixture: ContentRunFixture;
let database: ContentRunFixture["database"];
let ana: RlsTestAccount;
const query = (sql: string, values: readonly unknown[] = []) => database.pool.query(sql, [...values]);
async function seeded(statements: ReadonlyArray<readonly [string, readonly unknown[]]>): Promise<void> {
  const seed = await database.pool.connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    for (const [sql, values] of statements) await seed.query(sql, [...values]);
    await seed.query("COMMIT");
  } catch (error) { await seed.query("ROLLBACK"); throw error; } finally { seed.release(); }
}
beforeAll(async () => {
  fixture = await startContentRunFixture("orphan-charges");
  database = fixture.database;
}, 600_000);
beforeEach(async () => { ana = await seedSessionAccount(database.pool, `orphan-${randomUUID()}`); });
afterAll(async () => { await fixture?.stop(); });

type Funding = "PLUS" | Readonly<{ grantId: string; eventId: string }>;
async function ownRun(funding: Funding = "PLUS"): Promise<string> {
  const runId = await fixture.createLegacyRun(`Should this be free? ${randomUUID()}`);
  await seeded([
    funding === "PLUS"
      ? [`INSERT INTO billing.run_charge_scope (run_id, owner_ref, plan_id, entitlement_event_id, admitted_at, funding_kind)
          VALUES ($1,$2,'PLUS',$3,clock_timestamp() - interval '2 hours','SUBSCRIPTION')`, [runId, ana.ownerRef, randomUUID()]]
      : [`INSERT INTO billing.run_charge_scope (run_id, owner_ref, admitted_at, funding_kind, internal_grant_id, internal_grant_event_id)
          VALUES ($1,$2,clock_timestamp() - interval '2 hours','INTERNAL',$3,$4)`, [runId, ana.ownerRef, funding.grantId, funding.eventId]]]);
  return runId;
}
/** What a call leaves behind it: a prompt, a charge, a record, or only some of them. */
async function left(runId: string, what: Readonly<{ source?: string; micros?: number; age?: number; prompt?: boolean; record?: string | null }> = {}): Promise<string> {
  const attemptId = randomUUID();
  if (what.prompt !== false) await insertCallPrompt(database.pool, { runId, attemptId, promptText: "[]", promptFingerprint: canonicalPromptFingerprint([{ role: "user", content: attemptId }]) });
  await seeded([[`INSERT INTO ledger.model_spend (spend_id,spend_source,run_id,provider_ref,charged_on,charge_micros,input_tokens,output_tokens,attempt_id,recorded_at)
    VALUES ($1,$2,$3,'provider:alpha',(clock_timestamp() AT TIME ZONE 'UTC')::date,$4,10,5,$5,clock_timestamp() - make_interval(secs => $6))`,
  [randomUUID(), what.source ?? "RUN", runId, what.micros ?? 40, attemptId, what.age ?? 31]]]);
  if (typeof what.record === "string") {
    await seeded([[`INSERT INTO ledger.ledger_entry (sequence, run_id, attempt_id, action_kind, call_site_key, subject_item_id, stance_at_action, outcome, actor_ref,
        input_hash, contract_hash, started_at, finished_at)
      VALUES (ledger.allocate_sequence(),$1,$2,'MODEL_CALL','JUDGE','item','UNASSIGNED',$3,'provider:alpha','input','contract',now(),now())`,
    [runId, attemptId, what.record]]]);
  }
  return attemptId;
}
const store = () => new PostgresModelSpendStore(database.pool);
const window = () => [new Date(Date.now() - 86_400_000), new Date(Date.now() + 60_000)] as const;
const month = () => store().readOwnerSpentMicros(ana.ownerRef, ...window());
const siteDay = () => store().readDaySpentMicros(new Date().toISOString().slice(0, 10));
const costPage = async (runId: string) =>
  buildAiCostDebate((await query("SELECT ledger.read_ai_cost_debate_v2($1) AS cost", [runId])).rows[0]!.cost as AiCostDebateAnswer);
const takeOver = (runId: string, pool: Parameters<typeof takeOverOrphanCharges>[0] = database.pool) =>
  takeOverOrphanCharges(pool, runId, { day: "", taken: 0, alarmed: false });

describe("a call our own stop left with a charge and no record", () => {
  type More = Readonly<{ refusal?: Error; unconfirmed?: number; looksFail?: number; maxAttempts?: number }>;
  /**
   * One call through the recording gateway and the money guard; `lost`: the process ends where this try's record would be written; `refusedWrites`:
   * so many records are refused, with `refusal`; `unconfirmed`: so many are written and only the database's word of it is lost.
   */
  async function call(runId: string, replies: readonly string[], lost: number | null, refusedWrites = 0, more: More = {})
    : Promise<{ sent: number; error: unknown; content: string | null; writes: number; waits: number }> {
    const guard = new CostEnvelopeGuard({ store: store(), policy: { perRunCeilingMicros: 1_000_000_000, dailyCeilingMicros: Number.MAX_SAFE_INTEGER,
      serveReserveBasisPoints: 8_000, serveOverrunBasisPoints: 0 }, inFlight: createRunInFlight() });
    let sent = 0, records = 0, ended = false, refused = 0, unconfirmed = 0, looks = 0, writes = 0, waits = 0;
    const dead = new Error("the process ended");
    const away = more.refusal ?? Object.assign(new Error("the database refused the record"), { code: "53300" });
    // The record is one INSERT of its own; everything before it is written as it is in a real run.
    const pool = new Proxy(database.pool, { get(target, name) {
      const value = Reflect.get(target, name) as unknown;
      if (typeof value !== "function") return value;
      // From that record on, nothing of this process reaches the database.
      const dies = (sql: unknown): boolean => {
        if (/INSERT INTO ledger\.ledger_entry/u.test(typeof sql === "string" ? sql : (sql as { text?: string })?.text ?? "") && (records += 1) === lost) ended = true;
        return ended;
      };
      const textOf = (sql: unknown): string => typeof sql === "string" ? sql : (sql as { text?: string })?.text ?? "";
      const refuses = (sql: unknown): boolean => {
        if (/SELECT ledger_entry_id::text FROM ledger\.ledger_entry/u.test(textOf(sql))) return looks < (more.looksFail ?? 0) && (looks += 1) > 0;
        if (!/INSERT INTO ledger\.ledger_entry/u.test(textOf(sql))) return false;
        writes += 1;
        return refused < refusedWrites && (refused += 1) > 0;
      };
      if (name === "query") return (sql: unknown, ...rest: unknown[]) => refuses(sql) ? Promise.reject(away) : dies(sql) ? Promise.reject(dead) : (value as (...input: unknown[]) => unknown).call(target, sql, ...rest);
      if (name === "connect") return async () => {
        const client = await target.connect();
        let recording = false;
        return new Proxy(client, { get(inner, key) {
          const own = Reflect.get(inner, key) as unknown;
          if (key === "query") return async (sql: unknown, ...rest: unknown[]) => {
            if (refuses(sql)) throw away;
            if (dies(sql)) throw dead;
            if (/INSERT INTO ledger\.ledger_entry/u.test(textOf(sql))) recording = true;
            const done = await (own as (...input: unknown[]) => Promise<unknown>).call(inner, sql, ...rest);
            if (recording && /^COMMIT/u.test(textOf(sql)) && unconfirmed < (more.unconfirmed ?? 0)) { unconfirmed += 1; throw away; }
            return done;
          };
          return typeof own === "function" ? (own as (...input: unknown[]) => unknown).bind(inner) : own;
        } });
      };
      return (value as (...input: unknown[]) => unknown).bind(target);
    } });
    const gateway = createPostgresProviderGateway(pool, {
      endpoint: "http://127.0.0.1:9/v1", model: "vendor/model-1", maker: "vendor", sleepImplementation: async () => { waits += 1; }, answerRecordOf: answerRecordReader(pool),
      buildCostEnvelopeSeam: (id: string, phase: never, sharedWall: never) => guard.providerSeam({ runId: id, price: { inputMicrosPerMillionTokens: 1_000_000, outputMicrosPerMillionTokens: 1_000_000 },
        requireReportedUsage: true, phase, sharedWall }),
      fetchImplementation: async () => new Response(JSON.stringify({ id: "c", model: "vendor/model-1", usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 },
        choices: [{ message: { role: "assistant", content: replies[sent++] }, finish_reason: "stop" }] }), { status: 200, headers: { "content-type": "application/json" } })
    } as never);
    const request: ProviderCallRequest = { runId, subjectItemId: "work-item:orphan", callSiteKey: "JUDGE:seat:main", role: "JUDGE", lane: "served",
      bound: { maxAttempts: more.maxAttempts ?? 2, tokenCeiling: 400, deadlineMs: 5_000 }, contractHash: "contract:orphan", providerRef: "vendor:ref",
      packet: buildFramedPrompt({ contract: { contractId: "test.orphan.v1", instruction: "Judge it.", answerForm: "Return JSON." }, material: [{ name: "question_line", content: "Q?" }] }).packet,
      classifyContent: (content) => content === "good" ? { parseStatus: "PARSED", parseError: null } : { parseStatus: "PARSE_FAILED", parseError: "not good" } };
    const outcome = await gateway.call(request).then(({ content }) => ({ error: null as unknown, content }), (error: unknown) => ({ error, content: null }));
    if (lost !== null) expect(outcome.error).toBeInstanceOf(Error);
    else if (refusedWrites === 0) expect(outcome.error).toBeNull();
    return { sent, writes, waits, ...outcome };
  }
  const age = () => seeded([["UPDATE ledger.model_spend SET recorded_at = recorded_at - interval '31 seconds'", []]]);
  const outcomes = async (runId: string) => (await query("SELECT outcome FROM ledger.ledger_entry WHERE run_id=$1 AND action_kind='MODEL_CALL' ORDER BY sequence", [runId])).rows.map((row) => row.outcome as string);
  const written = async (runId: string) => (await query(`SELECT (SELECT count(*)::int FROM ledger.model_spend WHERE run_id=$1) AS charges,
    (SELECT count(*)::int FROM ledger.ledger_entry WHERE run_id=$1 AND action_kind='MODEL_CALL') AS records`, [runId])).rows[0];

  it("the answer's charge is the site's, and the person's month counts the call that was made again, once", async () => {
    const runId = await ownRun();
    const before = await siteDay();
    await call(runId, ["good"], 1);
    expect(await written(runId)).toEqual({ charges: 1, records: 0 });
    await age();
    expect(await takeOver(runId)).toBe(1);
    await call(runId, ["good"], null);
    expect(await month()).toBe(20);
    expect(await siteDay()).toBe(before + 40);
    expect(await costPage(runId)).toMatchObject({ total: { charge_micros: 40, charges: 2 }, site_paid: { charge_micros: 20, charges: 1 } });
    // The debate's own ceiling counts one call too.
    expect(await store().readRunSpentMicros(runId)).toBe(20);
  }, 120_000);

  it("an answer whose record the database refuses for a moment is written again, not asked for again: one call, one charge", async () => {
    const runId = await ownRun();
    expect(await call(runId, ["good", "good"], null, 1)).toMatchObject({ sent: 1, error: null, content: "good" });
    expect(await outcomes(runId)).toEqual(["OK"]);
    expect(await month()).toBe(20);
    await age();
    expect(await takeOver(runId)).toBe(0);
  }, 120_000);

  // Four is every try the gateway makes: the database works again one write later, where a record of a failure would go in.
  for (const refusals of [4, 1_000]) it(`an answer whose record is refused ${refusals} times is not called failed, nor asked for again in that copy: the site takes it, and the next copy's call is the person's one`, async () => {
    const runId = await ownRun();
    const first = await call(runId, ["good", "good"], null, refusals);
    expect(first).toMatchObject({ sent: 1, content: null });
    // As it came: a caller reads a wrapped one as the AI's failure and asks the backup AI.
    expect(first.error).toMatchObject({ code: "53300" });
    expect(await outcomes(runId)).toEqual([]);
    await age();
    expect(await takeOver(runId)).toBe(1);
    await call(runId, ["good"], null);
    expect(await month()).toBe(20);
    expect((await costPage(runId)).site_paid).toEqual({ charge_micros: 20, charges: 1 });
  }, 120_000);

  for (const looksFail of [0, 1]) it(`an answer whose record is written, with only the database's word of it lost${looksFail === 0 ? "" : ", and then the first look for it,"} has one record`, async () => {
    const runId = await ownRun();
    expect(await call(runId, ["good", "good"], null, 0, { unconfirmed: 1, looksFail })).toMatchObject({ sent: 1, writes: 1, waits: 1 + looksFail, content: "good" });
    expect(await outcomes(runId)).toEqual(["OK"]);
    expect(await written(runId)).toEqual({ charges: 1, records: 1 });
    expect(await month()).toBe(20);
    await age();
    expect(await takeOver(runId)).toBe(0);
  }, 120_000);

  it("a refusal of our own (the debate is being erased) is not tried again, and leaves as it came", async () => {
    const runId = await ownRun();
    const refusal = new TypedDomainError("RUN_CONTENT_ERASED", "The debate is being erased");
    const refused = await call(runId, ["good", "good"], null, 1_000, { refusal });
    expect(refused).toMatchObject({ sent: 1, writes: 1, waits: 0, content: null });
    expect(refused.error).toBe(refusal);
  }, 120_000);

  it("only a usable answer's record is tried again: an unusable one that is refused is recorded as the failed try it is", async () => {
    const runId = await ownRun();
    // The one try of this call: its own record is refused, and the next write is the failed try's.
    const refused = await call(runId, ["bad"], null, 1, { maxAttempts: 1 });
    expect(refused).toMatchObject({ sent: 1, writes: 2, waits: 0, content: null });
    expect(await outcomes(runId)).toEqual(["FAILED"]);
    expect(await month()).toBe(20);
  }, 120_000);

  it("the record looked for is this very attempt's, of an answer that could be used", async () => {
    const runId = await ownRun(), recordOf = answerRecordReader(database.pool);
    const [good, bad, none] = [await left(runId, { record: "OK" }), await left(runId, { record: "FAILED" }), await left(runId)];
    const id = (await query("SELECT ledger_entry_id::text AS id FROM ledger.ledger_entry WHERE attempt_id=$1", [good])).rows[0]!.id as string;
    expect(await recordOf({ runId, attemptId: good })).toBe(id);
    expect(await recordOf({ runId, attemptId: bad })).toBeNull();
    expect(await recordOf({ runId, attemptId: none })).toBeNull();
    expect(await recordOf({ runId: await ownRun(), attemptId: good })).toBeNull();
  }, 120_000);

  it("the runner's gateways look for the record before they write it again", () => {
    const main = readFileSync(new URL("../../apps/runner/src/main.ts", import.meta.url), "utf8");
    expect(main.match(/createPostgresProviderGateway\(pool, \{/gu)).toHaveLength(1);
    expect(main).toMatch(/createPostgresProviderGateway\(pool, \{[^}]*?\n    answerRecordOf: answerRecordReader\(pool\),\n/u);
  });

  it("a refused try's own record that the database refuses for a moment is still written, and the next try goes on", async () => {
    const runId = await ownRun();
    expect(await call(runId, ["bad", "good"], null, 1)).toMatchObject({ sent: 2, content: "good" });
    expect(await outcomes(runId)).toEqual(["FAILED", "OK"]);
    expect(await month()).toBe(40);
  }, 120_000);

  it("a refused try that was recorded stays the person's; the try that was not is the site's", async () => {
    const runId = await ownRun();
    await call(runId, ["bad", "good"], 2);
    expect(await written(runId)).toEqual({ charges: 2, records: 1 });
    await age();
    expect(await takeOver(runId)).toBe(1);
    expect(await month()).toBe(20);
  }, 120_000);

  it("a call that was recorded, answered or not, is never taken", async () => {
    const runId = await ownRun();
    await call(runId, ["bad", "good"], null);
    await age();
    expect(await takeOver(runId)).toBe(0);
    expect(await month()).toBe(40);
  }, 120_000);
});

describe("which charges are taken", () => {
  /** A wait that passes at once: the charges of `runId` grow older by it instead. */
  const older = (runId: string, meanwhile: (waits: number) => Promise<void> = async () => undefined) => {
    const waits: number[] = [];
    return { waits, wait: async (ms: number) => {
      waits.push(ms);
      await seeded([["UPDATE ledger.model_spend SET recorded_at = recorded_at - make_interval(secs => $2) WHERE run_id=$1", [runId, ms / 1_000]]]);
      await meanwhile(waits.length);
    } };
  };
  const soon = (runId: string, wait: (ms: number) => Promise<void>) =>
    takeOverOrphanCharges(database.pool, runId, { day: "", taken: 0, alarmed: false }, undefined, wait);

  it("one five seconds old is waited for until it is thirty, then taken: a copy that starts at once does not leave it to the person", async () => {
    const runId = await ownRun();
    await left(runId, { age: 5, micros: 7 });
    const pretend = older(runId);
    expect(await soon(runId, pretend.wait)).toBe(1);
    expect(await month()).toBe(0);
    const waited = pretend.waits.reduce((sum, ms) => sum + ms, 0);
    expect(waited).toBeGreaterThanOrEqual(24_000);
    expect(waited).toBeLessThanOrEqual(ORPHAN_CHARGES.ageSeconds * 1_000 + ORPHAN_CHARGES.lookMs);
  });

  it("one whose record comes meanwhile stays the person's, and the wait ends with it", async () => {
    const runId = await ownRun();
    const attemptId = await left(runId, { age: 5, micros: 7 });
    const pretend = older(runId, async (waits) => {
      if (waits === 3) await seeded([[`INSERT INTO ledger.ledger_entry (sequence, run_id, attempt_id, action_kind, call_site_key, subject_item_id, stance_at_action, outcome, actor_ref,
          input_hash, contract_hash, started_at, finished_at)
        VALUES (ledger.allocate_sequence(),$1,$2,'MODEL_CALL','JUDGE','item','UNASSIGNED','OK','provider:alpha','input','contract',now(),now())`, [runId, attemptId]]]);
    });
    expect(await soon(runId, pretend.wait)).toBe(0);
    expect(pretend.waits).toHaveLength(3);
    expect(await month()).toBe(7);
  });

  it("calls that another part of the debate goes on making do not keep the copy waiting", async () => {
    const runId = await ownRun();
    await left(runId, { age: 5, micros: 7 });
    const pretend = older(runId, async () => { await left(runId, { age: 0, micros: 1 }); });
    await soon(runId, pretend.wait);
    // The five-second-old one is thirty after twenty-five.
    expect(pretend.waits.reduce((sum, ms) => sum + ms, 0)).toBeLessThanOrEqual(26_000);
  });

  it("a charge that never gets older (the database's clock was set back) does not keep the copy waiting for ever", async () => {
    const runId = await ownRun();
    await left(runId, { age: 1 });
    let waited = 0;
    expect(await soon(runId, async (ms) => { waited += ms; if (waited > 60_000) throw new Error("it waits for ever"); })).toBe(0);
    expect(waited).toBe(ORPHAN_CHARGES.ageSeconds * 1_000);
  });

  it("waits for nothing when there is no such charge", async () => {
    const runId = await ownRun();
    await left(runId, { age: 1, record: "OK" });
    await left(runId, { age: 1, prompt: false });
    await left(runId, { age: 31 });
    const pretend = older(runId);
    expect(await soon(runId, pretend.wait)).toBe(1);
    expect(pretend.waits).toEqual([]);
  });

  it("really waits, by the clock", async () => {
    const runId = await ownRun();
    await left(runId, { age: 27 });
    const started = performance.now();
    expect(await takeOver(runId)).toBe(1);
    expect(performance.now() - started).toBeGreaterThan(1_500);
  }, 60_000);

  it("a web search's charge, which has no prompt, is never taken, and neither is another debate's", async () => {
    const runId = await ownRun(), other = await ownRun();
    await left(runId, { prompt: false, micros: 5 });
    await left(runId, { prompt: false, micros: 5 });
    await left(other, { micros: 9 });
    expect(await takeOver(runId)).toBe(0);
    expect(await month()).toBe(19);
  });

  for (const source of ["RUN", "STORY", "PATH_REWRITE", "INVESTIGATION_REPORT", "PATH_CLIMB", "ANSWER_UPDATE", "CONTRIBUTION_CHECK"]) {
    it(`${source}: taken once, however often it is asked`, async () => {
      const runId = await ownRun();
      await left(runId, { source, micros: 40 });
      expect(await month()).toBe(40);
      expect([await takeOver(runId), await takeOver(runId)]).toEqual([1, 0]);
      expect(await month()).toBe(0);
      expect((await costPage(runId)).site_paid).toEqual({ charge_micros: 40, charges: 1 });
    });
  }

  for (const source of ["RUN_UNANSWERED", "STORY_UNANSWERED", "PUBLIC_REPORT"]) {
    it(`${source} is not in the debate's owner's month, so it is not touched`, async () => {
      const runId = await ownRun();
      await left(runId, { source });
      expect(await month()).toBe(0);
      expect(await takeOver(runId)).toBe(0);
    });
  }

  it("one another rule already gave back is not taken again", async () => {
    const runId = await ownRun();
    await waiveRedoneCalls(database.pool, runId, [await left(runId)]);
    expect(await takeOver(runId)).toBe(0);
  });

  it("on team funding the allowance gets it back", async () => {
    const grant = { grantId: randomUUID(), eventId: randomUUID() };
    const runId = await ownRun(grant);
    const [from, to] = window();
    const spent = async () => Number((await query("SELECT billing.read_internal_grant_spent($1,$2,$3,$4,$5,false) AS spent",
      [ana.ownerRef, grant.grantId, grant.eventId, from, to])).rows[0]!.spent);
    await left(runId, { micros: 40 });
    await left(runId, { micros: 3, record: "OK" });
    expect(await spent()).toBe(43);
    expect(await takeOver(runId)).toBe(1);
    expect(await spent()).toBe(3);
  });
});

describe("what is said, and what a failure does", () => {
  it("one line a take-over; nothing when there is nothing", async () => {
    const runId = await ownRun();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      await takeOver(runId);
      expect(warn).not.toHaveBeenCalled();
      await left(runId); await left(runId);
      await takeOver(runId);
      expect(warn.mock.calls.map(([line]) => JSON.parse(String(line)) as object)).toEqual([{ kind: "DEBATEAI_ORPHAN_CHARGES", event: "TAKEN_BY_THE_SITE", runId, calls: 2 }]);
    } finally { warn.mockRestore(); }
  });

  it("a hand-over that cannot be written raises the alarm, and the debate goes on", async () => {
    const runId = await ownRun();
    await left(runId);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const failing = { query: (async (sql: string, values: unknown[]) => {
      if (sql.includes("record_call_waiver")) throw Object.assign(new Error("gone"), { code: "57P01" });
      return database.pool.query(sql, values);
    }) as never };
    try {
      expect(await takeOver(runId, failing)).toBe(0);
      expect(warn.mock.calls.map(([line]) => JSON.parse(String(line)) as object)).toEqual([
        { kind: "DEBATEAI_TEAM_ALARM", alarm: "CALL_WAIVER_NOT_WRITTEN", code: "57P01", runId, subjectItemId: "orphan-charges", attempts: 1 }]);
    } finally { warn.mockRestore(); }
    expect(await month()).toBe(40);
  });

  it("more than twenty in a day alarms the team once, and the next day starts again", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const counted = { day: "", taken: 0, alarmed: false };
    let clock = new Date("2026-03-01T10:00:00Z");
    const alarms = () => warn.mock.calls.filter(([line]) => String(line).includes("ORPHAN_CHARGES_MANY")).length;
    const take = async (many: number) => {
      const runId = await ownRun();
      for (let at = 0; at < many; at += 1) await left(runId);
      expect(await takeOverOrphanCharges(database.pool, runId, counted, () => clock)).toBe(many);
    };
    try {
      await take(ORPHAN_CHARGES.alarmOver);
      expect(alarms()).toBe(0);
      await take(1);
      await take(1);
      expect(alarms()).toBe(1);
      clock = new Date("2026-03-02T10:00:00Z");
      await take(1);
      expect(alarms()).toBe(1);
      expect(counted.taken).toBe(1);
    } finally { warn.mockRestore(); }
  }, 120_000);
});
