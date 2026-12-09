// tests/integration/late-work-0242.test.ts
// Migration 0242 on real PostgreSQL: a story or a report whose writers all failed on our side is kept as late. Unless a test says
// otherwise every row is written by the code that writes it in the product: a story's first failure by the runner's own ports on the
// runner's login (its material sealed under the debate's key, then read back), each try by the runner's take, wait and failure on the
// same login, a stored story or report by its own repository, the team's email by the API's claim and completion on its system login,
// the person's reads on the API's request login inside the owner's own request, and the erasure's forget on the erasure login. Timing
// alone is moved by hand: a try is made due, or a round's day, or 30 days, made over, instead of waiting; and the conditions a person or
// the site sets elsewhere (an account suspended, a closing asked for, a debate handed over, an investigation reopened) are set on their
// rows. Data is made up.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  PostgresInvestigationReportRunnerRepository, PostgresLateWorkMailRepository, PostgresLateWorkOwnerRepository, PostgresLateWorkRunnerRepository,
  PostgresLateWorkRoomRepository, PostgresLateWorkStaffRepository, configureContentEncryption, contentCipherFor, createPool, migrate, type Pool
} from "@debateai/db";
import { investigationReportIdOf } from "../../apps/runner/src/investigation-close.js";
import { lateStoryMaterialFrom, lateStoryMaterialOf, settleOwedSiteShares } from "../../apps/runner/src/late-work.js";
import { lateStoryPortsOf, settleLateSiteShare } from "../../apps/runner/src/late-work-sources.js";
import { PostgresModelSpendStore } from "@debateai/budget";
import { authorizeStaffAlertFixture } from "../support/staffAlertReadiness.js";
import { inAccountRequest, provisionRlsLogins, seedLiveSession, seedSessionAccount, type RlsLogins, type RlsTestAccount } from "../support/rls-logins.js";
import { createEncryptedStoryRun, provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

const FUNCTIONS = ["identity.enforce_late_work_content()", "identity.guard_late_work()", "identity.late_work_standing_internal(uuid,uuid)",
  "identity.late_work_settled_internal(text,uuid,integer,uuid,integer)", "identity.late_work_wait_internal(integer)",
  "identity.late_work_try_running_internal(text,uuid,text,timestamptz,timestamptz)",
  "identity.open_late_work(text,uuid,uuid,integer,uuid,integer,text,text,text,jsonb,bytea)", "identity.read_late_stories_due(integer)",
  "identity.read_late_reports_due(text,integer)", "identity.read_unreported_closings_v2(integer)",
  "identity.read_public_reports_unwritten_v2(integer)", "identity.take_late_work_try(text,uuid)", "identity.wait_late_work_try(text,uuid)",
  "identity.record_late_work_failure(text,uuid,text,text,boolean,boolean)", "identity.end_late_work(text,uuid,text,text)",
  "identity.retire_late_work(integer)", "identity.read_late_work_site_owed(integer)", "identity.mark_late_work_site_settled(text,uuid,timestamptz)",
  "identity.run_story_late_try_running(uuid)", "identity.read_late_work_room_due(integer)", "identity.grant_late_work_room(text,uuid)",
  "identity.read_own_late_work(uuid,uuid)", "identity.read_own_late_public_reports(uuid,uuid)", "identity.run_story_is_late(uuid)",
  "identity.late_work_list_internal(integer)", "staff.read_late_work(jsonb,text,integer,boolean)",
  "identity.press_late_work_internal(text,uuid,uuid,uuid)", "staff.press_late_work(jsonb,text,text,uuid,uuid,jsonb,boolean)",
  "identity.late_work_site_share_internal(uuid[])", "staff.read_site_share(jsonb,text,uuid[])", "identity.claim_late_work_mail(integer)",
  "identity.complete_late_work_mail(text,uuid,uuid,boolean)", "identity.forget_erased_debate_late_work(uuid)"] as const;
const RUNNER_ONES = ["identity.open_late_work(text,uuid,uuid,integer,uuid,integer,text,text,text,jsonb,bytea)",
  "identity.read_late_stories_due(integer)", "identity.read_late_reports_due(text,integer)", "identity.read_unreported_closings_v2(integer)",
  "identity.read_public_reports_unwritten_v2(integer)", "identity.take_late_work_try(text,uuid)", "identity.wait_late_work_try(text,uuid)",
  "identity.record_late_work_failure(text,uuid,text,text,boolean,boolean)", "identity.end_late_work(text,uuid,text,text)",
  "identity.retire_late_work(integer)", "identity.read_late_work_site_owed(integer)", "identity.mark_late_work_site_settled(text,uuid,timestamptz)",
  "identity.run_story_is_late(uuid)", "identity.run_story_late_try_running(uuid)", "identity.read_late_work_room_due(integer)",
  "identity.grant_late_work_room(text,uuid)", "identity.claim_late_work_mail(integer)", "identity.complete_late_work_mail(text,uuid,uuid,boolean)"];
const REQUEST_ONES = ["identity.read_own_late_work(uuid,uuid)", "identity.read_own_late_public_reports(uuid,uuid)",
  "staff.read_late_work(jsonb,text,integer,boolean)", "staff.press_late_work(jsonb,text,text,uuid,uuid,jsonb,boolean)",
  "staff.read_site_share(jsonb,text,uuid[])"];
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
  last_failure_code: string; last_failure_step: string; given_up_reason: string | null; end_reason: string | null; mail_state: string | null;
  mail_round: number | null; mail_tries: number; has_content: boolean; wait_minutes: number; pressed: boolean }>(
  `SELECT state, round, tries, round_tries, last_failure_code, last_failure_step, given_up_reason, end_reason, mail_state, mail_round, mail_tries,
     content_ciphertext IS NOT NULL AS has_content, round(extract(epoch FROM next_try_at - clock_timestamp()) / 60)::int AS wait_minutes,
     pressed_at IS NOT NULL AS pressed
   FROM identity.late_work WHERE kind=$1 AND item_id=$2`, [kind, item])).rows[0];
/** The room's rules and the runner's list count every late item: the other tests' grants, asks, tries and due items are set aside. */
const asideFrom = (items: readonly string[]) => database.pool.query(`UPDATE identity.late_work SET room_granted_at = NULL, room_asked_at = NULL,
  next_try_at = CASE WHEN state = 'RETRYING' THEN now() + interval '1 day' ELSE next_try_at END WHERE item_id <> ALL($1::uuid[])`, [[...items]]);
/** Due, and (for a story) granted room by the API's check, as late-work-room.ts grants it. */
const due = (item: string) => database.pool.query(`UPDATE identity.late_work SET next_try_at = clock_timestamp() - interval '1 second',
  room_granted_at = CASE WHEN kind = 'STORY' THEN clock_timestamp() END WHERE item_id=$1`, [item]);
const dayOver = (item: string) => database.pool.query(`UPDATE identity.late_work SET round_started_at = clock_timestamp() - interval '25 hours',
  next_try_at = clock_timestamp() - interval '1 second' WHERE item_id=$1`, [item]);
const monthOn = (item: string) => database.pool.query("UPDATE identity.late_work SET state_at = clock_timestamp() - interval '31 days' WHERE item_id=$1", [item]);
const failure = (code: string, step: string, final = false, repeatEnds = false) => ({ code, step, final, repeatEnds });

/** A debate of the owner's and its first story failure, kept late by the runner's own ports: the answer id and the material. */
async function lateStory(label: string, base: string = randomUUID()) {
  const runId = await createEncryptedStoryRun(database.pool, owner, `late-work ${label} ${randomUUID()}`);
  const answerId = randomUUID();
  const material = lateStoryMaterialOf({ runId, workItemId: base, answerId, answerVersion: 1, questionLine: `Should it run at dawn? ${label}`,
    argumentLanguage: null, compositionBudgetTier: "low", verdictBasis: null as never, servedStatement: ["An answer."], nodes: [], arrows: [],
    sensitivity: [], setAside: [], judgeArtifactRefs: new Map() }, Buffer.alloc(32, 3));
  const ports = lateStoryPortsOf(runner, noLog);
  const sealed = await ports.seal(runId, answerId, material);
  expect(sealed).not.toBeNull();
  const opened = await ports.repository.open({ kind: "STORY", itemId: answerId, runId, failureCode: "STORY_TRANSPORT_DEATH", step: "round:1",
    baseSubject: base, answerVersion: 1, investigationId: null, reportVersion: null, material: sealed });
  return { runId, answerId, material, ports, opened };
}

/**
 * The ordinary FAILED story row, set on its table by hand: the story writer's own store (packages/story, tested in the story suites) needs a
 * served answer this debate does not have, so its checks are set aside for this one row.
 */
async function storeFailedStory(runId: string, answerId: string): Promise<"INSERTED"> {
  const client = await database.pool.connect();
  try {
    await client.query("SET session_replication_role = replica");
    await client.query(`INSERT INTO serve.answer_story (story_id, run_id, answer_id, answer_version, outcome, failure_code, rounds, artifact_refs, content)
      VALUES ($1,$2,$3,1,'FAILED','STORY_CHECK_UNAVAILABLE',0,'[]'::jsonb,'{}'::jsonb)`, [randomUUID(), runId, answerId]);
  } finally {
    await client.query("SET session_replication_role = DEFAULT");
    client.release();
  }
  return "INSERTED";
}

/**
 * The debate handed to another account, its ownership event set on its table by hand: the product's hand-over (0143) re-wraps an encrypted
 * debate's key first, which this condition does not need, so the event's own checks are set aside for this one row.
 */
async function handOver(runId: string, ownerRef: string): Promise<void> {
  const client = await database.pool.connect();
  try {
    await client.query("SET session_replication_role = replica");
    await client.query(`INSERT INTO core.run_ownership_event (run_id, owner_ref, at_seq)
      VALUES ($1,$2,(SELECT coalesce(max(at_seq),0) + 1 FROM core.run_ownership_event))`, [runId, ownerRef]);
  } finally {
    await client.query("SET session_replication_role = DEFAULT");
    client.release();
  }
}

/** Another active account, a debate may be handed to. */
async function anotherAccount(): Promise<string> {
  const ownerRef = randomUUID();
  await database.pool.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,phone_ciphertext,
      password_hash,pseudonym,audit_token,owner_ref,state,adult_affirmed_at,created_at)
    VALUES ($1,$2,'{}'::jsonb,'{}'::jsonb,NULL,'test-password-hash',$3,$4,$5,'active',now(),now())`,
  [randomUUID(), randomBytes(32), `handed-${randomUUID()}`, randomUUID(), ownerRef]);
  return ownerRef;
}

/** An investigation closed on a debate of the owner's, its first closing waiting for its report. */
async function closedInvestigation(label: string) {
  const runId = await createEncryptedStoryRun(database.pool, owner, `late-work report ${label} ${randomUUID()}`);
  const investigationId = randomUUID();
  await database.pool.query(`INSERT INTO identity.investigation (investigation_id, owner_ref, root_run_id, state, closed_at, report_version)
    VALUES ($1,$2,$3,'closed',clock_timestamp(),1)`, [investigationId, owner.ownerRef, runId]);
  await database.pool.query("INSERT INTO identity.investigation_closing (investigation_id, report_version, owner_ref) VALUES ($1,1,$2)",
    [investigationId, owner.ownerRef]);
  const reportId = investigationReportIdOf(investigationId, 1);
  return { runId, investigationId, reportId };
}
const failedReport = (investigationId: string, reportId: string) => new PostgresInvestigationReportRunnerRepository(runner).record({ investigationId,
  reportVersion: 1, reportId, outcome: "FAILED", storyOutcome: null, failureCode: "INVESTIGATION_REPORT_CHECK_UNAVAILABLE", coveredRewrite: null,
  dossierFingerprint: "0".repeat(64), ladderStep: 1, leftOut: 0, answerRounds: 1, storyRounds: 0, writerLineage: null, checkerLineage: null,
  artifactRefs: [], spentMicros: 0, content: null, settingsVersion: null });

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
      last_failure_step: "round:1", mail_state: null, has_content: true, wait_minutes: 5 });
    expect(await story.ports.repository.open({ kind: "STORY", itemId: story.answerId, runId: story.runId, failureCode: "STORY_UNEXPECTED_ERROR",
      step: "round:2", baseSubject: "work-base", answerVersion: 1, investigationId: null, reportVersion: null,
      material: await story.ports.seal(story.runId, story.answerId, story.material) })).toBe("ALREADY");
    // Not due for five minutes: the runner's queue does not list it yet; then due, and its material opens into the same write.
    const repository = new PostgresLateWorkRunnerRepository(runner);
    expect((await repository.readStoriesDue(50)).map((item) => item.item_id)).not.toContain(story.answerId);
    await due(story.answerId);
    const listed = (await repository.readStoriesDue(50)).find((item) => item.item_id === story.answerId)!;
    expect(listed).toMatchObject({ run_id: story.runId, answer_version: 1, round: 1, tries: 1 });
    expect(lateStoryMaterialFrom(await story.ports.open(story.runId, story.answerId, listed.content))).toEqual(JSON.parse(JSON.stringify(story.material)));
    // A material bound to another item, or not attested, is refused by the content check.
    await expect(runner.query("SELECT identity.open_late_work('STORY',$1,$2,1,NULL,NULL,'STORY_TRANSPORT_DEATH','round:1','work-base',$3::jsonb,$4)",
      [randomUUID(), story.runId, JSON.stringify((await story.ports.seal(story.runId, story.answerId, story.material))!.envelope), randomBytes(32)]))
      .rejects.toMatchObject({ code: "22023" });
  }, 120_000);

  it("each try is taken once, before any call; a failure of ours waits 5 minutes, then twice as long each time, at most 2 hours; no room waits uncounted", async () => {
    const story = await lateStory("spaced");
    const repository = new PostgresLateWorkRunnerRepository(runner);
    expect((await repository.takeTry("STORY", story.answerId)).outcome).toBe("NOT_DUE");
    await due(story.answerId);
    expect(await repository.takeTry("STORY", story.answerId)).toMatchObject({ outcome: "TAKEN", round: 1, tries: 1, lastFailureStep: "round:1" });
    // Taken: no other copy takes it for the next two hours.
    expect((await repository.takeTry("STORY", story.answerId)).outcome).toBe("NOT_DUE");
    expect((await row("STORY", story.answerId))!.wait_minutes).toBe(120);
    // The gates had no room: it waits ten minutes and nothing is counted.
    expect(await repository.wait("STORY", story.answerId)).toBe("WAITING");
    expect(await row("STORY", story.answerId)).toMatchObject({ tries: 1, round_tries: 1, wait_minutes: 10 });
    expect(await repository.recordFailure("STORY", story.answerId, failure("STORY_CHECK_UNAVAILABLE", "round:1", false, true))).toBe("RETRYING");
    expect(await row("STORY", story.answerId)).toMatchObject({ tries: 2, round_tries: 2, last_failure_code: "STORY_CHECK_UNAVAILABLE", wait_minutes: 10 });
    expect((await database.pool.query<{ minutes: number[] }>(
      "SELECT array_agg(extract(epoch FROM identity.late_work_wait_internal(n))::int / 60 ORDER BY n) AS minutes FROM generate_series(1,8) AS n")).rows[0]!.minutes)
      .toEqual([5, 10, 20, 40, 80, 120, 120, 120]);
    // Nothing is taken for a story that is not late: a first write goes on as before.
    expect((await repository.takeTry("STORY", randomUUID())).outcome).toBe("NONE");
    // Written: it ends, and its material goes.
    expect(await repository.end("STORY", story.answerId, "FINISHED", "WRITTEN")).toBe("RECORDED");
    expect(await row("STORY", story.answerId)).toMatchObject({ state: "FINISHED", end_reason: "WRITTEN", has_content: false });
    expect(await repository.end("STORY", story.answerId, "FINISHED", "WRITTEN")).toBe("NOT_LATE");
  }, 120_000);

  it("the same failure twice at the same step stops the tries at once and queues the email; another step or a dead transport goes on", async () => {
    const story = await lateStory("repeated");
    const repository = new PostgresLateWorkRunnerRepository(runner);
    // The first failure was a dead transport at round 1; a refused draft at round 2 is new; the same refused draft at round 2 again is not.
    expect(await repository.recordFailure("STORY", story.answerId, failure("STORY_WRITE_REJECTED", "round:2", false, true))).toBe("RETRYING");
    expect(await repository.recordFailure("STORY", story.answerId, failure("STORY_WRITE_REJECTED", "round:3", false, true))).toBe("RETRYING");
    expect(await repository.recordFailure("STORY", story.answerId, failure("STORY_WRITE_REJECTED", "round:3", false, true))).toBe("GIVEN_UP");
    expect(await row("STORY", story.answerId)).toMatchObject({ state: "GIVEN_UP", given_up_reason: "REPEATED", mail_state: "QUEUED", mail_round: 1,
      has_content: true });
    // A dead transport repeating is tried for the day: the runner does not ask the repeat rule for it.
    const transport = await lateStory("transport");
    for (let at = 0; at < 3; at += 1) {
      expect(await repository.recordFailure("STORY", transport.answerId, failure("STORY_TRANSPORT_DEATH", "round:1"))).toBe("RETRYING");
    }
  }, 120_000);

  it("after a day the tries stop and the round's email is queued: ids and codes only, each claim counted, at most three; a later round emails again", async () => {
    const story = await lateStory("day");
    const repository = new PostgresLateWorkRunnerRepository(runner);
    await dayOver(story.answerId);
    expect(await repository.takeTry("STORY", story.answerId)).toMatchObject({ outcome: "GIVEN_UP", lastFailureCode: "STORY_TRANSPORT_DEATH" });
    expect(await row("STORY", story.answerId)).toMatchObject({ state: "GIVEN_UP", given_up_reason: "DAY", mail_state: "QUEUED", mail_round: 1, has_content: true });
    // The runner's queue no longer lists it: no try starts after the day.
    expect((await repository.readStoriesDue(50)).map((item) => item.item_id)).not.toContain(story.answerId);
    const mail = new PostgresLateWorkMailRepository(system);
    const claimOf = async () => (await mail.claimMail(50)).filter((claim) => claim.item_id === story.answerId);
    const claimed = await claimOf();
    expect(claimed).toHaveLength(1);
    expect(Object.keys(claimed[0]!).sort()).toEqual(["answer_version", "claim", "given_up_reason", "investigation_id", "item_id", "kind", "last_failure_code",
      "last_failure_step", "report_version", "round", "run_id", "tries"]);
    expect(claimed[0]).toMatchObject({ kind: "STORY", run_id: story.runId, round: 1, tries: 1, last_failure_code: "STORY_TRANSPORT_DEATH", given_up_reason: "DAY" });
    // Claimed: another drain does not take it again while the claim holds; the claim itself counted.
    expect(await claimOf()).toEqual([]);
    expect((await row("STORY", story.answerId))!.mail_tries).toBe(1);
    // A send that failed is queued again; one whose mark was lost (a crash after sending) is claimed again only once its claim lapsed, and counted.
    expect(await mail.completeMail("STORY", story.answerId, claimed[0]!.claim, false)).toBe("RECORDED");
    const second = await claimOf();
    await database.pool.query("UPDATE identity.late_work SET mail_claimed_until = clock_timestamp() - interval '1 second' WHERE item_id=$1", [story.answerId]);
    const third = await claimOf();
    expect([second.length, third.length, (await row("STORY", story.answerId))!.mail_tries]).toEqual([1, 1, 3]);
    await database.pool.query("UPDATE identity.late_work SET mail_claimed_until = clock_timestamp() - interval '1 second' WHERE item_id=$1", [story.answerId]);
    // Three claims used: never a fourth send; the team page shows it failed.
    expect(await claimOf()).toEqual([]);
    expect((await row("STORY", story.answerId))!.mail_state).toBe("FAILED");
    // The Owner presses; the next round ends on a money stop: given up at once, and that round's own email is queued.
    expect((await database.pool.query<{ pressed: { outcome: string; round: number } }>(
      "SELECT identity.press_late_work_internal('STORY',$1,$2,$3) AS pressed", [story.answerId, randomUUID(), randomUUID()])).rows[0]!.pressed)
      .toEqual({ outcome: "PRESSED", round: 2 });
    await due(story.answerId);
    expect(await repository.takeTry("STORY", story.answerId)).toMatchObject({ outcome: "TAKEN", round: 2 });
    expect(await repository.recordFailure("STORY", story.answerId, failure("STORY_ENVELOPE_EXHAUSTED", "round:0", true))).toBe("GIVEN_UP");
    expect(await row("STORY", story.answerId)).toMatchObject({ state: "GIVEN_UP", round: 2, given_up_reason: "FINAL", mail_state: "QUEUED", mail_round: 2,
      mail_tries: 0 });
    const round2 = await claimOf();
    expect(round2).toEqual([expect.objectContaining({ round: 2, given_up_reason: "FINAL" })]);
    expect(await mail.completeMail("STORY", story.answerId, round2[0]!.claim, true)).toBe("RECORDED");
    expect(await mail.completeMail("STORY", story.answerId, round2[0]!.claim, true)).toBe("NOT_CLAIMED");
    expect((await row("STORY", story.answerId))!.mail_state).toBe("SENT");
  }, 120_000);

  it("at most twenty emails are claimed in a UTC day, so a burst of give-ups cannot flood the team's mailbox", async () => {
    const filler = Array.from({ length: 20 }, () => randomUUID());
    try {
      for (const item of filler) {
        await database.pool.query(`INSERT INTO identity.late_work(kind,item_id,run_id,owner_ref,investigation_id,report_version,first_failed_at,round_started_at,
            tries,round_tries,last_tried_at,last_failure_code,last_failure_step,base_subject,next_try_at,state,state_at,given_up_reason,mail_round,mail_state,
            mail_tries,mail_claimed_at,mail_claim_day,mail_claims_that_day)
          VALUES('REPORT',$1,$2,$3,$4,1,now(),now(),1,1,now(),'INVESTIGATION_REPORT_CHECK_UNAVAILABLE','answer:1.story:0.ladder:1','investigation-report:test',now(),
            'GIVEN_UP',now(),'DAY',1,'SENT',1,clock_timestamp(),(now() AT TIME ZONE 'UTC')::date,1)`, [item, randomUUID(), owner.ownerRef, randomUUID()]);
      }
      const story = await lateStory("bounded");
      await dayOver(story.answerId);
      expect((await new PostgresLateWorkRunnerRepository(runner).takeTry("STORY", story.answerId)).outcome).toBe("GIVEN_UP");
      expect((await new PostgresLateWorkMailRepository(system).claimMail(50)).filter((claim) => claim.item_id === story.answerId)).toEqual([]);
      expect((await row("STORY", story.answerId))!.mail_state).toBe("QUEUED");
    } finally {
      await database.pool.query("DELETE FROM identity.late_work WHERE item_id = ANY($1::uuid[])", [filler]);
    }
  }, 120_000);

  it("the stored story is the truth: once its FAILED row is stored the item reads as over at once, a FINISHED asked for reads ENDED, and a first write after is stored", async () => {
    const story = await lateStory("settled");
    const repository = new PostgresLateWorkRunnerRepository(runner);
    const readOwn = () => inAccountRequest(ownerToken, () => new PostgresLateWorkOwnerRepository(request).readOwn(owner.ownerRef, story.runId));
    expect(await readOwn()).toHaveLength(1);
    expect(await storeFailedStory(story.runId, story.answerId)).toBe("INSERTED");
    // In the same write: the person's page no longer reads it late, before any take.
    expect(await readOwn()).toEqual([]);
    // A paid write that found the FAILED row there asks to end it as written: the stored row decides.
    expect(await repository.end("STORY", story.answerId, "FINISHED", "WRITTEN")).toBe("RECORDED");
    expect(await row("STORY", story.answerId)).toMatchObject({ state: "ENDED", end_reason: "FAILED_STORED", has_content: false });
    // An item that is over: a later first-write failure is not held (CLOSED), so the caller stores it as before.
    expect(await story.ports.repository.open({ kind: "STORY", itemId: story.answerId, runId: story.runId, failureCode: "STORY_TRANSPORT_DEATH",
      step: "round:1", baseSubject: "work-base", answerVersion: 1, investigationId: null, reportVersion: null, material: await story.ports.seal(story.runId, story.answerId, story.material) }))
      .toBe("CLOSED");
    // A take that comes first after a store ends the row itself (SETTLED), and its material goes.
    const another = await lateStory("settled-take");
    expect(await storeFailedStory(another.runId, another.answerId)).toBe("INSERTED");
    expect((await repository.takeTry("STORY", another.answerId)).outcome).toBe("SETTLED");
    expect(await row("STORY", another.answerId)).toMatchObject({ state: "ENDED", end_reason: "FAILED_STORED", has_content: false });
  }, 120_000);

  it("an account not active, or closing, pauses the tries without counting them until it holds again; a cancelled closing resumes them", async () => {
    const story = await lateStory("paused");
    const repository = new PostgresLateWorkRunnerRepository(runner);
    try {
      await database.pool.query("UPDATE identity.\"user\" SET state='suspended' WHERE user_id=$1", [owner.userId]);
      await due(story.answerId);
      expect((await repository.takeTry("STORY", story.answerId)).outcome).toBe("PAUSED");
      expect(await row("STORY", story.answerId)).toMatchObject({ state: "RETRYING", tries: 1, round_tries: 1, wait_minutes: 60 });
    } finally {
      await database.pool.query("UPDATE identity.\"user\" SET state='active' WHERE user_id=$1", [owner.userId]);
    }
    const closing = randomUUID();
    await database.pool.query(`INSERT INTO identity.account_erasure_request (erasure_id, user_id, requested_at, execute_at)
      VALUES ($1,$2,clock_timestamp(),clock_timestamp() + interval '30 days')`, [closing, owner.userId]);
    try {
      await due(story.answerId);
      expect((await repository.takeTry("STORY", story.answerId)).outcome).toBe("PAUSED");
    } finally {
      await database.pool.query("UPDATE identity.account_erasure_request SET cancelled_at = clock_timestamp() WHERE erasure_id=$1", [closing]);
    }
    await due(story.answerId);
    expect((await repository.takeTry("STORY", story.answerId)).outcome).toBe("TAKEN");
    expect(await row("STORY", story.answerId)).toMatchObject({ state: "RETRYING", tries: 1 });
  }, 120_000);

  it("a debate in other hands is stored FAILED by the runner, then ends; an erased one ends at once, its rows going in the erasure's own call", async () => {
    const moved = await lateStory("moved");
    const repository = new PostgresLateWorkRunnerRepository(runner);
    await handOver(moved.runId, await anotherAccount());
    await due(moved.answerId);
    expect((await repository.takeTry("STORY", moved.answerId)).outcome).toBe("END_FAILED");
    // Nothing is counted, and the row stays until the FAILED story is stored and the item ended.
    expect(await row("STORY", moved.answerId)).toMatchObject({ state: "RETRYING", tries: 1, wait_minutes: 5 });
    expect(await storeFailedStory(moved.runId, moved.answerId)).toBe("INSERTED");
    expect(await repository.end("STORY", moved.answerId, "ENDED", "FAILED_STORED")).toBe("RECORDED");
    expect(await row("STORY", moved.answerId)).toMatchObject({ state: "ENDED", end_reason: "FAILED_STORED" });

    const story = await lateStory("erased");
    await expect(erasure.query("SELECT identity.forget_erased_debate_late_work($1)", [story.runId])).rejects.toMatchObject({ code: "55000" });
    await database.pool.query("INSERT INTO serve.private_run_erasure_tombstone (run_id,completed_at,destroyed_key_count,already_absent_key_count) VALUES ($1,clock_timestamp(),1,0)",
      [story.runId]);
    await due(story.answerId);
    expect((await repository.takeTry("STORY", story.answerId)).outcome).toBe("ENDED");
    expect(await row("STORY", story.answerId)).toMatchObject({ state: "ENDED", end_reason: "GONE", has_content: false });
    // Nothing new is kept for a debate that is erased.
    expect(await repository.open({ kind: "REPORT", itemId: randomUUID(), runId: story.runId, failureCode: "INVESTIGATION_REPORT_CHECK_UNAVAILABLE",
      step: "answer:1.story:0.ladder:1", baseSubject: "investigation-report:test", answerVersion: null, investigationId: randomUUID(), reportVersion: 1, material: null })).toBe("NOT_LIVE");
    expect((await erasure.query<{ n: number }>("SELECT identity.forget_erased_debate_late_work($1) AS n", [story.runId])).rows[0]!.n).toBe(1);
    expect(await row("STORY", story.answerId)).toBeUndefined();
  }, 120_000);

  it("a late report never takes a newer closing's place: the ordinary list leaves it out, and its own list hands it over when due", async () => {
    const late = await closedInvestigation("listed");
    const fresh = await closedInvestigation("fresh");
    const repository = new PostgresLateWorkRunnerRepository(runner);
    expect(await repository.open({ kind: "REPORT", itemId: late.reportId, runId: late.runId, failureCode: "INVESTIGATION_REPORT_CHECK_UNAVAILABLE",
      step: "answer:1.story:0.ladder:1", baseSubject: "investigation-report:test", answerVersion: null, investigationId: late.investigationId, reportVersion: 1, material: null })).toBe("OPENED");
    const ordinary = (await new PostgresInvestigationReportRunnerRepository(runner).readUnreported(100)).map((closing) => closing.investigationId);
    expect(ordinary).toContain(fresh.investigationId);
    expect(ordinary).not.toContain(late.investigationId);
    expect((await repository.readReportsDue(50)).map((closing) => closing.investigationId)).not.toContain(late.investigationId);
    await due(late.reportId);
    expect((await repository.readReportsDue(50)).find((closing) => closing.investigationId === late.investigationId))
      .toMatchObject({ reportVersion: 1, rootRunId: late.runId });
  }, 120_000);

  it("a given-up report is stored FAILED and stays with the team for 30 days or until written again; a reopened investigation ends its late report", async () => {
    const report = await closedInvestigation("given-up");
    const repository = new PostgresLateWorkRunnerRepository(runner);
    await repository.open({ kind: "REPORT", itemId: report.reportId, runId: report.runId, failureCode: "INVESTIGATION_REPORT_CHECK_UNAVAILABLE",
      step: "answer:1.story:0.ladder:1", baseSubject: "investigation-report:test", answerVersion: null, investigationId: report.investigationId, reportVersion: 1, material: null });
    expect(await repository.recordFailure("REPORT", report.reportId, failure("INVESTIGATION_REPORT_ENVELOPE_EXHAUSTED", "answer:1.story:0.ladder:1", true)))
      .toBe("GIVEN_UP");
    // Given up and not stored yet: its own list hands it over so the runner stores the FAILED version.
    expect((await repository.readReportsDue(50)).map((closing) => closing.investigationId)).toContain(report.investigationId);
    expect(await failedReport(report.investigationId, report.reportId)).toBe("RECORDED");
    expect((await repository.readReportsDue(50)).map((closing) => closing.investigationId)).not.toContain(report.investigationId);
    expect((await repository.takeTry("REPORT", report.reportId)).outcome).toBe("SETTLED");
    expect(await row("REPORT", report.reportId)).toMatchObject({ state: "GIVEN_UP" });
    const readOwn = () => inAccountRequest(ownerToken, () => new PostgresLateWorkOwnerRepository(request).readOwn(owner.ownerRef, report.runId));
    expect(await readOwn()).toEqual([expect.objectContaining({ kind: "REPORT", report_version: 1, state: "GIVEN_UP" })]);
    // Its person writes it again: a newer closing; the row ends at the next retention and the page stops saying the team has it.
    await database.pool.query("INSERT INTO identity.investigation_closing (investigation_id, report_version, owner_ref) VALUES ($1,2,$2)",
      [report.investigationId, owner.ownerRef]);
    expect(await readOwn()).toEqual([]);
    expect(await repository.retire(500)).toBeGreaterThanOrEqual(1);
    expect(await row("REPORT", report.reportId)).toMatchObject({ state: "ENDED", end_reason: "WRITTEN_AGAIN" });

    const reopened = await closedInvestigation("reopened");
    await repository.open({ kind: "REPORT", itemId: reopened.reportId, runId: reopened.runId, failureCode: "INVESTIGATION_REPORT_CHECK_UNAVAILABLE",
      step: "answer:1.story:0.ladder:1", baseSubject: "investigation-report:test", answerVersion: null, investigationId: reopened.investigationId, reportVersion: 1, material: null });
    await database.pool.query("UPDATE identity.investigation_closing SET reopened_at = clock_timestamp() WHERE investigation_id=$1", [reopened.investigationId]);
    expect((await repository.takeTry("REPORT", reopened.reportId)).outcome).toBe("SETTLED");
    expect(await row("REPORT", reopened.reportId)).toMatchObject({ state: "ENDED", end_reason: "REOPENED" });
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
    expect(await row("STORY", story.answerId)).toMatchObject({ state: "RETRYING", round: 2, round_tries: 0, pressed: true, given_up_reason: null });
    expect((await repository.readStoriesDue(50)).map((item) => item.item_id)).toContain(story.answerId);
    // The same operation again, and another press while its try is queued: nothing twice.
    expect(await pressOf("STORY", story.answerId, operation)).toEqual({ outcome: "ALREADY", round: 2 });
    expect(await pressOf("STORY", story.answerId, randomUUID())).toEqual({ outcome: "ALREADY", round: 2 });
    expect(await pressOf("STORY", randomUUID(), randomUUID())).toEqual({ outcome: "NOT_FOUND", round: null });
    // A report given up was stored FAILED and its person may write it again: the team does not press it.
    const report = await closedInvestigation("not-pressed");
    expect(await repository.open({ kind: "REPORT", itemId: report.reportId, runId: report.runId, failureCode: "INVESTIGATION_REPORT_CHECK_UNAVAILABLE",
      step: "answer:1.story:0.ladder:1", baseSubject: "investigation-report:test", answerVersion: null, investigationId: report.investigationId, reportVersion: 1, material: null })).toBe("OPENED");
    expect(await repository.recordFailure("REPORT", report.reportId, failure("INVESTIGATION_REPORT_ENVELOPE_EXHAUSTED", "answer:1.story:0.ladder:1", true)))
      .toBe("GIVEN_UP");
    expect(await pressOf("REPORT", report.reportId, randomUUID())).toEqual({ outcome: "NOT_STUCK", round: 1 });
  }, 120_000);

  it("30 days after a story gave up its material goes: listed once more so its FAILED story is stored, a press answers it is gone, the list leaves it", async () => {
    const story = await lateStory("expired");
    const repository = new PostgresLateWorkRunnerRepository(runner);
    await dayOver(story.answerId);
    expect((await repository.takeTry("STORY", story.answerId)).outcome).toBe("GIVEN_UP");
    expect((await repository.readStoriesDue(50)).map((item) => item.item_id)).not.toContain(story.answerId);
    await monthOn(story.answerId);
    expect((await repository.readStoriesDue(50)).map((item) => item.item_id)).toContain(story.answerId);
    expect((await repository.takeTry("STORY", story.answerId)).outcome).toBe("EXPIRED");
    expect((await database.pool.query<{ pressed: { outcome: string } }>("SELECT identity.press_late_work_internal('STORY',$1,$2,$3) AS pressed",
      [story.answerId, randomUUID(), randomUUID()])).rows[0]!.pressed.outcome).toBe("MATERIAL_GONE");
    const listed = async () => ((await database.pool.query<{ items: Array<Record<string, unknown>> }>("SELECT identity.late_work_list_internal(30) AS items"))
      .rows[0]!.items).map((item) => item.item_id);
    expect(await listed()).not.toContain(story.answerId);
    // The runner stores the ordinary FAILED story and ends the item: its material goes and it stays off the list.
    expect(await storeFailedStory(story.runId, story.answerId)).toBe("INSERTED");
    expect(await repository.end("STORY", story.answerId, "ENDED", "EXPIRED")).toBe("RECORDED");
    expect(await row("STORY", story.answerId)).toMatchObject({ state: "ENDED", end_reason: "EXPIRED", has_content: false });
    expect(await listed()).not.toContain(story.answerId);
    // 30 days after it ended, the row itself goes.
    await monthOn(story.answerId);
    expect(await repository.retire(500)).toBeGreaterThanOrEqual(1);
    expect(await row("STORY", story.answerId)).toBeUndefined();
  }, 120_000);

  it("the person's pages read their own late items, nobody else's; the estimate never holds a late story among the unfinished debates", async () => {
    const story = await lateStory("read");
    const readAs = (token: string | null, ownerRef: string) => inAccountRequest(token, () => new PostgresLateWorkOwnerRepository(request).readOwn(ownerRef, story.runId));
    expect(await readAs(ownerToken, owner.ownerRef)).toEqual([{ kind: "STORY", item_id: story.answerId, answer_version: 1, investigation_id: null,
      report_version: null, state: "RETRYING" }]);
    expect(await readAs(other.token, owner.ownerRef)).toEqual([]);
    expect(await readAs(other.token, other.ownerRef)).toEqual([]);
    // Their own reports on a public page: none here, and nothing for anyone else's connection.
    expect(await inAccountRequest(ownerToken, () => new PostgresLateWorkOwnerRepository(request).readOwnPublicReports(owner.ownerRef, randomUUID()))).toEqual([]);
    expect(await inAccountRequest(other.token, () => new PostgresLateWorkOwnerRepository(request).readOwnPublicReports(owner.ownerRef, randomUUID()))).toEqual([]);
    const late = async () => (await system.query<{ late: boolean }>("SELECT identity.run_story_is_late($1) AS late", [story.runId])).rows[0]!.late;
    expect(await late()).toBe(true);
    await dayOver(story.answerId);
    expect((await new PostgresLateWorkRunnerRepository(runner).takeTry("STORY", story.answerId)).outcome).toBe("GIVEN_UP");
    expect(await late()).toBe(true);
    expect(await readAs(ownerToken, owner.ownerRef)).toEqual([expect.objectContaining({ state: "GIVEN_UP" })]);
    await new PostgresLateWorkRunnerRepository(runner).end("STORY", story.answerId, "ENDED", "GONE");
    expect(await late()).toBe(false);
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
    for (const body of ["identity.late_work_list_internal(integer)", "identity.press_late_work_internal(text,uuid,uuid,uuid)",
      "identity.late_work_site_share_internal(uuid[])"]) {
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
      await expect(api.query("SELECT staff.press_late_work($1::jsonb,$2,'STORY',$3,$4,'{}'::jsonb,true)", [context, `sha256:${"0".repeat(64)}`, randomUUID(), randomUUID()]))
        .rejects.toThrow();
      await expect(api.query("SELECT staff.read_site_share($1::jsonb,$2,$3::uuid[])", [context, `sha256:${"0".repeat(64)}`, [randomUUID()]])).rejects.toThrow();
    } finally {
      await api.end();
    }
    for (const door of ["staff.read_late_work(jsonb,text,integer,boolean)", "staff.press_late_work(jsonb,text,text,uuid,uuid,jsonb,boolean)",
      "staff.read_site_share(jsonb,text,uuid[])"]) {
      expect((await database.pool.query<{ owner: string }>("SELECT pg_get_userbyid(proowner) AS owner FROM pg_proc WHERE oid = $1::regprocedure", [door])).rows[0]!.owner)
        .toBe("debateai_staff_security_owner");
    }
  }, 120_000);

  it("the list the team reads: ids, codes, counts, times and why it stopped or ended, never the account or the material", async () => {
    const story = await lateStory("listed");
    const listed = ((await database.pool.query<{ items: Array<Record<string, unknown>> }>("SELECT identity.late_work_list_internal(30) AS items")).rows[0]!.items)
      .find((item) => item.item_id === story.answerId)!;
    expect(Object.keys(listed).sort()).toEqual(["answer_version", "end_reason", "first_failed_at", "given_up_reason", "investigation_id", "item_id", "kind",
      "last_failure_code", "last_failure_step", "last_tried_at", "mail_state", "next_try_at", "pressed_at", "pressed_by", "report_version", "round", "run_id",
      "state", "state_at", "tries"]);
    expect(listed).toMatchObject({ kind: "STORY", run_id: story.runId, state: "RETRYING", tries: 1, last_failure_step: "round:1" });
  }, 120_000);

  it("the account's deletion takes its rows", async () => {
    const leaving = { userId: randomUUID(), ownerRef: randomUUID() };
    await database.pool.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,phone_ciphertext,
        password_hash,pseudonym,audit_token,owner_ref,state,adult_affirmed_at,created_at)
      VALUES ($1,$2,'{}'::jsonb,'{}'::jsonb,NULL,'test-password-hash',$3,$4,$5,'active',now(),now())`,
    [leaving.userId, randomBytes(32), `leaving-${randomUUID()}`, randomUUID(), leaving.ownerRef]);
    await database.pool.query(`INSERT INTO identity.late_work(kind,item_id,run_id,owner_ref,investigation_id,report_version,first_failed_at,round_started_at,tries,
        round_tries,last_tried_at,last_failure_code,last_failure_step,base_subject,next_try_at,state,state_at)
      VALUES('REPORT',$1,$2,$3,$4,1,now(),now(),1,1,now(),'INVESTIGATION_REPORT_CHECK_UNAVAILABLE','answer:1.story:0.ladder:1','investigation-report:test',now(),
        'RETRYING',now())`,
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

/* ------------------------------------------------------------------------------------------------ who pays, and who presses */

const hash = (value: string = randomUUID()) => `sha256:${createHash("sha256").update(value).digest("hex")}`;
type Actor = Readonly<{ userId: string; sessionId: string; staffId: string; privilegeId: string; context: Record<string, unknown> }>;

/** Rows written with their triggers off, as the runner's definers and the ledger's writers would have written them. */
async function seeded(statements: ReadonlyArray<readonly [string, readonly unknown[]]>): Promise<void> {
  const seed = await database.pool.connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    for (const [sql, values] of statements) await seed.query(sql, [...values]);
    await seed.query("COMMIT");
  } finally {
    seed.release();
  }
}

/** A staff member as the staff ceremony leaves one, with its privilege session (0235's own fixture); the Owner holds TEAM_GRANT and the designation. */
async function staffActor(api: Pool, designated: boolean): Promise<Actor> {
  const userId = randomUUID(), sessionId = randomUUID(), staffId = randomUUID(), privilegeId = randomUUID(), q = database.pool;
  await q.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,password_hash,pseudonym,state,adult_affirmed_at)
    VALUES($1,$2,'{}','{}','fixture-password',$3,'active',now())`, [userId, createHash("sha256").update(userId).digest(), userId]);
  await q.query(`INSERT INTO identity.mfa_factor(mfa_factor_id,user_id,factor_type,secret_ciphertext,state,created_at,verified_at,last_accepted_step)
    VALUES($1,$2,'totp','{}','active',now(),now(),1)`, [randomUUID(), userId]);
  await q.query("INSERT INTO identity.channel_binding(user_id,channel_type,address_ciphertext,state,created_at,verified_at) VALUES($1,'email','{}','verified',now(),now())", [userId]);
  await q.query(`INSERT INTO identity.session(session_id,user_id,token_hash,csrf_token_hash,binding_context,idle_expires_at,absolute_expires_at,last_mfa_at)
    VALUES($1,$2,$3,$4,'{}',now()+interval '1 hour',now()+interval '2 hours',now())`, [sessionId, userId, hash(sessionId), hash("csrf" + sessionId)]);
  await q.query("INSERT INTO staff.subject(staff_id,user_id,capabilities) VALUES($1,$2,$3)", [staffId, userId,
    designated ? ["TEAM_READ", "TEAM_INVITE", "TEAM_GRANT", "TEAM_DISABLE", "AUDIT_READ", "EMERGENCY_DISABLE"] : ["TEAM_READ", "AUDIT_READ", "EMERGENCY_DISABLE"]]);
  if (designated) {
    await q.query("UPDATE staff.owner_designation SET active=false WHERE active");
    await q.query("INSERT INTO staff.owner_designation(staff_id) VALUES($1)", [staffId]);
  }
  await q.query(`INSERT INTO staff.privilege_session(privilege_session_id,staff_id,user_id,ordinary_session_id,token_hash,csrf_token_hash,security_epoch,account_security_epoch,grant_revision,idle_expires_at,absolute_expires_at)
    VALUES($1,$2,$3,$4,$5,$6,0,0,0,now()+interval '15 minutes',now()+interval '2 hours')`, [privilegeId, staffId, userId, sessionId, hash(privilegeId), hash("staff-csrf" + privilegeId)]);
  const context = (await api.query("SELECT staff.read_context($1,$2,$3) AS context", [userId, sessionId, hash(privilegeId)])).rows[0].context as Record<string, unknown>;
  return { userId, sessionId, staffId, privilegeId, context };
}

describe("0242: who pays for a late item's tries, and who may press Try again", () => {
  let api: Pool;
  let ownerStaff: Actor;
  let member: Actor;
  let gifted: Actor;
  beforeAll(async () => {
    api = createPool(logins.url("DATABASE_URL"));
    ownerStaff = await staffActor(api, true);
    member = await staffActor(api, false);
    gifted = await staffActor(api, false);
    // The Owner's gift of "may read AI work" (0235), as its own door writes it.
    await database.pool.query(`INSERT INTO staff.ai_work_reader (staff_id, granted_by_staff_id, granted_designation_id, granted_operation_id)
      VALUES ($1,$2,(SELECT designation_id FROM staff.owner_designation WHERE active),$3)`, [gifted.staffId, ownerStaff.staffId, randomUUID()]);
  }, 120_000);
  afterAll(async () => { await api?.end(); });

  it("the person's month counts each step once: a later try's repeats are the site's; the Owner's read shows the site's share, and the two add up", async () => {
    const base = `work-${randomUUID()}`;
    const story = await lateStory("who-pays", base);
    await seeded([[`INSERT INTO billing.run_charge_scope (run_id, owner_ref, plan_id, entitlement_event_id, admitted_at, funding_kind)
      VALUES ($1,$2,'PLUS',$3,clock_timestamp() - interval '1 hour','SUBSCRIPTION')`, [story.runId, owner.ownerRef, randomUUID()]]]);
    // The first write (two steps), a second try repeating both, and a third try repeating both and reaching a step of its own.
    // The first write's storyteller at round 3 timed out (charged as unanswered, never the person's): the second try's answer there is the
    // person's first at that step, and only the third try's is a repeat.
    const calls: Array<readonly [string, string, number, string]> = [[base, "STORY:STORYTELLER:1", 100, "STORY"], [base, "STORY:CHECKER:1", 20, "STORY"],
      [base, "STORY:STORYTELLER:3", 30, "STORY_UNANSWERED"],
      [`${base}:try-2`, "STORY:STORYTELLER:1", 100, "STORY"], [`${base}:try-2`, "STORY:CHECKER:1", 20, "STORY"], [`${base}:try-2`, "STORY:STORYTELLER:3", 30, "STORY"],
      [`${base}:try-3`, "STORY:STORYTELLER:1", 100, "STORY"], [`${base}:try-3`, "STORY:CHECKER:1", 20, "STORY"], [`${base}:try-3`, "STORY:STORYTELLER:2", 50, "STORY"],
      [`${base}:try-3`, "STORY:STORYTELLER:3", 30, "STORY"]];
    for (const [subject, site, micros, source] of calls) {
      const attemptId = randomUUID();
      await seeded([
        [`INSERT INTO ledger.ledger_entry (sequence, run_id, attempt_id, action_kind, call_site_key, subject_item_id, stance_at_action, outcome, actor_ref,
            input_hash, contract_hash, started_at, finished_at)
          VALUES (ledger.allocate_sequence(),$1,$2,'MODEL_CALL',$3,$4,'UNASSIGNED','OK','provider:a','input','contract',clock_timestamp(),clock_timestamp())`,
        [story.runId, attemptId, site, subject]],
        [`INSERT INTO ledger.model_spend (spend_id,spend_source,run_id,provider_ref,charged_on,charge_micros,input_tokens,output_tokens,attempt_id)
          VALUES ($1,$5,$2,'provider:a',current_date,$3,10,5,$4)`, [randomUUID(), story.runId, micros, attemptId, source]]]);
    }
    const month = () => new PostgresModelSpendStore(database.pool).readOwnerSpentMicros(owner.ownerRef, new Date(Date.now() - 86_400_000), new Date(Date.now() + 60_000));
    const before = await month();
    // The runner hands the site its share: the four repeats of the two first steps and the third try's repeat at round 3; the second
    // try's answer at round 3 and the third try's new step stay the person's.
    expect(await settleLateSiteShare(runner, story.runId, base)).toBe(270);
    expect(await month()).toBe(before - 270);
    // Handed once: a second hand-over writes nothing new.
    expect(await settleLateSiteShare(runner, story.runId, base)).toBe(270);
    expect((await database.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM ledger.model_spend_call_waiver WHERE run_id=$1", [story.runId])).rows[0]!.n).toBe(5);
    expect(await month()).toBe(before - 270);
    // The Owner's read: the late repeats alone, never the unanswered call (which no person pays) nor a first write's call.
    const share = await new PostgresLateWorkStaffRepository(api).readSiteShare(ownerStaff.context as never, hash(ownerStaff.sessionId), [story.runId]);
    expect(share).toEqual({ site: { charge_micros: 270, charges: 5 } });
    // The Owner's alone: a member, even one given "may read AI work", is refused by the database.
    for (const actor of [member, gifted]) {
      await expect(new PostgresLateWorkStaffRepository(api).readSiteShare(actor.context as never, hash(actor.sessionId), [story.runId]))
        .rejects.toThrow("STAFF_AUTHORITY_INVALID");
    }
  }, 120_000);

  it("a story's try is taken only on a fresh grant of room: none, it waits uncounted; a grant holds the room until taken or two minutes pass", async () => {
    const repository = new PostgresLateWorkRunnerRepository(runner);
    const room = new PostgresLateWorkRoomRepository(system);
    const grant = async (item: string) => (await room.openGrant()).grant(item);
    const running = async (runId: string) => (await system.query<{ on: boolean }>("SELECT identity.run_story_late_try_running($1) AS on", [runId])).rows[0]!.on;
    const story = await lateStory("granted");
    await asideFrom([story.answerId]);
    await database.pool.query("UPDATE identity.late_work SET next_try_at = clock_timestamp() - interval '1 second' WHERE item_id=$1", [story.answerId]);
    // Due, but the runner has not asked: nothing is granted.
    expect((await room.readRoomDue(50)).map((item) => item.item_id)).not.toContain(story.answerId);
    expect(await grant(story.answerId)).toBe("NOT_DUE");
    expect((await repository.takeTry("STORY", story.answerId)).outcome).toBe("NO_ROOM");
    expect(await row("STORY", story.answerId)).toMatchObject({ tries: 1, round_tries: 1 });
    expect((await room.readRoomDue(50)).map((item) => item.item_id)).toContain(story.answerId);
    expect(await grant(story.answerId)).toBe("GRANTED");
    // Held from the grant; a second grant of the same item is not given while the first is fresh.
    expect(await running(story.runId)).toBe(true);
    expect(await grant(story.answerId)).toBe("NOT_DUE");
    expect((await room.readRoomDue(50)).map((item) => item.item_id)).not.toContain(story.answerId);
    // Unused, the grant lapses and frees its room; a fresh one is taken.
    await database.pool.query("UPDATE identity.late_work SET room_granted_at = clock_timestamp() - interval '3 minutes' WHERE item_id=$1", [story.answerId]);
    expect(await running(story.runId)).toBe(false);
    expect((await repository.takeTry("STORY", story.answerId)).outcome).toBe("NO_ROOM");
    expect(await grant(story.answerId)).toBe("GRANTED");
    expect((await repository.takeTry("STORY", story.answerId)).outcome).toBe("TAKEN");
    expect(await running(story.runId)).toBe(true);
  }, 120_000);

  it("grants follow the runner: one at a time, only what it asked for lately, none after one ran out untaken until it asks again, none for a paused account", async () => {
    const repository = new PostgresLateWorkRunnerRepository(runner);
    const room = new PostgresLateWorkRoomRepository(system);
    const grant = async (item: string) => (await room.openGrant()).grant(item);
    const listed = async () => (await room.readRoomDue(50)).map((item) => item.item_id);
    const first = await lateStory("paced-1");
    const second = await lateStory("paced-2");
    await asideFrom([first.answerId, second.answerId]);
    await database.pool.query("UPDATE identity.late_work SET next_try_at = clock_timestamp() - interval '1 second' WHERE item_id = ANY($1::uuid[])",
      [[first.answerId, second.answerId]]);
    for (const story of [first, second]) expect((await repository.takeTry("STORY", story.answerId)).outcome).toBe("NO_ROOM");
    expect(await listed()).toEqual(expect.arrayContaining([first.answerId, second.answerId]));
    // One at a time: while the first grant is fresh and not taken, nothing else is listed or granted.
    expect(await grant(first.answerId)).toBe("GRANTED");
    expect(await listed()).toEqual([]);
    expect(await grant(second.answerId)).toBe("NOT_DUE");
    // The first grant ran out untaken (the runner was busy): the second's ask, made before that, is not granted.
    await database.pool.query("UPDATE identity.late_work SET room_granted_at = clock_timestamp() - interval '150 seconds' WHERE item_id=$1", [first.answerId]);
    await database.pool.query("UPDATE identity.late_work SET room_asked_at = clock_timestamp() - interval '60 seconds' WHERE item_id=$1", [second.answerId]);
    expect(await listed()).not.toContain(second.answerId);
    expect(await grant(second.answerId)).toBe("NOT_DUE");
    // The runner asks again after it ran out: granted.
    expect((await repository.takeTry("STORY", second.answerId)).outcome).toBe("NO_ROOM");
    expect(await listed()).toContain(second.answerId);
    expect(await grant(second.answerId)).toBe("GRANTED");
    expect((await repository.takeTry("STORY", second.answerId)).outcome).toBe("TAKEN");
    // While its try runs nothing more is granted, though the runner asks: it writes one story at a time.
    expect((await repository.takeTry("STORY", first.answerId)).outcome).toBe("NO_ROOM");
    expect(await listed()).toEqual([]);
    expect(await grant(first.answerId)).toBe("NOT_DUE");
    expect(await repository.recordFailure("STORY", second.answerId, failure("STORY_TRANSPORT_DEATH", "round:1"))).toBe("RETRYING");
    expect(await listed()).toContain(first.answerId);
    // An ask older than a grant's life is not granted: the runner is no longer there to take it.
    await database.pool.query("UPDATE identity.late_work SET room_granted_at = NULL, room_asked_at = clock_timestamp() - interval '3 minutes' WHERE item_id=$1",
      [first.answerId]);
    expect(await listed()).not.toContain(first.answerId);
    // An account that does not hold is neither listed nor granted, though the runner asked.
    expect((await repository.takeTry("STORY", first.answerId)).outcome).toBe("NO_ROOM");
    try {
      await database.pool.query("UPDATE identity.\"user\" SET state='suspended' WHERE user_id=$1", [owner.userId]);
      expect(await listed()).not.toContain(first.answerId);
      expect(await grant(first.answerId)).toBe("NOT_DUE");
    } finally {
      await database.pool.query("UPDATE identity.\"user\" SET state='active' WHERE user_id=$1", [owner.userId]);
    }
    expect(await grant(first.answerId)).toBe("GRANTED");
    // A grant not committed (its transaction closed before the grant was sent) is never made.
    await database.pool.query("UPDATE identity.late_work SET room_granted_at = NULL WHERE item_id=$1", [first.answerId]);
    const abandoned = await room.openGrant();
    abandoned.close();
    await expect(abandoned.grant(first.answerId)).rejects.toThrow("LATE_WORK_GRANT_CLOSED");
    expect((await database.pool.query<{ at: Date | null }>("SELECT room_granted_at AS at FROM identity.late_work WHERE item_id=$1", [first.answerId])).rows[0]!.at)
      .toBeNull();
  }, 120_000);

  it("a round the team pressed goes first, oldest press first, in the runner's list and in the room's; then the oldest due", async () => {
    const repository = new PostgresLateWorkRunnerRepository(runner);
    const room = new PostgresLateWorkRoomRepository(system);
    const [olderDue, newerDue, firstPressed, secondPressed] = [await lateStory("due-older"), await lateStory("due-newer"),
      await lateStory("pressed-first"), await lateStory("pressed-second")];
    const ours: readonly string[] = [olderDue, newerDue, firstPressed, secondPressed].map((story) => story.answerId);
    await asideFrom(ours);
    // Two given up, then pressed one after the other: their rounds start now, behind every story overdue for an hour or two.
    for (const story of [firstPressed, secondPressed]) {
      await dayOver(story.answerId);
      expect((await repository.takeTry("STORY", story.answerId)).outcome).toBe("GIVEN_UP");
    }
    for (const story of [firstPressed, secondPressed]) {
      expect((await database.pool.query<{ pressed: { outcome: string } }>("SELECT identity.press_late_work_internal('STORY',$1,$2,$3) AS pressed",
        [story.answerId, randomUUID(), randomUUID()])).rows[0]!.pressed.outcome).toBe("PRESSED");
    }
    await database.pool.query("UPDATE identity.late_work SET next_try_at = clock_timestamp() - interval '2 hours' WHERE item_id=$1", [olderDue.answerId]);
    await database.pool.query("UPDATE identity.late_work SET next_try_at = clock_timestamp() - interval '1 hour' WHERE item_id=$1", [newerDue.answerId]);
    const order = (items: readonly { item_id: string }[]) => items.map((item) => item.item_id).filter((id) => ours.includes(id));
    const expected = [firstPressed, secondPressed, olderDue, newerDue].map((story) => story.answerId);
    expect(order(await repository.readStoriesDue(50))).toEqual(expected);
    // The runner asks for each in that order; the room's list (the loop grants its first) keeps it.
    for (const id of expected) expect((await repository.takeTry("STORY", id)).outcome).toBe("NO_ROOM");
    expect(order(await room.readRoomDue(50))).toEqual(expected);
  }, 120_000);

  it("a try whose runner died stops holding room 30 minutes after its last call and is given back by the sweep; a try still calling keeps its lease", async () => {
    const repository = new PostgresLateWorkRunnerRepository(runner);
    const room = new PostgresLateWorkRoomRepository(system);
    const running = async (runId: string) => (await system.query<{ on: boolean }>("SELECT identity.run_story_late_try_running($1) AS on", [runId])).rows[0]!.on;
    const base = `work-${randomUUID()}`;
    const [dead, calling, waiting] = [await lateStory("dead"), await lateStory("calling", base), await lateStory("waiting")];
    await asideFrom([dead.answerId, calling.answerId, waiting.answerId]);
    for (const story of [dead, calling]) {
      await due(story.answerId);
      expect((await repository.takeTry("STORY", story.answerId)).outcome).toBe("TAKEN");
      expect(await running(story.runId)).toBe(true);
    }
    // Both were taken 31 minutes ago; one of them had a call finish 5 minutes ago.
    await database.pool.query(`UPDATE identity.late_work SET last_taken_at = now() - interval '31 minutes',
      next_try_at = now() - interval '31 minutes' + interval '2 hours' WHERE item_id = ANY($1::uuid[])`, [[dead.answerId, calling.answerId]]);
    await seeded([[`INSERT INTO ledger.ledger_entry (sequence, run_id, attempt_id, action_kind, call_site_key, subject_item_id, stance_at_action, outcome, actor_ref,
        input_hash, contract_hash, started_at, finished_at)
      VALUES (ledger.allocate_sequence(),$1,$2,'MODEL_CALL','STORY:STORYTELLER:1',$3,'UNASSIGNED','OK','provider:a','input','contract',
        clock_timestamp() - interval '6 minutes',clock_timestamp() - interval '5 minutes')`, [calling.runId, randomUUID(), `${base}:try-2`]]]);
    expect([await running(dead.runId), await running(calling.runId)]).toEqual([false, true]);
    // A story's try still running keeps the room's list empty; once the runner's sweep gives the dead one back, nothing else does.
    await database.pool.query("UPDATE identity.late_work SET next_try_at = clock_timestamp() - interval '1 second' WHERE item_id=$1", [waiting.answerId]);
    expect((await repository.takeTry("STORY", waiting.answerId)).outcome).toBe("NO_ROOM");
    expect(await room.readRoomDue(50)).toEqual([]);
    expect(await repository.retire(200)).toBeGreaterThanOrEqual(1);
    expect(await row("STORY", dead.answerId)).toMatchObject({ state: "RETRYING", tries: 1, wait_minutes: 0 });
    expect((await row("STORY", calling.answerId))!.wait_minutes).toBe(89);
    // The one still calling ends; the list opens again.
    expect(await repository.recordFailure("STORY", calling.answerId, failure("STORY_TRANSPORT_DEATH", "round:1"))).toBe("RETRYING");
    expect((await room.readRoomDue(50)).map((item) => item.item_id)).toContain(waiting.answerId);
  }, 120_000);

  it("a handover is marked up to the take it read, never later: a runner that died mid-try is handed over after its day, a take meanwhile stays owed", async () => {
    const base = `work-${randomUUID()}`;
    const story = await lateStory("died", base);
    const repository = new PostgresLateWorkRunnerRepository(runner);
    const owed = async () => (await repository.readSiteOwed(50)).filter((item) => item.item_id === story.answerId);
    const waivers = async () => (await database.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM ledger.model_spend_call_waiver WHERE run_id=$1",
      [story.runId])).rows[0]!.n;
    const charged = async (subject: string) => {
      const attemptId = randomUUID();
      await seeded([
        [`INSERT INTO ledger.ledger_entry (sequence, run_id, attempt_id, action_kind, call_site_key, subject_item_id, stance_at_action, outcome, actor_ref,
            input_hash, contract_hash, started_at, finished_at)
          VALUES (ledger.allocate_sequence(),$1,$2,'MODEL_CALL','STORY:STORYTELLER:1',$3,'UNASSIGNED','OK','provider:a','input','contract',clock_timestamp(),clock_timestamp())`,
        [story.runId, attemptId, subject]],
        [`INSERT INTO ledger.model_spend (spend_id,spend_source,run_id,provider_ref,charged_on,charge_micros,input_tokens,output_tokens,attempt_id)
          VALUES ($1,'STORY',$2,'provider:a',current_date,100,10,5,$3)`, [randomUUID(), story.runId, attemptId]]]);
    };
    await charged(base);
    // A try is taken and makes its calls; the runner dies before its handover. While its lease holds, nothing is owed yet.
    await due(story.answerId);
    const taken = await repository.takeTry("STORY", story.answerId);
    expect(taken.outcome).toBe("TAKEN");
    expect(taken.lastTakenAt).toMatch(/^\d{4}-\d{2}-\d{2}T/u);
    await charged(`${base}:try-2`);
    expect(await owed()).toEqual([]);
    // Its day runs out and no later try comes: the sweep lists it, hands the repeat over and marks it up to that take.
    await dayOver(story.answerId);
    expect((await repository.takeTry("STORY", story.answerId)).outcome).toBe("GIVEN_UP");
    expect((await owed()).map((item) => item.last_taken_at)).toEqual([taken.lastTakenAt]);
    const sweep = { repository, log: () => undefined, settleSiteShare: (runId: string, subject: string) => settleLateSiteShare(runner, runId, subject) };
    await settleOwedSiteShares(sweep);
    expect([await owed(), await waivers()]).toEqual([[], 1]);
    // A mark never runs past the item's own last take, whatever time it is handed.
    expect(await repository.markSiteSettled("STORY", story.answerId, "2999-01-01T00:00:00Z")).toBe("RECORDED");
    expect((await database.pool.query<{ same: boolean }>("SELECT site_settled_at = last_taken_at AS same FROM identity.late_work WHERE item_id=$1",
      [story.answerId])).rows[0]!.same).toBe(true);

    // A take that lands between the sweep's read and its mark stays owed.
    const other = await lateStory("meanwhile");
    await due(other.answerId);
    expect((await repository.takeTry("STORY", other.answerId)).outcome).toBe("TAKEN");
    expect(await repository.recordFailure("STORY", other.answerId, failure("STORY_TRANSPORT_DEATH", "round:1"))).toBe("RETRYING");
    const read = (await repository.readSiteOwed(50)).find((item) => item.item_id === other.answerId)!;
    let second: string | null = null;
    await settleOwedSiteShares({ repository, log: () => undefined, settleSiteShare: async (runId: string) => {
      if (runId === other.runId) {
        await due(other.answerId);
        second = (await repository.takeTry("STORY", other.answerId)).lastTakenAt;
      }
      return 0;
    } });
    expect(second).not.toBeNull();
    expect(second).not.toBe(read.last_taken_at);
    expect((await database.pool.query<{ owes: boolean }>("SELECT site_settled_at < last_taken_at AS owes FROM identity.late_work WHERE item_id=$1",
      [other.answerId])).rows[0]!.owes).toBe(true);
    // Once that try is over it is listed again, with its own take time.
    expect(await repository.recordFailure("STORY", other.answerId, failure("STORY_TRANSPORT_DEATH", "round:1"))).toBe("RETRYING");
    expect((await repository.readSiteOwed(50)).find((item) => item.item_id === other.answerId)?.last_taken_at).toBe(second);
  }, 120_000);

  it("a handover that did not happen is made after the item is over: a crash between the store and the handover, a waiver call that fails once", async () => {
    const base = `work-${randomUUID()}`;
    const story = await lateStory("owed", base);
    const repository = new PostgresLateWorkRunnerRepository(runner);
    await due(story.answerId);
    expect((await repository.takeTry("STORY", story.answerId)).outcome).toBe("TAKEN");
    for (const [subject, micros] of [[base, 100], [`${base}:try-2`, 100]] as const) {
      const attemptId = randomUUID();
      await seeded([
        [`INSERT INTO ledger.ledger_entry (sequence, run_id, attempt_id, action_kind, call_site_key, subject_item_id, stance_at_action, outcome, actor_ref,
            input_hash, contract_hash, started_at, finished_at)
          VALUES (ledger.allocate_sequence(),$1,$2,'MODEL_CALL','STORY:STORYTELLER:1',$3,'UNASSIGNED','OK','provider:a','input','contract',clock_timestamp(),clock_timestamp())`,
        [story.runId, attemptId, subject]],
        [`INSERT INTO ledger.model_spend (spend_id,spend_source,run_id,provider_ref,charged_on,charge_micros,input_tokens,output_tokens,attempt_id)
          VALUES ($1,'STORY',$2,'provider:a',current_date,$3,10,5,$4)`, [randomUUID(), story.runId, micros, attemptId]]]);
    }
    // The try's story was stored and the item ended; the process stopped before its handover.
    expect(await repository.end("STORY", story.answerId, "FINISHED", "WRITTEN")).toBe("RECORDED");
    const owedIds = async () => (await repository.readSiteOwed(50)).map((owed) => owed.item_id);
    expect(await owedIds()).toContain(story.answerId);
    // The sweep's handover of this item fails once (its waiver call refused): still owed, and nothing marked.
    let failures = 1;
    const sweep = { repository, log: () => undefined, settleSiteShare: async (runId: string, subject: string) => {
      if (runId === story.runId && failures-- > 0) throw new Error("waiver down");
      return settleLateSiteShare(runner, runId, subject);
    } };
    await settleOwedSiteShares(sweep);
    expect(await owedIds()).toContain(story.answerId);
    expect((await database.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM ledger.model_spend_call_waiver WHERE run_id=$1", [story.runId])).rows[0]!.n).toBe(0);
    // Made again: the repeat is the site's, and nothing is owed any more.
    await settleOwedSiteShares(sweep);
    expect(await owedIds()).not.toContain(story.answerId);
    expect((await database.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM ledger.model_spend_call_waiver WHERE run_id=$1", [story.runId])).rows[0]!.n).toBe(1);
  }, 120_000);

  it("a try is held by the estimate only while it runs; a money stop is not pressed; the day's emails count claims; a pause ends after 30 days", async () => {
    const repository = new PostgresLateWorkRunnerRepository(runner);
    const running = async (runId: string) => (await system.query<{ on: boolean }>("SELECT identity.run_story_late_try_running($1) AS on", [runId])).rows[0]!.on;
    const story = await lateStory("held");
    expect(await running(story.runId)).toBe(false);
    await due(story.answerId);
    expect((await repository.takeTry("STORY", story.answerId)).outcome).toBe("TAKEN");
    expect(await running(story.runId)).toBe(true);
    expect(await repository.wait("STORY", story.answerId)).toBe("WAITING");
    expect(await running(story.runId)).toBe(false);
    // A story given up for money: the press is refused with its own answer, and nothing starts.
    await due(story.answerId);
    expect((await repository.takeTry("STORY", story.answerId)).outcome).toBe("TAKEN");
    expect(await repository.recordFailure("STORY", story.answerId, failure("STORY_ENVELOPE_EXHAUSTED", "round:0", true))).toBe("GIVEN_UP");
    expect((await database.pool.query<{ pressed: { outcome: string } }>("SELECT identity.press_late_work_internal('STORY',$1,$2,$3) AS pressed",
      [story.answerId, randomUUID(), randomUUID()])).rows[0]!.pressed.outcome).toBe("MONEY_USED");
    expect(await row("STORY", story.answerId)).toMatchObject({ state: "GIVEN_UP", given_up_reason: "FINAL", pressed: false });
    // The day's twenty count claims, not rows: one row claimed three times counts three.
    await database.pool.query("UPDATE identity.late_work SET mail_claim_day = NULL, mail_claims_that_day = 0");
    const mail = new PostgresLateWorkMailRepository(system);
    for (let at = 0; at < 3; at += 1) {
      const claimed = (await mail.claimMail(50)).filter((claim) => claim.item_id === story.answerId);
      expect(claimed, `claim ${String(at + 1)}`).toHaveLength(1);
      await mail.completeMail("STORY", story.answerId, claimed[0]!.claim, false);
    }
    expect((await database.pool.query<{ n: number }>("SELECT mail_claims_that_day::int AS n FROM identity.late_work WHERE item_id=$1 AND mail_claim_day = (now() AT TIME ZONE 'UTC')::date",
      [story.answerId])).rows[0]!.n).toBe(3);
    // Paused for 30 days: the item ends with its ordinary final state.
    const paused = await lateStory("paused-long");
    try {
      await database.pool.query("UPDATE identity.\"user\" SET state='suspended' WHERE user_id=$1", [owner.userId]);
      await due(paused.answerId);
      expect((await repository.takeTry("STORY", paused.answerId)).outcome).toBe("PAUSED");
      await database.pool.query("UPDATE identity.late_work SET paused_since = clock_timestamp() - interval '31 days', next_try_at = clock_timestamp() - interval '1 second' WHERE item_id=$1",
        [paused.answerId]);
      expect((await repository.takeTry("STORY", paused.answerId)).outcome).toBe("END_FAILED");
    } finally {
      await database.pool.query("UPDATE identity.\"user\" SET state='active' WHERE user_id=$1", [owner.userId]);
    }
  }, 120_000);

  it("Try again: a member given \"may read AI work\" presses, audited as themselves; one without it, or while the reading is not offered, is refused by the database; the Owner as before", async () => {
    const pressOf = async (actor: Actor, item: string, offered = true) => {
      const operationId = randomUUID();
      await authorizeStaffAlertFixture(database.pool, operationId);
      const alert = { schema: "staff-alert-v1", event: "GRANT", operationId,
        envelope: { v: 1, keyId: "fixture-key", nonce: "AAAAAAAAAAAAAAAA", tag: "AAAAAAAAAAAAAAAAAAAAAA==", ct: "YQ==" } };
      const pressed = await new PostgresLateWorkStaffRepository(api).press({ context: actor.context as never, tokenHash: hash(actor.sessionId),
        kind: "STORY", itemId: item, operationId, alert, offered });
      return { operationId, pressed };
    };
    const repository = new PostgresLateWorkRunnerRepository(runner);
    const story = await lateStory("member-press");
    await dayOver(story.answerId);
    expect((await repository.takeTry("STORY", story.answerId)).outcome).toBe("GIVEN_UP");
    // A member without the gift, and the gifted member while the server does not offer the reading: refused, nothing done.
    await expect(pressOf(member, story.answerId)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    await expect(pressOf(gifted, story.answerId, false)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    expect(await row("STORY", story.answerId)).toMatchObject({ state: "GIVEN_UP", pressed: false });
    // The gifted member presses: done, and the audit row and the list name them, not the Owner.
    const done = await pressOf(gifted, story.answerId);
    expect(done.pressed).toEqual({ outcome: "PRESSED", round: 2 });
    expect((await database.pool.query<{ actor: string; ticket: string; event: string }>(
      "SELECT actor_staff_id::text AS actor, ticket_ref AS ticket, event_type AS event FROM staff.audit_event WHERE operation_id=$1", [done.operationId])).rows)
      .toEqual([{ actor: gifted.staffId, ticket: `late-work:${story.answerId}`, event: "GRANT" }]);
    const listed = ((await database.pool.query<{ items: Array<Record<string, unknown>> }>("SELECT identity.late_work_list_internal(30) AS items")).rows[0]!.items)
      .find((item) => item.item_id === story.answerId)!;
    expect(listed).toMatchObject({ state: "RETRYING", round: 2, pressed_by: gifted.staffId });
    // The other guards stay: a press while its try is queued does nothing twice.
    expect((await pressOf(gifted, story.answerId)).pressed).toEqual({ outcome: "ALREADY", round: 2 });
    // The Owner, as before.
    const owned = await lateStory("owner-press");
    await dayOver(owned.answerId);
    expect((await repository.takeTry("STORY", owned.answerId)).outcome).toBe("GIVEN_UP");
    const byOwner = await pressOf(ownerStaff, owned.answerId, false);
    expect(byOwner.pressed).toEqual({ outcome: "PRESSED", round: 2 });
    expect((await database.pool.query<{ actor: string }>("SELECT actor_staff_id::text AS actor FROM staff.audit_event WHERE operation_id=$1",
      [byOwner.operationId])).rows).toEqual([{ actor: ownerStaff.staffId }]);
  }, 120_000);
});
