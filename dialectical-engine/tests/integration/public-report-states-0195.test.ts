// tests/integration/public-report-states-0195.test.ts
// Migration 0195 on real PostgreSQL, in tests/support/r22-world.ts (the REAL API over real HTTP, on the product's own logins): where each
// report on a public debate stands (identity.read_public_report_states), and the owner's investigation read built from it. A Free debate
// goes public through the servers' own passes; its owner presses "Write my report" on the real route, the runner writes it and the page's
// sweep puts it on the page. A report that failed, that the page's check kept off the page, or that a visitor wrote and lost, is written
// past its triggers as the database's own fixtures do (no scripted AI fails a report on demand). No vendor is contacted; data is made up.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool, PostgresPublicTreeRepository, type Pool } from "@debateai/db";
import { reportStageOf } from "../../apps/ui/lib/v4/reportWriting.js";
import { ask, FREE, panelAgrees } from "../support/r22-pages.js";
import { startR22World, type R22Account, type R22World } from "../support/r22-world.js";
import { inAccountRequest, provisionRlsLogins, seedLiveSession } from "../support/rls-logins.js";

const READER = "identity.read_public_report_states(uuid,uuid)";

let world: R22World;
let author: R22Account;
let visitor: R22Account;
let root: string;
let publication: string;
const opened: Pool[] = [];

beforeAll(async () => {
  world = await startR22World();
  world.setScript(panelAgrees);
  author = await world.account("ines");
  visitor = await world.account("otto");
  const question = `Should Harbour Town light the pier at night? ${randomUUID().slice(0, 8)}`;
  root = (await ask(author, question, { settings: FREE, publicLane: { freePublicNotice: true } })).id;
  await world.settle();
  const listed = (await world.stranger.readPublicDebates(50, 0) as unknown as { items: { public_ref: string; question: string }[] }).items
    .find((item) => item.question === question);
  if (listed === undefined) throw new Error("THE_FREE_DEBATE_DID_NOT_GO_PUBLIC");
  publication = listed.public_ref;
}, 900_000);

afterAll(async () => {
  for (const pool of opened) await pool.end().catch(() => undefined);
  await world?.stop();
});

/** 0147's report rows of the debate, as the database keeps them. */
const rows = async () => (await world.database.pool.query<{ report_version: number; requested_at: Date; writer_ref: string | null; outcome: string | null }>(
  "SELECT report_version, requested_at, writer_ref::text AS writer_ref, outcome FROM identity.public_report WHERE publication_ref=$1 ORDER BY report_version",
  [publication])).rows;

/** Writes past every trigger, as the database's own fixtures do. */
async function seeded(statements: ReadonlyArray<readonly [string, readonly unknown[]]>): Promise<void> {
  const seed = await world.database.pool.connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    for (const [sql, values] of statements) await seed.query(sql, [...values]);
    await seed.query("COMMIT");
  } catch (error) { await seed.query("ROLLBACK"); throw error; } finally { seed.release(); }
}
/** One more report row of the debate: its writer and outcome; a written one has made-up sealed content. */
const report = (version: number, writer: string, outcome: "READY" | "FAILED", reportId: string = randomUUID()) =>
  [`INSERT INTO identity.public_report (report_id, publication_ref, report_version, writer_ref, carrier_run_id, free, outcome, failure_code,
      recorded_at, content_ciphertext)
    VALUES ($1,$2,$3,$4,$5,true,$6::text,CASE WHEN $6::text = 'FAILED' THEN 'WRITER_FAILED' END,now(),
      CASE WHEN $6::text = 'READY' THEN '{"v":1}'::jsonb END)`, [reportId, publication, version, writer, root, outcome]] as const;
/** The page's sweep leaving a report off the page (0147's identity.public_page_skip), as recordSkip writes it. */
const skipped = (reportId: string) => ["SELECT identity.record_public_page_skip($1,$2,'REPORT','REFUSED')", [reportId, publication]] as const;

/** The function as the API asks it: on the request login, inside `token`'s own request (null: a request with no session). */
const statesAsked = (token: string | null, ownerRef: string) =>
  inAccountRequest(token, () => new PostgresPublicTreeRepository(world.runtimePool).readReportStates(ownerRef, publication));

describe("0195: where each report on a public debate stands", () => {
  it("the owner's press shows as being written from when it was asked for, then as written once the page shows it", async () => {
    const before = await author.client.readInvestigation(root);
    expect(before).toMatchObject({ versions: [], public_debate: true, first_closing_left: true });
    expect(await author.client.writeReport(root)).toEqual({ state: "WRITING", report_version: 1, waiting_for_digs: 0 });
    const asked = (await rows())[0]!;
    expect(asked).toMatchObject({ report_version: 1, writer_ref: author.ownerRef, outcome: null });
    const writing = await author.client.readInvestigation(root);
    expect(writing.versions).toEqual([{ report_version: 1, closed_at: asked.requested_at.toISOString(), state: "WRITING", waiting_for_digs: 0 }]);
    expect(reportStageOf(writing)).toEqual({ kind: "WRITING", version: 1 });
    // A second press answers the same report: no second version.
    expect(await author.client.writeReport(root)).toEqual({ state: "WRITING", report_version: 1, waiting_for_digs: 0 });
    await world.settle();
    expect((await world.stranger.readPublicDebate(publication)).reports?.length).toBe(1);
    const written = await author.client.readInvestigation(root);
    expect(written).toMatchObject({ state: "CLOSED", current: 1, public_debate: true });
    expect(written.versions[0]).toMatchObject({ report_version: 1, state: "READY" });
    expect(reportStageOf(written)).toEqual({ kind: "DONE", version: 1 });
    const token = await seedLiveSession(world.database.pool, author.userId);
    expect(await statesAsked(token, author.ownerRef)).toEqual([
      expect.objectContaining({ report_version: 1, state: "ON_PAGE", own: true })
    ]);
  }, 600_000);

  it("the owner's failed report and the one the check kept off the page read as failed; a visitor's lost report is left out", async () => {
    const keptOff = randomUUID();
    await seeded([report(2, author.ownerRef, "FAILED"), report(3, visitor.ownerRef, "FAILED")]);
    const failed = await author.client.readInvestigation(root);
    expect(failed.versions.map((version) => [version.report_version, version.state])).toEqual([[1, "READY"], [2, "FAILED"]]);
    expect(reportStageOf(failed)).toEqual({ kind: "FAILED", version: 2 });
    expect(failed.current).toBe(1);
    await seeded([report(4, author.ownerRef, "READY", keptOff), skipped(keptOff)]);
    const off = await author.client.readInvestigation(root);
    expect(off.versions.map((version) => [version.report_version, version.state])).toEqual([[1, "READY"], [2, "FAILED"], [3, "FAILED"]]);
    // Since 0206 (changed on purpose from 0195's case) the owner who pressed is also told the page's check kept it off; its check left no
    // record here, so no reason is said.
    expect(reportStageOf(off)).toEqual({ kind: "FAILED", version: 3, keptOff: {} });
    expect(off.versions[2]).toMatchObject({ state: "FAILED", kept_off: true });
    expect(off.versions[2]).not.toHaveProperty("refusal");
    // What the database says, for the owner and for the visitor: every version, each one's own mark for the asker alone.
    const ownerToken = await seedLiveSession(world.database.pool, author.userId);
    expect((await statesAsked(ownerToken, author.ownerRef))?.map((entry) => [entry.report_version, entry.state, entry.own])).toEqual([
      [1, "ON_PAGE", true], [2, "FAILED", true], [3, "FAILED", false], [4, "KEPT_OFF", true]]);
  }, 300_000);

  it("only the debate's owner or a digger on it learns it, inside their own request; anyone else, and a request with no session, learn nothing", async () => {
    const ownerToken = await seedLiveSession(world.database.pool, author.userId);
    const visitorToken = await seedLiveSession(world.database.pool, visitor.userId);
    // The visitor has no dig on this debate: null, for their own name and for the owner's.
    expect(await statesAsked(visitorToken, visitor.ownerRef)).toBeNull();
    expect(await statesAsked(visitorToken, author.ownerRef)).toBeNull();
    expect(await statesAsked(null, author.ownerRef)).toBeNull();
    // A publication that is not public: null even for the owner.
    expect(await inAccountRequest(ownerToken, () => new PostgresPublicTreeRepository(world.runtimePool).readReportStates(author.ownerRef, randomUUID()))).toBeNull();
    // The owner's investigation read of another account's debate stays the closed 404.
    await expect(visitor.client.readInvestigation(root)).rejects.toMatchObject({ status: 404 });
  }, 120_000);

  it("only the API's billing role may call it; the runner, the authorization login and the other workers may not", async () => {
    const grantees = (await world.database.pool.query<{ grantee: string }>(`SELECT coalesce(pg_get_userbyid(nullif(a.grantee,0)),'PUBLIC') AS grantee
      FROM pg_proc AS p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) AS a
      WHERE p.oid=$1::regprocedure AND a.grantee<>p.proowner ORDER BY 1`, [READER])).rows.map((row) => row.grantee);
    expect(grantees).toEqual(["debateai_billing_runtime"]);
    const roles = ["debateai_runtime", "debateai_authorization_runtime", "debateai_erasure_runtime", "debateai_replay", "debateai_data_export_worker",
      "debateai_staff_security_owner", "debateai_content_provision", "debateai_rls_all_accounts"];
    expect((await world.database.pool.query<{ role: string }>("SELECT role FROM unnest($1::text[]) AS role WHERE has_function_privilege(role,$2,'EXECUTE')",
      [roles, READER])).rows).toEqual([]);
    // No table it reads is a request role's to read directly.
    expect((await world.database.pool.query<{ readable: boolean }>(`SELECT bool_or(has_table_privilege('debateai_billing_runtime', t, 'SELECT')) AS readable
      FROM unnest(ARRAY['identity.public_report','identity.public_material','identity.public_debate_report','identity.public_page_skip',
        'identity.public_contribution']) AS t`)).rows[0]!.readable).toBe(false);
    const logins = await provisionRlsLogins(world.database);
    for (const key of ["AUTHORIZATION_DATABASE_URL", "RUNNER_DATABASE_URL", "ERASURE_DATABASE_URL", "DATA_EXPORT_DATABASE_URL", "SUPPORT_DATABASE_URL"] as const) {
      const pool = createPool(logins.url(key), { max: 1 });
      opened.push(pool);
      await expect(pool.query("SELECT identity.read_public_report_states($1,$2)", [author.ownerRef, publication]), key).rejects.toMatchObject({ code: "42501" });
    }
    // Its shape: a STABLE definer with the search path pinned, owned as 0147's report tables are.
    expect((await world.database.pool.query(`SELECT p.provolatile AS volatility, p.prosecdef AS definer, p.proconfig AS config,
        pg_get_userbyid(p.proowner) = (SELECT pg_get_userbyid(c.relowner) FROM pg_class AS c WHERE c.oid='identity.public_report'::regclass) AS same_owner
      FROM pg_proc AS p WHERE p.oid=$1::regprocedure`, [READER])).rows).toEqual([{ volatility: "s", definer: true, config: ["search_path=pg_catalog"], same_owner: true }]);
  }, 120_000);
});
