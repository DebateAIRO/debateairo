import {
  ContractHttpError,
  DIG_LEVEL_MAX,
  type Answer,
  type AnswerDig,
  type AnswerStory,
  type ContractClient,
  type InvestigationReports,
  type InvestigationReportVersion,
  type OtherCompanyChecked,
  type RunProjection
} from "@debateai/contract";
import { API_BASE, contractClient, createSameOriginFetch, isNotFound } from "../contractClient.js";
import { throughSignIn } from "../signInAgain.js";
import { DIG_PROGRESS_ABSENT, digProgressPath, parseDigProgress, type DigProgressRead } from "./digProgress.js";
import { quotaSomeUsed, quotaUntouched } from "./failedRun.js";
import { buildV4Map, isFinishedRewrite } from "./mapModel.js";
import { sameCompanyCount } from "./trust.js";
import type { DigLink, DigView, ReadingLevel } from "./types.js";

export { storyReadFailed } from "./mapModel.js";

/*
 * V4 initial (2026-10-28): the V4 pages read only today's V3 endpoints (run, run answer, answer, story). The id in a
 * V4 address is a run id; an answer id still opens (as the classic page allows), resolved to its run.
 * W4-6 (owner Q-D13): a dig writes no story, so a dig's answer (its `dig` part says what it dug) is never followed by a
 * story read; and the trail of a dig back up to the main question is read from the answers above it.
 */

export type V4Load =
  | Readonly<{ kind: "RUN"; runId: string; run: RunProjection }>
  /**
   * `story` is never null from loadV4 for a first debate (fix wave 1: a failed read is an UNAVAILABLE record); it is null
   * for a dig's answer, which has no story (W4-6, Q-D13).
   */
  | Readonly<{
    kind: "SERVED"; runId: string; answer: Answer; story: AnswerStory | null;
    /**
     * report-f14: the language the question was argued in (the run's BCP-47 tag), so AI text can be marked with it. Absent
     * when unknown: an answer id opened directly, a database without the tag, or "und".
     */
    language?: string;
    /**
     * V4 start step, Task 75c (owner answer Q15, 5 Nov): the level the debate was asked at, as its run read says; the map page
     * shows it whatever the address says. Absent when it was asked without one (or an answer id was opened directly).
     */
    level?: ReadingLevel;
    /**
     * Only AIs from one company took part, as its run read says (`one_company`): the page and its report say so. Absent: several
     * companies, as on every debate so far, or an answer id opened directly (no run read).
     */
    oneCompany?: true;
    /** Only beside `oneCompany`: what AIs of another company checked in it since, as the same read says (`other_company_checked`). */
    otherChecked?: OtherCompanyChecked | undefined;
  }>;

type StoryClient = Pick<ContractClient, "readAnswerStory">;
type LoadClient = Pick<ContractClient, "readRun" | "readRunAnswer" | "readAnswer" | "readAnswerStory">;
type DigClient = Pick<ContractClient, "readRun" | "readRunAnswer" | "readAnswerStory">;
type AnswerClient = Pick<ContractClient, "readRunAnswer">;

/**
 * V3's unreadableStory record (lib/v3/useAnswerStory.ts), field for field. It is restated, not imported, because that
 * module's "@/lib/api" import does not resolve under the root typecheck that covers tests/**.
 */
export function unreadableStory(answerId: string, answerVersion: number, reason: string): AnswerStory {
  return {
    answer_id: answerId,
    answer_version: answerVersion,
    status: "UNAVAILABLE",
    unavailable_reason: reason,
    shape: null,
    pack: null,
    written_at: null,
    storyteller: null,
    checker: null,
    rounds: null,
    language: null,
    reservation: null,
    verdict_basis: null,
    point_numbers: null,
    story: null
  };
}

/** The same three failures V3's story poll treats as final (lib/v3/useAnswerStory.ts). */
const FINAL_STORY_FAILURES: ReadonlySet<string> = new Set(["NOT_FOUND", "SESSION_REQUIRED", "FORBIDDEN"]);

/**
 * The answer's story. It never throws and never returns null (DATA-3, DATA-10/TIME-5), so a story failure can never
 * hide an answer already read: a 404, SESSION_REQUIRED or FORBIDDEN becomes V3's final UNAVAILABLE record
 * (`STORY_<code>`), and any other failure a passing STORY_READ_FAILED record that `storyReadFailed` tells the page to
 * try again, as V3's poll does.
 */
export async function loadStory(answerId: string, client: StoryClient = contractClient, answerVersion = 1): Promise<AnswerStory> {
  try {
    // Inside the promise chain on purpose: a client that throws at once is a failed read, never a crash.
    return await Promise.resolve().then(() => client.readAnswerStory(answerId));
  } catch (failure) {
    if (failure instanceof ContractHttpError && FINAL_STORY_FAILURES.has(failure.code)) {
      return unreadableStory(answerId, answerVersion, `STORY_${failure.code}`);
    }
    return unreadableStory(answerId, answerVersion, "STORY_READ_FAILED");
  }
}

/** W4-6: the answer's story, or null for a dig's answer, which has none (Q-D13): nothing is read and nothing waits. */
async function storyFor(answer: Answer, client: StoryClient): Promise<AnswerStory | null> {
  return answer.dig !== undefined ? null : loadStory(answer.answer_id, client, answer.answer_version);
}

/**
 * `answerBeside`: for one read of a debate expected to be finished (the page's server makes one), the run's answer is asked
 * beside the run and not after it, so the two waits overlap. What it answered is looked at only once the run says it is
 * settled; for a run still going it is dropped unread. The page's own polling leaves it off: while a debate runs, every
 * poll would ask for an answer that is not there yet.
 */
export async function loadV4(
  id: string, client: LoadClient = contractClient, options: Readonly<{ answerBeside?: boolean }> = {}
): Promise<V4Load> {
  const beside = options.answerBeside === true
    ? Promise.resolve().then(() => client.readRunAnswer(id)).then(
      (answer) => ({ ok: true as const, answer }), (failure: unknown) => ({ ok: false as const, failure }))
    : null;
  let run: RunProjection;
  try {
    run = await client.readRun(id);
  } catch (failure) {
    if (!isNotFound(failure)) throw failure;
    // Not a run id: read it as an answer id.
    const answer = await client.readAnswer(id);
    return { kind: "SERVED", runId: answer.run_ref, answer, story: await storyFor(answer, client) };
  }
  if (run.state !== "SETTLED") return { kind: "RUN", runId: id, run };
  let answer: Answer;
  try {
    if (beside === null) answer = await client.readRunAnswer(id);
    else {
      const early = await beside;
      if (!early.ok) throw early.failure;
      answer = early.answer;
    }
  } catch (failure) {
    // Settled but its answer is not readable yet: still finishing, so the page keeps waiting.
    if (isNotFound(failure)) return { kind: "RUN", runId: id, run };
    throw failure;
  }
  const language = argumentLanguage(run);
  return { kind: "SERVED", runId: id, answer, story: await storyFor(answer, client), ...(language === null ? {} : { language }),
    ...(run.reading_level === undefined ? {} : { level: run.reading_level }), ...(run.one_company === true ? { oneCompany: true as const } : {}),
    ...(run.other_company_checked === undefined ? {} : { otherChecked: run.other_company_checked }) };
}

/** The run's question language as a usable tag: "und" (detection not confident) and a missing tag are unknown. */
export function argumentLanguage(run: RunProjection): string | null {
  const tag = run.argument_language?.tag ?? null;
  return tag === null || tag === "und" ? null : tag;
}

/**
 * W4-6: the served answer of a run read again, to see paths a dig has rewritten since (Answer.path_rewrites). Null while
 * it cannot be read (the page keeps what it shows); never throws.
 */
export async function loadAnswer(runId: string, client: AnswerClient = contractClient): Promise<Answer | null> {
  try {
    return await Promise.resolve().then(() => client.readRunAnswer(runId));
  } catch {
    return null;
  }
}

function digView(link: DigLink, state: DigView["state"], run?: RunProjection): DigView {
  // W4-6 (the money rule): a dig whose own run reached the month wall says it is paused, on its card. Owner review 3 Nov
  // (wait-f2, public-f16): with the server's answer whether it may continue now, so its panel can offer Continue.
  const pause = run?.month_pause;
  // wait-f18: a dig that did not finish keeps its run's reason (the panel shows only its plain sentence) and, when the
  // server confirmed it, that nothing was taken from the quota for it. V4 start step, Task 57i: and whether Continue would continue it.
  const failed = state === "FAILED" && run !== undefined
    ? { terminalReason: run.terminal_reason, questionLine: run.question_line, ...(quotaUntouched(run) ? { quotaUntouched: true as const } : {}),
      ...(quotaSomeUsed(run) ? { quotaSomeUsed: true as const } : {}),
      ...(run.continuable === true ? { continuable: true as const } : {}),
      // Task 57m: or that it keeps failing after two continues.
      ...(run.keeps_failing === true ? { keepsFailing: true as const } : {}),
      // 0257: and whether its person asked to be emailed once it has finished.
      ...(run.finished_mail === true ? { finishedMail: true as const } : {}),
      // 0261: or that the team ended it (it can never go on).
      ...(run.ended === true ? { ended: true as const } : {}) }
    : {};
  return {
    link, state, headline: null, counts: null,
    ...(pause === undefined ? {} : { pausedUntil: pause.until, canContinue: pause.can_continue }),
    ...failed,
    // Its own run read's fact (a dig of one company inside any debate).
    ...(run?.one_company === true ? { oneCompany: true as const } : {})
  };
}

/** What a dig's follow-up debate has become (row D decision 1: digs show on the map while they run). */
export async function loadDigView(link: DigLink, client: DigClient = contractClient): Promise<DigView> {
  let run: RunProjection;
  try {
    run = await client.readRun(link.childRunId);
  } catch (failure) {
    if (isNotFound(failure)) return digView(link, "FAILED");
    throw failure;
  }
  switch (run.state) {
    case "WAITING":
      // Only a real wait for a free spot says so (RULES-4).
      return { ...digView(link, "WAITING"), ...(run.waits_for_ais === undefined ? {} : { waitsForAis: run.waits_for_ais }),
        ...(run.finished_mail === true ? { finishedMail: true as const } : {}) };
    case "QUEUED":
    case "CLAIMED":
    case "RUNNING":
    case "HOLDING":
      return digView(link, "RUNNING", run);
    case "FAILED":
      return digView(link, "FAILED", run);
    case "SETTLED":
      break;
  }
  let answer: Answer;
  try {
    answer = await client.readRunAnswer(link.childRunId);
  } catch (failure) {
    if (isNotFound(failure)) return digView(link, "RUNNING");
    throw failure;
  }
  // Only AIs from one company wrote this dig (its own run read): its own words withheld as its own page shows them.
  const oneCompany = run.one_company === true ? { oneCompany: true as const } : {};
  // W4-6 (Q-D13): a dig of the new model writes no story: it rewrites the path it came from, and keeps its points.
  if (answer.dig !== undefined) {
    const own = buildV4Map({ runId: link.childRunId, answer, story: null, ...oneCompany });
    // map-f29 / dig-f20: what it looked into, in its own words and by whom, titles the dig on the map above.
    const picks = answer.dig.picks.map((pick) => ({ text: pick.text, by: pick.by }));
    return { link, state: "DONE", headline: null, counts: own.counts, ...sameCompanyCount(own.sameCompanyAgreed), rewrite: answer.dig.rewrite, points: own.points, picks, ...oneCompany };
  }
  // A failed story read leaves the dig DONE without a headline; the page reads it again later (TIME-5, TIME-8).
  const story = await loadStory(answer.answer_id, client, answer.answer_version);
  const map = buildV4Map({ runId: link.childRunId, answer, story, ...oneCompany });
  return { link, state: "DONE", headline: map.headline, counts: map.counts, ...sameCompanyCount(map.sameCompanyAgreed), ...oneCompany };
}

/**
 * dig-d1 B (owner's screen review, 3 Nov): a running dig's steps and the findings that passed their checks, from the
 * optional read GET /v1/runs/{id}/progress (lib/v4/digProgress.ts says why it is a read of its own). ABSENT when there is
 * none: the route is unknown (today's API answers 404), the run is not this person's, or the body makes no sense; the
 * page then shows the one calm line. Throws only on a failed read (no answer, or the server failed), which is tried again.
 */
export async function loadDigProgress(runId: string, fetchImpl?: typeof fetch): Promise<DigProgressRead> {
  const read = fetchImpl ?? createSameOriginFetch(API_BASE);
  const origin = typeof window === "undefined" ? "http://localhost" : window.location.origin;
  const response = await read(`${origin}${digProgressPath(runId)}`, { headers: { accept: "application/json" }, credentials: "same-origin" });
  if (response.status >= 500 || response.status === 429 || response.status === 408) throw new Error(`DIG_PROGRESS_READ_${String(response.status)}`);
  if (!response.ok) return DIG_PROGRESS_ABSENT;
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return DIG_PROGRESS_ABSENT;
  }
  const progress = parseDigProgress(body, runId);
  return progress === null ? DIG_PROGRESS_ABSENT : { kind: "SHOWN", progress };
}

/** W4-6: one step of a dig's trail: a debate above it, and the path of it that the dig below dug (null: an open question). */
export type TrailStep = Readonly<{ runId: string; pathRef: string | null; line: string | null }>;

/**
 * W4-6: a dig's trail up to the main question, top first: each debate above it and the path of it that was dug. `complete`
 * is false when a debate above could not be read (the trail then starts part-way down).
 */
export type DigTrail = Readonly<{ steps: readonly TrailStep[]; complete: boolean }>;

/** The line a debate shows for one of its paths: its newest rewritten text, its dig's own line for it, or the claim. */
function lineIn(answer: Answer, pathRef: string | null): string | null {
  if (pathRef === null) return null;
  const rewritten = answer.path_rewrites?.paths.find((path) => path.position_ref === pathRef)?.current?.line;
  if (rewritten !== undefined) return rewritten;
  const rewrite = answer.dig?.rewrite;
  const own = rewrite !== undefined && rewrite !== null && isFinishedRewrite(rewrite)
    ? rewrite.dig_paths.find((path) => path.position_ref === pathRef)?.line
    : undefined;
  return own ?? answer.nodes.find((node) => node.node_id === pathRef)?.claim ?? null;
}

/** W4-6: reads the answers above a dig, one at a time and at most DIG_LEVEL_MAX of them. Never throws. */
export async function loadDigTrail(dig: AnswerDig, client: AnswerClient = contractClient): Promise<DigTrail> {
  const steps: TrailStep[] = [];
  let below: AnswerDig = dig;
  for (let read = 0; read < DIG_LEVEL_MAX; read += 1) {
    let above: Answer;
    try {
      above = await Promise.resolve().then(() => client.readRunAnswer(below.parent_run_id));
    } catch {
      return { steps, complete: false };
    }
    steps.unshift({ runId: below.parent_run_id, pathRef: below.position_ref, line: lineIn(above, below.position_ref) });
    if (above.dig === undefined) return { steps, complete: true };
    below = above.dig;
  }
  return { steps, complete: false };
}

/*
 * R22 W5-1: the final report over an investigation (the debate and all its digs). Its versions are read from
 * GET /v1/runs/{id}/investigation; "Write my report" and "Keep digging" are the two posts. None of these throws: a read
 * that fails is null (the page keeps what it shows), a post that fails is FAILED.
 */
type InvestigationClient = Pick<ContractClient, "readInvestigation">;

/** The investigation the debate is in and its report versions, oldest first; null while it cannot be read. */
export async function loadInvestigation(runId: string, client: InvestigationClient = contractClient): Promise<InvestigationReports | null> {
  try {
    return await Promise.resolve().then(() => client.readInvestigation(runId));
  } catch {
    return null;
  }
}

export type WriteReportResult =
  /** `emailed`: the server kept the person's wish to get this version by email. */
  | Readonly<{ kind: "WRITING"; reportVersion: number; waitingForDigs: number; emailed: boolean }>
  /** A finished version stands: the page offers "Keep digging", which reopens the investigation. */
  | Readonly<{ kind: "CLOSED" }>
  /**
   * V4 start step, Task 56c (item public-f25; owner answer Q20 B): a further report on a public debate waits for the reset (409
   * PUBLIC_DEBATE_WAITS_FOR_RESET): nothing started, and the page says when it can start, never that it could not confirm.
   */
  | Readonly<{ kind: "WAITS_FOR_RESET" }>
  | Readonly<{ kind: "FAILED" }>;

/** Task 56c: the report route's refusal of a further public report while new starts wait (apps/api, Task 56b). */
const REPORT_WAITS_FOR_RESET = "PUBLIC_DEBATE_WAITS_FOR_RESET";

/** "Write my report": closes the investigation and numbers the version being written (a second press: the same one). */
export async function writeReport(runId: string, client: Pick<ContractClient, "writeReport"> = contractClient,
  options: Readonly<{ emailReport?: boolean }> = {}): Promise<WriteReportResult> {
  try {
    // The report by email: a press with the box unticked sends the body it always sent.
    const answer = await throughSignIn(async () => options.emailReport === true ? client.writeReport(runId, { emailReport: true }) : client.writeReport(runId),
      { again: { call: "writeReport", args: [runId, options.emailReport === true] } });
    if ("state" in answer) return { kind: "WRITING", reportVersion: answer.report_version, waitingForDigs: answer.waiting_for_digs, emailed: answer.email_report === true };
    return { kind: "CLOSED" };
  } catch (failure) {
    if (failure instanceof ContractHttpError && failure.status === 409 && failure.serverCode === REPORT_WAITS_FOR_RESET) return { kind: "WAITS_FOR_RESET" };
    return { kind: "FAILED" };
  }
}

/** W4-4: what became of a press of "Add to researched". READING: kept, the answer will say the outcome. */
export type AddResearchedResult = "READING" | "WAITS_FOR_RESET" | "TRY_AGAIN";

/** "Add to researched" on one of a path's other pages (a path's id on the map may carry "#2": the position is what the server knows). */
export async function addToResearched(runId: string, pathId: string, pageRef: string, client: Pick<ContractClient, "addToResearched"> = contractClient): Promise<AddResearchedResult> {
  const position = pathId.replace(/#[0-9]+$/u, "");
  try {
    const answer = await throughSignIn(async () => client.addToResearched(runId, { position_ref: position, page_ref: pageRef }),
      { again: { call: "addToResearched", args: [runId, position, pageRef] } });
    if ("state" in answer) return "READING";
    return answer.error === "WEB_RESEARCHED_WAITS_FOR_RESET" ? "WAITS_FOR_RESET" : "TRY_AGAIN";
  } catch {
    return "TRY_AGAIN";
  }
}

export type ReopenResult = Readonly<{ kind: "OPEN" }> | Readonly<{ kind: "WRITING" }> | Readonly<{ kind: "FAILED" }>;

/** "Keep digging": reopens a closed investigation; refused (nothing changed) while a version is being written. */
export async function reopenInvestigation(runId: string, client: Pick<ContractClient, "reopenInvestigation"> = contractClient): Promise<ReopenResult> {
  try {
    const answer = await throughSignIn(async () => client.reopenInvestigation(runId), { again: { call: "reopenInvestigation", args: [runId] } });
    return "state" in answer ? { kind: "OPEN" } : { kind: "WRITING" };
  } catch {
    return { kind: "FAILED" };
  }
}

export type FinishedReportVersion = Extract<InvestigationReportVersion, { state: "READY" | "READY_WITH_RESERVATION" }>;

/** The current (newest finished) version, or null before any. */
export function currentReportVersion(read: InvestigationReports | null): FinishedReportVersion | null {
  if (read === null || read.current === null) return null;
  const version = read.versions.find((candidate) => candidate.report_version === read.current);
  return version !== undefined && (version.state === "READY" || version.state === "READY_WITH_RESERVATION") ? version : null;
}
