import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "@debateai/db";
import { ServeRepository, readOwnRunListFacts, readRunTotals, readRunTotalsRows } from "@debateai/serve";
import { readOneCompanyShown } from "../../apps/api/src/one-company-tree.js";
import { inAccountRequest, provisionRlsLogins, seedSessionAccount, type RlsTestAccount } from "../support/rls-logins.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

/**
 * 0204, what the person's own lists need, on a real database and the API's own request login (debateai_runtime under its row rule):
 * identity.read_own_run_totals answers for a page of the owner's runs in one call, and readOwnRunListFacts builds each debate's totals
 * from it with the same rows and count the debate's own page uses, so the list's line and the page's line are the same line. Nothing of
 * another owner's, nothing for another connection. The function reads the ledger past its row rule, so the cases where the rule would
 * hide a row (a reply recorded under no run or another account's run, the evaluator's own calls) are seeded and compared with the page.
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

/**
 * One ledger row of a try, written as a recorder would write it: `attemptId` names the try (several rows may share it, the newest
 * counting), and the reply, when `maker` is given, is recorded under `artifactRunId` (the try's own run unless said: null for none).
 */
async function ledgerRow(runId: string, input: Readonly<{ attemptId: string; providerRef: string; maker?: string;
  artifactRunId?: string | null; callSiteKey?: string; subject?: string }>): Promise<void> {
  const artifactId = input.maker === undefined ? null : randomUUID();
  await seeded([
    ...(artifactId === null ? [] : [[`INSERT INTO ledger.raw_artifact (
        raw_artifact_id, attempt_id, run_id, provider_ref, provider, model_id, maker, model_version, raw_text, metadata_json,
        parse_status, parse_error, input_hash, contract_hash, content_hash, at_seq, input_hash_version, content_hash_version
      ) VALUES ($1,$2,$3,$4,'openai-compatible-http','model',$5,'v1','reply','{}'::jsonb,'PARSED',NULL,$6,$7,$8,
        ledger.allocate_sequence(),1,1)`,
      [artifactId, input.attemptId, input.artifactRunId === undefined ? runId : input.artifactRunId, input.providerRef, input.maker,
        "1".repeat(64), "2".repeat(64), "3".repeat(64)]] as const]),
    [`INSERT INTO ledger.ledger_entry (
        sequence, run_id, attempt_id, action_kind, call_site_key, subject_item_id, stance_at_action, outcome, actor_ref,
        input_hash, contract_hash, raw_artifact_ref, started_at, finished_at, model_role
      ) VALUES (ledger.allocate_sequence(),$1,$2,'MODEL_CALL',$3,$4,'UNASSIGNED','OK',$5,'input','contract',$6,
        clock_timestamp(),clock_timestamp(),NULL)`,
      [runId, input.attemptId, input.callSiteKey ?? "JUDGE", input.subject ?? "subject", input.providerRef, artifactId]]]);
}

/** An attempt id that sorts in the first (`low`), middle (`mid`) or last (`high`) part of all ids, so a test can say which try came first. */
const attemptAt = (part: "low" | "mid" | "high"): string => `${{ low: "00000000", mid: "88888888", high: "ffffffff" }[part]}${randomUUID().slice(8)}`;

/** The body of a function as a migration file writes it (between its `AS $$` and `$$;`). */
function bodyIn(file: string, name: string): string {
  const text = readFileSync(resolve(import.meta.dirname, "../../migrations", file), "utf8");
  const at = text.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`);
  expect(at, `${name} in ${file}`).toBeGreaterThanOrEqual(0);
  const open = text.indexOf("AS $$", at) + "AS $$".length;
  return text.slice(open, text.indexOf("$$;", open));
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

/**
 * An investigation of the owner's: its root, and each dig with the run it was dug from, its first place (a pick's by default) and,
 * when given, another owner's member (as 0137's retired join once put a public dig into the author's investigation).
 */
async function investigation(owner: RlsTestAccount, root: string,
  digs: readonly (readonly [child: string, parent: string, places?: string, memberOwner?: RlsTestAccount])[]): Promise<void> {
  const investigationId = randomUUID();
  await seeded([
    ["INSERT INTO identity.investigation (investigation_id,owner_ref,root_run_id,state) VALUES ($1,$2,$3,'open')", [investigationId, owner.ownerRef, root]],
    ["INSERT INTO identity.investigation_member (run_id,investigation_id,owner_ref) VALUES ($1,$2,$3)", [root, investigationId, owner.ownerRef]],
    ...digs.map(([child, parent, places, memberOwner]) => [
      "INSERT INTO identity.investigation_member (run_id,investigation_id,owner_ref,parent_run_id,places,mode) VALUES ($1,$2,$3,$4,$5::text[],'quick')",
      [child, investigationId, (memberOwner ?? owner).ownerRef, parent, places ?? "{b1}"]] as const)]);
}

type Runs = Readonly<{ root: string; dig: string; deeper: string; failed: string; plain: string; searchedFirst: string; bens: string;
  mixedRoot: string; bensDig: string; anasUnderBens: string; pathDig: string }>;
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
  // An investigation with another owner's member: Ana's debate, Ben's dig of it, and Ana's dig of Ben's dig; a dig of a path's picks.
  const [mixedRoot, anasUnderBens, pathDig] = [await ownRun(ana), await ownRun(ana), await ownRun(ana)];
  const bensDig = await ownRun(ben);
  await investigation(ana, mixedRoot, [[bensDig, mixedRoot, "{path:b1}", ben], [anasUnderBens, bensDig], [pathDig, mixedRoot, "{path:b2,pick:x}"]]);
  await tryOf(mixedRoot, "JUDGE", "preview:fixture-a", "Z.AI");
  await tryOf(bensDig, "JUDGE", "preview:deepseek-v4-1-flash", "DeepSeek");
  await web(ben, bensDig, ["FOUND"]);
  await tryOf(anasUnderBens, "JUDGE", "preview:gpt-6-luna", "OpenAI");
  runs = { root, dig, deeper, failed, plain, searchedFirst, bens, mixedRoot, bensDig, anasUnderBens, pathDig };
}, 600_000);
afterAll(async () => { await database?.stop(); });

const asAna = <T,>(read: () => Promise<T>): Promise<T> => inAccountRequest(ana.token, read);

describe("0204: what the person's own lists need", () => {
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
    expect(raw).toEqual({ runs: [], web: [], tries: [] });
  });

  it("gives another connection nothing: Ben's request asking for Ana's runs, under her owner or his", async () => {
    const asBen = <T,>(read: () => Promise<T>): Promise<T> => inAccountRequest(ben.token, read);
    expect((await asBen(() => readOwnRunListFacts(runtime, ana.ownerRef, [runs.root, runs.dig]))).size).toBe(0);
    expect((await asBen(() => readOwnRunListFacts(runtime, ben.ownerRef, [runs.root, runs.dig]))).size).toBe(0);
    // His own run, for him.
    expect([...(await asBen(() => readOwnRunListFacts(runtime, ben.ownerRef, [runs.bens, runs.root]))).keys()]).toEqual([runs.bens]);
  });

  it("asks one query for a page of runs, whatever its length", async () => {
    const counted = async (ids: readonly string[]): Promise<number> => {
      let count = 0;
      const executor = { query: (...args: Parameters<Pool["query"]>) => { count += 1; return (runtime.query as (...a: unknown[]) => unknown)(...args); } } as unknown as Pool;
      await asAna(() => readOwnRunListFacts(executor, ana.ownerRef, ids));
      return count;
    };
    expect(await counted([runs.root])).toBe(1);
    const many = [runs.root, runs.dig, runs.deeper, runs.failed, runs.plain, runs.searchedFirst, ...Array.from({ length: 30 }, () => randomUUID())];
    expect(await counted(many)).toBe(1);
    expect(await counted([])).toBe(0);
  });

  it("walks an investigation with another owner's member as the debate's page does, and counts exactly what the page counts", async () => {
    const facts = await asAna(() => readOwnRunListFacts(runtime, ana.ownerRef, [runs.mixedRoot]));
    const page = await asAna(() => readRunTotals(runtime, runs.mixedRoot));
    // Through Ben's dig to Ana's dig below it; Ben's own calls and searches are not Ana's to read, on the page or on the list.
    expect(page).toMatchObject({ calls: 2, digs: 3, searches: 0 });
    expect(facts.get(runs.mixedRoot)?.totals).toEqual(page);
  });

  it("names no other account's run as a row's parent: a dig of Ben's dig has no parent, and hangs under Ana's own first debate", async () => {
    const anas = await asAna(() => readOwnRunListFacts(runtime, ana.ownerRef, [runs.anasUnderBens, runs.pathDig, runs.dig]));
    // Its first place comes from its own member row, whoever made the dig it was dug from: a pick's here.
    expect(anas.get(runs.anasUnderBens)).toMatchObject({ dugFrom: undefined, pathFirst: false, digRoot: runs.mixedRoot });
    expect(anas.get(runs.anasUnderBens)?.totals).toBeUndefined();
    // Ana's own digs: their parent, whether their first place is a path's, and their first debate.
    expect(anas.get(runs.pathDig)).toMatchObject({ dugFrom: runs.mixedRoot, pathFirst: true, digRoot: runs.mixedRoot });
    expect(anas.get(runs.dig)).toMatchObject({ dugFrom: runs.root, pathFirst: false, digRoot: runs.root });
    // Ben's list: his dig's parent and first debate are Ana's private runs, so neither reaches him.
    const bens = await inAccountRequest(ben.token, () => readOwnRunListFacts(runtime, ben.ownerRef, [runs.bensDig]));
    expect(bens.get(runs.bensDig)).toMatchObject({ dugFrom: undefined, pathFirst: true, digRoot: null });
    expect(JSON.stringify([...bens.values()])).not.toContain(runs.mixedRoot);
    // The function's own answer to Ben holds no id of Ana's anywhere.
    const raw = await inAccountRequest(ben.token, async () => (await runtime.query<{ facts: unknown }>(
      "SELECT identity.read_own_run_totals($1,$2::uuid[]) AS facts", [ben.ownerRef, [runs.bensDig]])).rows[0]!.facts);
    expect(JSON.stringify(raw)).not.toContain(runs.mixedRoot);
    // The same through the API's own read on the request login (the route's), with the owner's ownership.
    const serve = new ServeRepository(runtime);
    const viaRoute = await inAccountRequest(ben.token, () => serve.readOwnRunListFactsProjection([runs.bensDig], { ownerRef: ben.ownerRef, legacyAskerId: null }));
    expect(viaRoute.get(runs.bensDig)?.dugFrom).toBeUndefined();
    const anasRoute = await asAna(() => serve.readOwnRunListFactsProjection([runs.mixedRoot], { ownerRef: ana.ownerRef, legacyAskerId: null }));
    expect(anasRoute.get(runs.mixedRoot)?.totals).toEqual(await asAna(() => readRunTotals(runtime, runs.mixedRoot)));
  });

  it("reads an array of any shape flat and cuts it at 256 by position", async () => {
    const ask = (ids: unknown) => asAna(async () => (await runtime.query<{ facts: { runs: { run_id: string }[] } }>(
      "SELECT identity.read_own_run_totals($1,$2::uuid[]) AS facts", [ana.ownerRef, ids])).rows[0]!.facts.runs.map((run) => run.run_id));
    // A two-dimensional array: every run in it is read.
    expect((await ask([[runs.root, runs.plain], [runs.searchedFirst, runs.dig]])).sort()).toEqual([runs.root, runs.plain, runs.searchedFirst, runs.dig].sort());
    // Past the 256th position nothing is read, whatever the dimension.
    const filler = Array.from({ length: 256 }, () => randomUUID());
    expect(await ask([...filler, runs.root])).toEqual([]);
    expect(await ask([[...filler.slice(0, 128)], [...filler.slice(128, 255), runs.root]])).toEqual([runs.root]);
    expect(await ask([[...filler.slice(0, 128)], [...filler.slice(128), runs.root].slice(0, 128)])).toEqual([]);
  });

  it("says whether Ana's dig on a public debate still has its page: true while it is the debate's current publication, false once it is not", async () => {
    const author = await seedSessionAccount(database.pool, "own-list-author");
    const anasPublicDig = await ownRun(ana);
    const [first, second] = [randomUUID(), randomUUID()];
    const visibility = async (ref: string) => {
      const seq = (await query("SELECT ledger.allocate_sequence() AS seq")).rows[0]!.seq as string;
      await seeded([["INSERT INTO core.run_visibility_event (run_id,publication_ref,state,actor_audit_token,warning_version,occurred_at,at_seq) VALUES ($1,$2,'PUBLISHED',$3,'PUBLIC_INDEXED_V1',now(),$4)",
        [author.runId, ref, randomUUID(), seq]]]);
    };
    await visibility(first);
    await seeded([["INSERT INTO identity.public_contribution (dig_run_id,owner_ref,publication_ref,root_run_id,parent_run_id,position_ref) VALUES ($1,$2,$3,$4,$4,'b1')",
      [anasPublicDig, ana.ownerRef, first, author.runId]]]);
    const read = async () => (await asAna(() => readOwnRunListFacts(runtime, ana.ownerRef, [anasPublicDig]))).get(anasPublicDig);
    expect(await read()).toMatchObject({ publicPageCurrent: true, dugFrom: undefined });
    expect((await read())?.totals).toBeUndefined();
    await visibility(second);
    expect((await read())?.publicPageCurrent).toBe(false);
  });

  it("reads a try's recorded reply only where the ledger's row rule would: a reply under no run or under another account's run is no reply, as on the page", async () => {
    const run = await ownRun(ana);
    await ledgerRow(run, { attemptId: randomUUID(), providerRef: "provider:hosted-y", maker: "Maker Y", artifactRunId: null });
    await ledgerRow(run, { attemptId: randomUUID(), providerRef: "provider:hosted-z", maker: "Maker Y", artifactRunId: ben.runId });
    const page = await asAna(() => readRunTotals(runtime, run));
    // Neither reply is Ana's to read, so each ref stands for its own maker: two AIs.
    expect(page).toMatchObject({ ais: 2, calls: 2 });
    expect((await asAna(() => readOwnRunListFacts(runtime, ana.ownerRef, [run]))).get(run)?.totals).toEqual(page);
    const raw = await asAna(async () => (await runtime.query<{ facts: unknown }>(
      "SELECT identity.read_own_run_totals($1,$2::uuid[]) AS facts", [ana.ownerRef, [run]])).rows[0]!.facts);
    expect(JSON.stringify(raw)).not.toContain("Maker Y");
    // A reply recorded under another run of Ana's own is hers to read, on the page and on the list.
    const other = await ownRun(ana);
    const mine = await ownRun(ana);
    await ledgerRow(mine, { attemptId: randomUUID(), providerRef: "provider:hosted-y", maker: "Maker Y", artifactRunId: other });
    await ledgerRow(mine, { attemptId: randomUUID(), providerRef: "provider:hosted-z", maker: "Maker Y" });
    const minePage = await asAna(() => readRunTotals(runtime, mine));
    expect(minePage).toMatchObject({ ais: 1, calls: 2 });
    expect((await asAna(() => readOwnRunListFacts(runtime, ana.ownerRef, [mine]))).get(mine)?.totals).toEqual(minePage);
  });

  it("leaves out the evaluator's own calls as the page does, and only those: one inside the evaluator's scope, one outside it", async () => {
    // The shortcut asks 0040's scope only of the evaluator provider's rows; it holds while the live functions are 0040's own.
    for (const [name, signature] of [["evaluator.provider_call_request_is_authorized", "(uuid,text,text,text)"],
      ["evaluator.ledger_entry_is_authenticated_scope", "(uuid)"]] as const) {
      const live = (await query(`SELECT p.prosrc, (SELECT count(*) FROM pg_proc AS q WHERE q.proname = p.proname AND q.pronamespace = p.pronamespace)::int AS overloads
        FROM pg_proc AS p WHERE p.oid = $1::regprocedure`, [name + signature])).rows[0] as { prosrc: string; overloads: number };
      expect(live.overloads, name).toBe(1);
      expect(live.prosrc, name).toBe(bodyIn("0040_account_erasure.sql", name));
    }
    expect(bodyIn("0040_account_erasure.sql", "evaluator.provider_call_request_is_authorized")).toMatch(/^\s*SELECT p_run_id IS NOT NULL\s+AND p_provider_ref='provider:evaluator-vllm'\s+AND \(/u);
    const run = await ownRun(ana);
    const tagAttempt = randomUUID();
    await seeded([[`INSERT INTO evaluator.pipeline_event (run_id,pipeline,pipeline_version,attempt_id,state,reason,input_hash,at_seq)
      VALUES ($1,'TAG',1,$2,'STARTED','ASK_TIME_TAG_STARTED',$3,ledger.allocate_sequence())`, [run, tagAttempt, "4".repeat(64)]]]);
    // Inside the scope: the evaluator's tag call, started by its own receipt.
    await ledgerRow(run, { attemptId: randomUUID(), providerRef: "provider:evaluator-vllm", callSiteKey: "evaluator.tag-question.v1",
      subject: `evaluator:tag-attempt:${tagAttempt}` });
    // Outside it: the same provider named by a call no receipt started, which counts as any call does.
    await ledgerRow(run, { attemptId: randomUUID(), providerRef: "provider:evaluator-vllm", callSiteKey: "JUDGE" });
    await ledgerRow(run, { attemptId: randomUUID(), providerRef: "preview:fixture-a", maker: "Z.AI" });
    const page = await asAna(() => readRunTotals(runtime, run));
    expect(page).toMatchObject({ ais: 2, calls: 2 });
    expect((await asAna(() => readOwnRunListFacts(runtime, ana.ownerRef, [run]))).get(run)?.totals).toEqual(page);
  });

  it("decides a provider's maker by its first try and counts a try of several rows once, by its newest row, as the page does", async () => {
    const run = await ownRun(ana);
    // One provider whose replies were recorded under two makers: its first try's ("Maker Q") counts, so with another provider of
    // "Maker P" there are two makers; counted by a later try it would be one. "Maker Q" has a try after "Maker P"'s too, so the two
    // makers' tries are ordered by each one's first, as the page orders them.
    await ledgerRow(run, { attemptId: attemptAt("low"), providerRef: "provider:hosted-w", maker: "Maker Q" });
    await ledgerRow(run, { attemptId: attemptAt("mid"), providerRef: "provider:hosted-w", maker: "Maker P" });
    await ledgerRow(run, { attemptId: attemptAt("high"), providerRef: "provider:hosted-w", maker: "Maker Q" });
    await ledgerRow(run, { attemptId: randomUUID(), providerRef: "provider:hosted-v", maker: "Maker P" });
    // A try written twice: its newest row names the fixture's provider, like another try of the run; its older row another provider.
    const twice = randomUUID();
    await ledgerRow(run, { attemptId: twice, providerRef: "provider:hosted-old", maker: "Maker Old" });
    await ledgerRow(run, { attemptId: twice, providerRef: "preview:fixture-a" });
    await ledgerRow(run, { attemptId: randomUUID(), providerRef: "preview:fixture-a", maker: "Z.AI" });
    const page = await asAna(() => readRunTotals(runtime, run));
    expect(page).toMatchObject({ ais: 3, calls: 6 });
    expect((await asAna(() => readOwnRunListFacts(runtime, ana.ownerRef, [run]))).get(run)?.totals).toEqual(page);
  });

  it("refuses to apply where its owner could not read what it reads: no rights, or rights under row security it does not pass", async () => {
    const step = readFileSync(resolve(import.meta.dirname, "../../migrations/0204_own_list_totals.sql"), "utf8");
    const block = step.slice(step.indexOf("DO $own_run_totals_owner$"), step.indexOf("$own_run_totals_owner$;") + "$own_run_totals_owner$;".length);
    expect(block).toContain("OWN_RUN_TOTALS_OWNER_UNABLE");
    const asOwner = async (prepare: (role: string) => readonly string[]): Promise<unknown> => {
      const client = await database.pool.connect();
      const role = `own_totals_probe_${randomUUID().replaceAll("-", "")}`;
      try {
        await client.query("BEGIN");
        await client.query(`CREATE ROLE ${role} NOLOGIN`);
        for (const sql of prepare(role)) await client.query(sql);
        await client.query(`ALTER FUNCTION identity.read_data_export_snapshot(uuid,uuid) OWNER TO ${role}`);
        await client.query(block);
        return null;
      } catch (error) {
        return error;
      } finally {
        await client.query("ROLLBACK");
        client.release();
      }
    };
    // The real owner: the block applies.
    const current = await database.pool.connect();
    try {
      await current.query("BEGIN");
      await current.query(block);
    } finally { await current.query("ROLLBACK"); current.release(); }
    // A role with no rights at all.
    expect(await asOwner(() => [])).toMatchObject({ message: "OWN_RUN_TOTALS_OWNER_UNABLE" });
    // A role that may read every table and run every function, but neither owns the ledger nor passes its row security.
    const tables = ["identity.investigation_member", "identity.investigation", "identity.public_contribution", "identity.web_search",
      "identity.web_reading", "ledger.ledger_entry", "ledger.raw_artifact", "core.run", "core.run_ownership_event", 'identity."user"',
      "serve.private_run_erasure_tombstone"];
    const functions = ["identity.request_owner_matches(uuid)", "identity.page_memory_run_owned(uuid,uuid)", "core.current_publication_of_run(uuid)",
      "core.run_is_owned_by(uuid,uuid,text)", "evaluator.ledger_entry_is_authenticated_scope(uuid)"];
    const granted = (role: string) => [`GRANT USAGE ON SCHEMA identity, ledger, core, serve, evaluator TO ${role}`,
      ...tables.map((table) => `GRANT SELECT ON ${table} TO ${role}`), ...functions.map((fn) => `GRANT EXECUTE ON FUNCTION ${fn} TO ${role}`)];
    expect(await asOwner(granted)).toMatchObject({ message: "OWN_RUN_TOTALS_OWNER_UNABLE" });
    // The same role passing row security: the block applies.
    expect(await asOwner((role) => [...granted(role), `ALTER ROLE ${role} BYPASSRLS`])).toBeNull();
  });

  it("is debateai_runtime's alone to call, and refused to the erasure login", async () => {
    const acl = (await query(`SELECT array_agg(a.grantee::regrole::text ORDER BY 1) AS grantees FROM pg_proc p, aclexplode(p.proacl) a
      WHERE p.oid = 'identity.read_own_run_totals(uuid,uuid[])'::regprocedure AND a.privilege_type = 'EXECUTE'
        AND a.grantee <> p.proowner`)).rows[0]!.grantees as string[];
    expect(acl).toEqual(["debateai_runtime"]);
    const erasure = (await provisionRlsLogins(database)).apiPools().erasure;
    await expect(erasure.query("SELECT identity.read_own_run_totals($1,$2::uuid[])", [ana.ownerRef, [runs.root]])).rejects.toMatchObject({ code: "42501" });
  });
});

// The owner's rule for later digs ("drop the notes") counts only the owner's own digs, the digs the owner's own page shows. An investigation
// can hold another account's dig (here Ben's, which Ana dug under); it never moves Ana's fact, read inside her request or outside any
// request (the report mail's read), so her page and her mail agree.
describe("the one-company fact of a tree with another account's dig", () => {
  /** An answer served for the run, as far as the fact reads it (its row in serve.answer). */
  const served = (runId: string) => seeded([[`INSERT INTO serve.answer (answer_id,answer_version,run_id,work_item_id,terminal,serve_state,
      verdict_state,answer_form,condition_marks,fact_bundle_id,sealed_at_seq,content_ciphertext,content_attestation)
    VALUES ($1,1,$2,$3,'SERVED','COMPOSED','CONTESTED','{"ciphertext":true,"v":1}'::jsonb,'[]'::jsonb,$4,ledger.allocate_sequence(),$5::jsonb,$6)`,
    [randomUUID(), runId, randomUUID(), randomUUID(), ENVELOPE, ATTESTATION]]]);
  const oneCompany = (runId: string) => seeded([["UPDATE core.run SET envelope_basis = envelope_basis || '{\"one_company\": true}'::jsonb WHERE run_id = $1", [runId]]]);
  const read = async () => ({
    inRequest: await asAna(() => readOneCompanyShown(runtime, runs.mixedRoot)),
    outside: await readOneCompanyShown(database.pool, runs.mixedRoot),
    totalsInRequest: (await asAna(() => readRunTotalsRows(runtime, runs.mixedRoot))).oneCompany === true,
    totalsOutside: (await readRunTotalsRows(database.pool, runs.mixedRoot)).oneCompany === true
  });

  it("Ben's several-company dig that served leaves Ana's one-company debate one company, in her request and outside it; her own such dig does not", async () => {
    await oneCompany(runs.mixedRoot);
    await served(runs.bensDig);
    expect(await read()).toEqual({ inRequest: true, outside: true, totalsInRequest: true, totalsOutside: true });
    // Ana's own dig below Ben's, of several companies, once served: her page's rule drops the fact, the same way everywhere.
    await served(runs.anasUnderBens);
    expect(await read()).toEqual({ inRequest: false, outside: false, totalsInRequest: false, totalsOutside: false });
  });
});
