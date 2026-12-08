// tests/integration/late-work-0242.test.ts
// Migration 0242 on real PostgreSQL: a story or a report whose writers all failed on our side is kept as late. Unless a test says
// otherwise every row is written by the code that writes it in the product: a story's first failure by the runner's own ports on the
// runner's login (its material sealed under the debate's key, then read back), each try by the runner's take and failure on the same
// login, the team's email by the API's claim and completion on its system login, the person's read on the API's request login inside
// the owner's own request, and the erasure's forget on the erasure login. Timing alone is moved by hand: a try is made due, or a round's
// day is made over, instead of waiting. Data is made up.
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  PostgresLateWorkMailRepository, PostgresLateWorkOwnerRepository, PostgresLateWorkRunnerRepository, configureContentEncryption,
  contentCipherFor, createPool, migrate, type Pool
} from "@debateai/db";
import { lateStoryMaterialFrom, lateStoryMaterialOf } from "../../apps/runner/src/late-work.js";
import { lateStoryPortsOf } from "../../apps/runner/src/late-work-sources.js";
import { inAccountRequest, provisionRlsLogins, seedLiveSession, seedSessionAccount, type RlsLogins, type RlsTestAccount } from "../support/rls-logins.js";
import { createEncryptedStoryRun, provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

const FUNCTIONS = ["identity.enforce_late_work_content()", "identity.guard_late_work()", "identity.late_work_holds_internal(uuid,uuid)",
  "identity.late_work_wait_internal(integer)", "identity.open_late_work(text,uuid,uuid,integer,uuid,integer,text,jsonb,bytea)",
  "identity.read_late_stories_due(integer)", "identity.take_late_work_try(text,uuid)", "identity.record_late_work_failure(text,uuid,text,boolean)",
  "identity.end_late_work(text,uuid,text)", "identity.read_own_late_work(uuid,uuid)", "identity.run_story_is_late(uuid)",
  "identity.late_work_list_internal(integer)", "identity.press_late_work_internal(text,uuid,uuid,uuid)", "identity.claim_late_work_mail(integer)",
  "identity.complete_late_work_mail(text,uuid,uuid,boolean)", "identity.forget_erased_debate_late_work(uuid)",
  "staff.read_late_work(jsonb,text,integer,boolean)", "staff.press_late_work(jsonb,text,text,uuid,uuid,jsonb)"] as const;
const RUNNER_ONES = ["identity.open_late_work(text,uuid,uuid,integer,uuid,integer,text,jsonb,bytea)", "identity.read_late_stories_due(integer)",
  "identity.take_late_work_try(text,uuid)", "identity.record_late_work_failure(text,uuid,text,boolean)", "identity.end_late_work(text,uuid,text)",
  "identity.run_story_is_late(uuid)", "identity.claim_late_work_mail(integer)", "identity.complete_late_work_mail(text,uuid,uuid,boolean)"];
const REQUEST_ONES = ["identity.read_own_late_work(uuid,uuid)", "staff.read_late_work(jsonb,text,integer,boolean)", "staff.press_late_work(jsonb,text,text,uuid,uuid,jsonb)"];
const ROLES = ["debateai_runtime", "debateai_billing_runtime", "debateai_authorization_runtime", "debateai_erasure_runtime", "debateai_replay",
  "debateai_data_export_worker", "debateai_rls_all_accounts"] as const;

let database: TestDatabase;
let logins: RlsLogins;
let owner: StoryEncryptedOwner;
let ownerToken: string;
let other: RlsTestAccount;
/** The runner's login, its content cipher the harness's; the API's system login (the email); the request login; the erasure login. */
let runner: Pool;
let system: Pool;
let request: Pool;
let erasure: Pool;

const noLog = () => undefined;
const row = async (kind: string, item: string) => (await database.pool.query<{ state: string; round: number; tries: number; round_tries: number;
  last_failure_code: string; mail_state: string | null; has_content: boolean; wait_minutes: number; pressed: boolean }>(
  `SELECT state, round, tries, round_tries, last_failure_code, mail_state, content_ciphertext IS NOT NULL AS has_content,
     round(extract(epoch FROM next_try_at - clock_timestamp()) / 60)::int AS wait_minutes, pressed_at IS NOT NULL AS pressed
   FROM identity.late_work WHERE kind=$1 AND item_id=$2`, [kind, item])).rows[0];
const due = (item: string) => database.pool.query("UPDATE identity.late_work SET next_try_at = clock_timestamp() - interval '1 second' WHERE item_id=$1", [item]);
const dayOver = (item: string) => database.pool.query(`UPDATE identity.late_work SET round_started_at = clock_timestamp() - interval '25 hours',
  next_try_at = clock_timestamp() - interval '1 second' WHERE item_id=$1`, [item]);

/** A debate of the owner's and its first story failure, kept late by the runner's own ports: the answer id and the material. */
async function lateStory(label: string) {
  const runId = await createEncryptedStoryRun(database.pool, owner, `late-work ${label} ${randomUUID()}`);
  const answerId = randomUUID();
  const material = lateStoryMaterialOf({ runId, workItemId: randomUUID(), answerId, answerVersion: 1, questionLine: `Should it run at dawn? ${label}`,
    argumentLanguage: null, compositionBudgetTier: "low", verdictBasis: null as never, servedStatement: ["An answer."], nodes: [], arrows: [],
    sensitivity: [], setAside: [], judgeArtifactRefs: new Map() }, Buffer.alloc(32, 3));
  const ports = lateStoryPortsOf(runner, noLog);
  const sealed = await ports.seal(runId, answerId, material);
  expect(sealed).not.toBeNull();
  const opened = await ports.repository.open({ kind: "STORY", itemId: answerId, runId, failureCode: "STORY_TRANSPORT_DEATH", answerVersion: 1,
    investigationId: null, reportVersion: null, material: sealed });
  return { runId, answerId, material, ports, opened };
}

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  owner = await provisionStoryEncryptedOwner(database.pool);
  ownerToken = await seedLiveSession(database.pool, owner.userId);
  logins = await provisionRlsLogins(database);
  other = await seedSessionAccount(database.pool, "late-work-other");
  runner = createPool(logins.url("RUNNER_DATABASE_URL"));
  configureContentEncryption(runner, contentCipherFor(database.pool)!);
  system = createPool(logins.url("API_SYSTEM_DATABASE_URL"));
  request = logins.apiPools().runtime;
  erasure = createPool(logins.url("ERASURE_DATABASE_URL"));
}, 600_000);

afterAll(async () => {
  await Promise.all([runner?.end(), system?.end(), erasure?.end()]);
  await logins?.end();
  await database?.stop();
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
});

describe("0242: late, not lost", () => {
  it("a story's first failure keeps it late, its material sealed under the debate's key and read back the same; a second open changes nothing", async () => {
    const story = await lateStory("kept");
    expect(story.opened).toBe("OPENED");
    expect(await row("STORY", story.answerId)).toMatchObject({ state: "RETRYING", round: 1, tries: 1, round_tries: 1, last_failure_code: "STORY_TRANSPORT_DEATH",
      mail_state: null, has_content: true, wait_minutes: 5 });
    expect(await story.ports.repository.open({ kind: "STORY", itemId: story.answerId, runId: story.runId, failureCode: "STORY_UNEXPECTED_ERROR",
      answerVersion: 1, investigationId: null, reportVersion: null, material: await story.ports.seal(story.runId, story.answerId, story.material) })).toBe("ALREADY");
    // Not due for five minutes: the runner's queue does not list it yet; then due, and its material opens into the same write.
    const repository = new PostgresLateWorkRunnerRepository(runner);
    expect((await repository.readStoriesDue(50)).map((item) => item.item_id)).not.toContain(story.answerId);
    await due(story.answerId);
    const listed = (await repository.readStoriesDue(50)).find((item) => item.item_id === story.answerId)!;
    expect(listed).toMatchObject({ run_id: story.runId, answer_version: 1, round: 1, tries: 1 });
    expect(lateStoryMaterialFrom(await story.ports.open(story.runId, story.answerId, listed.content))).toEqual(JSON.parse(JSON.stringify(story.material)));
    // A material bound to another item, or not attested, is refused by the content check.
    await expect(runner.query("SELECT identity.open_late_work('STORY',$1,$2,1,NULL,NULL,'STORY_TRANSPORT_DEATH',$3::jsonb,$4)",
      [randomUUID(), story.runId, JSON.stringify((await story.ports.seal(story.runId, story.answerId, story.material))!.envelope), randomBytes(32)]))
      .rejects.toMatchObject({ code: "22023" });
  }, 120_000);

  it("each try is taken once, before any call; a failure of ours waits 5 minutes, then twice as long each time, at most 2 hours", async () => {
    const story = await lateStory("spaced");
    const repository = new PostgresLateWorkRunnerRepository(runner);
    expect((await repository.takeTry("STORY", story.answerId)).outcome).toBe("NOT_DUE");
    await due(story.answerId);
    expect(await repository.takeTry("STORY", story.answerId)).toMatchObject({ outcome: "TAKEN", round: 1, tries: 1 });
    // Taken: no other copy takes it for the next two hours.
    expect((await repository.takeTry("STORY", story.answerId)).outcome).toBe("NOT_DUE");
    expect((await row("STORY", story.answerId))!.wait_minutes).toBe(120);
    expect(await repository.recordFailure("STORY", story.answerId, "STORY_CHECK_UNAVAILABLE", false)).toBe("RETRYING");
    expect(await row("STORY", story.answerId)).toMatchObject({ tries: 2, round_tries: 2, last_failure_code: "STORY_CHECK_UNAVAILABLE", wait_minutes: 10 });
    expect((await database.pool.query<{ minutes: number[] }>(
      "SELECT array_agg(extract(epoch FROM identity.late_work_wait_internal(n))::int / 60 ORDER BY n) AS minutes FROM generate_series(1,8) AS n")).rows[0]!.minutes)
      .toEqual([5, 10, 20, 40, 80, 120, 120, 120]);
    // Nothing is taken for a story that is not late: a first write goes on as before.
    expect((await repository.takeTry("STORY", randomUUID())).outcome).toBe("NONE");
    // Written: it ends, and its material goes.
    expect(await repository.end("STORY", story.answerId, "FINISHED")).toBe("RECORDED");
    expect(await row("STORY", story.answerId)).toMatchObject({ state: "FINISHED", has_content: false });
    expect(await repository.end("STORY", story.answerId, "FINISHED")).toBe("NOT_LATE");
  }, 120_000);

  it("after a day the tries stop and one email is queued: ids and codes only; a money stop ends them at once; a later give-up queues no second email", async () => {
    const story = await lateStory("day");
    const repository = new PostgresLateWorkRunnerRepository(runner);
    await dayOver(story.answerId);
    expect(await repository.takeTry("STORY", story.answerId)).toMatchObject({ outcome: "GIVEN_UP", lastFailureCode: "STORY_TRANSPORT_DEATH" });
    expect(await row("STORY", story.answerId)).toMatchObject({ state: "GIVEN_UP", mail_state: "QUEUED", has_content: true });
    // The runner's queue no longer lists it: no try starts after the day.
    expect((await repository.readStoriesDue(50)).map((item) => item.item_id)).not.toContain(story.answerId);
    const mail = new PostgresLateWorkMailRepository(system);
    const claimed = (await mail.claimMail(50)).filter((claim) => claim.item_id === story.answerId);
    expect(claimed).toHaveLength(1);
    expect(Object.keys(claimed[0]!).sort()).toEqual(["answer_version", "claim", "investigation_id", "item_id", "kind", "last_failure_code", "report_version",
      "round", "run_id", "tries"]);
    expect(claimed[0]).toMatchObject({ kind: "STORY", run_id: story.runId, tries: 1, last_failure_code: "STORY_TRANSPORT_DEATH" });
    // Claimed: another drain does not take it again while the claim holds.
    expect((await mail.claimMail(50)).filter((claim) => claim.item_id === story.answerId)).toEqual([]);
    expect(await mail.completeMail("STORY", story.answerId, claimed[0]!.claim, true)).toBe("RECORDED");
    expect(await mail.completeMail("STORY", story.answerId, claimed[0]!.claim, true)).toBe("NOT_CLAIMED");
    expect((await row("STORY", story.answerId))!.mail_state).toBe("SENT");
    // The Owner presses, and the next try stops on a money stop: given up at once, and the team is not emailed twice.
    expect((await database.pool.query<{ pressed: { outcome: string; round: number } }>(
      "SELECT identity.press_late_work_internal('STORY',$1,$2,$3) AS pressed", [story.answerId, randomUUID(), randomUUID()])).rows[0]!.pressed)
      .toEqual({ outcome: "PRESSED", round: 2 });
    expect(await repository.takeTry("STORY", story.answerId)).toMatchObject({ outcome: "TAKEN", round: 2 });
    expect(await repository.recordFailure("STORY", story.answerId, "STORY_ENVELOPE_EXHAUSTED", true)).toBe("GIVEN_UP");
    expect(await row("STORY", story.answerId)).toMatchObject({ state: "GIVEN_UP", round: 2, last_failure_code: "STORY_ENVELOPE_EXHAUSTED", mail_state: "SENT" });
  }, 120_000);

  it("the Owner's press continues a given-up story at once, for one more day; a second press does nothing twice; a report is not pressed", async () => {
    const story = await lateStory("press");
    const pressOf = async (kind: string, item: string, operation: string) => (await database.pool.query<{ pressed: { outcome: string; round: number | null } }>(
      "SELECT identity.press_late_work_internal($1,$2,$3,$4) AS pressed", [kind, item, operation, randomUUID()])).rows[0]!.pressed;
    // Still being tried: a press starts nothing.
    expect(await pressOf("STORY", story.answerId, randomUUID())).toEqual({ outcome: "ALREADY", round: 1 });
    await dayOver(story.answerId);
    const repository = new PostgresLateWorkRunnerRepository(runner);
    expect((await repository.takeTry("STORY", story.answerId)).outcome).toBe("GIVEN_UP");
    const operation = randomUUID();
    expect(await pressOf("STORY", story.answerId, operation)).toEqual({ outcome: "PRESSED", round: 2 });
    expect(await row("STORY", story.answerId)).toMatchObject({ state: "RETRYING", round: 2, round_tries: 0, pressed: true });
    expect((await repository.readStoriesDue(50)).map((item) => item.item_id)).toContain(story.answerId);
    // The same operation again, and another press while its try is queued: nothing twice.
    expect(await pressOf("STORY", story.answerId, operation)).toEqual({ outcome: "ALREADY", round: 2 });
    expect(await pressOf("STORY", story.answerId, randomUUID())).toEqual({ outcome: "ALREADY", round: 2 });
    expect(await pressOf("STORY", randomUUID(), randomUUID())).toEqual({ outcome: "NOT_FOUND", round: null });
    // A report given up was stored FAILED and its person may write it again: the team does not press it.
    const report = randomUUID();
    expect(await repository.open({ kind: "REPORT", itemId: report, runId: story.runId, failureCode: "INVESTIGATION_REPORT_CHECK_UNAVAILABLE",
      answerVersion: null, investigationId: randomUUID(), reportVersion: 1, material: null })).toBe("OPENED");
    expect(await repository.recordFailure("REPORT", report, "INVESTIGATION_REPORT_ENVELOPE_EXHAUSTED", true)).toBe("GIVEN_UP");
    expect(await pressOf("REPORT", report, randomUUID())).toEqual({ outcome: "NOT_STUCK", round: 1 });
  }, 120_000);

  it("the person's page reads its own debate's late items, nobody else's; the estimate holds a story only while it is tried again", async () => {
    const story = await lateStory("read");
    const readAs = (token: string | null, ownerRef: string) => inAccountRequest(token, () => new PostgresLateWorkOwnerRepository(request).readOwn(ownerRef, story.runId));
    expect(await readAs(ownerToken, owner.ownerRef)).toEqual([{ kind: "STORY", item_id: story.answerId, answer_version: 1, investigation_id: null,
      report_version: null, state: "RETRYING" }]);
    expect(await readAs(other.token, owner.ownerRef)).toEqual([]);
    expect(await readAs(other.token, other.ownerRef)).toEqual([]);
    const late = async () => (await system.query<{ late: boolean }>("SELECT identity.run_story_is_late($1) AS late", [story.runId])).rows[0]!.late;
    expect(await late()).toBe(true);
    await dayOver(story.answerId);
    expect((await new PostgresLateWorkRunnerRepository(runner).takeTry("STORY", story.answerId)).outcome).toBe("GIVEN_UP");
    expect(await late()).toBe(false);
    expect(await readAs(ownerToken, owner.ownerRef)).toEqual([expect.objectContaining({ state: "GIVEN_UP" })]);
  }, 120_000);

  it("an erased debate ends the tries at once, its material gone; its rows go in the erasure's own call, only once it is erased", async () => {
    const story = await lateStory("erased");
    await expect(erasure.query("SELECT identity.forget_erased_debate_late_work($1)", [story.runId])).rejects.toMatchObject({ code: "55000" });
    await database.pool.query("INSERT INTO serve.private_run_erasure_tombstone (run_id,completed_at,destroyed_key_count,already_absent_key_count) VALUES ($1,clock_timestamp(),1,0)",
      [story.runId]);
    await due(story.answerId);
    expect((await new PostgresLateWorkRunnerRepository(runner).takeTry("STORY", story.answerId)).outcome).toBe("ENDED");
    expect(await row("STORY", story.answerId)).toMatchObject({ state: "ENDED", has_content: false });
    // Nothing new is kept for a debate that is not live.
    expect(await new PostgresLateWorkRunnerRepository(runner).open({ kind: "REPORT", itemId: randomUUID(), runId: story.runId,
      failureCode: "INVESTIGATION_REPORT_CHECK_UNAVAILABLE", answerVersion: null, investigationId: randomUUID(), reportVersion: 1, material: null })).toBe("NOT_LIVE");
    expect((await erasure.query<{ n: number }>("SELECT identity.forget_erased_debate_late_work($1) AS n", [story.runId])).rows[0]!.n).toBe(1);
    expect(await row("STORY", story.answerId)).toBeUndefined();
  }, 120_000);

  it("only the roles named may call each function; no role reads the table; the doors refuse a caller with no staff authority", async () => {
    const may = async (role: string, signature: string) => (await database.pool.query<{ ok: boolean }>(
      "SELECT has_function_privilege($1,$2,'EXECUTE') AS ok", [role, signature])).rows[0]!.ok;
    for (const signature of FUNCTIONS) {
      const allowed: string[] = [];
      for (const role of ROLES) if (await may(role, signature)) allowed.push(role);
      const expected = RUNNER_ONES.includes(signature) ? ["debateai_rls_all_accounts"] : REQUEST_ONES.includes(signature) ? ["debateai_billing_runtime"]
        : signature === "identity.forget_erased_debate_late_work(uuid)" ? ["debateai_erasure_runtime"] : [];
      expect(allowed, signature).toEqual(expected);
      expect(await may("public", signature), signature).toBe(false);
    }
    for (const body of ["identity.late_work_list_internal(integer)", "identity.press_late_work_internal(text,uuid,uuid,uuid)"]) {
      expect(await may("debateai_staff_security_owner", body), body).toBe(true);
    }
    for (const role of [...ROLES, "debateai_staff_security_owner"]) {
      expect((await database.pool.query<{ readable: boolean }>("SELECT has_table_privilege($1,'identity.late_work','SELECT,INSERT,UPDATE,DELETE') AS readable",
        [role])).rows[0]!.readable, role).toBe(false);
    }
    const context = { userId: randomUUID(), staffId: randomUUID(), privilegeSessionId: randomUUID(), securityEpoch: 0, accountSecurityEpoch: 0, grantRevision: 0,
      designation: "OWNER" };
    const api = createPool(logins.url("DATABASE_URL"), { max: 1 });
    try {
      await expect(api.query("SELECT staff.read_late_work($1::jsonb,$2,7,true)", [context, `sha256:${"0".repeat(64)}`])).rejects.toThrow();
      await expect(api.query("SELECT staff.press_late_work($1::jsonb,$2,'STORY',$3,$4,'{}'::jsonb)", [context, `sha256:${"0".repeat(64)}`, randomUUID(), randomUUID()]))
        .rejects.toThrow();
    } finally {
      await api.end();
    }
    for (const door of ["staff.read_late_work(jsonb,text,integer,boolean)", "staff.press_late_work(jsonb,text,text,uuid,uuid,jsonb)"]) {
      expect((await database.pool.query<{ owner: string }>("SELECT pg_get_userbyid(proowner) AS owner FROM pg_proc WHERE oid = $1::regprocedure", [door])).rows[0]!.owner)
        .toBe("debateai_staff_security_owner");
    }
  }, 120_000);

  it("the list the team reads: ids, codes, counts and times, never the account or the material", async () => {
    const story = await lateStory("listed");
    const listed = ((await database.pool.query<{ items: Array<Record<string, unknown>> }>("SELECT identity.late_work_list_internal(30) AS items")).rows[0]!.items)
      .find((item) => item.item_id === story.answerId)!;
    expect(Object.keys(listed).sort()).toEqual(["answer_version", "first_failed_at", "investigation_id", "item_id", "kind", "last_failure_code", "last_tried_at",
      "mail_state", "next_try_at", "pressed_at", "report_version", "round", "run_id", "state", "state_at", "tries"]);
    expect(listed).toMatchObject({ kind: "STORY", run_id: story.runId, state: "RETRYING", tries: 1 });
  }, 120_000);

  it("the account's deletion takes its rows", async () => {
    const leaving = { userId: randomUUID(), ownerRef: randomUUID() };
    await database.pool.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,phone_ciphertext,
        password_hash,pseudonym,audit_token,owner_ref,state,adult_affirmed_at,created_at)
      VALUES ($1,$2,'{}'::jsonb,'{}'::jsonb,NULL,'test-password-hash',$3,$4,$5,'active',now(),now())`,
    [leaving.userId, randomBytes(32), `leaving-${randomUUID()}`, randomUUID(), leaving.ownerRef]);
    await database.pool.query(`INSERT INTO identity.late_work(kind,item_id,run_id,owner_ref,investigation_id,report_version,first_failed_at,round_started_at,tries,
        round_tries,last_tried_at,last_failure_code,next_try_at,state,state_at)
      VALUES('REPORT',$1,$2,$3,$4,1,now(),now(),1,1,now(),'INVESTIGATION_REPORT_CHECK_UNAVAILABLE',now(),'RETRYING',now())`,
    [randomUUID(), randomUUID(), leaving.ownerRef, randomUUID()]);
    await database.pool.query('DELETE FROM identity."user" WHERE user_id=$1', [leaving.userId]);
    expect((await database.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM identity.late_work WHERE owner_ref=$1", [leaving.ownerRef])).rows[0]!.n).toBe(0);
  }, 120_000);

  it("applies a second time over itself and keeps its rows", async () => {
    const before = (await database.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM identity.late_work")).rows[0]!.n;
    await database.pool.query(await readFile(new URL("../../migrations/0242_late_work.sql", import.meta.url), "utf8"));
    expect((await database.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM identity.late_work")).rows[0]!.n).toBe(before);
  }, 120_000);
});
