// tests/integration/before-start-switch-database.test.ts
// What a person's calls before Start take from their quota, from the press to the figure: the site's own routes, its own clarifying port and
// start step, its own writers and its own giving at Start, on the API's production logins over real PostgreSQL. Only the AIs' answers and the
// debate itself are stood in: its own calls are rows, and what becomes of it is written as the code that ends it leaves it, but for its finish,
// which is the runner's own. Three questions are put to random histories: is each paid call counted once at most, wherever it was made; does
// what a set-aside gave back count again exactly once, when the debate finishes, in the month of that moment; and can anything ever raise a
// month that has ended. Then the two forms of the one setting (packages/budget/src/before-start-rule.ts), and the release before running beside this one. Data is made up.
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  PostgresCostReadoutReader, PostgresModelSpendStore, linkBeforeStartCalls, preStartSpendRef, readRunQuotaUsed, recordAskClarifyCharge, recordLanguageCheckSpend,
  recordPreStartCharge, reserveAskClarifyCharge,
  costEnvelopeDay, type AskClarifyChargeEntry, type BeforeStartRule, type PreStartChargeEntry
} from "@debateai/budget";
import { WorkItemRepository } from "@debateai/battery";
import type { AskRequest } from "@debateai/contract";
import { crossAccountPool, migrate, type Pool } from "@debateai/db";
import { ASK_CLARIFY_SPEND_REF } from "../../apps/api/src/ask-clarify.js";
import { createCheckCharges } from "../../apps/api/src/check-charge.js";
import { createBeforeStartLinks, startFailedWithRun, type BeforeStartLinks } from "../../apps/api/src/start-step/before-start.js";
import { beforeStartServer, type BeforeStartServer } from "../support/before-start-server.js";
import { TEST_APP_ORIGIN, persistLiveSession, testHttpIdentity, type TestHttpIdentity } from "../support/httpSession.js";
import { CHECK_MICROS, LANGUAGE_MICROS, checksWithCounts } from "../support/checks-with-counts.js";
import { AS_THE_RELEASE_BEFORE, linkPreStartTry } from "../support/release-before-link.js";
import { apiTestPools, runnerPoolOrSuperuser, type ApiTestPools } from "../support/rls-logins.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let pools: ApiTestPools;
/** The runner's login, which reads a person's windows for their debates. */
let runner: Pool;
let server: BeforeStartServer | null = null;
const giving: string[] = [];

const DAY = 86_400_000;
const OURS = "RUNNER_EXECUTION_FAILED:PROVIDER_PAGE_TEXT_UNPLACED";
const CANCELLED = "RUN_SETUP_FAILED:CANCELLED_BY_PERSON";
const SET_ASIDE = "RUN_SET_ASIDE:BACKSTOP";
const SETUP = "RUN_SETUP_FAILED:DISPATCH";
type Grant = Readonly<{ kind: "INTERNAL"; grantId: string; grantEventId: string }>;
type Person = Readonly<{ identity: TestHttpIdentity; ownerRef: string; grant: Grant }>;
type Row = Readonly<{ charge_id: string; lists: boolean; micros: number; team: boolean }>;

/** Rows other parts of the product write, written with their checks set aside for them alone. */
async function seeded(...statements: ReadonlyArray<readonly [string, readonly unknown[]]>): Promise<void> {
  const seed = await database.pool.connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    for (const [sql, values] of statements) await seed.query(sql, [...values]);
    await seed.query("COMMIT");
  } catch (error) { await seed.query("ROLLBACK"); throw error; } finally { seed.release(); }
}
/** A signed-in person with a team grant of their own running beside their plan; which of the two pays is the account's setting. */
async function person(): Promise<Person> {
  const identity = testHttpIdentity(`before-start-switch-${randomUUID()}`);
  const { userId, ownerRef } = identity.authenticated;
  await database.pool.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,password_hash,pseudonym,owner_ref,state,adult_affirmed_at)
    VALUES ($1,$2,'{}','{}','fixture-password',$3,$4,'active',now())`, [userId, createHash("sha256").update(userId).digest(), `switch-${userId}`, ownerRef]);
  await persistLiveSession(database.pool, identity);
  const grant: Grant = Object.freeze({ kind: "INTERNAL", grantId: randomUUID(), grantEventId: randomUUID() });
  await seeded([`INSERT INTO billing.internal_grant (grant_id,owner_ref,configured_event_id,revision,amount_micros,day_micros,week_micros,starts_at,expires_at,
      funding_approval_ref,policy_register_version)
    VALUES ($1,$2,$3,1,1100000000,1100000000,1100000000,clock_timestamp()-interval '1 day',clock_timestamp()+interval '1 day','fixture',1)`, [grant.grantId, ownerRef, grant.grantEventId]],
  ["INSERT INTO billing.internal_grant_event (event_id,grant_id,event_type,operation_id,revision) VALUES ($1,$2,'CONFIGURED',$3,1)", [grant.grantEventId, grant.grantId, randomUUID()]]);
  return Object.freeze({ identity, ownerRef, grant });
}

/** The money as apps/api/src/main.ts wires it, on the same logins. */
const links = (): BeforeStartLinks => createBeforeStartLinks({ give: (input) => linkBeforeStartCalls(pools.runtime, input),
  giveLate: (input) => linkBeforeStartCalls(crossAccountPool(pools.runtime, "X32"), input), report: (line) => { giving.push(line.event); } });
const record = (entry: AskClarifyChargeEntry | PreStartChargeEntry): Promise<void> => "kind" in entry
  ? recordPreStartCharge(pools.runtime, entry) : recordAskClarifyCharge(crossAccountPool(pools.runtime, "X32"), entry);

/** The site for one person, and what the next Start's setup does. */
async function site(who: Person, checks?: ReturnType<typeof checksWithCounts>, refusesStart?: () => Error | null,
  timing?: NonNullable<Parameters<typeof beforeStartServer>[0]>["timing"]) {
  let inForce = links();
  /** The debates the next Starts make, their rows written before the press: no fixture writes inside a request. */
  const coming: Readonly<{ run: string; fails: boolean }>[] = [];
  const made = async (fails: boolean): Promise<string> => {
    const run = randomUUID();
    const paidBy = here.account.funding === null ? null : who.grant;
    await seeded(["INSERT INTO core.run_ownership_event (run_id,owner_ref,at_seq) VALUES ($1,$2,ledger.allocate_sequence())", [run, who.ownerRef]],
      // Whose quota the debate's own calls count in, pinned as the admission pins it.
      [`INSERT INTO billing.run_charge_scope (run_id,owner_ref,plan_id,entitlement_event_id,admitted_at,funding_kind,internal_grant_id,internal_grant_event_id)
        VALUES ($1,$2,CASE WHEN $3::uuid IS NULL THEN 'PLUS' END,CASE WHEN $3::uuid IS NULL THEN gen_random_uuid() END,clock_timestamp(),
          CASE WHEN $3::uuid IS NULL THEN 'SUBSCRIPTION' ELSE 'INTERNAL' END,$3,$4)`, [run, who.ownerRef, paidBy?.grantId ?? null, paidBy?.grantEventId ?? null]]);
    if (fails) await become(await job(run), "FAILED", SETUP);
    coming.push({ run, fails });
    return run;
  };
  const beforeStart: BeforeStartLinks = { started: (input) => inForce.started(input), making: (tryRef) => inForce.making(tryRef),
    reused: (tryRef, paidBy) => { inForce.reused(tryRef, paidBy); } };
  const here = await beforeStartServer({ identities: [who.identity], ...(timing === undefined ? {} : { timing }),
    ...(checks === undefined ? {} : { takesStart: true, checks: { ...checks, charges: createCheckCharges({ record, making: beforeStart.making, clock: () => new Date(), report: (line) => { giving.push(line.event); } }) } }),
    money: {
    record, recordSite: (entry) => recordLanguageCheckSpend(crossAccountPool(pools.runtime, "X30"), entry), reserve: (entry) => reserveAskClarifyCharge(pools.runtime, entry),
    // The process in force, so that `restarted` forgets the book of Starts as a real one does.
    beforeStart,
    application: { submit: async (ask, _session, principal, handOver, admitted) => {
      expect(principal).toMatchObject({ ownerRef: who.ownerRef });
      // As the site's own submit: the language is decided here only when the check at Next did not.
      if (checks !== undefined && (handOver?.lock ?? null) === null) {
        await checks.questionLanguage.decide({ ask: ask as AskRequest, ownerScope: `owner:${who.ownerRef}`, fastCheckAllowed: true, ...(admitted?.languageBill === undefined ? {} : { bill: admitted.languageBill }) });
      }
      const refusal = refusesStart?.() ?? null;
      if (refusal !== null) throw refusal;
      const { run, fails } = coming.shift()!;
      if (fails) throw startFailedWithRun(new Error("the work queue is down"), run);
      return { run_ref: run, status: "QUEUED" as const };
    } }
  } });
  server = here;
  const fetchHere = here.fetchAs(who.identity);
  const post = async (path: string, body: unknown): Promise<Response> => fetchHere(`http://127.0.0.1${path}`, { method: "POST",
    headers: { "content-type": "application/json", origin: TEST_APP_ORIGIN }, body: JSON.stringify(body) });
  const clarify = async (line: string, id?: string): Promise<void> => {
    const answer = await post("/v1/asks/clarify", { question_line: line, ...(id === undefined ? {} : { before_start_id: id }) });
    expect([answer.status, (await answer.json() as { source: string }).source]).toEqual([200, "AI"]);
  };
  const step = (line: string) => ({ question_line: line, reading_level: "plain", site_language: "en" });
  /** The check at Next, which signs which question the lists and the Start are for. */
  const pressNext = async (line: string, id?: string, more: object = {}): Promise<string> => {
    const checked = await post("/v1/asks/paths/check", { ...step(line), ...(id === undefined ? {} : { before_start_id: id }), ...more });
    expect(checked.status).toBe(200);
    return checked.text();
  };
  const next = async (line: string, id?: string): Promise<string> => {
    const ref = /"check_ref":"([^"]+)"/u.exec(await pressNext(line, id))?.[1];
    expect(ref).toBeDefined();
    return ref!;
  };
  /** The lists as the page reads them; what its Start sends back of them. */
  const lists = async (line: string, id?: string): Promise<string> => {
    const ref = await next(line, id);
    const answer = await post("/v1/asks/paths/lists", { ...step(line), check: ref, box_line: line, said: { answers: [] } });
    expect(answer.status).toBe(200);
    await answer.text();
    return ref;
  };
  const askOf = (line: string, id?: string, check?: string): AskRequest => ({ question_line: line, risk_tier: "casual", tier_source: "ASKER", tier_provenance_ref: "asker:switch",
    composition_budget_tier: "low", depth_params: { depth: 1 }, decision_scope: "the switch", as_of: "2026-12-23T00:00:00.000Z", steering_presets: [], plan_tier: "premium",
    steering_annotations: [], ...(check === undefined ? {} : { start_check: { ref: check } }), ...(id === undefined ? {} : { before_start_id: id }) }) as AskRequest;
  /** Start pressed: the debate it made (one whose setup failed answers the page with an error). */
  const start = async (line: string, id?: string, check?: string, fails = false): Promise<string> => {
    const run = await made(fails);
    const answer = await post("/v1/asks", askOf(line, id, check));
    if (fails) expect(answer.status).toBeGreaterThanOrEqual(500); else expect(answer.status).toBe(202);
    return run;
  };
  return { here, post, clarify, next, pressNext, lists, askOf, made, start, uploaded: (): void => { here.restarted(); inForce = links(); } };
}
afterEach(async () => { await server?.close(); server = null; });

// ---- What becomes of a debate, as the code that ends it leaves it ----------------------------------------------------------------------------
async function job(runId: string): Promise<string> {
  const id = randomUUID();
  await seeded([`INSERT INTO core.work_item (work_item_id,run_id,battery_row_id,node_set,command_key,state,claimed_by,claim_deadline,created_at_seq)
    VALUES ($1,$2,'Q1','[]'::jsonb,$3,'CLAIMED','runner:switch',clock_timestamp()+interval '5 minutes',ledger.allocate_sequence())`, [id, runId, `switch:${randomUUID()}`]]);
  return id;
}
const become = (item: string, state: "FAILED" | "DONE" | "CLAIMED", reason: string | null = null) => seeded([`UPDATE core.work_item SET state=$2, terminal_reason=$3,
  claimed_by=CASE WHEN $2='CLAIMED' THEN 'runner:switch' END, claim_deadline=CASE WHEN $2='CLAIMED' THEN clock_timestamp()+interval '5 minutes' END,
  failed_at=CASE WHEN $2='FAILED' THEN clock_timestamp() ELSE failed_at END WHERE work_item_id=$1`, [item, state, reason]]);
const waive = (runId: string, reason: string) => seeded(["INSERT INTO ledger.model_spend_waiver (run_id,reason) VALUES ($1,$2) ON CONFLICT (run_id) DO NOTHING", [runId, reason]]);
/** Ended for good by the site, a year on. */
const ends = async (runId: string): Promise<void> => { await waive(runId, "RUN_ENDED"); await seeded(["INSERT INTO ledger.run_end_waiver (run_id) VALUES ($1)", [runId]]); };
/** The runner's own end of a debate with its answer. */
const finishes = async (item: string): Promise<void> => {
  expect(await new WorkItemRepository(runner, { releaseKey: "legacy", workerId: "runner:switch" }).settle({ workItemId: item, attemptId: randomUUID(), artifactRef: randomUUID() })).toBe(true);
};
/** One paid call of the debate itself: its id and its attempt's. */
async function works(runId: string, micros: number): Promise<Readonly<{ spend: string; attempt: string }>> {
  const [spend, attempt] = [randomUUID(), randomUUID()];
  await seeded([`INSERT INTO ledger.model_spend (spend_id,spend_source,run_id,attempt_id,provider_ref,charged_on,charge_micros,input_tokens,output_tokens)
    VALUES ($1,'RUN',$2,$3,'fake-provider',(clock_timestamp() AT TIME ZONE 'UTC')::date,$4,1,1)`, [spend, runId, attempt, micros]]);
  return { spend, attempt };
}
const stoppedForGood = async (runId: string): Promise<void> => become(await job(runId), "FAILED", SETUP);

// ---- What the site says was used -------------------------------------------------------------------------------------------------------------
const store = (rule?: BeforeStartRule): PostgresModelSpendStore => rule === undefined ? new PostgresModelSpendStore(runner) : new PostgresModelSpendStore(runner, rule);
const windows = (): readonly [Date, Date, Date] => [new Date(Date.now() - 400 * DAY), new Date(Date.now() - 20 * DAY), new Date(Date.now() + 60_000)];
type Used = Readonly<{ endedMonth: number; thisMonth: number; endedTeam: number; thisTeam: number; grant: number }>;
async function used(who: Person, rule?: BeforeStartRule): Promise<Used> {
  const [from, split, to] = windows();
  const read = store(rule);
  const own = { endedMonth: await read.readOwnerSpentMicros(who.ownerRef, from, split), thisMonth: await read.readOwnerSpentMicros(who.ownerRef, split, to) };
  // The month wall and the header read several windows at once; the two ways never differ.
  expect(await read.readOwnerSpentInRangesMicros(who.ownerRef, [{ from, to: split }, { from: split, to }])).toEqual([own.endedMonth, own.thisMonth]);
  return { ...own, endedTeam: await read.readOwnerSpentMicros(who.ownerRef, from, split, who.grant), thisTeam: await read.readOwnerSpentMicros(who.ownerRef, split, to, who.grant),
    grant: await read.readOwnerSpentMicros(who.ownerRef, from, to, who.grant, "PERSON_GRANT") };
}
const rows = async (who: Person): Promise<readonly Row[]> => (await database.pool.query<{ charge_id: string; lists: boolean; micros: string; team: boolean }>(
  `SELECT charge_id, false AS lists, charge_micros::text AS micros, funding_kind='INTERNAL' AS team FROM identity.ask_clarify_charge WHERE owner_ref=$1
   UNION ALL SELECT charge_id, true, charge_micros::text, funding_kind='INTERNAL' FROM identity.pre_start_charge WHERE owner_ref=$1`, [who.ownerRef]))
  .rows.map((row) => ({ ...row, micros: Number(row.micros) }));
/** These calls were made in a month that has ended since. */
const aged = (ids: readonly string[]) => seeded(
  ["UPDATE identity.ask_clarify_charge SET recorded_at=recorded_at-interval '40 days' WHERE charge_id=ANY($1::uuid[])", [ids]],
  ["UPDATE identity.pre_start_charge SET recorded_at=recorded_at-interval '40 days' WHERE charge_id=ANY($1::uuid[])", [ids]]);
/** Forty days go by: everything of this person's so far lies in a month that has ended. */
const monthPasses = (who: Person, runs: readonly string[]) => {
  const back = (table: string, column: string, where: string, value: unknown) =>
    [`UPDATE ${table} SET ${column}=${column}-interval '40 days' WHERE ${where}`, [value]] as const;
  return seeded(back("identity.ask_clarify_charge", "recorded_at", "owner_ref=$1", who.ownerRef), back("identity.pre_start_charge", "recorded_at", "owner_ref=$1", who.ownerRef),
    ...([["billing.run_charge_scope", "admitted_at"], ["ledger.model_spend", "recorded_at"], ["ledger.model_spend_waiver", "recorded_at"], ["ledger.run_end_waiver", "recorded_at"],
      ["ledger.set_aside_continue", "continued_at"], ["ledger.set_aside_finish", "finished_at"], ["core.work_item", "failed_at"],
      ["identity.private_erasure_audit_binding", "created_at"]] as const).map(([table, column]) => back(table, column, "run_id=ANY($1::uuid[])", runs)));
};
const quota = (who: Person, runId: string, rule?: BeforeStartRule) => readRunQuotaUsed(runner, { ownerRef: who.ownerRef, runId }, ...(rule === undefined ? [] : [rule]) as []);
const sum = (of: readonly Row[], keep: (row: Row) => boolean = () => true): number => of.filter(keep).reduce((total, row) => total + row.micros, 0);
/**
 * The site's own day as its ceiling reads it, and what the Owner's cost page shows for it: all of it, and the site's own part (0118's source; no
 * other test of this file writes one).
 */
async function siteDay(): Promise<Readonly<{ day: number; shown: number; sites: Readonly<{ calls: number; micros: number }> }>> {
  const today = costEnvelopeDay(new Date());
  const page = await new PostgresCostReadoutReader(database.pool).readDays({ from: today, to: today });
  const own = page.steps.find((line) => line.code === "LANGUAGE_CHECK");
  return { day: await store().readDaySpentMicros(today), shown: page.total.chargeMicros, sites: { calls: own?.charges ?? 0, micros: own?.chargeMicros ?? 0 } };
}
const NOTHING: Used = { endedMonth: 0, thisMonth: 0, endedTeam: 0, thisTeam: 0, grant: 0 };

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  pools = await apiTestPools(database, import.meta.url);
  runner = await runnerPoolOrSuperuser(database);
}, 600_000);
afterAll(async () => { await database?.stop(); });

describe("a random life of a person's questions, pressed on the site's own routes", () => {
  const SEED = 20_261_224, HISTORIES = 130;
  const MOVES = ["clarify", "clarify", "lists", "lists", "start", "start", "start", "start while writing", "setup fails", "setup fails while writing", "upload", "cancel",
    "plan or funding ends", "work", "work", "work", "bought again", "work after the end", "stop", "stop", "set aside", "set aside", "continue", "continue", "continue", "continue", "finish",
    "finish", "end", "for good", "a month passes", "delete"] as const;
  type Debate = { run: string; item: string | null; state: "OPEN" | "STOPPED" | "ASIDE" | "CANCELLED" | "OVER"; deleted: boolean; finished?: boolean; team: boolean };
  type Question = { line: string; id: string | undefined; check: string | undefined; clarified: boolean; listed: boolean; debate: Debate | null };
  /** `own`: a call of the debate itself (`attempt`). `named`: the call says which question it was made for. `back`: given back, for good or (ASIDE) until its debate finishes. */
  type Call = Row & { ended: boolean; question: Question; named: boolean; debate: Debate | null; back: false | "ASIDE" | "FOR GOOD"; own: string | null };

  it(`over ${HISTORIES} histories: each paid call is charged once, given back only for a stop of ours and once, counts again only at the finish and in its month, and an ended month never rises`, async () => {
    let state = SEED;
    // mulberry32: the same histories on every run.
    const random = (): number => {
      state = (state + 0x6d2b79f5) | 0;
      let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
      mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
      return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
    };
    const pick = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
    const seen = new Map<string, number>();
    let [lowered, returned, laterMonth] = [0, 0, 0];
    for (let history = 0; history < HISTORIES; history += 1) {
      const who = await person();
      const s = await site(who);
      const calls: Call[] = [];
      const log: string[] = [];
      const questions: Question[] = [];
      /** Every debate each question ever made. */
      const runsOf = new Map<Question, string[]>();
      const ask = (): Question => {
        // A page of the release before says no id with its calls; its Start still brings back the lists' signed check.
        const made: Question = { line: `Should town ${history} build pier ${questions.length + 1}?`, id: random() < 0.8 ? randomUUID() : undefined, check: undefined,
          clarified: false, listed: false, debate: null };
        questions.push(made);
        return made;
      };
      ask();
      /** The calls written since: each AI asked is one row, no more and no less. */
      let asked = 0;
      const written = async (question: Question, named: (row: Row) => boolean): Promise<Call[]> => {
        const fresh = (await rows(who)).filter((row) => !calls.some((call) => call.charge_id === row.charge_id))
          .map((row): Call => ({ ...row, ended: false, question, named: named(row), debate: null, back: false, own: null }));
        const total = s.here.asked();
        expect(fresh.length, log.join("; ")).toBe(total - asked);
        asked = total;
        calls.push(...fresh);
        return fresh;
      };
      const free = (question: Question): boolean => question.debate === null || question.debate.state === "CANCELLED" || question.debate.state === "OVER";
      /** The rule, said once more here: a Start takes the calls of its question that are nobody's, or of a debate that never started and kept them counted. */
      const takes = (question: Question, debate: Debate): void => {
        for (const call of calls) {
          if (call.question !== question || !call.named || call.back !== false || call.own !== null) continue;
          if (call.debate === null || call.debate.state === "CANCELLED") call.debate = debate;
        }
        question.debate = debate;
        runsOf.set(question, [...runsOf.get(question) ?? [], debate.run]);
      };
      const givesBack = (debate: Debate, how: "ASIDE" | "FOR GOOD", own = true): void => {
        for (const call of calls) if (call.debate === debate && (own || call.own === null) && call.back !== "FOR GOOD") call.back = how;
      };
      let last = await used(who);
      expect(last).toEqual(NOTHING);
      let months = 0;
      for (let step = 0, tried = 0; step < 18 && tried < 300; tried += 1) {
        const move = pick(MOVES);
        const question = pick(questions);
        const { debate } = question;
        const [open, live] = [debate?.state === "OPEN", debate !== null && !debate.deleted];
        s.here.account.funding = random() < 0.35 ? who.grant : null;
        const said = (words: string): void => { log.push(`${move} ${questions.indexOf(question) + 1}${s.here.account.funding === null ? "" : " team"} ${words}`); };
        let mayLower = false;
        let added: Call[] = [];
        if ((move === "clarify" || move === "lists") && free(question)) {
          if (move === "clarify") { await s.clarify(question.line, question.id); question.clarified = true; }
          else { question.check = await s.lists(question.line, question.id); question.listed = true; }
          said("");
          added = await written(question, (row) => row.lists || question.id !== undefined);
          // Without an id, a Start names only the reading its check came from: an earlier one of the same words, lost with its process, stays as it was.
          if (question.id === undefined && added.some((call) => call.lists)) for (const call of calls) if (call.question === question && !added.includes(call)) call.named = false;
          if (random() < 0.35) { await aged(added.map((call) => call.charge_id)); for (const call of added) call.ended = true; }
          if (added.length > 0 && questions.length < 3 && random() < 0.3) ask();
        } else if ((move === "start" || move === "setup fails") && free(question)) {
          const made: Debate = { run: await s.start(question.line, question.id, question.check, move === "setup fails"), item: null, state: "OPEN", deleted: false, team: s.here.account.funding !== null };
          takes(question, made);
          // "Just answer it": a Start with no check from Next asks the clarifying questions itself, unless their answers are still kept. The call
          // is this debate's; with no id from the page, no later Start can name it.
          if (question.check === undefined) {
            added = await written(question, () => question.id !== undefined);
            expect(added).toHaveLength(question.clarified ? 0 : 1);
            for (const call of added) call.debate = made;
            question.clarified = true;
          }
          if (move === "setup fails") { made.state = "OVER"; givesBack(made, "FOR GOOD"); mayLower = true; }
          said("");
        } else if ((move === "start while writing" || move === "setup fails while writing") && free(question) && question.id !== undefined && !question.clarified) {
          s.here.hold("CLARIFY");
          const before = s.here.asked("CLARIFY");
          const writing = s.clarify(question.line, question.id);
          await expect.poll(() => s.here.asked("CLARIFY"), { timeout: 30_000 }).toBe(before + 1);
          const fails = move === "setup fails while writing";
          // With Next's check: a Start without one waits for the questions still being written ("Just answer it", tested below).
          question.check ??= await s.next(question.line, question.id);
          const made: Debate = { run: await s.start(question.line, question.id, question.check, fails), item: null, state: "OPEN", deleted: false, team: s.here.account.funding !== null };
          takes(question, made);
          s.here.letGo("CLARIFY");
          await writing;
          question.clarified = true;
          said("");
          added = await written(question, () => true);
          expect(added).toHaveLength(1);
          added[0]!.debate = made;
          if (fails) { made.state = "OVER"; givesBack(made, "FOR GOOD"); mayLower = true; }
        } else if (move === "a month passes") {
          if (months > 2 || calls.length === 0) continue;
          months += 1;
          await monthPasses(who, questions.flatMap((one) => runsOf.get(one) ?? []));
          for (const call of calls) call.ended = true;
          last = { ...last, endedMonth: last.endedMonth + last.thisMonth, thisMonth: 0, endedTeam: last.endedTeam + last.thisTeam, thisTeam: 0 };
          said("");
        } else if (move === "upload") {
          s.uploaded();
          for (const one of questions) { one.clarified = false; one.listed = false; }
          said("");
        } else if (debate === null) continue;
        else if (move === "plan or funding ends" && open && live && debate.item === null) {
          await become(debate.item = await job(debate.run), "FAILED", `RUN_SETUP_FAILED:${pick(["PLAN_CHANGED", "FUNDING_ENDED"])}`);
          debate.state = "CANCELLED"; said("");
        } else if ((move === "work" && open) || (move === "work after the end" && live && debate.state === "OVER" && debate.finished === true)) {
          if (open) debate.item ??= await job(debate.run);
          const micros = 1_000 + Math.floor(random() * 9_000);
          const { spend, attempt } = await works(debate.run, micros);
          calls.push({ charge_id: spend, lists: false, micros, team: debate.team, ended: false, question, named: false, debate, back: false, own: attempt });
          said("");
        } else if (move === "bought again" && open && calls.some((call) => call.debate === debate && call.own !== null && call.back !== "FOR GOOD")) {
          // A Continue had to buy a call again: the earlier copy of it is the site's from now on.
          const earlier = pick(calls.filter((call) => call.debate === debate && call.own !== null && call.back !== "FOR GOOD"));
          await seeded(["INSERT INTO ledger.model_spend_call_waiver (attempt_id,run_id) VALUES ($1,$2)", [earlier.own, debate.run]]);
          earlier.back = "FOR GOOD"; mayLower = true; said("");
        }
        else if (move === "cancel" && open && live) { await become(debate.item ??= await job(debate.run), "FAILED", CANCELLED); debate.state = "CANCELLED"; said(""); }
        else if (move === "stop" && open) { await become(debate.item ??= await job(debate.run), "FAILED", random() < 0.7 ? OURS : "PERSON_ALLOWANCE_REACHED"); debate.state = "STOPPED"; said(""); }
        else if (move === "set aside" && open) {
          await become(debate.item ??= await job(debate.run), "FAILED", SET_ASIDE);
          await waive(debate.run, "BACKSTOP");
          debate.state = "ASIDE"; givesBack(debate, "ASIDE"); mayLower = true; said("");
        } else if (move === "continue" && live && (debate.state === "STOPPED" || debate.state === "ASIDE")) {
          await become(debate.item!, "CLAIMED");
          if (debate.state === "ASIDE") await seeded([`INSERT INTO ledger.set_aside_continue (work_item_id,reopen_no,run_id)
            SELECT $1,count(*)+1,$2 FROM ledger.set_aside_continue WHERE run_id=$2`, [debate.item, debate.run]]);
          debate.state = "OPEN"; said("");
        } else if (move === "finish" && open) {
          await finishes(debate.item ??= await job(debate.run));
          debate.state = "OVER"; debate.finished = true;
          // Everything a set-aside gave back counts again, at this moment: also what was made in a month that has ended.
          for (const call of calls) if (call.debate === debate && call.back === "ASIDE") {
            returned += 1;
            if (call.ended) laterMonth += 1;
            call.back = false; call.ended = false;
          }
          said("");
        }
        else if (move === "end" && live && debate.state === "STOPPED") { await ends(debate.run); debate.state = "OVER"; givesBack(debate, "FOR GOOD"); mayLower = true; said(""); }
        else if (move === "for good" && open) { await become(debate.item ??= await job(debate.run), "FAILED", "PATHS_SET_MISSING"); debate.state = "OVER"; givesBack(debate, "FOR GOOD", false); mayLower = true; said(""); }
        else if (move === "delete" && live && !open) {
          await seeded([`INSERT INTO identity.private_erasure_audit_binding (request_ref,user_id,session_id,run_id,grant_id,audit_id,audit_actor_ref,audit_target_ref,created_at)
            VALUES (gen_random_uuid(),$1,gen_random_uuid(),$2,gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),clock_timestamp())`,
          [who.identity.authenticated.userId, debate.run]]);
          debate.deleted = true; said("");
        } else continue;
        step += 1;
        seen.set(move, (seen.get(move) ?? 0) + 1);
        const now = await used(who);
        const story = `history ${history}: ${log.join("; ")}`;
        const counts = (keep: (call: Call) => boolean): number => sum(calls.filter((call) => !call.back && keep(call)));
        // Each figure is exactly the calls not given back, each once.
        expect(now, story).toEqual({ endedMonth: counts((call) => call.ended && !call.team), thisMonth: counts((call) => !call.ended && !call.team),
          endedTeam: counts((call) => call.ended && call.team), thisTeam: counts((call) => !call.ended && call.team), grant: counts((call) => call.team) });
        // The other readers of the same calls: the borrow notice's list, the withdrawal's credit used, and each debate's own share.
        const [from, split, to] = windows();
        const listed = async (since: Date, until: Date): Promise<number> => (await store().readOwnerChargesMicros(who.ownerRef, since, until)).reduce((total, one) => total + one.chargeMicros, 0);
        expect([await listed(from, split), await listed(split, to)], story).toEqual([counts((call) => call.ended && !call.team && call.own !== null), counts((call) => !call.ended && !call.team && call.own !== null)]);
        expect((await store().readWithdrawalSpend(who.ownerRef, split, to)).spentMicros, story).toBe(now.thisMonth);
        if (debate !== null) expect((await store().readOwnerRunCharge(who.ownerRef, debate.run))?.chargeMicros ?? null, story).toBe(debate.team ? null : counts((call) => call.debate === debate && call.own !== null));
        // A month that ended goes down only by a stop of ours, and up only by the calls this very step put into it.
        const [own, team] = [false, true].map((funded) => sum(added.filter((call) => call.ended && call.team === funded))) as [number, number];
        expect(now.endedMonth, story).toBeLessThanOrEqual(last.endedMonth + own);
        expect(now.endedTeam, story).toBeLessThanOrEqual(last.endedTeam + team);
        if (!mayLower) expect([now.endedMonth, now.endedTeam], story).toEqual([last.endedMonth + own, last.endedTeam + team]);
        else if (now.endedMonth < last.endedMonth || now.endedTeam < last.endedTeam) lowered += 1;
        last = now;
        // What a stopped debate says of itself: SOME exactly while a call before its Start still counts.
        for (const one of new Set(calls.map((call) => call.debate))) {
          if (one !== null && !one.deleted) expect(await quota(who, one.run), story).toBe(calls.some((call) => call.debate === one && call.back === false) ? "SOME" : "NONE");
        }
      }
      await s.here.close();
      server = null;
    }
    // Every kind of move happened many times, and an ended month was lowered many times: the rule was tried, not passed by.
    for (const move of new Set(MOVES)) expect(seen.get(move) ?? 0, move).toBeGreaterThan(4);
    expect(lowered).toBeGreaterThan(5);
    // And calls came back at a finish many times, some of them made in a month that had ended by then.
    expect([returned > 20, laterMonth > 5], `${returned} ${laterMonth}`).toEqual([true, true]);
    expect(giving).toEqual([]);
  }, 3_000_000);
});

describe("one question at a time", () => {
  const LINE = "Should Harbour Town build a second pier?";

  it("a call still running at Start is the debate's though its person signed out meanwhile, and one begun after Start is not", async () => {
    const who = await person();
    const s = await site(who);
    const id = randomUUID();
    s.here.hold("CLARIFY");
    const writing = s.clarify(LINE, id);
    await expect.poll(() => s.here.asked("CLARIFY"), { timeout: 30_000 }).toBe(1);
    const run = await s.start(LINE, id, await s.next(LINE, id));
    await database.pool.query("UPDATE identity.session SET revoked_at=clock_timestamp() WHERE user_id=$1", [who.identity.authenticated.userId]);
    s.here.letGo("CLARIFY");
    await writing;
    const [call] = await rows(who);
    expect((await used(who)).thisMonth).toBe(call!.micros);
    await stoppedForGood(run);
    expect(await used(who)).toEqual(NOTHING);
    await database.pool.query("UPDATE identity.session SET revoked_at=NULL WHERE user_id=$1", [who.identity.authenticated.userId]);
    // The same page goes on asking after its Start: that call is for no debate yet, so it counts.
    await s.lists(LINE, id);
    expect((await used(who)).thisMonth).toBe(sum(await rows(who), (row) => row.lists));
  }, 300_000);

  it("\"Just answer it\" pressed while the page's questions are still being written waits for them and buys nothing again; that debate takes the call", async () => {
    const who = await person();
    const s = await site(who);
    const id = randomUUID();
    s.here.hold("CLARIFY");
    const writing = s.clarify(LINE, id);
    await expect.poll(() => s.here.asked("CLARIFY"), { timeout: 30_000 }).toBe(1);
    const starting = s.start(LINE, id);
    await new Promise((resolve) => { setTimeout(resolve, 500); });
    s.here.letGo("CLARIFY");
    const [, run] = await Promise.all([writing, starting]);
    const all = await rows(who);
    expect(all).toHaveLength(1);
    expect((await used(who)).thisMonth).toBe(sum(all));
    await stoppedForGood(run);
    expect(await used(who)).toEqual(NOTHING);
  }, 300_000);

  it("two Starts of one question at the same moment: each call goes to one of them, and both stopped give each back once", async () => {
    const who = await person();
    const s = await site(who);
    const id = randomUUID();
    await s.clarify(LINE, id);
    const check = await s.lists(LINE, id);
    const all = await rows(who);
    const runs = [await s.made(false), await s.made(false)];
    const answers = await Promise.all([s.post("/v1/asks", s.askOf(LINE, id, check)), s.post("/v1/asks", s.askOf(LINE, id, check))]);
    expect(answers.map((answer) => answer.status)).toEqual([202, 202]);
    const figures = [(await used(who)).thisMonth];
    for (const run of runs) { await stoppedForGood(run); figures.push((await used(who)).thisMonth); }
    expect([figures[0], figures[2]]).toEqual([sum(all), 0]);
    expect((await database.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM identity.before_start_link WHERE owner_ref=$1 AND link_no>1", [who.ownerRef])).rows[0]!.n).toBe(0);
  }, 300_000);

  it("another person's id names nothing of theirs: their calls stay where they are", async () => {
    const [maria, ion] = [await person(), await person()];
    const id = randomUUID();
    const hers = await site(maria);
    await hers.clarify(LINE, id);
    await hers.here.close();
    const his = await site(ion);
    await stoppedForGood(await his.start(LINE, id));
    expect((await used(maria)).thisMonth).toBe(sum(await rows(maria)));
    expect(await used(ion)).toEqual(NOTHING);
  }, 300_000);
});

describe("the check of the question and the choice of its language", () => {
  const LINE = "Should Harbour Town build a second pier?";
  const BOTH = CHECK_MICROS + LANGUAGE_MICROS;

  it("count on the person's quota at once, for a plan and for a team member, come back when we stop the debate, and count again when it finishes after all", async () => {
    for (const team of [false, true]) {
      const who = await person();
      const checks = checksWithCounts();
      const s = await site(who, checks);
      if (team) s.here.account.funding = who.grant;
      const month = async (): Promise<number> => { const all = await used(who); return team ? all.thisTeam : all.thisMonth; };
      const id = randomUUID();
      const check = await s.next(LINE, id);
      expect(await month()).toBe(BOTH);
      // The same words again: the check is remembered, so nothing is bought and nothing more counts.
      await s.next(LINE, id);
      expect(await month()).toBe(BOTH);
      const run = await s.start(LINE, id, check);
      // Start asks for no language again: the check at Next decided it.
      const atStart = await month();
      const calls = checks.asked.length;
      expect(atStart).toBe(checks.asked.reduce((total, one) => total + (one === "QUESTION" ? CHECK_MICROS : LANGUAGE_MICROS), 0));
      expect(checks.asked.filter((one) => one === "LANGUAGE")).toHaveLength(1);
      const item = await job(run);
      await waive(run, "BACKSTOP");
      await become(item, "FAILED", SET_ASIDE);
      expect(await month()).toBe(0);
      await become(item, "CLAIMED");
      await seeded(["INSERT INTO ledger.set_aside_continue (work_item_id,reopen_no,run_id) VALUES ($1,1,$2)", [item, run]]);
      expect(await month()).toBe(0);
      await finishes(item);
      expect(await month()).toBe(atStart);
      // Each call was paid by one of the two, never by both.
      expect([checks.sites, checks.asked.length]).toEqual([[], calls]);
      await s.here.close();
      server = null;
    }
  }, 300_000);

  it("a question the check refuses, or that no AI could check, counts for neither call; they are the site's own cost", async () => {
    for (const verdict of ["REFUSE", "CRISIS", "UNREADABLE"] as const) {
      const who = await person();
      const checks = checksWithCounts({ verdict: () => verdict });
      const s = await site(who, checks);
      expect(await s.pressNext(LINE, randomUUID())).not.toContain("check_ref");
      expect(await used(who)).toEqual(NOTHING);
      expect(checks.sites.length).toBe(checks.asked.length);
      expect(await rows(who)).toEqual([]);
      await s.here.close();
      server = null;
    }
  }, 300_000);

  it("a reply that could not be read counts beside the one that passed; one whose vendor named no counts does not", async () => {
    const who = await person();
    let first = true;
    const checks = checksWithCounts({ verdict: () => { const verdict = first ? "UNREADABLE" as const : "PASS" as const; first = false; return verdict; } });
    const s = await site(who, checks);
    await s.next(LINE, randomUUID());
    expect((await used(who)).thisMonth).toBe(2 * CHECK_MICROS + LANGUAGE_MICROS);
    await s.here.close();
    const other = await person();
    const uncounted = checksWithCounts({ verdict: () => "NO_COUNTS" });
    const there = await site(other, uncounted);
    await there.next(LINE, randomUUID());
    expect((await used(other)).thisMonth).toBe(LANGUAGE_MICROS);
    expect(uncounted.sites).toHaveLength(1);
  }, 300_000);

  it("an offer of another wording counts, and so do the checks of the wording the person then takes", async () => {
    const who = await person();
    const REWRITE = "Should Harbour Town build a second pier now?";
    const checks = checksWithCounts({ rewriteOf: (line) => (line === LINE ? REWRITE : null) });
    const s = await site(who, checks);
    const id = randomUUID();
    const offered = await s.pressNext(LINE, id);
    const ref = /"check_ref":"([^"]+)"/u.exec(offered)![1]!;
    expect(offered).toContain(REWRITE);
    expect((await used(who)).thisMonth).toBe(BOTH);
    await s.pressNext(REWRITE, id, { question_language_choice: { check_ref: ref, choice: "USE_REWRITE", original_question_line: LINE } });
    expect((await used(who)).thisMonth).toBe(BOTH + CHECK_MICROS);
    expect(checks.sites).toEqual([]);
  }, 300_000);

  it("the answers a person gives after Next are checked with the question before the paths are written: that call counts too, once", async () => {
    const who = await person();
    const checks = checksWithCounts();
    const s = await site(who, checks);
    const check = await s.next(LINE, randomUUID());
    const press = async (): Promise<number> => {
      const answer = await s.post("/v1/asks/paths/lists", { question_line: LINE, reading_level: "plain", site_language: "en", check, box_line: LINE, said: { answers: [{ question: "Until when?", answer: "Up to 2050" }] } });
      expect(answer.status).toBe(200);
      await answer.text();
      return sum(await rows(who), (row) => !row.lists);
    };
    expect(await press()).toBe(BOTH + CHECK_MICROS);
    expect(await press()).toBe(BOTH + CHECK_MICROS);
    expect(checks.asked).toEqual(["QUESTION", "LANGUAGE", "QUESTION"]);
    expect((await used(who)).thisMonth).toBe(sum(await rows(who)));
  }, 300_000);

  it("a Start with no check at Next has both of its own, given to its debate; a Start the site itself does not make used nothing", async () => {
    const who = await person();
    const checks = checksWithCounts();
    let busy: Error | null = new Error("the AIs are busy");
    const s = await site(who, checks, () => busy);
    s.here.outOfReach.add("CLARIFY");
    const id = randomUUID();
    const refusedStart = await s.post("/v1/asks", s.askOf(LINE, id));
    expect(refusedStart.status).toBeGreaterThanOrEqual(400);
    expect(await used(who)).toEqual(NOTHING);
    expect(checks.sites).toHaveLength(2);
    busy = null;
    const run = await s.start(LINE, id);
    expect((await used(who)).thisMonth).toBe(BOTH);
    expect(checks.sites).toHaveLength(2);
    await stoppedForGood(run);
    expect(await used(who)).toEqual(NOTHING);
    // One whose setup failed was made, so its calls are its own and come back with it.
    await s.start(LINE, randomUUID(), undefined, true);
    expect(await rows(who)).toHaveLength(4);
    expect(await used(who)).toEqual(NOTHING);
  }, 300_000);

  it("with no room left in the month a Start's own checks are the site's, so nobody is taken past their quota by them", async () => {
    const who = await person();
    const checks = checksWithCounts();
    const s = await site(who, checks);
    s.here.account.room = false;
    await s.start(LINE, randomUUID());
    expect(await used(who)).toEqual(NOTHING);
    expect(checks.sites).toHaveLength(2);
  }, 300_000);
});

describe("the words two paths are joined with", () => {
  const LINE = "Should Harbour Town build a second pier?";
  it("count when the AI answered in time; answered after the person was told that no AI wrote them, they count on the site and never on the person, not even once the debate is made", async () => {
    for (const late of [false, true]) {
      const who = await person();
      const s = await site(who, undefined, undefined, late ? { combineDeadlineMs: 300 } : undefined);
      const id = randomUUID();
      const check = await s.next(LINE, id);
      const before = await used(who);
      const dayBefore = await siteDay();
      if (late) s.here.hold("COMBINE");
      const answer = await s.post("/v1/asks/paths/combine", { context: { kind: "MENU", question_line: LINE, check_ref: check, menu_id: "AAAAAAAAAAAAAAAAAAAAAA" },
        reading_level: "plain", members: [{ viewpoint_id: "pt11", pick_no: null, title: "Queues", question: "Would shorter queues at the old pier make a second one needless?" },
          { viewpoint_id: "pt12", pick_no: null, title: "Winters", question: "Would a second pier stand empty through the quiet winter months?" }] });
      expect(answer.status).toBe(200);
      const said = await answer.json() as Record<string, unknown>;
      if (late) {
        expect(said).toEqual({ source: "NONE", reason: "DEADLINE" });
        s.here.letGo("COMBINE");
        await vi.waitFor(() => { expect(s.here.reported).toContain("api.start_step.late_call_not_counted"); }, 10_000);
      } else {
        expect(said.source).toBe("AI");
      }
      // Paid either way, so it is in the site's day either way, once, and the Owner's page shows it there.
      await vi.waitFor(async () => { expect((await siteDay()).day).toBeGreaterThan(dayBefore.day); }, 10_000);
      const day = await siteDay();
      const cost = day.day - dayBefore.day;
      expect(day.shown - dayBefore.shown).toBe(cost);
      expect([day.sites.calls - dayBefore.sites.calls, day.sites.micros - dayBefore.sites.micros]).toEqual(late ? [1, cost] : [0, 0]);
      // The check at Next goes with the Start, so it asks no clarifying question of its own.
      const run = await s.start(LINE, id, check);
      const after = await used(who);
      if (late) expect([after, await rows(who)]).toEqual([before, []]);
      else {
        expect(after.thisMonth).toBeGreaterThan(before.thisMonth);
        expect(await rows(who)).toMatchObject([{ lists: true, micros: after.thisMonth }]);
        // It is the debate's: stopped by us, it comes back.
        await stoppedForGood(run);
        expect(await used(who)).toEqual(NOTHING);
      }
      await s.here.close();
      server = null;
    }
  }, 300_000);
});

describe("the one setting, and the release before beside this one", () => {
  const LINE = "Should Harbour Town build a second pier?";

  it("everything, or only the calls from a time on: an older question's calls then read as they always did, a newer one's by the rule in force", async () => {
    const who = await person();
    const s = await site(who);
    const asked = async (line: string): Promise<Readonly<{ calls: readonly Row[]; run: string }>> => {
      const [before, id] = [new Set((await rows(who)).map((row) => row.charge_id)), randomUUID()];
      await s.clarify(line, id);
      const check = await s.lists(line, id);
      const calls = (await rows(who)).filter((row) => !before.has(row.charge_id));
      return { calls, run: await s.start(line, id, check) };
    };
    const older = await asked("Should Harbour Town build a second pier?");
    await aged(older.calls.map((call) => call.charge_id));
    const newer = await asked("Should Harbour Town run a winter ferry?");
    const fromNow: BeforeStartRule = { kind: "CALLS_FROM", at: windows()[1].toISOString() };
    // Running: all three ways of reading say the same.
    const running: Used = { ...NOTHING, endedMonth: sum(older.calls), thisMonth: sum(newer.calls) };
    for (const rule of [undefined, fromNow, AS_THE_RELEASE_BEFORE]) expect(await used(who, rule)).toEqual(running);
    // Stopped, and they can still continue: the rule before gave the lists back already, the rule in force gives nothing yet.
    const jobs = [await job(older.run), await job(newer.run)];
    for (const item of jobs) await become(item, "FAILED", OURS);
    const small = (calls: readonly Row[]): number => sum(calls, (row) => !row.lists);
    expect(await used(who)).toEqual(running);
    expect(await used(who, fromNow)).toEqual({ ...running, endedMonth: small(older.calls) });
    expect(await used(who, AS_THE_RELEASE_BEFORE)).toEqual({ ...NOTHING, endedMonth: small(older.calls), thisMonth: small(newer.calls) });
    // Ended by the site: all of it comes back by the rule in force, the small calls never by the rule before.
    for (const one of [older, newer]) await ends(one.run);
    expect(await used(who)).toEqual(NOTHING);
    expect(await used(who, fromNow)).toEqual({ ...NOTHING, endedMonth: small(older.calls) });
    expect(await used(who, AS_THE_RELEASE_BEFORE)).toEqual({ ...NOTHING, endedMonth: small(older.calls), thisMonth: small(newer.calls) });
  }, 300_000);

  it("the four old debates whose lists the rule before had given back: their ended month never rises, not on the day of the switch, nor at a first or a second Continue", async () => {
    const [SMALL, LISTS] = [22, 33];
    const kinds = ["stopped, can continue", "stopped at the person's own limit", "stopped, then deleted", "stopped, then handed over"] as const;
    const old: { kind: string; team: boolean; item: string; month: (rule?: BeforeStartRule) => Promise<number>; goesOn: boolean; figures: number[] }[] = [];
    for (const kind of kinds) for (const team of [false, true]) {
      const who = await person();
      const run = async (): Promise<string> => {
        const id = randomUUID();
        await seeded(["INSERT INTO core.run_ownership_event (run_id,owner_ref,at_seq) VALUES ($1,$2,ledger.allocate_sequence())", [id, who.ownerRef]]);
        return id;
      };
      // As the release before writes them: a clarifying call that names nothing, a list with the reading's own try, 0165's giving at Start.
      const spend = { ownerRef: who.ownerRef, grant: team ? who.grant : null, chargedOn: new Date().toISOString().slice(0, 10), inputTokens: 700, outputTokens: 90 };
      const tryRef = createHash("sha256").update(randomUUID()).digest("hex");
      await recordAskClarifyCharge(pools.system, { ...spend, spendId: randomUUID(), providerRef: ASK_CLARIFY_SPEND_REF, chargeMicros: SMALL, tryRef: null });
      await recordPreStartCharge(pools.system, { ...spend, spendId: randomUUID(), kind: "LIST", providerRef: preStartSpendRef("LIST", "deepinfra", "zai-org/GLM-5.3-Flash"), chargeMicros: LISTS, tryRef });
      const first = await run();
      expect(await linkPreStartTry(pools.system, { ownerRef: who.ownerRef, tryRef, runId: first })).toBe(1);
      let [runs, item] = [[first], await job(first)];
      await become(item, "FAILED", kind === "stopped at the person's own limit" ? "PERSON_ALLOWANCE_REACHED" : OURS);
      await monthPasses(who, runs);
      if (kind === "stopped, then deleted") await seeded([`INSERT INTO identity.private_erasure_audit_binding (request_ref,user_id,session_id,run_id,grant_id,audit_id,audit_actor_ref,audit_target_ref,created_at)
        VALUES (gen_random_uuid(),$1,gen_random_uuid(),$2,gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),clock_timestamp())`, [who.identity.authenticated.userId, first]]);
      if (kind === "stopped, then handed over") {
        const next = await run();
        await seeded(["INSERT INTO core.run_supersession (old_run_id,new_run_id,reason) VALUES ($1,$2,'READMITTED')", [first, next]]);
        [runs, item] = [[...runs, next], await job(next)];
      }
      const month = async (rule?: BeforeStartRule): Promise<number> => { const read = await used(who, rule); return team ? read.endedTeam : read.endedMonth; };
      old.push({ kind, team, item, month, goesOn: kind !== "stopped, then deleted", figures: [await month(AS_THE_RELEASE_BEFORE)] });
    }
    const all = async (): Promise<void> => { for (const one of old) one.figures.push(await one.month()); };
    // Without the step's own list the new rule alone would raise all of them, once.
    for (const one of old) expect([one.kind, one.team, await one.month()]).toEqual([one.kind, one.team, SMALL + LISTS]);
    // The day of the switch: the step's file, run where its list is not there yet.
    await database.pool.query("DROP TABLE identity.before_start_frozen");
    await database.pool.query(await readFile(new URL("../../migrations/0292_set_aside_finish.sql", import.meta.url), "utf8"));
    await all();
    for (let time = 1; time <= 2; time += 1) {
      for (const one of old) if (one.goesOn) await become(one.item, "CLAIMED");
      await all();
      for (const one of old) if (one.goesOn) await become(one.item, "FAILED", OURS);
      await all();
    }
    // Before the switch, on its day, continued, stopped again, continued again, stopped again.
    for (const one of old) expect([one.kind, one.team, ...one.figures]).toEqual([one.kind, one.team, ...Array<number>(6).fill(SMALL)]);
    // The other form keeps the old rise for such a debate: each Continue raises its ended month again.
    const going = old[0]!;
    const fromNow: BeforeStartRule = { kind: "CALLS_FROM", at: windows()[1].toISOString() };
    const other = [await going.month(fromNow)];
    for (const state of ["CLAIMED", "FAILED", "CLAIMED"] as const) { await become(going.item, state, state === "FAILED" ? OURS : null); other.push(await going.month(fromNow)); }
    expect(other).toEqual([SMALL, SMALL + LISTS, SMALL, SMALL + LISTS]);
  }, 300_000);

  it("while the release before still runs: its calls count at once, its lists come back when its debate is stopped, its clarifying calls never, and no person sees this one's calls twice", async () => {
    const who = await person();
    const s = await site(who);
    const spend = { ownerRef: who.ownerRef, grant: null, chargedOn: new Date().toISOString().slice(0, 10), inputTokens: 700, outputTokens: 90 };
    // As its own code writes them: a clarifying call that names nothing, a list with the reading's own try, and 0165's giving at Start.
    const theirs = createHash("sha256").update(randomUUID()).digest("hex");
    await recordAskClarifyCharge(pools.system, { ...spend, spendId: randomUUID(), providerRef: ASK_CLARIFY_SPEND_REF, chargeMicros: 22, tryRef: null });
    await recordPreStartCharge(pools.system, { ...spend, spendId: randomUUID(), kind: "LIST", providerRef: preStartSpendRef("LIST", "deepinfra", "zai-org/GLM-5.3-Flash"), chargeMicros: 33, tryRef: theirs });
    const theirRun = randomUUID();
    await seeded(["INSERT INTO core.run_ownership_event (run_id,owner_ref,at_seq) VALUES ($1,$2,ledger.allocate_sequence())", [theirRun, who.ownerRef]]);
    expect(await linkPreStartTry(pools.system, { ownerRef: who.ownerRef, tryRef: theirs, runId: theirRun })).toBe(1);
    const id = randomUUID();
    await s.clarify(LINE, id);
    const check = await s.lists(LINE, id);
    const mine = (await rows(who)).filter((row) => row.micros !== 22 && row.micros !== 33);
    const run = await s.start(LINE, id, check);
    // Both releases read the same month while everything runs, whichever of them wrote a call.
    for (const rule of [undefined, AS_THE_RELEASE_BEFORE]) expect((await used(who, rule)).thisMonth).toBe(55 + sum(mine));
    await stoppedForGood(theirRun);
    for (const rule of [undefined, AS_THE_RELEASE_BEFORE]) expect((await used(who, rule)).thisMonth).toBe(22 + sum(mine));
    await stoppedForGood(run);
    expect((await used(who)).thisMonth).toBe(22);
    // The release before gives this one's lists back as its own, and goes on counting the clarifying call it knows no give-back of: never less than is due.
    expect((await used(who, AS_THE_RELEASE_BEFORE)).thisMonth).toBe(22 + sum(mine, (row) => !row.lists));
  }, 300_000);
});
