// tests/integration/skipped-turn-rows-0268.test.ts
// Migration 0268 on real PostgreSQL: a skipped turn on the team's list. When our own code fails on one AI turn, the runner skips only that
// turn and the debate goes on; each such turn gets one row (core.run_turn_skip), written by the runner's login through its one writer, read
// by the team through its own door under 0257's rule of who may read, and retired after 12 months beside the failure rows. A skipped turn is
// never a failed debate: no failure row, no line on the failed list, no support email. Who may call what; the step applied again. Data is
// made up.
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  PostgresFailedTasksStaffRepository, PostgresRunFailureMailRepository, PostgresRunFailureRepository, createPool, migrate, type Pool
} from "@debateai/db";
import { provisionRlsLogins, type RlsLogins } from "../support/rls-logins.js";
import { createEncryptedStoryRun, provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";
import { RUN_STOP_CODES_NOT_OURS, failedTasksPageOf } from "../../apps/api/src/failed-tasks.js";

const FUNCTIONS = ["core.reject_run_turn_skip_change()", "core.record_run_turn_skip(uuid,uuid,text,text,text,text,text,text)",
  "core.skipped_turns_list_internal(integer)", "core.retire_run_turn_skips(integer)", "staff.read_skipped_turns(jsonb,text,integer,boolean)"] as const;
const GRANTED: Readonly<Record<string, string>> = {
  "core.record_run_turn_skip(uuid,uuid,text,text,text,text,text,text)": "debateai_rls_all_accounts",
  "core.retire_run_turn_skips(integer)": "debateai_rls_all_accounts",
  "staff.read_skipped_turns(jsonb,text,integer,boolean)": "debateai_billing_runtime"
};
const ROLES = ["debateai_runtime", "debateai_billing_runtime", "debateai_authorization_runtime", "debateai_erasure_runtime", "debateai_replay",
  "debateai_data_export_worker", "debateai_rls_all_accounts"] as const;
const WORKER = "runner:skipped-turns";
const PLACE = ["apps/runner/src/index.ts:120 fileReview", "apps/runner/src/index.ts:80 runTurn"] as const;

let database: TestDatabase;
let logins: RlsLogins;
let owner: StoryEncryptedOwner;
/** The runner's login (the writer), the API's login (the team's door), its system login (the twelve months' sweep). */
let runner: Pool;
let api: Pool;
let system: Pool;

const hash = (value: string = randomUUID()) => `sha256:${createHash("sha256").update(value).digest("hex")}`;
type Actor = Readonly<{ userId: string; sessionId: string; staffId: string; context: Record<string, unknown> }>;
let ownerStaff: Actor;
let member: Actor;
let gifted: Actor;

/** A staff member as the staff ceremony leaves one, with its privilege session (0235's own fixture); the Owner holds TEAM_GRANT and the designation. */
async function staffActor(designated: boolean): Promise<Actor> {
  const userId = randomUUID(), sessionId = randomUUID(), staffId = randomUUID(), privilegeId = randomUUID(), q = database.pool;
  await q.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,password_hash,pseudonym,state,adult_affirmed_at)
    VALUES($1,$2,'{}','{}','fixture-password',$3,'active',now())`, [userId, createHash("sha256").update(userId).digest(), userId]);
  await q.query(`INSERT INTO identity.mfa_factor(mfa_factor_id,user_id,factor_type,secret_ciphertext,state,created_at,verified_at,last_accepted_step)
    VALUES($1,$2,'totp','{}','active',now(),now(),1)`, [randomUUID(), userId]);
  await q.query("INSERT INTO identity.channel_binding(user_id,channel_type,address_ciphertext,state,created_at,verified_at) VALUES($1,'email','{}','verified',now(),now())", [userId]);
  await q.query(`INSERT INTO identity.session(session_id,user_id,token_hash,csrf_token_hash,binding_context,idle_expires_at,absolute_expires_at,last_mfa_at)
    VALUES($1,$2,$3,$4,'{}',now()+interval '1 hour',now()+interval '2 hours',now())`, [sessionId, userId, hash(sessionId), hash("csrf" + sessionId)]);
  await q.query("INSERT INTO staff.subject(staff_id,user_id,capabilities) VALUES($1,$2,$3)", [staffId, userId,
    designated ? ["TEAM_READ", "TEAM_INVITE", "TEAM_GRANT", "TEAM_DISABLE", "AUDIT_READ", "EMERGENCY_DISABLE"] : ["TEAM_READ", "AUDIT_READ", "EMERGENCY_DISABLE"]]);
  if (designated) {
    await q.query("UPDATE staff.owner_designation SET active=false WHERE active");
    await q.query("INSERT INTO staff.owner_designation(staff_id) VALUES($1)", [staffId]);
  }
  await q.query(`INSERT INTO staff.privilege_session(privilege_session_id,staff_id,user_id,ordinary_session_id,token_hash,csrf_token_hash,security_epoch,account_security_epoch,grant_revision,idle_expires_at,absolute_expires_at)
    VALUES($1,$2,$3,$4,$5,$6,0,0,0,now()+interval '15 minutes',now()+interval '2 hours')`, [privilegeId, staffId, userId, sessionId, hash(privilegeId), hash("staff-csrf" + privilegeId)]);
  const context = (await api.query("SELECT staff.read_context($1,$2,$3) AS context", [userId, sessionId, hash(privilegeId)])).rows[0].context as Record<string, unknown>;
  return { userId, sessionId, staffId, context };
}

/** Statements only the definers make, put in place by the harness's superuser with triggers off for them. */
async function asSuperuser(statements: readonly (readonly [string, readonly unknown[]])[]): Promise<void> {
  const client = await database.pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    for (const [sql, values] of statements) await client.query(sql, [...values]);
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
}
/** A work item of the run, CLAIMED by this file's worker, written past every trigger as the database's own fixtures write one; its id. */
async function claimedItem(runId: string): Promise<string> {
  const id = randomUUID();
  await asSuperuser([[`INSERT INTO core.work_item (work_item_id,run_id,battery_row_id,node_set,command_key,state,claimed_by,claim_deadline,created_at_seq)
    VALUES ($1,$2,'Q1','[]'::jsonb,$3,'CLAIMED',$4,$5,ledger.allocate_sequence())`, [id, runId, `skipped-turns:${randomUUID()}`, WORKER,
    new Date(Date.now() + 60_000)]]]);
  return id;
}
async function debate(label: string): Promise<Readonly<{ runId: string; workItemId: string }>> {
  const runId = await createEncryptedStoryRun(database.pool, owner, `skipped turns ${label} ${randomUUID()}`);
  return { runId, workItemId: await claimedItem(runId) };
}
const skips = () => new PostgresRunFailureRepository(runner);
const skip = (at: Readonly<{ runId: string; workItemId: string }>, extra: Partial<Parameters<PostgresRunFailureRepository["recordTurnSkip"]>[0]> = {}) =>
  skips().recordTurnSkip({ runId: at.runId, workItemId: at.workItemId, step: "REVIEW", cause: "NOT_SAVED", code: "MAP_WRITE_REFUSED", pathRef: "b1",
    callSiteKey: "REVIEW:seat-2", place: PLACE, ...extra });
const listed = async (actor: Actor = ownerStaff, days = 1, offered = false) =>
  new PostgresFailedTasksStaffRepository(api).readSkippedTurns(actor.context as never, hash(actor.sessionId), days, offered);
const rowsOf = async (runId: string) => (await database.pool.query<{ skip_no: number; step: string; call_site_key: string }>(
  "SELECT skip_no, step, call_site_key FROM core.run_turn_skip WHERE run_id=$1 ORDER BY skip_no", [runId])).rows;

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  owner = await provisionStoryEncryptedOwner(database.pool);
  logins = await provisionRlsLogins(database);
  runner = createPool(logins.url("RUNNER_DATABASE_URL"));
  api = createPool(logins.url("DATABASE_URL"));
  system = createPool(logins.url("API_SYSTEM_DATABASE_URL"));
  ownerStaff = await staffActor(true);
  member = await staffActor(false);
  gifted = await staffActor(false);
  // The Owner's gift of "may read AI work" (0235), as its own door writes it.
  await database.pool.query(`INSERT INTO staff.ai_work_reader (staff_id, granted_by_staff_id, granted_designation_id, granted_operation_id)
    VALUES ($1,$2,(SELECT designation_id FROM staff.owner_designation WHERE active),$3)`, [gifted.staffId, ownerStaff.staffId, randomUUID()]);
}, 600_000);
afterAll(async () => {
  for (const pool of [runner, api, system]) await pool?.end().catch(() => undefined);
  await logins?.end();
  await database?.stop();
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
});

describe("0268: who may call what", () => {
  it("no login has any right on the table; each function is callable by its one role; the door is the staff owner's, the rest the failure rows' owner's", async () => {
    for (const role of [...ROLES, "debateai_staff_security_owner"]) {
      expect((await database.pool.query<{ ok: boolean }>("SELECT has_table_privilege($1,'core.run_turn_skip','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS ok",
        [role])).rows[0]!.ok, role).toBe(false);
    }
    for (const signature of FUNCTIONS) {
      for (const role of ["public", ...ROLES]) {
        expect((await database.pool.query<{ ok: boolean }>("SELECT has_function_privilege($1,$2,'EXECUTE') AS ok", [role, signature])).rows[0]!.ok,
          `${role} ${signature}`).toBe(GRANTED[signature] === role);
      }
    }
    expect((await database.pool.query<{ ok: boolean }>("SELECT has_function_privilege('debateai_staff_security_owner','core.skipped_turns_list_internal(integer)','EXECUTE') AS ok"))
      .rows[0]!.ok).toBe(true);
    const owners = (await database.pool.query<{ signature: string; owner: string; failure_owner: string }>(`SELECT signature,
        pg_get_userbyid(p.proowner) AS owner, (SELECT pg_get_userbyid(c.relowner) FROM pg_class AS c WHERE c.oid='core.run_failure'::regclass) AS failure_owner
      FROM unnest($1::text[]) AS signature JOIN pg_proc AS p ON p.oid = to_regprocedure(signature)`, [FUNCTIONS])).rows;
    for (const row of owners) expect(row.owner, row.signature).toBe(row.signature.startsWith("staff.") ? "debateai_staff_security_owner" : row.failure_owner);
    expect((await database.pool.query<{ rls: boolean; same: boolean }>(`SELECT c.relrowsecurity AS rls,
      c.relowner = (SELECT f.relowner FROM pg_class AS f WHERE f.oid='core.run_failure'::regclass) AS same FROM pg_class AS c WHERE c.oid='core.run_turn_skip'::regclass`))
      .rows[0]).toEqual({ rls: false, same: true });
    // The API's request login may not write a skip, and the runner may not read the team's list.
    const at = await debate("roles");
    await expect(api.query("SELECT core.record_run_turn_skip($1,$2,'REVIEW','IN_TURN','X',NULL,'K','')", [at.runId, at.workItemId]))
      .rejects.toMatchObject({ code: "42501" });
    await expect(runner.query("SELECT core.skipped_turns_list_internal(1)")).rejects.toMatchObject({ code: "42501" });
    await expect(api.query("SELECT core.retire_run_turn_skips(1)")).rejects.toMatchObject({ code: "42501" });
  });
});

describe("0268: the runner's writer", () => {
  it("one row per turn, numbered in order; the same turn again adds none; a work item of another run or a value out of its rule is refused", async () => {
    const at = await debate("writer");
    expect(await skip(at)).toBe(1);
    expect(await skip(at, { step: "EXPANSION", cause: "IN_TURN", callSiteKey: "EXPANSION:seat-1", pathRef: null, place: [] })).toBe(2);
    // A retry or a Continue meets the same skip again: no second row, whatever its code or place this time.
    expect(await skip(at, { code: "OTHER_CODE", place: ["apps/runner/src/index.ts:1 other"] })).toBeNull();
    expect(await skip(at, { step: "MAKER_POSITION", callSiteKey: "REVIEW:seat-2" })).toBe(3);
    expect(await rowsOf(at.runId)).toEqual([{ skip_no: 1, step: "REVIEW", call_site_key: "REVIEW:seat-2" },
      { skip_no: 2, step: "EXPANSION", call_site_key: "EXPANSION:seat-1" }, { skip_no: 3, step: "MAKER_POSITION", call_site_key: "REVIEW:seat-2" }]);
    const stored = (await database.pool.query("SELECT outcome, cause, code, path_ref, place FROM core.run_turn_skip WHERE run_id=$1 AND skip_no=1", [at.runId])).rows[0];
    expect(stored).toEqual({ outcome: "TURN_SKIPPED", cause: "NOT_SAVED", code: "MAP_WRITE_REFUSED", path_ref: "b1", place: PLACE.join("\n") });

    const other = await debate("writer-other");
    await expect(skip({ runId: other.runId, workItemId: at.workItemId })).rejects.toMatchObject({ code: "22023", message: "RUN_TURN_SKIP_INPUT_INVALID" });
    await expect(skip(other, { step: "ARGUING" as never })).rejects.toMatchObject({ code: "23514" });
    await expect(skip(other, { cause: "SOMETHING" as never })).rejects.toMatchObject({ code: "23514" });
    await expect(skip(other, { code: "not a code" })).rejects.toMatchObject({ code: "23514" });
    await expect(skip(other, { callSiteKey: "has a space" })).rejects.toMatchObject({ code: "23514" });
    await expect(skip(other, { place: Array.from({ length: 9 }, (_, index) => `apps/runner/src/index.ts:${String(index)} frame`) }))
      .rejects.toMatchObject({ code: "23514" });
    expect(await rowsOf(other.runId)).toEqual([]);
  });

  it("a row is never changed, a young one never deleted, and the table never truncated, even by its owner's superuser", async () => {
    const at = await debate("append-only");
    expect(await skip(at)).toBe(1);
    await expect(database.pool.query("UPDATE core.run_turn_skip SET code='CHANGED' WHERE run_id=$1", [at.runId]))
      .rejects.toMatchObject({ code: "55000", message: "RUN_TURN_SKIP_APPEND_ONLY" });
    await expect(database.pool.query("DELETE FROM core.run_turn_skip WHERE run_id=$1", [at.runId]))
      .rejects.toMatchObject({ code: "55000", message: "RUN_TURN_SKIP_APPEND_ONLY" });
    await expect(database.pool.query("TRUNCATE core.run_turn_skip")).rejects.toThrow();
    expect(await rowsOf(at.runId)).toHaveLength(1);
  });
});

describe("0268: a skipped turn is never a failed debate", () => {
  it("no failure row, no line on the failed list, no support email; the team's door lists it with its debate, a dig's with the debate it was dug from", async () => {
    const root = await debate("root");
    const dig = await debate("dig");
    const investigationId = randomUUID();
    await asSuperuser([
      ["INSERT INTO identity.investigation (investigation_id,owner_ref,root_run_id,state) VALUES ($1,$2,$3,'open')", [investigationId, owner.ownerRef, root.runId]],
      ["INSERT INTO identity.investigation_member (run_id,investigation_id,owner_ref) VALUES ($1,$2,$3)", [root.runId, investigationId, owner.ownerRef]],
      ["INSERT INTO identity.investigation_member (run_id,investigation_id,owner_ref,parent_run_id,places,mode) VALUES ($1,$2,$3,$4,'{b1}','quick')",
        [dig.runId, investigationId, owner.ownerRef, root.runId]]]);
    expect(await skip(root, { cause: "IN_TURN", step: "MAKER_POSITION", callSiteKey: "MAKER_POSITION:seat-3" })).toBe(1);
    expect(await skip(dig)).toBe(1);

    expect((await database.pool.query("SELECT 1 FROM core.run_failure WHERE run_id = ANY($1::uuid[])", [[root.runId, dig.runId]])).rows).toEqual([]);
    const repository = new PostgresFailedTasksStaffRepository(api);
    const list = await repository.readList(ownerStaff.context as never, hash(ownerStaff.sessionId), 30, false);
    expect(list.items.map((item) => item.run_id)).not.toContain(root.runId);
    expect(list.items.map((item) => item.run_id)).not.toContain(dig.runId);
    const mail = new PostgresRunFailureMailRepository(system);
    await database.pool.query("UPDATE core.run_failure_mail SET claim_day = NULL, claims_that_day = 0");
    const claimed = (await mail.claim(50, RUN_STOP_CODES_NOT_OURS)).map((claim) => claim.run_id);
    expect(claimed).not.toContain(root.runId);
    expect(claimed).not.toContain(dig.runId);
    expect((await database.pool.query("SELECT 1 FROM core.run_failure_mail WHERE run_id = ANY($1::uuid[])", [[root.runId, dig.runId]])).rows).toEqual([]);

    const turns = await listed();
    const ofDig = turns.find((turn) => turn.run_id === dig.runId)!;
    expect(ofDig).toMatchObject({ skip_no: 1, work_item_id: dig.workItemId, outcome: "TURN_SKIPPED", cause: "NOT_SAVED", step: "REVIEW",
      code: "MAP_WRITE_REFUSED", path_ref: "b1", call_site_key: "REVIEW:seat-2", place: PLACE.join("\n"), debate_run_id: root.runId, dig: true });
    expect(ofDig.skipped_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u);
    expect(turns.find((turn) => turn.run_id === root.runId)).toMatchObject({ cause: "IN_TURN", step: "MAKER_POSITION", debate_run_id: root.runId, dig: false });
    // Newest first.
    expect(turns.findIndex((turn) => turn.run_id === dig.runId)).toBeLessThan(turns.findIndex((turn) => turn.run_id === root.runId));
    // The page the route sends: the turns apart, never an item of the list.
    const page = failedTasksPageOf(list, new Set(), turns);
    expect(page.items.map((item) => item.run_id)).not.toContain(dig.runId);
    expect(page.skipped_turns!.find((turn) => turn.run_id === dig.runId)).toMatchObject({ debate_run_id: root.runId, dig: true, cause: "NOT_SAVED" });
    expect(JSON.stringify(page)).not.toContain(owner.ownerRef);
  });
});

describe("0268: the team's door", () => {
  it("the Owner always; a member given \"may read AI work\" only while it is offered; anyone else refused; the days are 0257's", async () => {
    const at = await debate("door");
    expect(await skip(at)).toBe(1);
    await expect(listed(member, 1, true)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    await expect(listed(gifted, 1, false)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    expect((await listed(gifted, 1, true)).map((turn) => turn.run_id)).toContain(at.runId);
    expect((await listed(ownerStaff, 1, false)).map((turn) => turn.run_id)).toContain(at.runId);
    for (const days of [0, 31]) await expect(listed(ownerStaff, days)).rejects.toMatchObject({ code: "22023", message: "SKIPPED_TURNS_INPUT_INVALID" });
    // Written three UTC days ago: in the last 7 days, not today.
    const older = await debate("door-older");
    expect(await skip(older)).toBe(1);
    await asSuperuser([["UPDATE core.run_turn_skip SET skipped_at = clock_timestamp() - interval '3 days' WHERE run_id=$1", [older.runId]]]);
    expect((await listed(ownerStaff, 1)).map((turn) => turn.run_id)).not.toContain(older.runId);
    expect((await listed(ownerStaff, 7)).map((turn) => turn.run_id)).toContain(older.runId);
  });
});

describe("0268: twelve months", () => {
  it("the API's sweep retires rows older than 12 months with the failure rows' retire, oldest first, and leaves younger ones", async () => {
    const old = await debate("retire-old");
    const young = await debate("retire-young");
    expect(await skip(old)).toBe(1);
    expect(await skip(young)).toBe(1);
    await asSuperuser([["UPDATE core.run_turn_skip SET skipped_at = clock_timestamp() - interval '13 months' WHERE run_id=$1", [old.runId]]]);
    await expect(system.query("SELECT core.retire_run_turn_skips(0)")).rejects.toMatchObject({ code: "22023", message: "RUN_TURN_SKIP_RETIRE_INVALID" });
    expect(await new PostgresRunFailureMailRepository(system).retire(1000)).toBeGreaterThanOrEqual(1);
    expect(await rowsOf(old.runId)).toEqual([]);
    expect(await rowsOf(young.runId)).toHaveLength(1);
    expect((await runner.query<{ retired: number }>("SELECT core.retire_run_turn_skips(10) AS retired")).rows[0]!.retired).toBe(0);
  });
});

describe("0268 applied again", () => {
  // As 0264's suite does: migrate() again replays each applied step by its receipt and postcondition; the SQL never runs twice.
  it("changes nothing", async () => {
    const at = await debate("again");
    expect(await skip(at)).toBe(1);
    const before = await listed(ownerStaff, 30);
    await migrate(database.pool);
    expect((await database.pool.query("SELECT count(*)::int AS steps FROM public.debateai_schema_migration WHERE name=$1", ["0268_skipped_turn_rows.sql"])).rows)
      .toEqual([{ steps: 1 }]);
    expect(await listed(ownerStaff, 30)).toEqual(before);
  });
});
