// tests/integration/live-marks-0276.test.ts
// The marks an open page is told by (0276), on real PostgreSQL: which change moves an account's list, which moves its open debate, and
// which neither; never another account's; what is asked about somebody else's debate is the same nothing as a debate that never was; a
// sign-in read without using it; who may call; and that the step only adds. The public page's mark is held against the page's own read in
// tests/integration/public-tree-flow.test.ts. Data is made up; rows are written by the superuser with the shape the product gives them.
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashToken } from "@debateai/crypto";
import { RunRepository, migrate } from "@debateai/db";
import { PostgresLiveMarksRepository, PostgresLiveSessionReader } from "../../apps/api/src/live/marks.js";
import { fixtureDiscoveredPanel } from "../support/discoveredPanel.js";
import { inAccountRequest, provisionRlsLogins, seedSessionAccount, type ApiTestPools, type RlsLogins, type RlsTestAccount } from "../support/rls-logins.js";
import { persistTerminalRun } from "../support/settledRun.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

const READS = ["identity.read_live_public_marks(uuid[])", "identity.read_live_own_marks(uuid[])", "identity.read_live_debate_marks(uuid[],uuid[])",
  "identity.read_live_sessions(text[])"] as const;
/** The helpers of the reads: no login runs them. */
const HELPERS = ["identity.live_page_mark(uuid,boolean,integer,timestamp with time zone)", "identity.live_private_things(uuid)", "identity.live_private_page(uuid,uuid)"] as const;
const FUNCTIONS = [...READS, ...HELPERS] as const;
const FACTS = { facts: [], residualObjections: [], badges: [], conditionMarks: ["DEFECT"], reversalPoint: "none",
  buildsOnPrevious: { value: false, answerRef: null }, memoryDisclosure: null } as const;

let database: TestDatabase;
let logins: RlsLogins;
let pools: ApiTestPools;
let marks: PostgresLiveMarksRepository;
let ana: RlsTestAccount;
let ion: RlsTestAccount;
let debate: string;
let hers: string;
let his: string;

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  logins = await provisionRlsLogins(database);
  pools = logins.apiPools();
  marks = new PostgresLiveMarksRepository(pools.system);
}, 300_000);
afterAll(async () => { await logins?.end(); await database?.stop(); });
beforeEach(async () => {
  [ana, ion] = [await seedSessionAccount(database.pool, "ana"), await seedSessionAccount(database.pool, "ion")];
  [debate, hers, his] = [await run(ana), await run(ana), await run(ion)];
});

type Statement = readonly [string, readonly unknown[]];
/** Rows alone, past the triggers and keys: only the row a mark reads matters here. The checks of each table still hold. */
async function rows(...statements: readonly Statement[]): Promise<void> {
  const seed = await database.pool.connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    for (const [sql, values] of statements) await seed.query(sql, [...values]);
    await seed.query("COMMIT");
  } catch (error) { await seed.query("ROLLBACK"); throw error; } finally { seed.release(); }
}
async function run(owner: RlsTestAccount): Promise<string> {
  const runId = await new RunRepository(database.pool).startRun({
    questionLine: "Should the harbour get a second pier?", principal: { kind: "legacy", legacyAskerId: `asker:live-marks:${randomUUID()}` },
    sessionId: `session:live-marks:${randomUUID()}`, callerScope: "ASKER", asOf: new Date("2026-10-11T00:00:00.000Z"), askerRiskTier: "casual",
    effectiveRiskTier: "casual", tierSource: "ASKER", tierProvenanceRef: "asker:live-marks", compositionBudgetTier: "low", depthParams: { depth: 1 },
    discoveredPanel: fixtureDiscoveredPanel(1), strangerSampleRate: 1, envelopeBasis: { source: "test-layer" }, registerVersion: 1,
    batteryVersion: "live-marks-test-layer", batteryRows: [] });
  await database.pool.query("SELECT core.append_run_ownership_event($1,$2)", [runId, owner.ownerRef]);
  return runId;
}
const finish = (runId: string) => persistTerminalRun({ pool: database.pool, runId, fixtureKey: randomUUID(), factBundle: FACTS });
const workItem = (runId: string, state: "READY" | "CLAIMED" | "FAILED"): Statement => [
  `INSERT INTO core.work_item(run_id,battery_row_id,node_set,command_key,state,claimed_by,claim_deadline,terminal_reason,created_at_seq,failed_at)
    VALUES ($1,'live-marks','[]',$2,$3,CASE WHEN $3='CLAIMED' THEN 'worker' END,CASE WHEN $3='CLAIMED' THEN now() END,CASE WHEN $3='FAILED' THEN 'MADE_UP' END,
      ledger.allocate_sequence(),CASE WHEN $3='FAILED' THEN now() END)`, [runId, randomUUID(), state]];
const visibility = (runId: string, ref: string, state: "PUBLISHED" | "PRIVATE"): Statement => [
  `INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
    VALUES ($1,$2,$3,$4,$5,2,$6,now(),ledger.allocate_sequence())`,
  [randomUUID(), runId, ref, state, randomUUID(), state === "PUBLISHED" ? "PUBLIC_INDEXED_V1" : "COPIES_MAY_PERSIST_V1"]];
async function publish(runId: string): Promise<string> {
  const ref = randomUUID();
  await rows(["INSERT INTO core.publication_ref_tombstone (ref,ref_kind,created_at) VALUES ($1,'publication_ref',now())", [ref]],
    ["INSERT INTO serve.publication_snapshot (publication_ref,run_id,format_version,content_ciphertext,created_at) VALUES ($1,$2,1,$3::jsonb,now())",
      [ref, runId, JSON.stringify({ v: 1, keyId: `publication-snapshot:${ref}:v1`, nonce: "AAAA", tag: "AAAA", ct: "YQ==" })]],
    visibility(runId, ref, "PUBLISHED"));
  return ref;
}
const hide = (ref: string) => { const id = randomUUID(); return rows([`INSERT INTO identity.public_review_event (event_id,publication_ref,revision,action,piece_kind,piece_id,actor_staff_id,operation_id,request_sha256)
    VALUES ($1,$2,1,'HIDE',NULL,NULL,$3,$4,$5)`, [id, ref, randomUUID(), randomUUID(), "0".repeat(64)]],
  ["INSERT INTO identity.moderation_ground (event_id, publication_ref, grounds, source, interim) VALUES ($1,$2,ARRAY['REVIEW_HOLD'],'OWN_INITIATIVE',true)", [id, ref]]); };
const askedPublic = (runId: string, owner: RlsTestAccount): Statement => [
  `INSERT INTO identity.publish_wait(run_id,owner_ref,session_id,answer_id,answer_version,public_copy_digest,asked_at,next_try_at) VALUES ($1,$2,$3,'answer',1,$4,now(),now())`,
  [runId, owner.ownerRef, randomUUID(), "0".repeat(64)]];
const contribution = (digRunId: string, owner: RlsTestAccount, ref: string, root: string): Statement => [
  "INSERT INTO identity.public_contribution(dig_run_id,owner_ref,publication_ref,root_run_id,parent_run_id) VALUES ($1,$2,$3,$4,$4)", [digRunId, owner.ownerRef, ref, root]];

/** Everything an open page of these accounts is told by, read on the API's own login: hers (list, the debate on screen, her other one) and his. */
async function seen() {
  const list = await marks.ownMarks([ana.ownerRef, ion.ownerRef]);
  const own = await marks.debateMarks([[ana.ownerRef, debate], [ana.ownerRef, hers], [ion.ownerRef, his]].map(([ownerRef, runId]) => ({ ownerRef: ownerRef!, runId: runId! })));
  const one = (ownerRef: string, runId: string) => own.find((mark) => mark.ownerRef === ownerRef && mark.runId === runId) ?? null;
  return { list: list.get(ana.ownerRef), debate: one(ana.ownerRef, debate), other: one(ana.ownerRef, hers), his: JSON.stringify([list.get(ion.ownerRef), one(ion.ownerRef, his)]) };
}
/** What one change moves of hers. It must never move his. */
async function moved(change: () => Promise<unknown>): Promise<string> {
  const before = await seen();
  await change();
  const after = await seen();
  expect(after.his, "another account's marks").toBe(before.his);
  expect(after.list, "the list has a mark").toMatch(/^[0-9a-f]{64}(?:\.|$)/u);
  return [after.list === before.list ? null : "LIST", JSON.stringify(after.debate) === JSON.stringify(before.debate) ? null : "DEBATE",
    JSON.stringify(after.other) === JSON.stringify(before.other) ? null : "OTHER"].filter((name) => name !== null).join("+") || "NOTHING";
}

describe("an account's own marks", () => {
  it("move with each state of a debate that its list or its page shows, and only for the debate concerned", async () => {
    expect(await moved(() => rows(workItem(debate, "READY")))).toBe("LIST+DEBATE");
    expect(await moved(() => rows(["UPDATE core.work_item SET state='CLAIMED',claimed_by='worker',claim_deadline=now() WHERE run_id=$1", [debate]]))).toBe("LIST+DEBATE");
    expect(await moved(() => rows(["UPDATE core.work_item SET state='FAILED',claimed_by=NULL,claim_deadline=NULL,terminal_reason='MADE_UP',failed_at=now() WHERE run_id=$1", [debate]]))).toBe("LIST+DEBATE");
    expect(await moved(() => rows([`INSERT INTO identity.run_pause_event(run_id,event_no,owner_ref,kind,reason,resumable_at,planned_calls,planned_searches,planned_micros)
      VALUES ($1,1,$2,'PAUSED','MONTH_WALL',now(),1,1,1)`, [debate, ana.ownerRef]]))).toBe("LIST+DEBATE");
    expect(await moved(() => rows(["INSERT INTO core.run_end(run_id,work_item_id,ended_by,reason) VALUES ($1,$2,'YEAR','WAITED_A_YEAR')", [debate, randomUUID()]]))).toBe("LIST+DEBATE");
    expect(await moved(() => finish(hers))).toBe("LIST+OTHER");
    expect(await moved(async () => { debate = await run(ana); })).toBe("LIST+DEBATE");
  });

  it("move when a question starts to wait, waits for something else, and starts", async () => {
    expect(await moved(() => rows(["INSERT INTO core.run_wait(run_id,waiting_since) VALUES ($1,now())", [debate]]))).toBe("LIST+DEBATE");
    const why = (waitsFor: string): Statement => ["INSERT INTO core.run_wait_reason(reason_id,run_id,evaluated_at,waits_for,recorded_at) VALUES ($1,$2,now(),$3,clock_timestamp())", [randomUUID(), debate, waitsFor]];
    expect(await moved(() => rows(why("SITE_BUSY")))).toBe("LIST+DEBATE");
    // Looked at again, with the same answer: nothing to say.
    expect(await moved(() => rows(why("SITE_BUSY")))).toBe("NOTHING");
    expect(await moved(() => rows(why("SITE")))).toBe("LIST+DEBATE");
    expect(await moved(() => rows(["INSERT INTO core.run_wait_start(run_id,started_at) VALUES ($1,now())", [debate]]))).toBe("LIST+DEBATE");
  });

  it("move when a debate is asked to be public, is tried, is public, is hidden for review and is private again, and name the public page only while there is one", async () => {
    expect(await moved(() => rows(askedPublic(debate, ana)))).toBe("LIST+DEBATE");
    expect(await moved(() => rows(["UPDATE identity.publish_wait SET tries=1 WHERE run_id=$1", [debate]]))).toBe("LIST+DEBATE");
    expect((await seen()).debate).toMatchObject({ publicationRef: null });
    let ref = "";
    expect(await moved(async () => { ref = await publish(debate); })).toBe("LIST+DEBATE");
    expect((await seen()).debate).toMatchObject({ publicationRef: ref });
    expect(await moved(() => rows(["UPDATE identity.publish_wait SET outcome='PUBLISHED',ended_at=now(),publication_ref=$2 WHERE run_id=$1", [debate, ref]]))).toBe("LIST+DEBATE");
    expect(await moved(() => rows(["UPDATE identity.publish_wait SET ended_seen_at=now() WHERE run_id=$1", [debate]]))).toBe("LIST+DEBATE");
    expect(await moved(() => hide(ref))).toBe("LIST+DEBATE");
    expect((await seen()).debate).toMatchObject({ publicationRef: null });
    expect(await moved(() => rows(visibility(debate, ref, "PRIVATE")))).toBe("LIST+DEBATE");
  });

  it("move when a debate is deleted, erased, removed by the end check or replaced: whatever its own read stops serving it for", async () => {
    expect(await moved(() => rows(["INSERT INTO serve.private_run_key_cleanup_intent(request_ref,user_id,run_id,requested_at,cleanup_publication_refs) VALUES ($1,$2,$3,now(),'{}')",
      [randomUUID(), ana.userId, debate]]))).toBe("LIST+DEBATE");
    // The debate is still this account's: whether its page is served is the read's to say, and the mark moves with each thing that decides it.
    expect((await seen()).debate).not.toBeNull();
    expect(await moved(() => rows(["INSERT INTO serve.private_run_erasure_tombstone (run_id,completed_at,destroyed_key_count,already_absent_key_count) VALUES ($1,clock_timestamp(),1,0)", [debate]]))).toBe("DEBATE");
    debate = await run(ana);
    expect(await moved(() => rows(["INSERT INTO serve.synthesis_check_removal_request (request_id,result_id,run_id) VALUES ($1,$2,$3)", [randomUUID(), randomUUID(), debate]]))).toBe("LIST+DEBATE");
    expect(await moved(() => rows(["INSERT INTO core.run_supersession(old_run_id,new_run_id,reason) VALUES ($1,$2,'READMITTED')", [hers, randomUUID()]]))).toBe("LIST+OTHER");
  });

  it("move with a dig: the open debate and its digs are one page; a dig of somebody's public debate moves its digger's list", async () => {
    const [investigation, dig] = [randomUUID(), await run(ana)];
    await rows(["INSERT INTO identity.investigation(investigation_id,owner_ref,root_run_id,state) VALUES ($1,$2,$3,'open')", [investigation, ana.ownerRef, debate]],
      ["INSERT INTO identity.investigation_member(run_id,investigation_id,owner_ref) VALUES ($1,$2,$3)", [debate, investigation, ana.ownerRef]]);
    expect(await moved(() => rows(["INSERT INTO identity.investigation_member(run_id,investigation_id,owner_ref,parent_run_id,mode) VALUES ($1,$2,$3,$4,'quick')", [dig, investigation, ana.ownerRef, debate]]))).toBe("DEBATE");
    expect(await moved(() => rows(workItem(dig, "READY")))).toBe("LIST+DEBATE");
    expect(await moved(() => rows(["INSERT INTO identity.path_rewrite_turn(run_id,owner_ref,parent_run_id,position_ref,path_seq) VALUES ($1,$2,$3,'p',1)", [dig, ana.ownerRef, debate]]))).toBe("DEBATE");
    expect(await moved(() => rows([`INSERT INTO identity.main_answer_update(update_id,run_id,owner_ref,answer_seq,trigger_kind,trigger_id,trigger_run_id,outcome,failure_code,rounds,artifact_refs,spent_micros)
      VALUES ($1,$2,$3,1,'PATH_REWRITE',$4,$5,'FAILED','MADE_UP',0,'[]',0)`, [randomUUID(), debate, ana.ownerRef, randomUUID(), dig]]))).toBe("DEBATE");
    const theirs = await publish(his);
    // His own marks move here because his debate became public, so it is made public before the look.
    expect(await moved(() => rows(contribution(hers, ana, theirs, his)))).toBe("LIST+OTHER");
    expect(await moved(() => rows(["UPDATE identity.public_contribution SET outcome='REFUSED',checked_at=now() WHERE dig_run_id=$1", [hers]]))).toBe("LIST+OTHER");
  });

  it("move with a question kept for later, and only the list", async () => {
    const id = randomUUID();
    const sealed = JSON.stringify({ v: 1, keyId: `saved-question:${id}:v1`, nonce: "AAAA", ct: "YQ==", tag: "AAAA" });
    expect(await moved(() => rows(["INSERT INTO identity.saved_question(saved_question_id,owner_ref,revision,title_ciphertext,content_ciphertext) VALUES ($1,$2,1,$3::jsonb,$3::jsonb)", [id, ana.ownerRef, sealed]]))).toBe("LIST");
    expect(await moved(() => rows(["UPDATE identity.saved_question SET revision=2 WHERE saved_question_id=$1", [id]]))).toBe("LIST");
    expect(await moved(() => rows(["DELETE FROM identity.saved_question WHERE saved_question_id=$1", [id]]))).toBe("LIST");
  });

  it("stand still for what no page shows: a worker's deadline, another person's dig of her public debate, a vote, a sign-in in use", async () => {
    const ref = await publish(debate);
    await rows(workItem(debate, "CLAIMED"));
    expect(await moved(() => rows(["UPDATE core.work_item SET claim_deadline=now()+interval '10 minutes', claimed_by='another worker' WHERE run_id=$1", [debate]]))).toBe("NOTHING");
    const stranger = await seedSessionAccount(database.pool, "dan");
    const dig = await run(stranger);
    expect(await moved(() => rows(contribution(dig, stranger, ref, debate), workItem(dig, "READY")))).toBe("NOTHING");
    expect(await moved(() => rows(["INSERT INTO identity.public_debate_upvote(publication_ref,owner_ref) VALUES ($1,$2)", [ref, stranger.ownerRef]]))).toBe("NOTHING");
    expect(await moved(() => rows(["UPDATE identity.session SET last_seen_at=clock_timestamp() WHERE user_id=$1", [ana.userId]]))).toBe("NOTHING");
  });

  it("give nothing for a debate that is not the asking account's, whatever it is, and the same nothing for one that never was", async () => {
    const ref = await publish(his);
    const asked = [his, randomUUID(), ref].map((runId) => ({ ownerRef: ana.ownerRef, runId }));
    expect(await marks.debateMarks(asked)).toEqual([]);
    // A pair is a pair: his account beside her debate and hers beside his give neither.
    expect(await marks.debateMarks([{ ownerRef: ana.ownerRef, runId: his }, { ownerRef: ion.ownerRef, runId: debate }])).toEqual([]);
    // A debate handed to another account is its new owner's alone.
    await database.pool.query("SELECT core.append_run_ownership_event($1,$2)", [debate, ion.ownerRef]);
    expect((await marks.debateMarks([{ ownerRef: ana.ownerRef, runId: debate }, { ownerRef: ion.ownerRef, runId: debate }])).map((mark) => mark.ownerRef)).toEqual([ion.ownerRef]);
    // An account that is not there has an empty list, and an empty list is all it says.
    const [nobody, noOneElse] = [randomUUID(), randomUUID()];
    const empty = await marks.ownMarks([nobody, noOneElse]);
    expect(empty.get(nobody)).toBe(empty.get(noOneElse));
  });
});

describe("the public page's mark", () => {
  it("is about its own debate alone: nothing that happens to another one moves it, whether that is published, hidden, shown, dug or made private", async () => {
    const mine = await publish(debate);
    const markOf = async (ref: string) => (await marks.publicMarks([ref]))[0]?.mark;
    const bare = await markOf(mine);
    expect(bare).toBeDefined();
    // A page with a dig on it, so that what the mark says of each dig is held too.
    const [digger, update] = [await seedSessionAccount(database.pool, "eva"), randomUUID()];
    const dig = await run(digger);
    await rows(contribution(dig, digger, mine, debate), [`INSERT INTO identity.public_debate_update (publication_ref,update_seq,update_id,kind,position_ref,dig_run_id,content_ciphertext)
      VALUES ($1,1,$2,'PATH','p',$3,$4::jsonb)`, [mine, update, dig, JSON.stringify({ v: 1, keyId: `publication-snapshot:${mine}:v1`, nonce: "AAAA", tag: "AAAA", ct: "YQ==" })]],
    ["INSERT INTO identity.public_update_ref (update_id,public_ref) VALUES ($1,$2)", [update, randomUUID()]]);
    const mark = await markOf(mine);
    expect(mark).not.toBe(bare);
    const other = await publish(his);
    expect(await markOf(mine)).toBe(mark);
    const changes: readonly (() => Promise<unknown>)[] = [() => hide(other), () => rows(contribution(hers, ana, other, his)),
      () => rows(visibility(his, other, "PRIVATE")), async () => publish(his)];
    for (const change of changes) {
      await change();
      expect(await markOf(mine)).toBe(mark);
    }
    expect(await marks.publicMarks([other])).toEqual([]);
  });
});

describe("a mark function that a later step adds", () => {
  it("is joined in the same statement: it moves the mark it is about, and whoever it says nothing of keeps the mark they had", async () => {
    const plain = await seen();
    await database.pool.query(`CREATE SCHEMA IF NOT EXISTS later; CREATE TABLE later.request (owner_ref uuid, run_id uuid, state text);
      CREATE FUNCTION later.list_marks(uuid[]) RETURNS TABLE(owner_ref uuid, mark text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS
        $$ SELECT r.owner_ref, md5(string_agg(r.run_id||r.state, ',' ORDER BY r.run_id)) FROM later.request AS r WHERE r.owner_ref = ANY($1) GROUP BY r.owner_ref $$;
      CREATE FUNCTION later.debate_marks(uuid[],uuid[]) RETURNS TABLE(owner_ref uuid, run_id uuid, mark text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS
        $$ SELECT r.owner_ref, r.run_id, md5(r.state) FROM ROWS FROM (unnest($1),unnest($2)) AS asked(owner_ref,run_id) JOIN later.request AS r USING (owner_ref,run_id) $$;
      GRANT USAGE ON SCHEMA later TO debateai_rls_all_accounts`);
    const before = marks;
    try {
      let statements = 0;
      const counted = { query: ((...args: Parameters<typeof pools.system.query>) => { statements += 1; return pools.system.query(...args); }) as typeof pools.system.query };
      marks = new PostgresLiveMarksRepository(counted, { list: ["later.list_marks"], debate: ["later.debate_marks"] });
      // Nothing is asked for yet: every mark is the one it was, so no open page is told of the new release.
      expect(await seen()).toEqual(plain);
      expect(statements).toBe(2);
      const ask: Statement = ["INSERT INTO later.request VALUES ($1,$2,'ASKED')", [ana.ownerRef, debate]];
      expect(await moved(() => rows(ask))).toBe("LIST+DEBATE");
      expect(await moved(() => rows(["UPDATE later.request SET state='REFUSED' WHERE run_id=$1", [debate]]))).toBe("LIST+DEBATE");
      expect(await moved(() => rows(workItem(debate, "READY")))).toBe("LIST+DEBATE");
      expect(await moved(() => rows(["DELETE FROM later.request", []]))).toBe("LIST+DEBATE");
      expect(() => new PostgresLiveMarksRepository(pools.system, { list: ["later.list_marks($1); --"] })).toThrow("LIVE_MARK_FUNCTION_INVALID");
    } finally {
      marks = before;
      await database.pool.query("DROP SCHEMA later CASCADE");
    }
  });
});

describe("a sign-in read without using it", () => {
  it("is there while the sign-in is good, gone once it is over in any way, and never written", async () => {
    const reader = new PostgresLiveSessionReader(pools.authorizationSystem);
    const rowOf = async (who: RlsTestAccount) => (await database.pool.query("SELECT * FROM identity.session WHERE user_id=$1 ORDER BY session_id", [who.userId])).rows;
    const [hers1, his1] = [ana.tokenHash, ion.tokenHash];
    const before = [await rowOf(ana), await rowOf(ion)];
    // Among them: her revoked sign-in, her expired one and one that never was.
    const good = await reader.read([hers1, his1, hashToken("session", ana.revokedToken), hashToken("session", ana.expiredToken), `sha256:${"0".repeat(64)}`]);
    expect([...good.keys()].sort()).toEqual([hers1, his1].sort());
    expect(good.get(hers1)).toMatchObject({ ownerRef: ana.ownerRef });
    expect([await rowOf(ana), await rowOf(ion)]).toEqual(before);
    const over: ReadonlyArray<readonly [string, Statement, Statement]> = [
      ["signed out", ["UPDATE identity.session SET revoked_at=clock_timestamp() WHERE session_id=$1", [ana.sessionId]], ["UPDATE identity.session SET revoked_at=NULL WHERE session_id=$1", [ana.sessionId]]],
      ["left alone too long", ["UPDATE identity.session SET created_at=now()-interval '2 hours', last_seen_at=now()-interval '2 hours', idle_expires_at=now()-interval '1 minute' WHERE session_id=$1", [ana.sessionId]],
        ["UPDATE identity.session SET idle_expires_at=now()+interval '30 minutes' WHERE session_id=$1", [ana.sessionId]]],
      ["older than thirty days", ["UPDATE identity.session SET created_at=now()-interval '31 days' WHERE session_id=$1", [ana.sessionId]], ["UPDATE identity.session SET created_at=now()-interval '3 hours' WHERE session_id=$1", [ana.sessionId]]],
      ["the account held", ["INSERT INTO identity.account_security_hold(user_id,held) VALUES ($1,true) ON CONFLICT (user_id) DO UPDATE SET held=true", [ana.userId]], ["UPDATE identity.account_security_hold SET held=false WHERE user_id=$1", [ana.userId]]],
      ["the account not active", [`UPDATE identity."user" SET state='suspended' WHERE user_id=$1`, [ana.userId]], [`UPDATE identity."user" SET state='active' WHERE user_id=$1`, [ana.userId]]]
    ];
    for (const [what, end, back] of over) {
      await rows(end);
      expect([...(await reader.read([hers1, his1])).keys()], what).toEqual([his1]);
      await rows(back);
      expect((await reader.read([hers1])).size, `${what}, and back`).toBe(1);
    }
  });
});

describe("the step", () => {
  it("lets only the API's system login ask for marks and only the sign-in login ask for sign-ins", async () => {
    const roles = (await database.pool.query<{ rolname: string }>("SELECT rolname FROM pg_roles WHERE rolname LIKE 'debateai%' AND NOT rolsuper AND NOT rolcanlogin ORDER BY 1")).rows.map((row) => row.rolname);
    expect(roles.length).toBeGreaterThan(5);
    const may = async (role: string, name: string) => (await database.pool.query<{ ok: boolean }>("SELECT has_function_privilege($1,$2,'EXECUTE') AS ok", [role, name])).rows[0]!.ok;
    const owners = new Set((await database.pool.query<{ owner: string }>("SELECT DISTINCT proowner::regrole::text AS owner FROM pg_proc WHERE oid = ANY($1::regprocedure[])", [FUNCTIONS])).rows.map((row) => row.owner));
    for (const name of FUNCTIONS) {
      expect(await may("public", name), name).toBe(false);
      const allowed: string[] = [];
      for (const role of roles) if (!owners.has(role) && await may(role, name)) allowed.push(role);
      expect(allowed, name).toEqual(HELPERS.some((helper) => helper === name) ? [] : [name === READS[3] ? "debateai_authorization_runtime" : "debateai_rls_all_accounts"]);
    }
    // The login that answers one person's requests has no way to ask, whatever it names.
    await expect(inAccountRequest(ana.token, () => pools.runtime.query("SELECT * FROM identity.read_live_own_marks(ARRAY[$1]::uuid[])", [ana.ownerRef]))).rejects.toThrow(/permission denied/u);
  });

  it("reads the same mark on every connection, whatever its time zone", async () => {
    await finish(debate);
    await rows(workItem(debate, "FAILED"), askedPublic(debate, ana));
    const read = async (zone: string) => {
      const client = await database.pool.connect();
      try {
        await client.query("SELECT set_config('TimeZone',$1,false)", [zone]);
        return JSON.stringify([(await client.query("SELECT mark FROM identity.read_live_own_marks(ARRAY[$1]::uuid[])", [ana.ownerRef])).rows,
          (await client.query("SELECT mark FROM identity.read_live_debate_marks(ARRAY[$1]::uuid[],ARRAY[$2]::uuid[])", [ana.ownerRef, debate])).rows]);
      } finally { await client.query("RESET TimeZone"); client.release(); }
    };
    expect(await read("Pacific/Auckland")).toBe(await read("America/Lima"));
  });

  it("only adds: with it and without it the database differs by its seven functions, and applied again it changes nothing", async () => {
    const catalog = async (): Promise<ReadonlySet<string>> => new Set((await database.pool.query<{ line: string }>(`
      SELECT 'function '||p.oid::regprocedure::text||' '||md5(pg_get_functiondef(p.oid))||' '||coalesce(p.proacl::text,'')||' '||p.proowner::regrole::text AS line
        FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND p.prokind IN ('f','p')
      UNION ALL SELECT 'relation '||c.oid::regclass::text||' '||c.relkind::text||' '||c.relrowsecurity::text||c.relforcerowsecurity::text||' '||coalesce(c.relacl::text,'')||' '
          ||coalesce((SELECT string_agg(a.attname||':'||a.atttypid::regtype::text||':'||a.attnotnull::text||':'||coalesce(a.attacl::text,''),',' ORDER BY a.attnum) FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),'')
        FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema','pg_toast')
      UNION ALL SELECT 'trigger '||pg_get_triggerdef(t.oid) FROM pg_trigger t WHERE NOT t.tgisinternal
      UNION ALL SELECT 'constraint '||conrelid::regclass::text||' '||conname||' '||pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid<>0
      UNION ALL SELECT 'policy '||schemaname||'.'||tablename||' '||policyname||' '||roles::text||' '||cmd||' '||coalesce(qual,'')||' '||coalesce(with_check,'') FROM pg_policies
      UNION ALL SELECT 'schema '||nspname||' '||coalesce(nspacl::text,'') FROM pg_namespace WHERE nspname NOT LIKE 'pg_t%'
      UNION ALL SELECT 'member '||roleid::regrole::text||' '||member::regrole::text FROM pg_auth_members`)).rows.map((row) => row.line));
    const step = await readFile(new URL("../../migrations/0276_live_marks.sql", import.meta.url), "utf8");
    const withIt = await catalog();
    await database.pool.query(step);
    expect(await catalog()).toEqual(withIt);
    for (const name of FUNCTIONS) await database.pool.query(`DROP FUNCTION ${name}`);
    const without = await catalog();
    // Every command of the step that touches the structure is noted, also one that finds its work done already (IF NOT EXISTS).
    await database.pool.query(`CREATE SCHEMA step_watch; CREATE TABLE step_watch.command (at bigserial, tag text NOT NULL);
      CREATE FUNCTION step_watch.note() RETURNS event_trigger LANGUAGE plpgsql AS $note$ BEGIN INSERT INTO step_watch.command(tag) VALUES (tg_tag); END $note$;
      CREATE EVENT TRIGGER step_watch ON ddl_command_end EXECUTE FUNCTION step_watch.note()`);
    try {
      await database.pool.query(step);
    } finally { await database.pool.query("DROP EVENT TRIGGER step_watch"); }
    expect((await database.pool.query<{ tag: string }>("SELECT tag FROM step_watch.command ORDER BY at")).rows.map((row) => row.tag))
      .toEqual([...FUNCTIONS.map(() => "CREATE FUNCTION"), "REVOKE", ...READS.map(() => "GRANT")]);
    await database.pool.query("DROP SCHEMA step_watch CASCADE");
    expect(await catalog()).toEqual(withIt);
    expect([...without].filter((line) => !withIt.has(line))).toEqual([]);
    expect([...withIt].filter((line) => !without.has(line)).map((line) => /^function (.+?\)) /u.exec(line)?.[1]).sort()).toEqual([...FUNCTIONS].sort());
  });
});
