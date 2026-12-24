// tests/integration/right-now-counts-0282.test.ts
// Migration 0282 on real PostgreSQL. A scripted afternoon (tests/support/rightNowAfternoon.ts) runs through the real writer, one pass a
// minute from 09:05 to 15:10 on a driven clock: calls in the call record, checks of the AIs, a line that grows, gates that say what a real
// gate says. The team's read at 14:10 and the emails of 12:55, 14:08 and 14:58 are then what the owner accepted, number for number. Then:
// two writers at once, a pause, the early email once a company a day, who may call what, what no column can hold, the thirty days' removal,
// the reasons of the real waiting line, the step applied twice, and a used-up gate as the real gate program tells it. Data are made up.
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RIGHT_NOW_LIMITS, RightNowPageSchema, type RightNowPage } from "@debateai/contract";
import { PostgresRightNowRepository, PostgresRightNowStaffRepository, createPool, runInRequestScope, setCrossAccountTarget, type Pool } from "@debateai/db";
import { apiOperationalErrorDiagnostic as diagnosticOf } from "../../apps/api/src/index.js";
import { MailDeliveryError, type TemplatedMail } from "../../apps/api/src/mail-channel.js";
import { alarmFactsOf, alarmReadFrom, allClearMail, earlyLimitMail, oneHourMail, sendAlarmMail, tenMinutesMail, type RightNowMail } from "../../apps/api/src/right-now-mail.js";
import { RightNowWriter, gateOfEveryRef, rightNowLineUpOf, type RightNowGateReads, type RightNowWriterOptions } from "../../apps/api/src/right-now-writer.js";
import { registerRightNowRoutes, RightNowHttpError } from "../../apps/api/src/staff/right-now.js";
import { startContentRunFixture, type ContentRunFixture } from "../support/contentRunFixture.js";
import {
  AFTERNOON_GATES, DAY, FULL, MODEL_OF, NEXT_MIDNIGHT, REF_OF, ROSTER, SEARCH, SLOW, WELL, afternoonCalls, afternoonFacts, afternoonGates, at, minutesOf, releaseAt, waitingForAisAt
} from "../support/rightNowAfternoon.js";
import { usedUpGate, type UsedUpMinute } from "../support/rightNowUsedUpGate.js";

const APP = "https://dezbatere.ro", TO = "team-mailbox@example.test";
let fixture: ContentRunFixture;
/** The API's request login, and its system login, which every statement outside a request runs on (as apps/api/src/main.ts joins them). */
let api: Pool, system: Pool;
const db = (): Pool => fixture.database.pool;
const hash = (value: string = randomUUID()) => `sha256:${createHash("sha256").update(value).digest("hex")}`;
const TABLES = ["core.right_now_minute", "core.right_now_waiting", "core.right_now_gate", "core.right_now_calls", "core.right_now_mail"];
const lineUp = rightNowLineUpOf(afternoonGates(() => at("14:10")), { free: ROSTER, premium: ROSTER });
const iso = (clock: string): string => at(clock).toISOString();

type Actor = Readonly<{ sessionId: string; staffId: string; context: Record<string, unknown> }>;
let owner: Actor, member: Actor;
/** A staff member as the staff ceremony leaves one, with its privilege session; the Owner holds the owner designation. */
async function staffActor(designated: boolean): Promise<Actor> {
  const userId = randomUUID(), sessionId = randomUUID(), staffId = randomUUID(), privilegeId = randomUUID(), q = db();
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
  const context = (await runInRequestScope(() => api.query("SELECT staff.read_context($1,$2,$3) AS context", [userId, sessionId, hash(privilegeId)]))).rows[0].context as Record<string, unknown>;
  return { sessionId, staffId, context };
}

/** Rows written with their triggers off, as the product's own functions would have written them. */
async function seeded(statements: ReadonlyArray<readonly [string, readonly unknown[]]>): Promise<void> {
  const seed = await db().connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    for (const [sql, values] of statements) await seed.query(sql, [...values]);
    await seed.query("COMMIT");
  } catch (error) { await seed.query("ROLLBACK"); throw error; } finally { seed.release(); }
}

/** The afternoon's calls in the call record and the web search's own record, its checks, nine running debates, and two earlier days at the limit. */
async function seedAfternoon(): Promise<void> {
  const RUN = randomUUID();
  const midnight = at("00:00").getTime();
  const calls = afternoonCalls().map((call) => ({ ...call, ended: new Date(midnight + call.endedAt * 1000).toISOString(), started: new Date(midnight + (call.endedAt - call.seconds) * 1000).toISOString(), attempt: randomUUID() }));
  const asked = calls.filter((call) => call.gate !== SEARCH);
  const searched = calls.filter((call) => call.gate === SEARCH);
  const checks = [["13:39", SLOW, "HEALTHY", null], ["13:54", SLOW, "HEALTHY", null], ["14:09", SLOW, "ABSENT", "PROVIDER_PROBE_TIMED_OUT"], ["14:05", WELL, "HEALTHY", null]] as const;
  await seeded([
    [`INSERT INTO ledger.ledger_entry (sequence, run_id, attempt_id, action_kind, call_site_key, subject_item_id, stance_at_action, outcome, actor_ref, input_hash, contract_hash, started_at, finished_at)
      SELECT ledger.allocate_sequence(), $1, made.attempt, 'MODEL_CALL', 'JUDGE:' || made.attempt, 'report-1', 'UNASSIGNED', made.outcome, made.ref, 'input', 'contract', made.started, made.ended
      FROM (SELECT * FROM jsonb_to_recordset($2::jsonb) AS row(attempt uuid, outcome text, ref text, started timestamptz, ended timestamptz) ORDER BY ended) AS made`,
      [RUN, JSON.stringify(asked.map((call) => ({ attempt: call.attempt, outcome: call.outcome, ref: REF_OF[call.gate], started: call.started, ended: call.ended })))]],
    [`INSERT INTO identity.web_search (search_id,run_id,owner_ref,path_ref,side,language_kind,language,look_back,outcome,charge_micros,result_count,content_ciphertext,content_attestation,searched_at)
      SELECT row.attempt, $1, $2, 'b1','for','english','en','none','FOUND',1,1,'{}'::jsonb,'\\x00', row.ended FROM jsonb_to_recordset($3::jsonb) AS row(attempt uuid, ended timestamptz)`,
      [RUN, fixture.ownerRef, JSON.stringify(searched)]],
    ...checks.map(([clock, gate, state, code]) => [`INSERT INTO core.provider_probe (provider_ref, maker, state, model_id, failure_code, probed_at) VALUES ($1,'A maker',$2,$3,$4,$5)`,
      [REF_OF[gate], state, state === "HEALTHY" ? "a-model" : null, code, at(clock)]] as const),
    ...Array.from({ length: 9 }, (_, index) => [`INSERT INTO core.work_item (work_item_id,run_id,battery_row_id,node_set,command_key,state,created_at_seq)
      VALUES ($1,$2,'Q1','[]'::jsonb,$3,'READY',ledger.allocate_sequence())`, [randomUUID(), randomUUID(), `right-now:${index}`]] as const),
    ...["2026-12-11", "2026-12-14", "2026-12-08"].flatMap((day) => [
      ["INSERT INTO core.right_now_minute (minute, written_at, release_key) VALUES ($1,$1,'release-before')", [`${day}T15:00:00Z`]] as const,
      [`INSERT INTO core.right_now_gate (minute, gate, day, status, may_reopen, used_share, at_limit, models) VALUES ($1,$2,$3,'AT_LIMIT',false,10000,true,'{}')`, [`${day}T15:00:00Z`, FULL, day]] as const
    ])
  ]);
}

const sent: { at: string; mail: TemplatedMail }[] = [];
const asked: Record<string, number> = {};
let clock = at("09:05");
const channel = { sendTemplated: async (mail: TemplatedMail) => { sent.push({ at: clock.toISOString(), mail }); } };
const repository = () => new PostgresRightNowRepository(api);
const options = (more: Partial<RightNowWriterOptions> = {}): RightNowWriterOptions => ({
  repository: repository(), gates: afternoonGates(() => clock, asked), gateOfRef: gateOfEveryRef(), releaseKey: releaseAt(clock), places: 16, lineUp, diagnosticOf,
  waitingForAis: async (minute) => waitingForAisAt(minute), mail: { channel, to: TO, publicAppUrl: APP }, clock: () => clock, askAgainMs: 0, ...more
});
const page = async (now: string, actor: Actor = member): Promise<RightNowPage> => {
  const handlers = new Map<string, (request: never, reply: never) => Promise<unknown>>();
  registerRightNowRoutes((method, path, handler) => { handlers.set(`${method} ${path}`, handler as never); },
    () => ({ repository: new PostgresRightNowStaffRepository(api), lineUp, diagnosticOf, clock: () => at(now) }),
    () => ({ context: actor.context, baseSession: { tokenHash: hash(actor.sessionId) } }) as never);
  const headers: Record<string, string> = {};
  const answer = await runInRequestScope(() => handlers.get("GET /v1/admin/right-now")!({} as never, { header: (name: string, value: string) => { headers[name] = value; } } as never));
  expect(headers).toEqual({ "Cache-Control": "no-store" });
  return RightNowPageSchema.parse(answer);
};
/** The seconds each pass took, for the cost of the writer. */
const took: number[] = [];

beforeAll(async () => {
  fixture = await startContentRunFixture("right-now-counts");
  await db().query("CREATE ROLE right_now_api LOGIN PASSWORD 'right-now-fixture-only' IN ROLE debateai_runtime,debateai_billing_runtime");
  await db().query("CREATE ROLE right_now_system LOGIN PASSWORD 'right-now-fixture-only' IN ROLE debateai_runtime,debateai_rls_all_accounts");
  const as = (role: string) => { const url = new URL(fixture.database.connectionString); url.username = role; url.password = "right-now-fixture-only"; return createPool(url.toString()); };
  api = as("right_now_api"); system = as("right_now_system");
  setCrossAccountTarget(api, system);
  owner = await staffActor(true);
  member = await staffActor(false);
  await seedAfternoon();
  let writer = new RightNowWriter(options());
  for (let minute = minutesOf("09:05"); minute <= minutesOf("15:10"); minute += 1) {
    const now = `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
    const before = releaseAt(clock);
    clock = new Date(at(now).getTime() + 20);
    if (releaseAt(clock) !== before) writer = new RightNowWriter(options());
    const started = performance.now();
    expect(await writer.pass(), now).toBe("WRITTEN");
    took.push(performance.now() - started);
    // The waiting line's alarm decides when; its emails read the same counts.
    const alarm = ({ "14:08": "TEN_MINUTES", "14:58": "ONE_HOUR", "15:06": "ALL_CLEAR" } as const)[now as "14:08"];
    if (alarm !== undefined) await sendAlarmMail({ repository: repository(), channel, to: TO, publicAppUrl: APP, lineUp, resetsAt: () => NEXT_MIDNIGHT, now: clock, kind: alarm });
  }
}, 900_000);
afterAll(async () => { await api?.end(); await system?.end(); await fixture?.stop(); });

describe("0282: the scripted afternoon, read at 14:10", () => {
  let now: RightNowPage;
  beforeAll(async () => { now = await page("14:10"); });

  it("is, to the letter, the answer the Team page is drawn from in tests/render/right-now-panel.test.tsx", async () => {
    expect(now).toEqual(JSON.parse(await readFile(new URL("../fixtures/right-now-read-1410.json", import.meta.url), "utf8")));
  });

  it("says that a debate waits or starts with one company, who waits, how many run and the day", () => {
    expect([now.read_at, now.as_of, now.stale, now.day, now.resets_at]).toEqual([iso("14:10"), iso("14:10"), false, DAY, NEXT_MIDNIGHT.toISOString()]);
    expect(now.verdict).toMatchObject({ state: "ONE_COMPANY", needed: 2, companies_answering: [WELL], companies_not_answering: [FULL, SLOW] });
    expect(now.verdict.plans.map((plan) => [plan.plan, plan.can_start, plan.can_start_with_one, plan.makers.length, plan.makers_answering.length])).toEqual([["free", false, true, 3, 1], ["premium", false, true, 3, 1]]);
    expect(now.waiting).toEqual({ debates: 4, digs: 2, people: 5, oldest_since: iso("13:58"), ten_minutes_ago: 1, trend: "GROWING", for_other_reasons: { debates: 0, digs: 0 } });
    expect([now.running, now.gates_stopped]).toEqual([{ now: 9, places: 16 }, 0]);
  });
  it("draws the line of the last hour, a point a minute", () => {
    expect([now.line.from, now.line.to, now.line.points.length]).toEqual([iso("13:10"), iso("14:10"), 61]);
    const waited = Object.fromEntries(now.line.points.map((point) => [point.at, point.waiting]));
    expect(["13:10", "13:57", "13:58", "14:00", "14:01", "14:03", "14:05", "14:07", "14:09", "14:10"].map((clock) => waited[iso(clock)])).toEqual([0, 0, 1, 1, 2, 3, 4, 5, 6, 6]);
  });
  it("counts each company's calls in five-minute bars, and why calls were not answered", () => {
    expect(now.companies.map((company) => [company.company, company.kind, company.status, company.since])).toEqual([
      [FULL, "AI", "AT_LIMIT", iso("13:42")], [SLOW, "AI", "TOO_SLOW", iso("13:56")], [WELL, "AI", "ANSWERING", null], [SEARCH, "WEB_SEARCH", "ANSWERING", null]]);
    const [full, slow, well, search] = now.companies;
    const bars = (company: typeof full) => [company!.bars.map((bar) => bar.answered), company!.bars.map((bar) => bar.not_answered)];
    expect(full!.bars.map((bar) => bar.from).filter((_, index) => index === 0 || index === 11)).toEqual([iso("13:10"), iso("14:05")]);
    expect(bars(full)).toEqual([[24, 26, 25, 28, 27, 29, 11, 0, 0, 0, 0, 0], [0, 0, 1, 0, 0, 0, 14, 9, 8, 6, 0, 0]]);
    expect(bars(slow)).toEqual([[18, 20, 19, 21, 20, 22, 21, 19, 14, 8, 6, 5], [0, 1, 0, 0, 1, 0, 1, 3, 7, 13, 13, 11]]);
    expect(bars(well)).toEqual([[15, 16, 15, 17, 16, 18, 17, 22, 24, 26, 25, 27], [0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0]]);
    expect(bars(search)).toEqual([[9, 8, 10, 9, 11, 10, 9, 8, 6, 4, 3, 3], Array(12).fill(0)]);
    expect(full!.last_hour).toEqual({ answered: 170, not_answered: 38, why: [{ why: "AT_LIMIT", calls: 37 }, { why: "TOO_SLOW", calls: 1 }] });
    expect(slow!.last_hour).toEqual({ answered: 193, not_answered: 50, why: [{ why: "TOO_SLOW", calls: 34 }, { why: "BUSY", calls: 16 }] });
    expect(well!.last_hour.why).toEqual([{ why: "TOO_SLOW", calls: 1 }]);
    expect([slow!.seconds, well!.seconds]).toEqual([{ usual: 21, now: 96 }, { usual: 14, now: 14 }]);
    expect(slow!.last_check).toEqual({ at: iso("14:09"), answered: false, why: "TOO_SLOW" });
    expect(slow!.ais).toHaveLength(1);
    expect(slow!.ais[0]!.model).toBe(MODEL_OF[SLOW]);
  });
  it("says how much of its day each company used and when the rest is used up", () => {
    expect(now.companies.map(({ limit }) => [limit.used_percent, limit.with_running_percent, limit.at_limit, limit.nearly, limit.reached_at, limit.early_percent, limit.forecast, limit.days_at_limit])).toEqual([
      [100, 100, true, false, iso("13:42"), 80, { kind: "USED_UP", at: null }, 3], [61, 61, false, false, null, 80, { kind: "LASTS_THE_DAY", at: null }, 0],
      [58, 58, false, false, null, 80, { kind: "RUNS_OUT", at: iso("20:30") }, 0], [23, 23, false, false, null, 80, { kind: "LASTS_THE_DAY", at: null }, 0]]);
  });
  it("tells the day's changes in order, with the companies that still answered", () => {
    const quiet = { company: null, reason: null, still_answering: [WELL], email: null, until: null };
    expect(now.changes).toEqual([
      { ...quiet, at: iso("09:12"), kind: "UPLOAD", still_answering: [] },
      { ...quiet, at: iso("12:55"), kind: "LIMIT_80", company: FULL, still_answering: [FULL, SLOW, WELL], email: "EARLY" },
      { ...quiet, at: iso("13:42"), kind: "LIMIT_REACHED", company: FULL, still_answering: [SLOW, WELL] },
      { ...quiet, at: iso("13:56"), kind: "STOPPED_ANSWERING", company: SLOW, reason: "TOO_SLOW" },
      { ...quiet, at: iso("13:58"), kind: "LINE_STARTED" },
      { ...quiet, at: new Date(at("14:08").getTime() + 20).toISOString(), kind: "EMAIL_SENT", email: "TEN_MINUTES" }]);
  });
  it("gives the facts of what the team can do, in order", () => {
    const brings = { kind: "ENOUGH", state: "ONLY_JUST", plans: ["free", "premium"] };
    expect(now.actions).toEqual([
      { when: "NOW", kind: "RAISE_LIMIT_TODAY", company: FULL, reason: "AT_LIMIT", last_check: null, days_at_limit: null, brings },
      { when: "MAY_FIX_ITSELF", kind: "WAIT_FOR_COMPANY", company: SLOW, reason: "TOO_SLOW", last_check: { at: iso("14:09"), answered: false, why: "TOO_SLOW" }, days_at_limit: null, brings },
      { when: "NEXT_TIME", kind: "MORE_ROOM_FOR_GOOD", company: FULL, reason: "AT_LIMIT", last_check: null, days_at_limit: 3, brings: null }]);
  });
});

describe("0282: the emails of the afternoon", () => {
  const params = (mail: RightNowMail) => ({ subject: mail.subject, headline: mail.headline, body: JSON.stringify(mail.blocks) });
  // The same emails composed from the script itself, without a database (tests/unit/right-now-mail.test.ts holds them word for word).
  const scripted = (now: string) => alarmFactsOf(afternoonFacts(now), lineUp, at(now), NEXT_MIDNIGHT);

  it("four went out: early at 12:55, then ten minutes, one hour and the all clear when the alarm asked", () => {
    expect(sent.map((one) => [one.at.slice(11, 16), one.mail.to, one.mail.templateId, one.mail.params.headline])).toEqual([
      ["10:55", TO, "AI_LINE_NOTICE", "DeepInfra has used 80% of its limit for today"], ["12:08", TO, "AI_LINE_NOTICE", "New debates have to wait or start with one company"],
      ["12:58", TO, "AI_LINE_NOTICE", "Still waiting after one hour"], ["13:06", TO, "AI_LINE_NOTICE", "Nothing is waiting for AIs any more"]]);
  });
  it("each equals the drawing's", () => {
    expect(sent[0]!.mail.params).toEqual(params(earlyLimitMail(scripted("12:55"), FULL, APP)));
    expect(sent[1]!.mail.params).toEqual(params(tenMinutesMail(scripted("14:08"), APP)));
    expect(sent[2]!.mail.params).toEqual(params(oneHourMail(scripted("14:58"), APP)));
    expect(sent[3]!.mail.params.body).toContain("The line lasted one hour and 8 minutes, from 13:58 to 15:06. At most 14 waited at once.");
  });
  it("the read at 15:10 has the raised limit, the empty line and the all clear", async () => {
    const now = await page("15:10");
    expect(now.changes.slice(-4).map((change) => [change.at.slice(11, 16), change.kind, change.company, change.email])).toEqual([
      ["12:58", "EMAIL_SENT", null, "ONE_HOUR"], ["13:04", "LIMIT_ROOM_AGAIN", FULL, null], ["13:06", "LINE_EMPTY", null, null], ["13:06", "EMAIL_SENT", null, "ALL_CLEAR"]]);
    expect([now.waiting.trend, now.waiting.oldest_since, now.companies.find((company) => company.company === FULL)!.limit.used_percent]).toEqual(["EMPTY", null, 70]);
  });
  it("the counts an alarm email reads reach back past the page's hour", async () => {
    const facts = await repository().read(at("14:58"), alarmReadFrom(at("14:58")));
    expect(new Date(facts.line[0]!.minute).toISOString()).toBe(iso("09:05"));
    expect(allClearMail(alarmFactsOf(facts, lineUp, at("14:58"), NEXT_MIDNIGHT), APP).kind).toBe("ALL_CLEAR");
  });
});

describe("0282: one writer a minute, and a pause", () => {
  it("of two writers at the same minute one writes, the other learns that it did not, and one early email goes out", async () => {
    // Another company passes 80% in the very minute both count.
    clock = at("15:11");
    const mails: TemplatedMail[] = [];
    const gates = afternoonGates(() => clock);
    const nearly = { ...gates, [SEARCH]: { state: gates[SEARCH]!.state, remaining: async () => ({ ...(await gates[SEARCH]!.remaining()), remainingNanoUsd: 150_000n }) } };
    const one = () => new RightNowWriter(options({ gates: nearly, mail: { channel: { sendTemplated: async (mail) => { mails.push(mail); } }, to: TO, publicAppUrl: APP } })).pass();
    expect((await Promise.all([one(), one(), one(), one()])).sort()).toEqual(["ALREADY", "ALREADY", "ALREADY", "WRITTEN"]);
    expect((await db().query("SELECT count(*)::int AS n FROM core.right_now_minute WHERE minute=$1", [clock])).rows[0].n).toBe(1);
    expect((await db().query("SELECT count(*)::int AS n FROM core.right_now_gate WHERE minute=$1", [clock])).rows[0].n).toBe(4);
    expect(mails.map((mail) => mail.params.subject)).toEqual(["Perplexity has used 85% of its limit for today"]);
    // A second pass of a new process in the next minute, still above 80%, sends none.
    clock = at("15:12");
    expect(await one()).toBe("WRITTEN");
    expect(mails).toHaveLength(1);
  });
  it("a minute is written whole or not at all, and never for a moment that has not come", async () => {
    const good = { release_key: "r", release_since: null, running: 1, places: 16, waiting: [], gates: [], calls: [] };
    await expect(repository().record(at("15:13"), { ...good, waiting: [{ reason: "NOT A REASON", debates: 1, digs: 0, people: 1, oldest_seconds: 1 }] })).rejects.toThrow("right_now_waiting_reason");
    expect((await db().query("SELECT 1 FROM core.right_now_minute WHERE minute=$1", [at("15:13")])).rows).toEqual([]);
    await expect(repository().record(new Date(at("15:13").getTime() + 1000), good)).rejects.toThrow("right_now_minute");
    await expect(repository().record(new Date(Math.ceil(Date.now() / 60_000 + 10) * 60_000), good)).rejects.toThrow("RIGHT_NOW_INPUT_INVALID");
  });
  it("after a pause the missing minutes are a gap in the line, and the calls of the pause are counted all the same", async () => {
    const RUN = randomUUID();
    await seeded([15 * 60 + 20, 15 * 60 + 40].map((minute) => [`INSERT INTO ledger.ledger_entry (sequence, run_id, attempt_id, action_kind, call_site_key, subject_item_id, stance_at_action, outcome, actor_ref, input_hash, contract_hash, started_at, finished_at)
      VALUES (ledger.allocate_sequence(),$1,$2,'MODEL_CALL','JUDGE:x','report-1','UNASSIGNED','OK',$3,'input','contract',$4,$4)`, [RUN, randomUUID(), REF_OF[WELL], new Date(at("00:00").getTime() + minute * 60_000 + 5000)]] as const));
    clock = at("16:12");
    expect(await new RightNowWriter(options()).pass()).toBe("WRITTEN");
    const now = await page("16:12");
    expect(now.line.points[0]).toEqual({ at: iso("15:12"), waiting: 0 });
    expect(now.line.points.slice(1, 60).every((point) => point.waiting === null)).toBe(true);
    expect(now.changes.filter((change) => change.kind === "NO_COUNTS").map((change) => [change.at, change.until])).toEqual([[iso("15:13"), iso("16:12")]]);
    expect(now.companies.find((company) => company.company === WELL)!.bars.map((bar) => bar.answered)).toEqual([0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]);
    // Half an hour later with nothing written, the counts are said to be old, and no verdict is drawn from them.
    const later = await page("16:45");
    expect([later.stale, later.as_of, later.verdict.state]).toEqual([true, iso("16:12"), "UNKNOWN"]);
  });
  it("a gate that does not answer is a silent gate, never a used-up or an open one", async () => {
    clock = at("16:13");
    const gates = afternoonGates(() => clock);
    const silent = { ...gates, [WELL]: { state: async () => { throw new Error("no socket"); }, remaining: async () => { throw new Error("no socket"); } } };
    await new RightNowWriter(options({ gates: silent })).pass();
    const company = (await page("16:13")).companies.find((one) => one.company === WELL)!;
    expect([company.status, company.limit.used_percent, company.ais.length]).toEqual(["GATE_SILENT", null, 1]);
  });
});

describe("0282: the early email, at most once a company a day", () => {
  const claim = (day: string, now: string, gate: string = WELL) => repository().claimEarlyMail(gate, day, at(now));
  it("is claimed once; a failed try may be made again after 1, 5, 15 and 45 minutes, five in all; a sent one never", async () => {
    expect([await claim("2026-12-17", "16:20"), await claim("2026-12-17", "16:21")]).toEqual([true, false]);
    // A try that failed at the first moment: not again a minute before the wait is over, and again when it is.
    for (const [fails, early, due] of [["12:00", "12:00", "12:01"], ["12:01", "12:05", "12:06"], ["12:06", "12:20", "12:21"], ["12:21", "13:05", "13:06"]] as const) {
      await repository().settleEarlyMail(WELL, "2026-12-17", false, at(fails));
      expect([await claim("2026-12-17", early), await claim("2026-12-17", due), await claim("2026-12-17", due)], fails).toEqual([false, true, false]);
    }
    await repository().settleEarlyMail(WELL, "2026-12-17", false, at("13:06"));
    expect(await claim("2026-12-17", "16:24")).toBe(false);
    expect(await claim("2026-12-18", "16:25")).toBe(true);
    await repository().settleEarlyMail(WELL, "2026-12-18", true, at("16:25"));
    expect(await claim("2026-12-18", "16:26")).toBe(false);
  });
  it("is not claimed for a company already at its limit that day", async () => {
    expect(await claim("2026-12-14", "16:20", FULL)).toBe(false);
  });
  it("a mail program that fails is tried again a minute later; one that did not answer in time is not, because the email may have gone", async () => {
    // The company that passed no mark yet today does so now, and its first emails fail.
    const gates = afternoonGates(() => clock);
    const nearly = { ...gates, [SLOW]: { state: gates[SLOW]!.state, remaining: async () => ({ ...(await gates[SLOW]!.remaining()), remainingNanoUsd: 190_000n }) } };
    let tries = 0;
    const failing = (code: string) => ({ sendTemplated: async () => { tries += 1; if (tries < 3) throw new MailDeliveryError(tries === 1 ? "SENDMAIL_EXIT_75" : code); } });
    const writer = new RightNowWriter(options({ gates: nearly, mail: { channel: failing("SENDMAIL_TIMEOUT"), to: TO, publicAppUrl: APP } }));
    for (const minute of ["16:30", "16:31", "16:32", "16:33"]) { clock = at(minute); await writer.pass(); }
    expect(tries).toBe(2);
  });
});

describe("0282: a gate with little room left", () => {
  /** A call of the third company that ended half a minute before `clock`. */
  const call = (minute: string, outcome: string, seconds: number, artifact: string | null): Promise<void> => {
    const ended = at(minute).getTime() - 30_000;
    return seeded([[`INSERT INTO ledger.ledger_entry (sequence, run_id, attempt_id, action_kind, call_site_key, subject_item_id, stance_at_action, outcome, actor_ref, input_hash, contract_hash, raw_artifact_ref, started_at, finished_at)
      VALUES (ledger.allocate_sequence(),$1,$2,'MODEL_CALL','JUDGE:x','report-1','UNASSIGNED',$3,$4,'input','contract',$5,$6,$7)`,
      [randomUUID(), randomUUID(), outcome, REF_OF[WELL], artifact, new Date(ended - seconds * 1000), new Date(ended)]]]);
  };
  let gatesNow: RightNowGateReads, writer: RightNowWriter;
  /** The site's own program, which keeps what it knows between its minutes; started anew, it knows only what the database holds. */
  const started = () => {
    const { mail: _none, ...bare } = options({ gates: Object.fromEntries(AFTERNOON_GATES.map((gate) => [gate, { state: () => gatesNow[gate]!.state(), remaining: () => gatesNow[gate]!.remaining() }])) });
    writer = new RightNowWriter(bare);
  };
  /** The third company's gate with room for less than its largest call, and what the newest check of its AI kept. */
  const stands = async (minute: string, counts: Record<string, number> = {}, left = 50n, largest = 100n) => {
    clock = at(minute);
    const gates = afternoonGates(() => clock), said = async () => gates[WELL]!.state();
    const tight = { ...gates, [WELL]: { state: async () => { const state = await said(); return { ...state, counts: { ...state.counts, ...counts } }; }, remaining: async () => ({ ...(await gates[WELL]!.remaining()), remainingNanoUsd: left, largestReservationNanoUsd: largest }) } };
    gatesNow = tight;
    expect(await writer.pass()).toBe("WRITTEN");
    const { status, limit } = (await page(minute)).companies.find((company) => company.company === WELL)!;
    return [status === "AT_LIMIT", limit.used_percent, limit.with_running_percent, limit.at_limit, limit.nearly];
  };
  const checked = (minute: string, code: string | null) => seeded([[`INSERT INTO core.provider_probe (provider_ref, maker, state, model_id, failure_code, probed_at) VALUES ($1,'A maker',$2,$3,$4,$5)`,
    [REF_OF[WELL], code === null ? "HEALTHY" : "ABSENT", code === null ? "a-model" : null, code, at(minute)]]]);
  it("is nearly at its limit whatever calls fail, and at it once the gate refused a check for it, until it takes a call again", async () => {
    started();
    // Calls that failed at once and with nothing: a company's quick error and a gate's refusal are kept alike, so they tell nothing.
    for (let count = 0; count < 6; count += 1) await call("16:34", "FAILED", 0.2, null);
    expect(await stands("16:34")).toEqual([false, 99, 99, false, true]);
    const failing = (await page("16:34")).companies.find((company) => company.company === WELL)!;
    expect([failing.status, failing.last_hour.why.map(({ why }) => why)]).toEqual(["FAILING", ["FAILED"]]);
    // One more in the last minute before the limit is told as what it was, not as the limit.
    await call("16:35", "FAILED", 0.2, null);
    await checked("16:35", "PROVIDER_PROBE_GATE_REFUSED");
    expect(await stands("16:35")).toEqual([false, 99, 99, false, true]);
    expect(await stands("16:36")).toEqual([false, 99, 99, false, true]);
    expect(await stands("16:37")).toEqual([true, 100, 100, true, false]);
    // From the next minute on, what fails while the gate is at its limit is told as the limit. A new upload changes nothing.
    await call("16:38", "FAILED", 0.2, null);
    started();
    expect(await stands("16:38")).toEqual([true, 100, 100, true, false]);
    expect((await page("16:38")).companies.find((company) => company.company === WELL)!.last_hour.why).toEqual([{ why: "FAILED", calls: 7 }, { why: "AT_LIMIT", calls: 1 }]);
    // The gate took a call, and then none: the old refusal does not count again.
    expect(await stands("16:39", { today_posts: 41 })).toEqual([false, 99, 99, false, true]);
    expect(await stands("16:40", { today_posts: 41 })).toEqual([false, 99, 99, false, true]);
    expect((await page("16:40")).changes.slice(-2).map((change) => [change.kind, change.company])).toEqual([["LIMIT_REACHED", WELL], ["LIMIT_ROOM_AGAIN", WELL]]);
  });
  it("a gate that refused a check and then takes a call every other minute is nearly at its limit for twenty minutes, and the day's changes gain no line", async () => {
    started();
    const shown: unknown[] = [], lines: number[] = [];
    // The gate refuses a check at the start and again after ten minutes, each time with one large call too many for what the ended calls leave.
    for (let index = 0; index < 20; index += 1) {
      const minute = `15:${20 + index}`;
      if (index % 10 === 0) await checked(minute, "PROVIDER_PROBE_GATE_REFUSED");
      shown.push(await stands(minute, { today_posts: 41 + Math.floor(index / 2) }, 80_000n, 100_000n));
      lines.push((await page(minute)).changes.length);
    }
    expect(shown).toEqual(Array(20).fill([false, 92, 92, false, true]));
    expect(new Set(lines).size).toBe(1);
    expect((await page("15:39")).changes.filter((change) => change.company === WELL && (change.kind === "LIMIT_REACHED" || change.kind === "LIMIT_ROOM_AGAIN"))).toEqual([]);
  });
  /** When the second company used 80% of its day, as the page tells it. */
  const eighty = async (minute: string): Promise<string[]> => (await page(minute)).changes.filter((change) => change.kind === "LIMIT_80" && change.company === SLOW).map((change) => change.at);
  it("many large calls running with a quarter of the day used: nearly at its limit in the third minute, no email, no 80% and no day at the limit", async () => {
    const mails: string[] = [], shown: unknown[] = [];
    // Its minutes above 80% in the tests before are taken back, so that only these can be told.
    await db().query("UPDATE core.right_now_gate SET used_share = 2500, held_share = 2500 WHERE gate = $1 AND used_share >= 8000", [SLOW]);
    // Fifteen calls run, each holding a twentieth of the day: all of it with them, a quarter without.
    for (const minute of ["16:41", "16:42", "16:43", "16:44"]) {
      clock = at(minute);
      const gates = afternoonGates(() => clock);
      const busy = { ...gates, [SLOW]: { state: async () => ({ ...(await gates[SLOW]!.state()), counts: { ...(await gates[SLOW]!.state()).counts, in_flight: 15 } }), remaining: async () => ({ ...(await gates[SLOW]!.remaining()), remainingNanoUsd: 0n, largestReservationNanoUsd: 50_000n }) } };
      await call(minute, "FAILED", 0.2, null);
      await new RightNowWriter(options({ gates: busy, mail: { channel: { sendTemplated: async (mail) => { mails.push(mail.params.subject!); } }, to: TO, publicAppUrl: APP } })).pass();
      const { limit } = (await page(minute)).companies.find((company) => company.company === SLOW)!;
      shown.push([limit.used_percent, limit.with_running_percent, limit.at_limit, limit.nearly, limit.days_at_limit]);
    }
    expect(shown).toEqual([[25, 99, false, false, 0], [25, 99, false, false, 0], [25, 99, false, true, 0], [25, 99, false, true, 0]]);
    expect(mails).toEqual([]);
    expect(await eighty("16:44")).toEqual([]);
  });
  it("the early email goes at 80% by the calls that have ended, with that figure, whatever runs beside them", async () => {
    const mails: string[] = [];
    await db().query("DELETE FROM core.right_now_mail WHERE kind = 'EARLY' AND gate = $1", [SLOW]);
    const passed = async (minute: string, left: bigint) => {
      clock = at(minute);
      const gates = afternoonGates(() => clock);
      const busy = { ...gates, [SLOW]: { state: async () => ({ ...(await gates[SLOW]!.state()), counts: { ...(await gates[SLOW]!.state()).counts, in_flight: 2 } }), remaining: async () => ({ ...(await gates[SLOW]!.remaining()), remainingNanoUsd: left, largestReservationNanoUsd: 50_000n }) } };
      await new RightNowWriter(options({ gates: busy, mail: { channel: { sendTemplated: async (mail) => { mails.push(`${minute} ${mail.params.subject!}`); } }, to: TO, publicAppUrl: APP } })).pass();
      return (await db().query("SELECT used_share, held_share FROM core.right_now_gate WHERE minute=$1 AND gate=$2", [clock, SLOW])).rows[0];
    };
    expect([await passed("16:45", 101_000n), mails]).toEqual([{ used_share: 7990, held_share: 8990 }, []]);
    expect([await passed("16:46", 90_000n), mails]).toEqual([{ used_share: 8100, held_share: 9100 }, ["16:46 Anthropic has used 81% of its limit for today"]]);
    expect(await eighty("16:46")).toEqual([at("16:46").toISOString()]);
    expect(RIGHT_NOW_LIMITS.earlyPercent).toBe(80);
  });
});

describe("0282: who may read and write", () => {
  it("the team reads, the Owner or not; a signed-in person outside it, an ended session and a member taken off it get nothing", async () => {
    expect((await page("14:10", owner)).as_of).toBe(iso("14:10"));
    expect((await page("14:10", member)).as_of).toBe(iso("14:10"));
    const read = (context: Record<string, unknown>, token: string) => runInRequestScope(() => new PostgresRightNowStaffRepository(api).read(context as never, token, at("14:10")));
    await expect(read(member.context, hash("another session")), "another person's session").rejects.toThrow("STAFF_AUTHORITY_INVALID");
    const outside = { ...member.context, staffId: randomUUID(), staff_id: randomUUID() };
    await expect(read(outside, hash(fixture.authSessionId)), "a person who is not staff").rejects.toThrow(/STAFF_/u);
    const former = await staffActor(false);
    expect((await page("14:10", former)).day).toBe(DAY);
    await db().query("UPDATE staff.privilege_session SET revoked_at=now() WHERE staff_id=$1", [former.staffId]);
    await expect(page("14:10", former)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
  });
  it("inside a request nobody writes or reads past the team's door: those functions are the system login's", async () => {
    const good = { release_key: "r", release_since: null, running: 1, places: 16, waiting: [], gates: [], calls: [] };
    for (const work of [() => repository().record(at("17:50"), good), () => repository().read(at("14:10"), at("13:05")), () => repository().retire(at("14:10"))]) {
      await expect(runInRequestScope<Promise<unknown>>(work)).rejects.toThrow("permission denied for function");
    }
  });
  it("no login reads or writes a table; the writer's functions are the system login's marker's, the door the billing role's", async () => {
    const ROLES = ["debateai_runtime", "debateai_billing_runtime", "debateai_authorization_runtime", "debateai_erasure_runtime", "debateai_replay", "debateai_data_export_worker", "debateai_rls_all_accounts"];
    for (const role of ROLES) for (const table of TABLES) {
      expect((await db().query("SELECT has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS ok", [role, table])).rows[0].ok, `${role} ${table}`).toBe(false);
    }
    const functions = (await db().query(`SELECT p.oid::regprocedure::text AS name, array(SELECT r.rolname::text FROM pg_roles r WHERE r.rolname = ANY($1) AND has_function_privilege(r.oid, p.oid, 'EXECUTE') ORDER BY 1) AS roles
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE p.proname LIKE '%right_now%' ORDER BY 1`, [ROLES])).rows;
    expect(functions.map((row: { name: string; roles: string[] }) => [row.name.replace(/\(.*$/u, ""), row.roles])).toEqual([
      ["core.right_now_mail_step", ["debateai_rls_all_accounts"]], ["core.right_now_measure", ["debateai_rls_all_accounts"]], ["core.right_now_read_internal", ["debateai_rls_all_accounts"]],
      ["core.right_now_record", ["debateai_rls_all_accounts"]], ["core.right_now_retire", ["debateai_rls_all_accounts"]], ["core.right_now_usual", ["debateai_rls_all_accounts"]],
      ["staff.read_right_now", ["debateai_billing_runtime"]]]);
  });
  it("the route says 404 where no gate is, and 503 to counts that make no page", async () => {
    const call = async (service: unknown) => {
      let handler: ((request: never, reply: never) => Promise<unknown>) | undefined;
      registerRightNowRoutes((_method, _path, value) => { handler = value as never; }, () => service as never,
        () => ({ context: member.context, baseSession: { tokenHash: hash(member.sessionId) } }) as never);
      return handler!({} as never, { header: () => undefined } as never).catch((error: unknown) => error instanceof RightNowHttpError ? [error.status, error.code] : error);
    };
    expect(await call(undefined)).toEqual([404, "NOT_FOUND"]);
    const facts = afternoonFacts("14:10");
    expect(await call({ repository: { read: async () => ({ ...facts, gates: facts.gates.map((gate) => ({ ...gate, status: "SOMETHING_NEW" })) }) }, lineUp, diagnosticOf })).toEqual([503, "STAFF_UNAVAILABLE"]);
    expect(await call({ repository: { read: async () => { throw Object.assign(new Error("slow"), { code: "57014" }); } }, lineUp, diagnosticOf })).toEqual([503, "STAFF_UNAVAILABLE"]);
  });
});

describe("0282: the real waiting line, and the writer's cost", () => {
  it("counts what the line's own view says, by reason, and never lets an id out", async () => {
    const runs = [await fixture.createLegacyRun("A made-up question"), await fixture.createLegacyRun("Another made-up question"), await fixture.createLegacyRun("A third made-up question")];
    await seeded(runs.flatMap((runId, index) => [
      ["INSERT INTO core.run_wait (run_id, waiting_since) VALUES ($1,$2)", [runId, at(["16:50", "16:55", "16:58"][index]!)]] as const,
      // Nobody wrote down yet what the third one waits for.
      ...(index === 2 ? [] : [
      ["INSERT INTO core.run_wait_reason (reason_id, run_id, waits_for, evaluated_at, recorded_at) VALUES ($1,$2,$3,$4,$4)", [randomUUID(), runId, index === 0 ? "SITE_BUSY" : "SITE", at("16:56")]] as const])]));
    const measured = await repository().measure(at("17:00"), gateOfEveryRef(), SEARCH, at("16:50"), 5000);
    expect([...measured.waiting].sort((a, b) => a.reason.localeCompare(b.reason))).toEqual([
      { reason: "OTHER", debates: 1, digs: 0, people: 1, oldest_seconds: 120 },
      { reason: "SITE", debates: 1, digs: 0, people: 1, oldest_seconds: 300 }, { reason: "SITE_BUSY", debates: 1, digs: 0, people: 1, oldest_seconds: 600 }]);
    expect(JSON.stringify(measured)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/u);
    clock = at("17:00");
    const { waitingForAis: _none, ...bare } = options();
    expect(await new RightNowWriter(bare).pass()).toBe("WRITTEN");
    expect((await page("17:00")).waiting).toMatchObject({ debates: 0, digs: 0, for_other_reasons: { debates: 3, digs: 0 } });
  });
  it("a run that waits for AIs is never counted as waiting for its person's own quota, which is what the line keeps for it", async () => {
    const present = async (signature: string) => (await db().query<{ found: boolean }>("SELECT to_regprocedure($1) IS NOT NULL AS found", [signature])).rows[0]!.found;
    const [quota, busy, chose] = [await fixture.createLegacyRun("A question for next month"), await fixture.createLegacyRun("A question for busy AIs"), await fixture.createLegacyRun("A question for another company")];
    await seeded([quota, busy, chose].flatMap((runId, index) => [
      ["INSERT INTO core.run_wait (run_id, waiting_since) VALUES ($1,$2)", [runId, at(["17:01", "17:02", "17:03"][index]!)]] as const,
      ["INSERT INTO core.run_wait_reason (reason_id, run_id, waits_for, person_recheck_at, evaluated_at, recorded_at) VALUES ($1,$2,'PERSON',$3,$4,$4)", [randomUUID(), runId, at("18:00"), at("17:04")]] as const]));
    const counted = async () => {
      const { waiting } = await repository().measure(at("17:05"), gateOfEveryRef(), SEARCH, at("17:00"), 5000);
      return waiting.filter(({ reason }) => reason === "AIS" || reason === "PERSON").sort((a, b) => a.reason.localeCompare(b.reason)).map((row) => [row.reason, row.debates, row.people, row.oldest_seconds]);
    };
    // Nothing says yet that any of them waits for AIs: all three are what the line keeps.
    expect(await counted()).toEqual([["PERSON", 3, 3, 240]]);
    // The step that keeps it, once this chain has it; until then a function of its name and answer in its place.
    const kept = await present("core.record_run_ais_wait(uuid,text,timestamptz)");
    if (!kept) {
      await db().query(`CREATE FUNCTION core.run_waits_for_ais(p_run_id uuid) RETURNS text LANGUAGE sql STABLE AS
        $$ SELECT CASE p_run_id WHEN '${busy}'::uuid THEN 'BUSY' WHEN '${chose}'::uuid THEN 'ONE_COMPANY' END $$`);
    } else {
      for (const [runId, why] of [[busy, "BUSY"], [chose, "ONE_COMPANY"]]) await db().query("SELECT core.record_run_ais_wait($1,$2,$3)", [runId, why, at("17:04")]);
    }
    try {
      expect(await counted()).toEqual([["AIS", 2, 2, 180], ["PERSON", 1, 1, 240]]);
    } finally { if (!kept) await db().query("DROP FUNCTION core.run_waits_for_ais(uuid)"); }
  });
  it("asked each gate its two reads once a minute and nothing else", () => {
    const passes = minutesOf("15:10") - minutesOf("09:05") + 1;
    expect(Object.keys(asked).sort()).toEqual(AFTERNOON_GATES.flatMap((gate) => [`${gate} /remaining`, `${gate} /state`]).sort());
    for (const [read, times] of Object.entries(asked)) expect(times, read).toBeGreaterThanOrEqual(passes);
    const sorted = [...took].sort((a, b) => a - b);
    console.info(`[right now] ${took.length} passes, middle ${Math.round(sorted[Math.floor(sorted.length / 2)]!)} ms, slowest ${Math.round(sorted.at(-1)!)} ms`);
  });
});

describe("0282: thirty days, and the step itself", () => {
  it("what is older than thirty days goes with the hour's pass of the site itself, and nothing younger", async () => {
    const left = async () => (await db().query(`SELECT (SELECT count(*)::int FROM core.right_now_minute) AS minutes, (SELECT count(*)::int FROM core.right_now_gate) AS gates,
      (SELECT count(*)::int FROM core.right_now_calls) AS calls, (SELECT count(*)::int FROM core.right_now_mail) AS mails`)).rows[0];
    const old = "2026-11-10T10:00:00Z", edge = "2026-11-16T15:01:00Z";
    await seeded([old, edge].flatMap((minute) => [
      ["INSERT INTO core.right_now_minute (minute, written_at, release_key) VALUES ($1,$1,'release-before')", [minute]] as const,
      [`INSERT INTO core.right_now_gate (minute, gate, day, status, may_reopen, at_limit, models) VALUES ($1,$2,'2026-11-10','ANSWERING',false,false,'{}')`, [minute, FULL]] as const,
      ["INSERT INTO core.right_now_calls (minute, gate, answered, timed_out, refused, failed) VALUES ($1,$2,1,0,0,0)", [minute, FULL]] as const,
      ["INSERT INTO core.right_now_mail (kind, day, tries, claimed_at, sent_at) VALUES ('DAILY','2026-11-10',1,$1,$1)", [minute]] as const]));
    const before = await left();
    // 17:01 in Bucharest on 16 December is 15:01 UTC: exactly thirty days after the second row, which therefore stays.
    clock = at("17:01");
    expect(await new RightNowWriter(options()).pass()).toBe("WRITTEN");
    const after = await left();
    expect([after.minutes, after.gates, after.mails]).toEqual([before.minutes - 1 + 1, before.gates - 1 + 4, before.mails - 1]);
    const kept = (await db().query("SELECT minute FROM core.right_now_minute WHERE minute < '2026-12-01' ORDER BY 1")).rows.map((row: { minute: Date }) => row.minute.toISOString());
    expect(kept).toEqual([new Date(edge).toISOString()]);
    expect((await db().query("SELECT count(*)::int AS n FROM core.right_now_calls WHERE minute < '2026-12-01'")).rows[0].n).toBe(1);
    // One minute more and the second goes too; a moment later than the clock is refused, so a wrong clock cannot empty the table.
    expect(await repository().retire(at("17:02"))).toBe(1);
    await expect(repository().retire(new Date(Date.now() + 40 * 86_400_000))).rejects.toThrow("RIGHT_NOW_INPUT_INVALID");
    expect((await left()).minutes).toBe(after.minutes - 1);
  });
  it("applies a second time and changes nothing", async () => {
    const state = async () => (await db().query("SELECT count(*)::int AS n, max(minute) AS last FROM core.right_now_minute")).rows[0];
    const before = await state();
    await db().query(await readFile(new URL("../../migrations/0282_right_now_counts.sql", import.meta.url), "utf8"));
    expect(await state()).toEqual(before);
  });
  it("stays quick with thirty days of counts and a long call record", async () => {
    await db().query(`INSERT INTO core.right_now_minute (minute, release_key) SELECT minute, 'release-before' FROM generate_series('2026-10-01'::timestamptz, '2026-10-29'::timestamptz, interval '1 minute') AS minute`);
    await db().query(`INSERT INTO core.right_now_gate (minute, gate, day, status, may_reopen, used_share, at_limit, models)
      SELECT minute, gate, (minute AT TIME ZONE 'Europe/Bucharest')::date, 'ANSWERING', false, 100, false, '{}' FROM core.right_now_minute, unnest($1::text[]) AS gate WHERE minute < '2026-10-29'`, [[FULL, SLOW, WELL, SEARCH, "nanogpt"]]);
    // Forty thousand more calls, the newest in the last minutes, so that every row a pass may look at is one.
    await seeded([[`INSERT INTO ledger.ledger_entry (sequence, run_id, attempt_id, action_kind, call_site_key, subject_item_id, stance_at_action, outcome, actor_ref, input_hash, contract_hash, started_at, finished_at)
      SELECT (SELECT max(sequence) FROM ledger.ledger_entry) + step, gen_random_uuid(), gen_random_uuid(), 'MODEL_CALL', 'JUDGE:x', 'report-1', 'UNASSIGNED', 'OK', $1, 'input', 'contract',
        $2::timestamptz - (40001 - step) * interval '0.1 second' - interval '10 seconds', $2::timestamptz - (40001 - step) * interval '0.1 second' FROM generate_series(1, 40000) AS step`, [REF_OF[WELL], at("17:03")]]]);
    for (const table of ["core.right_now_minute", "core.right_now_gate", "ledger.ledger_entry"]) await db().query(`ANALYZE ${table}`);
    const timed = async <T,>(name: string, work: () => Promise<T>): Promise<T> => {
      const started = performance.now(), value = await work(), spent = performance.now() - started;
      console.info(`[right now] ${name}: ${Math.round(spent)} ms`);
      expect(spent, name).toBeLessThan(5_000);
      return value;
    };
    await timed("the page's read", () => repository().read(at("14:10"), at("13:05")));
    const measured = await timed("one measure", () => repository().measure(at("17:03"), gateOfEveryRef(), SEARCH, at("16:53"), 5000));
    await timed("the usual seconds", () => repository().usual(at("17:03"), gateOfEveryRef(), 20_000));
    // More calls than a pass may look at: it says from which minute on its counts are whole, and nobody writes the cut minute.
    expect(new Date(measured.complete_from).toISOString()).toBe(iso("16:55"));
    clock = at("17:03");
    await new RightNowWriter(options()).pass();
    expect((await db().query("SELECT min(minute) AS first FROM core.right_now_calls WHERE minute > $1", [at("16:45")])).rows[0].first.toISOString()).toBe(iso("16:55"));
  });
});
describe("0282: a used-up gate as the real gate program tells it, minute by minute", () => {
  const NEARLY = "nearly", AT = "used up";
  /**
   * What the page says of the third company in each minute from `from` on, and the day's lines about its limit in them. In the minute before,
   * its gate has room. The site is started anew before the first minute and before each of `uploads`.
   */
  const told = async (from: string, minutes: readonly UsedUpMinute[], uploads: readonly number[] = []) => {
    const clockOf = (index: number) => new Date(at(from).getTime() + index * 60_000), gate = await usedUpGate(WELL, at(from), minutes);
    let ofGate: RightNowGateReads[typeof WELL];
    const { mail: _none, ...bare } = options({ gates: { ...afternoonGates(() => clock), [WELL]: { state: () => ofGate!.state(), remaining: () => ofGate!.remaining() } } });
    const limitOf = (shown: RightNowPage) => shown.companies.find((company) => company.company === WELL)!;
    const pageAt = (moment: Date) => { const minute = (moment.getTime() - at("00:00").getTime()) / 60_000; return page(`${Math.floor(minute / 60)}:${minute % 60}`); };
    try {
      clock = clockOf(-1); ofGate = afternoonGates(() => clock)[WELL];
      expect(await new RightNowWriter(bare).pass()).toBe("WRITTEN");
      expect(limitOf(await pageAt(clock)).limit.at_limit).toBe(false);
      let writer = new RightNowWriter(bare), last!: RightNowPage;
      const says: string[] = [];
      for (let index = 0; index < minutes.length; index += 1) {
        clock = clockOf(index); ofGate = gate.reads(index);
        if (uploads.includes(index)) writer = new RightNowWriter(bare);
        const refusedAt = gate.checkAt(index);
        if (refusedAt !== null) await seeded([[`INSERT INTO core.provider_probe (provider_ref, maker, state, model_id, failure_code, probed_at) VALUES ($1,'A maker','ABSENT',NULL,'PROVIDER_PROBE_GATE_REFUSED',$2)`, [REF_OF[WELL], refusedAt]]]);
        expect(await writer.pass()).toBe("WRITTEN");
        last = await pageAt(clock);
        const { status, limit } = limitOf(last);
        expect(status === "AT_LIMIT").toBe(limit.at_limit);
        says.push(limit.at_limit ? AT : limit.nearly ? NEARLY : "room");
      }
      const lines = last.changes.filter((change) => change.company === WELL && (change.kind === "LIMIT_REACHED" || change.kind === "LIMIT_ROOM_AGAIN") && Date.parse(change.at) >= clockOf(0).getTime());
      return { says, lines: lines.map((change) => [change.kind, (Date.parse(change.at) - clockOf(0).getTime()) / 60_000]) };
    } finally { await gate.close(); }
  };
  const twenty = (happens: (index: number) => UsedUpMinute): UsedUpMinute[] => Array.from({ length: 20 }, (_, index) => happens(index));
  const fromTheThird = [NEARLY, NEARLY, ...Array<string>(18).fill(AT)];
  it.each([[1, "17:10"], [2, "17:35"], [3, "18:00"], [5, "18:25"]] as const)("is used up from the third minute and stays so with a Start every %i minutes", async (every, from) => {
    expect(await told(from, twenty((index) => index % every === 0 ? ["start"] : []))).toEqual({ says: fromTheThird, lines: [["LIMIT_REACHED", 2]] });
  }, 120_000);
  it("a debate that waits in line and is checked every minute does not hide it, whether the site is started anew before it is said or after", async () => {
    expect(await told("18:50", twenty(() => ["start"]), [1, 10])).toEqual({ says: [NEARLY, ...fromTheThird.slice(0, 19)], lines: [["LIMIT_REACHED", 3]] });
  }, 120_000);
  it("a call the gate takes back, because its company turned it away unbilled, ends it once and the old refusal does not come back", async () => {
    expect(await told("19:15", [["start"], [], [], [], ["running"], [], [], ["running"], [], [], []])).toEqual({
      says: [NEARLY, NEARLY, AT, AT, ...Array<string>(7).fill(NEARLY)], lines: [["LIMIT_REACHED", 2], ["LIMIT_ROOM_AGAIN", 4]]
    });
  }, 120_000);
  it("a gate that refuses the dear AI and takes the cheap one every other minute is nearly at its limit all along, however often a Start asks", async () => {
    expect(await told("19:30", twenty((index) => [...(index % 10 === 0 ? ["start"] as const : []), ...(index % 2 === 1 ? ["small"] as const : [])]))).toEqual({ says: Array(20).fill(NEARLY), lines: [] });
    expect(await told("19:55", twenty((index) => index % 2 === 1 ? ["start", "small"] : ["start"]))).toEqual({ says: Array(20).fill(NEARLY), lines: [] });
  }, 120_000);
});
