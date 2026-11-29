// tests/integration/dig-step-attempts-0196.test.ts
// Migration 0196 on real PostgreSQL: a public dig's last step has numbered attempts. What the catalog promises (the one-turn rule over the
// attempt, two append-only tables no login may read, the restated guard that still reads no setting, who may call what) and what each door
// refuses before it reads anything. The attempts themselves, on real digs, are tests/integration/public-tree-flow.test.ts's "another attempt"
// block. Data is made up.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool, migrate, type Pool } from "@debateai/db";
import { provisionRlsLogins, type RlsLogins } from "../support/rls-logins.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let logins: RlsLogins;
const opened: Pool[] = [];
const ROLES = ["debateai_runtime", "debateai_billing_runtime", "debateai_authorization_runtime", "debateai_erasure_runtime", "debateai_replay",
  "debateai_data_export_worker", "debateai_rls_all_accounts"];

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  logins = await provisionRlsLogins(database);
}, 300_000);
afterAll(async () => {
  await Promise.all(opened.map((pool) => pool.end()));
  await logins?.end();
  await database?.stop();
});

const may = async (role: string, signature: string): Promise<boolean> => (await database.pool.query<{ ok: boolean }>(
  "SELECT has_function_privilege($1, $2, 'EXECUTE') AS ok", [role, signature])).rows[0]!.ok;

describe("0196: a dig's last step gets another try", () => {
  it("one turn per dig, step and attempt; every existing turn is attempt 1", async () => {
    const constraint = (await database.pool.query<{ definition: string }>(
      "SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid='identity.path_update_turn'::regclass AND conname='path_update_turn_once'")).rows;
    expect(constraint).toEqual([{ definition: "UNIQUE (run_id, climb_step, attempt)" }]);
    const column = (await database.pool.query<{ default: string; required: boolean }>(
      `SELECT pg_get_expr(d.adbin, d.adrelid) AS default, a.attnotnull AS required FROM pg_attribute a JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE a.attrelid='identity.path_update_turn'::regclass AND a.attname='attempt'`)).rows;
    expect(column).toEqual([{ default: "1", required: true }]);
  });

  it("the two tables: no login may read or write them; rows never change", async () => {
    for (const table of ["identity.dig_attempt", "identity.dig_attempt_end"]) {
      for (const role of ROLES) {
        expect((await database.pool.query<{ ok: boolean }>("SELECT has_table_privilege($1, $2, 'SELECT,INSERT,UPDATE,DELETE') AS ok", [role, table])).rows[0]!.ok, `${role} ${table}`).toBe(false);
      }
      const triggers = (await database.pool.query<{ tgname: string }>("SELECT tgname FROM pg_trigger WHERE tgrelid=$1::regclass AND NOT tgisinternal ORDER BY tgname", [table])).rows;
      expect(triggers.map((row) => row.tgname)).toEqual(["reject_truncate", "reject_update"]);
    }
  });

  it("the restated guard still reads no setting (0171's F4a), and allows a reopen only beside an attempt opened in the same transaction", async () => {
    const source = (await database.pool.query<{ src: string }>("SELECT prosrc AS src FROM pg_proc WHERE oid='identity.guard_public_debate_record()'::regprocedure")).rows[0]!.src;
    expect(source).not.toContain("current_setting");
    expect(source).toContain("identity.forget_scope_open('public_debate')");
    expect(source).toContain("opened.opened_xid = pg_catalog.pg_current_xact_id()");
  });

  it("who may call what: the runner's sweeps on the marker, the digger's own line on the API's role, the Owner's two doors on the API's role and nothing else", async () => {
    const runner = ["identity.take_public_path_turn_attempt(uuid,uuid,uuid,text,text,smallint,text,uuid,smallint)", "identity.open_dig_attempt(uuid,text,text,text,uuid,uuid,text,text)",
      "identity.record_dig_attempt_end(uuid,smallint,text)", "identity.read_dig_attempt_candidates(timestamptz,text,integer)", "identity.read_open_climb_attempts(integer)"];
    for (const signature of runner) {
      for (const role of ROLES) expect(await may(role, signature), `${role} ${signature}`).toBe(role === "debateai_rls_all_accounts");
    }
    for (const role of ROLES) {
      expect(await may(role, "identity.read_dig_attempts(uuid)"), role).toBe(role === "debateai_rls_all_accounts" || role === "debateai_billing_runtime");
      expect(await may(role, "identity.failed_dig_steps(integer,integer)"), role).toBe(false);
      expect(await may(role, "identity.read_data_export_dig_attempts(uuid,uuid)"), role).toBe(role === "debateai_data_export_worker");
      for (const door of ["staff.read_failed_dig_steps(jsonb,text,integer,integer)", "staff.open_dig_retry(jsonb,text,uuid,text,uuid,text,text,jsonb)"]) {
        expect(await may(role, door), `${role} ${door}`).toBe(role === "debateai_billing_runtime");
      }
    }
  });

  it("the Owner's doors refuse a caller with no staff authority before anything is read; the runner's opener refuses what is no dig", async () => {
    const system = createPool(logins.url("API_SYSTEM_DATABASE_URL"), { max: 1 });
    opened.push(system);
    const context = { userId: randomUUID(), staffId: randomUUID(), privilegeSessionId: randomUUID(), securityEpoch: 0, accountSecurityEpoch: 0, grantRevision: 0, designation: "OWNER" };
    await expect(system.query("SELECT staff.read_failed_dig_steps($1::jsonb,$2,30,10)", [context, `sha256:${"0".repeat(64)}`])).rejects.toThrow();
    await expect(system.query("SELECT staff.open_dig_retry($1::jsonb,$2,$3,'CONTRIBUTION',$4,NULL,NULL,NULL)", [context, `sha256:${"0".repeat(64)}`, randomUUID(), randomUUID()]))
      .rejects.toThrow();
    const marker = createPool(logins.url("RUNNER_DATABASE_URL"), { max: 1 });
    opened.push(marker);
    expect((await marker.query("SELECT identity.open_dig_attempt($1,'CONTRIBUTION','SWEEP','r-0196',NULL,NULL,NULL,NULL) AS opened", [randomUUID()])).rows[0]!.opened)
      .toEqual({ outcome: "NOT_FOUND", attempt: null });
    await expect(marker.query("SELECT identity.open_dig_attempt($1,'CONTRIBUTION','SWEEP',NULL,NULL,NULL,NULL,NULL)", [randomUUID()])).rejects.toMatchObject({ message: "DIG_ATTEMPT_INVALID" });
  });
});
