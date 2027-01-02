import { lateIsNull } from "../lateIsNull.js";
import type { ContractClient, DigLinks, InvestigationReports, RunTotals, RunVisibility } from "@debateai/contract";
import type { MessageCatalog } from "../i18n/translate.js";
import { mergeDigLinks, readDigRecords } from "./accountMemory.js";
import { ownWords, parseDigDetail, sameParentText } from "./askText.js";
import { digLinksFor, readQuestionIndex, type IndexEntry } from "./digIndex.js";
import { loadDigView, loadInvestigation, loadV4, type V4Load } from "./load.js";
import { buildV4Map } from "./mapModel.js";
import type { DigView } from "./types.js";

/*
 * The report page's first read, made by the page's server with the session cookie (screen flicker check, 1 Jan 2027). The report
 * page's browser code reads the debate, its report versions, the account's question list, the dig records and each dig, one
 * after another, and showed four waiting views in a row meanwhile. Read here with the same functions, the report is in the
 * page the server sends. Only a whole read is handed over: a debate that is finished, whose address is the report's own, with
 * no version being written. Anything else hands over nothing, and the browser reads as before.
 */

/** A finished debate as its first read says it. */
export type ServedLoad = Extract<V4Load, { kind: "SERVED" }>;

/** What the browser would have read before it could draw the report. */
export type ReportFirstRead = Readonly<{
  load: ServedLoad;
  investigation: InvestigationReports;
  /** The rows of the account's question list that can place this debate's digs (digIndexFor), not the whole list. */
  index: readonly IndexEntry[];
  /** The dig records; null when they could not be read (the digs found by text stay, as in the browser). */
  records: DigLinks | null;
  /** Each dig's follow-up by its run id; null for one that could not be read. */
  views: readonly (readonly [string, DigView | null])[];
  /** The totals line's read, only beside a current report (the cover shows it); null when it failed or came late. */
  totals: RunTotals | null;
  /**
   * The debate's visibility read, for the public mark under its question; null when it could not be read. As it was read: the module
   * that says the stage from it holds the page's hooks, which a server file cannot load, so the page says it (publicStageOf).
   */
  visibility: RunVisibility | null;
}>;

type FirstReadClient = Pick<ContractClient,
  "readRun" | "readRunAnswer" | "readAnswer" | "readAnswerStory" | "readInvestigation" | "readAnswerIndex" | "readDigLinks" | "recordDigLink" | "readRunCalls" | "readRunVisibility">;

/**
 * How long the page waits for the totals line's read (ms), as the debate's own page does (app/debates/[id]/page.tsx): the line is
 * an extra, so the report is never held for it.
 */
const TOTALS_WAIT_MS = 400;

/** The totals line's read; null when it fails or takes longer than TOTALS_WAIT_MS. */
export function readReportTotals(runId: string, client: Pick<ContractClient, "readRunCalls">): Promise<RunTotals | null> {
  return lateIsNull(Promise.resolve().then(() => client.readRunCalls(runId)).then((calls) => calls.totals ?? null, () => null), TOTALS_WAIT_MS);
}

/**
 * The rows of the question list that digLinksFor reads for this debate: its own row, the rows that are digs of a question with
 * its words, and every row one of those digs could have been started from. digLinksFor gives the same links from these rows as
 * from the whole list, so the page is handed a few rows and not an account's whole history.
 */
export function digIndexFor(parentRunId: string, parentQuestionLine: string, index: readonly IndexEntry[], catalog: MessageCatalog): readonly IndexEntry[] {
  const parentWords = ownWords(parentQuestionLine);
  const named = index.flatMap((entry) => {
    if (entry.runId === parentRunId) return [];
    const dig = parseDigDetail(entry.questionLine, catalog);
    return dig !== null && sameParentText(dig.parentQuestion, parentWords) ? [dig.parentQuestion] : [];
  });
  return index.filter((entry) => {
    if (entry.runId === parentRunId) return true;
    const dig = parseDigDetail(entry.questionLine, catalog);
    if (dig !== null && sameParentText(dig.parentQuestion, parentWords)) return true;
    const words = ownWords(entry.questionLine);
    return named.some((parentQuestion) => sameParentText(parentQuestion, words));
  });
}

/**
 * The report's first read, or null when any part of it is not there to hand over. Never throws: a failed read hands over
 * nothing and the browser asks itself. `catalog`: the reader's V4 catalogue, which the digs' question lines are read with.
 */
export async function readReportFirst(id: string, client: FirstReadClient, catalog: MessageCatalog): Promise<ReportFirstRead | null> {
  try {
    // The reads that need only the address go side by side; the digs need the debate and the list first.
    const [load, investigation, whole, records, visibility] = await Promise.all([
      loadV4(id, client, { answerBeside: true }),
      loadInvestigation(id, client),
      readQuestionIndex(client, { untilRunId: id }),
      readDigRecords(id, client).catch(() => null),
      Promise.resolve().then(() => client.readRunVisibility(id)).catch(() => null)
    ]);
    if (load.kind !== "SERVED" || load.runId !== id || investigation === null) return null;
    // A dig's report address moves to the first question's report, and a version being written says when it started by the
    // browser's clock: both are the browser's to draw.
    if (investigation.root_run_id !== undefined && investigation.root_run_id !== null && investigation.root_run_id.toLowerCase() !== id.toLowerCase()) return null;
    if (investigation.versions.at(-1)?.state === "WRITING") return null;
    const index = digIndexFor(id, load.answer.question_line, whole, catalog);
    const map = buildV4Map({ runId: id, answer: load.answer, story: load.story, storyGaveUp: false, ...(load.oneCompany === true ? { oneCompany: true } : {}) });
    const links = mergeDigLinks(records, digLinksFor(id, load.answer.question_line, map, index, catalog), map);
    const [views, totals] = await Promise.all([
      Promise.all(links.map(async (link): Promise<readonly [string, DigView | null]> => [link.childRunId, await loadDigView(link, client).catch(() => null)])),
      investigation.current === null ? Promise.resolve(null) : readReportTotals(id, client)
    ]);
    return { load, investigation, index, records, views, totals, visibility };
  } catch {
    return null;
  }
}
