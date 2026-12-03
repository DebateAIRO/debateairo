import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "@debateai/db";
import { readOwnRunListFacts, readRunTotals } from "@debateai/serve";
import { inAccountRequest, provisionRlsLogins, seedSessionAccount, type RlsTestAccount } from "../support/rls-logins.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

/**
 * 0203, what the person's own lists need, on a real database and the API's own request login (debateai_runtime under its row rule):
 * identity.read_own_run_totals answers for a page of the owner's runs in one call, and readOwnRunListFacts builds each debate's totals
 * from it with the same rows and count the debate's own page uses, so the list's line and the page's line are the same line. Nothing of
 * another owner's, nothing for another connection. Integration suites are skipped by the CI gate: run this file by hand, alone.
 */

let database: TestDatabase;
let runtime: Pool;
let ana: RlsTestAccount;
let ben: RlsTestAccount;
const query = (sql: string, values: unknown[] = []) => database.pool.query(sql, values);
const ENVELOPE = JSON.stringify({ v: 1, keyId: "fixture-key", nonce: "AAAAAAAAAAAAAAAA", tag: "AAAAAAAAAAAAAAAAAAAAAA==", ct: "YQ==" });
const ATTESTATION = Buffer.alloc(32, 7);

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

/** A debate of the account's own, as a run row and its ownership event. */
async function ownRun(owner: RlsTestAccount): Promise<string> {
  const runId = randomUUID();
  const seq = (await query("SELECT ledger.allocate_sequence() AS seq")).rows[0]!.seq as string;
  await seeded([[`INSERT INTO core.run
      (run_id,question_line,asker_id,session_id,caller_scope,as_of,asker_risk_tier,risk_tier,
       tier_source,tier_provenance_ref,composition_budget_tier,depth_params,agent_count,discovered_panel,
       stranger_sample_rate,envelope_basis,register_version,battery_version,ask_contract,created_at_seq,
       question_blind_index_version,content_encryption_version)
      VALUES ($1,'Fixture question',$2,$3,'ASKER',now(),'standard','standard','ASKER','fixture','low',
       '{}'::jsonb,2,'[{},{}]'::jsonb,0,'{}'::jsonb,1,'fixture','{}'::jsonb,$4,1,1)`, [runId, `owner:${owner.ownerRef}`, randomUUID(), seq]],
    ["INSERT INTO core.run_ownership_event(run_id,owner_ref,at_seq) VALUES ($1,$2,$3)", [runId, owner.ownerRef, seq]]]);
  return runId;
}

/** One model-call try of `providerRef`, its reply recorded under `maker` unless null. */
async function tryOf(runId: string, callSiteKey: string, providerRef: string, maker: string | null): Promise<void> {
  const attemptId = randomUUID();
  const artifactId = maker === null ? null : randomUUID();
  await seeded([
    ...(artifactId === null ? [] : [[`INSERT INTO ledger.raw_artifact (
        raw_artifact_id, attempt_id, run_id, provider_ref, provider, model_id, maker, model_version, raw_text, metadata_json,
        parse_status, parse_error, input_hash, contract_hash, content_hash, at_seq, input_hash_version, content_hash_version
      ) VALUES ($1,$2,$3,$4,'openai-compatible-http','model',$5,'v1','reply','{}'::jsonb,'PARSED',NULL,$6,$7,$8,
        ledger.allocate_sequence(),1,1)`,
      [artifactId, attemptId, runId, providerRef, maker, "1".repeat(64), "2".repeat(64), "3".repeat(64)]] as const]),
    [`INSERT INTO ledger.ledger_entry (
        sequence, run_id, attempt_id, action_kind, call_site_key, subject_item_id, stance_at_action, outcome, actor_ref,
        input_hash, contract_hash, raw_artifact_ref, started_at, finished_at, model_role
      ) VALUES (ledger.allocate_sequence(),$1,$2,'MODEL_CALL',$3,'subject','UNASSIGNED','OK',$4,'input','contract',$5,
        clock_timestamp(),clock_timestamp(),NULL)`, [runId, attemptId, callSiteKey, providerRef, artifactId]]]);
}

/** A run's web rows: searches by outcome, and pages each read (or not) by readers of the given makers. */
async function web(owner: RlsTestAccount, runId: string, searches: readonly string[],
  pages: readonly (readonly Readonly<{ maker: string; outcome: "READ" | "FAILED" }>[])[] = []): Promise<void> {
  const ids = searches.map(() => randomUUID());
  const sent = ids.find((_id, at) => searches[at] === "FOUND");
  await seeded([
    ...searches.map((outcome, at) => [`INSERT INTO identity.web_search (search_id,run_id,owner_ref,path_ref,side,language_kind,language,look_back,
        outcome,charge_micros,result_count,content_ciphertext,content_attestation)
      VALUES ($1,$2,$3,'b1','for','english','en','none',$4,0,$5,$6::jsonb,$7)`,
      [ids[at], runId, owner.ownerRef, outcome, outcome === "FOUND" ? 3 : 0, outcome === "REFUSED" ? null : ENVELOPE, outcome === "REFUSED" ? null : ATTESTATION]] as const),
    ...pages.flatMap((readings, rank) => {
      const page = randomUUID();
      return [
        [`INSERT INTO identity.web_page (page_id,run_id,owner_ref,search_id,rank,read_depth,text_kept,text_chars,text_digest,content_ciphertext,content_attestation)
          VALUES ($1,$2,$3,$4,$5,'whole',false,NULL,NULL,$6::jsonb,$7)`, [page, runId, owner.ownerRef, sent, rank + 1, ENVELOPE, ATTESTATION]] as const,
        ...readings.map((reading, at) => [`INSERT INTO identity.web_reading (reading_id,run_id,owner_ref,page_id,reader,maker,outcome,grade,content_ciphertext,content_attestation)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10)`, [randomUUID(), runId, owner.ownerRef, page, at + 1, reading.maker, reading.outcome,
          reading.outcome === "READ" ? 2 : null, reading.outcome === "READ" ? ENVELOPE : null, reading.outcome === "READ" ? ATTESTATION : null]] as const)
      ];
    })]);
}

/** An investigation of the owner's: its root, and each dig with the run it was dug from. */
async function investigation(owner: RlsTestAccount, root: string, digs: readonly (readonly [child: string, parent: string])[]): Promise<void> {
  const investigationId = randomUUID();
  await seeded([
    ["INSERT INTO identity.investigation (investigation_id,owner_ref,root_run_id,state) VALUES ($1,$2,$3,'open')", [investigationId, owner.ownerRef, root]],
    ["INSERT INTO identity.investigation_member (run_id,investigation_id,owner_ref) VALUES ($1,$2,$3)", [root, investigationId, owner.ownerRef]],
    ...digs.map(([child, parent]) => [
      "INSERT INTO identity.investigation_member (run_id,investigation_id,owner_ref,parent_run_id,places,mode) VALUES ($1,$2,$3,$4,'{b1}','quick')",
      [child, investigationId, owner.ownerRef, parent]] as const)]);
}

type Runs = Readonly<{ root: string; dig: string; deeper: string; failed: string; plain: string; searchedFirst: string; bens: string }>;
let runs: Runs;

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  runtime = (await provisionRlsLogins(database)).apiPools().runtime;
  ana = await seedSessionAccount(database.pool, "own-list-ana");
  ben = await seedSessionAccount(database.pool, "own-list-ben");
  // Ana's first debate (it sent no search), a dig of it that searched and read, a dig of that dig, and a dig that failed after two tries
  // (a retry is a try of its own; what became of the dig does not change what it used).
  const [root, dig, deeper, failed] = [ana.runId, await ownRun(ana), await ownRun(ana), await ownRun(ana)];
  await investigation(ana, root, [[dig, root], [deeper, dig], [failed, root]]);
  await tryOf(root, "JUDGE", "preview:fixture-a", "Z.AI");
  await tryOf(root, "STORY:STORYTELLER:1", "preview:deepseek-v4-1-flash", "DeepSeek");
  await tryOf(dig, "WEB:plan:1", "preview:gpt-6-luna", "OpenAI");
  await web(ana, dig, ["FOUND", "EMPTY", "REFUSED"], [[{ maker: "xiaomi", outcome: "READ" }, { maker: "openai", outcome: "READ" }]]);
  await tryOf(deeper, "JUDGE", "preview:claude-haiku-5-5", "Anthropic");
  await tryOf(failed, "JUDGE", "provider:hosted-x", "Maker X");
  await tryOf(failed, "JUDGE", "provider:hosted-x", null);
  // A debate of Ana's in no investigation that searched itself, and one with nothing yet.
  const searchedFirst = await ownRun(ana);
  await tryOf(searchedFirst, "JUDGE", "preview:fixture-a", null);
  await web(ana, searchedFirst, ["FOUND", "FAILED"], [[{ maker: "z.ai", outcome: "READ" }]]);
  const plain = await ownRun(ana);
  // Ben's debate, which Ana's list must never see.
  const bens = ben.runId;
  await tryOf(bens, "JUDGE", "preview:fixture-a", "Z.AI");
  await web(ben, bens, ["FOUND"]);
  runs = { root, dig, deeper, failed, plain, searchedFirst, bens };
}, 600_000);
afterAll(async () => { await database?.stop(); });

const asAna = <T,>(read: () => Promise<T>): Promise<T> => inAccountRequest(ana.token, read);

describe("0203: what the person's own lists need", () => {
  it("each debate's totals on the list are the very totals its own page reads: digs, a dig of a dig, searches by the first debate and by a dig, a failed dig", async () => {
    const facts = await asAna(() => readOwnRunListFacts(runtime, ana.ownerRef, [runs.root, runs.searchedFirst, runs.plain]));
    for (const run of [runs.root, runs.searchedFirst, runs.plain]) {
      const page = await asAna(() => readRunTotals(runtime, run));
      expect(facts.get(run)?.totals, run).toEqual(page);
    }
    // The counts themselves, so equal is not equally wrong: six makers, six tries, the first debate sent no search, its dig sent two
    // (a third was held back) and read one page twice.
    expect(facts.get(runs.root)?.totals).toEqual({ ais: 6, calls: 6, searches: 2, pages: 1, digs: 3, first_searches: 0 });
    expect(facts.get(runs.searchedFirst)?.totals).toEqual({ ais: 1, calls: 1, searches: 2, pages: 1, digs: 0, first_searches: 2 });
    expect(facts.get(runs.plain)?.totals).toEqual({ ais: 0, calls: 0, searches: 0, pages: 0, digs: 0, first_searches: 0 });
  });

  it("names the run each was dug from, gives a dig no totals line, and says nothing of a run in no investigation's parent", async () => {
    const facts = await asAna(() => readOwnRunListFacts(runtime, ana.ownerRef, [runs.root, runs.dig, runs.deeper, runs.failed, runs.plain]));
    expect(facts.get(runs.root)?.dugFrom).toBeNull();
    expect(facts.get(runs.dig)?.dugFrom).toBe(runs.root);
    expect(facts.get(runs.deeper)?.dugFrom).toBe(runs.dig);
    expect(facts.get(runs.failed)?.dugFrom).toBe(runs.root);
    expect(facts.get(runs.plain)?.dugFrom).toBeUndefined();
    for (const dig of [runs.dig, runs.deeper, runs.failed]) expect(facts.get(dig)?.totals, dig).toBeUndefined();
    for (const run of [runs.root, runs.dig, runs.plain]) expect(facts.get(run)?.publicPageCurrent, run).toBeNull();
  });

  it("answers only for the owner's own runs: another's and one that does not exist are both simply absent", async () => {
    const missing = randomUUID();
    const facts = await asAna(() => readOwnRunListFacts(runtime, ana.ownerRef, [runs.root, runs.bens, missing]));
    expect([...facts.keys()]).toEqual([runs.root]);
    const raw = await asAna(async () => (await runtime.query<{ facts: { runs: unknown[]; web: { run_id: string }[] } }>(
      "SELECT identity.read_own_run_totals($1,$2::uuid[]) AS facts", [ana.ownerRef, [runs.bens, missing]])).rows[0]!.facts);
    expect(raw).toEqual({ runs: [], web: [] });
  });

  it("gives another connection nothing: Ben's request asking for Ana's runs, under her owner or his", async () => {
    const asBen = <T,>(read: () => Promise<T>): Promise<T> => inAccountRequest(ben.token, read);
    expect((await asBen(() => readOwnRunListFacts(runtime, ana.ownerRef, [runs.root, runs.dig]))).size).toBe(0);
    expect((await asBen(() => readOwnRunListFacts(runtime, ben.ownerRef, [runs.root, runs.dig]))).size).toBe(0);
    // His own run, for him.
    expect([...(await asBen(() => readOwnRunListFacts(runtime, ben.ownerRef, [runs.bens, runs.root]))).keys()]).toEqual([runs.bens]);
  });

  it("asks two queries for a page of runs, whatever its length: the function once and the ledger once", async () => {
    const counted = async (ids: readonly string[]): Promise<number> => {
      let count = 0;
      const executor = { query: (...args: Parameters<Pool["query"]>) => { count += 1; return (runtime.query as (...a: unknown[]) => unknown)(...args); } } as unknown as Pool;
      await asAna(() => readOwnRunListFacts(executor, ana.ownerRef, ids));
      return count;
    };
    expect(await counted([runs.root])).toBe(2);
    const many = [runs.root, runs.dig, runs.deeper, runs.failed, runs.plain, runs.searchedFirst, ...Array.from({ length: 30 }, () => randomUUID())];
    expect(await counted(many)).toBe(2);
    expect(await counted([])).toBe(0);
  });

  it("is debateai_runtime's alone to call, and refused to the erasure login", async () => {
    const acl = (await query(`SELECT array_agg(a.grantee::regrole::text ORDER BY 1) AS grantees FROM pg_proc p, aclexplode(p.proacl) a
      WHERE p.oid = 'identity.read_own_run_totals(uuid,uuid[])'::regprocedure AND a.privilege_type = 'EXECUTE'
        AND a.grantee <> p.proowner`)).rows[0]!.grantees as string[];
    expect(acl).toEqual(["debateai_runtime"]);
  });
});
