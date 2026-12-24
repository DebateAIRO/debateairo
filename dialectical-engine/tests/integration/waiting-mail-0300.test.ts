// Migration 0300 on real PostgreSQL, on the product's own logins: "Email me when it has finished" on a debate or dig that waits for AIs. The tick
// inside the person's own request; one email when it has finished, or one that says why it could not start; a debate admitted again takes its
// tick along; one its person took back sends none. Every person, debate and dig is made up.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { encrypt, generateDek } from "@debateai/crypto";
import { PostgresFinishedMailSweepRepository, PostgresFinishedMailWishRepository, createPool, migrate, type Pool } from "@debateai/db";
import { FinishedMailReconciler } from "../../apps/api/src/failed-tasks.js";
import { MemoryTemplatedMailSender } from "../../apps/api/src/mail-channel.js";
import { asRequestOf, provisionRlsLogins, seedLiveSession, type RlsLogins } from "../support/rls-logins.js";
import { createEncryptedStoryRun, provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

const APP = "https://site.example";
const ADDRESS = "ana@example.test";
let database: TestDatabase;
let logins: RlsLogins;
let owner: StoryEncryptedOwner;
let other: StoryEncryptedOwner;
let api: Pool;
let system: Pool;
let personal: Pool;
/** The other person's own content keys: one pool seals for one test person. */
let others: Pool;
let wishes: PostgresFinishedMailWishRepository;
const dek = generateDek();

async function seeded(statements: ReadonlyArray<readonly [string, readonly unknown[]]>): Promise<void> {
  const seed = await database.pool.connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    for (const [sql, values] of statements) await seed.query(sql, [...values]);
    await seed.query("COMMIT");
  } catch (error) { await seed.query("ROLLBACK"); throw error; } finally { seed.release(); }
}
/** A debate (or a dig) of the person's own that waits for AIs. */
async function waiting(who = owner, digRun = false): Promise<string> {
  const run = await createEncryptedStoryRun(who === owner ? database.pool : others, who, "Would winter ridership fill the pier?", undefined, digRun ? { digRun: true } : {});
  await seeded([["INSERT INTO core.run_wait (run_id, waiting_since) VALUES ($1, clock_timestamp())", [run]],
    ["INSERT INTO core.run_ais_wait (run_id, waits_for, evaluated_at) VALUES ($1,'BUSY',clock_timestamp())", [run]]]);
  return run;
}
/** One of their digs that waits, on their own debate. */
async function waitingDig(): Promise<Readonly<{ run: string; debate: string }>> {
  const [run, debate, tree] = [await waiting(owner, true), await waiting(), randomUUID()];
  await seeded([["INSERT INTO identity.investigation (investigation_id,owner_ref,root_run_id,state) VALUES ($1,$2,$3,'open')", [tree, owner.ownerRef, debate]],
    ["INSERT INTO identity.investigation_member (run_id,investigation_id,owner_ref) VALUES ($1,$2,$3)", [debate, tree, owner.ownerRef]],
    ["INSERT INTO identity.investigation_member (run_id,investigation_id,owner_ref,parent_run_id,mode) VALUES ($1,$2,$3,$4,'quick')", [run, tree, owner.ownerRef, debate]]]);
  return { run, debate };
}
/** Its newest work item, in this state with this reason. */
const item = (run: string, state: string, reason: string | null = null) => seeded([[`INSERT INTO core.work_item (run_id,battery_row_id,node_set,command_key,state,
    terminal_reason,created_at_seq) VALUES ($1,'Q1','[]'::jsonb,$2,$3,$4,ledger.allocate_sequence())`, [run, `waiting-mail:${randomUUID()}`, state, reason]]]);
const tick = (run: string, on = true, locale = "en", ownerRef = owner.ownerRef) => wishes.wishWaiting({ ownerRef, runId: run, mailLocale: locale, on });
const wish = async (run: string) => (await database.pool.query<{ outcome: string | null }>("SELECT outcome FROM identity.finished_mail_wish WHERE run_id=$1", [run])).rows;
/** The minute's two sweeps of these emails, in the product's order; every email they sent. */
async function sweep() {
  const sent = new MemoryTemplatedMailSender();
  const ports = { repository: new PostgresFinishedMailSweepRepository(system), users: { load: async () => Buffer.from(dek) }, channel: sent, appUrl: APP, log: () => undefined };
  await new FinishedMailReconciler(ports, "NOT_STARTED").reconcile(100);
  await new FinishedMailReconciler(ports).reconcile(100);
  return sent.messages.map((message) => message.mail);
}

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  // Replay-safe: the step applied a second time changes nothing.
  await migrate(database.pool);
  owner = await provisionStoryEncryptedOwner(database.pool);
  others = createPool(database.connectionString);
  other = await provisionStoryEncryptedOwner(others);
  logins = await provisionRlsLogins(database);
  api = createPool(logins.url("DATABASE_URL"));
  system = createPool(logins.url("API_SYSTEM_DATABASE_URL"));
  personal = asRequestOf(createPool(logins.url("DATABASE_URL"), { crossAccount: createPool(logins.url("DATABASE_URL")) }), await seedLiveSession(database.pool, owner.userId));
  wishes = new PostgresFinishedMailWishRepository(personal);
  await database.pool.query(`UPDATE identity."user" SET email_ciphertext=$2::jsonb WHERE owner_ref=$1`, [owner.ownerRef,
    JSON.stringify(encrypt(dek, Buffer.from(ADDRESS), ["identity", "user.email_ciphertext", owner.userId, "run:none", owner.userId, `user-dek:${owner.userId}`, "1"]))]);
}, 600_000);
afterAll(async () => {
  for (const pool of [api, system, personal, others]) await pool?.end().catch(() => undefined);
  await logins?.end();
  await database?.stop();
  for (const who of [owner, other]) if (who !== undefined) await releaseStoryEncryptedOwner(who);
});
beforeEach(async () => { await seeded([["DELETE FROM identity.finished_mail_wish", []]]); });

describe("0300: the tick while it waits for AIs", () => {
  it("is ticked and unticked inside the person's own request; nobody else's debate takes it", async () => {
    const run = await waiting();
    expect(await tick(run, true, "ro")).toBe("ON");
    expect(await tick(run)).toBe("ON");
    expect(await wishes.read(owner.ownerRef, run)).toBe(true);
    expect((await database.pool.query("SELECT mail_locale, dig, debate_run_id::text FROM identity.finished_mail_wish")).rows).toEqual([{ mail_locale: "ro", dig: false, debate_run_id: run }]);
    expect(await tick(run, false)).toBe("OFF");
    expect(await wishes.read(owner.ownerRef, run)).toBe(false);
    expect(await tick(await waiting(other))).toBe("NOT_OWNED");
    await expect(tick(run, true, "en", other.ownerRef)).rejects.toMatchObject({ code: "42501" });
    await expect(api.query("SELECT identity.wish_waiting_mail($1,$2,'en',true)", [owner.ownerRef, run])).rejects.toMatchObject({ code: "42501" });
    await expect(api.query("SELECT identity.follow_waiting_mails()")).rejects.toMatchObject({ code: "42501" });
    await expect(api.query("SELECT * FROM identity.claim_unstarted_mails(1)")).rejects.toMatchObject({ code: "42501" });
  }, 120_000);

  it("one that has started since the page looked takes it too; one that is over, or never waited for AIs, does not", async () => {
    const started = await waiting();
    await item(started, "READY");
    expect(await tick(started)).toBe("ON");
    for (const state of ["DONE", "FAILED"]) {
      const over = await waiting();
      await item(over, state, state === "FAILED" ? "RUN_SETUP_FAILED:WORK_QUEUE" : null);
      expect(await tick(over), state).toBe("NOT_WAITING");
    }
    const plain = await createEncryptedStoryRun(database.pool, owner, "A debate that waits for nothing?");
    expect(await tick(plain)).toBe("NOT_WAITING");
    expect(await wish(plain)).toEqual([]);
  }, 120_000);

  it("a dig on the person's own debate takes it, and its email speaks of a dig; one on somebody else's public debate does not", async () => {
    const { run, debate } = await waitingDig();
    expect(await tick(run)).toBe("ON");
    await item(run, "DONE");
    expect(await sweep()).toMatchObject([{ templateId: "RUN_FINISHED", params: { debateUrl: `${APP}/debates/${debate}`, dig: "true" } }]);
    const abroad = await waiting(owner, true);
    await seeded([["INSERT INTO identity.public_contribution (dig_run_id,owner_ref,publication_ref,root_run_id,parent_run_id,position_ref) VALUES ($1,$2,$3,$4,$4,'b1')",
      [abroad, owner.ownerRef, randomUUID(), await waiting(other)]]]);
    expect(await tick(abroad)).toBe("NOT_WAITING");
    expect(await wish(abroad)).toEqual([]);
  }, 120_000);
});

describe("0300: the one email", () => {
  it("nothing while it waits or runs; when it has finished, the email that it has, once", async () => {
    const run = await waiting();
    await tick(run);
    expect(await sweep()).toEqual([]);
    await item(run, "READY");
    expect(await sweep()).toEqual([]);
    await seeded([["UPDATE core.work_item SET state='DONE' WHERE run_id=$1", [run]]]);
    expect(await sweep()).toMatchObject([{ to: ADDRESS, templateId: "RUN_FINISHED", params: { debateUrl: `${APP}/debates/${run}` } }]);
    expect(await sweep()).toEqual([]);
    expect(await wish(run)).toEqual([{ outcome: "SENT" }]);
  }, 120_000);

  it.each([["PLAN_CHANGED", "planEnded"], ["CHOICE_UNAVAILABLE", "choiceGone"], ["FUNDING_ENDED", "fundingEnded"], ["PUBLIC_DIG_UNDER_REVIEW", "underReview"],
    ["PUBLIC_DIG_NOT_PUBLIC", "notPublic"], ["PUBLIC_DIG_PARENT_GONE", "digGone"], ["WORK_QUEUE", null]] as const)(
    "closed before it started with %s: the email that it could not start, with that reason alone, once", async (code, flag) => {
      for (const dig of [false, true]) {
        const { run, debate } = dig ? await waitingDig() : await waiting().then((own) => ({ run: own, debate: own }));
        expect(await tick(run, true, "ro")).toBe("ON");
        await item(run, "FAILED", `RUN_SETUP_FAILED:${code}`);
        const sent = await sweep();
        expect(sent).toMatchObject([{ to: ADDRESS, templateId: "RUN_NOT_STARTED", locale: "ro" }]);
        const { debateUrl, dig: aboutDig, ...flags } = sent[0]!.params as Record<string, string>;
        expect(debateUrl).toBe(`${APP}/debates/${debate}`);
        expect(aboutDig).toBe(String(dig));
        expect(Object.entries(flags).filter(([, value]) => value === "true").map(([name]) => name)).toEqual(flag === null ? [] : [flag]);
        expect(await sweep()).toEqual([]);
      }
    }, 120_000);

  it("taken back by its person: no email, and the tick is gone", async () => {
    const run = await waiting();
    await tick(run);
    await item(run, "FAILED", "RUN_SETUP_FAILED:CANCELLED_BY_PERSON");
    // Taken back between the sweep's two steps, so its tick is still there: it is not claimed either.
    expect((await system.query("SELECT wish_id FROM identity.claim_unstarted_mails(100)")).rows).toEqual([]);
    expect(await sweep()).toEqual([]);
    expect(await wish(run)).toEqual([{ outcome: "DROPPED" }]);
  }, 120_000);

  it("closed by us and then deleted by its person before the sweep: not claimed", async () => {
    const run = await waiting();
    await tick(run);
    await item(run, "FAILED", "RUN_SETUP_FAILED:PLAN_CHANGED");
    const client = await database.pool.connect();
    const claimed = async () => (await client.query("SELECT wish_id FROM identity.claim_unstarted_mails(100)")).rowCount;
    try {
      await client.query("BEGIN");
      // The person's Delete as 0295 keeps it; without it the same tick is claimed.
      await client.query("INSERT INTO debate_deletion.request (run_id,owner_ref,user_id,session_id,grant_id,asked_at,next_try_at) "
        + "SELECT $1,event.owner_ref,gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),now(),now() FROM core.run_ownership_event AS event WHERE event.run_id=$1 ORDER BY event.at_seq DESC LIMIT 1", [run]);
      await client.query("INSERT INTO debate_deletion.member (run_id,request_run_id,own) VALUES ($1,$1,true)", [run]);
      expect(await claimed()).toBe(0);
      await client.query("DELETE FROM debate_deletion.request WHERE run_id=$1", [run]);
      expect(await claimed()).toBe(1);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  }, 120_000);

  it("ticked at both addresses of one admitted again: one email, about the new one, and none that the older could not start", async () => {
    const [before, after] = [await waiting(), await waiting()];
    await tick(before);
    await tick(after);
    await item(before, "FAILED", "RUN_SETUP_FAILED:RELEASE_NOT_SERVED");
    await seeded([["INSERT INTO core.run_supersession (old_run_id,new_run_id,reason) VALUES ($1,$2,'READMITTED')", [before, after]]]);
    expect(await sweep()).toEqual([]);
    await item(after, "DONE");
    expect(await sweep()).toMatchObject([{ templateId: "RUN_FINISHED", params: { debateUrl: `${APP}/debates/${after}` } }]);
    expect(await sweep()).toEqual([]);
  }, 120_000);

  it("admitted again as another run: the tick goes with it, and the one email is about the new one", async () => {
    const [before, after] = [await waiting(), await waiting()];
    await tick(before);
    await item(before, "FAILED", "RUN_SETUP_FAILED:RELEASE_NOT_SERVED");
    await seeded([["INSERT INTO core.run_supersession (old_run_id,new_run_id,reason) VALUES ($1,$2,'READMITTED')", [before, after]]]);
    expect(await sweep()).toEqual([]);
    expect(await wish(before)).toEqual([]);
    expect(await wish(after)).toEqual([{ outcome: null }]);
    // A page still open at the old address unticks and ticks the same one.
    expect(await tick(before, false)).toBe("OFF");
    expect(await wish(after)).toEqual([]);
    expect(await tick(before)).toBe("ON");
    await item(after, "DONE");
    expect(await sweep()).toMatchObject([{ templateId: "RUN_FINISHED", params: { debateUrl: `${APP}/debates/${after}` } }]);
  }, 120_000);
});
