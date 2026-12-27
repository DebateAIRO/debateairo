// tests/integration/debate-deletion-protections-0295.test.ts
// What a person's kept Delete (0295) must never do: leave a dig half deleted when its debate goes by another road (the end-of-debate check,
// the release before's own Delete, a debate that went public), keep an account from closing, refuse a press because somebody holds the
// debate, or take a run that is not the person's own private one.
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AccountErasureCoordinator, DebateDeletionCoordinator, PostgresAccountErasureRepository, PostgresDeletionPassRepository,
  PostgresOwnDeletionsRepository, PostgresSynthesisCheckErasureRepository, runIsLeaving, RunWaitRepository, SynthesisCheckErasureCoordinator
} from "@debateai/db";
import { hashToken } from "@debateai/crypto";
import { PostgresDebateDeletionApplication } from "../../apps/api/src/debate-deletion.js";
import { DeletionWorld, SOURCE, type Person } from "../support/debate-deletion-world.js";
import { inAccountRequest } from "../support/rls-logins.js";

let world: DeletionWorld;
beforeAll(async () => { world = await DeletionWorld.start(import.meta.url); }, 600_000);
afterAll(async () => { await world?.stop(); });

const states = async (runs: readonly string[]): Promise<readonly string[]> => {
  const read: string[] = [];
  for (const run of runs) read.push(await world.stateOf(run));
  return read;
};
const own = <T>(who: Person, use: (repository: PostgresOwnDeletionsRepository) => Promise<T>): Promise<T> =>
  inAccountRequest(who.identity.rawSessionToken, () => use(new PostgresOwnDeletionsRepository(world.pools.runtime)));
const request = async (run: string) => (await world.database.pool.query<{ code: string | null; finished: boolean; closed: boolean }>(
  "SELECT last_code AS code, finished_at IS NOT NULL AS finished, closed_at IS NOT NULL AS closed FROM debate_deletion.request WHERE run_id=$1", [run])).rows[0];
/** The one request of a debate: the confirmation it was made under, and the runs that go with it. */
const requestOf = async (run: string) => (await world.database.pool.query<{ requests: number; under: string; members: readonly string[] }>(
  `SELECT count(*)::int AS requests, min(step_grant.token_hash) AS under,
     (SELECT array_agg(mine.run_id::text ORDER BY mine.run_id::text) FROM debate_deletion.member AS mine WHERE mine.request_run_id=$1) AS members
   FROM debate_deletion.request AS request JOIN identity.step_up_grant AS step_grant ON step_grant.step_up_grant_id=request.grant_id WHERE request.run_id=$1`, [run])).rows[0];
/** What could still be worked on or was paid for these runs. */
const workOrCost = async (runs: readonly string[]) => (await world.database.pool.query<{ jobs: number; costs: number }>(
  `SELECT (SELECT count(*)::int FROM core.work_item WHERE run_id=ANY($1::uuid[]) AND state IN ('READY','CLAIMED')) AS jobs,
     (SELECT count(*)::int FROM ledger.model_spend WHERE run_id=ANY($1::uuid[])) AS costs`, [runs])).rows[0];
const check = () => new SynthesisCheckErasureCoordinator(new PostgresSynthesisCheckErasureRepository(world.erasurePool), world.keyStore(), undefined, (line) => { world.journal.push(line); });
const askRemoval = (run: string) => world.asSuperuser("INSERT INTO serve.synthesis_check_removal_request(request_id,result_id,run_id) VALUES($1,$2,$3)", [randomUUID(), randomUUID(), run]);
async function visibility(run: string, state: "PUBLISHED" | "PRIVATE"): Promise<void> {
  await world.asSuperuser(`INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
    VALUES ($1,$2,$3,$4,$5,2,$6,now(),ledger.allocate_sequence())`,
  [randomUUID(), run, randomUUID(), state, randomUUID(), state === "PUBLISHED" ? "PUBLIC_INDEXED_V1" : "COPIES_MAY_PERSIST_V1"]);
}
/** The account's own closing, its seven days gone by: the outcome of each try until it is done, and whether the person is still there. */
async function closeAccount(who: Person): Promise<Readonly<{ last: string; person: boolean }>> {
  const hasher = { hashIp: async () => `argon2id-audit:v1:${"1".repeat(64)}`, hashUserAgent: async () => `argon2id-audit:v1:${"2".repeat(64)}` };
  const repository = new PostgresAccountErasureRepository(world.erasurePool, hasher as unknown as ConstructorParameters<typeof PostgresAccountErasureRepository>[1]);
  const hash = hashToken("step-up-grant", randomBytes(32).toString("base64url"));
  await world.asSuperuser(`INSERT INTO identity.channel_binding(channel_binding_id,user_id,channel_type,address_ciphertext,state,created_at,verified_at)
    VALUES ($1,$2,'email','{}'::jsonb,'verified',clock_timestamp(),clock_timestamp())`, [randomUUID(), who.userId]);
  await world.database.pool.query(`INSERT INTO identity.step_up_grant(step_up_grant_id,token_hash,session_id,user_id,action,target_run_id,target_account_id,issued_at,expires_at,consumed_at)
    VALUES ($1,$2,$3,$4,'DELETE_ACCOUNT',NULL,$4,clock_timestamp()-interval '1 second',clock_timestamp()+interval '10 minutes',NULL)`, [randomUUID(), hash, who.sessionId, who.userId]);
  const scheduled = await repository.schedule({ userId: who.userId, ownerRef: who.ownerRef, sessionId: who.sessionId, grantTokenHash: hash } as Parameters<typeof repository.schedule>[0]);
  await world.asSuperuser("UPDATE identity.account_erasure_request SET requested_at=requested_at-interval '604800 seconds',execute_at=execute_at-interval '604800 seconds' WHERE user_id=$1 AND prepared_at IS NULL", [who.userId]);
  const nothingSaved = { shredOwnerForErasure: async () => ({}), liveOwnerKeyCount: async () => 0 } as unknown as ConstructorParameters<typeof AccountErasureCoordinator>[4];
  const closing = new AccountErasureCoordinator(repository, world.users, world.keyStore(), undefined, nothingSaved);
  let last = "";
  for (let tries = 0; tries < 5 && last !== "CLEANED"; tries += 1) {
    last = await closing.execute(scheduled!.erasureId, SOURCE);
    for (const claim of await repository.claimNotifications()) await repository.acknowledgeNotification(claim.messageId, claim.claimToken);
  }
  return { last, person: (await world.database.pool.query(`SELECT 1 FROM identity."user" WHERE user_id=$1`, [who.userId])).rowCount === 1 };
}
/** What the site's own timers do, a few times over. */
async function letTheSiteWork(run: string): Promise<void> {
  for (let look = 0; look < 3; look += 1) {
    await world.makeDue(run);
    await world.coordinator().sweep(() => SOURCE);
    await check().reconcile(100);
    await world.erasure().reconcile(SOURCE);
  }
}

describe("a debate still in use, with a dig that is free", () => {
  it("the dig stays whole until its debate is marked, then both go; the request says what is in use, not that the dig waits", async () => {
    const ana = await world.person("order");
    const run = await world.debate("Still being read", ana), dig = await world.dig(run, "A free dig", ana), deeper = await world.dig(dig, "A dig of it", ana);
    const free = await world.holdContent(run);
    expect(await world.press(ana, run)).toBe("KEPT");
    expect(await world.repository().advance(run)).toEqual({ state: "MARKING", marked: [], code: "BUSY" });
    expect(await states([run, dig, deeper])).toEqual(["LEAVING", "LEAVING", "LEAVING"]);
    await free();
    expect(await world.coordinator().pass(run, SOURCE)).toBe("DONE");
    expect(await states([run, dig, deeper])).toEqual(["ERASED", "ERASED", "ERASED"]);
  }, 120_000);

  it("the end-of-debate check deletes the debate while the Delete waits: everything goes, and the person can close their account", async () => {
    const ana = await world.person("by-check");
    const run = await world.debate("Something the check removes", ana), dig = await world.dig(run, "Its free dig", ana);
    const free = await world.holdContent(run);
    expect(await world.press(ana, run)).toBe("KEPT");
    await world.coordinator().pass(run, SOURCE);
    expect(await world.stateOf(dig)).toBe("LEAVING");
    await askRemoval(run);
    await free();
    await check().reconcile(100);
    await letTheSiteWork(run);
    expect(await states([run, dig])).toEqual(["ERASED", "ERASED"]);
    expect(await request(run)).toMatchObject({ code: null, finished: true });
    // The check's own deletion leaves no record of a person's Delete: with the note gone too, both are still told as gone.
    await world.asSuperuser("UPDATE debate_deletion.request SET asked_at=asked_at-interval '31 days',finished_at=finished_at-interval '31 days',closed_at=now()-interval '31 days' WHERE run_id=$1", [run]);
    expect(await new PostgresDeletionPassRepository(world.pools.system).retire(500)).toBe(1);
    for (const one of [run, dig]) expect(await runIsLeaving(world.pools.runtime, one)).toBe(true);
    expect(await closeAccount(ana)).toEqual({ last: "CLEANED", person: false });
  }, 180_000);

  it("the check took the debate alone, as it does for one that was public once: its digs go under the check's own record", async () => {
    const ana = await world.person("check-alone");
    const run = await world.debate("Taken alone", ana), dig = await world.dig(run, "Left behind by the check", ana);
    const free = await world.holdContent(run);
    expect(await world.press(ana, run)).toBe("KEPT");
    await askRemoval(run);
    await free();
    // 0126's own prepare, which marks the debate and no dig.
    expect((await world.erasurePool.query("SELECT outcome FROM core.prepare_synthesis_check_erasures(10)")).rows).toEqual([{ outcome: "PREPARED" }]);
    expect(await states([run, dig])).toEqual(["MARKED", "LEAVING"]);
    // The kept Delete marks the dig and hands neither of them to the person's own finish, which could not end them.
    expect(await world.repository().advance(run)).toMatchObject({ state: "MARKED", marked: [] });
    expect(await world.stateOf(dig)).toBe("MARKED");
    const reasons = (await world.database.pool.query("SELECT reason FROM identity.synthesis_check_erasure_binding WHERE run_id=ANY($1::uuid[])", [[run, dig]])).rows;
    expect(reasons).toEqual([{ reason: "SYNTHESIS_CHECK" }, { reason: "SYNTHESIS_CHECK" }]);
    await letTheSiteWork(run);
    expect(await states([run, dig])).toEqual(["ERASED", "ERASED"]);
    expect(await request(run)).toMatchObject({ finished: true });
    expect(await closeAccount(ana)).toEqual({ last: "CLEANED", person: false });
  }, 180_000);

  it("the release before deletes the debate while the Delete waits: a dig that turns up later goes under that Delete's confirmation, and the account closes", async () => {
    const ana = await world.person("by-old");
    const run = await world.debate("Deleted twice", ana), dig = await world.dig(run, "Its free dig", ana);
    const late = await world.debate("A dig a moment late", ana, true);
    const free = await world.holdContent(run);
    expect(await world.press(ana, run)).toBe("KEPT");
    await world.coordinator().pass(run, SOURCE);
    await free();
    const again = await world.confirmation(ana, run);
    // The way the release before deletes one: 0248's prepare, 0247's finish, all runs in one transaction.
    expect(await world.erasure().execute({ ...world.pressed(ana, run, again.hash), source: SOURCE })).toBe("CLEANED");
    expect(await states([run, dig])).toEqual(["ERASED", "ERASED"]);
    await world.asSuperuser("INSERT INTO identity.dig_link (child_run_id,owner_ref,parent_run_id,places,mode) VALUES ($1,$2,$3,'{}','quick')", [late, ana.ownerRef, run]);
    await letTheSiteWork(run);
    expect(await world.stateOf(late)).toBe("ERASED");
    const grants = (await world.database.pool.query("SELECT DISTINCT grant_id FROM identity.private_erasure_audit_binding WHERE run_id=ANY($1::uuid[])", [[run, dig, late]])).rows;
    expect(grants).toHaveLength(1);
    expect(await request(run)).toMatchObject({ code: null, finished: true });
    expect(await closeAccount(ana)).toEqual({ last: "CLEANED", person: false });
  }, 180_000);

  it("it went public after part of it was marked: that part is finished and said as deleted, the rest stays, and it can be deleted later", async () => {
    const ana = await world.person("half-public");
    const first = await world.waiting("Made again by an upload", ana), run = await world.readmit(first, "Made again by an upload", ana);
    const dig = await world.dig(first, "A dig of its first run", ana), busy = await world.dig(run, "A dig in use", ana);
    const [free, freeDig] = [await world.holdContent(run), await world.holdContent(busy)];
    expect(await world.press(ana, run)).toBe("KEPT");
    expect(await states([first, dig, run, busy])).toEqual(["MARKED", "MARKED", "LEAVING", "LEAVING"]);
    await visibility(run, "PUBLISHED");
    await Promise.all([free(), freeDig()]);
    expect(await world.repository().advance(run)).toMatchObject({ state: "WENT_PUBLIC" });
    // Nothing of it that was whole is leaving any more, though it was made from a run that is.
    const leaving: boolean[] = [];
    for (const one of [first, dig, run, busy]) leaving.push(await runIsLeaving(world.pools.runtime, one));
    expect(leaving).toEqual([true, true, false, false]);
    expect(await own(ana, (mine) => mine.read(ana.ownerRef, dig))).toMatchObject({ state: "MARKED" });
    await world.erasure().reconcile(SOURCE);
    expect(await states([first, dig, run, busy])).toEqual(["ERASED", "ERASED", "LIVE", "LIVE"]);
    expect(await own(ana, (mine) => mine.read(ana.ownerRef, dig))).toMatchObject({ state: "DONE" });
    expect(await own(ana, (mine) => mine.read(ana.ownerRef, run))).toMatchObject({ state: "WENT_PUBLIC" });
    expect([...await own(ana, (mine) => mine.leavingRuns(ana.ownerRef))].sort()).toEqual([first, dig].sort());
    // Private again one day: her next Delete is a new one, under its own confirmation.
    await visibility(run, "PRIVATE");
    expect(await world.press(ana, run)).toBe("KEPT");
    expect(await world.coordinator().pass(run, SOURCE)).toBe("DONE");
    expect(await states([run, busy])).toEqual(["ERASED", "ERASED"]);
    expect(await own(ana, (mine) => mine.read(ana.ownerRef, run))).toMatchObject({ state: "DONE" });
  }, 180_000);
});

describe("somebody holds the debate at the press", () => {
  const PERSON_LOCK = "SELECT pg_advisory_xact_lock(hashtextextended('debateai.cost_envelope.person:' || $1::text, 0))";
  const pressOnce = async (who: Person, run: string) => {
    const grant = await world.confirmation(who, run);
    return { said: await world.repository().press(world.pressed(who, run, grant.hash), 200), used: await world.used(grant.hash) };
  };

  it("a start being decided, or an open write to the debate: the Delete is kept all the same, and the passes do the rest", async () => {
    const ana = await world.person("held");
    for (const [name, sql, value] of [["start", PERSON_LOCK, "owner"], ["write", "SELECT 1 FROM core.run WHERE run_id=$1 FOR UPDATE", "run"]] as const) {
      const run = await world.debate(`Held by a ${name}`, ana), dig = await world.dig(run, "Its dig", ana);
      await world.job(run, "CLAIMED");
      await world.inTransaction(async (holder) => {
        await holder.query(sql, [value === "owner" ? ana.ownerRef : run]);
        expect(await pressOnce(ana, run), name).toEqual({ said: "KEPT", used: true });
        expect(await own(ana, (mine) => mine.leavingRuns(ana.ownerRef)), name).toEqual(expect.arrayContaining([run, dig]));
        expect(await own(ana, (mine) => mine.read(ana.ownerRef, run)), name).toMatchObject({ state: "MARKING" });
        // Pressed again, from any device, while it is still held.
        expect(await pressOnce(ana, run), name).toEqual({ said: "LEAVING", used: false });
      });
      expect(await world.coordinator().pass(run, SOURCE), name).toBe("DONE");
      expect(await world.jobs(run), name).toEqual(["FAILED:PRIVATE_CONTENT_ERASED"]);
      expect(await states([run, dig]), name).toEqual(["ERASED", "ERASED"]);
    }
  }, 180_000);

  it("a waiting debate whose text somebody reads leaves the line for every start at once, and is marked when it comes free", async () => {
    const ana = await world.person("in-line");
    const line = new RunWaitRepository(world.pools.runtime);
    for (const held of ["read", "decided"] as const) {
      const run = await world.waiting(`Waits while it is ${held}`, ana);
      const may = () => inAccountRequest(ana.identity.rawSessionToken, () => line.isWaiting(world.pools.roomDecision, run));
      expect(await may(), held).toBe(true);
      const free = held === "read" ? await world.holdContent(run) : async () => undefined;
      await world.inTransaction(async (holder) => {
        if (held === "decided") await holder.query(PERSON_LOCK, [ana.ownerRef]);
        expect(await pressOnce(ana, run), held).toEqual({ said: "KEPT", used: true });
      });
      expect(await world.stateOf(run), held).toBe("LEAVING");
      expect(await may(), held).toBe(false);
      await free();
      expect(await world.coordinator().pass(run, SOURCE), held).toBe("DONE");
      expect(await world.jobs(run), held).toEqual([]);
    }
  }, 180_000);

  it("two presses at once while it is held: one is kept, one confirmation used", async () => {
    const ana = await world.person("two-held"), run = await world.debate("Held, on two phones", ana);
    await world.inTransaction(async (holder) => {
      await holder.query("SELECT 1 FROM core.run WHERE run_id=$1 FOR UPDATE", [run]);
      const both = await Promise.all([pressOnce(ana, run), pressOnce(ana, run)]);
      expect(both.map((one) => one.said).sort()).toEqual(["KEPT", "LEAVING"]);
      expect(both.filter((one) => one.used)).toHaveLength(1);
    });
  }, 120_000);

  it("a press that was kept without the debate's locks, while another waits for its turn: the other is told that it is leaving", async () => {
    const waitsFor = async (lock: string) => {
      for (let look = 0; look < 400; look += 1) {
        if ((await world.database.pool.query(`SELECT 1 FROM pg_locks WHERE locktype='advisory' AND NOT granted
          AND ((classid::bigint << 32) | objid::bigint) = hashtextextended($1, 0)`, [lock])).rowCount !== 0) return;
        await new Promise((resolve) => { setTimeout(resolve, 10); });
      }
      throw new Error(`NOBODY_WAITS ${lock}`);
    };
    for (const kind of ["two devices", "two devices, on a debate an earlier Delete had found public", "one press sent twice"] as const) {
      const ana = await world.person("late"), run = await world.debate("Kept without its locks", ana), dig = await world.dig(run, "Its dig", ana);
      if (kind === "two devices, on a debate an earlier Delete had found public") {
        const free = await world.holdContent(run);
        expect(await world.press(ana, run)).toBe("KEPT");
        await visibility(run, "PUBLISHED");
        await free();
        expect(await world.coordinator().pass(run, SOURCE)).toBe("WENT_PUBLIC");
        await visibility(run, "PRIVATE");
      }
      for (const one of [run, dig]) await world.job(one, "READY");
      const first = await world.confirmation(ana, run), second = kind === "one press sent twice" ? first : await world.confirmation(ana, run);
      let said: readonly unknown[] = [];
      const [start, digs] = [await world.database.pool.connect(), await world.database.pool.connect()];
      try {
        await start.query("BEGIN");
        await start.query(PERSON_LOCK, [ana.ownerRef]);
        await digs.query("BEGIN");
        await digs.query("SELECT pg_advisory_xact_lock(hashtextextended('identity:dig-model:' || $1::text, 0))", [run]);
        // The first press gives up its turn behind the start, is kept without it, and has then to wait for the dig's writer.
        const one = world.coordinator().press(world.pressed(ana, run, first.hash));
        await waitsFor(`identity:dig-model:${run}`);
        // The second gets its turn, finds nothing written down yet, and waits for the first.
        const two = world.coordinator().press(world.pressed(ana, run, second.hash)).catch((error: unknown) => error);
        await start.query("COMMIT");
        await waitsFor(`identity:page-memory:${run}`);
        await digs.query("COMMIT");
        said = [await one, await two];
      } finally {
        for (const client of [start, digs]) { await client.query("ROLLBACK"); client.release(); }
      }
      // One press is kept and uses its confirmation, the other is told that the debate is leaving and uses none. Which of the two is kept is
      // the first, unless this test itself was held up for longer than a press waits: then the first gives up and asks again behind the second.
      expect([...said].sort(), kind).toEqual(["KEPT", "LEAVING"]);
      const kept = said[0] === "KEPT" ? first : second, told = said[0] === "KEPT" ? second : first;
      expect([await world.used(kept.hash), await world.used(told.hash)], kind).toEqual([true, first === second]);
      expect(await requestOf(run), kind).toEqual({ requests: 1, under: kept.hash, members: [run, dig].sort() });
      expect(await world.coordinator().pass(run, SOURCE)).toBe("DONE");
      expect(await states([run, dig])).toEqual(["ERASED", "ERASED"]);
      expect(await workOrCost([run, dig]), kind).toEqual({ jobs: 0, costs: 0 });
    }
  }, 180_000);

  it("the same answers without those locks: a public debate, a dig alone, somebody else's and a used, foreign or ended confirmation keep nothing", async () => {
    const [ana, ion] = [await world.person("held-rules"), await world.person("held-other")];
    const run = await world.debate("A debate", ana), dig = await world.dig(run, "Its dig", ana), open = await world.debate("Went public", ana), other = await world.debate("Another", ana);
    await visibility(open, "PUBLISHED");
    await world.inTransaction(async (holder) => {
      await holder.query(PERSON_LOCK, [ana.ownerRef]);
      expect(await pressOnce(ana, open)).toEqual({ said: "PUBLISHED", used: false });
      expect(await pressOnce(ana, dig)).toEqual({ said: "DIG_NOT_DELETABLE", used: false });
      expect(await pressOnce(ion, run)).toEqual({ said: "NOT_FOUND", used: false });
      const forOther = await world.confirmation(ana, other);
      expect(await world.repository().press(world.pressed(ana, run, forOther.hash), 200)).toBe("NOT_FOUND");
      const hers = await world.confirmation(ana, run);
      // Her sign-in ends between the press's first look and its last: the account's own rows are read again.
      await world.asSuperuser("UPDATE identity.session SET revoked_at=now() WHERE session_id=$1", [ana.sessionId]);
      const kept = await world.erasurePool.query("SELECT 1").then(() => world.database.pool.query(
        "SELECT debate_deletion.keep_for_the_passes($1,$2,$3,$4,$5) AS said", [run, ana.userId, ana.ownerRef, ana.sessionId, hers.hash]));
      expect(kept.rows).toEqual([{ said: "NOT_FOUND" }]);
      await world.asSuperuser("UPDATE identity.session SET revoked_at=NULL WHERE session_id=$1", [ana.sessionId]);
      await world.asSuperuser("UPDATE identity.step_up_grant SET consumed_at=now() WHERE token_hash=$1", [hers.hash]);
      expect(await world.repository().press(world.pressed(ana, run, hers.hash), 200)).toBe("NOT_FOUND");
    });
    expect(await states([run, dig, open, other])).toEqual(["LIVE", "LIVE", "LIVE", "LIVE"]);
    expect((await world.database.pool.query("SELECT 1 FROM debate_deletion.request WHERE owner_ref=$1", [ana.ownerRef])).rowCount).toBe(0);
  }, 120_000);

  it("not even the confirmation's own row is free: not kept, not used, and kept at the next try", async () => {
    const ana = await world.person("grant-held"), run = await world.debate("The confirmation is held", ana);
    const grant = await world.confirmation(ana, run);
    await world.inTransaction(async (holder) => {
      await holder.query("SELECT 1 FROM identity.step_up_grant WHERE token_hash=$1 FOR UPDATE", [grant.hash]);
      expect(await world.repository().press(world.pressed(ana, run, grant.hash), 200)).toBe("BUSY");
    });
    expect([await world.used(grant.hash), await world.stateOf(run)]).toEqual([false, "LIVE"]);
    expect(await world.repository().press(world.pressed(ana, run, grant.hash), 200)).toBe("KEPT");
  }, 120_000);
});

describe("one part that cannot go", () => {
  it("a dig whose marking fails, whatever the reason: the press is kept, everything else goes, and it goes when it can", async () => {
    const ana = await world.person("damaged"), run = await world.debate("One bad dig", ana);
    const bad = await world.dig(run, "The bad dig", ana), fine = await world.dig(run, "The fine dig", ana);
    await world.database.pool.query(`CREATE FUNCTION public.refuse_the_bad_dig() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN
      IF OLD.run_id='${bad}' THEN RAISE EXCEPTION 'made up'; END IF; RETURN OLD; END $f$`);
    await world.database.pool.query("CREATE TRIGGER refuse_the_bad_dig BEFORE DELETE ON core.run_content_attestation_secret FOR EACH ROW EXECUTE FUNCTION public.refuse_the_bad_dig()");
    try {
      expect(await world.press(ana, run)).toBe("KEPT");
      expect(await world.coordinator().pass(run, SOURCE)).toBe("MARKING");
      expect(await states([run, fine, bad])).toEqual(["ERASED", "ERASED", "LEAVING"]);
      expect(await request(run)).toMatchObject({ code: "SQLSTATE_P0001", finished: false });
    } finally { await world.database.pool.query("DROP TRIGGER refuse_the_bad_dig ON core.run_content_attestation_secret; DROP FUNCTION public.refuse_the_bad_dig()"); }
    expect(await world.coordinator().pass(run, SOURCE)).toBe("DONE");
    expect(await world.stateOf(bad)).toBe("ERASED");
  }, 120_000);

  it("a request whose pass fails holds no other one back", async () => {
    const passed: string[] = [], said: string[] = [];
    const repository = { press: async () => "KEPT" as const, due: async () => ["one", "two", "three"],
      advance: async (run: string) => { passed.push(run); if (run === "two") throw new Error("away"); return { state: "MARKING" as const, marked: [], code: "BUSY" }; } };
    await new DebateDeletionCoordinator(repository, { complete: async () => "CLEANED" }, (line) => { said.push(line); }).sweep(() => SOURCE);
    expect(passed).toEqual(["one", "two", "three"]);
    expect(said).toEqual(["[DEBATE_DELETION_PENDING]"]);
  });

  it("a dig still being made at the press keeps the request open, and is leaving before it is there", async () => {
    const ana = await world.person("carry-on"), run = await world.debate("Its dig is being made", ana), coming = randomUUID(), execution = randomUUID();
    await world.asSuperuser(`INSERT INTO identity.run_execution_binding SELECT (jsonb_populate_record(b, jsonb_build_object('run_id',$2::text,'execution_ref',$3::text,
      'carry_on_parent_run_id',$1::text,'carry_on_path_id','b1'))).* FROM identity.run_execution_binding AS b WHERE b.run_id=$1::uuid`, [run, coming, execution]);
    await world.asSuperuser(`INSERT INTO core.run_key_provision_intent (run_id,user_id,owner_ref,identity_session_id,execution_ref,requested_at,expires_at,carry_on_parent_run_id)
      VALUES ($1,$2,$3,$4,$5,now(),now()+interval '10 minutes',$6)`, [coming, ana.userId, ana.ownerRef, ana.sessionId, execution, run]);
    expect(await world.press(ana, run)).toBe("KEPT");
    expect(await runIsLeaving(world.pools.runtime, coming)).toBe(true);
    expect(await world.coordinator().pass(run, SOURCE)).toBe("MARKED");
    expect(await world.stateOf(run)).toBe("ERASED");
    expect(await world.repository().advance(run)).toMatchObject({ state: "MARKED", code: "DIG_BEING_MADE" });
    expect(await request(run)).toMatchObject({ finished: false });
    // Its making was given up: nothing is awaited any more.
    await world.asSuperuser("DELETE FROM core.run_key_provision_intent WHERE run_id=$1", [coming]);
    expect(await world.repository().advance(run)).toMatchObject({ state: "DONE", code: null });
  }, 120_000);
});

describe("what a Delete never takes", () => {
  it("a dig that was public once, has a public copy or was given to a public debate, and a dig of another account, stay whole; her private dig goes, its proof with it", async () => {
    const [ana, bob] = [await world.person("hers"), await world.person("his")];
    const run = await world.debate("The top debate", ana);
    const [once, copied, given, plain] = [await world.dig(run, "Public once", ana), await world.dig(run, "Has a public copy", ana), await world.dig(run, "Given to a public debate", ana), await world.dig(run, "Private", ana)];
    const his = await world.debate("Bob's own dig", bob, true);
    await world.asSuperuser("INSERT INTO identity.dig_link (child_run_id,owner_ref,parent_run_id,places,mode) VALUES ($1,$2,$3,'{}','quick')", [his, bob.ownerRef, run]);
    await visibility(once, "PUBLISHED");
    await visibility(once, "PRIVATE");
    const ref = randomUUID();
    await world.asSuperuser(`INSERT INTO serve.publication_snapshot (publication_ref,run_id,format_version,content_ciphertext,created_at) VALUES ($1,$2,1,$3::jsonb,now())`,
      [ref, copied, JSON.stringify({ v: 1, keyId: `publication-snapshot:${ref}:v1`, nonce: "AAAA", ct: "AAAA", tag: "AAAA" })]);
    await world.asSuperuser("INSERT INTO identity.public_contribution (dig_run_id,owner_ref,publication_ref,root_run_id,parent_run_id) VALUES ($1,$2,$3,$4,$4)", [given, ana.ownerRef, ref, randomUUID()]);
    const proof = async (one: string) => (await world.database.pool.query("SELECT 1 FROM core.run_content_attestation_secret WHERE run_id=$1", [one])).rowCount;
    expect(await proof(plain)).toBe(1);
    expect(await world.press(ana, run)).toBe("KEPT");
    expect([await proof(run), await proof(plain), await proof(once), await proof(his)]).toEqual([0, 0, 1, 1]);
    await letTheSiteWork(run);
    expect(await states([run, plain])).toEqual(["ERASED", "ERASED"]);
    expect((await world.database.pool.query("SELECT run_id FROM debate_deletion.member WHERE run_id=ANY($1::uuid[])", [[once, copied, given, his]])).rows).toEqual([]);
    for (const one of [once, copied, given, his]) {
      expect(await world.keys.exists(one)).toBe(true);
      expect((await world.database.pool.query("SELECT core.run_private_content_is_live($1) AS live", [one])).rows[0]).toEqual({ live: true });
    }
  }, 120_000);

  it("a confirmation used once, given for another act, or a sign-in that has ended, keeps nothing", async () => {
    const ana = await world.person("confirmations"), run = await world.debate("Kept", ana);
    const press = async (hash: string) => world.repository().press(world.pressed(ana, run, hash), 200);
    const used = await world.confirmation(ana, run), good = await world.confirmation(ana, run);
    await world.asSuperuser("UPDATE identity.step_up_grant SET consumed_at=now() WHERE token_hash=$1", [used.hash]);
    expect(await press(used.hash)).toBe("NOT_FOUND");
    await world.asSuperuser("UPDATE identity.step_up_grant SET action='PUBLISH' WHERE token_hash=$1", [good.hash]);
    expect(await press(good.hash)).toBe("NOT_FOUND");
    await world.asSuperuser("UPDATE identity.step_up_grant SET action='DELETE_PRIVATE_DEBATE' WHERE token_hash=$1", [good.hash]);
    await world.asSuperuser("UPDATE identity.session SET revoked_at=now() WHERE session_id=$1", [ana.sessionId]);
    expect(await press(good.hash)).toBe("NOT_FOUND");
    await world.asSuperuser("UPDATE identity.session SET revoked_at=NULL WHERE session_id=$1", [ana.sessionId]);
    expect(await world.stateOf(run)).toBe("LIVE");
    expect(await press(good.hash)).toBe("KEPT");
  }, 120_000);

  it("a debate that went public meanwhile is told as public, never as deleted", async () => {
    const ana = await world.person("told"), run = await world.debate("Public a moment before", ana);
    const free = await world.holdContent(run);
    const application = new PostgresDebateDeletionApplication({ press: async (asked) => {
      const kept = await world.coordinator().press(asked);
      await visibility(run, "PUBLISHED");
      await free();
      return kept;
    }, pass: (one, source) => world.coordinator().pass(one, source) }, new PostgresOwnDeletionsRepository(world.pools.runtime), world.pools.runtime);
    expect(await application.press({ runId: run, authenticated: ana.identity.authenticated, grantToken: (await world.confirmation(ana, run)).raw, source: SOURCE })).toBe("PUBLISHED");
    expect(await world.stateOf(run)).toBe("LIVE");
  }, 120_000);

  it("a kept question: a second press keeps the first one's moment, and one of an account that is closing is not taken", async () => {
    const ana = await world.person("question"), id = randomUUID();
    const sealed = JSON.stringify({ v: 1, keyId: `saved-question:${id}:v1`, nonce: "AAAA", ct: "AAAA", tag: "AAAA" });
    await world.asSuperuser("INSERT INTO identity.saved_question (saved_question_id,owner_ref,revision,title_ciphertext,content_ciphertext) VALUES ($1,$2,1,$3::jsonb,$3::jsonb)", [id, ana.ownerRef, sealed]);
    const moment = async () => (await world.database.pool.query("SELECT asked_at,goes_at FROM debate_deletion.question_request WHERE saved_question_id=$1", [id])).rows[0];
    expect(await own(ana, (mine) => mine.askQuestion(ana.ownerRef, id, 60_000))).toBe("ASKED");
    const first = await moment();
    expect(await own(ana, (mine) => mine.askQuestion(ana.ownerRef, id, 0))).toBe("ASKED");
    expect(await moment()).toEqual(first);
    await world.asSuperuser("UPDATE debate_deletion.question_request SET asked_at=now()-interval '1 minute',goes_at=now() WHERE saved_question_id=$1", [id]);
    await world.asSuperuser(`UPDATE identity."user" SET state='suspended' WHERE user_id=$1`, [ana.userId]);
    const passes = new PostgresDeletionPassRepository(world.pools.system);
    expect((await passes.takeQuestions(100)).map((one) => one.savedQuestionId)).not.toContain(id);
    await world.asSuperuser(`UPDATE identity."user" SET state='active' WHERE user_id=$1`, [ana.userId]);
    expect((await passes.takeQuestions(100)).map((one) => one.savedQuestionId)).toContain(id);
  }, 120_000);
});

describe("the right to end a kept Make public, with two owners in the database", () => {
  it("the step refuses to apply, by name, when its owner may not call that function; given the right it applies and the Delete ends the Make public", async () => {
    const sql = await readFile(new URL("../../migrations/0295_debate_deletion_request.sql", import.meta.url), "utf8");
    const stepOwner = `step_owner_${randomBytes(5).toString("hex")}`;
    const ana = await world.person("two owners");
    const run = await world.debate("Should the bridge open at night?", ana);
    await world.keepPublishRequest(ana, run);
    const client = await world.database.pool.connect();
    try {
      // Everything is rolled back at the end: the new owner, and this step applied under it. The function is 0296's own, kept by another owner.
      await client.query("BEGIN");
      await client.query(`CREATE ROLE ${stepOwner} NOSUPERUSER NOLOGIN`);
      // The step's owner may do everything else a migration login may, but it owns nothing of the other step.
      await client.query(`DROP SCHEMA debate_deletion CASCADE; DO $g$ DECLARE v text; BEGIN
        EXECUTE format('GRANT CREATE ON DATABASE %I TO ${stepOwner}', current_database());
        FOREACH v IN ARRAY ARRAY['core','identity','serve','erasure_dig_rule'] LOOP
          EXECUTE format('GRANT USAGE ON SCHEMA %I TO ${stepOwner}; GRANT ALL ON ALL TABLES IN SCHEMA %I TO ${stepOwner}', v, v);
        END LOOP;
        GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA core TO ${stepOwner};
      END $g$`);
      const applyAsItsOwner = async () => { await client.query(`SET LOCAL ROLE ${stepOwner}`); await client.query(sql); await client.query("RESET ROLE"); };
      await client.query("SAVEPOINT before_the_right");
      await expect(applyAsItsOwner()).rejects.toMatchObject({ code: "42501", message: "DEBATE_DELETION_OWNER_UNABLE identity.end_publish_request_internal(uuid,text,jsonb)" });
      await client.query("ROLLBACK TO SAVEPOINT before_the_right");
      await client.query(`GRANT EXECUTE ON FUNCTION identity.end_publish_request_internal(uuid,text,jsonb) TO ${stepOwner}`);
      await applyAsItsOwner();
      expect((await client.query("SELECT pg_get_userbyid(proowner) AS owner FROM pg_proc WHERE oid='debate_deletion.stop_publishing(uuid)'::regprocedure")).rows).toEqual([{ owner: stepOwner }]);
      await client.query("SELECT debate_deletion.stop_publishing($1)", [run]);
      expect((await client.query("SELECT stage, ended_reason FROM identity.publish_request WHERE run_id=$1", [run])).rows).toEqual([{ stage: "ENDED", ended_reason: "DELETED" }]);
    } finally { await client.query("ROLLBACK"); client.release(); }
  }, 120_000);
});
