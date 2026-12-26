// tests/integration/debate-deletion-0295.test.ts
// A person's Delete as a request the site keeps and finishes (0295), on real PostgreSQL with a real key store: what the press keeps in
// each state a debate can be in, what goes with it, that one of a Delete and a start, a publish or a Continue wins from two connections,
// a server that stops half way, one run that cannot go yet, the kept question, the marks an open page is told by, and who may call what.
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresDeletionPassRepository, PostgresDigModelRepository, PostgresOwnDeletionsRepository, RunWaitRepository, publishUnlessLeaving, runIsLeaving } from "@debateai/db";
import { WorkItemRepository } from "@debateai/battery";
import { hashToken } from "@debateai/crypto";
import type { PoolClient } from "pg";
import { PostgresDebateDeletionApplication } from "../../apps/api/src/debate-deletion.js";
import { DeletionWorld, OLD_RELEASE, SOURCE, type Person } from "../support/debate-deletion-world.js";
import { inAccountRequest } from "../support/rls-logins.js";

let world: DeletionWorld;
let ana: Person;
let ion: Person;
beforeAll(async () => { world = await DeletionWorld.start(import.meta.url); ana = await world.person("ana"); ion = await world.person("ion"); }, 600_000);
afterAll(async () => { await world?.stop(); });

const states = async (runs: readonly string[]): Promise<readonly string[]> => {
  const read: string[] = [];
  for (const run of runs) read.push(await world.stateOf(run));
  return read;
};
const own = <T>(who: Person, use: (repository: PostgresOwnDeletionsRepository) => Promise<T>): Promise<T> =>
  inAccountRequest(who.identity.rawSessionToken, () => use(new PostgresOwnDeletionsRepository(world.pools.runtime)));
const waits = async (runId: string) => (await world.database.pool.query<{ waiting: boolean }>("SELECT EXISTS (SELECT 1 FROM core.run_waiting_v WHERE run_id=$1) AS waiting", [runId])).rows[0]!.waiting;
/** A question kept for later, with nothing in it but its place. */
const keep = async (who: Person): Promise<string> => {
  const id = randomUUID();
  const sealed = JSON.stringify({ v: 1, keyId: `saved-question:${id}:v1`, nonce: "AAAA", ct: "AAAA", tag: "AAAA" });
  await world.asSuperuser("INSERT INTO identity.saved_question (saved_question_id,owner_ref,revision,title_ciphertext,content_ciphertext) VALUES ($1,$2,1,$3::jsonb,$3::jsonb)",
    [id, who.ownerRef, sealed]);
  return id;
};
/** What the person's own page asks of the line of waiting debates. */
const line = <T>(who: Person, use: (waiting: RunWaitRepository) => Promise<T>): Promise<T> =>
  inAccountRequest(who.identity.rawSessionToken, () => use(new RunWaitRepository(world.pools.runtime)));

describe("the press", () => {
  it("a debate whose work runs: its work closed, nothing given back or continued, gone for its person, and erased when it comes free", async () => {
    const run = await world.debate("Should the harbour get a second pier?", ana);
    await world.job(run, "CLAIMED");
    const free = await world.holdContent(run);
    const grant = await world.confirmation(ana, run);
    expect(await world.coordinator().press(world.pressed(ana, run, grant.hash))).toBe("KEPT");
    expect(await world.used(grant.hash)).toBe(true);
    expect(await world.stateOf(run)).toBe("LEAVING");
    expect(await world.jobs(run)).toEqual(["FAILED:PRIVATE_CONTENT_ERASED"]);
    expect(await own(ana, (mine) => mine.leavingRuns(ana.ownerRef))).toContain(run);
    expect(await own(ana, (mine) => mine.read(ana.ownerRef, run))).toMatchObject({ state: "MARKING" });
    // A copy that had not looked yet ends with an error of ours after the press: the person's own Delete stays what is recorded, and no
    // Continue comes of it, whether that copy is this release's or the one's before.
    await world.asSuperuser("UPDATE core.work_item SET terminal_reason='PROVIDER_UNAVAILABLE' WHERE run_id=$1", [run]);
    expect(await world.coordinator().pass(run, SOURCE)).toBe("MARKING");
    expect(await world.jobs(run)).toEqual(["FAILED:PRIVATE_CONTENT_ERASED"]);
    const item = (await world.database.pool.query<{ id: string }>("SELECT work_item_id AS id FROM core.work_item WHERE run_id=$1", [run])).rows[0]!.id;
    expect(await new WorkItemRepository(world.database.pool, { releaseKey: OLD_RELEASE, workerId: "worker" })
      .recordTerminalFailure({ runId: run, workItemId: item, reason: "RUNNER_EXECUTION_FAILED" })).toBe(false);
    expect(await world.jobs(run)).toEqual(["FAILED:PRIVATE_CONTENT_ERASED"]);
    await free();
    expect(await world.coordinator().pass(run, SOURCE)).toBe("DONE");
    expect(await world.stateOf(run)).toBe("ERASED");
    expect(await own(ana, (mine) => mine.read(ana.ownerRef, run))).toMatchObject({ state: "DONE" });
    expect(await own(ana, (mine) => mine.leavingRuns(ana.ownerRef))).toContain(run);
    // Pressed again, from any device: said as it is, and no second confirmation used.
    const again = await world.confirmation(ana, run);
    expect(await world.coordinator().press(world.pressed(ana, run, again.hash))).toBe("ERASED");
    expect(await world.used(again.hash)).toBe(false);
  }, 120_000);

  it("a dig that runs: the debate and its other dig go at once, that dig when it comes free, a dig of a dig and an upload's copy with them", async () => {
    const first = await world.waiting("Should the market move?", ana);
    const debate = await world.readmit(first, "Should the market move?", ana);
    await world.job(debate, "DONE");
    const busy = await world.dig(debate, "A dig that is still working", ana);
    await world.job(busy, "CLAIMED");
    const quiet = await world.dig(first, "A finished dig", ana);
    const deeper = await world.dig(busy, "A dig of the working dig", ana);
    const elsewhere = await world.debate("Another debate of hers", ana);
    const free = await world.holdContent(busy);
    expect(await world.press(ana, debate)).toBe("KEPT");
    expect(await world.coordinator().pass(debate, SOURCE)).toBe("MARKING");
    expect(await states([first, debate, quiet, deeper, busy, elsewhere])).toEqual(["ERASED", "ERASED", "ERASED", "ERASED", "LEAVING", "LIVE"]);
    await free();
    await world.makeDue(debate);
    await world.coordinator().sweep(() => SOURCE);
    expect(await world.stateOf(busy)).toBe("ERASED");
    expect(await own(ana, (mine) => mine.read(ana.ownerRef, debate))).toMatchObject({ state: "DONE" });
  }, 120_000);

  it("a waiting debate leaves the line in the press itself, with no code and nothing to start", async () => {
    const run = await world.waiting("Should the ferry run at night?", ana);
    expect(await waits(run)).toBe(true);
    expect(await world.press(ana, run)).toBe("KEPT");
    expect(await waits(run)).toBe(false);
    expect(await world.jobs(run)).toEqual([]);
    expect(await world.stateOf(run)).toBe("MARKED");
  }, 120_000);

  it("a waiting debate deleted while its question is put away: the question never comes back as not started, and Cancel finds no such debate", async () => {
    const run = await world.waiting("Should the ferry stop at the island?", ana);
    const question = await keep(ana);
    expect(await line(ana, (waiting) => waiting.holdQuestion(ana.ownerRef, question, run))).toBe("HELD");
    expect(await world.press(ana, run)).toBe("KEPT");
    const away = async () => (await line(ana, (waiting) => waiting.questionsAway(ana.ownerRef))).has(question);
    expect(await away()).toBe(true);
    expect(await line(ana, (waiting) => waiting.cancel(ana.ownerRef, run))).toEqual({ outcome: "NOT_FOUND", questionKept: false });
    expect(await world.coordinator().pass(run, SOURCE)).toBe("DONE");
    expect(await away()).toBe(true);
    expect(await world.jobs(run)).toEqual([]);
  }, 120_000);

  it("a debate taken back while it waited: its own copy goes, the kept question stays its person's to start again; a dig taken back goes with its debate", async () => {
    const run = await world.waiting("Should the ferry carry cars?", ana);
    const question = await keep(ana);
    expect(await line(ana, (waiting) => waiting.holdQuestion(ana.ownerRef, question, run))).toBe("HELD");
    expect(await line(ana, (waiting) => waiting.cancel(ana.ownerRef, run))).toEqual({ outcome: "CANCELLED", questionKept: true });
    expect(await world.stateOf(run)).toBe("LIVE");
    expect(await world.press(ana, run)).toBe("KEPT");
    expect(await world.coordinator().pass(run, SOURCE)).toBe("DONE");
    expect(await world.stateOf(run)).toBe("ERASED");
    // Still told as taken back, so its question is among the ones not started, as before the Delete.
    expect(await world.jobs(run)).toEqual(["FAILED:RUN_SETUP_FAILED:CANCELLED_BY_PERSON"]);
    expect((await line(ana, (waiting) => waiting.questionsAway(ana.ownerRef))).has(question)).toBe(false);

    const debate = await world.debate("Should the ferry have a cafe?", ana);
    await world.job(debate, "DONE");
    const dig = await world.waiting("What she typed for the dig", ana, true);
    expect((await world.database.pool.query("SELECT outcome FROM identity.join_investigation_nested($1,$2,$3,'{}'::text[],'quick')", [ana.ownerRef, debate, dig])).rows)
      .toEqual([{ outcome: "JOINED" }]);
    expect(await line(ana, (waiting) => waiting.cancel(ana.ownerRef, dig))).toEqual({ outcome: "CANCELLED", questionKept: false });
    expect(await world.press(ana, dig)).toBe("DIG_NOT_DELETABLE");
    expect(await world.press(ana, debate)).toBe("KEPT");
    expect(await world.coordinator().pass(debate, SOURCE)).toBe("DONE");
    expect(await states([debate, dig])).toEqual(["ERASED", "ERASED"]);
  }, 120_000);

  it("the calls made before Start: a person's own Delete gives none back, at the press or after it; what we gave back when we stopped a debate stays given back", async () => {
    const givenBack = async (run: string) => (await world.database.pool.query<{ until: string | null }>(
      "SELECT core.before_start_given_back_until($1,true)::text AS until", [run])).rows[0]!.until;
    const running = await world.debate("Should the pool stay open?", ana);
    await world.job(running, "CLAIMED");
    const waiting = await world.waiting("Should the pool be heated?", ana);
    const stopped = await world.debate("Should the pool be covered?", ana);
    await world.job(stopped, "FAILED", "RUN_SETUP_FAILED:MADE_UP");
    const before = [await givenBack(running), await givenBack(waiting), await givenBack(stopped)];
    expect(before[2]).toBe("infinity");
    expect(before.slice(0, 2)).not.toContain("infinity");
    const free = await world.holdContent(running);
    for (const run of [running, waiting, stopped]) expect(await world.press(ana, run)).toBe("KEPT");
    expect(await world.stateOf(running)).toBe("LEAVING");
    const pressed = [await givenBack(running), await givenBack(waiting), await givenBack(stopped)];
    expect(pressed.slice(0, 2)).not.toContain("infinity");
    expect(pressed[2]).toBe("infinity");
    await free();
    for (const run of [running, waiting, stopped]) expect(await world.coordinator().pass(run, SOURCE)).toBe("DONE");
    expect([await givenBack(running), await givenBack(waiting), await givenBack(stopped)]).toEqual(["-infinity", "-infinity", "infinity"]);
  }, 120_000);

  it("a waiting debate the newer release would start: after the Delete it is not waiting, moved to no release and not started", async () => {
    const run = await world.waiting("Should the ferry carry bicycles?", ana);
    const start = async () => (await own(ana, () => world.pools.runtime.query<{ outcome: string }>(
      "SELECT identity.start_waiting_run_in_release($1,now(),$2,1) AS outcome", [run, "r1-000000000000"]))).rows[0]!.outcome;
    // While it waits, only the made-up release stands in the way.
    expect(await start()).toBe("NOT_CURRENT");
    expect(await world.press(ana, run)).toBe("KEPT");
    expect(await start()).toBe("NOT_WAITING");
    expect((await world.database.pool.query("SELECT 1 FROM core.run_wait_start WHERE run_id=$1", [run])).rowCount).toBe(0);
  }, 120_000);

  it("a failed debate that could be continued: gone, its own reason kept, and Continue refused", async () => {
    const run = await world.debate("Should the bridge be tolled?", ana);
    await world.job(run, "FAILED", "PROVIDER_UNAVAILABLE");
    expect(await world.press(ana, run)).toBe("KEPT");
    expect(await world.jobs(run)).toEqual(["FAILED:PROVIDER_UNAVAILABLE"]);
    expect(await own(ana, () => new PostgresDigModelRepository(world.pools.runtime).continueFailedRun(ana.ownerRef, run, null, null))).toBe("NOT_CONTINUABLE");
    await world.coordinator().pass(run, SOURCE);
    expect(await world.stateOf(run)).toBe("ERASED");
  }, 120_000);

  it("a Publish that waits for its checks, and one already making its key, are stopped", async () => {
    const run = await world.debate("Should the park close at ten?", ana);
    await world.job(run, "DONE");
    const publicationRef = randomUUID();
    await world.asSuperuser(`INSERT INTO identity.publish_wait(run_id,owner_ref,session_id,answer_id,answer_version,public_copy_digest,asked_at,next_try_at)
      VALUES ($1,$2,$3,'answer',1,$4,now(),now())`, [run, ana.ownerRef, ana.sessionId, "0".repeat(64)]);
    await world.asSuperuser(`INSERT INTO serve.publication_key_provision_intent(publication_ref,user_id,run_id,owner_ref,session_id,grant_token_hash,cleanup_state,expires_at,requested_at)
      VALUES ($1,$2,$3,$4,$5,$6,'PREPARED',now()+interval '10 minutes',now())`, [publicationRef, ana.userId, run, ana.ownerRef, ana.sessionId, hashToken("step-up-grant", publicationRef)]);
    expect(await world.press(ana, run)).toBe("KEPT");
    const wait = (await world.database.pool.query("SELECT outcome FROM identity.publish_wait WHERE run_id=$1", [run])).rows[0];
    expect(wait).toEqual({ outcome: "CANCELLED" });
    expect((await world.database.pool.query("SELECT expires_at<=now() AS over FROM serve.publication_key_provision_intent WHERE publication_ref=$1", [publicationRef])).rows[0]).toEqual({ over: true });
    // Its key is taken back first (the pass over publication keys does that); then the debate goes.
    expect(await world.repository().advance(run)).toMatchObject({ state: "MARKING", code: "PUBLICATION_PENDING" });
    await world.asSuperuser("DELETE FROM serve.publication_key_provision_intent WHERE publication_ref=$1", [publicationRef]);
    expect(await world.coordinator().pass(run, SOURCE)).toBe("DONE");
  }, 120_000);

  it("a Make public the site keeps as a request of its own ends too, with the reason that its debate was deleted, for the debate alone", async () => {
    const [run, other] = [await world.debate("Should the lake be public?", ana), await world.debate("Another", ana)];
    for (const asked of [run, other]) await world.keepPublishRequest(ana, asked);
    const stages = async () => (await world.database.pool.query("SELECT run_id, stage, ended_reason FROM identity.publish_request WHERE run_id = ANY($1) ORDER BY run_id = $2 DESC", [[run, other], run])).rows;
    // Something still reads the debate, so its rows are there to be looked at after the press.
    const free = await world.holdContent(run);
    expect(await world.press(ana, run)).toBe("KEPT");
    expect(await stages()).toEqual([{ run_id: run, stage: "ENDED", ended_reason: "DELETED" }, { run_id: other, stage: "CHECKING", ended_reason: null }]);
    await free();
    expect(await world.stateOf(other)).toBe("LIVE");
  }, 120_000);

  it("nothing for another person's debate, a debate that never was, a used, foreign or expired confirmation, or a public debate", async () => {
    const run = await world.debate("Should the clock be repaired?", ana);
    const hers = await world.confirmation(ana, run), his = await world.confirmation(ion, run);
    expect(await world.repository().press(world.pressed(ion, run, his.hash), 200)).toBe("NOT_FOUND");
    expect(await world.repository().press(world.pressed(ion, run, hers.hash), 200)).toBe("NOT_FOUND");
    expect(await world.repository().press(world.pressed(ana, randomUUID(), hers.hash), 200)).toBe("NOT_FOUND");
    const late = await world.confirmation(ana, run);
    await world.asSuperuser("UPDATE identity.step_up_grant SET issued_at=now()-interval '20 minutes',expires_at=now()-interval '1 minute' WHERE token_hash=$1", [late.hash]);
    expect(await world.repository().press(world.pressed(ana, run, late.hash), 200)).toBe("NOT_FOUND");
    const other = await world.debate("Another one", ana);
    const forOther = await world.confirmation(ana, other);
    expect(await world.repository().press(world.pressed(ana, run, forOther.hash), 200)).toBe("NOT_FOUND");
    await publish(run);
    expect(await world.repository().press(world.pressed(ana, run, hers.hash), 200)).toBe("PUBLISHED");
    expect(await world.used(hers.hash)).toBe(false);
    expect(await world.stateOf(run)).toBe("LIVE");
    // What another account reads of it is the same nothing as of a debate that never was.
    expect(await world.press(ana, other)).toBe("KEPT");
    expect(await own(ion, (mine) => mine.read(ion.ownerRef, other))).toBeNull();
    expect(await own(ion, (mine) => mine.read(ana.ownerRef, other))).toBeNull();
    expect(await own(ion, (mine) => mine.leavingRuns(ana.ownerRef))).toEqual([]);
  }, 120_000);

  it("a dig alone keeps its rule: refused with nothing used, until its debate goes", async () => {
    const debate = await world.debate("Should the school start later?", ana);
    const dig = await world.dig(debate, "Its dig", ana);
    const grant = await world.confirmation(ana, dig);
    expect(await world.repository().press(world.pressed(ana, dig, grant.hash), 200)).toBe("DIG_NOT_DELETABLE");
    expect(await world.used(grant.hash)).toBe(false);
    expect(await states([debate, dig])).toEqual(["LIVE", "LIVE"]);
    expect(await world.press(ana, debate)).toBe("KEPT");
    expect(await world.repository().press(world.pressed(ana, dig, grant.hash), 200)).toBe("LEAVING");
  }, 120_000);
});

/** What a publishing statement does with a debate: true where it would publish. */
async function mayPublish(client: PoolClient, runId: string): Promise<boolean> {
  return (await client.query<{ on: boolean }>(`SELECT ${publishUnlessLeaving("$1::uuid", "true", "false")} AS "on"`, [runId])).rows[0]!.on;
}
async function publish(runId: string): Promise<void> {
  const ref = randomUUID();
  await world.asSuperuser("INSERT INTO core.publication_ref_tombstone (ref,ref_kind,created_at) VALUES ($1,'publication_ref',now())", [ref]);
  await world.asSuperuser(`INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
    VALUES ($1,$2,$3,'PUBLISHED',$4,2,'PUBLIC_INDEXED_V1',now(),ledger.allocate_sequence())`, [randomUUID(), runId, ref, randomUUID()]);
}

describe("the site's own answer to a press, its reads and its doors", () => {
  const application = () => new PostgresDebateDeletionApplication(world.coordinator(), new PostgresOwnDeletionsRepository(world.pools.runtime), world.pools.runtime, (line) => { world.journal.push(line); });
  const asked = async (who: Person, run: string) => ({ runId: run, authenticated: who.identity.authenticated, grantToken: (await world.confirmation(who, run)).raw, source: SOURCE });

  it("deleted at once when nothing runs, being deleted while something does, the same after a repeat, and nothing for another account", async () => {
    const [idle, busy] = [await world.debate("Nothing runs", ana), await world.debate("Something runs", ana)];
    const free = await world.holdContent(busy);
    expect(await application().press(await asked(ion, idle))).toBe("NOT_FOUND");
    expect(await application().press(await asked(ana, idle))).toBe("CLEANED");
    expect(await application().press(await asked(ana, idle))).toBe("CLEANED");
    expect(await world.stateOf(idle)).toBe("ERASED");
    expect(await application().press(await asked(ana, busy))).toBe("PENDING");
    expect(await application().press(await asked(ana, busy))).toBe("PENDING");
    expect(await inAccountRequest(ana.identity.rawSessionToken, () => application().read({ runId: busy, authenticated: ana.identity.authenticated }))).toMatchObject({ state: "MARKING" });
    expect(await inAccountRequest(ion.identity.rawSessionToken, () => application().read({ runId: busy, authenticated: ion.identity.authenticated }))).toBeNull();
    await free();
    expect(await world.coordinator().pass(busy, SOURCE)).toBe("DONE");
  }, 120_000);

  it("a second press, and another server's pass that finishes everything, while the first press is at the key: both presses end well, each run once", async () => {
    const run = await world.debate("Pressed twice, met at the key", ana), dig = await world.dig(run, "Its dig", ana);
    const audits = async () => Number((await world.database.pool.query("SELECT count(*) AS n FROM identity.audit_event WHERE event_type='debate.private.erased'")).rows[0]!.n);
    const [before, said] = [await audits(), world.journal.length];
    const [one, two] = [await asked(ana, run), await asked(ana, run)];
    let second: string | undefined;
    world.atKey = async () => {
      world.atKey = null;
      second = await application().press(two);
      expect(await world.coordinator().pass(run, SOURCE)).toBe("DONE");
    };
    try { expect(await application().press(one)).toBe("CLEANED"); } finally { world.atKey = null; }
    expect(second).toBe("PENDING");
    // The same press sent again when all of it is over: already deleted, and nothing happens a second time.
    expect(await application().press(one)).toBe("CLEANED");
    expect(await states([run, dig])).toEqual(["ERASED", "ERASED"]);
    expect([await audits(), world.journal.slice(said)]).toEqual([before + 2, []]);
    expect([await world.used(hashToken("step-up-grant", one.grantToken)), await world.used(hashToken("step-up-grant", two.grantToken))]).toEqual([true, false]);
  }, 120_000);

  it("an answer is gone with its debate, for the reads that name only the answer", async () => {
    const [going, staying] = [await world.debate("Going", ana), await world.debate("Staying", ana)];
    const [gone, kept] = [randomUUID(), randomUUID()];
    for (const [answer, run] of [[gone, going], [kept, staying]] as const) await world.answer(answer, run);
    const free = await world.holdContent(going);
    expect(await world.press(ana, going)).toBe("KEPT");
    const leaving = (answer: string) => inAccountRequest(ana.identity.rawSessionToken, () => application().isAnswerLeaving(answer));
    expect([await leaving(gone), await leaving(kept), await leaving(randomUUID())]).toEqual([true, false, false]);
    await free();
    expect(await world.coordinator().pass(going, SOURCE)).toBe("DONE");
  }, 120_000);
});

describe("a Delete and something else at the same moment, from two connections", () => {
  const PERSON_LOCK = "SELECT pg_advisory_xact_lock(hashtextextended('debateai.cost_envelope.person:' || $1::text, 0))";
  const settled = (work: Promise<unknown>) => Promise.race([work.then(() => "DONE"), new Promise((resolve) => { setTimeout(() => resolve("WAITING"), 400).unref(); })]);

  it("a start that decided first is stopped by the Delete that waited for it; a Delete that came first leaves nothing to start", async () => {
    const started = await world.waiting("Started first", ana);
    const grant = await world.confirmation(ana, started);
    let pressing: Promise<string> | undefined;
    await world.inTransaction(async (start) => {
      await start.query(PERSON_LOCK, [ana.ownerRef]);
      expect(await new RunWaitRepository(world.database.pool).isWaiting(start, started)).toBe(true);
      pressing = world.repository().press(world.pressed(ana, started, grant.hash), 10_000);
      expect(await settled(pressing)).toBe("WAITING");
      await start.query("SET LOCAL session_replication_role = replica");
      await start.query(`INSERT INTO core.work_item(run_id,battery_row_id,node_set,command_key,state,created_at_seq) VALUES ($1,'Q1','[]',$2,'READY',ledger.allocate_sequence())`, [started, `S00:${started}:Q1`]);
      await start.query("INSERT INTO core.run_wait_start(run_id,started_at) VALUES ($1,now())", [started]);
    });
    expect(await pressing).toBe("KEPT");
    expect(await world.jobs(started)).toEqual(["FAILED:PRIVATE_CONTENT_ERASED"]);

    const deleted = await world.waiting("Deleted first", ana);
    const press = await world.erasurePool.connect();
    try {
      await press.query("BEGIN");
      const second = await world.confirmation(ana, deleted);
      expect((await press.query("SELECT debate_deletion.press($1,$2,$3,$4,$5,5000) AS outcome", [deleted, ana.userId, ana.ownerRef, ana.sessionId, second.hash])).rows[0]).toEqual({ outcome: "KEPT" });
      const starting = world.inTransaction(async (start) => { await start.query(PERSON_LOCK, [ana.ownerRef]); return new RunWaitRepository(world.database.pool).isWaiting(start, deleted); });
      expect(await settled(starting)).toBe("WAITING");
      await press.query("COMMIT");
      expect(await starting).toBe(false);
    } finally { press.release(); }
  }, 120_000);

  it("a publish that locked the debate first makes the Delete find it public; a Delete that came first makes the publish stop", async () => {
    const shown = await world.debate("Published first", ana);
    const grant = await world.confirmation(ana, shown);
    let pressing: Promise<string> | undefined;
    await world.inTransaction(async (publishing) => {
      expect(await mayPublish(publishing, shown)).toBe(true);
      pressing = world.repository().press(world.pressed(ana, shown, grant.hash), 10_000);
      expect(await settled(pressing)).toBe("WAITING");
      await publishing.query("SET LOCAL session_replication_role = replica");
      await publishing.query(`INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
        VALUES ($1,$2,$3,'PUBLISHED',$4,2,'PUBLIC_INDEXED_V1',now(),ledger.allocate_sequence())`, [randomUUID(), shown, randomUUID(), randomUUID()]);
    });
    expect(await pressing).toBe("PUBLISHED");
    expect(await world.used(grant.hash)).toBe(false);

    const gone = await world.debate("Deleted first", ana);
    expect(await world.press(ana, gone)).toBe("KEPT");
    expect(await world.inTransaction((publishing) => mayPublish(publishing, gone))).toBe(false);
  }, 120_000);

  it("a debate that turned out to be public when its turn came is left whole, and its request ends saying so", async () => {
    const run = await world.debate("Went public a moment before", ana);
    const free = await world.holdContent(run);
    expect(await world.press(ana, run)).toBe("KEPT");
    await publish(run);
    await free();
    expect(await world.coordinator().pass(run, SOURCE)).toBe("WENT_PUBLIC");
    expect(await world.stateOf(run)).toBe("LIVE");
    expect(await own(ana, (mine) => mine.read(ana.ownerRef, run))).toMatchObject({ state: "WENT_PUBLIC" });
    expect(await own(ana, (mine) => mine.leavingRuns(ana.ownerRef))).not.toContain(run);
  }, 120_000);

  it("a Continue that reopened the work first is closed by the Delete; after a Delete, Continue is refused in the database", async () => {
    const run = await world.debate("Continued first", ana);
    await world.job(run, "FAILED", "PROVIDER_UNAVAILABLE");
    const free = await world.holdContent(run);
    expect(await world.press(ana, run)).toBe("KEPT");
    // A Continue that had passed its own look before the press and writes after it: the next pass closes what it opened.
    await world.asSuperuser("UPDATE core.work_item SET state='READY',terminal_reason=NULL,failed_at=NULL WHERE run_id=$1", [run]);
    await world.repository().advance(run);
    expect(await world.jobs(run)).toEqual(["FAILED:PRIVATE_CONTENT_ERASED"]);
    await free();
    expect(await world.coordinator().pass(run, SOURCE)).toBe("DONE");
  }, 120_000);

  it("two presses at once: one keeps it, the other is told it is already leaving, and one confirmation is used", async () => {
    const run = await world.debate("Pressed on two phones", ana);
    const [one, two] = [await world.confirmation(ana, run), await world.confirmation(ana, run)];
    const said = await Promise.all([world.repository().press(world.pressed(ana, run, one.hash), 10_000), world.repository().press(world.pressed(ana, run, two.hash), 10_000)]);
    expect([...said].sort()).toEqual(["KEPT", "LEAVING"]);
    expect([await world.used(one.hash), await world.used(two.hash)].filter(Boolean)).toHaveLength(1);
  }, 120_000);
});

describe("the passes", () => {
  it("a server that stops after the press, and again between the marks and the keys: the next pass finishes it, once", async () => {
    const run = await world.debate("Stopped half way", ana);
    const dig = await world.dig(run, "Its dig", ana);
    const audits = async () => Number((await world.database.pool.query("SELECT count(*) AS n FROM identity.audit_event WHERE event_type='debate.private.erased'")).rows[0]!.n);
    // What the tests before left due is finished first, so that only this debate and its dig are counted.
    await world.asSuperuser("UPDATE debate_deletion.request SET next_try_at=now() WHERE finished_at IS NULL", []);
    while ((await world.repository().due(50)).length > 0) await world.coordinator().sweep(() => SOURCE);
    const before = await audits();
    expect(await world.press(ana, run)).toBe("KEPT");
    await world.repository().advance(run);
    expect(await states([run, dig])).toEqual(["MARKED", "MARKED"]);
    await world.makeDue(run);
    const servers = [world.coordinator(), world.coordinator()];
    await Promise.all(servers.map((server) => server.sweep(() => SOURCE)));
    await world.makeDue(run);
    await world.coordinator().sweep(() => SOURCE);
    expect(await states([run, dig])).toEqual(["ERASED", "ERASED"]);
    expect(await audits()).toBe(before + 2);
  }, 120_000);

  it("one dig whose key cannot be destroyed keeps nothing else back, is tried for as long as it takes, and is told to the alarm when it is late", async () => {
    const run = await world.debate("One stuck dig", ana);
    const stuck = await world.dig(run, "The stuck dig", ana), fine = await world.dig(run, "The other dig", ana);
    expect(await world.press(ana, run)).toBe("KEPT");
    world.stuckKeys.add(stuck);
    expect(await world.coordinator().pass(run, SOURCE)).toBe("MARKED");
    expect(await states([run, fine, stuck])).toEqual(["ERASED", "ERASED", "MARKED"]);
    const alarm = new PostgresDeletionPassRepository(world.pools.system);
    const late = await alarm.overdue(600);
    await world.asSuperuser("UPDATE debate_deletion.request SET asked_at=asked_at-interval '11 minutes' WHERE run_id=$1", [run]);
    expect(await alarm.overdue(600)).toBe(late + 1);
    world.stuckKeys.delete(stuck);
    await world.makeDue(run);
    await world.coordinator().sweep(() => SOURCE);
    expect(await world.stateOf(stuck)).toBe("ERASED");
    expect(await alarm.overdue(600)).toBe(late);
  }, 120_000);

  it("the note of a deletion goes 30 days after it was finished, and never before its last run is erased; the debate stays gone", async () => {
    const run = await world.debate("Deleted a month ago", ana), dig = await world.dig(run, "Its old dig", ana);
    const busy = await world.debate("Not finished after a month", ana), young = await world.debate("Deleted 29 days ago", ana);
    for (const one of [run, busy, young]) expect(await world.press(ana, one)).toBe("KEPT");
    world.stuckKeys.add(busy);
    for (const one of [run, busy, young]) await world.coordinator().pass(one, SOURCE);
    const notes = new PostgresDeletionPassRepository(world.pools.system);
    const kept = async () => (await world.database.pool.query<{ run_id: string }>("SELECT run_id FROM debate_deletion.request WHERE run_id=ANY($1::uuid[])", [[run, busy, young]])).rows.map((row) => row.run_id).sort();
    const age = (one: string, days: number) => world.asSuperuser(
      "UPDATE debate_deletion.request SET asked_at=asked_at-make_interval(days=>$2),finished_at=finished_at-make_interval(days=>$2),closed_at=now()-make_interval(days=>$2) WHERE run_id=$1 AND finished_at IS NOT NULL", [one, days]);
    await age(young, 29);
    await world.asSuperuser("UPDATE debate_deletion.request SET asked_at=asked_at-interval '40 days' WHERE run_id=$1", [busy]);
    await notes.retire(500);
    expect(await kept()).toEqual([run, busy, young].sort());
    await age(run, 31);
    expect(await notes.retire(500)).toBe(1);
    expect(await kept()).toEqual([busy, young].sort());
    expect((await world.database.pool.query("SELECT 1 FROM debate_deletion.member WHERE run_id=ANY($1::uuid[])", [[run, dig]])).rows).toEqual([]);
    // What tells that they are gone does not hang on the note.
    for (const one of [run, dig]) expect(await runIsLeaving(world.pools.runtime, one)).toBe(true);
    expect(await world.press(ana, run)).toBe("ERASED");
    // One that ended because its debate was public goes as well, but not while a run of it that was marked is still to be erased.
    const went = await world.debate("Went public a month ago", ana), left = await world.debate("Its marked part", ana);
    await world.asSuperuser("INSERT INTO debate_deletion.request (run_id,owner_ref,user_id,session_id,grant_id,asked_at,next_try_at,last_code,closed_at) SELECT $1,owner_ref,user_id,session_id,grant_id,now()-interval '31 days',now(),'WENT_PUBLIC',now()-interval '31 days' FROM debate_deletion.request WHERE run_id=$2", [went, young]);
    await world.asSuperuser("INSERT INTO debate_deletion.member (run_id,request_run_id,own) VALUES ($1,$2,false)", [left, went]);
    expect(await notes.retire(500)).toBe(0);
    await world.asSuperuser("DELETE FROM debate_deletion.member WHERE run_id=$1", [left]);
    expect(await notes.retire(500)).toBe(1);
    await expect(notes.retire(0)).rejects.toThrow("DEBATE_DELETION_LIMIT_INVALID");
    world.stuckKeys.delete(busy);
    await world.makeDue(busy);
    await world.coordinator().sweep(() => SOURCE);
    expect(await world.stateOf(busy)).toBe("ERASED");
  }, 120_000);

  it("a dig without its proof is erased with the debate, and that is written down", async () => {
    const run = await world.debate("A damaged dig", ana);
    const damaged = await world.dig(run, "The damaged dig", ana);
    await world.asSuperuser("DELETE FROM core.run_content_attestation_secret WHERE run_id=$1", [damaged]);
    expect(await world.press(ana, run)).toBe("KEPT");
    expect(await world.coordinator().pass(run, SOURCE)).toBe("DONE");
    expect((await world.database.pool.query("SELECT run_id FROM serve.private_run_erasure_tombstone WHERE run_id=ANY($1::uuid[])", [[run, damaged]])).rowCount).toBe(2);
    expect(await world.keys.exists(damaged)).toBe(false);
    expect((await world.database.pool.query("SELECT run_id FROM debate_deletion.member WHERE proof_missing AND request_run_id=$1", [run])).rows).toEqual([{ run_id: damaged }]);
  }, 120_000);

  it("a dig that was being made at the press is leaving at once and goes with the debate; one made of another debate of hers does not", async () => {
    const run = await world.debate("A dig a moment late", ana);
    const other = await world.debate("Another debate", ana);
    const late = await world.debate("The late dig", ana, true);
    expect(await world.press(ana, run)).toBe("KEPT");
    expect(await runIsLeaving(world.pools.runtime, late)).toBe(false);
    await world.asSuperuser("INSERT INTO identity.dig_link (child_run_id,owner_ref,parent_run_id,places,mode) VALUES ($1,$2,$3,'{}','quick')", [late, ana.ownerRef, run]);
    await world.asSuperuser("INSERT INTO identity.dig_link (child_run_id,owner_ref,parent_run_id,places,mode) VALUES ($1,$2,$3,'{}','quick')", [other, ana.ownerRef, run]);
    expect(await runIsLeaving(world.pools.runtime, late)).toBe(true);
    expect(await runIsLeaving(world.pools.runtime, other)).toBe(false);
    expect(await world.coordinator().pass(run, SOURCE)).toBe("DONE");
    expect(await states([run, late, other])).toEqual(["ERASED", "ERASED", "LIVE"]);
  }, 120_000);

  it("a finished request is looked at once more, then closed", async () => {
    const run = await world.debate("Looked at once more", ana);
    expect(await world.press(ana, run)).toBe("KEPT");
    expect(await world.coordinator().pass(run, SOURCE)).toBe("DONE");
    const closed = async () => (await world.database.pool.query("SELECT closed_at IS NOT NULL AS closed FROM debate_deletion.request WHERE run_id=$1", [run])).rows[0]!.closed;
    await world.repository().advance(run);
    expect(await closed()).toBe(false);
    await world.asSuperuser("UPDATE debate_deletion.request SET finished_at=now()-interval '10 minutes' WHERE run_id=$1", [run]);
    await world.repository().advance(run);
    expect(await closed()).toBe(true);
    expect(await world.repository().due(100)).not.toContain(run);
    expect(await world.repository().advance(run)).toMatchObject({ state: "DONE" });
  }, 120_000);
});

describe("what an open page is told", () => {
  it("the list and the debate change at the press, when nobody can read it any more, and when it is gone; nothing for an account that asked for nothing", async () => {
    const mara = await world.person("mara");
    const run = await world.debate("Should the library open on Sundays?", mara);
    const marks = async (who: Person) => [
      (await world.database.pool.query("SELECT mark FROM debate_deletion.live_list_marks(ARRAY[$1]::uuid[])", [who.ownerRef])).rows[0]?.mark,
      (await world.database.pool.query("SELECT mark FROM debate_deletion.live_debate_marks(ARRAY[$1]::uuid[],ARRAY[$2]::uuid[])", [who.ownerRef, run])).rows[0]?.mark];
    expect(await marks(mara)).toEqual([undefined, undefined]);
    const free = await world.holdContent(run);
    world.stuckKeys.add(run);
    expect(await world.press(mara, run)).toBe("KEPT");
    const seen = [await marks(mara)];
    await free();
    expect(await world.coordinator().pass(run, SOURCE)).toBe("MARKED");
    seen.push(await marks(mara));
    world.stuckKeys.delete(run);
    expect(await world.coordinator().pass(run, SOURCE)).toBe("DONE");
    seen.push(await marks(mara));
    expect(seen.map(([, debate]) => debate)).toEqual(["MARKING", "MARKED", "DONE"]);
    expect(new Set(seen.map(([list]) => list)).size).toBe(3);
    expect((await marks(await world.person("nobody-deleting")))).toEqual([undefined, undefined]);
  }, 120_000);
});

describe("a question kept for later", () => {
  it("its Delete is kept at the press, goes when its moment comes, and Undo takes it back only before that", async () => {
    const passes = new PostgresDeletionPassRepository(world.pools.system);
    const [first, second] = [await keep(ana), await keep(ana)];
    expect(await own(ana, (mine) => mine.askQuestion(ana.ownerRef, first, 60_000))).toBe("ASKED");
    expect(await own(ana, (mine) => mine.askQuestion(ana.ownerRef, second, 0))).toBe("ASKED");
    expect([...await own(ana, (mine) => mine.leavingQuestions(ana.ownerRef))].sort()).toEqual([first, second].sort());
    expect(await passes.takeQuestions(10)).toEqual([{ savedQuestionId: second, ownerRef: ana.ownerRef }]);
    expect(await passes.takeQuestions(10)).toEqual([]);
    expect(await own(ana, (mine) => mine.keepQuestion(ana.ownerRef, first))).toBe("KEPT");
    expect(await own(ana, (mine) => mine.keepQuestion(ana.ownerRef, second))).toBe("GONE");
    expect(await own(ana, (mine) => mine.leavingQuestions(ana.ownerRef))).toEqual([second]);
    // Another account's press and Undo touch nothing.
    expect(await own(ion, (mine) => mine.askQuestion(ion.ownerRef, first, 0))).toBe("GONE");
    expect(await own(ion, (mine) => mine.askQuestion(ana.ownerRef, first, 0))).toBe("GONE");
    expect(await own(ion, (mine) => mine.keepQuestion(ana.ownerRef, second))).toBe("GONE");
    expect(await own(ana, (mine) => mine.askQuestion(ana.ownerRef, randomUUID(), 0))).toBe("GONE");
  }, 120_000);
});

describe("the person's data export", () => {
  it("lists each Delete the person asked for, how far it got and no more, behind the export's own lease", async () => {
    const mira = await world.person("mira"), nils = await world.person("nils");
    const done = await world.debate("Should the square be paved?", mira), busy = await world.debate("Should the square have trees?", mira);
    expect(await world.press(mira, done)).toBe("KEPT");
    expect(await world.coordinator().pass(done, SOURCE)).toBe("DONE");
    const free = await world.holdContent(busy);
    expect(await world.press(mira, busy)).toBe("KEPT");
    const leased = async (who: Person) => {
      const exportId = randomUUID(), lease = randomUUID();
      await world.asSuperuser(`INSERT INTO identity.data_export(export_id,user_id,session_id,locale,status,requested_at,attempts,lease_owner,lease_until)
        VALUES ($1,$2,$3,'en','PREPARING',clock_timestamp(),1,$4,clock_timestamp()+interval '1 minute')`, [exportId, who.userId, who.sessionId, lease]);
      return [exportId, lease] as const;
    };
    const read = async (exportId: string, lease: string) =>
      (await world.pools.dataExport.query<{ list: Record<string, unknown>[] }>("SELECT debate_deletion.read_data_export($1,$2) AS list", [exportId, lease])).rows[0]!.list;
    const mine = await leased(mira);
    expect(await read(...mine)).toEqual([
      { run_id: done, asked_at: expect.any(String), state: "DONE", finished_at: expect.any(String) },
      { run_id: busy, asked_at: expect.any(String), state: "MARKING", finished_at: null }]);
    expect(await read(...await leased(nils))).toEqual([]);
    // The note is taken away after its 30 days; the erasure's own record still tells of the Delete, once and with its time.
    const [first] = await read(...mine);
    await world.asSuperuser("UPDATE debate_deletion.request SET asked_at=asked_at-interval '31 days',finished_at=finished_at-interval '31 days',closed_at=now()-interval '31 days' WHERE run_id=$1", [done]);
    expect(await new PostgresDeletionPassRepository(world.pools.system).retire(500)).toBe(1);
    const [later, second, ...rest] = await read(...mine);
    expect([later, second?.run_id, rest]).toEqual([{ run_id: done, asked_at: first!.asked_at, state: "DONE", finished_at: expect.any(String) }, busy, []]);
    await expect(read(mine[0], randomUUID())).rejects.toThrow();
    await expect(world.pools.runtime.query("SELECT debate_deletion.read_data_export($1,$2)", [...mine])).rejects.toThrow(/permission denied/u);
    await free();
  }, 120_000);
});

describe("who may call what", () => {
  const CALLER: Readonly<Record<string, string>> = {
    press: "debateai_erasure_runtime", advance: "debateai_erasure_runtime", due: "debateai_erasure_runtime", is_leaving: "debateai_runtime",
    publish_may_go_on: "debateai_runtime", read_own: "debateai_billing_runtime", leaving_of: "debateai_billing_runtime", ask_question: "debateai_billing_runtime",
    keep_question: "debateai_billing_runtime", leaving_questions: "debateai_billing_runtime", overdue: "debateai_rls_all_accounts", retire: "debateai_rls_all_accounts",
    take_questions: "debateai_rls_all_accounts", live_list_marks: "debateai_rls_all_accounts", live_debate_marks: "debateai_rls_all_accounts",
    read_data_export: "debateai_data_export_worker"
  };
  it("each function only its own login, no table anyone, and the eight helpers nobody", async () => {
    const rows = (await world.database.pool.query<{ name: string; callers: string[] }>(`SELECT p.proname AS name,
        ARRAY(SELECT pg_get_userbyid(a.grantee) FROM aclexplode(p.proacl) AS a WHERE a.grantee<>p.proowner AND a.grantee<>0 ORDER BY 1)::text[] AS callers
      FROM pg_proc p WHERE p.pronamespace='debate_deletion'::regnamespace ORDER BY 1`)).rows;
    expect(rows).toHaveLength(24);
    for (const row of rows) expect(row.callers, row.name).toEqual(CALLER[row.name] === undefined ? [] : [CALLER[row.name]]);
    await expect(world.pools.runtime.query("SELECT * FROM debate_deletion.request")).rejects.toThrow(/permission denied/u);
  }, 60_000);
  it("the step applied again changes nothing", async () => {
    const sql = await readFile(new URL("../../migrations/0295_debate_deletion_request.sql", import.meta.url), "utf8");
    const digest = async () => (await world.database.pool.query("SELECT string_agg(md5(pg_get_functiondef(p.oid))||coalesce(p.proacl::text,''),',' ORDER BY p.oid::regprocedure::text) AS d FROM pg_proc p WHERE p.pronamespace='debate_deletion'::regnamespace")).rows[0]!.d;
    const before = await digest();
    await world.inTransaction((client) => client.query(sql));
    expect(await digest()).toBe(before);
  }, 60_000);
});
