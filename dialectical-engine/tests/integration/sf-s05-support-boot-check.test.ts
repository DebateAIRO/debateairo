import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  assertSupportPrincipalRole,
  createPool,
  migrate,
  type Pool
} from "../../packages/db/src/index.js";
import { provisionDevelopmentDatabasePrincipals } from "../../apps/runner/src/dev-database-principals.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let supportPool: Pool;
let credentialDirectory: string;

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  credentialDirectory = await mkdtemp(join(tmpdir(), "sf-s05-support-boot-"));
  const credentialFilePath = join(credentialDirectory, "database-principals.env");
  await provisionDevelopmentDatabasePrincipals({
    adminPool: database.pool,
    adminDatabaseUrl: database.connectionString,
    credentialFilePath
  });
  const credentials = await readFile(credentialFilePath, "utf8");
  const supportUrl = credentials.split("\n")
    .find((line) => line.startsWith("SUPPORT_DATABASE_URL="))
    ?.slice("SUPPORT_DATABASE_URL=".length);
  if (!supportUrl) throw new Error("SUPPORT_DATABASE_URL_MISSING");
  supportPool = createPool(supportUrl);
}, 600_000);

afterAll(async () => {
  await supportPool?.end();
  await database?.stop();
  if (credentialDirectory) await rm(credentialDirectory, { recursive: true, force: true });
});

describe("S05 support principal at migration 0129", () => {
  it("accepts the support role that 0129 leaves", async () => {
    await expect(assertSupportPrincipalRole(supportPool)).resolves.toBeUndefined();
  });

  it("lets the support login call 0252's ten help chat functions and nothing else there, with no privilege on its tables", async () => {
    const writers = ["support_chat.resolve(text,uuid)", "support_chat.append(uuid,text,uuid,text,bytea,text,uuid,bytea,uuid,bytea)",
      "support_chat.expire_due(integer)", "support_chat.erase_orphans(integer)", "support_chat.erase_by_operator(text,text,text)", "support_chat.erase_owner(uuid)", "support_chat.live_owner_count(uuid)",
      "support_chat.list_wrapped_keys()", "support_chat.replace_wrapped_key(uuid,bytea,bytea)", "support_chat.assert_key_coverage()"];
    const callable = (await supportPool.query<{ signature: string }>(`
      SELECT p.oid::regprocedure::text AS signature FROM pg_catalog.pg_proc AS p
      JOIN pg_catalog.pg_namespace AS n ON n.oid=p.pronamespace
      WHERE n.nspname='support_chat' AND has_function_privilege(current_user,p.oid,'EXECUTE') ORDER BY 1`)).rows.map(({ signature }) => signature);
    expect(callable.map((signature) => signature.replace(/ /gu, ""))).toEqual([...writers].map((signature) => signature.replace(/ /gu, "")).sort());
    const tables = (await supportPool.query<{ privileged: boolean }>(`
      SELECT bool_or(has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) AS privileged
      FROM pg_catalog.pg_class AS c JOIN pg_catalog.pg_namespace AS n ON n.oid=c.relnamespace WHERE n.nspname='support_chat'`)).rows[0]!;
    expect(tables.privileged).toBe(false);
    await expect(supportPool.query("SELECT 1 FROM support_chat.conversation LIMIT 1")).rejects.toMatchObject({ code: "42501" });
    await expect(supportPool.query("SELECT support_chat.assert_key_coverage() AS ok")).resolves.toMatchObject({ rows: [{ ok: true }] });
    // The boot check of the release before, unchanged, still accepts this login on a database with the step.
    await expect(assertSupportPrincipalRole(supportPool)).resolves.toBeUndefined();
  });

  it("rejects a restored INSERT on a conversation table", async () => {
    await database.pool.query("GRANT INSERT ON support.session TO debateai_support");
    try {
      await expect(assertSupportPrincipalRole(supportPool))
        .rejects.toThrow("SUPPORT_DATABASE_ROLE_INVALID");
    } finally {
      await database.pool.query("REVOKE INSERT ON support.session FROM debateai_support");
    }
  });

  it("rejects removal of the shred audit INSERT needed by the retained repository", async () => {
    await database.pool.query("REVOKE INSERT ON support.shred_audit FROM debateai_support");
    try {
      await expect(assertSupportPrincipalRole(supportPool))
        .rejects.toThrow("SUPPORT_DATABASE_ROLE_INVALID");
    } finally {
      await database.pool.query("GRANT INSERT ON support.shred_audit TO debateai_support");
    }
  });
});
