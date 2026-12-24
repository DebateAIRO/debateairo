import {
  checkedBySameCompany, oneCompanyTrustWord, trustOfPoint,
  type Answer, type AnswerStory, type InvestigationReportPath, type OtherCompanyChecked, type PathRewrite, type PublicTrustCounts, type TrustMark
} from "@debateai/contract";
import type { AnswerCompanies } from "./oneCompany.js";
import { TRUST_WORDS, type TrustCounts, type TrustWord, type V4Map, type V4Path, type V4Point } from "./types.js";
import { ranOnFree, sourcesOf } from "./web.js";

/*
 * V4 initial (2026-10-28): the four trust words (row D decision 2), worked out from today's V3 answer. W4-8 (owner Q-D3):
 * the rule now lives in the contract (`trustOfPoint`, packages/contract/src/web.ts), the one the server also works out a
 * rewritten path's words with, so the page and the server never differ. First-version mapping, to be revalidated by the
 * owner:
 *   the position of a ready story path whose fate is FELL  → DIDNT_HOLD / FELL (fix wave 1, Decision B)
 *   no second-AI review                           → no word yet (decision 6: left out of the groups and the bar)
 *   dispute                                       → STILL_ARGUED / DISPUTED
 *   cannot-assess                                 → STILL_ARGUED / COULD_NOT_CHECK
 *   agree, by the writer's own company            → no word, the grey mark SAME_COMPANY_AGREED (its own group and count)
 *   agree, not FRESH                              → SURE_FOR_CASE / AGREED_BUT_DATED (asOf = relevant_as_of)
 *   agree, REASONING                              → SURE_FOR_CASE / ARGUED_AND_AGREED
 *   agree, LOOKED_UP or RAN, no checked flag      → SURE_FOR_CASE / LOOKED_UP_AND_AGREED
 *   agree, the server's checked looked-up flag    → SURE / WEB_CHECKED_AND_AGREED (never on Free)
 * Perplexity plan W2-6 (owner, 30 Oct): "Sure" only on a point resting on a page this debate looked up — the server's
 * `looked_up_checked` (its locator is one of its own checked extracts) — with the second AI agreeing and the point fresh.
 * Without the flag a point is at most "Sure, for the case named": a remembered citation, a worked sum, and every debate
 * served before R22 (owner Q17: old debates get the new rule). Free never searches and never shows "Sure".
 * Edges are not read (DATA-1/RULES-2): serve sends "defeat" only at edges, and node.defeater_refs means "an objection
 * was recorded", not "it won" (morning question). No other point is marked DIDNT_HOLD tonight.
 * Scores (base_score, final_strength) are never read here: no number from the engine reaches a V4 page.
 */

/** Decision B: the position nodes of a ready story's FELL paths (none without a ready story body). */
export function fellPositionsOf(story: AnswerStory | null): ReadonlySet<string> {
  const fell = new Set<string>();
  if (story === null || story.story === null) return fell;
  if (story.status !== "READY" && story.status !== "READY_WITH_RESERVATION") return fell;
  for (const path of story.story.short.paths) {
    if (path.fate === "FELL") fell.add(path.position_ref);
  }
  return fell;
}

/**
 * Every point of the answer with its trust word, keyed by node id, in the answer's order (first copy of an id wins).
 * `story` (optional) adds Decision B: a FELL path's position does not hold, whatever its review said. W4-6: `fell`, when
 * given, names those positions instead (the map's own fates: a dig's paths, and a path a dig rewrote to fall or to stand).
 */
export function pointsOf(answer: Answer, story: AnswerStory | null = null, fellPositions?: ReadonlySet<string>, oneCompany = false)
  : ReadonlyMap<string, V4Point> {
  const fell = fellPositions ?? fellPositionsOf(story);
  return pointsOfNodes(answer.nodes, { free: ranOnFree(answer), fell, ...(oneCompany ? { oneCompany: true } : {}) });
}

/** A node as the trust rule and the page read it: an answer's node, or a public snapshot's (its review carries the same outcome and reasons). */
export type PointNode = Pick<Answer["nodes"][number],
  "node_id" | "claim" | "way_of_knowing" | "staleness_state" | "relevant_as_of" | "sources" | "looked_up_checked">
  & Readonly<{
    /** Who wrote it and who checked it, by company: read for that alone, never shown from here. Absent: not read. */
    maker_lineage?: Readonly<{ maker: string }> | null | undefined;
    review: Readonly<{ outcome: string; reasons: readonly string[]; reviewer_lineage?: Readonly<{ maker: string }> | null | undefined }> | null;
  }>;

/**
 * The same points from any list of nodes, keyed by node id in their order (first copy of an id wins): the own map's
 * answer above, and a public debate's published tree (public-d1 A, owner review 3 Nov), so both pages word a point by
 * one rule and show its sources the same way. `free`: the debate ran on Free; `fell`: the positions of paths that FELL;
 * `oneCompany`: one company's AIs wrote the debate, read only for a point whose two companies cannot be told: who checked each point decides.
 */
export function pointsOfNodes(nodes: readonly PointNode[], where: Readonly<{ free: boolean; fell: ReadonlySet<string>; oneCompany?: boolean }>)
  : ReadonlyMap<string, V4Point> {
  const points = new Map<string, V4Point>();
  for (const node of nodes) {
    if (points.has(node.node_id)) continue;
    const reasons = node.review === null ? [] : [...node.review.reasons];
    const oneCompany = where.oneCompany === true;
    const placed = trustOfPoint(node, { free: where.free, fell: where.fell.has(node.node_id), ...(oneCompany ? { oneCompany: true } : {}) });
    points.set(node.node_id, {
      id: node.node_id,
      text: node.claim,
      trust: placed.trust,
      ...(placed.mark === undefined ? {} : { mark: placed.mark }),
      ...(checkedBySameCompany(node, oneCompany) ? { sameCompany: true as const } : {}),
      basis: placed.basis,
      reasons,
      answeredBy: null,
      asOf: placed.basis === "AGREED_BUT_DATED" ? node.relevant_as_of : null,
      sources: sourcesOf(node)
    });
  }
  return points;
}

/**
 * The word of a path, or of the answer, that one company's AIs wrote: a sure word is withheld (null: the page shows no word there), whoever
 * checked its points. Never turned into "Still argued", which would say that somebody argued against points all agreed with.
 */
export function oneCompanyWord(word: TrustWord | null): TrustWord | null {
  return oneCompanyTrustWord(word, true);
}

/** Its own word withheld, never its points' words nor its counts: those say who checked each point. */
function oneCompanyPath(path: V4Path): V4Path {
  return {
    ...path,
    ...(path.trust === undefined ? {} : { trust: oneCompanyWord(path.trust) }),
    ...(path.branch === undefined ? {} : { branch: { ...path.branch, trust: oneCompanyWord(path.branch.trust) } }),
    oneCompany: true
  };
}

/**
 * A one-company debate's map (the run read's or the public read's `one_company`): the answer's own word and each path's are never "Sure" nor
 * "Sure, for the case named", whatever the stored marks say, and the map says it is one company's (`oneCompany`), so its lines can speak of
 * it. Each point keeps its own word or mark, set by who checked it (pointsOfNodes). A map of any other debate is never passed here.
 */
export function oneCompanyMap(map: V4Map): V4Map {
  return {
    ...map,
    paths: map.paths.map(oneCompanyPath),
    ...(map.mainTrust === undefined ? {} : { mainTrust: oneCompanyWord(map.mainTrust) }),
    oneCompany: true
  };
}

/**
 * A report version's paths in a one-company debate: each path's own word withheld as on the map, whatever the stored version says (the
 * report page, the public report and the PDF read them so); each point keeps its own word or mark. Absent paths stay absent.
 */
export function oneCompanyReportPaths<T extends InvestigationReportPath>(paths: readonly T[] | undefined): T[] | undefined {
  return paths?.map((path) => ({ ...path, ...(path.trust === undefined ? {} : { trust: oneCompanyWord(path.trust) }) }));
}

/**
 * The main answer as it stands was written by one company's AIs: the newest version a dig wrote carries `one_company` (the owner's
 * `Answer.main_answer.current`, the public page's `main_answer_update`). A debate with no such version stands on its first answer, whose
 * fact is the debate's own (the run read's or the public read's `one_company`), which the caller already reads.
 */
export function mainAnswerOneCompany(current: Readonly<{ one_company?: true | undefined }> | null | undefined): boolean {
  return current?.one_company === true;
}

/**
 * The main-answer version that stood at `at` (an ISO time): the newest of `history` (oldest first) written at or before it; null when
 * none was (the first answer stood). A report version is read against it, so an earlier report keeps the words of the answer it covered.
 */
export function mainAnswerVersionAt<T extends Readonly<{ updated_at: string }>>(history: readonly T[] | undefined, at: string): T | null {
  const when = Date.parse(at);
  let stood: T | null = null;
  for (const version of history ?? []) if (Date.parse(version.updated_at) <= when) stood = version;
  return stood;
}

/**
 * A several-company debate whose main answer one company's AIs rewrote (a one-company dig's version): its answer word is never "Sure" nor
 * "Sure, for the case named", as on a one-company debate, and the map says so (`answerOneCompany`), so the answer carries the one-company
 * note. The paths and points keep their words: several companies wrote them, and a rewritten path's words come capped from the server.
 */
export function answerOneCompanyMap(map: V4Map): V4Map {
  return { ...map, ...(map.mainTrust === undefined ? {} : { mainTrust: oneCompanyWord(map.mainTrust) }), answerOneCompany: true };
}

/**
 * A map whose main answer no AI could check: no word of the answer (its paths' words speak for the paths), no sentence of how sure it is, and
 * nothing that says it holds. The paths and points keep their words, set by who checked them.
 */
export function answerUncheckedMap(map: V4Map): V4Map {
  return { ...map, confidence: null, ...(map.mainTrust === undefined ? {} : { mainTrust: null }), answerOneCompany: true, answerUnchecked: true };
}

/** Whether an AI checked this point, of whichever company: it has a word, or the grey mark. */
export function pointWasChecked(point: Pick<V4Point, "trust" | "mark">): boolean {
  return point.trust !== null || point.mark !== undefined;
}

/** The labels a one-company answer may show: "Clear answer" reads "Close call", as the runner derives it (PATHS_ONE_COMPANY). */
export function oneCompanyLabel<T extends string | null>(label: T): T | "CONTESTED" {
  return label === "SUPPORTED" ? "CONTESTED" : label;
}

/**
 * Only the same company's AIs checked the answer a map stands for: the debate's (`oneCompany`), or a dig's that rewrote it (`answerOneCompany`).
 * Not one no AI could check: that is said of it instead. Nor once an AI of another company checked anything in the debate (`otherChecked`)
 * or the version of the answer that stands (`version`, one a dig wrote).
 */
export function sameCompanyAnswer(map: Readonly<Pick<V4Map, "answerOneCompany" | "answerUnchecked">>, oneCompany: boolean,
  otherChecked: OtherCompanyChecked | undefined, version: AnswerCompanies | null | undefined): boolean {
  if (otherChecked !== undefined || version?.other_company_checked === true) return false;
  return oneCompany || (map.answerOneCompany === true && map.answerUnchecked !== true);
}

/**
 * The label of an answer as its pages and its PDF say it: "Close call" in place of "Clear answer" for one no AI could check (its end game's
 * `unchecked`), since the label is worked out from the paths before the answer is written.
 */
export function labelOfAnswer<T extends string | null>(answer: Readonly<{ end_game?: Readonly<{ unchecked?: true | undefined }> | undefined }>, label: T): T | "CONTESTED" {
  return answer.end_game?.unchecked === true ? oneCompanyLabel(label) : label;
}

/**
 * A public list row's label: "Close call" in place of "Clear answer" when the answer its page shows now was rewritten by a dig of one
 * company (the row's `main_answer_one_company`), or no AI could check it (`answer_unchecked`); else the label as stored. A one-company debate's own label already comes derived that
 * way from the runner. Only for rows: a page that shows the first answer (the classic pages) keeps that answer's own label.
 */
export function rowLabelOf<T extends string | null>(row: Readonly<{ main_answer_one_company?: true | undefined; answer_unchecked?: true | undefined }>, label: T): T | "CONTESTED" {
  return row.main_answer_one_company === true || row.answer_unchecked === true ? oneCompanyLabel(label) : label;
}

/** Every trust word a map shows: its points', its paths' and its answer's. */
export function wordsOfMap(map: V4Map): ReadonlySet<TrustWord> {
  const words = new Set<TrustWord>();
  const add = (word: TrustWord | null | undefined): void => { if (word !== null && word !== undefined) words.add(word); };
  for (const point of map.points) add(point.trust);
  for (const path of map.paths) {
    add(path.trust);
    for (const point of path.points) add(point.trust);
  }
  add(map.mainTrust);
  return words;
}

/** Every trust word a report version's paths show: each path's own word, its points' words, and a fell path's "Didn't hold". */
export function wordsOfReportPaths(paths: readonly InvestigationReportPath[] | undefined): ReadonlySet<TrustWord> {
  const words = new Set<TrustWord>();
  for (const path of paths ?? []) {
    if (path.trust !== undefined && path.trust !== null) words.add(path.trust);
    if (path.fate === "FELL") words.add("DIDNT_HOLD");
    for (const point of path.points ?? []) if (point.trust !== null) words.add(point.trust);
  }
  return words;
}

export function emptyCounts(): TrustCounts {
  return { SURE: 0, SURE_FOR_CASE: 0, STILL_ARGUED: 0, DIDNT_HOLD: 0 };
}

/** How many points carry each word, how many nobody checked, and (absent when none) how many carry the grey mark: each point in one count. */
export type PointCounts = Readonly<{ counts: TrustCounts; unchecked: number; sameCompanyAgreed?: number }>;

/** A number of grey points as a map, a path or a dig holds it: absent when there is none. */
export function sameCompanyCount(agreed: number | undefined): Readonly<{ sameCompanyAgreed?: number }> {
  return agreed === undefined || agreed === 0 ? {} : { sameCompanyAgreed: agreed };
}

/** Counts per trust word; points no second AI has checked are counted apart (decision 6), and so are those that carry the grey mark. */
export function countTrust(points: readonly Pick<V4Point, "trust" | "mark">[]): PointCounts {
  const counts: Record<TrustWord, number> = { ...emptyCounts() };
  let unchecked = 0;
  let agreed = 0;
  for (const point of points) {
    if (point.trust !== null) counts[point.trust] += 1;
    else if (point.mark === "SAME_COMPANY_AGREED") agreed += 1;
    else unchecked += 1;
  }
  return { counts, unchecked, ...sameCompanyCount(agreed) };
}

/**
 * W4-8 (owner Q-D3): a rewritten path's counts, from the words the server worked out for it (its own points plus the dig's
 * points its newest finished rewrite rests on); null when that rewrite carries none (served before W4-8, or its points
 * were not read), and for a path no dig rewrote: the page then counts the path's own points, as before.
 */
export function servedRewriteCounts(history: readonly PathRewrite[] | undefined): PointCounts | null {
  const newest = (history ?? []).filter((rewrite) => rewrite.state === "READY" || rewrite.state === "READY_WITH_RESERVATION").at(-1);
  if (newest === undefined || !("trust" in newest) || newest.trust === undefined) return null;
  return countTrust(newest.trust.map((point) => ({ trust: point.word, ...(point.mark === undefined ? {} : { mark: point.mark }) })));
}

/** A point's word as the server gave it, and its grey mark when it carries one. */
export type ServedPointWord = Readonly<{ word: TrustWord | null; mark?: TrustMark }>;

/** W4-8: the word (or the grey mark) the server gave each point of a path's newest finished rewrite, by node id (none when it gave none). */
export function servedRewriteWords(history: readonly PathRewrite[] | undefined): ReadonlyMap<string, ServedPointWord> {
  const newest = (history ?? []).filter((rewrite) => rewrite.state === "READY" || rewrite.state === "READY_WITH_RESERVATION").at(-1);
  if (newest === undefined || !("trust" in newest) || newest.trust === undefined) return new Map();
  return new Map(newest.trust.map((point) =>
    [point.node_id, { word: point.word, ...(point.mark === undefined ? {} : { mark: point.mark }) }] as const));
}

/**
 * A public debate's mix as the contract's one rule counts it (publicTrustCounts, packages/contract/src/web.ts), in the page's
 * words: the public list's row reads it from the API (`trust_counts`), the public page works it out from the debate it shows.
 */
export function publicCountsOf(served: PublicTrustCounts): PointCounts {
  return {
    counts: { SURE: served.sure, SURE_FOR_CASE: served.sure_for_case, STILL_ARGUED: served.still_argued, DIDNT_HOLD: served.didnt_hold },
    unchecked: served.unchecked,
    ...sameCompanyCount(served.same_company_agreed)
  };
}

export function addCounts(a: TrustCounts, b: TrustCounts): TrustCounts {
  const sum: Record<TrustWord, number> = { ...emptyCounts() };
  for (const word of TRUST_WORDS) sum[word] = a[word] + b[word];
  return sum;
}
