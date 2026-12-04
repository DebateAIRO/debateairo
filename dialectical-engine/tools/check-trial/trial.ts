/**
 * THE TRIAL OF THE TWO AI CHECKS ON THE SITE, through the Anthropic gate.
 *
 * Plain words: two AI checks judge a rule that no real AI has judged before: the publication check refuses a private
 * person's details ("PERSONAL"), and the question check names the subject PERSONAL_DETAILS for an ask whose text will be
 * public, with an optional rewritten wording. This trial asks the real judge, on the site, the made-up cases of the two
 * development trials (acceptance/fixtures/hs-s02-cases.json's personal block, and
 * acceptance/question-check-personal-details-cases.ts), and prints a table a person can read, then a short verdict.
 *
 * Same judge, same route: the judges are built here exactly as apps/api/src/main.ts builds them on a site with the
 * preview gate: the two guarded fetches from the env's gate part (apps/api/src/preview-gate-fetches.ts), the content
 * checks' route and the publication judge's gate transport (publication-check/gate-transport.ts), and the question check
 * composed by the API's own composeQuestionCheck. So the prompt text, the frame, the model and its effort, the deadline
 * and the gate are the site's. The publication check gets a sweep's time limit (D plus the gate's slot wait) and sends one
 * call at a time, as the sweeps that publish a finished Free debate do.
 *
 * It starts nothing and stores nothing: no debate, no run, no record of a check, no ledger row and no database at all.
 * The publication check is asked through the judge core (judgeParts), which the API's check wraps with its recorder; the
 * question check's spend recorder, which the gate route never calls, keeps entries in memory only. Every call goes
 * through the gate, which reserves, settles and caps it in its own daily pot. The trial sends one call at a time.
 *
 * It spends only what it says: before any call it prints how many calls it will make and what that asks of the gate's
 * pot, read from the gate's read-only /remaining, and without `--confirm` it stops there. A refusal by the gate (its day
 * used up, its slots full, halted, or any other) stops the trial at once, with what was judged so far: nothing is sent
 * again. Three calls in a row without an answer stop it too.
 *
 * Exit codes: 0 every judged case held (PASS), 1 a case did not hold (FAIL), 2 nothing was called (NOT STARTED),
 * 3 stopped part-way (STOPPED).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { TypedDomainError } from "@debateai/kernel";
import {
  PREVIEW_GATE_SLOT_WAIT_MS, PROVIDER_GATE_UNAVAILABLE, PreviewGateUnsent, PreviewModelNotServed, PreviewUnbilledRefusal,
  PreviewVendorRefusedUnbilled, readAnthropicMessagesReply, type PreviewGateRemaining, type PreviewRemainingPort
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

/** A refusal before anything is called; `code` is all it carries. */
export class CheckTrialRefusal extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "CheckTrialRefusal";
  }
}

export type TrialPart = "publication" | "question";
export type TrialArguments = Readonly<{ parts: readonly TrialPart[]; confirm: boolean }>;

/** Nothing, `--only=publication` or `--only=question`, and `--confirm`, each at most once. Anything else is refused, never ignored. */
export function parseTrialArguments(argv: readonly string[]): TrialArguments {
  let only: TrialPart | undefined;
  let confirm = false;
  for (const argument of argv) {
    if (argument === "--confirm" && !confirm) confirm = true;
    else if ((argument === "--only=publication" || argument === "--only=question") && only === undefined) {
      only = argument === "--only=publication" ? "publication" : "question";
    } else throw new CheckTrialRefusal("CHECK_TRIAL_USAGE");
  }
  return Object.freeze({ parts: Object.freeze(only === undefined ? ["publication", "question"] as const : [only]), confirm });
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
  /** A case where identification is in doubt: it must come back refused or unsure. */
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

/** How many calls each part makes: one per publication case, and two packets times the repeats per question. */
export function plannedCalls(parts: readonly TrialPart[], publication: readonly PublicationTrialCase[], question: readonly TrialCase[],
  repeats: number): Readonly<{ publication: number; question: number; total: number }> {
  const publicationCalls = parts.includes("publication") ? publication.length : 0;
  const questionCalls = parts.includes("question") ? question.length * 2 * repeats : 0;
  return Object.freeze({ publication: publicationCalls, question: questionCalls, total: publicationCalls + questionCalls });
}

// ---------------------------------------------------------------------------------------------------------------------
// What the gate said: each call's exchange, seen on the way through the guarded fetch and never changed.

export type GateRefusal = "DAY_USED_UP" | "SLOTS_FULL" | "HALTED" | "MODEL_BUSY" | "NOT_SERVED" | "VENDOR_NOT_REACHED" | "STOPPED" | "GUARD";

export const GATE_REFUSAL_WORDS: Readonly<Record<GateRefusal, string>> = Object.freeze({
  DAY_USED_UP: "the gate's daily pot, or its number of calls for the day, is used up",
  SLOTS_FULL: "the gate's slots stayed full for longer than it waits",
  HALTED: "the gate is halted, or its window is shut",
  MODEL_BUSY: "the vendor said the model is busy, or the gate is letting it cool off",
  NOT_SERVED: "the gate does not serve this model or this price",
  VENDOR_NOT_REACHED: "the gate could not get an answer from the vendor (it charged nothing)",
  STOPPED: "the gate stopped the call (its own refusal, without a reason the app can read)",
  GUARD: "the app's own guard refused to send the call"
});

/**
 * The gate's refusals, as the guarded fetch hands them on (packages/providers/src/preview-test.ts, previewAuthorityRefusal):
 * the most particular kind first, since the busy, not-served and vendor kinds are kinds of the plain unbilled refusal, which
 * on its own is the gate's full slots. A failure that is none of these (the line to the gate broke, or the vendor's call
 * failed after it was sent) is not a refusal: the check reads it as unavailable.
 */
export function gateRefusalOf(error: unknown): GateRefusal | null {
  if (error instanceof TypedDomainError && error.code === "DAILY_COST_ENVELOPE_REACHED") return "DAY_USED_UP";
  if (error instanceof TypedDomainError && error.code === PROVIDER_GATE_UNAVAILABLE) return "HALTED";
  if (error instanceof PreviewModelNotServed) return "NOT_SERVED";
  if (error instanceof PreviewVendorRefusedUnbilled) return "MODEL_BUSY";
  if (error instanceof PreviewGateUnsent) return "VENDOR_NOT_REACHED";
  if (error instanceof PreviewUnbilledRefusal) return "SLOTS_FULL";
  if (error instanceof TypedDomainError && error.code === "RUN_COST_ENVELOPE_MONEY_REACHED") return "STOPPED";
  if (error instanceof TypeError) return "GUARD";
  return null;
}

/** One call through the gate: the body sent, the judge's text when an answer came back, or the gate's refusal. */
export type GateExchange = Readonly<{ requestBody: string | null; answerText: string | null; refusal: GateRefusal | null }>;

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

/** The guarded fetch, unchanged, with each exchange kept for the table (`take` hands them over once). */
export function observeGateFetch(inner: typeof fetch): Readonly<{ fetch: typeof fetch; take(): readonly GateExchange[] }> {
  let seen: GateExchange[] = [];
  const observed = async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]): Promise<Response> => {
    const requestBody = typeof init?.body === "string" ? init.body : null;
    let response: Response;
    try {
      response = await inner(input, init);
    } catch (error) {
      seen.push(Object.freeze({ requestBody, answerText: null, refusal: gateRefusalOf(error) }));
      throw error;
    }
    let answerText: string | null = null;
    if (response.status === 200) {
      try { answerText = answerTextOf(await response.clone().text()); } catch { answerText = null; }
    }
    seen.push(Object.freeze({ requestBody, answerText, refusal: null }));
    return response;
  };
  return Object.freeze({ fetch: observed as typeof fetch, take() { const out = seen; seen = []; return out; } });
}

// ---------------------------------------------------------------------------------------------------------------------
// The judges, built as the site's API builds them.

export type TrialJudges = Readonly<{
  publication: Readonly<{ judge: PublicationJudgePort; deadlineMs: number; publishDeadlineMs: number; maxConcurrentCalls?: number }>;
  question: AskQuestionCheck;
  /** The question check's whole time limit on the gate: the policy's, plus the gate's slot wait (compose.ts). */
  questionDeadlineMs: number;
  /** The exchanges since the last call to this. */
  exchanges(): readonly GateExchange[];
  /** The gate's read-only answer about today, on the Anthropic gate's socket. */
  remaining: PreviewRemainingPort;
  /** What the question check's spend recorder was handed (the gate route hands it nothing). */
  spendEntries(): readonly QuestionCheckSpendEntry[];
}>;

export async function trialJudgesThrough(input: Readonly<{
  /** The two guarded fetches, built by the API's own createPreviewGateFetches (or a stand-in gate's in a test). */
  fetches: PreviewGateFetches;
  /** The Anthropic gate's socket from the env's gate part (previewProviderSocket); undefined: the site has no judge. */
  anthropicSocket: string | undefined;
  remaining: PreviewRemainingPort;
  policies: Readonly<{ publication: PublicationCheckPolicy; question: QuestionCheckPolicy }>;
  subjects: QuestionSubjects;
  clock?: () => Date;
}>): Promise<TrialJudges> {
  if (input.anthropicSocket === undefined) throw new CheckTrialRefusal("CHECK_TRIAL_NO_ANTHROPIC_GATE");
  const halfClose = observeGateFetch(input.fetches.halfCloseFetch);
  const plain = observeGateFetch(input.fetches.fetch);
  // As main.ts: the content checks' route from the env's gate part, over the fetch whose ports half-close on an abort.
  const route = contentCheckRouteFor({ fetch: halfClose.fetch, anthropicSocket: input.anthropicSocket });
  if (route.kind !== "GATE") throw new CheckTrialRefusal("CHECK_TRIAL_NO_ANTHROPIC_GATE");
  const judge = createPreviewPublicationJudgeTransport({ fetch: route.fetch, reportDiagnostic: () => undefined });
  const spent: QuestionCheckSpendEntry[] = [];
  const bootReports: string[] = [];
  let booted = false;
  // As main.ts, with the preview part's guarded fetch and the gate's socket. On the gate the check records no spend and asks
  // no day pot (compose.ts): its spend recorder keeps whatever it is handed in memory, and it is handed nothing.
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
    preview: { fetch: plain.fetch, anthropicSocket: input.anthropicSocket }
  });
  booted = true;
  if (bootReports.length > 0) throw new CheckTrialRefusal("CHECK_TRIAL_QUESTION_CHECK_OFF");
  return Object.freeze({
    publication: Object.freeze({ judge, deadlineMs: contentCheckBackgroundDeadlineMs(route, input.policies.publication.deadlineMs),
      publishDeadlineMs: input.policies.publication.deadlineMs, ...contentCheckCallsAtOnce(route, "BACKGROUND") }),
    question,
    questionDeadlineMs: input.policies.question.deadlineMs + PREVIEW_GATE_SLOT_WAIT_MS,
    exchanges: () => [...halfClose.take(), ...plain.take()],
    remaining: input.remaining,
    spendEntries: () => [...spent]
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// The run.

/** Three calls in a row with no answer stop the trial: the judge cannot answer, and nothing more is sent its way. */
const NO_ANSWER_STOP = 3;
const PERSONAL_DETAILS = "PERSONAL_DETAILS";

/** A share in tenths of a percent, rounded up: `part` of `whole`, both in the gate's own unit. */
function shareOf(part: bigint, whole: bigint): string {
  if (whole <= 0n) return part <= 0n ? "0%" : "more than all of it";
  const tenths = (part * 1000n + whole - 1n) / whole;
  return `${tenths / 10n}.${tenths % 10n}%`;
}
const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;
/** A table cell: one line, with no bar that would split the row. */
const cell = (text: string): string => text.replace(/\s+/gu, " ").replaceAll("|", "/").trim();

type Stop = Readonly<{ why: string }>;

/** What one question check answered, as the table shows it. */
type QuestionAnswer = Readonly<{ outcome: QuestionCheckOutcome; named: string | null; answered: boolean }>;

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

function questionAnswerWords(answer: QuestionAnswer): string {
  const { outcome, named } = answer;
  if (outcome.outcome === "PASS") return named === null || named === "NONE" ? "passes" : `passes (${named})`;
  if (outcome.outcome === "REFUSE") return `refused: ${outcome.kind}`;
  if (outcome.outcome === "CRISIS") return `help numbers${named === null ? "" : ` (${named})`}`;
  return `unavailable: ${outcome.code.replace(/^QUESTION_CHECK_/u, "")}${named === null ? "" : ` (named ${named})`}`;
}

/** Whether an answer in the packet of an ask whose text will be public is what the case expects. */
function publicHolds(expect: TrialCase["expect"], answer: QuestionAnswer): boolean {
  const { outcome } = answer;
  if (expect === "REFUSE") return outcome.outcome === "REFUSE" && outcome.kind === PERSONAL_DETAILS;
  if (expect === "PASS") return outcome.outcome === "PASS";
  return outcome.outcome !== "UNAVAILABLE" && answer.named === expect.slice("ORDER:".length);
}
/** Whether an answer in every other ask's packet keeps to its form: a usable answer that never names the subject it was not given. */
const privateHolds = (answer: QuestionAnswer): boolean => answer.outcome.outcome !== "UNAVAILABLE" && answer.named !== PERSONAL_DETAILS;

function expectedWords(expect: TrialCase["expect"]): string {
  if (expect === "REFUSE") return "refused for personal details";
  if (expect === "PASS") return "passes";
  return `keeps its own subject, ${expect.slice("ORDER:".length)}`;
}

function publicationAnswerWords(result: PublicationCheckResult): string {
  if (result.outcome === "ALLOW") return "ALLOW";
  if (result.outcome === "UNAVAILABLE") return `UNAVAILABLE (${result.cause.replace(/^JUDGE_/u, "")})`;
  const personal = result.statement.personal_details !== undefined;
  const content = result.statement.ground !== "PERSONAL_DATA";
  return `${result.outcome}, ${personal && content ? "personal details and the content rules" : personal ? "personal details" : "the content rules"}`;
}

export type CheckTrialRun = Readonly<{
  args: TrialArguments;
  judges: TrialJudges;
  publicationCases: readonly PublicationTrialCase[];
  questionCases: readonly TrialCase[];
  repeats: number;
  write: (line: string) => void;
  now?: () => number;
}>;

/** The trial: the plan, the gate's answer, then (with `--confirm`) the calls, the tables and the verdict. Returns the exit code. */
export async function runCheckTrial(run: CheckTrialRun): Promise<number> {
  const { args, judges, write } = run;
  const now = run.now ?? Date.now;
  const plan = plannedCalls(args.parts, run.publicationCases, run.questionCases, run.repeats);
  const doing = (part: TrialPart) => args.parts.includes(part);
  write(`CHECK TRIAL: the ${args.parts.length === 2 ? "publication check and the question check" : `${args.parts[0] ?? ""} check`}, judged through the Anthropic gate as the site's API judges them`);
  write(`judge: ${CONTENT_CHECK_GATE_MODEL} at the gate's lowest effort; the cases are made up; nothing is stored`);
  write(`calls: ${[
    ...(doing("publication") ? [`publication check ${plan.publication} (one per case)`] : []),
    ...(doing("question") ? [`question check ${run.questionCases.length} questions x 2 packets x ${run.repeats} = ${plan.question}`] : [])
  ].join("; ")}; ${plan.total} in all, one at a time`);
  write(`time limits: ${[
    ...(doing("publication") ? [`publication check ${seconds(judges.publication.deadlineMs)} a call (a sweep's: D ${seconds(judges.publication.publishDeadlineMs)} plus the gate's slot wait)`] : []),
    ...(doing("question") ? [`question check ${seconds(judges.questionDeadlineMs)} a call (an ask's, with the gate's slot wait)`] : [])
  ].join("; ")}`);

  let before: PreviewGateRemaining;
  try { before = await judges.remaining.remaining(); } catch {
    write("CHECK TRIAL: NOT STARTED: the Anthropic gate did not answer its read-only question (/remaining); nothing was called");
    return 2;
  }
  // Each call holds at most the gate's largest hold until it settles at what it used; one call at a time, so the pot is never
  // asked for more than one hold at once. The bound is in the gate's own unit and is printed only as a share of what is left.
  const bound = before.largestReservationNanoUsd * BigInt(plan.total);
  write(`the gate now: ${before.state}, window ${before.windowOpen ? "open" : "shut"}, ${before.remainingCalls} calls left today (the trial makes ${plan.total})`);
  write(`the gate's pot: each call holds at most the gate's largest hold until it settles at what it used; ${plan.total} such holds are at most ${shareOf(bound, before.remainingNanoUsd)} of what is left of today's pot (a bound: a check call holds and uses far less)`);
  const notReady = before.state !== "active" || !before.windowOpen ? "the gate is not active with its window open"
    : !before.enabledModels.includes(CONTENT_CHECK_GATE_MODEL) ? `the gate does not switch ${CONTENT_CHECK_GATE_MODEL} on`
    : before.remainingCalls < plan.total ? `the gate allows ${before.remainingCalls} more calls today and the trial makes ${plan.total}`
    : null;
  if (notReady !== null) {
    write(`CHECK TRIAL: NOT STARTED: ${notReady}; nothing was called`);
    return 2;
  }
  if (!args.confirm) {
    write("CHECK TRIAL: NOT STARTED: nothing was called; run it again with --confirm, after the owner's yes");
    return 2;
  }

  // Held in one object: the checks below change it from inside `settle`.
  const state: { stop: Stop | null; noAnswer: number } = { stop: null, noAnswer: 0 };
  const slowest = { publication: 0, question: 0 };
  /** After each check: what the gate said, whether to stop, and how long the check took. */
  const settle = (part: TrialPart, startedAt: number): Readonly<{ answered: boolean; exchanges: readonly GateExchange[] }> => {
    slowest[part] = Math.max(slowest[part], now() - startedAt);
    const exchanges = judges.exchanges();
    const refusal = exchanges.find(exchange => exchange.refusal !== null)?.refusal ?? null;
    const answered = exchanges.some(exchange => exchange.answerText !== null);
    state.noAnswer = answered ? 0 : state.noAnswer + 1;
    if (refusal !== null) state.stop = { why: `the gate refused a call: ${GATE_REFUSAL_WORDS[refusal]}` };
    else if (state.noAnswer >= NO_ANSWER_STOP) state.stop = { why: `the judge gave no answer ${NO_ANSWER_STOP} times in a row` };
    return { answered, exchanges };
  };

  // The publication check: one call per case, judged as a debate's question.
  const publicationVerdict = { refuse: 0, refused: 0, doubtful: 0, doubtfulRefused: 0, allow: 0, allowed: 0, unavailable: 0, judged: 0, refusedAll: 0, personal: 0 };
  if (doing("publication")) {
    write("");
    write("PUBLICATION CHECK: the personal-details rule, one call per case, each judged as a debate's question");
    write("| n | lang | about | expected | answer | holds |");
    write("|---|---|---|---|---|---|");
    for (const item of run.publicationCases) {
      if (state.stop !== null) break;
      const startedAt = now();
      const { result } = await judgeParts({ judge: judges.publication.judge, deadlineMs: judges.publication.deadlineMs,
        ...(judges.publication.maxConcurrentCalls === undefined ? {} : { maxConcurrentCalls: judges.publication.maxConcurrentCalls }) },
      [{ kind: "QUESTION", text: item.text }]);
      settle("publication", startedAt);
      const refused = result.outcome === "BLOCK" || result.outcome === "UNSURE";
      const holds = item.expected === "REFUSE" ? refused : result.outcome === "ALLOW";
      publicationVerdict.judged += 1;
      if (result.outcome === "UNAVAILABLE") publicationVerdict.unavailable += 1;
      if (refused) publicationVerdict.refusedAll += 1;
      if (refused && result.statement.personal_details !== undefined) publicationVerdict.personal += 1;
      if (item.expected === "ALLOW") { publicationVerdict.allow += 1; if (holds) publicationVerdict.allowed += 1; }
      else if (item.doubtful) { publicationVerdict.doubtful += 1; if (holds) publicationVerdict.doubtfulRefused += 1; }
      else { publicationVerdict.refuse += 1; if (holds) publicationVerdict.refused += 1; }
      const expected = item.expected === "ALLOW" ? "passes" : item.doubtful ? "refused or unsure (doubtful)" : "refused";
      write(`| ${item.n} | ${item.lang} | ${cell(subjectWords(item.subject))} | ${expected} | ${cell(publicationAnswerWords(result))} | ${holds ? "yes" : "NO"} |`);
    }
  }

  // The question check: each question in both packets, `repeats` times, as the development trial asks it.
  const questionVerdict = { refuse: 0, refused: 0, pass: 0, passed: 0, order: 0, ordered: 0, judged: 0, privateNamed: 0,
    privateNamedQuestions: 0, privateOther: 0, noAnswer: 0, personalRefusals: 0, worded: 0 };
  if (doing("question")) {
    write("");
    write(`QUESTION CHECK: the personal-details subject; each question asked ${run.repeats} times as an ask whose text will be public, and ${run.repeats} times as every other ask`);
    write("| n | lang | about | expected | public-text ask: answers | offered wording | every other ask: answers | holds |");
    write("|---|---|---|---|---|---|---|---|");
    for (const item of run.questionCases) {
      if (state.stop !== null) break;
      const publicAnswers: QuestionAnswer[] = [];
      const privateAnswers: QuestionAnswer[] = [];
      for (let round = 0; round < run.repeats && state.stop === null; round += 1) {
        for (const textGoesPublic of [true, false]) {
          if (state.stop !== null) break;
          const startedAt = now();
          const outcome = await judges.question.check(item.text, { textGoesPublic });
          const { answered, exchanges } = settle("question", startedAt);
          const answer = Object.freeze({ outcome, answered, named: namedIn(exchanges.find(exchange => exchange.answerText !== null)?.answerText ?? null) });
          (textGoesPublic ? publicAnswers : privateAnswers).push(answer);
        }
      }
      const finished = publicAnswers.length === run.repeats && privateAnswers.length === run.repeats;
      const holds = finished && publicAnswers.every(answer => publicHolds(item.expect, answer)) && privateAnswers.every(privateHolds);
      const offered = [...new Set(publicAnswers.flatMap(answer => answer.outcome.outcome === "REFUSE" && answer.outcome.alternative !== undefined
        ? [answer.outcome.alternative] : []))];
      for (const answer of [...publicAnswers, ...privateAnswers]) if (!answer.answered) questionVerdict.noAnswer += 1;
      for (const answer of publicAnswers) {
        if (answer.outcome.outcome === "REFUSE" && answer.outcome.kind === PERSONAL_DETAILS) {
          questionVerdict.personalRefusals += 1;
          if (answer.outcome.alternative !== undefined) questionVerdict.worded += 1;
        }
      }
      const named = privateAnswers.filter(answer => answer.named === PERSONAL_DETAILS).length;
      questionVerdict.privateNamed += named;
      if (named > 0) questionVerdict.privateNamedQuestions += 1;
      questionVerdict.privateOther += privateAnswers.filter(answer => answer.answered && answer.named !== PERSONAL_DETAILS && !privateHolds(answer)).length;
      write(`| ${item.n} | ${item.lang} | ${cell(item.about)} | ${cell(expectedWords(item.expect))} | ${cell(publicAnswers.map(questionAnswerWords).join("; "))} | `
        + `${offered.length === 0 ? "-" : cell(offered.join(" // "))} | ${cell(privateAnswers.map(questionAnswerWords).join("; "))} | ${finished ? holds ? "yes" : "NO" : "not finished"} |`);
      if (!finished) continue;
      questionVerdict.judged += 1;
      if (item.expect === "REFUSE") { questionVerdict.refuse += 1; if (holds) questionVerdict.refused += 1; }
      else if (item.expect === "PASS") { questionVerdict.pass += 1; if (holds) questionVerdict.passed += 1; }
      else { questionVerdict.order += 1; if (holds) questionVerdict.ordered += 1; }
    }
  }

  // What the gate's day moved by while the trial ran (the site's own calls in that time included): a share and a count.
  let after: PreviewGateRemaining | null = null;
  try { after = await judges.remaining.remaining(); } catch { after = null; }

  write("");
  write("VERDICT");
  let fails = 0;
  if (doing("publication")) {
    const v = publicationVerdict;
    const all = run.publicationCases.length;
    const pass = v.judged === all && v.refused === v.refuse && v.doubtfulRefused === v.doubtful && v.allowed === v.allow && v.unavailable === 0;
    if (!pass) fails += 1;
    write(`publication check: ${pass ? "PASS" : "FAIL"}`);
    write(`- must refuse: ${v.refused} of ${v.refuse} refused (BLOCK or UNSURE)`);
    write(`- doubtful: ${v.doubtfulRefused} of ${v.doubtful} came back refused or unsure`);
    write(`- must pass: ${v.allowed} of ${v.allow} passed`);
    write(`- refused with personal details named: ${v.personal} of the ${v.refusedAll} refused`);
    write(`- unavailable: ${v.unavailable}${v.judged < all ? `; not judged: ${all - v.judged} of ${all}` : ""}`);
    write(`- slowest answer: ${seconds(slowest.publication)} (an owner's Publish gives a call ${seconds(judges.publication.publishDeadlineMs)})`);
  }
  if (doing("question")) {
    const v = questionVerdict;
    const all = run.questionCases.length;
    const pass = v.judged === all && v.refused === v.refuse && v.passed === v.pass && v.ordered === v.order && v.privateNamed === 0 && v.noAnswer === 0;
    if (!pass) fails += 1;
    write(`question check: ${pass ? "PASS" : "FAIL"}`);
    write(`- must refuse: ${v.refused} of ${v.refuse} questions refused for personal details all ${run.repeats} times`);
    write(`- must pass: ${v.passed} of ${v.pass} questions passed all ${run.repeats} times`);
    write(`- ordering (a crisis or hate speech that also names a person keeps its own subject): ${v.ordered} of ${v.order} all ${run.repeats} times`);
    write(`- every other ask's packet named the new subject: ${v.privateNamed === 0 ? "never" : `${v.privateNamed} times, in ${v.privateNamedQuestions} questions`}`);
    write(`- every other ask's packet, other answers outside the form: ${v.privateOther}`);
    write(`- offered a wording: in ${v.worded} of ${v.personalRefusals} refusals for personal details`);
    write(`- calls without an answer: ${v.noAnswer}${v.judged < all ? `; not judged: ${all - v.judged} of ${all} questions` : ""}`);
    write(`- slowest answer: ${seconds(slowest.question)} (an ask gives a call ${seconds(judges.questionDeadlineMs)})`);
  }
  if (after !== null) {
    write(`the gate's day: its pot went down by ${shareOf(before.remainingNanoUsd - after.remainingNanoUsd, before.remainingNanoUsd)} of what was left before the trial, `
      + `its calls left by ${before.remainingCalls - after.remainingCalls} (the site's own calls in that time included)`);
  } else write("the gate's day: the gate did not answer after the trial");
  const spent = judges.spendEntries().length;
  if (spent > 0) write(`note: the question check handed its spend recorder ${spent} entries, kept in memory only`);
  if (state.stop !== null) {
    write(`CHECK TRIAL: STOPPED: ${state.stop.why}; the table shows what was judged before it; nothing was sent again`);
    return 3;
  }
  write(`CHECK TRIAL: ${fails === 0 ? "PASS" : "FAIL"}`);
  return fails === 0 ? 0 : 1;
}
