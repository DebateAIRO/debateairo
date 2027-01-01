/**
 * V-28 (DL4-F2) — THE PERSISTED SPEND, AND THE TWO GUARDS BUILT ON IT.
 *
 * The daily envelope is application-wide: it must survive a restart and it must
 * be the SAME number for the API and for the runner, which are separate
 * processes. So the running totals live in the database — `ledger.model_spend`,
 * migration 0066 — and everything above them is expressed against the
 * `ModelSpendStore` seam in this file, which is what makes every rule testable
 * without Docker.
 *
 * ONE LEDGER FOR THE WHOLE APPLICATION. `spendSource` distinguishes a debate
 * run's calls from the support chat's, and the DAILY total deliberately sums
 * both: V-28(2) rules an envelope "across all runs and vendors", and a daily
 * ceiling that ignored half the application's model spend would not be one. This
 * package writes the `RUN` rows only — task 12 owns the support chat's transport
 * and its own per-message accounting (`support.message.cost_usd`,
 * `SUPPORT_MODEL_COST_UNREPORTED`), and duplicating that accounting here is
 * exactly what this task was told not to do. The column and the sum are in
 * place, so wiring support in is one call at task 12's own seam and needs no
 * further migration.
 */
import { randomUUID } from "node:crypto";
import { TypedDomainError, exhaustive, teamAlarm } from "@debateai/kernel";
import {
  costEnvelopeCeilings,
  storyEnvelopeCeilings,
  type CostEnvelopeCeilings,
  type CostEnvelopePolicy,
  type StoryPolicy
} from "@debateai/register";
import type { Pool, PoolClient } from "pg";
import { crossAccount } from "@debateai/db";
import { BEFORE_START_RULE, beforeStartGivenBackSql, beforeStartSpentSql, countedAgainSql, linkBeforeStartSql, runQuotaUsedSql, type BeforeStartRule } from "./before-start-rule.js";
import type { ExpectedFigure } from "./expected-estimate.js";
import { TYPICAL_RUN_SPEND_SOURCES } from "./typical-estimate.js";
import {
  COST_ENVELOPE_CHARGE_UNREPRESENTABLE,
  settledChargeForUsage,
  type ChargeBasis,
  type SettledCharge,
  type VendorFigureFallback,
  chargeableUsage,
  costEnvelopeDay,
  dailyCostEnvelopeReached,
  decideDailyCostEnvelope,
  decideRealSpendEnvelope,
  decideRunCostEnvelope,
  END_STEP_CEILING_REFUSED,
  STORY_COST_ENVELOPE_REACHED,
  isCostEnvelopePhase,
  projectedCallCeilingMicros,
  projectedCallUsage,
  providerUsageUnreported,
  readReportedUsage,
  runCostEnvelopeReached,
  runCostEnvelopeRoomKept,
  MonthWallReachedError,
  sharedWallReached,
  storyRealSpendReached,
  type CostEnvelopePhase,
  type ProviderTargetPrice,
  type RunCostEnvelopeDecision
} from "./cost-envelope.js";
import type { FundingBasis, ProviderCallAdmission } from "@debateai/kernel";
import type { SpendScope } from "./person-allowance.js";
import type { PersonAllowanceSource } from "./person-allowance.js";
import { decideMonthWall, decideSharedWall } from "./room.js";
import {
  WEB_SEARCH_PROVIDER_REF,
  WEB_SEARCH_REQUEST_MICROS,
  isWebSearchProviderRef,
  webSearchChargeMicros,
  type WebSearchOutcome
} from "./web-charge.js";

/**
 * Where a charge came from. `RUN` is a debate; `SUPPORT` is the help chat;
 * `STORY` is the verdict story written after a debate settled (migration 0074).
 * A STORY charge names its run and counts toward the DAY, but never toward the
 * run's own envelope: the story can never cost the verdict (spec §8).
 */
export type ModelSpendSource =
  | "RUN"
  | "SUPPORT"
  | "STORY"
  /** post-settle synthesis inspection: site cost only, never the run's envelope */
  | "SYNTHESIS_CHECK"
  /** the fast language check before a debate: a run-less site cost (0118), written only by ledger.record_language_check_spend; one that counts on a person's quota is an ASK_CLARIFY row instead */
  | "LANGUAGE_CHECK"
  /** the pre-start question check: a run-less site cost (0128), written only by ledger.record_question_check_spend; one that counts on a person's quota is an ASK_CLARIFY row instead */
  | "QUESTION_CHECK"
  /** the small AI calls before a debate (step 2's clarifying questions, a dig's brief, the question check and the language check): run-less, in the site's day and in the person's windows through its own row (0144), written only by identity.record_ask_clarify_charge */
  | "ASK_CLARIFY"
  /**
   * V4 start step (0158; spec 2026-11-03 §5.2): the small AIs before Start (the angle planner, the list writers, the merges,
   * the combine and the fit check). Run-less like ASK_CLARIFY, in the site's day and in the person's windows through its own
   * row, written only by identity.record_pre_start_charge.
   */
  | "PRE_START"
  /**
   * A dig's path rewrite (0134; plan 2026-10-30 dig-model revision W3-2/W3-5): written after the dig settled, in the
   * story's place (a dig has no story). It names the DIG's run, is inside the dig's estimate, counts in the person's
   * windows like RUN and STORY, and is never walled: a dig that started always gets its rewrite.
   */
  | "PATH_REWRITE"
  /**
   * The final report over an investigation (0136; plan 2026-10-30 task W5-1): "Write my report"'s answer, story and their
   * checks, written after the person closed the investigation. It names the investigation's ROOT run, counts in the
   * person's windows like RUN and STORY, and is never walled: it is paid from the reserve the money rule always keeps.
   */
  | "INVESTIGATION_REPORT"
  /**
   * The owner's changes of 31 Oct (0137): a rewrite of a path above the first (the tree climbs while a level really changed), the main
   * answer's automatic version and the AI check on a contribution each name the DIG that caused them, count in the person's windows
   * like PATH_REWRITE, and are never walled: the person who dug pays. No seam charges them yet: the Tree and Public lanes add theirs.
   */
  | "PATH_CLIMB"
  | "ANSWER_UPDATE"
  | "CONTRIBUTION_CHECK"
  /**
   * A report on a public debate written by someone other than its owner (0137): it names the ROOT's run, whose scope is its owner's, so
   * it is never counted through that scope; its payer is identity.public_report_charge's, whose reader their window adds.
   */
  | "PUBLIC_REPORT"
  /**
   * NV-50 (security audit run 3, migration 0178): an attempt the gateway SENT that was never charged by `recordCall`
   * (it timed out, its connection dropped, or its reply could not be stored), charged by `recordUnanswered` at its
   * reported usage or else its projected maximum. Its run's (or its story's) envelope and the site's day count it; no
   * person's window, hold or withdrawal does. It always names its run and its attempt, and carries no phase.
   */
  | "RUN_UNANSWERED"
  | "STORY_UNANSWERED";

/** R22 decision 2: a climb rewrites at most one path per level above, so its safety net is that many rewrites' ceilings. */
export const PATH_CLIMB_SEAM_LEVELS = 10 as const;


/**
 * Question language, P2L Task 19 (migration 0118): the ONE writer of a LANGUAGE_CHECK row, a SECURITY DEFINER
 * function (pre-flight PF-L58, option (a)). Since the security review's 0171 it is the cross-account marker's alone,
 * so the API calls it, and probes it, on its system login (main.ts's site X30). Its signature, as `to_regprocedure`
 * reads it: the hosted API's boot probe asks only whether it exists, and keeps the fast check off until it does.
 */
export const LANGUAGE_CHECK_SPEND_WRITER = "ledger.record_language_check_spend(uuid,text,date,bigint,bigint,bigint)" as const;
/** The question check's one writer (0128), the cross-account marker's alone since 0171: the API calls and probes it on its system login (X31). */
export const QUESTION_CHECK_SPEND_WRITER = "ledger.record_question_check_spend(uuid,text,date,bigint,bigint,bigint)" as const;

/** One fast language check's site cost, as the writer takes it: no run, no phase, no attempt. */
export type LanguageCheckSpendEntry = Readonly<{
  spendId: string;
  /** `language-check:<provider>:<model>`: codes only, never question text. */
  providerRef: string;
  /** The UTC day, `YYYY-MM-DD`, as `costEnvelopeDay` names it. */
  chargedOn: string;
  chargeMicros: number;
  inputTokens: number;
  outputTokens: number;
}>;

/**
 * The boot probe: does the one writer exist on this database (0118 applied) AND may the role this pool connects as
 * EXECUTE it? Either missing is false (the hosted API keeps the fast check off). Read-only.
 */
export async function languageCheckSpendWriterPresent(pool: Pick<Pool, "query">): Promise<boolean> {
  const result = await pool.query<{ present: unknown }>(
    // A role without USAGE on the ledger schema cannot even name the function (to_regprocedure raises 42501): false.
    `SELECT CASE WHEN NOT has_schema_privilege(current_user, 'ledger', 'USAGE') THEN false
       ELSE coalesce(to_regprocedure($1) IS NOT NULL AND has_function_privilege(current_user, to_regprocedure($1), 'EXECUTE'), false) END AS present`,
    [LANGUAGE_CHECK_SPEND_WRITER]);
  return result.rows[0]?.present === true;
}

/** One language check's site cost, through the one writer (0118). The database's CHECKs refuse a negative count. */
export async function recordLanguageCheckSpend(pool: Pick<Pool, "query">, entry: LanguageCheckSpendEntry): Promise<void> {
  await pool.query("SELECT ledger.record_language_check_spend($1::uuid,$2::text,$3::date,$4::bigint,$5::bigint,$6::bigint)",
    [entry.spendId, entry.providerRef, entry.chargedOn, entry.chargeMicros, entry.inputTokens, entry.outputTokens]);
}

/** The question check carries the same site-cost fields, with a distinct database writer. */
export type QuestionCheckSpendEntry = LanguageCheckSpendEntry;

export async function questionCheckSpendWriterPresent(pool: Pick<Pool, "query">): Promise<boolean> {
  const result = await pool.query<{ present: unknown }>(
    `SELECT CASE WHEN NOT has_schema_privilege(current_user, 'ledger', 'USAGE') THEN false
       ELSE coalesce(to_regprocedure($1) IS NOT NULL AND has_function_privilege(current_user, to_regprocedure($1), 'EXECUTE'), false) END AS present`,
    [QUESTION_CHECK_SPEND_WRITER]);
  return result.rows[0]?.present === true;
}

export async function recordQuestionCheckSpend(pool: Pick<Pool, "query">, entry: QuestionCheckSpendEntry): Promise<void> {
  await pool.query("SELECT ledger.record_question_check_spend($1::uuid,$2::text,$3::date,$4::bigint,$5::bigint,$6::bigint)",
    [entry.spendId, entry.providerRef, entry.chargedOn, entry.chargeMicros, entry.inputTokens, entry.outputTokens]);
}

/** The writer of step 2's small AI (decisions 29 and 31): the ledger's row and the person's, in one transaction. */
export const ASK_CLARIFY_CHARGE_WRITER = "identity.record_ask_clarify_charge(uuid,uuid,uuid,uuid,text,date,bigint,bigint,bigint)" as const;
/** The same, and which question or dig box the call was made for (0277), in the same transaction. */
export const ASK_CLARIFY_TRY_CHARGE_WRITER = "identity.record_ask_clarify_try_charge(uuid,uuid,uuid,uuid,text,date,bigint,bigint,bigint,text)" as const;

export type AskClarifyChargeEntry = LanguageCheckSpendEntry & Readonly<{
  ownerRef: string;
  /** A team member's call names its grant, so the grant's windows and the team's limit count it; null: the person's own plan. */
  grant: Readonly<{ grantId: string; grantEventId: string }> | null;
  /**
   * The question or the dig box the call was made for: a keyed hash of its random id (64 lower-case hex characters), never of the person's
   * words. Null (a page from before, which names none): the call counts, and no debate can give it back. Required, so that a new call before
   * Start cannot leave it out unseen.
   */
  tryRef: string | null;
}>;

/**
 * The security review's 0171: before each paid call, while the request's session is live, its charge id is reserved for the person, so the record
 * after the call names them whatever became of the session meanwhile (a sign-out, a step-up's new token). It refuses (42501 REQUEST_OWNER_MISMATCH)
 * an owner that is not the account of the live session the connection presents (a login holding the cross-account marker may name any): then no call
 * is made.
 */
export const ASK_CLARIFY_CHARGE_RESERVATION = "identity.reserve_ask_clarify_charge(uuid,uuid)" as const;

/** Whether this login may call the identity function `signature` (false when it may not even name the schema). Read-only. */
async function identityFunctionPresent(pool: Pick<Pool, "query">, signature: string): Promise<boolean> {
  const result = await pool.query<{ present: unknown }>(
    `SELECT CASE WHEN NOT has_schema_privilege(current_user, 'identity', 'USAGE') THEN false
       ELSE coalesce(to_regprocedure($1) IS NOT NULL AND has_function_privilege(current_user, to_regprocedure($1), 'EXECUTE'), false) END AS present`,
    [signature]);
  return result.rows[0]?.present === true;
}

/**
 * The boot probe of the writer, with and without a question: may this login call both? Since 0171 the writer is the cross-account marker's alone, so the API asks it of its
 * system login (main.ts's site X32), where it records each call. Missing is false, and the site makes no call. Read-only.
 */
export async function askClarifyChargeWriterPresent(pool: Pick<Pool, "query">): Promise<boolean> {
  return await identityFunctionPresent(pool, ASK_CLARIFY_CHARGE_WRITER) && await identityFunctionPresent(pool, ASK_CLARIFY_TRY_CHARGE_WRITER);
}

/**
 * The boot probe of the reservation (0171): may this login call it? The API reserves each call on the request's own login, so it asks this of
 * that login. Missing is false, and the site makes no call. Read-only.
 */
export async function askClarifyReservationPresent(pool: Pick<Pool, "query">): Promise<boolean> {
  return identityFunctionPresent(pool, ASK_CLARIFY_CHARGE_RESERVATION);
}

/**
 * One paid call's charge id, reserved for the person before the call is sent, on the request's own connection. An id already reserved for another
 * owner is refused (23505 ASK_CLARIFY_CHARGE_TAKEN); the same owner's repeat reserves nothing new.
 */
export async function reserveAskClarifyCharge(pool: Pick<Pool, "query">, entry: Readonly<{ spendId: string; ownerRef: string }>): Promise<void> {
  await pool.query("SELECT identity.reserve_ask_clarify_charge($1::uuid,$2::uuid)", [entry.spendId, entry.ownerRef]);
}

/**
 * The API's sweep of the reservations no charge took (0171): up to `limit` (1 to 1000) of every owner's, an hour old or older, the oldest first, and
 * how many went. The cross-account marker's alone, so it is called outside any request, where the API's pools reach its system login.
 */
export async function deleteAskClarifyReservationsDue(pool: Pick<Pool, "query">, limit: number): Promise<number> {
  return (await pool.query<{ gone: number }>("SELECT identity.delete_ask_clarify_reservations_due($1::integer) AS gone", [limit])).rows[0]!.gone;
}

/**
 * One paid call's charge, after the call: the site's ledger row and its person's. Since 0171 the writer is the cross-account marker's alone, so the
 * API calls it on its system login (main.ts's site X32), inside the request that reserved the call; the reservation names the person.
 */
export async function recordAskClarifyCharge(pool: Pick<Pool, "query">, entry: AskClarifyChargeEntry): Promise<void> {
  const values = [entry.spendId, entry.ownerRef, entry.grant?.grantId ?? null, entry.grant?.grantEventId ?? null, entry.providerRef, entry.chargedOn,
    entry.chargeMicros, entry.inputTokens, entry.outputTokens];
  if (entry.tryRef !== null) {
    await pool.query("SELECT identity.record_ask_clarify_try_charge($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::date,$7::bigint,$8::bigint,$9::bigint,$10::text)",
      [...values, entry.tryRef]);
    return;
  }
  await pool.query("SELECT identity.record_ask_clarify_charge($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::date,$7::bigint,$8::bigint,$9::bigint)", values);
}

/**
 * The ledger sources a person's own month counts (`PostgresModelSpendStore`'s owner readers; 0140's SQL readers name the same seven):
 * never a call sent and not answered (`*_UNANSWERED`), which no person pays. A person's public report is charged under its own source
 * (PUBLIC_REPORT) and counted apart (identity.read_public_report_spent_by_funding).
 */
export const OWNER_SPEND_SOURCES = Object.freeze(["RUN", "STORY", "PATH_REWRITE", "INVESTIGATION_REPORT", "PATH_CLIMB", "ANSWER_UPDATE",
  "CONTRIBUTION_CHECK"] as const);
/** The same list as SQL text (`'RUN','STORY',…`), for the readers' `spend_source IN (…)`. */
export const OWNER_SPEND_SOURCES_SQL = OWNER_SPEND_SOURCES.map((source) => `'${source}'`).join(",");
/** A run's own-work sources as SQL text (`TYPICAL_RUN_SPEND_SOURCES`), for `readOwnerRunOwnWork`. */
const TYPICAL_SOURCES_SQL = TYPICAL_RUN_SPEND_SOURCES.map((source) => `'${source}'`).join(",");

/** The owner readers' FROM with the person's month's sources narrowed to a run's own work; refused if the sources are not named there. */
function ownWorkSpendFrom(ownerSpendFrom: string): string {
  const month = `spend.spend_source IN (${OWNER_SPEND_SOURCES_SQL})`;
  if (!ownerSpendFrom.includes(month)) throw new TypeError("MODEL_SPEND_OWN_WORK_SOURCES_UNNAMED");
  return ownerSpendFrom.replace(month, `spend.spend_source IN (${TYPICAL_SOURCES_SQL})`);
}

/** V4 start step (0158): which small AI before Start a charge paid for. */
export const PRE_START_CHARGE_KINDS = Object.freeze(["ANGLES", "LIST", "MERGE", "MERGE_LATE", "COMBINE", "FIT"] as const);
export type PreStartChargeKind = typeof PRE_START_CHARGE_KINDS[number];

/** The writer of the small AIs before Start: the ledger's row and the person's, in one transaction, as ASK_CLARIFY's. */
export const PRE_START_CHARGE_WRITER = "identity.record_pre_start_charge(uuid,uuid,uuid,uuid,text,text,date,bigint,bigint,bigint)" as const;

/**
 * Task 57c (owner, 5 Nov: a failed question gives back its path-list charge): `tryRef`, the try the call was made for (Task 57d: a random
 * id the API mints once per reading, never made from the question's words; 64 lower-case hex characters), when it has one: written with the
 * charge by 0165's writer.
 */
export type PreStartChargeEntry = AskClarifyChargeEntry & Readonly<{ kind: PreStartChargeKind }>;

/** 0165's writer: 0158's, and the call's try in the same transaction. */
export const PRE_START_TRY_CHARGE_WRITER = "identity.record_pre_start_try_charge(uuid,uuid,uuid,uuid,text,text,date,bigint,bigint,bigint,text)" as const;

/** A pre-Start call's provider reference: pre-start:<kind, lower case, _ as ->:<provider>:<model>. 0158's writer checks the kind matches. */
export function preStartSpendRef(kind: PreStartChargeKind, provider: string, model: string): string {
  return `pre-start:${kind.toLowerCase().replaceAll("_", "-")}:${provider}:${model}`;
}

export async function preStartChargeWriterPresent(pool: Pick<Pool, "query">): Promise<boolean> {
  const result = await pool.query<{ present: unknown }>(
    `SELECT CASE WHEN NOT has_schema_privilege(current_user, 'identity', 'USAGE') THEN false
       ELSE coalesce(to_regprocedure($1) IS NOT NULL AND has_function_privilege(current_user, to_regprocedure($1), 'EXECUTE'), false) END AS present`,
    [PRE_START_CHARGE_WRITER]);
  return result.rows[0]?.present === true;
}

export async function recordPreStartCharge(pool: Pick<Pool, "query">, entry: PreStartChargeEntry): Promise<void> {
  const values = [entry.spendId, entry.ownerRef, entry.grant?.grantId ?? null, entry.grant?.grantEventId ?? null, entry.kind, entry.providerRef,
    entry.chargedOn, entry.chargeMicros, entry.inputTokens, entry.outputTokens];
  if (entry.tryRef !== null) {
    await pool.query("SELECT identity.record_pre_start_try_charge($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::text,$7::date,$8::bigint,$9::bigint,$10::bigint,$11::text)",
      [...values, entry.tryRef]);
    return;
  }
  await pool.query("SELECT identity.record_pre_start_charge($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::text,$7::date,$8::bigint,$9::bigint,$10::bigint)",
    values);
}

/**
 * At Start (0277, 0292): every call before it that was made for that question or dig box and belongs to no debate yet, or to one that never
 * started and kept its calls counted (the person took it back, or their plan or team funding ended), is given to their new debate; how many.
 * Asked again for the same debate it takes only what is still open, so a call whose charge was written after Start is given by asking again.
 * Another person's debate, or none, takes nothing (0).
 */
export async function linkBeforeStartCalls(pool: Pick<Pool, "query">, input: Readonly<{ ownerRef: string; tryRef: string; runId: string }>,
  rule: BeforeStartRule = BEFORE_START_RULE): Promise<number> {
  const result = await pool.query<{ given: number | string }>(`SELECT ${linkBeforeStartSql(rule, "$1::uuid", "$2::text", "$3::uuid")} AS given`,
    [input.ownerRef, input.tryRef, input.runId]);
  return Number(result.rows[0]?.given ?? 0);
}

/** Task 57c (0165): whether a person's debate used any of their quota (its own counted spend, or a charge before Start not given back). */
export type RunQuotaUsed = "NONE" | "SOME";

/** The answer for the person's own debate (`BEFORE_START_RULE`); null for another's, or for any answer that is not one of the two. */
export async function readRunQuotaUsed(pool: Pick<Pool, "query">, input: Readonly<{ ownerRef: string; runId: string }>,
  rule: BeforeStartRule = BEFORE_START_RULE): Promise<RunQuotaUsed | null> {
  const result = await pool.query<{ used: unknown }>(`SELECT ${runQuotaUsedSql(rule, "$1::uuid", "$2::uuid")} AS used`, [input.ownerRef, input.runId]);
  const used = result.rows[0]?.used;
  return used === "NONE" || used === "SOME" ? used : null;
}

const wholeCount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/**
 * What one fast language check cost, in USD micro-units: (input x input price + output x output price) / 1,000,000,
 * rounded UP once, exactly (BigInt), so it never under-counts. `price` is per million tokens; the caller hands in the
 * price it must never undercut (the hosted route: the larger of the row's and the provider table's, at the cache-write
 * rate when the frame is cacheable). A projected record (no usage named, an abort after sending) is priced the same way.
 */
export function languageCheckChargeMicros(
  usage: Readonly<{ inputTokens: number; outputTokens: number }>,
  price: Readonly<{ input: number; output: number }>
): number {
  if (!wholeCount(usage?.inputTokens) || !wholeCount(usage?.outputTokens) || !wholeCount(price?.input) || !wholeCount(price?.output)) {
    throw new TypedDomainError("MODEL_SPEND_LANGUAGE_CHECK_CHARGE_INVALID", "MODEL_SPEND_LANGUAGE_CHECK_CHARGE_INVALID");
  }
  const total = BigInt(usage.inputTokens) * BigInt(price.input) + BigInt(usage.outputTokens) * BigInt(price.output);
  const micros = (total + 999_999n) / 1_000_000n;
  if (micros > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new TypedDomainError("MODEL_SPEND_LANGUAGE_CHECK_CHARGE_INVALID", "MODEL_SPEND_LANGUAGE_CHECK_CHARGE_INVALID");
  }
  return Number(micros);
}

/** One charge at the list price because the vendor's own cost figure could not be used. */
export type ListFallbackNote = Readonly<{
  runId: string | null;
  providerRef: string;
  attemptId: string | null;
  spendSource: ModelSpendSource;
  fallback: VendorFigureFallback;
}>;

/**
 * A charge whose list price and basis could not be written beside it. The charge itself stands; only the AI cost page's
 * saving misses this call. `code` is the error's code (a database SQLSTATE or a typed code), never its text.
 */
export type SpendBasisFailureNote = Readonly<{
  runId: string | null;
  providerRef: string;
  attemptId: string | null;
  spendSource: ModelSpendSource;
  code: string;
}>;

export interface ModelSpendEntry {
  readonly spendId: string;
  readonly spendSource: ModelSpendSource;
  /** The debate this charge belongs to; `null` for support-chat spend. */
  readonly runId: string | null;
  readonly providerRef: string;
  /** The UTC day, `YYYY-MM-DD`, as `costEnvelopeDay` names it. */
  readonly chargedOn: string;
  readonly chargeMicros: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  /**
   * Engine money rule, Task M1 (risk R12, migration 0075): which part of the
   * run spent a RUN charge — while the debate was argued, or writing the
   * answer — so the first paid runs show the two apart. Absent on SUPPORT and
   * STORY charges, and on every row written before the migration.
   */
  readonly spendPhase?: CostEnvelopePhase;
  /**
   * Model scorecard §2.3 (migration 0090): the gateway attempt this charge paid
   * for. `null` or absent for a charge recorded outside the gateway.
   */
  readonly attemptId?: string | null;
}

/**
 * The two questions and the one write the envelopes need. A seam rather than a
 * pool so the rules above it are unit-testable, and so a future caller (task 12's
 * support transport, an offline reconciliation) can supply its own.
 */
export interface ModelSpendStore {
  recordSpend(entry: ModelSpendEntry): Promise<void>;
  reserveInternalCall?(input: Readonly<{ callId: string; runId: string; projectedMicros: number; spendSource: MeteredSpendSource; spendPhase: CostEnvelopePhase | null }>): Promise<boolean>;
  settleInternalCall?(callId: string, entry: ModelSpendEntry): Promise<void>;
  /**
   * Beside a charge already written: what the call would have cost at its list price and where the charge came from
   * (`ChargeBasis`), so the Owner's AI cost page can show the saving. True when written; false when no charge has that
   * spend id or it already has one. Optional: a store without it records no basis, and charging is unchanged.
   */
  recordSpendBasis?(spendId: string, listMicros: number, basis: ChargeBasis): Promise<boolean>;
  /**
   * Hands one charge already written to the site (0165's call waiver): the person's month, a funded grant's, the team's and the run's own ceiling
   * leave it out, the site's day still counts it. Safe to ask twice. Optional: without it the charge stays the person's.
   */
  waiveCall?(runId: string, attemptId: string): Promise<void>;
  /**
   * Everything this ONE run's DEBATE has been charged, across every vendor it
   * touched. STORY charges (and NV-50's STORY_UNANSWERED) are excluded: the story
   * has its own envelope.
   */
  readRunSpentMicros(runId: string): Promise<number>;
  /**
   * What this run's verdict STORY has really been charged: its answered calls (spend source STORY). The worst cases booked for
   * its tries that were sent and never answered are read apart (`readRunStoryUnansweredMicros`).
   */
  readRunStorySpentMicros(runId: string): Promise<number>;
  /**
   * The worst cases booked on this run for story-lane tries that were sent and never answered (NV-50's STORY_UNANSWERED), less those
   * handed to the site (`waiveCall`): the story's runaway guard counts them, its real spend does not. Optional: a store without it keeps no such rows apart.
   */
  readRunStoryUnansweredMicros?(runId: string): Promise<number>;
  /**
   * Everything this dig's path rewrite has been charged (spend source PATH_REWRITE only). Optional: a store without it
   * has no path-rewrite seam (STORY_ENVELOPE_MISSING, the story lane's own refusal), as a version without a story
   * ceiling has no story seam.
   */
  readRunPathRewriteSpentMicros?(runId: string): Promise<number>;
  /**
   * W5-1: what the closing now being written has been charged (spend source INVESTIGATION_REPORT on the root run since
   * that closing began, 0136's identity.read_closing_since_of_root). Optional: without it there is no report seam.
   */
  readRunInvestigationReportSpentMicros?(runId: string): Promise<number>;
  /** R22 decision 2: everything this dig's climb has been charged (spend source PATH_CLIMB only). Optional: without it, no climb seam. */
  readRunPathClimbSpentMicros?(runId: string): Promise<number>;
  /** R22 decision 3: every main-answer update this dig has paid for (spend source ANSWER_UPDATE only). Optional: without it, no seam. */
  readRunAnswerUpdateSpentMicros?(runId: string): Promise<number>;
  /** Decision 13: every contribution check this dig has paid for (spend source CONTRIBUTION_CHECK only). Optional: without it, no seam. */
  readRunContributionCheckSpentMicros?(runId: string): Promise<number>;
  /** Decision 13: what the report being written on this carrier has been charged (spend source PUBLIC_REPORT since the newest report paid for). Optional: without it, no seam. */
  readRunPublicReportSpentMicros?(runId: string): Promise<number>;
  /** Everything the WHOLE application has been charged on that UTC day. */
  readDaySpentMicros(day: string): Promise<number>;
  /**
   * I1 — THE DAILY ADMISSION DECISION AND ITS RESERVATION, TAKEN TOGETHER.
   *
   * Reading the day's total and then deciding, with nothing in between, admits
   * every simultaneous ask: they all see the same low number, and each may then
   * spend a whole per-run ceiling. So the read, the decision and the reservation
   * happen as ONE serialised operation — in Postgres, inside a transaction
   * holding an advisory lock keyed on the day.
   *
   * `decide` is the pure rule (`decideDailyCostEnvelope`), passed in rather than
   * re-implemented in SQL, so there is exactly one definition of the ceiling.
   */
  admitNewRun(input: Readonly<{
    day: string;
    reservedMicros: number;
    now: Date;
    expiresAt: Date;
    decide: (committedMicros: number) => boolean;
  }>): Promise<Readonly<{ admitted: boolean; committedMicros: number }>>;
}

/** The shape `@debateai/providers` asks a gateway's cost seam for, structurally. */
export interface ProviderCostSeam {
  assertCallAllowed(projection: Readonly<{
    requestBytes: number;
    completionTokenCeiling: number;
    /**
     * Debate shape (controller ruling T12-R0): money the call must leave unspent under its ceiling — root 0's
     * worst-case call, named by every map call. Added to the projection for the DECISION only (never counted in
     * flight, never reserved, never charged). Absent: today's decision.
     */
    keepRoomMicros?: number;
  }>): Promise<void | ProviderCallAdmission>;
  /**
   * I4: charges what the vendor billed, and never refuses. `projection` is the
   * call's own pre-send maximum, used for a count the vendor's block carries
   * but this cannot read (Important 1).
   */
  recordCall(observed: Readonly<{
    providerRef: string;
    usage: unknown;
    admission?: ProviderCallAdmission;
    projection: Readonly<{ requestBytes: number; completionTokenCeiling: number }>;
    /** Model scorecard §2.3: the gateway attempt this charge pays for. */
    attemptId?: string;
    /** The reply was refused by our own fault: once charged, the attempt is handed to the site (`ModelSpendStore.waiveCall`). */
    sitePays?: true;
  }>): Promise<void>;
  /** I4: the hosted requirement, asked only of a successful completion. */
  assertUsageReported(observed: Readonly<{ providerRef: string; usage: unknown }>): Promise<void>;
  /**
   * NV-50 (security audit run 3): charges an attempt the gateway SENT that may have been billed and never reached
   * `recordCall` (a deadline, a dropped connection, a reply that could not be stored), as `RUN_UNANSWERED` or
   * `STORY_UNANSWERED`: at the body's usage when one was read (`usage`), else at `projection`'s maximum. It settles
   * nothing (an INTERNAL admission stays unsettled) and refuses a missing `attemptId`. A throw means the charge could not
   * be written, and the gateway then stops the call. `sitePays` (the runner's own stop cut the call): once charged, the
   * attempt is handed to the site (`ModelSpendStore.waiveCall`), so a highest possible bill never refuses later work.
   */
  recordUnanswered?(observed: Readonly<{
    providerRef: string;
    usage: unknown;
    admission?: ProviderCallAdmission;
    projection: Readonly<{ requestBytes: number; completionTokenCeiling: number }>;
    attemptId: string;
    sitePays?: true;
  }>): Promise<void>;
  /**
   * Parallel AI calls (spec 2026-10-12 §3.5): releases the projection this seam
   * still counts in flight (`CostEnvelopeGuardInput.inFlight`). The gateway's
   * attempt loop tells the seam about an attempt that produced a body
   * (`recordCall`) or that was sent and never answered (`recordUnanswered`, NV-50),
   * never about one refused before it was sent, so the runner's gateway calls this
   * once the whole call has settled. Idempotent; a no-op without a counter.
   */
  releaseInFlight?(): void;
}

/**
 * Web search (W2-2): the money seam of one debate's searches (`CostEnvelopeGuard.searchSeam`). The web step asks
 * `assertSearchAllowed` before each search is sent (a refusal: the search is not sent, nothing is charged), then
 * `recordSearch` once it has ended, with the admission it was given.
 */
export interface WebSearchCostSeam {
  /** `sitePaid`: a search the site pays for (sent again to fetch page texts our sweep took), admitted as a site-paid call is. */
  assertSearchAllowed(options?: Readonly<{ keepRoomMicros?: number; sitePaid?: boolean }>): Promise<ProviderCallAdmission | undefined>;
  /**
   * `attemptId`: written on the charge's row, so the site can take that one charge over (0165's call waiver), as for a search a resumed
   * debate sends again only to fetch the texts our sweep took. Absent: the row names no attempt, as every search's did before.
   */
  recordSearch(observed: Readonly<{ outcome: WebSearchOutcome; admission?: ProviderCallAdmission; attemptId?: string }>): Promise<void>;
  /** Releases the search still counted in flight (idempotent), for a search that never reached `recordSearch`. */
  releaseInFlight(): void;
}

/**
 * Parallel AI calls (spec 2026-10-12 §3.5) — THE CALLS IN FLIGHT, as the money
 * seam asks them (`apps/runner/src/run-in-flight.ts` is the shipped one). A
 * charge is written only after its call, so with several calls of one debate in
 * flight each would read the same spent total; the seam counts its own call's
 * projected maximum here before it reads anything, and adds the others'.
 */
export interface InFlightSpend {
  /** Synchronously counts one call and its projected micros; returns an idempotent release. */
  begin(runId: string, projectedMicros: bigint): () => void;
  projectedMicros(runId: string): bigint;
  projectedMicrosAll(): bigint;
}

/**
 * B9 (budget spec §2.9, paid-plans spec §2.4.2) — WHERE THE WALL READS A RUN'S
 * OWNER AND WHAT THAT OWNER HAS SPENT. `PostgresModelSpendStore` is the shipped
 * reader: the owner billing pinned on the run at admission
 * (`billing.run_charge_scope`, migration 0084) and the owner's RUN + STORY spend
 * recorded inside a window (`readOwnerSpentMicros`, task B6a). A run with no
 * pinned owner — billing off (B6 writes the row only when hosted billing is on,
 * ruling R-19), local mode, a legacy asker, a run admitted before billing — has
 * no person scope.
 */
export interface RunOwnerSpendReader {
  readRunChargeOwnerRef(runId: string): Promise<string | null>;
  readOwnerSpentMicros(ownerRef: string, from: Date, to: Date, funding?: FundingBasis, scope?: SpendScope): Promise<number>;
}

/**
 * B9 — the shared wall's terms: the site day's finish edge (or none), and
 * where the owner's windows come from. The two halves are independent: the
 * person half applies to every run billing pinned an owner on (ruling R-19),
 * whether or not the register sealed the band.
 */
export interface SharedWallInput {
  /**
   * `costEnvelopePolicy.finishBasisPoints` (11 500; 10 000-20 000, as B1's
   * `decideSharedWall` requires): the site day's finish edge. Null when the
   * register version sealed no band: then there is no site-day wall and the day
   * is never read, and the person half still applies.
   */
  readonly finishBasisPoints: number | null;
  /**
   * The run owner's windows, each carrying its own finish edge (v3: 11 000; billingPlans v4: 10 000 plus a fixed
   * overflow); `NO_PERSON_ALLOWANCE` supplies none.
   */
  readonly persons: PersonAllowanceSource;
  readonly owners: RunOwnerSpendReader;
}

/**
 * B9 — whether ONE call is measured against the shared wall. "EXEMPT" is the
 * first position's own call: a started debate always gets its first position.
 * Answer-writing (SERVE) calls and story calls are never walled, whatever this says.
 */
export type SharedWallApplication = "APPLY" | "EXEMPT";

export interface CostEnvelopeGuardInput {
  readonly store: ModelSpendStore;
  readonly policy: Readonly<{
    perRunCeilingMicros: number;
    dailyCeilingMicros: number;
    /**
     * Verdict story: the story's OWN money ceiling, from the optional
     * `storyCostEnvelopePolicy` row. Absent means no story seam can be built,
     * and the daily admission reserves the run's ceiling alone, as before.
     */
    perStoryCeilingMicros?: number;
    /**
     * Engine money rule, Task M7: the story row's `per_story_overrun_basis_points`,
     * how far a story may go over `perStoryCeilingMicros`. Absent means 0:
     * today's cap. Meaningless, and ignored, without a story ceiling.
     */
    perStoryOverrunBasisPoints?: number;
    /**
     * W5-1, R22 decision 18: the report seam's safety net per closing, the largest plan's reserve (billingPlans,
     * `closingReservesOf`). The closing itself admits each call against its own plan's reserve before it is sent.
     * Absent means no closing's seam can be built: STORY_ENVELOPE_MISSING, as a story without its row.
     */
    closingCeilingMicros?: number;
    /**
     * Engine money rule, Task M1: the `costEnvelopePolicy` row's reserve and
     * overrun (`serve_reserve_basis_points`, `serve_overrun_basis_points`).
     * Absent means 0: one ceiling for every call, exactly as before.
     */
    serveReserveBasisPoints?: number;
    serveOverrunBasisPoints?: number;
  }>;
  /** Seam for "now", so the day boundary is testable without waiting for midnight. */
  readonly clock?: () => Date;
  /**
   * Told once for each charge whose vendor should have stated the call's cost and did not usably
   * (`settledChargeForUsage` LIST_FALLBACK), after the charge is written: ids and the reason only. A hook that throws
   * changes nothing.
   */
  readonly reportListFallback?: (note: ListFallbackNote) => void;
  /**
   * Told when the list price and basis of a charge already written could not be recorded (`recordSpendBasis` threw:
   * an older database without the function, a lost connection). Ids and a code only. A hook that throws changes nothing.
   */
  readonly reportSpendBasisFailure?: (note: SpendBasisFailureNote) => void;
  /**
   * I1 — how long an admission reservation stays live. It must cover admission
   * reaching its first CHARGED call, which is the window in which a newly
   * admitted run is invisible to the day's spend; it should not be longer,
   * because inside it a reservation and that run's early charges are both
   * counted.
   *
   * C-I2 — THIRTY MINUTES, AND THE ARITHMETIC THAT CHOSE IT. PROVISIONAL, in
   * the same sense and for the same reason as the money values on
   * `costEnvelopePolicy`: no paid run has been measured yet, so this is an
   * engineering bound the owner resets from the first measurement.
   *
   * Two minutes — the round-1 value — was chosen from the HAPPY path ("a full
   * debate's first model call happens in seconds"). The window that matters is
   * the UNhappy one, and the deployment's own sealed rows set it:
   *
   *   judge deadline x its attempts     3 x 180 s =  540 s  (`acceptanceOrganCostBounds`;
   *                                                          the kit's runner.env declares
   *                                                          120 s x 3, which is smaller)
   * + cooldown x holds allowed per run 2 x 600 s = 1 200 s  (`runDeathPolicy.cooldown_ms`
   *                                                          x `max_cooldown_holds_per_run`)
   *   ------------------------------------------------
   *   = 1 740 s = 29 minutes.
   *
   * So thirty minutes covers that worst case with a margin of SIXTY SECONDS,
   * and no more (fix round 1, Minor 2 — the round-1 comment counted one hold
   * and claimed 11 minutes). Queueing behind another run on a busy runner is
   * NOT inside the margin: a run that waits longer than a minute past both
   * cooldown holds for its first charge becomes invisible to the day again.
   * That residual is accepted rather than papered over, because the TTL is not
   * free in the other direction either — a reservation and that run's early
   * charges are both counted while it is live, and the refusal a live
   * reservation causes answers `Retry-After: next UTC midnight` although the
   * day reopens when it expires.
   *
   * Below this sum the daily ceiling degrades to the ask rate limit exactly
   * when it is most needed: during a vendor outage every ask sees committed = 0,
   * is admitted, and can later spend a whole per-run ceiling. Above it, the cost
   * is only the conservative direction — refusing a new run early, never
   * admitting one late.
   */
  readonly reservationTtlMs?: number;
  /**
   * B9 (budget spec §2.9): the shared wall. Present whenever hosted (the
   * shipped runner, B9b); its site-day half only with the `costEnvelopePolicy`
   * row's three band members (`finishBasisPoints` non-null), its person half
   * always. Absent (local mode) means no wall, exactly as before: a run under
   * way is held to its own ceiling alone.
   */
  readonly sharedWall?: SharedWallInput;
  readonly fundingAdmission?: Readonly<{ assertProviderFundingAdmission(runId: string, now: Date): Promise<void> }>;
  /**
   * Parallel AI calls (spec 2026-10-12 §3.5): this process's RUN calls in
   * flight. With it, a run seam's call counts toward its run's spend from its
   * admission until its charge is written, and the site's day counts every run's.
   * Absent means no in-flight count: today's checks, byte for byte. It must not
   * be the gateway's attempt counter (see `InFlightSpend`).
   */
  readonly inFlight?: InFlightSpend;
}

export const DEFAULT_RESERVATION_TTL_MS = 1_800_000 as const;

/**
 * THE MOST ONE RUN MAY SPEND — what the day reserves when it admits a new run,
 * computed here and nowhere else.
 *
 *  - The DEBATE: its per-run ceiling plus the answer's overrun, rounded up
 *    (`costEnvelopeCeilings(...).runMaximumMicros`). The reserve moves money
 *    inside that ceiling and changes nothing here.
 *  - The STORY written after it settles: its own ceiling plus the story's
 *    overrun, rounded up (`storyEnvelopeCeilings(...).storyMaximumMicros`,
 *    Task M7). No story ceiling, no story, nothing reserved for one.
 *
 * Without an overrun and without a story row this is `perRunCeilingMicros`,
 * exactly what the day reserved before either existed.
 */
export function mostOneRunMaySpendMicros(policy: Readonly<{
  perRunCeilingMicros: number;
  perStoryCeilingMicros?: number;
  perStoryOverrunBasisPoints?: number;
  serveReserveBasisPoints?: number;
  serveOverrunBasisPoints?: number;
}>): number {
  const story = policy.perStoryCeilingMicros === undefined
    ? 0
    : storyEnvelopeCeilings({
        perStoryCeilingMicros: policy.perStoryCeilingMicros,
        ...(policy.perStoryOverrunBasisPoints === undefined
          ? {} : { perStoryOverrunBasisPoints: policy.perStoryOverrunBasisPoints })
      }).storyMaximumMicros;
  return costEnvelopeCeilings(policy).runMaximumMicros + story;
}

/**
 * ENGINE MONEY RULE (spec 2026-09-26 §14.4.1), TASK M7 — THE ONE CHECK OVER
 * BOTH MONEY ROWS, and the guard policy both boots build from them.
 *
 * The `costEnvelopePolicy` row's own refinement holds its day to ONE run (the
 * per-run ceiling plus the answer's overrun). It cannot see the story, whose
 * cap and overrun live in another row (`storyCostEnvelopePolicy`), so a day
 * that holds one run and not its story passes it. This reads BOTH, and refuses
 * a day below the most one run may spend with its story
 * (`mostOneRunMaySpendMicros`) — STORY_DAILY_CEILING_INSUFFICIENT, with no
 * figure in the message. The operator sees that code (publish kit v3 refuses
 * with it before sealing; a refused boot prints the error), and the runbook's row
 * for it (deploy/vps/README.md) gives the figures and the fix: raise
 * `daily_ceiling_micros` in a new register version.
 *
 * Called where both rows are already read: publish kit v3, of the rows it is
 * about to seal, and the hosted
 * boots of the runner and the API (the policy their `CostEnvelopeGuard` is
 * built from). `story` is the story family as `readStoryPolicy` returns it, or
 * null when the version sealed none (or it could not be read): a story with no
 * money ceiling cannot be written in hosted mode, so the day holds only the run.
 */
export function costEnvelopeGuardPolicy(
  run: Pick<CostEnvelopePolicy,
    "perRunCeilingMicros" | "dailyCeilingMicros" | "serveReserveBasisPoints" | "serveOverrunBasisPoints">,
  story: Pick<StoryPolicy, "perStoryCeilingMicros" | "perStoryOverrunBasisPoints"> | null,
  closingCeilingMicros?: number
): CostEnvelopeGuardInput["policy"] {
  const policy: CostEnvelopeGuardInput["policy"] = Object.freeze({
    perRunCeilingMicros: run.perRunCeilingMicros,
    dailyCeilingMicros: run.dailyCeilingMicros,
    serveReserveBasisPoints: run.serveReserveBasisPoints,
    serveOverrunBasisPoints: run.serveOverrunBasisPoints,
    ...(story === null || story.perStoryCeilingMicros === null ? {} : {
      perStoryCeilingMicros: story.perStoryCeilingMicros,
      perStoryOverrunBasisPoints: story.perStoryOverrunBasisPoints
    }),
    ...(closingCeilingMicros === undefined ? {} : { closingCeilingMicros })
  });
  if (policy.dailyCeilingMicros < mostOneRunMaySpendMicros(policy)) {
    throw new TypedDomainError(
      "STORY_DAILY_CEILING_INSUFFICIENT",
      "The daily ceiling cannot hold one full run plus its story: the answer's overrun and the story's own"
        + " ceiling and overrun must fit in one day"
    );
  }
  return policy;
}

/**
 * B9 (budget spec §2.10) — A LIMIT BELOW ONE CALL REFUSES THE BOOT, not a
 * person's debate. Beside `costEnvelopeGuardPolicy`, where both inputs are
 * known: the arguing ceiling (`costEnvelopeCeilings(...).bodyMicros`) must hold
 * the first position's own call at the cheapest price among each plan's models
 * — every plan's cheapest must fit — because a run's makers are its plan's
 * roster and its first call can move only among them. The caller hands one
 * group of first calls per plan (`firstCallsByPlanRoster`); this function knows
 * no plan. It refuses when the ceiling is below the LARGEST of the per-group
 * minima; equality fits, as it does in the seam; no group (or only empty ones)
 * means nothing to refuse. The prices live in the environment, not the
 * register, so both boots ask it, each of its own environment's priced
 * targets. No figure in the message; the runbook gives the fix.
 */
export function assertRunCeilingCoversOneCall(input: Readonly<{
  bodyCeilingMicros: number;
  firstCallsByRoster: ReadonlyArray<ReadonlyArray<Readonly<{
    price: ProviderTargetPrice;
    requestBytes: number;
    completionTokenCeiling: number;
  }>>>;
}>): void {
  const cheapestPerPlan = input.firstCallsByRoster
    .filter((group) => group.length > 0)
    .map((group) => Math.min(...group.map((call) => projectedCallCeilingMicros(call.price, call))));
  if (cheapestPerPlan.length === 0) return;
  if (input.bodyCeilingMicros < Math.max(...cheapestPerPlan)) {
    throw new TypedDomainError(
      "RUN_CEILING_BELOW_ONE_CALL",
      "The run's ceiling for arguing is below the projected cost of the first position's own call at the cheapest"
        + " price among each plan's models (every plan's cheapest must fit): raise per_run_ceiling_micros, or lower"
        + " serve_reserve_basis_points, in a new register version"
    );
  }
}

/** The spend sources a gateway money seam charges (the support chat keeps its own accounting). */
type MeteredSpendSource = Extract<ModelSpendSource, "RUN" | "STORY" | "PATH_REWRITE" | "INVESTIGATION_REPORT" | "PATH_CLIMB" | "ANSWER_UPDATE" | "CONTRIBUTION_CHECK" | "PUBLIC_REPORT">;

/** What a metered seam spends against: see `CostEnvelopeGuard.#envelopeFor`. */
type MeteredEnvelope = Readonly<{
  spendSource: MeteredSpendSource;
  ceilingMicros: number;
  readSpentMicros(runId: string): Promise<number>;
}> & (
  /** The debate's own ceilings: real spend plus the next call's worst case (`decideRunCostEnvelope`). */
  | Readonly<{ rule: "WORST_CASE"; refusal(decision: Extract<RunCostEnvelopeDecision, { kind: "WOULD_CROSS" }>): TypedDomainError }>
  /**
   * Every story-lane ceiling: the real-spend rule (`decideRealSpendEnvelope`), refused with the story's own code.
   * `readUnansweredMicros`: the worst cases booked for the envelope's tries that were sent and never answered, which its
   * runaway guard counts; null for an envelope whose unanswered tries are not booked under it (see `#envelopeFor`).
   */
  | Readonly<{ rule: "REAL_SPEND"; readUnansweredMicros: ((runId: string) => Promise<number>) | null }>
);

export interface ProviderSeamInput {
  readonly runId: string;
  readonly price: ProviderTargetPrice;
  /**
   * HOSTED requires it: a vendor that reports no usage cannot be billed, so its
   * answer is refused rather than charged as zero. LOCAL does not — the relays
   * and loopback model servers report nothing and cost nothing.
   */
  readonly requireReportedUsage: boolean;
}

/**
 * The RUN seam also needs the call's phase (Task M1): an answer-writing call
 * and a call made while the debate is argued are compared with different
 * ceilings, and the charge records which one it was. The story seam has no
 * phase: it is its own envelope.
 */
export interface RunProviderSeamInput extends ProviderSeamInput {
  readonly phase: CostEnvelopePhase;
  /** B9: absent means "APPLY"; the runner's gateway passes "EXEMPT" for the first position's own call. */
  readonly sharedWall?: SharedWallApplication;
  /**
   * A call the site pays for (a call made again because our passage sweep took its earlier answer's saved reply): admitted outside
   * the shared wall (the site's day, the person's windows) and the run's own ceiling, and counted in flight for the whole runner but
   * not as the run's (`SITE_PAID_IN_FLIGHT`). Its charge is still written, then waived. Absent or false: today's seam.
   */
  readonly sitePaid?: boolean;
}

/**
 * billing.reserve_internal_provider_call's refusal for a grant whose day, week or whole allowance the call would pass, and for nothing
 * else: it raises it only after the run, its owner, the account's security hold and the grant's validity were all checked.
 */
function internalAllowanceReached(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "P0001"
    && (error as { message?: unknown }).message === "INTERNAL_ALLOWANCE_REACHED";
}

/**
 * The key the calls in flight count a site-paid call under: the runner's whole count (the site's day) sees it, the run's own (its
 * ceiling, its owner's month) does not.
 */
function sitePaidInFlightKey(runId: string): string {
  return `site-paid:${runId}`;
}

/**
 * The story-lane calls in flight through one guard (a run is admitted by its own version's guard only), at the projection
 * each was admitted at, by envelope (spend source and run): the real-spend rule's runaway guard adds an envelope's calls on
 * its run (`decideRealSpendEnvelope`). `of(spendSource)` is one envelope's view in the shape the admission reads
 * (`InFlightSpend`): `projectedMicros(runId)` counts that envelope's calls on the run, `projectedMicrosAll()` every call this
 * counter holds, whatever its envelope or run. An admission counts its own call first and then takes it away from either
 * figure, so neither "others" figure can be negative.
 */
export function endStepCallsInFlight(): Readonly<{ of(spendSource: Exclude<MeteredSpendSource, "RUN">): InFlightSpend }> {
  const counts = new Map<string, bigint>();
  const all = (): bigint => {
    let total = 0n;
    for (const projected of counts.values()) total += projected;
    return total;
  };
  return Object.freeze({
    of: (spendSource: Exclude<MeteredSpendSource, "RUN">): InFlightSpend => {
      const keyOf = (runId: string): string => `${spendSource}:${runId}`;
      return Object.freeze({
        begin: (runId: string, projectedMicros: bigint) => {
          const key = keyOf(runId);
          counts.set(key, (counts.get(key) ?? 0n) + projectedMicros);
          let released = false;
          return () => {
            if (released) return;
            released = true;
            const left = (counts.get(key) ?? 0n) - projectedMicros;
            if (left > 0n) counts.set(key, left);
            else counts.delete(key);
          };
        },
        projectedMicros: (runId: string) => counts.get(keyOf(runId)) ?? 0n,
        projectedMicrosAll: all
      });
    }
  });
}

/**
 * The two V-28 guards, over one store and one sealed policy.
 *
 * Both read the persisted total at the moment they decide rather than caching
 * it: the API and the runner spend against the same day from different
 * processes, and a cached total would be a ceiling only one of them respected.
 */
export class CostEnvelopeGuard {
  readonly #store: ModelSpendStore;
  readonly #policy: CostEnvelopeGuardInput["policy"];
  /** Task M1: the body's and the answer's ceilings, computed once from the policy. */
  readonly #ceilings: CostEnvelopeCeilings;
  /** Task M7: the story's ceiling with its overrun; null without a story ceiling (no story seam). */
  readonly #storyCeilingMicros: number | null;
  readonly #closingCeilingMicros: number | null;
  readonly #clock: () => Date;
  readonly #reportListFallback: ((note: ListFallbackNote) => void) | null;
  readonly #reportSpendBasisFailure: ((note: SpendBasisFailureNote) => void) | null;
  readonly #reservationTtlMs: number;
  readonly #sharedWall: SharedWallInput | null;
  readonly #fundingAdmission: CostEnvelopeGuardInput["fundingAdmission"];
  readonly #inFlight: InFlightSpend | null;
  /** The story-lane calls in flight through this guard (`endStepCallsInFlight`). Never part of a run's own count or the site's day. */
  readonly #endStepInFlight = endStepCallsInFlight();

  constructor(input: CostEnvelopeGuardInput) {
    if (input?.store === undefined || input?.policy === undefined) {
      throw new TypeError("COST_ENVELOPE_GUARD_INPUT_INVALID");
    }
    this.#store = input.store;
    this.#fundingAdmission = input.fundingAdmission;
    if ((input.fundingAdmission !== undefined || input.store.reserveInternalCall !== undefined || input.store.settleInternalCall !== undefined)
      && (typeof input.store.reserveInternalCall !== "function" || typeof input.store.settleInternalCall !== "function"))
      throw new TypedDomainError("INTERNAL_FUNDING_UNAVAILABLE","Finite provider funding requires both atomic accounting adapters");
    this.#policy = input.policy;
    const storyCeiling = input.policy.perStoryCeilingMicros;
    if (storyCeiling !== undefined && (!Number.isSafeInteger(storyCeiling) || storyCeiling < 1)) {
      throw new TypeError("STORY_ENVELOPE_POLICY_INVALID");
    }
    // A reserve or an overrun the policy row would refuse is refused here too,
    // at construction, so a guard can never run on shares nobody could seal.
    this.#ceilings = costEnvelopeCeilings(input.policy);
    // Task M7: the story's overrun likewise (STORY_ENVELOPE_POLICY_INVALID).
    this.#storyCeilingMicros = storyCeiling === undefined ? null : storyEnvelopeCeilings({
      perStoryCeilingMicros: storyCeiling,
      ...(input.policy.perStoryOverrunBasisPoints === undefined
        ? {} : { perStoryOverrunBasisPoints: input.policy.perStoryOverrunBasisPoints })
    }).storyMicros;
    const closingCeiling = input.policy.closingCeilingMicros;
    if (closingCeiling !== undefined && (!Number.isSafeInteger(closingCeiling) || closingCeiling < 1)) {
      throw new TypeError("STORY_ENVELOPE_POLICY_INVALID");
    }
    this.#closingCeilingMicros = closingCeiling ?? null;
    this.#clock = input.clock ?? (() => new Date());
    this.#reportListFallback = input.reportListFallback ?? null;
    this.#reportSpendBasisFailure = input.reportSpendBasisFailure ?? null;
    const ttl = input.reservationTtlMs ?? DEFAULT_RESERVATION_TTL_MS;
    if (!Number.isInteger(ttl) || ttl < 1) throw new TypeError("COST_ENVELOPE_RESERVATION_TTL_INVALID");
    this.#reservationTtlMs = ttl;
    // B9: a wall that could not be asked is refused here, at construction, the
    // way a reserve or an overrun the policy row would refuse is. The site's
    // finish edge is null (no band: no site-day wall) or held to the range
    // `decideSharedWall` (B1) answers for — 10 000-20 000 basis points, the
    // same range the costEnvelopePolicy row's `finish_up_to_basis_points` is
    // sealed in — so no walled call can meet B1's TypeError mid-run.
    const wall = input.sharedWall;
    if (wall !== undefined && (
      (wall.finishBasisPoints !== null && (
        !Number.isSafeInteger(wall.finishBasisPoints)
        || wall.finishBasisPoints < 10_000 || wall.finishBasisPoints > 20_000
      ))
      || typeof wall.persons?.read !== "function"
      || typeof wall.owners?.readRunChargeOwnerRef !== "function"
      || typeof wall.owners?.readOwnerSpentMicros !== "function"
    )) {
      throw new TypeError("COST_ENVELOPE_GUARD_INPUT_INVALID");
    }
    this.#sharedWall = wall ?? null;
    const inFlight = input.inFlight;
    if (inFlight !== undefined && (
      typeof inFlight?.begin !== "function"
      || typeof inFlight.projectedMicros !== "function"
      || typeof inFlight.projectedMicrosAll !== "function"
    )) {
      throw new TypeError("COST_ENVELOPE_GUARD_INPUT_INVALID");
    }
    this.#inFlight = inFlight ?? null;
  }

  /**
   * THE PER-RUN GUARD, in the shape the provider gateway consumes.
   *
   * `assertCallAllowed` runs before the request is sent and refuses the call
   * whose configured maximum would take this run past its ceiling.
   * `recordCall` runs after a completed call and charges what the vendor
   * reported.
   *
   * Task M1: the ceiling is the PHASE's. A call made while the debate is argued
   * (BODY) is compared with the per-run ceiling less the answer's reserve; an
   * answer-writing call (SERVE) with the per-run ceiling plus its overrun. Both
   * compare the run's WHOLE debate spend, so the body simply stops sooner and
   * leaves the answer its money. The refusal code is the same for both.
   *
   * B9 (budget spec §2.9): on a guard with a shared wall (hosted) a BODY call
   * is ALSO measured against it — the site's day (only with the band's finish
   * edge) and the run owner's windows, each at its finish edge — unless it is
   * the first position's own call. A SERVE call never is: a started debate
   * always gets its answer.
   */
  #noteListFallback(entry: ModelSpendEntry, settled: SettledCharge): void {
    if (settled.basis !== "LIST_FALLBACK" || settled.fallback === undefined || this.#reportListFallback === null) return;
    try {
      this.#reportListFallback(Object.freeze({ runId: entry.runId, providerRef: entry.providerRef,
        attemptId: entry.attemptId ?? null, spendSource: entry.spendSource, fallback: settled.fallback }));
    } catch {
      // The note never changes the charge.
    }
  }

  /**
   * After the charge is written: its list price and basis, under the charge's own spend id. The model call has been
   * answered and paid for, so nothing here may fail it or send it again: every throw is caught, told to the hook,
   * and dropped. It is tried once, never retried.
   */
  async #recordSpendBasis(entry: ModelSpendEntry, settled: SettledCharge): Promise<void> {
    if (this.#store.recordSpendBasis === undefined) return;
    try {
      await this.#store.recordSpendBasis(entry.spendId, settled.listMicros, settled.basis);
    } catch (error) {
      if (this.#reportSpendBasisFailure === null) return;
      const code = typeof (error as { code?: unknown })?.code === "string" && (error as { code: string }).code !== ""
        ? (error as { code: string }).code : "SPEND_BASIS_UNRECORDED";
      try {
        this.#reportSpendBasisFailure(Object.freeze({ runId: entry.runId, providerRef: entry.providerRef,
          attemptId: entry.attemptId ?? null, spendSource: entry.spendSource, code }));
      } catch {
        // The note never changes the charge.
      }
    }
  }

  /** Asked before the call's next attempt is admitted, which is so measured without this charge. One that fails alarms the team, and never stops the call. */
  async #handToSite(entry: ModelSpendEntry): Promise<void> {
    if (this.#store.waiveCall === undefined || entry.runId === null || typeof entry.attemptId !== "string") return;
    try {
      await this.#store.waiveCall(entry.runId, entry.attemptId);
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      teamAlarm("CALL_WAIVER_NOT_WRITTEN", { code: typeof code === "string" && /^[0-9A-Z_]{1,64}$/u.test(code) ? code : "UNTYPED", runId: entry.runId, attempts: 1 });
    }
  }

  providerSeam(input: RunProviderSeamInput): ProviderCostSeam {
    if (!isCostEnvelopePhase(input?.phase)) throw new TypeError("MODEL_SPEND_PHASE_INVALID");
    const application = input.sharedWall ?? "APPLY";
    if (application !== "APPLY" && application !== "EXEMPT") {
      throw new TypeError("COST_ENVELOPE_GUARD_INPUT_INVALID");
    }
    const sitePaid = input.sitePaid === true;
    return this.#meteredSeam(input, "RUN", input.phase, input.phase === "BODY" && application === "APPLY" && !sitePaid, !sitePaid);
  }

  /**
   * The money rule (owner, 31 Oct 2026; R22 W3-8): what the run's arguing may still spend — its body ceiling less what
   * the run has spent — read when the month wall pauses the debate, as the estimate of the planned work left (0134's
   * `planned_micros`). Never below zero; nothing is reserved or written.
   */
  async bodyMicrosLeft(runId: string): Promise<number> {
    if (typeof runId !== "string" || runId.trim() === "") throw new TypeError("COST_ENVELOPE_RUN_REQUIRED");
    const envelope = this.#envelopeFor("RUN", "BODY");
    return Math.max(0, envelope.ceilingMicros - await envelope.readSpentMicros(runId));
  }

  /**
   * VERDICT STORY — THE STORY'S OWN MONEY SEAM (spec §8), in the shape the
   * gateway consumes. The per-run seam's rules, built by the same body, with
   * the differences `#envelopeFor` names and no others: it sums STORY
   * charges only, admits a call while that real spend is below
   * `perStoryCeilingMicros` plus the story's overrun (the real-spend rule),
   * refuses with STORY_COST_ENVELOPE_REACHED, and charges STORY rows. So a debate that has
   * spent its whole envelope does not stop its story, and a story can never
   * spend the debate's envelope. With no sealed story ceiling there is no
   * story seam at all (STORY_ENVELOPE_MISSING).
   */
  storySeam(input: ProviderSeamInput): ProviderCostSeam {
    return this.#meteredSeam(input, "STORY", null, false);
  }

  /**
   * A DIG'S PATH REWRITE — its money seam (plan 2026-10-30 dig-model revision, W3-2 for W3-5). A dig writes no story;
   * the one writer call (and its checker) that rewrites the parent path takes the story's place, so it is held to the
   * story's ceiling, summed over PATH_REWRITE charges only, refused with the story's own code, and charges PATH_REWRITE
   * rows on the dig's run. Like the story it is NEVER walled (the money rule: a dig that started always gets its
   * rewrite), so neither the person's windows nor the month wall can stop it.
   */
  pathRewriteSeam(input: ProviderSeamInput): ProviderCostSeam {
    return this.#meteredSeam(input, "PATH_REWRITE", null, false);
  }

  /** The safety net of the seams a closing pays through, or a plain refusal: nothing in the code stands in for the plans' reserve. */
  #closingCeiling(): number {
    if (this.#closingCeilingMicros === null) {
      throw new TypedDomainError("STORY_ENVELOPE_MISSING", "A metered closing seam needs the plans' reserve");
    }
    return this.#closingCeilingMicros;
  }

  /**
   * THE FINAL REPORT — its money seam (plan 2026-10-30 task W5-1; the money rule of 31 Oct, point 6). "Write my report"'s
   * calls name the investigation's root run and are paid from the reserve the money rule always keeps, so they are NEVER
   * walled (no day, week or month stops them). Held to `closingCeilingMicros` per closing (summed over
   * that closing's INVESTIGATION_REPORT charges only), refused with the story's own code (the step keeps its last
   * checked draft), and charged as INVESTIGATION_REPORT rows.
   */
  investigationReportSeam(input: ProviderSeamInput): ProviderCostSeam {
    return this.#meteredSeam(input, "INVESTIGATION_REPORT", null, false);
  }

  /**
   * R22 decision 2: THE CLIMB'S money seam. A rewrite that really changed a path rewrites the path above, up to the first debate; those
   * calls name the run of the dig that started the climb, whoever that person is, and are NEVER walled (the money rule: a dig that started
   * always gets its rewrites). Its safety net is one rewrite's ceiling per level, summed over PATH_CLIMB charges only, and it refuses
   * with the story's own code, so that level ends FAILED.
   */
  pathClimbSeam(input: ProviderSeamInput): ProviderCostSeam {
    return this.#meteredSeam(input, "PATH_CLIMB", null, false);
  }

  /**
   * R22 decision 3: THE MAIN-ANSWER UPDATE'S money seam. When a first-debate path changes, the answer is rewritten and checked on the run
   * of the dig that triggered it, NEVER walled, held to the report's safety net summed over ANSWER_UPDATE charges only.
   */
  answerUpdateSeam(input: ProviderSeamInput): ProviderCostSeam {
    return this.#meteredSeam(input, "ANSWER_UPDATE", null, false);
  }

  /**
   * Decision 13: THE CONTRIBUTION CHECK'S money seam: the AI check on a dig made on a public debate, on that dig's run, NEVER walled (a dig that started always gets its check),
   * held to the report's safety net summed over CONTRIBUTION_CHECK charges only.
   */
  contributionCheckSeam(input: ProviderSeamInput): ProviderCostSeam {
    return this.#meteredSeam(input, "CONTRIBUTION_CHECK", null, false);
  }

  /**
   * Decision 13: A REPORT ON A PUBLIC DEBATE'S money seam: on its carrier run, whose scope never counts these charges (identity.public_report_charge names the writer who
   * pays), NEVER walled, held to the report's safety net summed over the report being written.
   */
  publicReportSeam(input: ProviderSeamInput): ProviderCostSeam {
    return this.#meteredSeam(input, "PUBLIC_REPORT", null, false);
  }

  /**
   * THE ONE BODY OF BOTH MONEY SEAMS. The run-id guard, the price guard, the
   * charge and the hosted usage requirement are the same rules for a debate
   * call and a story call, so they are written once; only the envelope
   * (`#envelopeFor`) differs. `phase` is the RUN seam's (Task M1) and null for
   * the story.
   */
  #meteredSeam(
    input: ProviderSeamInput,
    spendSource: MeteredSpendSource,
    phase: CostEnvelopePhase | null,
    walled: boolean,
    countsAgainstRun = true
  ): ProviderCostSeam {
    if (typeof input?.runId !== "string" || input.runId.trim() === "") {
      throw new TypeError("COST_ENVELOPE_RUN_REQUIRED");
    }
    const envelope = this.#envelopeFor(spendSource, phase);
    /**
     * C2 (review round 2), the second layer. `assertPricedProviderTargets`
     * refuses a zero-priced target at boot; this refuses to BUILD a metered
     * seam over one, so a composition that reached here another way still
     * cannot run unbounded while reporting that it is metered. A control that
     * depends on another control having run is one edit from being no control.
     *
     * Only where usage is required — that is the hosted, metered path. Local
     * mode passes a zero price for a free local model, which is the point.
     */
    if (input.requireReportedUsage
      && (input.price?.inputMicrosPerMillionTokens < 1
        || input.price?.outputMicrosPerMillionTokens < 1)) {
      throw new TypedDomainError(
        "COST_ENVELOPE_PRICE_UNPRICED",
        "A metered provider seam needs a price of at least one micro-unit per million tokens"
      );
    }
    const admissions = new WeakSet<ProviderCallAdmission>();
    /**
     * Parallel AI calls (spec 2026-10-12 §3.5): the RUN's calls in flight. A
     * story-lane call is counted apart, in its own envelope's count, which only
     * the real-spend rule's runaway guard reads (`endStepCallsInFlight`). One
     * seam serves one gateway call, whose attempts run one after another, so it
     * holds at most one projection: released when its charge is written, when
     * the next attempt is admitted (an attempt that was sent and never charged is
     * charged by `recordUnanswered`, NV-50), on refusal, or by the gateway once the
     * call settles.
     */
    const inFlight = spendSource === "RUN" ? this.#inFlight : this.#endStepInFlight.of(spendSource);
    let releaseCurrent: (() => void) | null = null;
    const releaseInFlight = (): void => {
      const release = releaseCurrent;
      releaseCurrent = null;
      release?.();
    };
    return {
      assertCallAllowed: async (projection) => {
        releaseInFlight();
        const projectedMicros = projectedCallCeilingMicros(input.price, projection);
        try {
          return await this.#admit({ runId: input.runId, projectedMicros, keepRoomMicros: projection.keepRoomMicros ?? 0,
            envelope, walled, countsAgainstRun, spendSource, phase, inFlight, admissions, hold: (release) => { releaseCurrent = release; } });
        } catch (error) {
          // Refused, or the admission failed: nothing will be sent for it.
          releaseInFlight();
          throw error;
        }
      },
      // I4: charging never refuses. Nothing is written for a call whose vendor
      // said nothing at all about usage — a zero row would read as "this call
      // was free", which is the falsehood the hosted refusal below exists to
      // prevent. Important 1: a block that IS there but carries a count this
      // cannot read is charged at the call's own projected maximum, because the
      // vendor billed for it either way.
      recordCall: async (observed) => {
        try {
          const admission = observed.admission;
          if (this.#store.reserveInternalCall !== undefined && (admission === undefined || !admissions.has(admission)))
            throw new TypedDomainError("INTERNAL_PROVIDER_FRAME_INVALID","Settlement requires this seam's immutable admitted frame");
          /**
           * Round 2, Critical B — THE CHARGE COMPUTATION MAY ONLY FAIL TYPED.
           *
           * This runs inside the gateway's attempt loop, which decides whether to
           * retry by asking `error instanceof TypedDomainError`. An untyped throw
           * from the arithmetic was therefore RETRIED — a second billed call for a
           * number that will be just as unrepresentable — and none of them was
           * recorded. Only the pure computation is wrapped: a failure of the STORE
           * is the ledger's own (the never-charge path) and must keep its name.
           */
          let usage: ReturnType<typeof chargeableUsage>;
          let settled: SettledCharge;
          try {
            usage = chargeableUsage(observed.usage, observed.projection);
            if (usage === null) return;
            settled = settledChargeForUsage(input.price, usage, observed.usage);
          } catch (error) {
            if (error instanceof TypedDomainError) throw error;
            throw new TypedDomainError(
              COST_ENVELOPE_CHARGE_UNREPRESENTABLE,
              `The charge for ${observed.providerRef} could not be computed:`
                + ` ${error instanceof Error ? error.message : String(error)}`
            );
          }
          const entry = Object.freeze({
            spendId: admission?.kind === "INTERNAL" ? admission.callId : randomUUID(),
            spendSource: envelope.spendSource,
            runId: input.runId,
            providerRef: observed.providerRef,
            chargedOn: costEnvelopeDay(this.#clock()),
            chargeMicros: settled.chargeMicros,
            inputTokens: usage.promptTokens,
            outputTokens: usage.completionTokens,
            // Task M1 (R12): a RUN charge says which part of the run spent it.
            ...(phase === null ? {} : { spendPhase: phase }),
            attemptId: observed.attemptId ?? null
          });
          if (admission?.kind === "INTERNAL") {
            try { await this.#store.settleInternalCall!(admission.callId, entry); }
            catch {
              // The provider already ran. Unknown commit outcome can only replay
              // this same immutable settlement; retrying provider bytes would pay twice.
              throw new TypedDomainError("INTERNAL_PROVIDER_SETTLEMENT_UNCERTAIN","The admitted internal provider settlement needs reconciliation");
            }
          } else await this.#store.recordSpend(entry);
          this.#noteListFallback(entry, settled);
          // An INTERNAL admission's charge is written under its call id (billing.settle_internal_provider_call), the
          // spend id this entry carries, so both ways a charge is written find their row.
          await this.#recordSpendBasis(entry, settled);
          if (observed.sitePays === true) await this.#handToSite(entry);
        } finally {
          // After the charge is written (or could not be): from here the run's
          // spent total carries it, so it stops counting in flight.
          releaseInFlight();
        }
      },
      /**
       * NV-50 (security audit run 3): an attempt the gateway SENT that may have been billed and never reached
       * `recordCall` is charged here, before the next attempt is admitted, so that admission (and the site's day) sees
       * it. Its own source, never RUN/STORY, so it is never a person's credit used. At the body's usage when one was
       * read, else at the attempt's projected maximum (the bound admission used). No phase, no `settleInternalCall` and
       * no admission check: nothing is settled, and the row's fresh spend id leaves an INTERNAL admission unsettled.
       */
      recordUnanswered: async (observed) => {
        try {
          if (typeof observed?.attemptId !== "string" || observed.attemptId === "") {
            throw new TypeError("MODEL_SPEND_ATTEMPT_REQUIRED");
          }
          let usage: ReturnType<typeof projectedCallUsage>;
          let settled: SettledCharge;
          try {
            const read = chargeableUsage(observed.usage, observed.projection);
            usage = read ?? projectedCallUsage(observed.projection);
            // Without a usage block there is no vendor figure either: the projection, exactly as admitted (the plain prices,
            // never a price step a guessed prompt size would pick). It is our estimate, not a bound on what the vendor took: it
            // may have taken nothing, or more than this when it charged prompt-cache writes, which are priced above plain
            // input. The preview gate itself books its whole hold for a call that was sent and failed, and no better figure is
            // known. A vendor that states each call's cost and stated none is marked as a fallback, so the team can tell this
            // figure is ours.
            if (read === null) {
              const projected = projectedCallCeilingMicros(input.price, observed.projection);
              settled = input.price.reportedCostMember === undefined
                ? { chargeMicros: projected, listMicros: projected, basis: "LIST_PRICE" }
                : { chargeMicros: projected, listMicros: projected, basis: "LIST_FALLBACK", fallback: "MISSING" };
            } else settled = settledChargeForUsage(input.price, usage, observed.usage);
          } catch (error) {
            if (error instanceof TypedDomainError) throw error;
            throw new TypedDomainError(
              COST_ENVELOPE_CHARGE_UNREPRESENTABLE,
              `The unanswered charge for ${observed.providerRef} could not be computed:`
                + ` ${error instanceof Error ? error.message : String(error)}`
            );
          }
          const entry: ModelSpendEntry = Object.freeze({
            spendId: randomUUID(),
            spendSource: envelope.spendSource === "RUN" ? "RUN_UNANSWERED" : "STORY_UNANSWERED",
            runId: input.runId,
            providerRef: observed.providerRef,
            chargedOn: costEnvelopeDay(this.#clock()),
            chargeMicros: settled.chargeMicros,
            inputTokens: usage.promptTokens,
            outputTokens: usage.completionTokens,
            attemptId: observed.attemptId
          });
          await this.#store.recordSpend(entry);
          this.#noteListFallback(entry, settled);
          await this.#recordSpendBasis(entry, settled);
          if (observed.sitePays === true) await this.#handToSite(entry);
        } finally {
          // Written (or not): from here the run's spent total carries it.
          releaseInFlight();
        }
      },
      assertUsageReported: async (observed) => {
        if (!input.requireReportedUsage) return;
        if (readReportedUsage(observed.usage) === null) {
          throw providerUsageUnreported(observed.providerRef);
        }
      },
      releaseInFlight
    };
  }

  /**
   * THE ONE ADMISSION of a metered call and of a search (W2-2): counted in flight FIRST, synchronously (`hold` gets the
   * release), then the others are read before the ledger is: of two calls racing for the last room, the later reader
   * sees the earlier one, still in flight here or already charged. Then the envelope's own rule and the room a call names
   * (T12-R0/R1), the shared wall for a walled BODY call (B9), the funding admission and the internal reservation.
   */
  async #admit(args: Readonly<{
    runId: string;
    projectedMicros: number;
    keepRoomMicros: number;
    envelope: MeteredEnvelope;
    walled: boolean;
    /** False for a call or search the site pays for: no run ceiling, and counted in flight for the runner, not the run. */
    countsAgainstRun?: boolean;
    spendSource: MeteredSpendSource;
    phase: CostEnvelopePhase | null;
    inFlight: InFlightSpend | null;
    admissions: WeakSet<ProviderCallAdmission>;
    hold: (release: () => void) => void;
  }>): Promise<ProviderCallAdmission | undefined> {
    const { runId, projectedMicros, keepRoomMicros, envelope, inFlight } = args;
    const countsAgainstRun = args.countsAgainstRun !== false;
    let othersOfRun = 0;
    let othersOfRunner = 0;
    if (inFlight !== null) {
      const own = BigInt(projectedMicros);
      args.hold(inFlight.begin(countsAgainstRun ? runId : sitePaidInFlightKey(runId), own));
      othersOfRun = Number(inFlight.projectedMicros(runId) - (countsAgainstRun ? own : 0n));
      othersOfRunner = Number(inFlight.projectedMicrosAll() - own);
    }
    if (!Number.isSafeInteger(keepRoomMicros) || keepRoomMicros < 0) throw new TypeError("COST_ENVELOPE_KEEP_ROOM_INVALID");
    // A site-paid call never meets its envelope's own rule or the walls (`walled` is false for it): the site pays it, and the record
    // bounds how many there can be (one per earlier answer our sweep took). The funding admission below still applies.
    if (countsAgainstRun) await this.#assertRunRoom(runId, projectedMicros, keepRoomMicros, envelope, othersOfRun);
    // B9: then the shared wall, for a walled BODY call on a guard that has one.
    if (args.walled && this.#sharedWall !== null) {
      await this.#assertSharedWall(this.#sharedWall, runId, projectedMicros, {
        siteDay: othersOfRunner,
        person: othersOfRun
      });
    }
    return this.#reserveFunding(runId, projectedMicros, { ...args, sitePaid: !countsAgainstRun });
  }

  /**
   * The envelope's own rule, with the run's other calls in flight in that envelope: the run's ceilings by the worst-case rule and the
   * room a call names (T12-R0/R1); every story-lane ceiling by the real-spend rule, with a team alarm when it refuses.
   */
  async #assertRunRoom(runId: string, projectedMicros: number, keepRoomMicros: number, envelope: MeteredEnvelope, othersOfRun: number): Promise<void> {
    if (envelope.rule === "REAL_SPEND") {
      // The two totals: what the step's answered calls were really charged, and the worst cases booked for its tries that
      // were never answered. Only the first is compared with the ceiling; the second counts only in the runaway guard, with
      // the calls in flight, because a timed-out try may have cost nothing or be billed again when its kept answer is taken.
      const spentMicros = await envelope.readSpentMicros(runId);
      const unansweredMicros = envelope.readUnansweredMicros === null ? 0 : await envelope.readUnansweredMicros(runId);
      const real = decideRealSpendEnvelope({ spentMicros, unansweredMicros, inFlightMicros: othersOfRun, projectedMicros,
        ceilingMicros: envelope.ceilingMicros });
      if (real.kind === "WOULD_CROSS") {
        teamAlarm(END_STEP_CEILING_REFUSED, { code: STORY_COST_ENVELOPE_REACHED, reason: real.reason, ceiling: envelope.spendSource,
          runId, spentMicros: real.spentMicros, unansweredMicros: real.unansweredMicros, inFlightMicros: real.inFlightMicros,
          projectedMicros: real.projectedMicros, ceilingMicros: real.ceilingMicros });
        throw storyRealSpendReached(real);
      }
    } else {
      const spentMicros = await envelope.readSpentMicros(runId) + othersOfRun;
      const decision = decideRunCostEnvelope({ spentMicros, projectedMicros, ceilingMicros: envelope.ceilingMicros });
      if (decision.kind === "WOULD_CROSS") throw envelope.refusal(decision);
      // T12-R0 / T12-R1: a call that fits but would leave less than the room it names (root 0's worst-case call,
      // named only by the map's calls) is refused with its OWN code: the run's money is not spent, so only the map
      // stops, never the arguing.
      if (keepRoomMicros > 0) {
        const withRoom = decideRunCostEnvelope({ spentMicros, projectedMicros: projectedMicros + keepRoomMicros,
          ceilingMicros: envelope.ceilingMicros });
        if (withRoom.kind === "WOULD_CROSS") throw runCostEnvelopeRoomKept(withRoom, keepRoomMicros);
      }
    }
  }

  /**
   * The funding admission and the internal reservation, for every call and search, a site-paid one included. A site-paid one that only a
   * team grant's used allowance refuses (INTERNAL_ALLOWANCE_REACHED: the grant still valid, the account free, the owner the run's) is
   * admitted as an ordinary call instead: the site pays it, so the grant has nothing to reserve, and its charge is written as any ordinary
   * charge (with its attempt id, so its waiver takes it off the grant again). Every other refusal of the reservation stands for it too.
   */
  async #reserveFunding(runId: string, projectedMicros: number, args: Readonly<{ spendSource: MeteredSpendSource; phase: CostEnvelopePhase | null;
    admissions: WeakSet<ProviderCallAdmission>; sitePaid: boolean }>): Promise<ProviderCallAdmission | undefined> {
    await this.#fundingAdmission?.assertProviderFundingAdmission(runId, this.#clock());
    const callId = randomUUID();
    if (this.#store.reserveInternalCall === undefined) return undefined;
    let internal: unknown;
    try {
      internal = await this.#store.reserveInternalCall({ callId, runId, projectedMicros, spendSource: args.spendSource, spendPhase: args.phase });
    } catch (error) {
      if (!args.sitePaid || !internalAllowanceReached(error)) throw error;
      internal = false;
    }
    if (typeof internal !== "boolean") throw new TypedDomainError("INTERNAL_FUNDING_UNAVAILABLE","Provider funding admission returned no decision");
    const admission: ProviderCallAdmission = Object.freeze({kind:internal ? "INTERNAL" : "ORDINARY",callId});
    args.admissions.add(admission);
    return admission;
  }

  /**
   * Web search (plan 2026-10-30, W2-2) — ONE DEBATE'S SEARCH SEAM. A search is money only (a flat price per request,
   * no tokens), so it is admitted like a call made while the debate is argued (BODY): against the run's body ceiling,
   * the room a call names (`keepRoomMicros`: the web step keeps root 0's worst-case call, as every map call does), the
   * shared wall (the site's day and the run owner's windows, at their finish edges) and the calls in flight, all at the
   * search's price. `recordSearch` then writes ONE RUN row of the run, phase BODY, 0 tokens, the price as its charge,
   * for a search that SUCCEEDED, and nothing for one that FAILED, so every window reader counts it unchanged.
   * A refused search is never sent: the web step goes on without it (the debate never stops for a search).
   */
  searchSeam(input: Readonly<{ runId: string; providerRef?: string; requestMicros?: number }>): WebSearchCostSeam {
    if (typeof input?.runId !== "string" || input.runId.trim() === "") throw new TypeError("COST_ENVELOPE_RUN_REQUIRED");
    const providerRef = input.providerRef ?? WEB_SEARCH_PROVIDER_REF;
    if (!isWebSearchProviderRef(providerRef)) throw new TypeError("WEB_SEARCH_PROVIDER_REF_INVALID");
    const requestMicros = input.requestMicros ?? WEB_SEARCH_REQUEST_MICROS;
    webSearchChargeMicros("SUCCEEDED", requestMicros);
    const envelope = this.#envelopeFor("RUN", "BODY");
    const admissions = new WeakSet<ProviderCallAdmission>();
    const inFlight = this.#inFlight;
    let releaseCurrent: (() => void) | null = null;
    const releaseInFlight = (): void => {
      const release = releaseCurrent;
      releaseCurrent = null;
      release?.();
    };
    return {
      assertSearchAllowed: async (options = {}) => {
        releaseInFlight();
        const sitePaid = options.sitePaid === true;
        try {
          return await this.#admit({ runId: input.runId, projectedMicros: requestMicros, keepRoomMicros: options.keepRoomMicros ?? 0,
            envelope, walled: !sitePaid, countsAgainstRun: !sitePaid, spendSource: "RUN", phase: "BODY", inFlight, admissions,
            hold: (release) => { releaseCurrent = release; } });
        } catch (error) {
          releaseInFlight();
          throw error;
        }
      },
      recordSearch: async (observed) => {
        try {
          const chargeMicros = webSearchChargeMicros(observed.outcome, requestMicros);
          if (chargeMicros === 0) return;
          const admission = observed.admission;
          if (this.#store.reserveInternalCall !== undefined && (admission === undefined || !admissions.has(admission)))
            throw new TypedDomainError("INTERNAL_PROVIDER_FRAME_INVALID","Settlement requires this seam's immutable admitted frame");
          const entry: ModelSpendEntry = Object.freeze({
            spendId: admission?.kind === "INTERNAL" ? admission.callId : randomUUID(),
            spendSource: "RUN" as const,
            runId: input.runId,
            providerRef,
            chargedOn: costEnvelopeDay(this.#clock()),
            chargeMicros,
            inputTokens: 0,
            outputTokens: 0,
            spendPhase: "BODY" as const,
            attemptId: observed.attemptId ?? null
          });
          if (admission?.kind === "INTERNAL") {
            try { await this.#store.settleInternalCall!(admission.callId, entry); }
            catch {
              throw new TypedDomainError("INTERNAL_PROVIDER_SETTLEMENT_UNCERTAIN","The admitted internal provider settlement needs reconciliation");
            }
          } else await this.#store.recordSpend(entry);
        } finally {
          releaseInFlight();
        }
      },
      releaseInFlight
    };
  }

  /**
   * Which envelope a metered seam spends — the ONLY things the run's seam
   * and the story's seam do differently: the spent total they read, the
   * ceiling they compare it with, the rule they compare by, the refusal they
   * raise, and the spend source they charge. The run's ceilings keep the
   * worst-case rule (real spend plus the next call's most); every story-lane
   * ceiling uses the real-spend rule (`decideRealSpendEnvelope`).
   *
   * A story-lane try that was sent and never answered is booked as the run's
   * STORY_UNANSWERED whatever its seam (`recordUnanswered`), so only the STORY
   * envelope reads those rows, in its runaway guard; the other story-lane
   * envelopes have none booked under them (`readUnansweredMicros: null`), and
   * their timed-out tries are bounded by their call sites' attempt allowances.
   *
   * Task M1: within the RUN envelope the ceiling is the phase's — the body's
   * (per-run less the answer's reserve) or the answer's (per-run plus its
   * overrun) — over the same run total, with the same refusal. With neither
   * policy member both are the per-run ceiling, as before.
   *
   * Task M7 (spec §14.4.6): the STORY envelope's ceiling is the story's cap
   * plus its own overrun, `perStory x (10000 + overrun) / 10000` rounded down
   * (`storyEnvelopeCeilings`, computed once at construction). Without the
   * member it is the cap, as before.
   */
  #envelopeFor(spendSource: MeteredSpendSource, phase: CostEnvelopePhase | null): MeteredEnvelope {
    switch (spendSource) {
      case "RUN":
        return Object.freeze({
          spendSource: "RUN",
          ceilingMicros: phase === "SERVE" ? this.#ceilings.serveMicros : this.#ceilings.bodyMicros,
          readSpentMicros: (runId: string) => this.#store.readRunSpentMicros(runId),
          rule: "WORST_CASE" as const,
          refusal: runCostEnvelopeReached
        });
      case "STORY": {
        const ceilingMicros = this.#storyCeilingMicros;
        if (ceilingMicros === null) {
          throw new TypedDomainError(
            "STORY_ENVELOPE_MISSING",
            "A metered story seam needs the sealed storyCostEnvelopePolicy row"
          );
        }
        return Object.freeze({
          spendSource: "STORY",
          ceilingMicros,
          readSpentMicros: (runId: string) => this.#store.readRunStorySpentMicros(runId),
          rule: "REAL_SPEND" as const,
          readUnansweredMicros: (runId: string) => this.#store.readRunStoryUnansweredMicros?.(runId) ?? Promise.resolve(0)
        });
      }
      case "PATH_REWRITE": {
        const ceilingMicros = this.#storyCeilingMicros;
        const read = this.#store.readRunPathRewriteSpentMicros;
        if (ceilingMicros === null || read === undefined) {
          throw new TypedDomainError(
            "STORY_ENVELOPE_MISSING",
            "A metered path-rewrite seam needs the sealed storyCostEnvelopePolicy row and the rewrite's spent total"
          );
        }
        return Object.freeze({
          spendSource: "PATH_REWRITE",
          ceilingMicros,
          readSpentMicros: (runId: string) => read.call(this.#store, runId),
          rule: "REAL_SPEND" as const,
          readUnansweredMicros: null
        });
      }
      case "INVESTIGATION_REPORT": {
        const read = this.#store.readRunInvestigationReportSpentMicros;
        if (read === undefined) {
          throw new TypedDomainError(
            "STORY_ENVELOPE_MISSING",
            "A metered report seam needs the closing's spent total"
          );
        }
        return Object.freeze({
          spendSource: "INVESTIGATION_REPORT",
          ceilingMicros: this.#closingCeiling(),
          readSpentMicros: (runId: string) => read.call(this.#store, runId),
          rule: "REAL_SPEND" as const,
          readUnansweredMicros: null
        });
      }
      case "PATH_CLIMB": {
        const ceilingMicros = this.#storyCeilingMicros;
        const read = this.#store.readRunPathClimbSpentMicros;
        if (ceilingMicros === null || read === undefined) {
          throw new TypedDomainError(
            "STORY_ENVELOPE_MISSING",
            "A metered climb seam needs the sealed storyCostEnvelopePolicy row and the climb's spent total"
          );
        }
        return Object.freeze({
          spendSource: "PATH_CLIMB",
          ceilingMicros: ceilingMicros * PATH_CLIMB_SEAM_LEVELS,
          readSpentMicros: (runId: string) => read.call(this.#store, runId),
          rule: "REAL_SPEND" as const,
          readUnansweredMicros: null
        });
      }
      case "ANSWER_UPDATE": {
        const read = this.#store.readRunAnswerUpdateSpentMicros;
        if (read === undefined) {
          throw new TypedDomainError(
            "STORY_ENVELOPE_MISSING",
            "A metered answer-update seam needs the update's spent total"
          );
        }
        return Object.freeze({
          spendSource: "ANSWER_UPDATE",
          ceilingMicros: this.#closingCeiling(),
          readSpentMicros: (runId: string) => read.call(this.#store, runId),
          rule: "REAL_SPEND" as const,
          readUnansweredMicros: null
        });
      }
      case "CONTRIBUTION_CHECK": {
        const read = this.#store.readRunContributionCheckSpentMicros;
        if (read === undefined) {
          throw new TypedDomainError("STORY_ENVELOPE_MISSING", "A metered contribution check needs its spent total");
        }
        return Object.freeze({
          spendSource: "CONTRIBUTION_CHECK",
          ceilingMicros: this.#closingCeiling(),
          readSpentMicros: (runId: string) => read.call(this.#store, runId),
          rule: "REAL_SPEND" as const,
          readUnansweredMicros: null
        });
      }
      case "PUBLIC_REPORT": {
        const read = this.#store.readRunPublicReportSpentMicros;
        if (read === undefined) {
          throw new TypedDomainError("STORY_ENVELOPE_MISSING", "A metered public report needs its spent total");
        }
        return Object.freeze({
          spendSource: "PUBLIC_REPORT",
          ceilingMicros: this.#closingCeiling(),
          readSpentMicros: (runId: string) => read.call(this.#store, runId),
          rule: "REAL_SPEND" as const,
          readUnansweredMicros: null
        });
      }
      default:
        return exhaustive(spendSource);
    }
  }

  /**
   * B9 (budget spec §2.3 "the running wall", paid-plans spec §2.4.1) — THE
   * SHARED WALL, asked after the run's own ceiling admitted the call.
   *
   *  · SITE_DAY: the day's whole spend, every source (`readDaySpentMicros`),
   *    plus this call's projected maximum, against the daily ceiling's finish
   *    edge (115%) — only when the wall carries that edge (the band); with
   *    `finishBasisPoints: null` there is no site-day wall and the day is not
   *    read.
   *  · each of the run owner's windows: the owner's RUN + STORY spend inside the
   *    window plus this call, against that window's own finish edge (v3: a share of it;
   *    billingPlans v4: the limit plus its fixed overflow),
   *    with or without the band (ruling R-19: the person wall applies iff the
   *    run has a charge scope).
   *
   * Real spend only: holds are not counted (budget spec §2.3). The day is read
   * at most once per call and each window once; a run with no pinned owner has
   * no person scope, and its windows are never asked for.
   *
   * Parallel AI calls (spec 2026-10-12 §3.5): `inFlight` is the projected
   * maximum of the OTHER calls in flight, counted before anything was read
   * (zero without a counter): the site's day adds every run's on this runner,
   * a person's window only this run's. Another person's debate is not this
   * person's spend; this person's other debates race as they always have.
   * A billingPlans v4 month does not add them to its spend: it holds them,
   * with this call, to its tolerance (`decideMonthWall`).
   */
  async #assertSharedWall(
    wall: SharedWallInput,
    runId: string,
    projectedMicros: number,
    inFlight: Readonly<{ siteDay: number; person: number }>
  ): Promise<void> {
    const now = this.#clock();
    if (wall.finishBasisPoints !== null && decideSharedWall({
      spentMicros: await this.#store.readDaySpentMicros(costEnvelopeDay(now)) + inFlight.siteDay,
      projectedMicros,
      limitMicros: this.#policy.dailyCeilingMicros,
      finishBasisPoints: wall.finishBasisPoints
    }) === "WOULD_CROSS") {
      throw sharedWallReached("SITE_DAY");
    }
    const ownerRef = await wall.owners.readRunChargeOwnerRef(runId);
    if (ownerRef === null) return;
    for (const window of await wall.persons.read(ownerRef, now, { runId })) {
      // The money rule (owner, 31 Oct): a billingPlans v4 day or week never stops running work; what it uses past
      // the limit is borrowed from the next one (derived by the room code, never stored), so it is not asked here.
      if (window.borrows === true) continue;
      // The month is the wall: real spend below its edge (the limit less the reserve kept inside it), and the most this
      // call and the run's other calls in flight could cost inside the in-flight tolerance, or the debate's planned work
      // pauses (MonthWallReachedError). The calls in flight are not added to the spend: they are counted at their maximum.
      if (window.finishOverflowMicros !== undefined && window.scope === "PERSON_MONTH") {
        if (decideMonthWall({
          spentMicros: await wall.owners.readOwnerSpentMicros(ownerRef, window.periodStart, window.resetsAt, window.funding, window.scope),
          inFlightMicros: inFlight.person,
          projectedMicros,
          limitMicros: window.limitMicros,
          ...(window.keepsReserveMicros === undefined ? {} : { keepsReserveMicros: window.keepsReserveMicros }),
          toleranceMicros: window.finishOverflowMicros
        }) === "WOULD_CROSS") {
          throw new MonthWallReachedError(window.resetsAt);
        }
        continue;
      }
      if (decideSharedWall({
        spentMicros: await wall.owners.readOwnerSpentMicros(ownerRef, window.periodStart, window.resetsAt, window.funding, window.scope)
          + inFlight.person,
        projectedMicros,
        limitMicros: window.limitMicros,
        finishBasisPoints: window.finishBasisPoints,
        ...(window.finishOverflowMicros === undefined ? {} : { finishOverflowMicros: window.finishOverflowMicros })
      }) === "WOULD_CROSS") {
        throw sharedWallReached(window.scope);
      }
    }
  }

  /**
   * THE DAILY GUARD, asked when a NEW run is requested and at no other time.
   *
   * It is deliberately not consulted per call: V-28(2) stops the next run, not
   * the current one, and a mid-run daily refusal would throw away work the
   * application has already paid for.
   */
  async assertDailyEnvelopeAdmitsNewRun(): Promise<void> {
    const now = this.#clock();
    const outcome = await this.#store.admitNewRun({
      day: costEnvelopeDay(now),
      // Verdict story: an admitted run may also write its story, whose spend
      // counts toward the day, so the day reserves both ceilings at once.
      // Task M1: and the answer may go over the per-run ceiling by its
      // overrun, so the day reserves that too (`mostOneRunMaySpendMicros`).
      // Task M7: and the story over its own cap by its overrun.
      reservedMicros: mostOneRunMaySpendMicros(this.#policy),
      now,
      expiresAt: new Date(now.getTime() + this.#reservationTtlMs),
      // ONE definition of the ceiling, passed in rather than restated in SQL.
      decide: (committedMicros) => decideDailyCostEnvelope({
        spentMicrosToday: committedMicros,
        ceilingMicros: this.#policy.dailyCeilingMicros
      }).kind === "WITHIN"
    });
    if (outcome.admitted) return;
    throw dailyCostEnvelopeReached(Object.freeze({
      kind: "REACHED",
      spentMicrosToday: outcome.committedMicros,
      ceilingMicros: this.#policy.dailyCeilingMicros
    }));
  }
}

/**
 * NV-45 — how long after a run's last charge it may still be writing its story (`readWithdrawalSpend`): no story call
 * lasts longer than 900 s (`packages/register/src/story-policy.ts`, the bound's schema maximum), and each is charged as
 * it ends.
 */
const WITHDRAWAL_STORY_SETTLE_SECONDS = 3_600;

/**
 * `ledger.model_spend` (migration 0066), the shipped store.
 *
 * Both totals are SUMS OVER THE ROWS rather than a separate counter column. A
 * counter kept beside the rows is a second source of truth that can drift from
 * them — silently, and in the direction that matters — and the rows are the
 * record an operator reconciles a vendor invoice against. The two indexes the
 * migration creates are what make the sums cheap.
 */
export class PostgresModelSpendStore implements ModelSpendStore {
  /** `beforeStart`: which calls before Start the rule in force reads; the one setting, but for a test of the other. */
  constructor(private readonly pool: Pool, private readonly beforeStart: BeforeStartRule = BEFORE_START_RULE) {}

  async reserveInternalCall(input: Readonly<{ callId: string; runId: string; projectedMicros: number; spendSource: "RUN" | "STORY"; spendPhase: CostEnvelopePhase | null }>): Promise<boolean> {
    const result = await this.pool.query<{ internal: unknown }>("SELECT billing.reserve_internal_provider_call($1::uuid,$2::uuid,$3::bigint,$4::text,$5::text) AS internal",
      [input.callId,input.runId,input.projectedMicros,input.spendSource,input.spendPhase]);
    if (typeof result.rows[0]?.internal !== "boolean") throw new TypedDomainError("INTERNAL_FUNDING_UNAVAILABLE", "Provider funding admission returned no decision");
    return result.rows[0].internal;
  }
  async settleInternalCall(callId: string, entry: ModelSpendEntry): Promise<void> {
    await this.pool.query("SELECT billing.settle_internal_provider_call($1::uuid,$2::uuid,$3::text,$4::text,$5::text,$6::bigint,$7::bigint,$8::bigint,$9::uuid)",
      [callId,entry.runId,entry.spendSource,entry.spendPhase ?? null,entry.providerRef,entry.chargeMicros,entry.inputTokens,entry.outputTokens,entry.attemptId ?? null]);
  }

  /** A written charge's list price and basis, once (`ledger.record_spend_basis`); the database refuses a bad value with SPEND_BASIS_INVALID. */
  async recordSpendBasis(spendId: string, listMicros: number, basis: ChargeBasis): Promise<boolean> {
    const result = await this.pool.query<{ written: unknown }>("SELECT ledger.record_spend_basis($1::uuid,$2::bigint,$3::text) AS written",
      [spendId, listMicros, basis]);
    return result.rows[0]?.written === true;
  }

  async waiveCall(runId: string, attemptId: string): Promise<void> {
    await this.pool.query("SELECT ledger.record_call_waiver($1::uuid, $2::uuid[])", [runId, [attemptId]]);
  }

  /**
   * One charge, by a direct INSERT, which since the security review's 0171 only a login that holds the cross-account
   * marker may make: the runner's, and inside a request the API's system login (main.ts's site X33, the synthesis check).
   */
  async recordSpend(entry: ModelSpendEntry): Promise<void> {
    // P2L Task 19, pre-flight PF-L58 option (a): a language check's site cost has ONE writer, the 0118 function
    // (recordLanguageCheckSpend). This direct INSERT refuses the source before any query.
    if (entry.spendSource === "LANGUAGE_CHECK") {
      throw new TypedDomainError(
        "MODEL_SPEND_LANGUAGE_CHECK_FUNCTION_ONLY",
        "A language check's site cost is written only by ledger.record_language_check_spend"
      );
    }
    if (entry.spendSource === "QUESTION_CHECK") {
      throw new TypedDomainError("MODEL_SPEND_QUESTION_CHECK_FUNCTION_ONLY", "A question check's site cost is written only by ledger.record_question_check_spend");
    }
    if (entry.spendSource === "ASK_CLARIFY") {
      throw new TypedDomainError("MODEL_SPEND_ASK_CLARIFY_FUNCTION_ONLY", "Step 2's small AI is written only by identity.record_ask_clarify_charge");
    }
    if (entry.spendSource === "PRE_START") {
      throw new TypedDomainError("MODEL_SPEND_PRE_START_FUNCTION_ONLY", "The small AIs before Start are written only by identity.record_pre_start_charge");
    }
    const unanswered = entry.spendSource === "RUN_UNANSWERED" || entry.spendSource === "STORY_UNANSWERED";
    if ((entry.spendSource === "RUN" || entry.spendSource === "STORY" || entry.spendSource === "SYNTHESIS_CHECK" || unanswered)
      && entry.runId === null) {
      throw new TypedDomainError("MODEL_SPEND_RUN_REQUIRED", "A run, story or synthesis check charge must name its run");
    }
    // NV-50 (migration 0178): an unanswered attempt's charge names the attempt it pays for. The CHECK
    // `model_spend_unanswered_names_its_attempt` says the same one layer lower.
    if (unanswered && (typeof entry.attemptId !== "string" || entry.attemptId === "")) {
      throw new TypedDomainError("MODEL_SPEND_ATTEMPT_REQUIRED", "An unanswered attempt's charge must name its attempt");
    }
    // Task M1 (migration 0075): only a RUN charge has a phase. The CHECK
    // `model_spend_phase_is_a_run_charge` says the same one layer lower.
    if (entry.spendPhase !== undefined && entry.spendSource !== "RUN") {
      throw new TypedDomainError(
        "MODEL_SPEND_PHASE_NOT_A_RUN_CHARGE",
        "Only a debate run's charge records the phase that spent it"
      );
    }
    await this.pool.query(
      `INSERT INTO ledger.model_spend (
         spend_id, spend_source, run_id, provider_ref,
         charged_on, charge_micros, input_tokens, output_tokens, spend_phase, attempt_id
       ) VALUES ($1,$2,$3,$4,$5::date,$6,$7,$8,$9,$10)`,
      [
        entry.spendId, entry.spendSource, entry.runId, entry.providerRef,
        entry.chargedOn, entry.chargeMicros, entry.inputTokens, entry.outputTokens,
        entry.spendPhase ?? null, entry.attemptId ?? null
      ]
    );
  }

  async readRunSpentMicros(runId: string): Promise<number> {
    const result = await this.pool.query<{ total: string }>(
      // NV-50: a story's unanswered attempts are the story's (readRunStoryUnansweredMicros), never the debate's. 0253: a charge the site
      // took over (0165's call waiver: an earlier copy's call bought again, or a call made again because our passage sweep took its answer)
      // is not counted against the run's own ceiling a second time; the site's day still counts it. The waived attempts are read once
      // per query (a scalar subquery), not once per row: the reader scans the site's whole waiver table.
      `SELECT coalesce(sum(charge_micros),0)::text AS total FROM ledger.model_spend
       WHERE run_id = $1 AND spend_source NOT IN ('STORY', 'STORY_UNANSWERED', 'SYNTHESIS_CHECK')
         AND (attempt_id IS NULL OR NOT (attempt_id = ANY ((SELECT ledger.call_waived_attempts_of_run($1))::uuid[])))`,
      [runId]
    );
    return this.#total(result.rows[0]?.total);
  }

  /** The story's answered calls only: a try that was never answered is read apart, by its runaway guard alone. */
  async readRunStorySpentMicros(runId: string): Promise<number> {
    const result = await this.pool.query<{ total: string }>(
      `SELECT coalesce(sum(charge_micros),0)::text AS total FROM ledger.model_spend
       WHERE run_id = $1 AND spend_source = 'STORY'`,
      [runId]
    );
    return this.#total(result.rows[0]?.total);
  }

  async readRunStoryUnansweredMicros(runId: string): Promise<number> {
    const result = await this.pool.query<{ total: string }>(
      `SELECT coalesce(sum(charge_micros),0)::text AS total FROM ledger.model_spend
       WHERE run_id = $1 AND spend_source = 'STORY_UNANSWERED'
         AND (attempt_id IS NULL OR NOT (attempt_id = ANY ((SELECT ledger.call_waived_attempts_of_run($1))::uuid[])))`,
      [runId]
    );
    return this.#total(result.rows[0]?.total);
  }

  async readRunPathRewriteSpentMicros(runId: string): Promise<number> {
    const result = await this.pool.query<{ total: string }>(
      `SELECT coalesce(sum(charge_micros),0)::text AS total FROM ledger.model_spend
       WHERE run_id = $1 AND spend_source = 'PATH_REWRITE'`,
      [runId]
    );
    return this.#total(result.rows[0]?.total);
  }

  async readRunPathClimbSpentMicros(runId: string): Promise<number> {
    const result = await this.pool.query<{ total: string }>(
      `SELECT coalesce(sum(charge_micros),0)::text AS total FROM ledger.model_spend
       WHERE run_id = $1 AND spend_source = 'PATH_CLIMB'`,
      [runId]
    );
    return this.#total(result.rows[0]?.total);
  }

  async readRunAnswerUpdateSpentMicros(runId: string): Promise<number> {
    const result = await this.pool.query<{ total: string }>(
      `SELECT coalesce(sum(charge_micros),0)::text AS total FROM ledger.model_spend
       WHERE run_id = $1 AND spend_source = 'ANSWER_UPDATE'`,
      [runId]
    );
    return this.#total(result.rows[0]?.total);
  }

  async readRunContributionCheckSpentMicros(runId: string): Promise<number> {
    const result = await this.pool.query<{ total: string }>(
      `SELECT coalesce(sum(charge_micros),0)::text AS total FROM ledger.model_spend
       WHERE run_id = $1 AND spend_source = 'CONTRIBUTION_CHECK'`,
      [runId]
    );
    return this.#total(result.rows[0]?.total);
  }

  /** Reports on one carrier are written one at a time, so what is not yet charged to a writer is the report being written. */
  async readRunPublicReportSpentMicros(runId: string): Promise<number> {
    const result = await this.pool.query<{ total: string }>(
      `SELECT coalesce(sum(charge_micros),0)::text AS total FROM ledger.model_spend AS spend
       WHERE spend.run_id = $1 AND spend.spend_source = 'PUBLIC_REPORT'
         AND spend.recorded_at > coalesce(identity.read_public_report_charged_until($1), '-infinity'::timestamptz)`,
      [runId]
    );
    return this.#total(result.rows[0]?.total);
  }

  async readRunInvestigationReportSpentMicros(runId: string): Promise<number> {
    const result = await this.pool.query<{ total: string }>(
      `SELECT coalesce(sum(spend.charge_micros),0)::text AS total FROM ledger.model_spend AS spend
       WHERE spend.run_id = $1 AND spend.spend_source = 'INVESTIGATION_REPORT'
         AND spend.recorded_at >= coalesce(identity.read_closing_since_of_root($1), 'infinity'::timestamptz)`,
      [runId]
    );
    return this.#total(result.rows[0]?.total);
  }

  async readDaySpentMicros(day: string): Promise<number> {
    return crossAccount("X23", async () => {
      const result = await this.pool.query<{ total: string }>(
        "SELECT coalesce(sum(charge_micros),0)::text AS total FROM ledger.model_spend WHERE charged_on = $1::date",
        [day]
      );
      return this.#total(result.rows[0]?.total);
    });
  }

  /**
   * Budget spec §2.6 — THE HOLD a started run carries: the estimate, written once
   * in the locked transaction that started it (the ask's START or the waker's).
   * The caller then queues the run's first job on the SAME transaction
   * (`WorkItemRepository.enqueueOn`), so the hold and its job commit together:
   * a committed hold always has its job, and a READY job always has its hold.
   * Nothing ever releases it. The transaction is a login's that holds the
   * cross-account marker (the room's decision pool, the API's system login): since
   * 0171 no request login may write a hold.
   */
  async openHold(
    client: Pick<PoolClient, "query">,
    input: Readonly<{ runId: string; heldMicros: number }>
  ): Promise<void> {
    if (typeof input?.runId !== "string" || input.runId.trim() === "") {
      throw new TypeError("MODEL_SPEND_HOLD_RUN_REQUIRED");
    }
    if (!Number.isSafeInteger(input.heldMicros) || input.heldMicros < 1) {
      throw new TypeError("MODEL_SPEND_HOLD_INVALID");
    }
    await client.query(
      `INSERT INTO ledger.model_spend_hold (hold_id, run_id, held_micros, opened_at)
       VALUES (gen_random_uuid(), $1, $2, clock_timestamp())`,
      [input.runId, input.heldMicros]
    );
  }

  /**
   * The expected figure a run was asked with, written once on the transaction that writes its hold or its place in line (0243's
   * `ledger.record_run_expected_figure`, the room's decision login): its typical, low and high members, its basis and how many runs
   * it was measured from, and the shares the person was shown (null: none was shown). A second write for one run is refused.
   */
  async recordExpectedFigure(client: Pick<PoolClient, "query">, input: Readonly<{ runId: string; figure: ExpectedFigure;
    share: Readonly<{ monthPermille: number; monthLowPermille: number; monthHighPermille: number;
      day: Readonly<{ permille: number; lowPermille: number; highPermille: number }> | null }> | null }>): Promise<void> {
    if (typeof input?.runId !== "string" || input.runId.trim() === "") throw new TypeError("MODEL_SPEND_EXPECTED_RUN_REQUIRED");
    const { figure, share } = input;
    await client.query(
      `SELECT ledger.record_run_expected_figure($1::uuid, $2::bigint, $3::bigint, $4::bigint, $5::text, $6::integer, $7::integer,
         $8::integer, $9::integer, $10::integer, $11::integer, $12::integer)`,
      [input.runId, figure.typicalMicros, figure.lowMicros, figure.highMicros, figure.basis, figure.measuredRuns,
        share?.monthPermille ?? null, share?.monthLowPermille ?? null, share?.monthHighPermille ?? null,
        share?.day?.permille ?? null, share?.day?.lowPermille ?? null, share?.day?.highPermille ?? null]
    );
  }

  /**
   * What the person was shown before their own debate or dig started (0243's `ledger.read_own_run_expected`, inside their own request):
   * the basis and the month's typical, low and high shares in tenths of a percent. Null for anyone else's debate, a debate shown
   * nothing (an internal grant's) and one asked before the figure was stored. Never an amount.
   */
  async readOwnRunExpected(ownerRef: string, runId: string): Promise<Readonly<{ basis: "MEASURED" | "FIRST"; month_permille: number;
    month_low_permille: number; month_high_permille: number }> | null> {
    const result = await this.pool.query<{ shown: Record<string, unknown> | null }>(
      "SELECT ledger.read_own_run_expected($1::uuid, $2::uuid) AS shown", [ownerRef, runId]);
    const shown = result.rows[0]?.shown ?? null;
    if (shown === null) return null;
    const permille = (value: unknown): number => {
      if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > 1000) throw new TypeError("MODEL_SPEND_EXPECTED_UNREPRESENTABLE");
      return value;
    };
    if (shown.basis !== "MEASURED" && shown.basis !== "FIRST") throw new TypeError("MODEL_SPEND_EXPECTED_UNREPRESENTABLE");
    return Object.freeze({ basis: shown.basis, month_permille: permille(shown.month_permille),
      month_low_permille: permille(shown.month_low_permille), month_high_permille: permille(shown.month_high_permille) });
  }

  /** A waiting run's stored high member (0243's `ledger.read_run_expected_high`), the room its start holds; null without a row. */
  async readExpectedHighMicros(client: Pick<PoolClient, "query">, runId: string): Promise<number | null> {
    const result = await client.query<{ high: string | null }>("SELECT ledger.read_run_expected_high($1::uuid)::text AS high", [runId]);
    const high = result.rows[0]?.high ?? null;
    if (high === null) return null;
    const value = Number(high);
    if (!Number.isSafeInteger(value) || value < 1) throw new TypeError("MODEL_SPEND_EXPECTED_UNREPRESENTABLE");
    return value;
  }

  /**
   * Budget spec §2.2/§2.6 — THE COUNTED HOLDS ON THE SITE'S DAY: for every run that
   * still has a READY or CLAIMED job and whose hold was opened no later than that
   * UTC day, the part of its hold it has not yet spent (RUN + STORY, and NV-50's
   * RUN_UNANSWERED + STORY_UNANSWERED, which the site's day already counts as spend),
   * never less than zero. Read from the live jobs outward (`work_item_live_run_idx`).
   * Row-level security S01 (X23, with `readDaySpentMicros`): every account's holds, so inside a request (the room's
   * measure, NV-47's language-check room) it reads on the pool's cross-account target, not the asker's rows only.
   * Every account's (X23, as `readDaySpentMicros`): inside a request the request
   * login's row rule would count the requester's own holds alone (0171).
   * A debate paused at its person's month limit keeps nothing of the day: it spends nothing until its person continues it, which may be
   * weeks away. Its hold is the same one row, so it counts again, once, from the moment it goes on.
   */
  async readSiteCountedHoldsMicros(day: string): Promise<number> {
    return crossAccount("X23", async () => {
      const result = await this.pool.query<{ total: string }>(
        `SELECT coalesce(sum(greatest(0, hold.held_micros - coalesce(spent.total, 0))), 0)::text AS total
         FROM (
           SELECT DISTINCT work.run_id FROM core.work_item AS work
           WHERE work.run_id IS NOT NULL AND work.state IN ('READY','CLAIMED')
             AND NOT identity.run_work_is_parked(work.run_id, work.state, work.claim_deadline)
         ) AS live
         JOIN ledger.model_spend_hold AS hold ON hold.run_id = live.run_id
         LEFT JOIN LATERAL (
           SELECT sum(spend.charge_micros) AS total FROM ledger.model_spend AS spend
           WHERE spend.run_id = hold.run_id AND spend.spend_source IN ('RUN','STORY','RUN_UNANSWERED','STORY_UNANSWERED')
         ) AS spent ON true
         WHERE hold.opened_at < (($1::date + 1)::timestamp AT TIME ZONE 'UTC')`,
        [day]
      );
      return this.#total(result.rows[0]?.total);
    });
  }

  /**
   * NV-43 (security audit run 3) — WHAT ONE OWNER'S DEBATES HAVE SPENT ON A UTC DAY, billing on or off: the RUN and
   * STORY charges dated `day` of every run whose owner is `ownerRef` as core.run_waiting_v reads it (the run's latest
   * core.run_ownership_event, else an `owner:<uuid>` asker id, compared as text so no stored value is cast). Not
   * through billing.run_charge_scope, which is written only while billing is on. Waived runs count, as they do in the
   * site's day; a language check has no run and is not here. Only RUN and STORY (DB-RULES 8: unanswered sources never
   * count toward a person). Today's rows grouped by run (`model_spend_day_idx`), one ownership probe per run. Calls the site took over
   * (0165's call waiver: a Continue's, and a late story's or report's repeats, 0242) are counted here too.
   */
  async readOwnerDaySpentMicros(ownerRef: string, day: string): Promise<number> {
    const result = await this.pool.query<{ total: string }>(
      `WITH today AS (
         SELECT spend.run_id, sum(spend.charge_micros) AS total
         FROM ledger.model_spend AS spend
         WHERE spend.charged_on = $2::date AND spend.spend_source IN ('RUN','STORY')
         GROUP BY spend.run_id
       )
       SELECT coalesce(sum(today.total), 0)::text AS total
       FROM today
       JOIN core.run AS run ON run.run_id = today.run_id
       LEFT JOIN LATERAL (
         SELECT event.owner_ref FROM core.run_ownership_event AS event
         WHERE event.run_id = today.run_id ORDER BY event.at_seq DESC LIMIT 1
       ) AS latest ON true
       WHERE latest.owner_ref = $1::uuid
          OR (latest.owner_ref IS NULL AND run.asker_id = 'owner:' || $1::uuid::text)`,
      [ownerRef, day]
    );
    return this.#total(result.rows[0]?.total);
  }

  /**
   * NV-43 (security audit run 3) — ONE OWNER'S LIVE HOLDS, billing on or off: for every run of `ownerRef` (the owner
   * rule of `readOwnerDaySpentMicros`) that still has a READY or CLAIMED job, the part of its hold it has not yet spent
   * (RUN + STORY), never less than zero. Waived runs count, as in the site's holds. Unlike `readSiteCountedHoldsMicros`
   * it has no `opened_at` bound: the room measures at its own `now`, when every live hold was opened before the end of
   * that day, so the two read the same holds (the bound only matters for a day other than today's).
   */
  async readOwnerLiveHoldsMicros(ownerRef: string): Promise<number> {
    const result = await this.pool.query<{ total: string }>(
      `SELECT coalesce(sum(greatest(0, hold.held_micros - coalesce(spent.total, 0))), 0)::text AS total
       FROM (
         SELECT DISTINCT work.run_id FROM core.work_item AS work
         WHERE work.run_id IS NOT NULL AND work.state IN ('READY','CLAIMED')
       ) AS live
       JOIN ledger.model_spend_hold AS hold ON hold.run_id = live.run_id
       JOIN core.run AS run ON run.run_id = hold.run_id
       LEFT JOIN LATERAL (
         SELECT event.owner_ref FROM core.run_ownership_event AS event
         WHERE event.run_id = hold.run_id ORDER BY event.at_seq DESC LIMIT 1
       ) AS latest ON true
       LEFT JOIN LATERAL (
         SELECT sum(spend.charge_micros) AS total FROM ledger.model_spend AS spend
         WHERE spend.run_id = hold.run_id AND spend.spend_source IN ('RUN','STORY')
       ) AS spent ON true
       WHERE latest.owner_ref = $1::uuid
          OR (latest.owner_ref IS NULL AND run.asker_id = 'owner:' || $1::uuid::text)`,
      [ownerRef]
    );
    return this.#total(result.rows[0]?.total);
  }

  /**
   * Paid-plans spec §2.4.2 (B6) — WHAT ONE PERSON HAS SPENT IN A WINDOW: the RUN
   * and STORY charges of the runs `billing.run_charge_scope` pins to them whose
   * `recorded_at` falls in `[from, to)`. One indexed query per window.
   * Side-by-side spec §9, C10 (0123 §7): a run with a spend waiver (set aside
   * because of an upload) counts for neither branch; the INTERNAL branch's SQL
   * reader excludes it itself. The site's day (`readDaySpentMicros`) still does.
   */
  async readOwnerSpentMicros(ownerRef: string, from: Date, to: Date, funding?: FundingBasis, scope?: SpendScope): Promise<number> {
    if (funding?.kind === "INTERNAL") {
      const result = await this.pool.query<{ total: string }>(
        // Decision 13: a report a funded person wrote on someone else's public debate has no grant to name (0140), so it counts here, in their own windows.
        `SELECT (billing.read_internal_grant_spent($1::uuid,$4::uuid,$5::uuid,$2::timestamptz,$3::timestamptz,$6::boolean)
           - ${beforeStartGivenBackSql(this.beforeStart, { owner: "$1::uuid", grant: "$4::uuid", event: "$5::uuid", from: "$2::timestamptz", to: "$3::timestamptz", whole: "$6::boolean" })}
           + identity.read_public_report_spent_by_funding($1::uuid,$2::timestamptz,$3::timestamptz,true))::text AS total`,
        [ownerRef,from,to,funding.grantId,funding.grantEventId,scope === "PERSON_GRANT"]);
      return this.#total(result.rows[0]?.total);
    }
    // Most runs have no synthesis check. CASE keeps the definer lookup off their spend path.
    // Plus the small calls before Start, which have no run of their own, less what is given back of them (./before-start-rule.ts).
    const result = await this.pool.query<{ total: string }>(
      `SELECT ((SELECT coalesce(sum(spend.charge_micros),0) ${PostgresModelSpendStore.#ownerSpendFrom(this.beforeStart)})
         + ${beforeStartSpentSql(this.beforeStart, "$1::uuid", "$2::timestamptz", "$3::timestamptz")}
         + identity.read_public_report_spent_by_funding($1::uuid, $2::timestamptz, $3::timestamptz, false))::text AS total`,
      [ownerRef, from, to]
    );
    return this.#total(result.rows[0]?.total);
  }

  /**
   * Paid-plans spec §2.4.2 (B6), with the money rule's PATH_REWRITE (W3-2): the FROM and WHERE of one person's
   * subscription spend in [$2, $3): the RUN, STORY and PATH_REWRITE charges of the runs `billing.run_charge_scope` pins to
   * owner $1 on a subscription, admitted before $3, a premium run removed by its synthesis check excepted, no waiver
   * (side-by-side C10), nor a call the site took over (V4 start step, Task 57f: an earlier copy's charge for a call a continued debate had to
   * buy again, 0165's call waiver, read through its one definer). `readOwnerSpentMicros` and the money rule's two batch readers below share it. 0123's
   * `billing.read_internal_grant_spent` (the internal branch) counts the same kinds since the drained step 0140. Task 57j (0168): a waived
   * debate's charge is left out only when recorded before its bound (`ledger.spend_waived_until`): what ran before a set-aside is the site's,
   * what a Continue of it buys is the person's, as 0168's SQL readers read it. 0292: once that debate finishes, what was left out counts too, at
   * the time of the finish (`countedAgainSql`), so each charge is in one window: `counts_at` is the time it counts at.
   */
  static #ownerSpendFrom(rule: BeforeStartRule): string {
    const columns = "own.spend_id, own.run_id, own.attempt_id, own.spend_source, own.charge_micros";
    const again = countedAgainSql(rule, "$1::uuid", "$2::timestamptz", "$3::timestamptz");
    // Written before the statement it goes into, not inside it: the check that every statement names its account reads whole strings.
    const atTheFinish = again === null ? "" : `
         UNION ALL
         SELECT ${columns}, again.finished_at FROM ${again} AS again
         JOIN ledger.model_spend AS own ON own.run_id = again.run_id AND own.recorded_at < again.counts_before
         WHERE again.run_id = scope.run_id`;
    return `FROM billing.run_charge_scope AS scope
       JOIN LATERAL (
         SELECT ${columns}, own.recorded_at AS counts_at FROM ledger.model_spend AS own
         WHERE own.run_id = scope.run_id AND own.recorded_at >= $2 AND own.recorded_at < $3
           AND NOT EXISTS (SELECT 1 FROM ledger.model_spend_waiver AS waiver WHERE waiver.run_id = own.run_id
             AND own.recorded_at < ledger.spend_waived_until(own.run_id))${atTheFinish}
       ) AS spend ON true
       WHERE scope.owner_ref = $1::uuid AND scope.funding_kind='SUBSCRIPTION'
         AND NOT EXISTS (
           SELECT 1 FROM core.run AS run
           WHERE run.run_id = scope.run_id AND run.plan_tier = 'premium'
             AND CASE WHEN EXISTS (
               SELECT 1 FROM serve.synthesis_check_result AS checked
               WHERE checked.run_id = run.run_id
             ) THEN serve.run_removed_by_synthesis_check(run.run_id) ELSE false END
         )
         AND scope.admitted_at < $3
         AND spend.spend_source IN (${OWNER_SPEND_SOURCES_SQL})
         AND NOT EXISTS (SELECT 1 FROM unnest(ledger.call_waived_attempts($1::uuid)) AS waived(attempt_id) WHERE waived.attempt_id = spend.attempt_id)`;
  }

  /**
   * The money rule (owner, 31 Oct): the person's spend in each of several windows of one month, in ONE query, for the
   * borrow chain (`deriveBorrows`). Exactly `readOwnerSpentMicros` per window (the same rows: RUN, STORY and
   * PATH_REWRITE of the runs pinned to the owner on a subscription, recorded in [from, to), no waiver), in the order
   * given. An internal grant has no borrowing windows; its ranges are read one by one through its own reader.
   */
  async readOwnerSpentInRangesMicros(ownerRef: string, ranges: ReadonlyArray<Readonly<{ from: Date; to: Date }>>,
    funding?: FundingBasis): Promise<readonly number[]> {
    if (funding?.kind === "INTERNAL" || ranges.length === 0) {
      const totals: number[] = [];
      for (const range of ranges) totals.push(await this.readOwnerSpentMicros(ownerRef, range.from, range.to, funding));
      return Object.freeze(totals);
    }
    const result = await this.pool.query<{ ordinal: string; total: string }>(
      `SELECT window_range.ordinal::text AS ordinal, ((
         SELECT coalesce(sum(spend.charge_micros),0)
         ${PostgresModelSpendStore.#ownerSpendFrom(this.beforeStart).replaceAll("$2", "window_range.from_at").replaceAll("$3", "window_range.to_at")}
       ) + ${beforeStartSpentSql(this.beforeStart, "$1::uuid", "window_range.from_at", "window_range.to_at")}
         + identity.read_public_report_spent_by_funding($1::uuid, window_range.from_at, window_range.to_at, false))::text AS total
       FROM unnest($2::timestamptz[], $3::timestamptz[]) WITH ORDINALITY AS window_range(from_at, to_at, ordinal)
       ORDER BY window_range.ordinal`,
      [ownerRef, ranges.map((range) => range.from), ranges.map((range) => range.to)]
    );
    if (result.rows.length !== ranges.length) throw new TypeError("MODEL_SPEND_RANGES_INCONSISTENT");
    return Object.freeze(result.rows.map((row) => this.#total(row.total)));
  }

  /**
   * The money rule's notice: the person's charges in [from, to), oldest first (the time each counts at, then id), with the run
   * each belongs to, so the part past a window's limit can be named by the runs that spent it. The same rows as
   * `readOwnerSpentMicros`, less step 2's small AI, which has no run to name; a subscription's only (an internal grant never borrows).
   */
  /**
   * What ONE debate or dig took from its owner's quota, for the share its page shows: the charges `readOwnerSpentMicros`
   * counts (the same kinds, subscription runs only, waivers left out), of this run alone and at any time, with the plan
   * the run was admitted on. `null` when the run is not this owner's subscription run (another person's, an internal
   * grant's, or no run at all).
   */
  async readOwnerRunCharge(ownerRef: string, runId: string): Promise<Readonly<{ planId: string; chargeMicros: number }> | null> {
    const result = await this.pool.query<{ plan_id: string | null; total: string }>(
      `SELECT pinned.plan_id,
         (SELECT coalesce(sum(spend.charge_micros),0) ${PostgresModelSpendStore.#ownerSpendFrom(this.beforeStart)} AND spend.run_id = $4::uuid)::text AS total
       FROM billing.run_charge_scope AS pinned
       WHERE pinned.run_id = $4::uuid AND pinned.owner_ref = $1::uuid AND pinned.funding_kind = 'SUBSCRIPTION'`,
      [ownerRef, "-infinity", "infinity", runId]
    );
    const row = result.rows[0];
    if (row === undefined || typeof row.plan_id !== "string") return null;
    return Object.freeze({ planId: row.plan_id, chargeMicros: this.#total(row.total) });
  }

  /**
   * 0250: what ONE dig's checks of its public texts took from its owner's quota (spend source CONTRIBUTION_CHECK only), by the rules of
   * `readOwnerRunCharge`; null when the run is not the owner's on a subscription.
   */
  async readOwnerRunCheckCharge(ownerRef: string, runId: string): Promise<Readonly<{ planId: string; chargeMicros: number; rewriteMicros: number; checkCalls: number }> | null> {
    const result = await this.pool.query<{ plan_id: string | null; total: string; rewrites: string; calls: string }>(
      `SELECT pinned.plan_id,
         (SELECT coalesce(sum(spend.charge_micros),0) ${PostgresModelSpendStore.#ownerSpendFrom(this.beforeStart)} AND spend.run_id = $4::uuid
           AND spend.spend_source = 'CONTRIBUTION_CHECK')::text AS total,
         (SELECT coalesce(sum(spend.charge_micros),0) ${PostgresModelSpendStore.#ownerSpendFrom(this.beforeStart)} AND spend.run_id = $4::uuid
           AND spend.spend_source = 'PATH_CLIMB')::text AS rewrites,
         (SELECT count(*) ${PostgresModelSpendStore.#ownerSpendFrom(this.beforeStart)} AND spend.run_id = $4::uuid
           AND spend.spend_source = 'CONTRIBUTION_CHECK')::text AS calls
       FROM billing.run_charge_scope AS pinned
       WHERE pinned.run_id = $4::uuid AND pinned.owner_ref = $1::uuid AND pinned.funding_kind = 'SUBSCRIPTION'`,
      [ownerRef, "-infinity", "infinity", runId]
    );
    const row = result.rows[0];
    if (row === undefined || typeof row.plan_id !== "string") return null;
    return Object.freeze({ planId: row.plan_id, chargeMicros: this.#total(row.total), rewriteMicros: this.#total(row.rewrites), checkCalls: this.#total(row.calls) });
  }

  /**
   * What ONE debate or dig's OWN WORK took from its owner's quota: `readOwnerRunCharge`'s charges by the same rules (the run pinned to
   * this owner's subscription, waivers left out), of the sources a run's own work is charged under (`TYPICAL_RUN_SPEND_SOURCES`: its
   * debate, its story and what follows a dig on it), so never a report charged on the run. The scope the expected figure predicts.
   */
  async readOwnerRunOwnWork(ownerRef: string, runId: string): Promise<Readonly<{ planId: string; chargeMicros: number }> | null> {
    const result = await this.pool.query<{ plan_id: string | null; total: string }>(
      `SELECT pinned.plan_id,
         (SELECT coalesce(sum(spend.charge_micros),0) ${ownWorkSpendFrom(PostgresModelSpendStore.#ownerSpendFrom(this.beforeStart))} AND spend.run_id = $4::uuid)::text AS total
       FROM billing.run_charge_scope AS pinned
       WHERE pinned.run_id = $4::uuid AND pinned.owner_ref = $1::uuid AND pinned.funding_kind = 'SUBSCRIPTION'`,
      [ownerRef, "-infinity", "infinity", runId]
    );
    const row = result.rows[0];
    if (row === undefined || typeof row.plan_id !== "string") return null;
    return Object.freeze({ planId: row.plan_id, chargeMicros: this.#total(row.total) });
  }

  async readOwnerChargesMicros(ownerRef: string, from: Date, to: Date): Promise<ReadonlyArray<Readonly<{
    runId: string; chargeMicros: number }>>> {
    const result = await this.pool.query<{ run_id: string; charge: string }>(
      `SELECT spend.run_id::text AS run_id, spend.charge_micros::text AS charge ${PostgresModelSpendStore.#ownerSpendFrom(this.beforeStart)}
       ORDER BY spend.counts_at, spend.spend_id`,
      [ownerRef, from, to]
    );
    return Object.freeze(result.rows.map((row) => Object.freeze({ runId: row.run_id, chargeMicros: this.#total(row.charge) })));
  }

  /**
   * Paid-plans spec §2.4.2 (B6) — ONE PERSON'S COUNTED HOLDS: the unspent part
   * of each hold whose run is pinned to them and still has a READY or CLAIMED job.
   */
  async readOwnerCountedHoldsMicros(ownerRef: string, funding?: FundingBasis): Promise<number> {
    if (funding?.kind === "INTERNAL") {
      const result = await this.pool.query<{total:string}>("SELECT billing.read_internal_grant_commitments($1::uuid,$2::uuid,$3::uuid,NULL::uuid)::text AS total",
        [ownerRef,funding.grantId,funding.grantEventId]);
      return this.#total(result.rows[0]?.total);
    }
    const result = await this.pool.query<{ total: string }>(
      `SELECT coalesce(sum(greatest(0, hold.held_micros - coalesce(spent.total, 0))), 0)::text AS total
       FROM billing.run_charge_scope AS scope
       JOIN ledger.model_spend_hold AS hold ON hold.run_id = scope.run_id
       LEFT JOIN LATERAL (
         SELECT sum(spend.charge_micros) AS total FROM ledger.model_spend AS spend
         WHERE spend.run_id = hold.run_id AND spend.spend_source IN ('RUN','STORY')
       ) AS spent ON true
       WHERE scope.owner_ref = $1::uuid AND scope.funding_kind='SUBSCRIPTION'
         AND NOT EXISTS (
           SELECT 1 FROM core.run AS run
           WHERE run.run_id = scope.run_id AND run.plan_tier = 'premium'
             AND CASE WHEN EXISTS (
               SELECT 1 FROM serve.synthesis_check_result AS checked
               WHERE checked.run_id = run.run_id
             ) THEN serve.run_removed_by_synthesis_check(run.run_id) ELSE false END
         )
         AND EXISTS (
           SELECT 1 FROM core.work_item AS work
           WHERE work.run_id = hold.run_id AND work.state IN ('READY','CLAIMED')
         )`,
      [ownerRef]
    );
    return this.#total(result.rows[0]?.total);
  }

  /**
   * NV-45 — A WITHDRAWAL'S CREDIT USED, read in one statement: the RUN and STORY charges of the owner's SUBSCRIPTION
   * runs admitted before `withdrewAt` whose ATTEMPT WAS SENT in [from, withdrewAt) (the attempt's prompt row, written
   * just before the send; a charge with no attempt or no prompt is dated by its own row), and how many of those runs
   * may still be sending: held by a live runner (a CLAIMED job whose claim has not lapsed), or possibly writing their
   * story (a hold, no story row yet, and a charge in the last hour). Only runs admitted in the day before `withdrewAt`
   * are tested for that: no debate still sends a day after it started, and one that did would only be under-deducted,
   * in the person's favour. Waived runs (set aside because of an upload) count for neither. Like `readOwnerSpentMicros`, this includes runs pinned while on Free and runs admitted before
   * the period: both sides read the same set on purpose. So, as there (synthesis-flag S01), a premium debate the
   * synthesis check removed counts for neither: it leaves the owner's windows, and so the withdrawal's credit used.
   *
   * The credit used counts what `readOwnerSpentMicros` counts in a person's window, so a withdrawal deducts every charge
   * the person's windows count: the spend kinds of `#ownerSpendFrom` (a dig's rewrites, a report, an answer update, a
   * contribution check besides RUN and STORY), a waived debate's charge only when recorded at or after its waiver's
   * bound or, once the debate finished, at the time of the finish, no call the site took over, and the small calls before Start less what is given back of them, and a report on someone
   * else's public debate, each read by its own definer over [from, withdrewAt). Only the dating of the run charges is
   * this reader's own (by when the attempt was sent). The live-debate count keeps the rule above: a waived run is not
   * waited for.
   */
  async readWithdrawalSpend(
    ownerRef: string, from: Date, withdrewAt: Date
  ): Promise<Readonly<{ spentMicros: number; liveRuns: number }>> {
    const again = countedAgainSql(this.beforeStart, "$1::uuid", "$2::timestamptz", "$3::timestamptz");
    const atTheFinish = again === null ? "" : `
          + (SELECT coalesce(sum(spend.charge_micros), 0)
          FROM ${again} AS again
          JOIN scoped ON scoped.run_id = again.run_id
          JOIN ledger.model_spend AS spend ON spend.run_id = again.run_id AND spend.recorded_at < again.counts_before
          WHERE spend.spend_source IN (${OWNER_SPEND_SOURCES_SQL})
            AND NOT EXISTS (SELECT 1 FROM unnest(ledger.call_waived_attempts($1::uuid)) AS waived(attempt_id) WHERE waived.attempt_id = spend.attempt_id))`;
    const result = await this.pool.query<{ spent: string; live_runs: number }>(
      `WITH scoped AS (
         SELECT scope.run_id, scope.admitted_at
         FROM billing.run_charge_scope AS scope
         WHERE scope.owner_ref = $1::uuid AND scope.funding_kind='SUBSCRIPTION' AND scope.admitted_at < $3
           AND NOT EXISTS (
             SELECT 1 FROM core.run AS run
             WHERE run.run_id = scope.run_id AND run.plan_tier = 'premium'
               AND CASE WHEN EXISTS (
                 SELECT 1 FROM serve.synthesis_check_result AS checked
                 WHERE checked.run_id = run.run_id
               ) THEN serve.run_removed_by_synthesis_check(run.run_id) ELSE false END
           )
       ), runs AS (
         SELECT scoped.run_id, scoped.admitted_at FROM scoped
         WHERE NOT EXISTS (SELECT 1 FROM ledger.model_spend_waiver AS waiver WHERE waiver.run_id = scoped.run_id)
       )
       SELECT
         ((SELECT coalesce(sum(spend.charge_micros), 0)
          FROM scoped
          JOIN ledger.model_spend AS spend ON spend.run_id = scoped.run_id
          LEFT JOIN ledger.call_prompt AS prompt
            ON prompt.attempt_id = spend.attempt_id AND prompt.run_id = spend.run_id
          WHERE spend.spend_source IN (${OWNER_SPEND_SOURCES_SQL})
            AND spend.recorded_at >= $2
            AND coalesce(prompt.recorded_at, spend.recorded_at) >= $2
            AND coalesce(prompt.recorded_at, spend.recorded_at) < $3
            AND NOT EXISTS (SELECT 1 FROM ledger.model_spend_waiver AS waiver WHERE waiver.run_id = spend.run_id
              AND spend.recorded_at < ledger.spend_waived_until(spend.run_id))
            AND NOT EXISTS (SELECT 1 FROM unnest(ledger.call_waived_attempts($1::uuid)) AS waived(attempt_id) WHERE waived.attempt_id = spend.attempt_id))${atTheFinish}
          + ${beforeStartSpentSql(this.beforeStart, "$1::uuid", "$2::timestamptz", "$3::timestamptz")}
          + identity.read_public_report_spent_by_funding($1::uuid, $2::timestamptz, $3::timestamptz, false))::text AS spent,
         (SELECT count(*)
          FROM runs
          WHERE runs.admitted_at > $3::timestamptz - interval '1 day'
            AND (EXISTS (SELECT 1 FROM core.work_item AS work
                         WHERE work.run_id = runs.run_id AND work.state = 'CLAIMED'
                           AND work.claim_deadline > clock_timestamp())
              OR (EXISTS (SELECT 1 FROM ledger.model_spend_hold AS hold WHERE hold.run_id = runs.run_id)
                  AND NOT EXISTS (SELECT 1 FROM serve.answer_story AS story WHERE story.run_id = runs.run_id)
                  AND (SELECT max(spend.recorded_at) FROM ledger.model_spend AS spend WHERE spend.run_id = runs.run_id)
                      > clock_timestamp() - make_interval(secs => $4))))::int AS live_runs`,
      [ownerRef, from, withdrewAt, WITHDRAWAL_STORY_SETTLE_SECONDS]
    );
    const row = result.rows[0];
    const liveRuns = row?.live_runs;
    if (typeof liveRuns !== "number" || !Number.isSafeInteger(liveRuns) || liveRuns < 0) {
      throw new TypedDomainError("MODEL_SPEND_TOTAL_UNREPRESENTABLE", "The withdrawal's live debates cannot be counted");
    }
    return Object.freeze({ spentMicros: this.#total(row?.spent), liveRuns });
  }

  /**
   * B9 — the run's owner as billing pinned it at admission
   * (`billing.run_charge_scope`, migration 0084, task B5), or null. With
   * `billing.person_windows_v` (read through `EntitlementRepository.readOnlyPort()`
   * by `BillingPersonAllowanceSource`) this is everything the runner reads of
   * billing's schema (amendment A20); 0084 grants the runner's role SELECT on
   * both (ruling R-12). `run_id` is the table's primary key: one index probe
   * per call.
   */
  async readRunChargeOwnerRef(runId: string): Promise<string | null> {
    const result = await this.pool.query<{ owner_ref: string }>(
      "SELECT owner_ref::text AS owner_ref FROM billing.run_charge_scope WHERE run_id = $1::uuid",
      [runId]
    );
    return result.rows[0]?.owner_ref ?? null;
  }

  /**
   * I1 — the read, the decision and the reservation as ONE serialised operation.
   *
   * `pg_advisory_xact_lock` keyed on the day makes concurrent admissions queue
   * instead of racing, and the lock is released by the commit or the rollback,
   * so a failure here cannot leave the day locked. Expired reservations are not
   * deleted — nothing in this schema deletes — they simply stop counting, which
   * is what makes a run that dies at birth unable to wedge the day shut.
   */
  async admitNewRun(input: Readonly<{
    day: string;
    reservedMicros: number;
    now: Date;
    expiresAt: Date;
    decide: (committedMicros: number) => boolean;
  }>): Promise<Readonly<{ admitted: boolean; committedMicros: number }>> {
    return crossAccount("X23", async () => {
      const client = await this.pool.connect();
      try {
        await client.query("BEGIN");
        /**
         * A stable 64-bit key for this UTC day: two API processes admitting on the
         * same day take the same lock, and different days never contend.
         *
         * The SINGLE-key `bigint` form, over `hashtextextended(<text>, 0)` — the
         * shape `migrations/0040_account_erasure.sql` uses a dozen times.
         * PostgreSQL's two-key overload is `(integer, integer)` and `hashtext`
         * returns integer, so a two-key call built from bigints resolves to NO
         * function and raises 42883 on every ask. `tests/architecture/
         * v28-advisory-lock-shape.test.ts` pins this text, because the engine is
         * down here and nothing can execute it.
         */
        await client.query(
          "SELECT pg_advisory_xact_lock("
          + "pg_catalog.hashtextextended('debateai.cost_envelope.day:' || $1, 0))",
          [input.day]
        );
        const committed = await client.query<{ total: string }>(
          `SELECT (
             coalesce((SELECT sum(charge_micros) FROM ledger.model_spend WHERE charged_on = $1::date), 0)
             + coalesce((SELECT sum(reserved_micros) FROM ledger.model_spend_reservation
                          WHERE reserved_on = $1::date AND expires_at > $2), 0)
           )::text AS total`,
          [input.day, input.now]
        );
        const committedMicros = this.#total(committed.rows[0]?.total);
        const admitted = input.decide(committedMicros);
        if (admitted) {
          await client.query(
            `INSERT INTO ledger.model_spend_reservation
               (reservation_id, reserved_on, reserved_micros, opened_at, expires_at)
             VALUES (gen_random_uuid(), $1::date, $2, $3, $4)`,
            [input.day, input.reservedMicros, input.now, input.expiresAt]
          );
        }
        await client.query("COMMIT");
        return Object.freeze({ admitted, committedMicros });
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    });
  }

  /**
   * `sum(bigint)` comes back as `numeric`, read as TEXT and narrowed here so an
   * accumulated total that has outgrown a double refuses loudly instead of
   * quietly rounding a ceiling in the deployment's favour.
   */
  #total(text: string | undefined): number {
    const total = Number(text ?? "0");
    if (!Number.isSafeInteger(total) || total < 0) {
      throw new TypedDomainError(
        "MODEL_SPEND_TOTAL_UNREPRESENTABLE",
        "The accumulated model spend cannot be represented exactly"
      );
    }
    return total;
  }
}
