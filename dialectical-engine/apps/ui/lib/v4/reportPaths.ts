import { mainAnswerTrustWordOf, oneCompanyMainTrustWordOf, type TrustWord } from "@debateai/contract";
import { pathTrustWord } from "../report/pathTrust.js";
import { oneCompanyWord } from "./trust.js";
import type { FinishedReportVersion } from "./load.js";

/*
 * V4 start step, Task 55c (report-f4, the owner's "All in this build"; r2-20 A, r2-1 A): what the report page reads from a
 * version's stored paths, by code alone (no AI, nothing guessed).
 *  - The paths come in the stored tree order (apps/runner/src/investigation-close.ts: "nested to level 10 in tree order"; the
 *    dossier's reportPathsOf lists a first-debate path, then the paths of the digs under it). So each first-level path groups
 *    with the deeper paths after it, the paths dug later, which the page folds under it ("Updated by your dig"). A deeper path
 *    before any first-level path has no row to sit under: it is its own group.
 *  - Task 55f: a dig on the MAIN QUESTION comes after the last path's own digs, so the stored order alone would fold it under the
 *    last path. Each row such a dig adds, and each row dug from it, says so (`under: "QUESTION"`); those rows are one group after
 *    every path, with no row of its own (the question is the page's title), in its own fold ("Dug from your question"). A version
 *    written before the mark reads as it always did.
 *  - "Your point of view": the person's own words on a path and the verdict on them. On a path debate's first-level path they
 *    are its `own` (Task 55b: the newest dig's verdict on that path, else its answer so far's; null before any). On a dig's
 *    first path they are the dig's own words beside the dig's verdict (R22's, which has no scope: it is about the path). With
 *    no verdict stored the page shows the words and that they were weighed as theirs, and no verdict line.
 *  - A row's one trust word (r2-20): a path debate's first-level path keeps its answer so far's word (Task 55b), the word its
 *    map shows, which an earlier version keeps too; any other path's word is the peer's evidence rule (lib/report/pathTrust.ts).
 */

/** One path as a finished version keeps it (an earlier version keeps only its line, summary, fate, level, and Task 55b's members). */
export type VersionPath = NonNullable<FinishedReportVersion["paths"]>[number];
/** A first-level path and the paths dug later under it, in the stored order; first null (Task 55f): the digs on the main question. */
export type ReportPathGroup = Readonly<{ first: VersionPath | null; dug: readonly VersionPath[] }>;
/** The person's own words on a path, and the verdict on them (outcome null: none stored yet; then `reason` is null too). */
export type OwnView = Readonly<{
  words: readonly string[];
  outcome: "HELPED" | "DID_NOT_HELP" | "NOT_SETTLED" | null;
  scope: "PATH" | "MAIN_QUESTION";
  reason: string | null;
}>;

/**
 * Task 55f: the stored paths apart from the digs on the main question, each part in the stored order. A marked row is such a dig's, or
 * one dug from it; an unmarked row keeps its place in the tree, a dig the walk did not reach too, at any level (review of Task 55f: it
 * may follow the question's rows deeper than they are, so only the mark decides). The PDF (lib/report/investigationReportModel.ts) reads
 * the same split.
 */
export function apartFromQuestion<P extends Readonly<{ under?: "QUESTION" | undefined }>>(paths: readonly P[]):
  Readonly<{ tree: readonly P[]; question: readonly P[] }> {
  return Object.freeze({
    tree: Object.freeze(paths.filter((path) => path.under !== "QUESTION")),
    question: Object.freeze(paths.filter((path) => path.under === "QUESTION"))
  });
}

/**
 * Each first-level path with the deeper paths after it; a deeper path before any first-level path is its own group. Task 55f: the digs
 * on the main question, with the paths dug from them, are one last group with no first path.
 */
export function versionPathGroups(paths: readonly VersionPath[]): readonly ReportPathGroup[] {
  const { tree, question } = apartFromQuestion(paths);
  const groups: Array<{ first: VersionPath; dug: VersionPath[] }> = [];
  for (const path of tree) {
    const open = groups.at(-1);
    if (path.level > 0 && open !== undefined && open.first.level === 0) open.dug.push(path);
    else groups.push({ first: path, dug: [] });
  }
  const shown: ReportPathGroup[] = groups.map((group) => Object.freeze({ first: group.first, dug: Object.freeze(group.dug) }));
  if (question.length > 0) shown.push(Object.freeze({ first: null, dug: question }));
  return Object.freeze(shown);
}

/** The person's own words on this path with the verdict on them, or null when the path holds none of theirs. */
export function ownViewOf(path: VersionPath): OwnView | null {
  if (path.own !== undefined) {
    const view = path.own.view;
    return Object.freeze({ words: path.own.own_words, outcome: view?.outcome ?? null, scope: view?.scope ?? "PATH", reason: view?.reason ?? null });
  }
  if (path.dig !== undefined && path.dig.own_words.length > 0) {
    const view = path.dig.view;
    return Object.freeze({ words: path.dig.own_words, outcome: view?.outcome ?? null, scope: "PATH", reason: view?.reason ?? null });
  }
  return null;
}

/** The approved verdict line's key (draft 5.3): by outcome and scope, one line for NOT_SETTLED; null with no verdict stored. */
export function ownViewLineKey(view: OwnView): string | null {
  if (view.outcome === null) return null;
  return view.outcome === "NOT_SETTLED" ? "v4.view.NOT_SETTLED" : `v4.view.${view.outcome}.${view.scope}`;
}

/**
 * The answer's own trust word as a version kept it: from the words its path debate's first-level paths had when it was written, by the
 * rule the map's answer card reads (the contract's mainAnswerTrustWordOf), so a report's cover and the map say the same of one answer.
 * Null: the version keeps no such path (not a path debate, or written before the paths kept their words), or none of them has a word;
 * the cover then counts the points (or draws only their shades, when the answer is one company's over several companies' points).
 * `oneCompany`: one company's AIs wrote the debate, so a sure word is withheld, and a path with no word may be one whose word is: it stands,
 * so the answer never reads "Didn't hold" because another path fell (the contract's oneCompanyMainTrustWordOf). A version does not say
 * which of its paths failed: a path with no word counts as standing.
 */
export function versionAnswerWord(paths: readonly VersionPath[] | undefined, oneCompany = false): TrustWord | null {
  const chosen = (paths ?? []).filter((path) => path.path_id !== undefined);
  if (!oneCompany) return mainAnswerTrustWordOf(chosen.map((path) => path.trust ?? null));
  // "Didn't hold" is a fallen path's word, given with no check: it says nothing of whether the points were checked.
  const checked = (paths ?? []).some((path) => (path.points ?? []).some((point) => point.mark !== undefined || (point.trust !== null && point.trust !== "DIDNT_HOLD")));
  return oneCompanyMainTrustWordOf(chosen.map((path) => ({ state: "READY" as const, trust: oneCompanyWord(path.trust ?? null) })), checked);
}

/**
 * A row's one trust word: the stored word of a path debate's first-level path when it has one, else the evidence rule. `oneCompany`: a sure
 * word is withheld, so it never comes back from the path's points.
 */
export function versionPathWord(path: VersionPath, oneCompany = false): TrustWord | null {
  const word = path.trust ?? pathTrustWord(path.fate, (path.points ?? []).map((point) => point.trust));
  return oneCompany ? oneCompanyWord(word) : word;
}
