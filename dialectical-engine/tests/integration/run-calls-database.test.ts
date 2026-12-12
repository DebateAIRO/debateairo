import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "@debateai/db";
import { GraphRepository } from "@debateai/graph";
import { ServeRepository, readRunCallRows, readRunTotals } from "@debateai/serve";
import { readPageCounts } from "../../apps/api/src/public-page-counts.js";
import { inAccountRequest, provisionRlsLogins, seedSessionAccount, type RlsTestAccount } from "../support/rls-logins.js";
import { createLegacyStoryRun } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

/**
 * How many AI calls a debate's paths made, read from a real database (packages/serve run-call-rows.ts and
 * run-calls.ts): one row per model-call try whatever entries its attempt has, a check filed under the path of the root
 * above its point, a root moved to a later copy still on its path, and nothing for another account's debate. The totals
 * (packages/serve run-totals.ts): the debate and the digs below it in its investigation, each try's maker, the searches
 * sent and the pages read, read on the API's own request login for the owner, and nothing of another account's.
 * Integration suites are skipped by the CI gate: run this file by hand, alone.
 */

let database: TestDatabase;
const query = (sql: string, values: unknown[] = []) => database.pool.query(sql, values);
const marker = (): string => `CALLS${randomUUID().replaceAll("-", "")}`;

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
}, 240_000);
afterAll(async () => { await database?.stop(); });

/** One ledger entry of a model-call try; a later entry for the same attempt gets a higher sequence. */
async function entry(runId: string, callSiteKey: string, attemptId: string = randomUUID(), actionKind = "MODEL_CALL"): Promise<string> {
  await query(`INSERT INTO ledger.ledger_entry (
      sequence, run_id, attempt_id, action_kind, call_site_key, subject_item_id, stance_at_action, outcome, actor_ref,
      input_hash, contract_hash, raw_artifact_ref, started_at, finished_at, model_role
    ) VALUES (ledger.allocate_sequence(),$1,$2,$3,$4,'subject','UNASSIGNED','OK','provider:a','input','contract',NULL,
      clock_timestamp(),clock_timestamp(),NULL)`, [runId, attemptId, actionKind, callSiteKey]);
  return attemptId;
}

async function nodes(runId: string, label: string): Promise<Readonly<{ root: string; child: string; grandchild: string }>> {
  return new GraphRepository(database.pool).withGraphWrite(runId, async (writer) => {
    const node = (parentNodeId: string | null, text: string, ordinal: number) => writer.addNode({
      runId, claimType: "unknown", generationStatus: "complete", pathStatus: "active", explorationDecision: "continue",
      wayOfKnowing: "REASONING", locator: null, valueLaden: false, statementText: text, parentNodeId,
      childKind: parentNodeId === null ? null : "support", siblingOrdinal: ordinal, provenanceRef: null
    });
    const root = await node(null, `${label} root`, 0);
    const child = await node(root, `${label} child`, 1);
    const grandchild = await node(child, `${label} grandchild`, 1);
    return { root, child, grandchild };
  });
}

async function position(runId: string, answerId: string, rootIndex: number, rootNodeId: string): Promise<void> {
  await query(`INSERT INTO core.map_position (run_id, answer_id, root_index, root_node_id, maker, recorded_at)
    VALUES ($1,$2,$3,$4,'maker-0',clock_timestamp())`, [runId, answerId, rootIndex, rootNodeId]);
}

describe("a debate's calls over the ledger", () => {
  it("reads each try once, oldest first, and each point's root place", async () => {
    const asker = `asker:${marker()}`;
    const runId = await createLegacyStoryRun(database.pool, `calls ${marker()}`, asker);
    const first = await nodes(runId, "first");
    const second = await nodes(runId, "second");
    await position(runId, "a1", 0, first.root);
    await position(runId, "a2", 1, second.root);

    await entry(runId, "WEB:plan:2");
    await entry(runId, "JUDGE");
    // An attempt written twice, first at another call site: its newest model-call entry is its record, and it counts once.
    const twice = await entry(runId, "JUDGE:root:9");
    await entry(runId, "JUDGE:root:secondary", twice);
    // An entry that is not a model call is no try.
    await entry(runId, "STOPPING:round:1", randomUUID(), "BUDGET_SKIP");
    await entry(runId, `JUDGE:review:${second.grandchild}`);
    await entry(runId, `JUDGE:review:${second.grandchild}`);
    await entry(runId, `JUDGE:review:${first.child}`);
    await entry(runId, "STORY:STORYTELLER:1");

    const rows = await readRunCallRows(database.pool, runId);
    expect(rows.tries.map((one) => one.callSiteKey)).toEqual([
      "WEB:plan:2", "JUDGE", "JUDGE:root:secondary",
      `JUDGE:review:${second.grandchild}`, `JUDGE:review:${second.grandchild}`, `JUDGE:review:${first.child}`, "STORY:STORYTELLER:1"
    ]);
    expect(rows.rootPlaceOf.get(second.grandchild)).toBe(1);
    expect(rows.rootPlaceOf.get(first.child)).toBe(0);
    expect(rows.rootPlaceOf.get(first.root)).toBe(0);

    const calls = await new ServeRepository(database.pool).readRunCallsProjection(runId, { ownerRef: null, legacyAskerId: asker });
    expect(calls).toEqual({
      run_ref: runId,
      paths: [
        { path_id: "b1", counts: [{ kind: "ARGUING", calls: 1, retries: 0 }, { kind: "CHECKING", calls: 1, retries: 0 }] },
        { path_id: "b2", counts: [
          { kind: "WEB", calls: 1, retries: 0 }, { kind: "ARGUING", calls: 1, retries: 0 }, { kind: "CHECKING", calls: 1, retries: 1 }
        ] }
      ],
      whole: [{ kind: "STORY", calls: 1, retries: 0 }],
      // The debate alone (it is in no investigation): one maker's seven tries, and no web row.
      totals: { ais: 1, calls: 7, searches: 0, pages: 0, digs: 0, first_searches: 0 }
    });
    // Another asker's read of the same debate: nothing.
    expect(await new ServeRepository(database.pool).readRunCallsProjection(runId, { ownerRef: null, legacyAskerId: `asker:${marker()}` }))
      .toBeNull();
  });

  it("keeps a point on its path when its root was moved to a later copy", async () => {
    const runId = await createLegacyStoryRun(database.pool, `calls ${marker()}`, `asker:${marker()}`);
    const dead = await nodes(runId, "dead");
    await position(runId, "a1", 0, dead.root);
    await position(runId, "a2", 1, (await nodes(runId, "other")).root);
    const live = await nodes(runId, "live");
    await query(`UPDATE core.node SET generation_status='stale' WHERE run_id=$1 AND node_id = ANY($2::uuid[])`,
      [runId, [dead.root, dead.child, dead.grandchild]]);
    await query(`INSERT INTO core.map_position_repoint (run_id, answer_id, from_root_node_id, root_node_id, maker) VALUES ($1,'a1',$2,$3,'maker-1')`,
      [runId, dead.root, live.root]);
    const rows = await readRunCallRows(database.pool, runId);
    expect(rows.rootPlaceOf.get(live.grandchild)).toBe(0);
    expect(rows.rootPlaceOf.get(dead.grandchild)).toBe(0);
  });
});

/* ----------------------------------------------------------------- the totals of a debate and its digs */

const ENVELOPE = { v: 1, keyId: "fixture-key", nonce: "AAAAAAAAAAAAAAAA", tag: "AAAAAAAAAAAAAAAAAAAAAA==", ct: "YQ==" };
const ATTESTATION = Buffer.alloc(32, 7);

/** Rows written with their triggers off, as the runner's definers would have written them (the web rows' attestations). */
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

/** One model-call try of `providerRef`, with its stored reply recorded under `maker` unless `maker` is null. */
async function tryOf(runId: string, callSiteKey: string, providerRef: string, maker: string | null, attemptId: string = randomUUID()): Promise<string> {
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
  return attemptId;
}

/** A run's web rows: searches by outcome, and pages each read (or not) by readers of the given makers. */
async function web(owner: RlsTestAccount, runId: string, searches: readonly string[],
  pages: readonly (readonly Readonly<{ maker: string; outcome: "READ" | "FAILED" }>[])[]): Promise<void> {
  const envelope = JSON.stringify(ENVELOPE);
  const ids = searches.map(() => randomUUID());
  const sent = ids.find((_id, at) => searches[at] !== "REFUSED");
  await seeded([
    ...searches.map((outcome, at) => [`INSERT INTO identity.web_search (search_id,run_id,owner_ref,path_ref,side,language_kind,language,look_back,
        outcome,charge_micros,result_count,content_ciphertext,content_attestation)
      VALUES ($1,$2,$3,'b1','for','english','en','none',$4,0,$5,$6::jsonb,$7)`,
      [ids[at], runId, owner.ownerRef, outcome, outcome === "FOUND" ? 1 : 0, outcome === "REFUSED" ? null : envelope,
        outcome === "REFUSED" ? null : ATTESTATION]] as const),
    ...pages.flatMap((readings, rank) => {
      const page = randomUUID();
      return [
        [`INSERT INTO identity.web_page (page_id,run_id,owner_ref,search_id,rank,read_depth,text_kept,text_chars,text_digest,content_ciphertext,content_attestation)
          VALUES ($1,$2,$3,$4,$5,'whole',false,NULL,NULL,$6::jsonb,$7)`, [page, runId, owner.ownerRef, sent, rank + 1, envelope, ATTESTATION]] as const,
        ...readings.map((reading, at) => [`INSERT INTO identity.web_reading (reading_id,run_id,owner_ref,page_id,reader,maker,outcome,grade,content_ciphertext,content_attestation)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10)`, [randomUUID(), runId, owner.ownerRef, page, at + 1, reading.maker, reading.outcome,
          reading.outcome === "READ" ? 2 : null, reading.outcome === "READ" ? envelope : null, reading.outcome === "READ" ? ATTESTATION : null]] as const)
      ];
    })]);
}

describe("the totals of a debate and its digs", () => {
  let ana: RlsTestAccount;
  let ben: RlsTestAccount;
  let runtime: Pool;
  let runs: Readonly<{ root: string; dig: string; deeper: string; other: string }>;

  beforeAll(async () => {
    const logins = await provisionRlsLogins(database);
    runtime = logins.apiPools().runtime;
    ana = await seedSessionAccount(database.pool, "totals-ana");
    ben = await seedSessionAccount(database.pool, "totals-ben");
    runs = await investigation();
  }, 600_000);

  /** Ana's debate, its dig, a dig below that dig, and a second dig of the debate, as one investigation. */
  async function investigation(): Promise<Readonly<{ root: string; dig: string; deeper: string; other: string }>> {
    const root = ana.runId;
    const [dig, deeper, other] = [await ownRun(ana), await ownRun(ana), await ownRun(ana)];
    const investigationId = randomUUID();
    await seeded([
      ["INSERT INTO identity.investigation (investigation_id,owner_ref,root_run_id,state) VALUES ($1,$2,$3,'open')", [investigationId, ana.ownerRef, root]],
      ["INSERT INTO identity.investigation_member (run_id,investigation_id,owner_ref) VALUES ($1,$2,$3)", [root, investigationId, ana.ownerRef]],
      ...[[dig, root], [deeper, dig], [other, root]].map(([child, parent]) => [
        "INSERT INTO identity.investigation_member (run_id,investigation_id,owner_ref,parent_run_id,places,mode) VALUES ($1,$2,$3,$4,'{b1}','quick')",
        [child, investigationId, ana.ownerRef, parent]] as const)]);
    // The debate: Z.AI twice (two refs, one maker), DeepSeek once, a retry of the same attempt written twice, and a ref with no
    // reviewed row whose reply names its maker.
    await tryOf(root, "JUDGE", "preview:fixture-a", "Z.AI");
    await tryOf(root, "JUDGE:root:secondary", "preview:fixture-b", null);
    const twice = await tryOf(root, "STORY:STORYTELLER:1", "preview:deepseek-v4-1-flash", "DeepSeek");
    await tryOf(root, "STORY:STORYTELLER:1", "preview:deepseek-v4-1-flash", null, twice);
    await tryOf(root, "PANEL:root", "provider:hosted-x", "Maker X");
    await tryOf(root, "PANEL:root", "provider:hosted-x", null);
    await web(ana, root, ["FOUND", "EMPTY", "REFUSED"], [[{ maker: "z.ai", outcome: "READ" }], [{ maker: "z.ai", outcome: "FAILED" }]]);
    // The first dig: OpenAI on two gates (one maker), and a page read by a reused reading of Xiaomi's, which made no try here.
    await tryOf(dig, "WEB:plan:1", "preview:gpt-6-luna", "OpenAI");
    await tryOf(dig, "JUDGE", "preview:gpt-6-luna-nanogpt", null);
    await web(ana, dig, ["FAILED"], [[{ maker: "xiaomi", outcome: "READ" }, { maker: "openai", outcome: "READ" }]]);
    // The dig below it, and the debate's second dig: one call each.
    await tryOf(deeper, "JUDGE", "preview:claude-haiku-5-5", "Anthropic");
    await tryOf(other, "JUDGE", "preview:qwen-3-8-flash", "Alibaba");
    return { root, dig, deeper, other };
  }

  it("counts the debate and every dig below the run asked: makers once each, every try, the searches sent and the pages read", async () => {
    const { root, dig, deeper } = runs;
    // Makers: z.ai, deepseek, maker-x, openai, xiaomi, anthropic, alibaba. Calls: 5 + 2 + 1 + 1 (the attempt written twice is one try). Searches: 2 + 1,
    // the debate's own 2. Pages: 1 + 1.
    expect(await readRunTotals(database.pool, root)).toEqual({ ais: 7, calls: 9, searches: 3, pages: 2, digs: 3, first_searches: 2 });
    // A dig counts itself and the dig below it, never its parent or its sibling. It is no first debate: its own searches are not told apart.
    expect(await readRunTotals(database.pool, dig)).toEqual({ ais: 3, calls: 3, searches: 1, pages: 1, digs: 1 });
    expect(await readRunTotals(database.pool, deeper)).toEqual({ ais: 1, calls: 1, searches: 0, pages: 0, digs: 0 });
    // The owner's read carries the totals beside the run's own counts.
    const calls = await new ServeRepository(database.pool).readRunCallsProjection(root, { ownerRef: ana.ownerRef, legacyAskerId: null });
    expect(calls?.totals).toEqual({ ais: 7, calls: 9, searches: 3, pages: 2, digs: 3, first_searches: 2 });
  });

  it("is read on the API's request login for the owner's own debate, and is nothing of another account's", async () => {
    // Ana's request on the request login (debateai_runtime under its row rule, 0130, and 0132's and 0133's readers, 0171).
    const asAna = await inAccountRequest(ana.token, () => readRunTotals(runtime, ana.runId));
    expect(asAna).toEqual({ ais: 7, calls: 9, searches: 3, pages: 2, digs: 3, first_searches: 2 });
    // Ben's request reads none of Ana's rows: no investigation, no try, no web row.
    expect(await inAccountRequest(ben.token, () => readRunTotals(runtime, ana.runId))).toEqual({ ais: 0, calls: 0, searches: 0, pages: 0, digs: 0, first_searches: 0 });
    // Through the owner's projection on the same login: Ana's own, and nothing for Ben.
    const serve = new ServeRepository(runtime);
    expect((await inAccountRequest(ana.token, () => serve.readRunCallsProjection(ana.runId, { ownerRef: ana.ownerRef, legacyAskerId: null })))?.totals)
      .toEqual({ ais: 7, calls: 9, searches: 3, pages: 2, digs: 3, first_searches: 2 });
    expect(await inAccountRequest(ben.token, () => serve.readRunCallsProjection(ana.runId, { ownerRef: ben.ownerRef, legacyAskerId: null }))).toBeNull();
  });

  it("gives a public page's copy its counts on the page sweep's login: the debate as published, with the digs joined by then, and the copy's dig alone", async () => {
    const page = randomUUID();
    // Published after every dig joined: the debate as published is all four runs; the copy's dig (the first dig) is counted alone.
    const all = await readPageCounts(runtime, { publicationRef: page, rootRunId: ana.runId, publishedAt: new Date(Date.now() + 60_000), digRunId: runs.dig });
    expect(all.base).toMatchObject({ calls: 9, searches: 3, pages: 2, digs: 3, first_searches: 2 });
    expect(all.base.maker_refs).toHaveLength(7);
    expect(all).toMatchObject({ calls: 2, searches: 1, pages: 1 });
    expect(all.maker_refs).toHaveLength(2);
    // The dig's calls by kind, as the owner's page counts a dig's: its web planning and its arguing.
    expect(all.kinds).toEqual([{ kind: "WEB", calls: 1, retries: 0 }, { kind: "ARGUING", calls: 1, retries: 0 }]);
    // Published before any dig joined: the debate as published is the first debate alone.
    const early = await readPageCounts(runtime, { publicationRef: page, rootRunId: ana.runId, publishedAt: new Date(0), digRunId: runs.other });
    expect(early.base).toMatchObject({ calls: 5, searches: 2, pages: 1, digs: 0 });
    expect(early.base.maker_refs).toHaveLength(3);
    expect(early).toMatchObject({ calls: 1, searches: 0, pages: 0 });
    // Only digests are kept, never a maker's name.
    expect(JSON.stringify([all, early])).not.toMatch(/openai|z\.ai|xiaomi|maker-x/iu);
  });

  it("is read outside any request on the API's system login, as the report mail sweep reads it for the owner", async () => {
    // Outside a request the request pool sends its statements to its system target (the cross-account marker's login).
    expect(await readRunTotals(runtime, ana.runId)).toEqual({ ais: 7, calls: 9, searches: 3, pages: 2, digs: 3, first_searches: 2 });
    expect((await new ServeRepository(runtime).readRunCallsProjection(ana.runId, { ownerRef: ana.ownerRef, legacyAskerId: null }))?.totals)
      .toEqual({ ais: 7, calls: 9, searches: 3, pages: 2, digs: 3, first_searches: 2 });
  });
});

/* ----------------------------------------------------------------- tries the site took over */

describe("a try the site took over is no call the person or the public sees", () => {
  let carol: RlsTestAccount;
  let runtime: Pool;
  let runId: string;

  beforeAll(async () => {
    runtime = (await provisionRlsLogins(database)).apiPools().runtime;
    carol = await seedSessionAccount(database.pool, "taken-carol");
    runId = carol.runId;
    // Her debate's charge scope, as the runner admits it (0165's reader finds the site's takeovers through it).
    const entitlementEventId = randomUUID();
    await query(`INSERT INTO billing.entitlement_event (event_id,owner_ref,plan_id,effective_at,period_anchor_at,cause,subscription_id,month_credit_override_micros,paid_through)
      VALUES ($1,$2,'FREE',now(),now(),'SIGNED_UP_FREE',NULL,NULL,NULL)`, [entitlementEventId, carol.ownerRef]);
    await query("INSERT INTO billing.run_charge_scope (run_id,owner_ref,plan_id,entitlement_event_id,admitted_at) VALUES ($1,$2,'FREE',$3,now())",
      [runId, carol.ownerRef, entitlementEventId]);
    const waived: string[] = [];
    // A reader's answer she paid for, then, after our sweep took its saved reply, the same call made again by the site: a try that
    // failed and one that was answered, both taken over.
    await tryOf(runId, "WEB:read-top:0:2", "preview:deepseek-v4-1-flash", "DeepSeek");
    waived.push(await tryOf(runId, "WEB:read-top:0:2", "preview:deepseek-v4-1-flash", null));
    waived.push(await tryOf(runId, "WEB:read-top:0:2", "preview:deepseek-v4-1-flash", "DeepSeek"));
    // A call an earlier copy paid for and could not hand back, bought again: the earlier try is the site's, the new one hers.
    waived.push(await tryOf(runId, "JUDGE", "preview:claude-haiku-5-5", "Anthropic"));
    await tryOf(runId, "JUDGE", "preview:claude-haiku-5-5", "Anthropic");
    await tryOf(runId, "PANEL:root", "provider:hosted-x", "Maker X");
    for (const attemptId of waived) await query("INSERT INTO ledger.model_spend_call_waiver (attempt_id, run_id) VALUES ($1,$2)", [attemptId, runId]);
  }, 600_000);

  const noRetries = (calls: Readonly<{ paths: readonly Readonly<{ counts: readonly Readonly<{ calls: number; retries: number }>[] }>[];
    whole: readonly Readonly<{ calls: number; retries: number }>[] }>) => {
    const counts = [...calls.paths.flatMap((path) => path.counts), ...calls.whole];
    return { calls: counts.reduce((sum, one) => sum + one.calls, 0), retries: counts.reduce((sum, one) => sum + one.retries, 0) };
  };

  it("leaves them out of the path counts and the totals line, on her own request, outside any request, and on her list", async () => {
    const expected = { ais: 3, calls: 3, searches: 0, pages: 0, digs: 0, first_searches: 0 };
    // On the system login outside any request (the public page's sweep and the report mail read it there).
    expect((await readRunCallRows(runtime, runId)).tries.map((one) => one.callSiteKey)).toEqual(["WEB:read-top:0:2", "JUDGE", "PANEL:root"]);
    expect(await readRunTotals(runtime, runId)).toEqual(expected);
    // Her own request on the request login: the page's counts, its totals line, and her list's line, all alike.
    const page = await inAccountRequest(carol.token, () => new ServeRepository(runtime).readRunCallsProjection(runId, { ownerRef: carol.ownerRef, legacyAskerId: null }));
    expect(page?.totals).toEqual(expected);
    expect(noRetries(page!)).toEqual({ calls: 3, retries: 0 });
    const list = await inAccountRequest(carol.token, () => new ServeRepository(runtime).readOwnRunListFactsProjection([runId], { ownerRef: carol.ownerRef, legacyAskerId: null }));
    expect(list.get(runId.toLowerCase())?.totals).toEqual(expected);
  });

  it("still counts every try where nothing was taken over: the same tries on a debate with no waiver are calls and retries as before", async () => {
    const plain = await ownRun(carol);
    await tryOf(plain, "WEB:read-top:0:2", "preview:deepseek-v4-1-flash", "DeepSeek");
    await tryOf(plain, "WEB:read-top:0:2", "preview:deepseek-v4-1-flash", "DeepSeek");
    const page = await inAccountRequest(carol.token, () => new ServeRepository(runtime).readRunCallsProjection(plain, { ownerRef: carol.ownerRef, legacyAskerId: null }));
    expect(noRetries(page!)).toEqual({ calls: 1, retries: 1 });
    expect(page?.totals?.calls).toBe(2);
  });
});
