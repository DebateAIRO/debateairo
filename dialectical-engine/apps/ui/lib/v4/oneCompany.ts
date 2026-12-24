import { ContractHttpError, type OtherCompanyChecked } from "@debateai/contract";
import type { createDebate } from "../askApi.js";
import { basisKey, type V4OpenQuestion, type V4Point } from "./types.js";

/*
 * A debate in which only AIs from one company take part, as the pages tell it.
 *  - At the ask: when only one company's AIs can be reached, the API answers an ask that does not carry the person's sign that they saw
 *    the notice with 409 ASK_ONE_COMPANY_NOTICE_REQUIRED. Nothing has started and nothing was used. The page shows the notice; "Start with
 *    one company" sends the very same ask again, with `one_company_notice: true` as its only difference (OneCompanyAsk holds what was
 *    sent); "Try again later" leaves the page as it was before Start.
 *  - At the first pickup: a debate admitted with several companies that finds only one left is stopped before any AI call, its quota
 *    given back, as the set-aside RUN_SET_ASIDE:ONE_COMPANY_AT_PICKUP. Its page says so in its own sentence, never the update's one, and
 *    offers no Continue: the person asks again.
 */

/**
 * Which companies' AIs took part in what a line speaks of: SEVERAL (no line); ONE; or one company's AIs wrote it and AIs of another joined in
 * to check it (JOINED), its answer included (JOINED_ANSWER).
 */
export type CompanyState = "SEVERAL" | "ONE" | "JOINED" | "JOINED_ANSWER";

/** The state a read's `one_company` and, beside it, its `other_company_checked` say. */
export function companyStateOf(oneCompany: boolean | undefined, otherChecked?: OtherCompanyChecked | undefined): CompanyState {
  if (oneCompany !== true) return "SEVERAL";
  return otherChecked === undefined ? "ONE" : otherChecked === "ANSWER" ? "JOINED_ANSWER" : "JOINED";
}

/** A main-answer version as a read serves it, as far as it says which companies' AIs wrote and checked it. */
export type AnswerCompanies = Readonly<{ one_company?: true | undefined; other_company_checked?: true | undefined }>;

/**
 * The state of the main answer that stands: of the version a dig wrote (`version`), what that version says; of the first answer (none), what
 * the debate's read says another company's AIs checked. Asked only where the answer carries a one-company note.
 */
export function answerStateOf(version: AnswerCompanies | null | undefined, otherChecked: OtherCompanyChecked | undefined): CompanyState {
  return version === null || version === undefined ? companyStateOf(true, otherChecked) : companyStateOf(true, version.other_company_checked === true ? "ANSWER" : undefined);
}

/**
 * Where such a line stands: the top of a running or a finished debate, over a report's words, the report's PDF, beside the answer's word,
 * over the thing the person asked for (whose settled lines carry no mark of their own) and the mark of a point that thing leaves out, on the
 * pages and in the PDF.
 */
export type CompanyLinePlace = "HEAD_RUNNING" | "HEAD_DONE" | "REPORT_WORDS" | "PDF" | "ANSWER" | "WHOLE_ANSWER" | "LEFT_OUT" | "PDF_WHOLE_ANSWER"
  | "PDF_LEFT_OUT";

const JOINED: Readonly<Record<CompanyLinePlace, string | null>> = {
  HEAD_RUNNING: "v4.oneCompany.head.runningJoined",
  HEAD_DONE: "v4.oneCompany.head.doneJoined",
  REPORT_WORDS: "v4.report.checkedMixed",
  PDF: "public.report.investigation.otherCompanyChecked",
  // The answer's own check was the writers' company's: its note stays.
  ANSWER: "v4.oneCompany.trust",
  // Both are said only where no other company's AI checked anything the answer rests on.
  WHOLE_ANSWER: null,
  LEFT_OUT: null,
  PDF_WHOLE_ANSWER: null,
  PDF_LEFT_OUT: null
};
const COMPANY_LINES: Readonly<Record<Exclude<CompanyState, "SEVERAL">, Readonly<Record<CompanyLinePlace, string | null>>>> = {
  ONE: {
    HEAD_RUNNING: "v4.oneCompany.head.running",
    HEAD_DONE: "v4.oneCompany.head.done",
    REPORT_WORDS: "v4.report.checkedOneCompany",
    PDF: "public.report.investigation.oneCompany",
    ANSWER: "v4.oneCompany.trust",
    WHOLE_ANSWER: "v4.oneCompany.answerOnlyChecked",
    LEFT_OUT: "v4.oneCompany.agreedLeftOut",
    PDF_WHOLE_ANSWER: "public.report.investigation.oneCompanyAnswer",
    PDF_LEFT_OUT: "public.report.investigation.oneCompanyLeftOut"
  },
  JOINED,
  JOINED_ANSWER: { ...JOINED, ANSWER: "v4.oneCompany.trustJoined" }
};

/** The one line of a place that says which companies' AIs took part (PDF: a key of the public catalogue); null: nothing to say there. */
export function companyLineKey(state: CompanyState, place: CompanyLinePlace): string | null {
  return state === "SEVERAL" ? null : COMPANY_LINES[state][place];
}

/**
 * What a one-company debate no AI could check says in place of its head's line, on its finished pages and its report's cover (HEAD_DONE) and in
 * the report's PDF (PDF, a key of the public catalogue): only who took part. The other line also says that an AI of the company checked it, and
 * here none could.
 */
const UNCHECKED_HEAD: Readonly<Record<"HEAD_DONE" | "PDF", string>> = {
  HEAD_DONE: "v4.oneCompany.head.unchecked",
  PDF: "public.report.investigation.oneCompanyUnchecked"
};

/**
 * A finished debate's one-company line at its head or in the PDF; `unchecked`: no AI could check its answer. Where another company's AIs had
 * joined in there is none then: their line says that they checked the debate, and "only one company took part" would be untrue.
 */
export function companyHeadKey(state: CompanyState, place: "HEAD_DONE" | "PDF", unchecked: boolean): string | null {
  if (!unchecked) return companyLineKey(state, place);
  return state === "ONE" ? UNCHECKED_HEAD[place] : null;
}

/**
 * What a running debate says while its answer is being checked: other AIs check it, or, in a debate of one company, only that it is checked
 * once more. Who checks there is not said: no read knows it while the check runs, since another company's AI may be back, or gone again.
 */
export function checkingAnswerKey(run: Readonly<{ one_company?: true | undefined }>): string {
  return run.one_company === true ? "v4.oneCompany.checking.onceMore" : "v4.paths.checkingEndGame";
}

/** The grey mark's words, on every surface that shows a point. */
export const SAME_COMPANY_MARK_KEY = "v4.trust.sameCompany" as const;

/** What the grey mark means, in one line: on a page that explains its marks and shows a point with it. */
export const SAME_COMPANY_MEANING_KEY = "v4.trust.sameCompanyMeaning" as const;

/** Why a point carries its word, naming who checked THIS point; null when there is nothing to say. */
export function pointBasisKey(point: Pick<V4Point, "basis" | "sameCompany">): string | null {
  if (point.basis === null) return null;
  return point.sameCompany === true && (point.basis === "DISPUTED" || point.basis === "COULD_NOT_CHECK")
    ? `v4.basis.sameCompany.${point.basis}` : basisKey(point.basis);
}

/** Why an open question is open; a still-argued point says who disagreed with it, or could not tell. */
export function whyOpenKey(question: Pick<V4OpenQuestion, "kind" | "sameCompany">): string {
  return question.kind === "STILL_ARGUED" && question.sameCompany === true ? "v4.panel.whyOpen.sameCompany.STILL_ARGUED" : `v4.panel.whyOpen.${question.kind}`;
}

/**
 * What "Still argued" means on a page that explains its words, from the points it shows: who disagreed with them, or could not tell, is the
 * writers' own company only when it was so for every one of them; with no point to read it from (a report keeps none of who checked), the
 * debate's own fact says it. Where some were checked by the writers' company and some by another's, or where nothing says by which in a debate
 * another company joined in to check: the AI that checked it, whichever it was. Any other page: the words of every debate.
 */
export function stillArguedMeaningKey(points: readonly Pick<V4Point, "trust" | "sameCompany">[], oneCompany: boolean, otherChecked?: OtherCompanyChecked | undefined): string {
  const argued = points.filter((point) => point.trust === "STILL_ARGUED");
  const own = argued.filter((point) => point.sameCompany === true).length;
  if (oneCompany && (argued.length === 0 ? otherChecked !== undefined : own > 0 && own < argued.length)) return "v4.report.word.joined.STILL_ARGUED";
  const same = argued.length === 0 ? oneCompany : own === argued.length;
  return same ? "v4.report.word.sameCompany.STILL_ARGUED" : "v4.report.word.STILL_ARGUED";
}

/** Who checked a point, as far as the point itself says it. */
type CheckedPoint = Readonly<{ trust: V4Point["trust"]; basis?: V4Point["basis"]; mark?: V4Point["mark"]; sameCompany?: true }>;

const sameCompanyChecked = (point: CheckedPoint): boolean => point.sameCompany === true || point.mark !== undefined;
/** A sure word is only ever another company's check; "Still argued" is one when the point says what it rests on. "Didn't hold" is no check. */
const otherCompanyChecked = (point: CheckedPoint): boolean => !sameCompanyChecked(point) && (point.trust === "SURE" || point.trust === "SURE_FOR_CASE"
  || (point.trust === "STILL_ARGUED" && point.basis !== undefined && point.basis !== null));

/**
 * What another company's AIs checked, on a report of a debate one company wrote: as the debate's read says, or, where the read says nothing,
 * as one of the report's points shows (a dig's points are only there), so the report's cover and its words agree.
 */
export function otherCheckedOnReport(points: readonly CheckedPoint[], otherChecked: OtherCompanyChecked | undefined): OtherCompanyChecked | undefined {
  return otherChecked ?? (points.some(otherCompanyChecked) ? "SOME" : undefined);
}

/**
 * Over what a path settled: "settled" is said of what AIs of different companies agreed on. On a one-company debate's path, and as long as no
 * other company's AI checked a point of it, that its AIs agreed.
 */
export function partSettledKey(path: Readonly<{ oneCompany?: true | undefined; points: readonly CheckedPoint[] }>): string {
  return path.oneCompany === true && !path.points.some(otherCompanyChecked) ? "v4.oneCompany.partAgreed" : "v4.paths.partSettled";
}

/**
 * Over the report's words, who checked the points it stands on: every point a second AI (another company's) checked, unless a point says
 * otherwise. In a debate one company wrote, the same company's AI alone, or, once another company's checked something in it, both. In a
 * debate of several companies where some points only the writer's own company checked: only what the grey marks mean, for a second AI did
 * not check each point there.
 */
export function reportCheckedKey(points: readonly CheckedPoint[], oneCompany: boolean, otherChecked?: OtherCompanyChecked | undefined): string {
  if (oneCompany) return companyLineKey(companyStateOf(true, otherCheckedOnReport(points, otherChecked)), "REPORT_WORDS")!;
  return points.some(sameCompanyChecked) ? "v4.report.checkedSomeSameCompany" : "v4.report.checkedSecondAi";
}

/** Over a point's reasons: whose they are. */
export function pointReasonsKey(point: Pick<V4Point, "sameCompany">): string {
  return point.sameCompany === true ? "v4.panel.reasonsSameCompany" : "v4.panel.reasons";
}

/** The API's refusal of an ask whose admitted panel is one company, sent without the notice's sign. */
export const ASK_ONE_COMPANY_NOTICE_REQUIRED = "ASK_ONE_COMPANY_NOTICE_REQUIRED" as const;

/** The failure code of a debate stopped at its first pickup because only one company's AIs could be reached. */
export const ONE_COMPANY_AT_PICKUP = "RUN_SET_ASIDE:ONE_COMPANY_AT_PICKUP" as const;

/** The runner stores a failure thrown out of a work item wrapped in this; both forms are read the same way (lib/v3/runFailure.ts). */
const RUNNER_WRAPPER = "RUNNER_EXECUTION_FAILED:";

/** Whether an ask was refused for the one-company notice (409 ASK_ONE_COMPANY_NOTICE_REQUIRED). Nothing started, nothing was used. */
export function isOneCompanyNoticeRequired(error: unknown): boolean {
  return error instanceof ContractHttpError && error.status === 409 && error.serverCode === ASK_ONE_COMPANY_NOTICE_REQUIRED;
}

/** Whether a failed run was stopped at its first pickup because only one company's AIs could be reached. Only the exact code counts. */
export function isOneCompanyAtPickup(reason: string | null | undefined): boolean {
  if (typeof reason !== "string") return false;
  const code = reason.trim();
  return (code.startsWith(RUNNER_WRAPPER) ? code.slice(RUNNER_WRAPPER.length) : code) === ONE_COMPANY_AT_PICKUP;
}

/**
 * The ask the API held for the notice, exactly as it was sent (createDebate's arguments), so "Start with one company" sends the same
 * question, settings, choices and date again, with only the notice's sign added. Kept in the page's memory only, never stored.
 */
export type OneCompanyAsk = Readonly<{ args: Parameters<typeof createDebate> }>;

/** The same ask with the notice's sign: `oneCompanyNotice` added to its lane, every other argument as it was sent. */
export function withOneCompanyNotice(args: Parameters<typeof createDebate>): Parameters<typeof createDebate> {
  const [line, config, token, client, language, parent, purposeLines, lane, startLane] = args;
  const noticed = { ...(lane ?? {}), oneCompanyNotice: true as const };
  return startLane === undefined
    ? [line, config, token, client, language, parent, purposeLines, noticed]
    : [line, config, token, client, language, parent, purposeLines, noticed, startLane];
}
