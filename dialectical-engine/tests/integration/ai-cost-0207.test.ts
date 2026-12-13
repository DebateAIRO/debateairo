// tests/integration/ai-cost-0207.test.ts
// Migration 0207 on real PostgreSQL: each charge's list price and basis kept beside it, and the Owner's two reads of the AI cost.
// What the writer writes and refuses, who may call what, that the Owner's doors refuse a caller with no staff authority, and, on a
// seeded debate (its story, a private dig, a public dig by another account), what the two reads add up and to which run. The
// reads are called on the superuser here: the doors only ask TEAM_GRANT around them. Amounts and names are made up.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresAiCostRepository, createPool, migrate, type Pool } from "@debateai/db";
import * as contract from "@debateai/contract";
import { PostgresModelSpendStore, buildAiCostDebate, buildAiCostPage, type AiCostDebateAnswer, type AiCostSpanAnswer } from "@debateai/budget";
import { provisionRlsLogins, seedSessionAccount, type RlsLogins, type RlsTestAccount } from "../support/rls-logins.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let logins: RlsLogins;
let runner: Pool;
const opened: Pool[] = [];
const ROLES = ["debateai_runtime", "debateai_billing_runtime", "debateai_authorization_runtime", "debateai_erasure_runtime", "debateai_replay",
  "debateai_data_export_worker", "debateai_rls_all_accounts"];
const QUESTION = "A question only a person wrote";
const REPLY = "A reply only a model wrote";
const query = (sql: string, values: unknown[] = []) => database.pool.query(sql, values);
const may = async (role: string, signature: string): Promise<boolean> => (await query(
  "SELECT has_function_privilege($1, $2, 'EXECUTE') AS ok", [role, signature])).rows[0]!.ok as boolean;
const today = new Date().toISOString().slice(0, 10);
const daysAgo = (days: number): string => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

/** Rows written with their triggers off, as the runner's definers would have written them. */
async function seeded(statements: ReadonlyArray<readonly [string, readonly unknown[]]>): Promise<void> {
  const seed = await database.pool.connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    for (const [sql, values] of statements) await seed.query(sql, [...values]);
    await seed.query("COMMIT");
  } catch (error) { await seed.query("ROLLBACK"); throw error; } finally { seed.release(); }
}

/** A debate run of the owner's, asked at `asOf`, on `plan`. */
async function ownRun(owner: RlsTestAccount, asOf: string, plan: "free" | "premium" | null = null): Promise<string> {
  const runId = randomUUID();
  const seq = (await query("SELECT ledger.allocate_sequence() AS seq")).rows[0]!.seq as string;
  await seeded([[`INSERT INTO core.run
      (run_id,question_line,asker_id,session_id,caller_scope,as_of,asker_risk_tier,risk_tier,
       tier_source,tier_provenance_ref,composition_budget_tier,depth_params,agent_count,discovered_panel,
       stranger_sample_rate,envelope_basis,register_version,battery_version,ask_contract,created_at_seq,
       question_blind_index_version,content_encryption_version,plan_tier)
      VALUES ($1,$5,$2,$3,'ASKER',$6::timestamptz,'standard','standard','ASKER','fixture','low',
       '{}'::jsonb,2,'[{},{}]'::jsonb,0,'{}'::jsonb,1,'fixture','{}'::jsonb,$4,1,1,$7)`,
      [runId, `owner:${owner.ownerRef}`, randomUUID(), seq, QUESTION, asOf, plan]],
    ["INSERT INTO core.run_ownership_event(run_id,owner_ref,at_seq) VALUES ($1,$2,$3)", [runId, owner.ownerRef, seq]]]);
  return runId;
}

/** One charge; its id. */
async function charge(input: Readonly<{ runId: string | null; source: string; provider: string; micros: number; attemptId?: string;
  day?: string; inputTokens?: number; outputTokens?: number }>): Promise<string> {
  const spendId = randomUUID();
  // Written as their writers would write them (a charge before Start only through its own writer, 0158), so with triggers off.
  await seeded([[`INSERT INTO ledger.model_spend (spend_id,spend_source,run_id,provider_ref,charged_on,charge_micros,input_tokens,output_tokens,attempt_id)
    VALUES ($1,$2,$3,$4,$5::date,$6,$7,$8,$9)`, [spendId, input.source, input.runId, input.provider, input.day ?? today, input.micros,
    input.inputTokens ?? 10, input.outputTokens ?? 5, input.attemptId ?? null]]]);
  return spendId;
}

/** A call's ledger row, its reply recorded under `reply.provider` when given. */
async function call(runId: string, attemptId: string, callSiteKey: string, provider: string, role: string | null,
  reply?: Readonly<{ provider: string; maker: string; model: string; cached: number | null }>): Promise<void> {
  const artifactId = reply === undefined ? null : randomUUID();
  await seeded([
    ...(reply === undefined ? [] : [[`INSERT INTO ledger.raw_artifact (
        raw_artifact_id, attempt_id, run_id, provider_ref, provider, model_id, maker, model_version, raw_text, metadata_json,
        parse_status, parse_error, input_hash, contract_hash, content_hash, at_seq, input_hash_version, content_hash_version, cached_input_tokens
      ) VALUES ($1,$2,$3,$4,'openai-compatible-http',$5,$6,'v1',$7,'{}'::jsonb,'PARSED',NULL,$8,$9,$10,ledger.allocate_sequence(),1,1,$11)`,
      [artifactId, attemptId, runId, reply.provider, reply.model, reply.maker, REPLY, "1".repeat(64), "2".repeat(64), "3".repeat(64), reply.cached]] as const]),
    [`INSERT INTO ledger.ledger_entry (
        sequence, run_id, attempt_id, action_kind, call_site_key, subject_item_id, stance_at_action, outcome, actor_ref,
        input_hash, contract_hash, raw_artifact_ref, started_at, finished_at, model_role
      ) VALUES (ledger.allocate_sequence(),$1,$2,'MODEL_CALL',$3,'subject','UNASSIGNED','OK',$4,'input','contract',$5,
        clock_timestamp(),clock_timestamp(),$6)`, [runId, attemptId, callSiteKey, provider, artifactId, role]]]);
}

const basis = async (spendId: string, listMicros: number, kind: string): Promise<boolean> =>
  (await runner.query<{ written: boolean }>("SELECT ledger.record_spend_basis($1,$2,$3) AS written", [spendId, listMicros, kind])).rows[0]!.written;

type Seeded = Readonly<{ ana: RlsTestAccount; ben: RlsTestAccount; root: string; privateDig: string; publicDig: string; publication: string;
  alone: string; small: string; old: string; review: readonly [string, string] }>;
let s: Seeded;

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  logins = await provisionRlsLogins(database);
  runner = createPool(logins.url("RUNNER_DATABASE_URL"), { max: 1 });
  opened.push(runner);
  const ana = await seedSessionAccount(database.pool, "ai-cost-ana");
  const ben = await seedSessionAccount(database.pool, "ai-cost-ben");
  // Ana's debate, her private dig of it, and Ben's dig of it once it was public; its page is the debate's current publication.
  const root = await ownRun(ana, "2026-11-01T10:00:00Z", "premium");
  const privateDig = await ownRun(ana, "2026-11-01T11:00:00Z", "premium");
  const publicDig = await ownRun(ben, "2026-11-01T12:00:00Z", "free");
  const publication = randomUUID();
  const investigationId = randomUUID();
  const seq = (await query("SELECT ledger.allocate_sequence() AS seq")).rows[0]!.seq as string;
  await seeded([
    ["INSERT INTO identity.investigation (investigation_id,owner_ref,root_run_id,state) VALUES ($1,$2,$3,'open')", [investigationId, ana.ownerRef, root]],
    ["INSERT INTO identity.investigation_member (run_id,investigation_id,owner_ref) VALUES ($1,$2,$3)", [root, investigationId, ana.ownerRef]],
    ["INSERT INTO identity.investigation_member (run_id,investigation_id,owner_ref,parent_run_id,places,mode) VALUES ($1,$2,$3,$4,'{b1}','quick')",
      [privateDig, investigationId, ana.ownerRef, root]],
    ["INSERT INTO identity.investigation_member (run_id,investigation_id,owner_ref,parent_run_id,places,mode) VALUES ($1,$2,$3,$4,'{b2}','quick')",
      [publicDig, investigationId, ben.ownerRef, root]],
    [`INSERT INTO serve.publication_snapshot (publication_ref,run_id,format_version,content_ciphertext,created_at)
      VALUES ($1::uuid,$2,1,jsonb_build_object('v','1','keyId','publication-snapshot:' || $1::uuid::text || ':v1','nonce','AA','ct','AA','tag','AA'),now())`, [publication, root]],
    ["INSERT INTO core.run_visibility_event (run_id,publication_ref,state,actor_audit_token,warning_version,occurred_at,at_seq) VALUES ($1,$2,'PUBLISHED',$3,'PUBLIC_INDEXED_V1',now(),$4)",
      [root, publication, randomUUID(), seq]],
    ["INSERT INTO identity.public_contribution (dig_run_id,owner_ref,publication_ref,root_run_id,parent_run_id,position_ref) VALUES ($1,$2,$3,$4,$4,'b2')",
      [publicDig, ben.ownerRef, publication, root]]]);

  // The debate: one review call charged in two rows (its reply's cached count once), another review call of the same family, the
  // story's call, and a charge from forty days ago with no call on record.
  const [first, second, story] = [randomUUID(), randomUUID(), randomUUID()];
  const pointA = randomUUID();
  await call(root, first, `JUDGE:review:${pointA}`, "provider:alpha", "REVIEWER", { provider: "provider:alpha", maker: "Maker A", model: "model-a", cached: 30 });
  await call(root, second, `JUDGE:review:${randomUUID().toUpperCase()}`, "provider:alpha", "REVIEWER", { provider: "provider:alpha", maker: "Maker A", model: "model-a", cached: 10 });
  await call(root, story, "STORY:STORYTELLER:1", "provider:beta", null);
  const review = [await charge({ runId: root, source: "RUN", provider: "provider:alpha", micros: 100, attemptId: first, inputTokens: 200, outputTokens: 20 }),
    await charge({ runId: root, source: "RUN", provider: "provider:alpha", micros: 50, attemptId: first, inputTokens: 100, outputTokens: 10 })] as const;
  const third = await charge({ runId: root, source: "RUN", provider: "provider:alpha", micros: 40, attemptId: second, inputTokens: 50, outputTokens: 5 });
  await charge({ runId: root, source: "STORY", provider: "provider:beta", micros: 70, attemptId: story });
  await charge({ runId: root, source: "RUN", provider: "provider:alpha", micros: 5, day: daysAgo(40) });
  // The private dig's one call, and the public dig's climb, whose reply was recorded under another provider than the charge's.
  const [digCall, climbCall] = [randomUUID(), randomUUID()];
  await call(privateDig, digCall, "JUDGE:defender:root0", "provider:beta", "SUPPORT_ATTACK", { provider: "provider:beta", maker: "Maker B", model: "model-b", cached: null });
  await call(publicDig, climbCall, "PATH_CLIMB:WRITER:1", "provider:gamma", null, { provider: "provider:other", maker: "Maker O", model: "model-o", cached: 99 });
  const digCharge = await charge({ runId: privateDig, source: "RUN", provider: "provider:beta", micros: 25, attemptId: digCall });
  const climbCharge = await charge({ runId: publicDig, source: "PATH_CLIMB", provider: "provider:gamma", micros: 15, attemptId: climbCall });
  // Bases, through the runner's own login: two for the first call (the second on the fallback), the second call's, the dig's and the climb's.
  expect(await basis(review[0], 120, "VENDOR_FIGURE")).toBe(true);
  expect(await basis(review[1], 60, "LIST_FALLBACK")).toBe(true);
  expect(await basis(third, 40, "LIST_PRICE")).toBe(true);
  expect(await basis(digCharge, 30, "VENDOR_PRICES")).toBe(true);
  expect(await basis(climbCharge, 15, "LIST_FALLBACK")).toBe(true);

  // Two more debates charged today, one charged only forty days ago, and charges outside any debate.
  const alone = await ownRun(ana, "2026-11-02T10:00:00Z");
  const small = await ownRun(ben, "2026-11-03T10:00:00Z");
  const old = await ownRun(ana, "2026-10-01T10:00:00Z");
  await charge({ runId: alone, source: "RUN", provider: "provider:beta", micros: 500 });
  await charge({ runId: small, source: "RUN", provider: "provider:alpha", micros: 10 });
  await charge({ runId: old, source: "RUN", provider: "provider:alpha", micros: 900, day: daysAgo(40) });
  await charge({ runId: null, source: "PRE_START", provider: "provider:alpha", micros: 7 });
  await charge({ runId: null, source: "PRE_START", provider: "provider:alpha", micros: 7 });
  await charge({ runId: null, source: "SUPPORT", provider: "provider:beta", micros: 3 });
  await charge({ runId: null, source: "SUPPORT", provider: "provider:beta", micros: 1000, day: daysAgo(200) });
  s = { ana, ben, root, privateDig, publicDig, publication, alone, small, old, review };
}, 300_000);

afterAll(async () => {
  await Promise.all(opened.map((pool) => pool.end()));
  await logins?.end();
  await database?.stop();
});

describe("0207: each charge's list price and basis", () => {
  it("the writer: true once, false for a charge that has its row and for no charge; refuses a missing value, a negative amount, an unknown basis and a list below the charge", async () => {
    const fresh = await charge({ runId: s.old, source: "RUN", provider: "provider:alpha", micros: 20, day: daysAgo(200) });
    expect(await basis(fresh, 20, "VENDOR_FIGURE")).toBe(true);
    expect(await basis(fresh, 25, "LIST_PRICE")).toBe(false);
    expect(await basis(randomUUID(), 20, "LIST_PRICE")).toBe(false);
    expect((await query("SELECT list_micros, charge_basis FROM ledger.model_spend_basis WHERE spend_id=$1", [fresh])).rows)
      .toEqual([{ list_micros: "20", charge_basis: "VENDOR_FIGURE" }]);
    const other = await charge({ runId: s.old, source: "RUN", provider: "provider:alpha", micros: 20, day: daysAgo(200) });
    for (const [list, kind] of [[null, "LIST_PRICE"], [-1, "LIST_PRICE"], [20, "LIST"], [20, null], [19, "VENDOR_FIGURE"]] as const) {
      await expect(runner.query("SELECT ledger.record_spend_basis($1,$2,$3)", [other, list, kind]), `${String(list)} ${String(kind)}`)
        .rejects.toMatchObject({ code: "22023", message: "SPEND_BASIS_INVALID" });
    }
    await expect(runner.query("SELECT ledger.record_spend_basis(NULL,20,'LIST_PRICE')")).rejects.toMatchObject({ code: "22023", message: "SPEND_BASIS_INVALID" });
    expect((await query("SELECT count(*)::int AS n FROM ledger.model_spend_basis WHERE spend_id=$1", [other])).rows[0]!.n).toBe(0);
  });

  it("the table: ids, amounts and one code; append-only; no login may read or write it", async () => {
    const columns = (await query(`SELECT attname AS name, format_type(atttypid, atttypmod) AS type FROM pg_attribute
      WHERE attrelid='ledger.model_spend_basis'::regclass AND attnum > 0 AND NOT attisdropped ORDER BY attnum`)).rows;
    expect(columns).toEqual([{ name: "spend_id", type: "uuid" }, { name: "list_micros", type: "bigint" }, { name: "charge_basis", type: "text" },
      { name: "recorded_at", type: "timestamp with time zone" }]);
    const triggers = (await query("SELECT tgname FROM pg_trigger WHERE tgrelid='ledger.model_spend_basis'::regclass AND NOT tgisinternal ORDER BY tgname")).rows;
    expect(triggers.map((row) => row.tgname)).toEqual(["reject_mutation", "reject_truncate"]);
    await expect(query("UPDATE ledger.model_spend_basis SET list_micros = list_micros + 1")).rejects.toThrow();
    await expect(query("DELETE FROM ledger.model_spend_basis")).rejects.toThrow();
    for (const role of [...ROLES, "debateai_staff_security_owner"]) {
      expect((await query("SELECT has_table_privilege($1, 'ledger.model_spend_basis', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS ok", [role])).rows[0]!.ok, role).toBe(false);
    }
    // The API's request login may neither call the writer nor read the table.
    const api = createPool(logins.url("DATABASE_URL"), { max: 1 });
    opened.push(api);
    await expect(api.query("SELECT ledger.record_spend_basis($1,1,'LIST_PRICE')", [s.review[0]])).rejects.toMatchObject({ code: "42501" });
    await expect(api.query("SELECT count(*) FROM ledger.model_spend_basis")).rejects.toMatchObject({ code: "42501" });
    await expect(runner.query("SELECT count(*) FROM ledger.model_spend_basis")).rejects.toMatchObject({ code: "42501" });
  });

  it("who may call what: the writer the cross-account marker's, as the INSERT on ledger.model_spend; the reads the staff owner's; the doors the API's billing role's", async () => {
    for (const role of ROLES) {
      const writes = (await query("SELECT has_table_privilege($1, 'ledger.model_spend', 'INSERT') AS ok", [role])).rows[0]!.ok as boolean;
      expect(await may(role, "ledger.record_spend_basis(uuid,bigint,text)"), role).toBe(writes);
      expect(await may(role, "ledger.record_spend_basis(uuid,bigint,text)"), role).toBe(role === "debateai_rls_all_accounts");
      for (const inner of ["ledger.ai_cost_roots(uuid[])", "ledger.ai_cost_trees(uuid[])", "ledger.read_ai_cost_span(integer,integer)", "ledger.read_ai_cost_debate(uuid)"]) {
        expect(await may(role, inner), `${role} ${inner}`).toBe(false);
      }
      for (const door of ["staff.read_ai_cost(jsonb,text,integer,integer)", "staff.read_ai_cost_debate(jsonb,text,uuid)"]) {
        expect(await may(role, door), `${role} ${door}`).toBe(role === "debateai_billing_runtime");
      }
    }
    expect(await may("debateai_staff_security_owner", "ledger.read_ai_cost_span(integer,integer)")).toBe(true);
    expect(await may("debateai_staff_security_owner", "ledger.read_ai_cost_debate(uuid)")).toBe(true);
    for (const fn of ["ledger.record_spend_basis(uuid,bigint,text)", "ledger.read_ai_cost_debate(uuid)", "staff.read_ai_cost(jsonb,text,integer,integer)"]) expect(await may("public", fn), fn).toBe(false);
  });

  it("the Owner's doors refuse a caller with no staff authority before anything is read", async () => {
    const system = createPool(logins.url("API_SYSTEM_DATABASE_URL"), { max: 1 });
    opened.push(system);
    const context = { userId: randomUUID(), staffId: randomUUID(), privilegeSessionId: randomUUID(), securityEpoch: 0, accountSecurityEpoch: 0, grantRevision: 0, designation: "OWNER" };
    const token = `sha256:${"0".repeat(64)}`;
    // The login may call the doors (the API's billing role), so what refuses is the staff authority, not a missing grant.
    expect((await system.query("SELECT has_function_privilege(current_user, 'staff.read_ai_cost(jsonb,text,integer,integer)', 'EXECUTE') AS ok")).rows[0]!.ok).toBe(true);
    const refused = { message: expect.not.stringContaining("permission denied") as unknown };
    await expect(system.query("SELECT staff.read_ai_cost($1::jsonb,$2,7,10)", [context, token])).rejects.toMatchObject(refused);
    await expect(system.query("SELECT staff.read_ai_cost_debate($1::jsonb,$2,$3)", [context, token, s.root])).rejects.toMatchObject(refused);
    await expect(system.query("SELECT staff.read_ai_cost($1::jsonb,$2,7,10)", [context, null])).rejects.toMatchObject(refused);
  });
});

type Group = Readonly<Record<string, unknown>>;
const debate = async (ref: string) => (await query("SELECT ledger.read_ai_cost_debate($1) AS read", [ref])).rows[0]!.read as
  null | { root_run_id: string; started_at: string | null; plan_tier: string | null; publication_ref: string | null;
    runs: Array<Record<string, unknown>>; groups: Group[] };

describe("0207: one debate", () => {
  it("adds every charge of the debate, its story, its private dig and another account's public dig up by run, step and model, as the cost read-out does", async () => {
    const read = (await debate(s.root))!;
    expect(Object.keys(read).sort()).toEqual(["groups", "plan_tier", "publication_ref", "root_run_id", "runs", "started_at"]);
    expect(read).toMatchObject({ root_run_id: s.root, plan_tier: "premium", publication_ref: s.publication });
    expect(new Date(read.started_at!).toISOString()).toBe("2026-11-01T10:00:00.000Z");
    expect(read.runs.map((run) => [run.run_id, run.parent_run_id, run.public_dig])).toEqual([
      [s.root, null, false], [s.privateDig, s.root, false], [s.publicDig, s.root, true]]);
    const keyOf = (group: Group): string => [group.run_id, group.spend_source, group.call_site_key ?? "", group.provider_ref].join(" ");
    const byKey = (left: Group, right: Group): number => keyOf(left) < keyOf(right) ? -1 : keyOf(left) > keyOf(right) ? 1 : 0;
    const sorted = [...read.groups].sort(byKey);
    const zero = { cached_input_tokens: 0, cached_reported_charges: 0, list_micros: 0, listed_charge_micros: 0, listed_charges: 0, fallback_charges: 0 };
    expect(sorted).toEqual([
      // The two review calls are one group: the point's id in the call site reads '#', whatever its case. The first call's two rows
      // bring its reply's cached count once.
      { run_id: s.root, spend_source: "RUN", model_role: "REVIEWER", call_site_key: "JUDGE:review:#", provider_ref: "provider:alpha", maker: "Maker A",
        model_id: "model-a", charges: 3, charge_micros: 190, input_tokens: 350, output_tokens: 35, cached_input_tokens: 40, cached_reported_charges: 3,
        list_micros: 220, listed_charge_micros: 190, listed_charges: 3, fallback_charges: 1 },
      { run_id: s.root, spend_source: "RUN", model_role: null, call_site_key: null, provider_ref: "provider:alpha", maker: null, model_id: null,
        charges: 1, charge_micros: 5, input_tokens: 10, output_tokens: 5, ...zero },
      { run_id: s.root, spend_source: "STORY", model_role: null, call_site_key: "STORY:STORYTELLER:1", provider_ref: "provider:beta", maker: null, model_id: null,
        charges: 1, charge_micros: 70, input_tokens: 10, output_tokens: 5, ...zero },
      { run_id: s.privateDig, spend_source: "RUN", model_role: "SUPPORT_ATTACK", call_site_key: "JUDGE:defender:root0", provider_ref: "provider:beta",
        maker: "Maker B", model_id: "model-b", charges: 1, charge_micros: 25, input_tokens: 10, output_tokens: 5, ...zero,
        list_micros: 30, listed_charge_micros: 25, listed_charges: 1 },
      // The climb's reply was recorded under another provider: no maker, no model and no cached count for the charge.
      { run_id: s.publicDig, spend_source: "PATH_CLIMB", model_role: null, call_site_key: "PATH_CLIMB:WRITER:1", provider_ref: "provider:gamma",
        maker: null, model_id: null, charges: 1, charge_micros: 15, input_tokens: 10, output_tokens: 5, ...zero,
        list_micros: 15, listed_charge_micros: 15, listed_charges: 1, fallback_charges: 1 }
    ].sort(byKey));
  });

  it("names the same debate from a dig's id, another account's public dig and the public page; NULL for an id that names nothing", async () => {
    const whole = await debate(s.root);
    expect(await debate(s.privateDig)).toEqual(whole);
    expect(await debate(s.publicDig)).toEqual(whole);
    expect(await debate(s.publication)).toEqual(whole);
    expect(await debate(randomUUID())).toBeNull();
    // A debate in no investigation and nobody's contribution is its own root, with no page.
    expect(await debate(s.alone)).toMatchObject({ root_run_id: s.alone, plan_tier: null, publication_ref: null,
      runs: [{ run_id: s.alone, parent_run_id: null, public_dig: false }] });
  });

  it("returns nothing a person or a model wrote", async () => {
    const text = JSON.stringify([await debate(s.root), (await query("SELECT ledger.read_ai_cost_span(90,50) AS read")).rows[0]!.read]);
    expect(text).not.toContain(QUESTION);
    expect(text).not.toContain(REPLY);
    expect(text).not.toContain("pseudo-");
  });
});

describe("0207: a span of days", () => {
  it("counts the debates charged in the span with their whole cost, the median and the ninetieth, the dearest, the charges outside a debate and each vendor's months", async () => {
    const read = (await query("SELECT ledger.read_ai_cost_span(7,2) AS read")).rows[0]!.read as Record<string, unknown>;
    expect(Object.keys(read).sort()).toEqual(["dearest", "debate_count", "from", "median_micros", "ninetieth_micros", "outside", "to", "total", "vendors"]);
    expect(read.to).toBe(today);
    expect(read.from).toBe(daysAgo(6));
    // Today's charges only (the writer's test adds none today): the debate's 100+50+40+70, the digs' 25 and 15, the two other debates'
    // 500 and 10, and 7+7+3 outside any debate.
    expect(read.total).toEqual({ charge_micros: 827, charges: 11 });
    // The debate (its whole cost: every run, every day: 305), the one alone (500) and the small one (10); not the one charged forty days ago.
    expect(read.debate_count).toBe(3);
    expect(read.median_micros).toBe(305);
    // The ninetieth of 10, 305 and 500: 305 + 0.8 × 195.
    expect(read.ninetieth_micros).toBe(461);
    const dearest = read.dearest as Array<Record<string, unknown>>;
    expect(dearest.map((line) => line.root_run_id)).toEqual([s.alone, s.root]);
    expect(Object.keys(dearest[1]!).sort()).toEqual(["charge_micros", "charges", "digs", "list_micros", "listed_charge_micros", "listed_charges",
      "plan_tier", "publication_ref", "root_run_id", "started_at"]);
    expect(dearest[1]).toMatchObject({ plan_tier: "premium", publication_ref: s.publication, digs: 2, charge_micros: 305, charges: 7,
      list_micros: 265, listed_charge_micros: 230, listed_charges: 5 });
    expect(dearest[0]).toMatchObject({ plan_tier: null, publication_ref: null, digs: 0, charge_micros: 500, charges: 1, list_micros: 0,
      listed_charge_micros: 0, listed_charges: 0 });
    expect(read.outside).toEqual([{ spend_source: "PRE_START", charge_micros: 14, charges: 2 }, { spend_source: "SUPPORT", charge_micros: 3, charges: 1 }]);
  });

  it("vendors: this UTC month and the two before it, newest month first, by provider", async () => {
    const read = (await query("SELECT ledger.read_ai_cost_span(1,1) AS read")).rows[0]!.read as Record<string, unknown>;
    const rows = (await query("SELECT to_char(charged_on,'YYYY-MM') AS month, provider_ref, charge_micros::int AS micros FROM ledger.model_spend")).rows as
      Array<{ month: string; provider_ref: string; micros: number }>;
    const now = new Date();
    const months = [0, 1, 2].map((back) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString().slice(0, 7));
    const expected = new Map<string, { month: string; provider_ref: string; charge_micros: number; charges: number }>();
    for (const row of rows.filter((candidate) => months.includes(candidate.month))) {
      const key = `${row.month} ${row.provider_ref}`;
      const line = expected.get(key) ?? { month: row.month, provider_ref: row.provider_ref, charge_micros: 0, charges: 0 };
      expected.set(key, { ...line, charge_micros: line.charge_micros + row.micros, charges: line.charges + 1 });
    }
    expect(read.vendors).toEqual([...expected.values()].sort((left, right) =>
      left.month === right.month ? (left.provider_ref < right.provider_ref ? -1 : 1) : (left.month < right.month ? 1 : -1)));
    // The charge of two hundred days ago is in no month shown.
    expect((read.vendors as Array<{ charge_micros: number }>).some((line) => line.charge_micros === 1000)).toBe(false);
  });

  it("refuses a span or a list out of bounds", async () => {
    for (const [days, limit] of [[0, 10], [91, 10], [7, 0], [7, 51], [null, 10], [7, null]] as const) {
      await expect(query("SELECT ledger.read_ai_cost_span($1,$2)", [days, limit]), `${String(days)} ${String(limit)}`)
        .rejects.toMatchObject({ code: "22023", message: "AI_COST_INPUT_INVALID" });
    }
  });
});

// The server reads 0267's two reads, 0207's with what the site paid beside each total.
describe("0207: what the server makes of the two reads", () => {
  it("one debate: the database's answer fits the page's contract once arranged, and its parts, steps and models each add up to the total", async () => {
    const read = (await query("SELECT ledger.read_ai_cost_debate_v2($1) AS read", [s.root])).rows[0]!.read as AiCostDebateAnswer;
    const page = contract.AiCostDebateSchema.parse(buildAiCostDebate(read));
    // No run here has a charge scope, so no person's month counts any of it: the site paid it all.
    expect(page.site_paid).toEqual({ charge_micros: page.total.charge_micros, charges: page.total.charges });
    expect(page.total).toMatchObject({ charge_micros: 305, charges: 7, list_micros: 265, listed_charge_micros: 230, listed_charges: 5, fallback_charges: 2 });
    expect(page.parts.map((part) => [part.kind, part.run_id, part.public_dig, part.charge_micros])).toEqual([
      ["DEBATE", s.root, false, 195], ["STORY", s.root, false, 70], ["DIG", s.privateDig, false, 25], ["DIG", s.publicDig, true, 15]]);
    for (const lines of [page.parts, page.steps, page.models]) {
      expect(lines.reduce((sum, line) => sum + line.charge_micros, 0)).toBe(page.total.charge_micros);
      expect(lines.reduce((sum, line) => sum + line.charges, 0)).toBe(page.total.charges);
    }
    expect(page.steps[0]).toMatchObject({ code: "JUDGE:review", name: "Review: second AI check", words: "the second AI's check of each point", charge_micros: 190 });
  });

  it("a span of days: the database's answer fits the page's contract once arranged", async () => {
    const read = (await query("SELECT ledger.read_ai_cost_span_v2(7,50) AS read")).rows[0]!.read as AiCostSpanAnswer;
    const page = contract.AiCostPageSchema.parse(buildAiCostPage(read, 7, () => undefined));
    expect(page.debates).toMatchObject({ count: 3, median_micros: 305, ninetieth_micros: 461 });
    expect(page.debates.dearest.map((line) => line.root_run_id)).toEqual([s.alone, s.root, s.small]);
    expect(page.outside.map((line) => [line.source, line.words === null])).toEqual([["PRE_START", false], ["SUPPORT", false]]);
    // No gate knows these made-up providers, so each stays a line of its own under its own name.
    expect(page.vendors.every((line) => line.vendor.startsWith("provider:"))).toBe(true);
  });

  it("the meter's store writes a basis on the runner's login: once, and false the second time", async () => {
    const spendId = await charge({ runId: s.small, source: "RUN", provider: "provider:alpha", micros: 4, day: daysAgo(30) });
    const store = new PostgresModelSpendStore(runner);
    await expect(store.recordSpendBasis(spendId, 6, "VENDOR_FIGURE")).resolves.toBe(true);
    await expect(store.recordSpendBasis(spendId, 6, "VENDOR_FIGURE")).resolves.toBe(false);
    expect((await query("SELECT list_micros::int AS list, charge_basis FROM ledger.model_spend_basis WHERE spend_id = $1", [spendId])).rows)
      .toEqual([{ list: 6, charge_basis: "VENDOR_FIGURE" }]);
  });
});

describe("0207: the API's repository", () => {
  it("is refused without staff authority, keeps its time limit to the read's own transaction, and gives the connection back", async () => {
    const system = createPool(logins.url("API_SYSTEM_DATABASE_URL"), { max: 1 });
    opened.push(system);
    const limit = async (): Promise<string> => (await system.query<{ statement_timeout: string }>("SHOW statement_timeout")).rows[0]!.statement_timeout;
    const before = await limit();
    const repository = new PostgresAiCostRepository(system);
    const context = { userId: randomUUID(), staffId: randomUUID(), privilegeSessionId: randomUUID(), securityEpoch: 0, accountSecurityEpoch: 0, grantRevision: 0, designation: "OWNER" };
    const token = `sha256:${"0".repeat(64)}`;
    const refused = { message: expect.not.stringContaining("permission denied") as unknown };
    await expect(repository.readSpan(context as never, token, 7, 10)).rejects.toMatchObject(refused);
    await expect(repository.readDebate(context as never, token, s.root)).rejects.toMatchObject(refused);
    // The pool holds one connection: it came back, and the report's limit did not stay on it.
    expect(await limit()).toBe(before);
  });
});
