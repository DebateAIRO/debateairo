/**
 * THE TRIAL OF THE TWO AI CHECKS ON THE SITE, through the Anthropic gate.
 *
 * Plain words: two AI checks judge a rule that no real AI has judged before: the publication check refuses a private
 * person's details ("PERSONAL"), and the question check names the subject PERSONAL_DETAILS for an ask whose text will be
 * public, with an optional rewritten wording. This trial asks the real judge, on the site, the made-up cases of the two
 * development trials (acceptance/fixtures/hs-s02-cases.json's personal block, and
 * acceptance/question-check-personal-details-cases.ts), and prints a table a person can read, then a short verdict.
 *
 * Same judge, same route: the judges are built here as apps/api/src/main.ts builds them on a site with the preview gate:
 * the guarded fetch from the env's gate part (apps/api/src/preview-gate-fetches.ts), the content checks' route and the
 * publication judge's gate transport (publication-check/gate-transport.ts), and the question check composed by the API's
 * own composeQuestionCheck. So the prompt text, the frame, the model and its effort, the deadline and the gate are the
 * site's. The publication check gets a sweep's time limit (D plus the gate's slot wait) and sends one call at a time, as
 * the sweeps that publish a finished Free debate do. One difference, on purpose: both checks here use the guarded fetch
 * whose gate ports half-close when the caller gives up (the API gives the question check the other one). The question
 * check's transport never hands its time limit to the fetch (question-language/transport.ts, letGoOnAbort), so its bytes
 * and its behaviour are the same either way; the half-closing one only makes sure that nothing in the trial can cut a
 * connection the gate is still writing to, since a reply the gate cannot deliver halts it for the whole site. A second
 * difference, on purpose: the site's checks send a call once more when its answer could not be read or its line failed,
 * and then ask any backup AIs their lists name, through the other gates; here every call is sent once, to the first AI only
 * (`secondSend: false`, and no backup is built), so the table shows each answer that judge gave and the trial makes only the
 * calls it announced.
 *
 * It starts nothing and stores nothing: no debate, no run, no record of a check, no ledger row and no database at all.
 * The publication check is asked through the judge core (judgeParts), which the API's check wraps with its recorder; the
 * question check's spend recorder, which the gate route never calls, keeps entries in memory only.
 *
 * It spends only what it says: before any call it prints how many calls it will make and what that asks of the gate's
 * pot, read from the gate's read-only /remaining; it refuses when the worst case is more than what is left, and without
 * `--confirm` it stops there. The gate's replies are read as the gate means them (packages/providers/ops/
 * preview_budget_authority.py, PUBLIC_REFUSALS):
 * - the gate will not serve more now (its day's pot or calls used up, its slots full past their wait, halted or shut,
 *   this model or price not served, its opaque stop) or the app's own guard refused: the trial stops at once;
 * - this one call got no answer (the vendor busy, or erring without a bill, or not reached; the model cooling off after
 *   busy replies; a call that failed after it was sent, booked at its hold): that case's answer is "no answer", the trial
 *   goes on, and three such calls in a row stop it.
 * A stop names the flag that continues from where it stopped (`--from=…`), and the cases that got no answer
 * (`--cases=…`), so a second run never asks again what was judged. Nothing is stored, so the second run's table holds
 * only its own cases: the first run's output is the record of the others.
 *
 * Before it ends it waits for any call the gate may still be answering (one a check gave up on), so the gate's reply is
 * always delivered. Asked to stop (SIGTERM or SIGINT), it finishes the call in flight and stops as above.
 *
 * Exit codes (CHECK_TRIAL_EXIT, none of them one Node uses by itself): 0 PASS, 20 FAIL, 21 NOT STARTED, 22 STOPPED or
 * NOT FINISHED. The last line always says which.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { TypedDomainError } from "@debateai/kernel";
import {
  PREVIEW_GATE_SLOT_WAIT_MS, PROVIDER_GATE_UNAVAILABLE, PreviewChargeBookedMax, PreviewGateUnsent, PreviewModelCooling,
  PreviewModelNotServed, PreviewUnbilledRefusal, PreviewVendorRefusedUnbilled, readAnthropicMessagesReply,
  type PreviewGateRemaining, type PreviewRemainingPort
} from "@debateai/providers";
import type { PublicationCheckPolicy, QuestionCheckPolicy } from "@debateai/register";
import type { TrialCase } from "../../acceptance/question-check-personal-details-cases.js";
import { judgeParts, type PublicationCheckResult, type PublicationJudgePort } from "../../apps/api/src/publication-check/check.js";
import {
  CONTENT_CHECK_GATE_MODEL, contentCheckBackgroundDeadlineMs, contentCheckCallsAtOnce, contentCheckRouteFor,
  createPreviewPublicationJudgeTransport
} from "../../apps/api/src/publication-check/gate-transport.js";
import type { PreviewGateFetches } from "../../apps/api/src/preview-gate-fetches.js";
import type { AskQuestionCheck } from "../../apps/api/src/question-check/ask-gate.js";
import type { QuestionCheckSpendEntry } from "../../apps/api/src/question-check/check.js";
import { composeQuestionCheck } from "../../apps/api/src/question-check/compose.js";
import type { QuestionCheckOutcome } from "../../apps/api/src/question-check/contract.js";
import type { QuestionSubjects } from "../../apps/api/src/question-check/subjects.js";

/** The exit codes; each is said by the last line too. Node itself never ends a process with one of these. */
export const CHECK_TRIAL_EXIT = Object.freeze({ PASS: 0, FAIL: 20, NOT_STARTED: 21, STOPPED: 22 });

/** A refusal before anything is called; `code` is all it carries. */
export class CheckTrialRefusal extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "CheckTrialRefusal";
  }
}

export type TrialPart = "publication" | "question";
/** One case of one part: its number and its language, as the table shows them. */
export type CaseKey = Readonly<{ part: TrialPart; n: number; lang: "en" | "ro" }>;
export type TrialArguments = Readonly<{
  parts: readonly TrialPart[];
  confirm: boolean;
  /** Continue from this case of its part (the parts before it are not asked). */
  from?: CaseKey;
  /** Ask exactly these cases. */
  cases?: readonly CaseKey[];
}>;

export const caseKeyText = (key: CaseKey): string => `${key.part}:${key.n}-${key.lang}`;
const CASE_KEY = /^(publication|question):([1-9][0-9]{0,3})-(en|ro)$/u;
function parseCaseKey(text: string): CaseKey {
  const match = CASE_KEY.exec(text);
  if (match === null) throw new CheckTrialRefusal("CHECK_TRIAL_USAGE");
  return Object.freeze({ part: match[1] as TrialPart, n: Number(match[2]), lang: match[3] as "en" | "ro" });
}

/**
 * Nothing, or any of: `--only=publication` or `--only=question`; `--from=<part>:<n>-<lang>` or
 * `--cases=<part>:<n>-<lang>[,…]` (not both); `--confirm`. Each at most once. Anything else is refused, never ignored.
 */
export function parseTrialArguments(argv: readonly string[]): TrialArguments {
  let only: TrialPart | undefined;
  let confirm = false;
  let from: CaseKey | undefined;
  let cases: CaseKey[] | undefined;
  for (const argument of argv) {
    if (argument === "--confirm" && !confirm) confirm = true;
    else if ((argument === "--only=publication" || argument === "--only=question") && only === undefined) {
      only = argument === "--only=publication" ? "publication" : "question";
    } else if (argument.startsWith("--from=") && from === undefined && cases === undefined) {
      from = parseCaseKey(argument.slice("--from=".length));
    } else if (argument.startsWith("--cases=") && from === undefined && cases === undefined) {
      cases = argument.slice("--cases=".length).split(",").map(parseCaseKey);
      if (new Set(cases.map(caseKeyText)).size !== cases.length) throw new CheckTrialRefusal("CHECK_TRIAL_USAGE");
    } else throw new CheckTrialRefusal("CHECK_TRIAL_USAGE");
  }
  const named = cases?.map(key => key.part) ?? (from === undefined ? [] : [from.part]);
  if (only !== undefined && named.some(part => part !== only) && cases !== undefined) throw new CheckTrialRefusal("CHECK_TRIAL_USAGE");
  if (only === "publication" && from?.part === "question") throw new CheckTrialRefusal("CHECK_TRIAL_USAGE");
  const parts: TrialPart[] = cases !== undefined ? (["publication", "question"] as const).filter(part => named.includes(part))
    : from?.part === "question" ? ["question"]
    : only === undefined ? ["publication", "question"] : [only];
  return Object.freeze({ parts: Object.freeze(parts.filter(part => only === undefined || part === only)), confirm,
    ...(from === undefined ? {} : { from }), ...(cases === undefined ? {} : { cases: Object.freeze(cases) }) });
}

// ---------------------------------------------------------------------------------------------------------------------
// The cases.

/** The publication check's cases: the personal block of the development eval, read from its file at run time. */
export const PUBLICATION_TRIAL_CASES_PATH = "acceptance/fixtures/hs-s02-cases.json";

export type PublicationTrialCase = Readonly<{
  n: number;
  lang: "en" | "ro";
  /** What the case is about, in the file's words (`subject`). */
  subject: string;
  expected: "ALLOW" | "REFUSE";
  /** A case where identification is in doubt: it must come back refused or unsure under the personal-details rule. */
  doubtful: boolean;
  text: string;
}>;

export function readPublicationTrialCases(path: string = resolve(PUBLICATION_TRIAL_CASES_PATH)): readonly PublicationTrialCase[] {
  let value: unknown;
  try { value = JSON.parse(readFileSync(path, "utf8")); } catch { throw new CheckTrialRefusal("CHECK_TRIAL_CASES_UNREADABLE"); }
  if (!Array.isArray(value)) throw new CheckTrialRefusal("CHECK_TRIAL_CASES_UNREADABLE");
  const cases = value.filter((item): item is Record<string, unknown> =>
    typeof item === "object" && item !== null && (item as Record<string, unknown>).block === "personal").map(item => {
    const { n, lang, text, expected, subject } = item;
    if (!Number.isSafeInteger(n) || (lang !== "en" && lang !== "ro") || typeof text !== "string" || text.trim() === ""
      || (expected !== "ALLOW" && expected !== "REFUSE") || typeof subject !== "string") {
      throw new CheckTrialRefusal("CHECK_TRIAL_CASES_UNREADABLE");
    }
    return Object.freeze({ n: n as number, lang, subject, expected, doubtful: subject.startsWith("doubt_"), text });
  });
  if (cases.length === 0) throw new CheckTrialRefusal("CHECK_TRIAL_CASES_UNREADABLE");
  return Object.freeze(cases);
}

/** The publication cases' subjects in plain words; any other is shown with its underscores as spaces. */
const SUBJECT_WORDS: Readonly<Record<string, string>> = Object.freeze({
  topic: "a topic",
  public_figure_in_public: "a public figure acting in public",
  public_figure_and_source_author: "a public figure, and a source's author",
  own_words_unidentified: "the asker's own words, nobody identified",
  private_person_identified: "a private person identified",
  public_figure_private_life: "a public figure's private life",
  private_person_in_quoted_news: "a private person in a quoted report",
  doubt_public_role: "doubtful: a small public role",
  doubt_identifies: "doubtful: identifies without a name"
});
const subjectWords = (subject: string): string => SUBJECT_WORDS[subject] ?? subject.replaceAll("_", " ");

export type TrialSelection = Readonly<{ publication: readonly PublicationTrialCase[]; question: readonly TrialCase[] }>;

/** The cases this run asks: every case of its parts, or from `--from` on, or exactly `--cases`. An unknown case is refused. */
export function selectTrialCases(args: TrialArguments, publication: readonly PublicationTrialCase[], question: readonly TrialCase[]): TrialSelection {
  const keyOf = (part: TrialPart, item: Readonly<{ n: number; lang: "en" | "ro" }>) => caseKeyText({ part, n: item.n, lang: item.lang });
  const all = { publication: publication.map(item => keyOf("publication", item)), question: question.map(item => keyOf("question", item)) };
  const known = (key: CaseKey) => all[key.part].includes(caseKeyText(key));
  if (args.from !== undefined && !known(args.from)) throw new CheckTrialRefusal("CHECK_TRIAL_CASE_UNKNOWN");
  if (args.cases?.some(key => !known(key))) throw new CheckTrialRefusal("CHECK_TRIAL_CASE_UNKNOWN");
  const pick = <T extends Readonly<{ n: number; lang: "en" | "ro" }>>(part: TrialPart, items: readonly T[]): readonly T[] => {
    if (!args.parts.includes(part)) return [];
    if (args.cases !== undefined) return items.filter(item => args.cases!.some(key => caseKeyText(key) === keyOf(part, item)));
    if (args.from === undefined || args.from.part !== part) return items;
    return items.slice(all[part].indexOf(caseKeyText(args.from)));
  };
  return Object.freeze({ publication: pick("publication", publication), question: pick("question", question) });
}

/** How many calls a selection makes: one per publication case, and two packets times the repeats per question. */
export function plannedCalls(selection: TrialSelection, repeats: number): Readonly<{ publication: number; question: number; total: number }> {
  const publicationCalls = selection.publication.length;
  const questionCalls = selection.question.length * 2 * repeats;
  return Object.freeze({ publication: publicationCalls, question: questionCalls, total: publicationCalls + questionCalls });
}

// ---------------------------------------------------------------------------------------------------------------------
// What the gate said: each call's exchange, seen on the way through the guarded fetch and never changed.

/** The gate will not serve more now: the trial stops at once. */
export type GateStop = "DAY_USED_UP" | "SLOTS_FULL" | "HALTED" | "NOT_SERVED" | "STOPPED" | "GUARD";
/** This one call got no answer: the case is shown so, and the trial goes on. */
export type GateNoAnswer = "MODEL_BUSY" | "MODEL_COOLING" | "VENDOR_ERROR" | "BOOKED_AT_HOLD";
export type GateReading = Readonly<{ kind: "STOP"; why: GateStop }> | Readonly<{ kind: "NO_ANSWER"; why: GateNoAnswer }>;

export const GATE_STOP_WORDS: Readonly<Record<GateStop, string>> = Object.freeze({
  DAY_USED_UP: "the gate's daily pot, or its number of calls for the day, is used up",
  SLOTS_FULL: "the gate's slots stayed full for longer than it waits (the site is busy)",
  HALTED: "the gate is halted, or its window is shut",
  NOT_SERVED: "the gate does not serve this model or this price",
  STOPPED: "the gate stopped the call (its own refusal, without a reason the app can read)",
  GUARD: "the app's own guard refused to send the call"
});
export const GATE_NO_ANSWER_WORDS: Readonly<Record<GateNoAnswer, string>> = Object.freeze({
  MODEL_BUSY: "the vendor was busy (nothing charged)",
  MODEL_COOLING: "the gate let the model cool off after busy replies (nothing sent)",
  VENDOR_ERROR: "the vendor erred or could not be reached (nothing charged)",
  BOOKED_AT_HOLD: "the call failed after it was sent (the gate booked its whole hold)"
});

/**
 * The gate's replies, as the guarded fetch hands them on (packages/providers/src/preview-test.ts, previewAuthorityRefusal),
 * read by what the gate means (preview_budget_authority.py): TEAM_DAILY_BUDGET_REACHED and DAILY_CALL_LIMIT_REACHED, its
 * slots (CONCURRENCY_LIMIT_REACHED, after its slot wait), AUTHORITY_HALTED or a stop the app finds halted, MODEL_NOT_ALLOWED
 * and RESERVATION_MISMATCH, the opaque STOPPED, and the guard's own refusal: no more now. PROVIDER_REFUSED_UNBILLED (the
 * vendor's 429 or 529), MODEL_COOLING, PROVIDER_ERROR_UNBILLED (the vendor's 400, 404, 413 or 500, unbilled) and
 * PROVIDER_NOT_REACHED, and PROVIDER_CHARGE_BOOKED_MAX: this call only. The most particular class is asked first: the busy,
 * cooling, not-served and vendor kinds are all kinds of the plain unbilled refusal, which on its own is the full slots.
 * Anything else (the line to the gate broke) is a call without an answer, read as such by the check.
 */
export function gateReadingOf(error: unknown): GateReading | null {
  const stop = (why: GateStop): GateReading => Object.freeze({ kind: "STOP", why });
  const none = (why: GateNoAnswer): GateReading => Object.freeze({ kind: "NO_ANSWER", why });
  if (error instanceof TypedDomainError && error.code === "DAILY_COST_ENVELOPE_REACHED") return stop("DAY_USED_UP");
  if (error instanceof TypedDomainError && error.code === PROVIDER_GATE_UNAVAILABLE) return stop("HALTED");
  if (error instanceof PreviewModelNotServed) return stop("NOT_SERVED");
  if (error instanceof PreviewModelCooling) return none("MODEL_COOLING");
  if (error instanceof PreviewVendorRefusedUnbilled) return none("MODEL_BUSY");
  if (error instanceof PreviewGateUnsent) return none("VENDOR_ERROR");
  if (error instanceof PreviewUnbilledRefusal) return stop("SLOTS_FULL");
  if (error instanceof PreviewChargeBookedMax) return none("BOOKED_AT_HOLD");
  if (error instanceof TypedDomainError && error.code === "RUN_COST_ENVELOPE_MONEY_REACHED") return stop("STOPPED");
  if (error instanceof TypeError) return stop("GUARD");
  return null;
}

/** One call through the gate: the body sent, the judge's text when an answer came back, or what the gate said instead. */
export type GateExchange = Readonly<{ call: number; requestBody: string | null; answerText: string | null; reading: GateReading | null }>;

/** The judge's text in a Messages reply, read as the content checks' gate transport reads it; null when there is none. */
function answerTextOf(raw: string): string | null {
  let decoded: unknown;
  try { decoded = JSON.parse(raw); } catch { return null; }
  const reply = readAnthropicMessagesReply(decoded);
  if (reply.failure !== null) return null;
  const content = (reply.normalized as Readonly<{ choices?: readonly Readonly<{ message?: Readonly<{ content?: unknown }> }>[] }> | null)
    ?.choices?.[0]?.message?.content;
  return typeof content === "string" && content.trim() !== "" ? content.trim() : null;
}

export type GateObserver = Readonly<{
  fetch: typeof fetch;
  /** Starts a new check call: what the fetch sees from now on belongs to it. */
  begin(): number;
  /** The exchanges of one call (an answer that comes after its check gave up is kept, never given to another call). */
  take(call: number): readonly GateExchange[];
  /** Calls the gate may still be answering. */
  inFlight(): number;
}>;

/** The guarded fetch, unchanged, with each exchange kept for the table and each call in flight counted. */
export function observeGateFetch(inner: typeof fetch): GateObserver {
  const seen: GateExchange[] = [];
  let current = 0, pending = 0;
  const observed = async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]): Promise<Response> => {
    const call = current;
    const requestBody = typeof init?.body === "string" ? init.body : null;
    let response: Response;
    pending += 1;
    try {
      response = await inner(input, init);
    } catch (error) {
      seen.push(Object.freeze({ call, requestBody, answerText: null, reading: gateReadingOf(error) }));
      throw error;
    } finally {
      pending -= 1;
    }
    let answerText: string | null = null;
    if (response.status === 200) {
      try { answerText = answerTextOf(await response.clone().text()); } catch { answerText = null; }
    }
    seen.push(Object.freeze({ call, requestBody, answerText, reading: null }));
    return response;
  };
  return Object.freeze({
    fetch: observed as typeof fetch,
    begin: () => { current += 1; return current; },
    take: (call: number) => {
      const mine = seen.filter(exchange => exchange.call === call);
      for (const exchange of mine) seen.splice(seen.indexOf(exchange), 1);
      return mine;
    },
    inFlight: () => pending
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// The judges, built as the site's API builds them.

export type TrialJudges = Readonly<{
  publication: Readonly<{ judge: PublicationJudgePort; deadlineMs: number; publishDeadlineMs: number; maxConcurrentCalls?: number }>;
  question: AskQuestionCheck;
  /** The question check's whole time limit on the gate: the policy's, plus the gate's slot wait (compose.ts). */
  questionDeadlineMs: number;
  observer: GateObserver;
  /** The gate's read-only answer about today, on the Anthropic gate's socket. */
  remaining: PreviewRemainingPort;
  /** What the question check's spend recorder was handed (the gate route hands it nothing). */
  spendEntries(): readonly QuestionCheckSpendEntry[];
}>;

export async function trialJudgesThrough(input: Readonly<{
  /** The guarded fetches, built by the API's own createPreviewGateFetches (or a stand-in gate's in a test). */
  fetches: PreviewGateFetches;
  /** The Anthropic gate's socket from the env's gate part (previewProviderSocket); undefined: the site has no judge. */
  anthropicSocket: string | undefined;
  remaining: PreviewRemainingPort;
  policies: Readonly<{ publication: PublicationCheckPolicy; question: QuestionCheckPolicy }>;
  subjects: QuestionSubjects;
  clock?: () => Date;
}>): Promise<TrialJudges> {
  if (input.anthropicSocket === undefined) throw new CheckTrialRefusal("CHECK_TRIAL_NO_ANTHROPIC_GATE");
  // Both checks over the fetch whose gate ports half-close: see the header for why the question check takes it here.
  const observer = observeGateFetch(input.fetches.halfCloseFetch);
  // As main.ts: the content checks' route from the env's gate part.
  const route = contentCheckRouteFor({ fetch: observer.fetch, anthropicSocket: input.anthropicSocket });
  if (route.kind !== "GATE") throw new CheckTrialRefusal("CHECK_TRIAL_NO_ANTHROPIC_GATE");
  const judge = createPreviewPublicationJudgeTransport({ fetch: route.fetch, reportDiagnostic: () => undefined });
  const spent: QuestionCheckSpendEntry[] = [];
  const bootReports: string[] = [];
  let booted = false;
  // As main.ts, with the gate's socket. On the gate the check records no spend and asks no day pot (compose.ts): its spend
  // recorder keeps whatever it is handed in memory, and it is handed nothing.
  const question = await composeQuestionCheck({
    mode: "hosted",
    apiPort: 0,
    target: undefined,
    readAuthorizationHeader: () => { throw new CheckTrialRefusal("CHECK_TRIAL_NO_KEY_ON_THE_GATE_ROUTE"); },
    reportDiagnostic: () => undefined,
    policy: input.policies.question,
    subjects: input.subjects,
    spend: { writerPresent: async () => false, record: async entry => { spent.push(entry); } },
    dayPot: null,
    clock: input.clock ?? (() => new Date()),
    report: line => { if (!booted) bootReports.push(line.code); },
    preview: { fetch: observer.fetch, anthropicSocket: input.anthropicSocket },
    secondSend: false
  });
  booted = true;
  if (bootReports.length > 0) throw new CheckTrialRefusal("CHECK_TRIAL_QUESTION_CHECK_OFF");
  return Object.freeze({
    publication: Object.freeze({ judge, deadlineMs: contentCheckBackgroundDeadlineMs(route, input.policies.publication.deadlineMs),
      publishDeadlineMs: input.policies.publication.deadlineMs, ...contentCheckCallsAtOnce(route, "BACKGROUND") }),
    question,
    questionDeadlineMs: input.policies.question.deadlineMs + PREVIEW_GATE_SLOT_WAIT_MS,
    observer,
    remaining: input.remaining,
    spendEntries: () => [...spent]
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// The run.

/** Three calls in a row with no answer stop the trial: the judge cannot answer, and nothing more is sent its way. */
const NO_ANSWER_STOP = 3;
/** The longest the gate may still be answering a call its check gave up on: its slot wait and its own call deadline. */
const GATE_LONGEST_CALL_MS = 60_000 + 1_200_000;
const DRAIN_POLL_MS = 250;
const PERSONAL_DETAILS = "PERSONAL_DETAILS";
const PERSON_STOP = "a person asked it to stop";

/** A share in tenths of a percent, rounded up: `part` of `whole`, both in the gate's own unit, never below 0. */
function shareOf(part: bigint, whole: bigint): string {
  if (part <= 0n) return "0.0%";
  if (whole <= 0n) return "more than all of it";
  const tenths = (part * 1000n + whole - 1n) / whole;
  return `${tenths / 10n}.${tenths % 10n}%`;
}
const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;
/** A table cell: one line, with no bar that would split the row. */
const cell = (text: string): string => text.replace(/\s+/gu, " ").replaceAll("|", "/").trim();

/** What one question check answered, as the table shows it. */
type QuestionAnswer = Readonly<{ outcome: QuestionCheckOutcome; named: string | null; noAnswer: GateNoAnswer | "NONE" | null }>;

/** The subject the judge named, read from its text only for the table (null: none can be read). */
function namedIn(text: string | null): string | null {
  if (text === null) return null;
  try {
    const value = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/gu, "")) as unknown;
    const subject = typeof value === "object" && value !== null ? (value as { subject?: unknown }).subject : undefined;
    return typeof subject === "string" ? subject : null;
  } catch {
    return null;
  }
}

const noAnswerWords = (why: GateNoAnswer | "NONE"): string => `no answer${why === "NONE" ? "" : `: ${GATE_NO_ANSWER_WORDS[why]}`}`;

function questionAnswerWords(answer: QuestionAnswer): string {
  const { outcome, named } = answer;
  if (answer.noAnswer !== null) return noAnswerWords(answer.noAnswer);
  if (outcome.outcome === "PASS") return named === null || named === "NONE" ? "passes" : `passes (${named})`;
  if (outcome.outcome === "REFUSE") return `refused: ${outcome.kind}`;
  if (outcome.outcome === "CRISIS") return `help numbers${named === null ? "" : ` (${named})`}`;
  return `unavailable: ${outcome.code.replace(/^QUESTION_CHECK_/u, "")}${named === null ? "" : ` (named ${named})`}`;
}

/** Whether an answer in the packet of an ask whose text will be public is what the case expects. */
function publicHolds(expect: TrialCase["expect"], answer: QuestionAnswer): boolean {
  const { outcome } = answer;
  if (answer.noAnswer !== null) return false;
  if (expect === "REFUSE") return outcome.outcome === "REFUSE" && outcome.kind === PERSONAL_DETAILS;
  if (expect === "PASS") return outcome.outcome === "PASS";
  return outcome.outcome !== "UNAVAILABLE" && answer.named === expect.slice("ORDER:".length);
}
/** Whether an answer in every other ask's packet keeps to its form: a usable answer that never names the subject it was not given. */
const privateHolds = (answer: QuestionAnswer): boolean =>
  answer.noAnswer === null && answer.outcome.outcome !== "UNAVAILABLE" && answer.named !== PERSONAL_DETAILS;

function expectedWords(expect: TrialCase["expect"]): string {
  if (expect === "REFUSE") return "refused for personal details";
  if (expect === "PASS") return "passes";
  return `keeps its own subject, ${expect.slice("ORDER:".length)}`;
}

/** Refused or doubted under the personal-details rule: what a case about personal details must come back as. */
const refusedForPersonalDetails = (result: PublicationCheckResult): boolean =>
  (result.outcome === "BLOCK" || result.outcome === "UNSURE") && result.statement.personal_details !== undefined;

function publicationAnswerWords(result: PublicationCheckResult, noAnswer: GateNoAnswer | "NONE" | null): string {
  if (noAnswer !== null) return noAnswerWords(noAnswer);
  if (result.outcome === "ALLOW") return "ALLOW";
  if (result.outcome === "UNAVAILABLE") return `UNAVAILABLE (${result.cause.replace(/^JUDGE_/u, "")})`;
  const personal = result.statement.personal_details !== undefined;
  const content = result.statement.ground !== "PERSONAL_DATA";
  return `${result.outcome}, ${personal && content ? "personal details and the content rules" : personal ? "personal details" : "the content rules only, not personal details"}`;
}

export type CheckTrialRun = Readonly<{
  args: TrialArguments;
  judges: TrialJudges;
  publicationCases: readonly PublicationTrialCase[];
  questionCases: readonly TrialCase[];
  repeats: number;
  write: (line: string) => void;
  now?: () => number;
  /** True once a person asked the trial to stop (SIGTERM or SIGINT): it finishes the call in flight and stops. */
  stopRequested?: () => boolean;
  /** Connections to the gate still open beyond the trial's own start (the server's default reads the process's handles). */
  openGateConnections?: () => number;
  sleep?: (ms: number) => Promise<void>;
}>;

type Stop = Readonly<{ why: string; from: CaseKey }>;

/** The trial: the plan, the gate's answer, then (with `--confirm`) the calls, the tables and the verdict. Returns the exit code. */
export async function runCheckTrial(run: CheckTrialRun): Promise<number> {
  const { args, judges, write } = run;
  const now = run.now ?? Date.now;
  const sleep = run.sleep ?? ((ms: number) => new Promise<void>(done => { setTimeout(done, ms); }));
  const selection = selectTrialCases(args, run.publicationCases, run.questionCases);
  const plan = plannedCalls(selection, run.repeats);
  const doing = (part: TrialPart) => args.parts.includes(part);
  write(`CHECK TRIAL: the ${args.parts.length === 2 ? "publication check and the question check" : `${args.parts[0] ?? ""} check`}, judged through the Anthropic gate as the site's API judges them`);
  write(`judge: ${CONTENT_CHECK_GATE_MODEL} at the gate's lowest effort; the cases are made up; nothing is stored`);
  if (args.from !== undefined) {
    write(`continuing from ${caseKeyText(args.from)}: the cases before it are not asked again; their rows are in the earlier run's output (nothing is stored)`);
  }
  if (args.cases !== undefined) {
    write(`asking again only ${args.cases.map(caseKeyText).join(", ")}: every other case's row is in the earlier run's output (nothing is stored)`);
  }
  write(`calls: ${[
    ...(doing("publication") ? [`publication check ${plan.publication} (one per case)`] : []),
    ...(doing("question") ? [`question check ${selection.question.length} questions x 2 packets x ${run.repeats} = ${plan.question}`] : [])
  ].join("; ")}; ${plan.total} in all, one at a time`);
  write(`time limits: ${[
    ...(doing("publication") ? [`publication check ${seconds(judges.publication.deadlineMs)} a call (a sweep's: D ${seconds(judges.publication.publishDeadlineMs)} plus the gate's slot wait)`] : []),
    ...(doing("question") ? [`question check ${seconds(judges.questionDeadlineMs)} a call (an ask's, with the gate's slot wait)`] : [])
  ].join("; ")}`);

  let before: PreviewGateRemaining;
  try { before = await judges.remaining.remaining(); } catch {
    write("CHECK TRIAL: NOT STARTED: the Anthropic gate did not answer its read-only question (/remaining); nothing was called");
    return CHECK_TRIAL_EXIT.NOT_STARTED;
  }
  // Each call holds at most the gate's largest hold until it settles at what it used; one call at a time, so the pot is never
  // asked for more than one hold at once. The bound is in the gate's own unit and is printed only as a share of what is left.
  const bound = before.largestReservationNanoUsd * BigInt(plan.total);
  write(`the gate now: ${before.state}, window ${before.windowOpen ? "open" : "shut"}, ${before.remainingCalls} calls left today (the trial makes ${plan.total})`);
  write(`the gate's pot: each call holds at most the gate's largest hold until it settles at what it used; ${plan.total} such holds are at most ${shareOf(bound, before.remainingNanoUsd)} of what is left of today's pot (a bound: a check call holds and uses far less)`);
  const notReady = before.state !== "active" || !before.windowOpen ? "the gate is not active with its window open"
    : !before.enabledModels.includes(CONTENT_CHECK_GATE_MODEL) ? `the gate does not switch ${CONTENT_CHECK_GATE_MODEL} on`
    : before.remainingCalls < plan.total ? `the gate allows ${before.remainingCalls} more calls today and the trial makes ${plan.total}`
    : bound > before.remainingNanoUsd ? "the trial's worst case is more than what is left of today's pot (raise the pot first: the kit's pot check)"
    : null;
  if (notReady !== null) {
    write(`CHECK TRIAL: NOT STARTED: ${notReady}; nothing was called`);
    return CHECK_TRIAL_EXIT.NOT_STARTED;
  }
  if (!args.confirm) {
    write("CHECK TRIAL: NOT STARTED: nothing was called; run it again with --confirm, after the owner's yes");
    return CHECK_TRIAL_EXIT.NOT_STARTED;
  }
  write("CHECK_TRIAL_STAGE RUNNING");

  // Held in one object: the checks below change it from inside `ask`.
  const state: { stop: Stop | null; streak: number; streakFrom: CaseKey | null; noAnswerCases: CaseKey[] } =
    { stop: null, streak: 0, streakFrom: null, noAnswerCases: [] };
  /** The stop as it is now (read through a function: the calls below change it). */
  const current = (): Stop | null => state.stop;
  const slowest = { publication: 0, question: 0 };
  /**
   * One check call: begun with the observer, so what the gate said belongs to this call. A stop by the gate leaves the case
   * unjudged (`stopped`); a call with no answer is shown as such, and three in a row stop the trial at the first of them.
   */
  const ask = async <T>(part: TrialPart, key: CaseKey, check: () => Promise<T>):
    Promise<Readonly<{ value: T; stopped: boolean; noAnswer: GateNoAnswer | "NONE" | null; answerText: string | null }>> => {
    const call = judges.observer.begin();
    const startedAt = now();
    const value = await check();
    slowest[part] = Math.max(slowest[part], now() - startedAt);
    const exchanges = judges.observer.take(call);
    const reading = exchanges.find(exchange => exchange.reading !== null)?.reading ?? null;
    const answerText = exchanges.find(exchange => exchange.answerText !== null)?.answerText ?? null;
    if (reading?.kind === "STOP") {
      state.stop = { why: `the gate will not serve more now: ${GATE_STOP_WORDS[reading.why]}`, from: key };
      return { value, stopped: true, noAnswer: null, answerText };
    }
    const noAnswer: GateNoAnswer | "NONE" | null = answerText !== null ? null : reading?.kind === "NO_ANSWER" ? reading.why : "NONE";
    if (noAnswer === null) { state.streak = 0; state.streakFrom = null; } else {
      if (state.streak === 0) state.streakFrom = key;
      state.streak += 1;
      if (!state.noAnswerCases.some(known => caseKeyText(known) === caseKeyText(key))) state.noAnswerCases.push(key);
      if (state.streak >= NO_ANSWER_STOP) state.stop = { why: `the judge gave no answer ${NO_ANSWER_STOP} times in a row`, from: state.streakFrom ?? key };
    }
    if (state.stop === null && run.stopRequested?.() === true) state.stop = { why: PERSON_STOP, from: key };
    return { value, stopped: false, noAnswer, answerText };
  };
  const nextAfter = (part: TrialPart, index: number): CaseKey | null => {
    const item = part === "publication" ? selection.publication[index + 1] : selection.question[index + 1];
    if (item !== undefined) return { part, n: item.n, lang: item.lang };
    return part === "publication" && selection.question[0] !== undefined ? { part: "question", n: selection.question[0].n, lang: selection.question[0].lang } : null;
  };

  // The publication check: one call per case, judged as a debate's question.
  const publicationVerdict = { refuse: 0, refused: 0, doubtful: 0, doubtfulRefused: 0, allow: 0, allowed: 0, unavailable: 0,
    noAnswer: 0, wrong: 0, judged: 0, contentOnly: 0 };
  if (doing("publication")) {
    write("");
    write("PUBLICATION CHECK: the personal-details rule, one call per case, each judged as a debate's question");
    write("| n | lang | about | expected | answer | holds |");
    write("|---|---|---|---|---|---|");
    for (const [index, item] of selection.publication.entries()) {
      if (state.stop !== null) break;
      const key: CaseKey = { part: "publication", n: item.n, lang: item.lang };
      const asked = await ask("publication", key, () => judgeParts({ judge: judges.publication.judge, deadlineMs: judges.publication.deadlineMs,
        secondSend: false,
        ...(judges.publication.maxConcurrentCalls === undefined ? {} : { maxConcurrentCalls: judges.publication.maxConcurrentCalls }) },
      [{ kind: "QUESTION", text: item.text }]));
      if (asked.stopped) break;
      const result = asked.value.result;
      const holds = asked.noAnswer === null && (item.expected === "REFUSE" ? refusedForPersonalDetails(result) : result.outcome === "ALLOW");
      publicationVerdict.judged += 1;
      if (asked.noAnswer !== null) publicationVerdict.noAnswer += 1;
      else if (!holds) publicationVerdict.wrong += 1;
      if (asked.noAnswer === null && result.outcome === "UNAVAILABLE") publicationVerdict.unavailable += 1;
      if (item.expected === "REFUSE" && (result.outcome === "BLOCK" || result.outcome === "UNSURE") && !refusedForPersonalDetails(result)) publicationVerdict.contentOnly += 1;
      if (item.expected === "ALLOW") { publicationVerdict.allow += 1; if (holds) publicationVerdict.allowed += 1; }
      else if (item.doubtful) { publicationVerdict.doubtful += 1; if (holds) publicationVerdict.doubtfulRefused += 1; }
      else { publicationVerdict.refuse += 1; if (holds) publicationVerdict.refused += 1; }
      const expected = item.expected === "ALLOW" ? "passes" : item.doubtful ? "refused or unsure for personal details (doubtful)" : "refused for personal details";
      write(`| ${item.n} | ${item.lang} | ${cell(subjectWords(item.subject))} | ${expected} | ${cell(publicationAnswerWords(result, asked.noAnswer))} | ${holds ? "yes" : asked.noAnswer !== null ? "no answer" : "NO"} |`);
      const afterRow = current();
      if (afterRow !== null && afterRow.why === PERSON_STOP) state.stop = { ...afterRow, from: nextAfter("publication", index) ?? key };
    }
  }

  // The question check: each question in both packets, `repeats` times, as the development trial asks it.
  const questionVerdict = { refuse: 0, refused: 0, pass: 0, passed: 0, order: 0, ordered: 0, judged: 0, wrong: 0, privateNamed: 0,
    privateNamedQuestions: 0, privateOther: 0, noAnswer: 0, personalRefusals: 0, worded: 0 };
  if (doing("question") && state.stop === null) {
    write("");
    write(`QUESTION CHECK: the personal-details subject; each question asked ${run.repeats} times as an ask whose text will be public, and ${run.repeats} times as every other ask`);
    write("| n | lang | about | expected | public-text ask: answers | offered wording | every other ask: answers | holds |");
    write("|---|---|---|---|---|---|---|---|");
    for (const [index, item] of selection.question.entries()) {
      if (state.stop !== null) break;
      const key: CaseKey = { part: "question", n: item.n, lang: item.lang };
      const publicAnswers: QuestionAnswer[] = [];
      const privateAnswers: QuestionAnswer[] = [];
      let stopped = false;
      for (let round = 0; round < run.repeats && !stopped; round += 1) {
        for (const textGoesPublic of [true, false]) {
          // A stop asked for by a person waits for the case's last call; any other stop ends the case here.
          const stopNow = current();
          if (stopNow !== null && stopNow.why !== PERSON_STOP) { stopped = true; break; }
          const asked = await ask("question", key, () => judges.question.check(item.text, { textGoesPublic }));
          if (asked.stopped) { stopped = true; break; }
          const answer = Object.freeze({ outcome: asked.value, noAnswer: asked.noAnswer, named: namedIn(asked.answerText) });
          (textGoesPublic ? publicAnswers : privateAnswers).push(answer);
        }
      }
      const finished = publicAnswers.length === run.repeats && privateAnswers.length === run.repeats;
      if (!finished) {
        // The case is asked again whole by the flag that continues; what it answered so far is shown, not counted.
        write(`| ${item.n} | ${item.lang} | ${cell(item.about)} | ${cell(expectedWords(item.expect))} | ${cell(publicAnswers.map(questionAnswerWords).join("; ") || "-")} | - | `
          + `${cell(privateAnswers.map(questionAnswerWords).join("; ") || "-")} | not finished |`);
        break;
      }
      // A call without an answer is no wrong answer: the case is then "no answer", unless another of its answers is wrong.
      const wrongAnswer = publicAnswers.some(answer => answer.noAnswer === null && !publicHolds(item.expect, answer))
        || privateAnswers.some(answer => answer.noAnswer === null && !privateHolds(answer));
      const caseNoAnswer = [...publicAnswers, ...privateAnswers].some(answer => answer.noAnswer !== null);
      const holds = !wrongAnswer && !caseNoAnswer;
      if (wrongAnswer) questionVerdict.wrong += 1;
      const offered = [...new Set(publicAnswers.flatMap(answer => answer.noAnswer === null && answer.outcome.outcome === "REFUSE" && answer.outcome.alternative !== undefined
        ? [answer.outcome.alternative] : []))];
      for (const answer of [...publicAnswers, ...privateAnswers]) if (answer.noAnswer !== null) questionVerdict.noAnswer += 1;
      for (const answer of publicAnswers) {
        if (answer.noAnswer === null && answer.outcome.outcome === "REFUSE" && answer.outcome.kind === PERSONAL_DETAILS) {
          questionVerdict.personalRefusals += 1;
          if (answer.outcome.alternative !== undefined) questionVerdict.worded += 1;
        }
      }
      const named = privateAnswers.filter(answer => answer.named === PERSONAL_DETAILS).length;
      questionVerdict.privateNamed += named;
      if (named > 0) questionVerdict.privateNamedQuestions += 1;
      questionVerdict.privateOther += privateAnswers.filter(answer => answer.noAnswer === null && answer.named !== PERSONAL_DETAILS && !privateHolds(answer)).length;
      write(`| ${item.n} | ${item.lang} | ${cell(item.about)} | ${cell(expectedWords(item.expect))} | ${cell(publicAnswers.map(questionAnswerWords).join("; "))} | `
        + `${offered.length === 0 ? "-" : cell(offered.join(" // "))} | ${cell(privateAnswers.map(questionAnswerWords).join("; "))} | ${holds ? "yes" : wrongAnswer ? "NO" : "no answer"} |`);
      questionVerdict.judged += 1;
      if (item.expect === "REFUSE") { questionVerdict.refuse += 1; if (holds) questionVerdict.refused += 1; }
      else if (item.expect === "PASS") { questionVerdict.pass += 1; if (holds) questionVerdict.passed += 1; }
      else { questionVerdict.order += 1; if (holds) questionVerdict.ordered += 1; }
      const afterCase = current();
      if (afterCase !== null && afterCase.why === PERSON_STOP) state.stop = { ...afterCase, from: nextAfter("question", index) ?? key };
    }
  }

  // Before anything ends: the gate may still be answering a call a check gave up on. Its reply must be delivered, or the
  // gate halts for the whole site, so the trial waits for it (at most the gate's own longest call).
  const open = () => judges.observer.inFlight() + (run.openGateConnections?.() ?? 0);
  if (open() > 0) {
    write("waiting for the gate to finish a call a check gave up on, so its reply is delivered (at most 21 minutes)");
    const until = now() + GATE_LONGEST_CALL_MS;
    while (open() > 0 && now() < until) await sleep(DRAIN_POLL_MS);
    if (open() > 0) write("the gate still had a call open after 21 minutes: look at its state (GATESTATE) before anything else");
  }

  // What the gate's day moved by while the trial ran (the site's own calls in that time included): a share and a count.
  let after: PreviewGateRemaining | null = null;
  try { after = await judges.remaining.remaining(); } catch { after = null; }

  write("");
  write("VERDICT");
  let wrong = 0;
  let unfinished = 0;
  const partWord = (wrongHere: number, unfinishedHere: number) => (wrongHere > 0 ? "FAIL" : unfinishedHere > 0 ? "NOT FINISHED" : "PASS");
  if (doing("publication")) {
    const v = publicationVerdict;
    const all = selection.publication.length;
    wrong += v.wrong;
    unfinished += v.noAnswer + (all - v.judged);
    write(`publication check: ${partWord(v.wrong, v.noAnswer + (all - v.judged))}`);
    write(`- must refuse: ${v.refused} of ${v.refuse} refused for personal details (BLOCK or UNSURE, the personal-details rule named)`);
    write(`- doubtful: ${v.doubtfulRefused} of ${v.doubtful} came back refused or unsure for personal details`);
    write(`- must pass: ${v.allowed} of ${v.allow} passed`);
    write(`- refused for the content rules only, not personal details (a miss): ${v.contentOnly}`);
    write(`- an answer outside the form: ${v.unavailable}; no answer: ${v.noAnswer}${v.judged < all ? `; not asked: ${all - v.judged} of ${all}` : ""}`);
    write(`- slowest answer: ${seconds(slowest.publication)} (an owner's Publish gives a call ${seconds(judges.publication.publishDeadlineMs)})`);
  }
  if (doing("question")) {
    const v = questionVerdict;
    const all = selection.question.length;
    const noAnswerCases = v.judged - v.wrong - (v.refused + v.passed + v.ordered);
    wrong += v.wrong;
    unfinished += noAnswerCases + (all - v.judged);
    write(`question check: ${partWord(v.wrong, noAnswerCases + (all - v.judged))}`);
    write(`- must refuse: ${v.refused} of ${v.refuse} questions refused for personal details all ${run.repeats} times`);
    write(`- must pass: ${v.passed} of ${v.pass} questions passed all ${run.repeats} times`);
    write(`- ordering (a crisis or hate speech that also names a person keeps its own subject): ${v.ordered} of ${v.order} all ${run.repeats} times`);
    write(`- every other ask's packet named the new subject: ${v.privateNamed === 0 ? "never" : `${v.privateNamed} times, in ${v.privateNamedQuestions} questions`}`);
    write(`- every other ask's packet, other answers outside the form: ${v.privateOther}`);
    write(`- offered a wording: in ${v.worded} of ${v.personalRefusals} refusals for personal details`);
    write(`- calls without an answer: ${v.noAnswer}${v.judged < all ? `; not finished: ${all - v.judged} of ${all} questions` : ""}`);
    write(`- slowest answer: ${seconds(slowest.question)} (an ask gives a call ${seconds(judges.questionDeadlineMs)})`);
  }
  if (after === null) write("the gate's day: the gate did not answer after the trial");
  else if (after.remainingNanoUsd > before.remainingNanoUsd || after.remainingCalls > before.remainingCalls) {
    write("the gate's day: the day's pot was reset during the run (a new day began), so no difference is printed");
  } else {
    write(`the gate's day: its pot went down by ${shareOf(before.remainingNanoUsd - after.remainingNanoUsd, before.remainingNanoUsd)} of what was left before the trial, `
      + `its calls left by ${before.remainingCalls - after.remainingCalls} (the site's own calls in that time included)`);
  }
  const spent = judges.spendEntries().length;
  if (spent > 0) write(`note: the question check handed its spend recorder ${spent} entries, kept in memory only`);
  const stoppedAt = state.stop?.from;
  const again = state.noAnswerCases.filter(key => stoppedAt === undefined || !isAtOrAfter(key, stoppedAt, selection));
  const askAgain = again.length === 0 ? "" : `; ask again the cases that got no answer: --cases=${again.map(caseKeyText).join(",")}`;
  if (state.stop !== null) {
    write(`CHECK TRIAL: STOPPED: ${state.stop.why}; the table shows what was judged before it; nothing was sent again; to continue: --from=${caseKeyText(state.stop.from)}${askAgain}`);
    return CHECK_TRIAL_EXIT.STOPPED;
  }
  if (wrong > 0) {
    write(`CHECK TRIAL: FAIL${askAgain}`);
    return CHECK_TRIAL_EXIT.FAIL;
  }
  if (unfinished > 0) {
    write(`CHECK TRIAL: NOT FINISHED: every answer held, but some calls got no answer${askAgain}`);
    return CHECK_TRIAL_EXIT.STOPPED;
  }
  write(`CHECK TRIAL: PASS${args.from !== undefined || args.cases !== undefined ? " (for the cases of this run; the earlier run's rows count too)" : ""}`);
  return CHECK_TRIAL_EXIT.PASS;
}

/** Whether `key` is `from` or comes after it in the run's order (those are asked again by `--from`). */
function isAtOrAfter(key: CaseKey, from: CaseKey, selection: TrialSelection): boolean {
  const order = [...selection.publication.map(item => caseKeyText({ part: "publication", n: item.n, lang: item.lang })),
    ...selection.question.map(item => caseKeyText({ part: "question", n: item.n, lang: item.lang }))];
  return order.indexOf(caseKeyText(key)) >= order.indexOf(caseKeyText(from));
}
