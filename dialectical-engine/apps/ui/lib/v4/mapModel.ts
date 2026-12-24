import {
  canDigFromLevel,
  DigLevelSchema,
  publicAddedPathPlaceOf,
  RUN_PATH_LIMITS,
  type Answer,
  type AnswerBranch,
  type AnswerBranches,
  type AnswerStory,
  type DigSuggestion,
  type OpenNow,
  type OwnerPublicChanges,
  type PathRewrite,
  type RunPathFinding,
  type RunPathSameCompanyPoint,
  type RunPathProgress,
  type RunProjection,
  type StartPathAuthor,
  type StoryFate
} from "@debateai/contract";
import { STORY_NOT_CHECKED_RESERVATION } from "@debateai/contract";
import { runFailureCode } from "../v3/runFailure.js";
import { digResultViewOf, digRunOfPathRef, dugCardPlaces, newestRewriteResult, stillOpenId, stillOpenItems, type V4CardResult } from "./digResult.js";
import { pathSettledOf } from "./pathSettled.js";
import { joinedCount } from "./publicPage.js";
import { sameCompanyDigsOf } from "./sameCompanyDig.js";
import { pathSuggestionsFailed, pathSuggestionsOf } from "./suggestions.js";
import {
  answerOneCompanyMap, answerUncheckedMap, countTrust, emptyCounts, mainAnswerOneCompany, oneCompanyMap, pointsOf, servedRewriteCounts, servedRewriteWords,
  type PointCounts
} from "./trust.js";
import type {
  RewriteState,
  TrustWord,
  V4Branch,
  V4Map,
  V4MoreItem,
  V4OpenQuestion,
  V4Path,
  V4PathRewrites,
  V4PathTag,
  V4PathWeb,
  V4Point
} from "./types.js";
import { pathWebOf, webNoteOf } from "./web.js";

/*
 * V4 initial (2026-10-28): one served answer (+ its story, when written) as the map row D draws (R/42 §7). Paths are
 * the story's paths.
 * Dig model revision W4-6 (owner Q-D13, 31 Oct): a dig keeps its points and its answer text and writes NO story, so a
 * dig's own map never reads one: its paths are the ones its rewrite names (Q-D2: each with its line and fate), or, until
 * the rewrite is written, the positions it argued (each line the position's own claim, no fate invented). Every path a
 * dig rewrote shows its newest finished text (Answer.path_rewrites), and keeps what it said before.
 * V4 start step, Task 60 (spec 2026-11-03 §2 items 7 and 8): on a path debate (`Answer.branches`) the paths are the ones
 * the person chose before Start, in their order, each named by its path id and holding the nodes under its root. The run
 * read draws the same paths while the debate runs (`buildV4RunMap`), each filling in from its own progress, and Start's
 * 10 s draws them before any run exists (`buildV4PendingMap`, answer Q11). No path is ever made up (map-f4): an answer
 * with no story path and no branch has no path, and every point is the question's own.
 */

type StoryBody = NonNullable<AnswerStory["story"]>;

/** Local reasons for a story read that failed for a moment (V3's useAnswerStory "fail" path). */
const PASSING_STORY_FAILURES: ReadonlySet<string> = new Set(["STORY_UNREADABLE", "STORY_READ_FAILED"]);

/**
 * DATA-3/DATA-10: true when this story record is a failed read worth trying again: the server's STORY_UNREADABLE
 * answer, or a read that failed for another passing reason (loadStory's local STORY_READ_FAILED record). V3 accepts
 * it only after 4 failures in a row (STORY_POLLING.readFailureLimit). A 404, SESSION_REQUIRED or FORBIDDEN is final.
 */
export function storyReadFailed(story: AnswerStory | null): boolean {
  return story !== null && story.status === "UNAVAILABLE" && story.unavailable_reason !== null
    && PASSING_STORY_FAILURES.has(story.unavailable_reason);
}

function readyBody(story: AnswerStory | null): StoryBody | null {
  if (story === null || story.story === null) return null;
  return story.status === "READY" || story.status === "READY_WITH_RESERVATION" ? story.story : null;
}

/**
 * A read that failed for a moment (DATA-3/DATA-10) reads like "still being written" until the page stops trying,
 * as V3's story poll keeps what it showed while it retries.
 */
function storyStateOf(story: AnswerStory | null, body: StoryBody | null, gaveUp: boolean): V4Map["storyState"] {
  if (body !== null) return "READY";
  // R2TIME-3 (minimal part): a story still WRITING reads as unavailable only once the page has given up waiting (the
  // pages back off and give up only after a long wait), so the page never says it updates by itself when it no longer asks.
  if (story?.status === "WRITING") return gaveUp ? "UNAVAILABLE" : "WRITING";
  if ((story === null || storyReadFailed(story)) && !gaveUp) return "WRITING";
  return "UNAVAILABLE";
}

/**
 * Late, not lost (0242): a story still being written whose writers all failed on our side carries the reason its page words it by
 * (packages/story STORY_LATE_REASONS): the site keeps trying, or after a day the team is looking into it.
 */
function storyLateOf(story: AnswerStory | null): Pick<V4Map, "storyLate"> {
  if (story?.status !== "WRITING") return {};
  if (story.unavailable_reason === "STORY_LATE") return { storyLate: "RETRYING" };
  if (story.unavailable_reason === "STORY_LATE_TEAM") return { storyLate: "WITH_THE_TEAM" };
  return {};
}

/** Any id shaped like a node's (packages/story's STORY_NODE_ID_TEXT), in any letter case. */
const NODE_ID_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/giu;
const POINT_TOKEN = /\bP[1-9][0-9]*\b/gu;

/** After cutting tokens out: drop brackets left empty, stray separators and doubled spaces. */
function tidy(text: string): string {
  return text
    .replace(/[([]\s*(?:[,;/&]\s*)*[)\]]/gu, "")
    .replace(/([([])\s*(?:[,;]\s*)+/gu, "$1")
    .replace(/(?:\s*[,;])+\s*([)\]])/gu, "$1")
    .replace(/([,;])(?:\s*[,;])+/gu, "$1")
    .replace(/[ \t]{2,}/gu, " ")
    .replace(/[ \t]+([,.;:!?)\]])/gu, "$1")
    .replace(/([([])[ \t]+/gu, "$1")
    .replace(/^[\s,;:]+/u, "")
    .trim();
}

/**
 * DATA-4: the story's why reasons and long sections may cite points as "P3" (packages/story); V4 shows no point
 * numbers, so only the tokens the story's own point_numbers really use are cut, and ordinary words stay untouched.
 */
function withoutPointNumbers(text: string, tokens: ReadonlySet<string>): string {
  if (tokens.size === 0) return text;
  let cut = false;
  const stripped = text.replace(POINT_TOKEN, (token) => {
    if (!tokens.has(token)) return token;
    cut = true;
    return "";
  });
  return cut ? tidy(stripped) : text;
}

/** DATA-7 fallback: the critic's raw turning point may carry node ids; they are cut (no English stand-in). */
function withoutNodeIds(text: string): string {
  let cut = false;
  const stripped = text.replace(NODE_ID_TEXT, () => {
    cut = true;
    return "";
  });
  return cut ? tidy(stripped) : text.trim();
}

/** A path's open questions: its still-argued points (row D decision 9, "everything is a question"). */
export function stillArgued(points: readonly V4Point[], pathId: string | null): V4OpenQuestion[] {
  return points
    .filter((point) => point.trust === "STILL_ARGUED")
    .map((point) => ({ id: `p:${point.id}`, kind: "STILL_ARGUED" as const, text: point.text, star: false, pathId,
      ...(point.sameCompany === true ? { sameCompany: true as const } : {}) }));
}

function pathOf(id: string, fate: V4Path["fate"], line: string, points: readonly V4Point[], web?: V4PathWeb,
  suggestions: readonly DigSuggestion[] = [], suggestionsFailed = false, counted: PointCounts = countTrust(points)): V4Path {
  return {
    id, fate, line, points, ...counted, open: stillArgued(points, id),
    ...(web === undefined ? {} : { web }),
    ...(suggestions.length === 0 ? {} : { suggestions }),
    ...(suggestionsFailed ? { suggestionsFailed: true as const } : {})
  };
}

/** W3-4: this debate's dig level from its answer (`Answer.dig.level`); null when the answer does not say. */
function digLevelOf(answer: Answer): number | null {
  const level = answer.dig?.level;
  return level !== undefined && DigLevelSchema.safeParse(level).success ? level : null;
}

/**
 * One path before its points are placed: the position it stands for, its line and fate, and the nodes it holds. `node`:
 * the node it stands for (a story or dig path's position; a chosen path's root, null while it has none). `branch`: the
 * path the person chose before Start (Task 60).
 */
type PathSpec = Readonly<{
  id: string; positionRef: string; node: string | null; fate: StoryFate | null; line: string; nodeRefs: readonly string[]; branch?: V4Branch;
}>;

/** The story's paths (a repeated position gets "#2", "#3" on its id). */
function storySpecs(body: StoryBody | null): PathSpec[] {
  if (body === null) return [];
  const seen = new Map<string, number>();
  return body.short.paths.map((storyPath) => {
    const times = (seen.get(storyPath.position_ref) ?? 0) + 1;
    seen.set(storyPath.position_ref, times);
    const id = times === 1 ? storyPath.position_ref : `${storyPath.position_ref}#${times}`;
    return { id, positionRef: storyPath.position_ref, node: storyPath.position_ref, fate: storyPath.fate, line: storyPath.line,
      nodeRefs: storyPath.node_refs };
  });
}

/** W4-6: each node's parent through the answer's edges (a point attacking an edge sits with the point that edge starts from). */
function parentsOf(answer: Answer): ReadonlyMap<string, string> {
  const edgeFrom = new Map(answer.edges.map((edge) => [edge.edge_id, edge.from_node_ref]));
  const parentOf = new Map<string, string>();
  for (const edge of answer.edges) {
    const target = edge.target_kind === "NODE" ? edge.target_ref : edgeFrom.get(edge.target_ref);
    if (target !== undefined && target !== edge.from_node_ref && !parentOf.has(edge.from_node_ref)) parentOf.set(edge.from_node_ref, target);
  }
  return parentOf;
}

/**
 * W4-6: the nodes under each position, through the answer's edges, the position first, then the answer's order. A node no
 * edge leaves is a position: what the story would call a path.
 */
function positionTrees(answer: Answer): ReadonlyMap<string, readonly string[]> {
  const parentOf = parentsOf(answer);
  const rootOf = (id: string): string => {
    let at = id;
    // A loop in the edges ends the climb (each step is counted, so it cannot run on).
    for (let steps = 0; steps <= answer.nodes.length; steps += 1) {
      const up = parentOf.get(at);
      if (up === undefined) return at;
      at = up;
    }
    return at;
  };
  const trees = new Map<string, string[]>();
  const ids = [...new Set(answer.nodes.map((node) => node.node_id))];
  for (const id of ids) if (!parentOf.has(id)) trees.set(id, [id]);
  for (const id of ids) {
    if (!parentOf.has(id)) continue;
    trees.get(rootOf(id))?.push(id);
  }
  return trees;
}

/**
 * W4-6: a dig's own paths (owner Q-D2): the ones its finished rewrite names, each with its line and fate; until then the
 * positions it argued, each with its own claim and no fate. A dig writes no story (Q-D13), so none is read.
 */
function digSpecs(answer: Answer): PathSpec[] {
  const trees = positionTrees(answer);
  const rewrite = answer.dig?.rewrite ?? null;
  const named = rewrite !== null && isFinishedRewrite(rewrite) ? rewrite.dig_paths : [];
  if (named.length > 0) {
    return named.map((path) => ({
      id: path.position_ref, positionRef: path.position_ref, node: path.position_ref, fate: path.fate, line: path.line,
      nodeRefs: trees.get(path.position_ref) ?? []
    }));
  }
  const claims = new Map(answer.nodes.map((node) => [node.node_id, node.claim]));
  return [...trees.entries()].map(([id, nodeRefs]) => ({ id, positionRef: id, node: id, fate: null, line: claims.get(id) ?? "", nodeRefs }));
}

/** Task 60: the root and every node whose parents climb to it, in the answer's order (a loop in the edges ends the climb). */
function nodesUnder(answer: Answer, parentOf: ReadonlyMap<string, string>, root: string): readonly string[] {
  const under = (id: string): boolean => {
    let at = id;
    for (let steps = 0; steps <= answer.nodes.length; steps += 1) {
      const up = parentOf.get(at);
      if (up === undefined) return false;
      if (up === root) return true;
      at = up;
    }
    return false;
  };
  const ids = [...new Set(answer.nodes.map((node) => node.node_id))];
  return [root, ...ids.filter((id) => id !== root && under(id))];
}

/**
 * V4 start step, Task 60: a path debate's paths, one per chosen path in the person's order. Its id and position are its path
 * id; it holds the nodes under its root; its line is its answer so far's, else its title; its fate its answer so far's, else
 * the story's path of the same id (a dig's rewrite then moves both, as on any path).
 */
function branchSpecs(answer: Answer, branches: AnswerBranches, body: StoryBody | null): PathSpec[] {
  const parentOf = parentsOf(answer);
  const storyFates = new Map<string, StoryFate>();
  for (const storyPath of body?.short.paths ?? []) {
    if (!storyFates.has(storyPath.position_ref)) storyFates.set(storyPath.position_ref, storyPath.fate);
  }
  return branches.paths.map((branch) => {
    const text = branch.outcome?.text ?? null;
    return {
      id: branch.path_id, positionRef: branch.path_id, node: branch.root_node_id,
      fate: text?.fate ?? storyFates.get(branch.path_id) ?? null,
      line: text?.line ?? branch.title,
      nodeRefs: branch.root_node_id === null ? [] : nodesUnder(answer, parentOf, branch.root_node_id),
      branch: v4BranchOf(branch, null)
    };
  });
}

/**
 * Task 60 (owner answer Q16): a chosen path's tag: the person's own path ADDED, their rewrite EDITED, their combine
 * COMBINED, and an AI's path TOGETHER only when it puts two viewpoints or more together (else no tag).
 */
export function pathTagOf(branch: Pick<AnswerBranch, "author" | "viewpoints">): V4PathTag | null {
  if (branch.author === "PERSON_OWN_VIEW") return "ADDED";
  if (branch.author === "PERSON_EDITED") return "EDITED";
  if (branch.author === "AI_COMBINED") return "COMBINED";
  return branch.viewpoints.length >= 2 ? "TOGETHER" : null;
}

/**
 * Task 60: one chosen path as the map shows it: its answer so far (the outcome's line and summary), what changed, the point
 * of view line and its trust word, once argued; its step and dots only while it is being looked into (the run read's).
 */
export function v4BranchOf(branch: AnswerBranch, progress: RunPathProgress | null): V4Branch {
  const outcome = branch.outcome;
  return {
    order: branch.order,
    title: branch.title,
    question: branch.question,
    author: branch.author,
    tag: pathTagOf(branch),
    viewpoints: branch.viewpoints,
    state: branch.state,
    answerSoFar: outcome?.text?.line ?? null,
    summary: outcome?.text?.summary ?? null,
    whatChanged: outcome?.what_changed ?? [],
    view: outcome?.view ?? null,
    trust: outcome?.trust ?? null,
    progress: branch.state === "LOOKING" && progress !== null
      ? { step: progress.step, dots: progress.points.slice(0, RUN_PATH_LIMITS.pointsShownMax) }
      : null
  };
}

/**
 * Task 60 (journey-f1): a filled path's findings as points: each its node, its words and its word, and nothing else (first copy wins).
 * `agreed`: beside them, the points an AI of the writer's own company agreed with, each with the grey mark in place of a word.
 */
export function pointsOfFindings(findings: readonly RunPathFinding[], agreed: readonly RunPathSameCompanyPoint[] = []): readonly V4Point[] {
  const seen = new Set<string>();
  const once = <T extends Readonly<{ node_ref: string; text: string }>>(found: T, said: Pick<V4Point, "trust" | "mark" | "sameCompany">): V4Point[] => {
    if (seen.has(found.node_ref)) return [];
    seen.add(found.node_ref);
    return [{ id: found.node_ref, text: found.text, ...said, basis: null, reasons: [], answeredBy: null, asOf: null }];
  };
  return [...findings.flatMap((finding) => once(finding, { trust: finding.trust })),
    ...agreed.flatMap((point) => once(point, { trust: null, mark: "SAME_COMPANY_AGREED", sameCompany: true }))];
}

/** Task 60: "+ N more to explore", in menu order. */
function moreOf(branches: AnswerBranches | undefined): readonly V4MoreItem[] {
  return (branches?.more ?? []).map((item) => ({ id: item.more_id, title: item.title, question: item.question, isNew: item.is_new }));
}

/** W4-6: a finished rewrite (the checker passed it, or its last round left a reservation): it carries the path's new text. */
export function isFinishedRewrite(rewrite: PathRewrite): rewrite is Extract<PathRewrite, { state: "READY" | "READY_WITH_RESERVATION" }> {
  return rewrite.state === "READY" || rewrite.state === "READY_WITH_RESERVATION";
}

/**
 * 0197: a private dig's rewrite that failed on our side and is kept for a later try or another attempt: the person reads that it is
 * late, not lost (the same line as a public dig's DELAYED contribution).
 */
export function rewriteDelayed(rewrite: PathRewrite | null | undefined): boolean {
  return rewrite !== null && rewrite !== undefined && (rewrite.state === "WRITING" || rewrite.state === "FAILED") && rewrite.retry === "DELAYED";
}

/** W4-6: what became of a path's newest rewrite (draft 5.5's four states); null when no dig rewrote it (only marked below). */
export function rewriteStateOf(rewrite: PathRewrite | null | undefined): RewriteState | null {
  if (rewrite === null || rewrite === undefined) return null;
  if (rewrite.state === "WRITING") return "REWRITING";
  if (rewrite.state === "FAILED") return "FAILED";
  return rewrite.changed ? "REWRITTEN" : "NO_CHANGE";
}

/** W4-6: each path's rewrites by position, and its text now (Answer.path_rewrites; an answer from before R22 has none). */
function applyRewrites(answer: Answer, specs: readonly PathSpec[]): ReadonlyArray<PathSpec & { rewrites?: V4PathRewrites }> {
  const byPosition = new Map((answer.path_rewrites?.paths ?? []).map((path) => [path.position_ref, path]));
  return specs.map((spec) => {
    const served = byPosition.get(spec.positionRef);
    if (served === undefined) return spec;
    const rewrites: V4PathRewrites = {
      original: { line: spec.line, fate: spec.fate },
      history: served.history,
      changedBelow: served.changed_below === true
    };
    const current = served.current;
    return current === null ? { ...spec, rewrites } : { ...spec, line: current.line, fate: current.fate, rewrites };
  });
}

/** W2-6: each path gets its web part by the position that argued it (a repeated position: every copy the same). */
function placePaths(answer: Answer, specs: ReadonlyArray<PathSpec & { rewrites?: V4PathRewrites }>,
  byId: ReadonlyMap<string, V4Point>): V4Path[] {
  // W3-4: the deepest level's paths cannot be dug, so they offer no suggestions.
  const level = digLevelOf(answer);
  const diggable = level === null || canDigFromLevel(level);
  return specs.map((spec) => {
    const points: V4Point[] = [];
    const taken = new Set<string>();
    for (const ref of spec.nodeRefs) {
      const point = byId.get(ref);
      if (point === undefined || taken.has(ref)) continue;
      taken.add(ref);
      points.push(point);
    }
    // W4-8 (owner Q-D3): a rewritten path counts the words the server worked out (its own points plus the dig's points
    // its newest rewrite rests on); a path no dig rewrote, or one served without them, keeps its own points' counts.
    const path = pathOf(spec.id, spec.fate, spec.line, points, pathWebOf(answer, spec.positionRef),
      diggable ? pathSuggestionsOf(answer, spec.positionRef) : [], diggable && pathSuggestionsFailed(answer, spec.positionRef),
      servedRewriteCounts(spec.rewrites?.history) ?? countTrust(points));
    // What the newest dig that rewrote it gave back, when its rewrite kept it: its word stands where a fate word would.
    const sameCompanyDigs = sameCompanyDigsOf(spec.rewrites?.history, points);
    const result = newestRewriteResult(spec.rewrites?.history);
    return { ...path, positionRef: spec.positionRef,
      trust: pathTrustOf(spec, byId),
      ...(spec.rewrites === undefined ? {} : { rewrites: spec.rewrites }),
      ...(sameCompanyDigs.length === 0 ? {} : { sameCompanyDigs }),
      ...(spec.branch === undefined ? {} : { branch: spec.branch }),
      ...(result === null ? {} : { result }) };
  });
}

/**
 * Owner r2-20 A: a path's one trust word — the word of the point it stands for (its position). For a rewritten path the
 * word the server worked out for that point wins (W4-8), else the page's own (which already reads the path's fate now).
 * Task 60: a chosen path's word is its answer so far's, worked out from its points by the server (as the run read gave it,
 * so nothing changes when the answer lands), unless a dig's rewrite gave its root one.
 */
function pathTrustOf(spec: PathSpec & { rewrites?: V4PathRewrites }, byId: ReadonlyMap<string, V4Point>): TrustWord | null {
  const served = servedRewriteWords(spec.rewrites?.history);
  if (spec.node !== null && served.has(spec.node)) return served.get(spec.node)?.word ?? null;
  if (spec.branch !== undefined) return spec.branch.trust;
  return spec.node === null ? null : byId.get(spec.node)?.trust ?? null;
}

type TurningPoint = Readonly<{ text: string | null; alt: string | null }>;

/**
 * DATA-7: the story's checked "change" paragraph when a ready body has one, else nothing. The answer's reversal_point is never shown as
 * it (finding 41): it is the judge's own note on the strongest counterargument, not written for the reader and not what would change the
 * answer. A dig, which has no story, therefore has no such line and no such open question.
 * R2DIG-4 / R2REG-2: `alt` is the reversal_point (node ids cut) when the story has a text and the two differ: earlier pages showed it,
 * so a dig named after it still finds "w"; null otherwise.
 */
function turningPoint(answer: Answer, body: StoryBody | null): TurningPoint {
  const fromStory = body === null ? "" : body.short.change.text.trim();
  if (fromStory.length === 0) return { text: null, alt: null };
  const raw = withoutNodeIds(answer.reversal_point);
  const differs = raw.length > 0 && raw.replace(/\s+/gu, " ") !== fromStory.replace(/\s+/gu, " ");
  return { text: fromStory, alt: differs ? raw : null };
}

function rootOpen(answer: Answer, turn: string | null): V4OpenQuestion[] {
  const open: V4OpenQuestion[] = [];
  answer.residual_objections.forEach((objection, index) => {
    const text = objection.trim();
    if (text.length > 0) open.push({ id: `o:${index}`, kind: "OBJECTION", text, star: false, pathId: null });
  });
  // The id stays "w" whatever the text's source, so dig links and the page's snapshots stay stable.
  if (turn !== null) open.push({ id: "w", kind: "WOULD_CHANGE", text: turn, star: false, pathId: null });
  return open;
}

type Located = Readonly<{ question: V4OpenQuestion; pathIndex: number | null }>;

/**
 * Exactly one star when anything is open: what would change it; else the first objection; else the first still-argued
 * point under a path that held up (fully or partly); else the first open question under a path; else the first
 * still-argued point no path cites (DATA-6: those hang under the question itself).
 */
function pickStar(root: readonly V4OpenQuestion[], paths: readonly V4Path[]): Located | null {
  const turn = root.find((question) => question.kind === "WOULD_CHANGE");
  if (turn !== undefined) return { question: turn, pathIndex: null };
  const objection = root.find((question) => question.kind === "OBJECTION");
  if (objection !== undefined) return { question: objection, pathIndex: null };
  const held = firstUnder(paths, (path) => path.fate === "HELD_UP" || path.fate === "PARTLY_HELD");
  const underPath = held ?? firstUnder(paths, () => true);
  if (underPath !== null) return underPath;
  const loose = root[0];
  return loose === undefined ? null : { question: loose, pathIndex: null };
}

/** The first open question under a path that can carry the star: a point a dig left open is dug through its path, so it never does. */
function firstUnder(paths: readonly V4Path[], accept: (path: V4Path) => boolean): Located | null {
  for (const [pathIndex, path] of paths.entries()) {
    const question = path.open.find((candidate) => candidate.stillOpen === undefined);
    if (question !== undefined && accept(path)) return { question, pathIndex };
  }
  return null;
}

function starred(list: readonly V4OpenQuestion[], target: V4OpenQuestion): V4OpenQuestion[] {
  return list.map((question) => (question === target ? { ...question, star: true } : question));
}

function unstarred(list: readonly V4OpenQuestion[]): V4OpenQuestion[] {
  return list.map((question) => (question.star ? { ...question, star: false } : question));
}

/**
 * map-f5 / journey-f12 (3 Nov): exactly one star, on an open question no dig covers yet, chosen in the same order as the
 * first star (what would change the answer, then objections, then points under paths that held). When the starred
 * question is dug, the star moves on to the next one; with nothing left undug there is no star. `dug` names the open
 * questions a dig that did not fail covers. The map comes back unchanged when its star already sits there.
 */
export function restarMap(map: V4Map, dug: ReadonlySet<string>): V4Map {
  const free = (list: readonly V4OpenQuestion[]): V4OpenQuestion[] => list.filter((question) => !dug.has(question.id));
  const root = unstarred(map.open);
  const paths = map.paths.map((path) => (path.open.some((question) => question.star) ? { ...path, open: unstarred(path.open) } : path));
  const star = pickStar(free(root), paths.map((path) => ({ ...path, open: free(path.open) })));
  const before = [...map.open.map((question) => ({ question, pathIndex: null as number | null })),
    ...map.paths.flatMap((path, pathIndex) => path.open.map((question) => ({ question, pathIndex })))]
    .filter((entry) => entry.question.star);
  const same = star === null
    ? before.length === 0
    : before.length === 1 && before[0]!.question.id === star.question.id && before[0]!.pathIndex === star.pathIndex;
  if (same) return map;
  if (star === null) return { ...map, open: root, paths };
  if (star.pathIndex === null) return { ...map, open: starred(root, star.question), paths };
  const index = star.pathIndex;
  return { ...map, open: root, paths: paths.map((path, at) => (at === index ? { ...path, open: starred(path.open, star.question) } : path)) };
}

/**
 * The owner's map of a public debate (`changes`: what its page shows, GET /v1/runs/{id}/public-changes): each path a dig added from a card
 * under the main question, or from an open point of the answer, after the debate's own, at the page's text and with the page's summary of
 * it. It has no published points, so no bar; only a path that fell has a word of its own ("Didn't hold"), as on the page's map. The card it
 * came from ("w", an objection, a "+ N more" item) leaves the open ground and the "more" list: it was dug once, and the new path (with the
 * dig that made it under it, digHome) is what to dig now; an open point has no card on the map, so nothing leaves it. A reference the map
 * already has a path for is left out.
 */
function withAddedPaths(input: Readonly<{ paths: readonly V4Path[]; open: readonly V4OpenQuestion[]; more: readonly V4MoreItem[] | undefined;
  changes: OwnerPublicChanges | null | undefined }>): Readonly<{ paths: V4Path[]; open: V4OpenQuestion[]; more: readonly V4MoreItem[] | undefined }> {
  const paths = [...input.paths];
  let open = [...input.open];
  let more = input.more;
  for (const added of input.changes?.added_paths ?? []) {
    const place = publicAddedPathPlaceOf(added.position_ref);
    if (place === null || paths.some((path) => (path.positionRef ?? path.id) === added.position_ref)) continue;
    // The word the dig that added it gave back stands where the card stood.
    const result = digResultViewOf(added);
    paths.push({ ...pathOf(added.position_ref, added.fate, added.line, []), positionRef: added.position_ref,
      // The trust word says what became of the path, the result word what the dig did: a path that fell shows both.
      trust: added.fate === "FELL" ? "DIDNT_HOLD" : null, added: { place, on: added.added_on, by: added.added_by, summary: added.summary,
        ...joinedCount(added) },
      ...(result === null ? {} : { result }) });
    open = open.filter((question) => !(question.id === place && question.pathId === null));
    more = more?.filter((candidate) => candidate.id !== place);
  }
  return { paths, open, more };
}

/**
 * The cards under the main question a dig took (the read's `dug_cards`) leave the open ground and "+ N more": in its place stands what the
 * dig made (the path it added, or on a person's own map the dig's own card). One rule for every map; a card being dug now is not listed
 * there, so it stays as before.
 */
export function withoutDugCards<T extends Readonly<{ open: readonly V4OpenQuestion[]; more: readonly V4MoreItem[] | undefined }>>(parts: T,
  places: ReadonlySet<string>): T {
  if (places.size === 0) return parts;
  return { ...parts, open: parts.open.filter((question) => !(question.pathId === null && places.has(question.id))),
    more: parts.more?.filter((item) => !places.has(item.id)) };
}

/**
 * The narrower points the digs left open (the read's `open_now`, STILL_OPEN), each as an open question under the path it names (by its
 * position reference), first among that path's open questions. A point whose path is not on this map is left out here.
 * `whole`: the read's whole `open_now` when `openNow` is a part of it. The server reads "open:<ref>" as the first narrower point under that
 * reference in the whole list, so a point carries its place only when it is that one; any other point is dug through its whole path.
 */
export function withStillOpen(paths: readonly V4Path[], openNow: OpenNow | null | undefined, whole: OpenNow | null | undefined = openNow): V4Path[] {
  const items = stillOpenItems(openNow);
  const firstUnder = new Map<string, Readonly<{ text: string; would_settle: string }>>();
  for (const item of stillOpenItems(whole)) if (!firstUnder.has(item.under)) firstUnder.set(item.under, item);
  const isFirst = (item: Readonly<{ under: string; text: string; would_settle: string }>): boolean => {
    const first = firstUnder.get(item.under);
    return first !== undefined && first.text === item.text && first.would_settle === item.would_settle;
  };
  if (items.length === 0) return [...paths];
  // A repeated position ("#2") is drawn twice: its point hangs under the first copy only.
  const first = new Map<string, string>();
  for (const path of paths) if (!first.has(path.positionRef ?? path.id)) first.set(path.positionRef ?? path.id, path.id);
  return paths.map((path) => {
    if (first.get(path.positionRef ?? path.id) !== path.id) return path;
    const under = items.filter((item) => item.under === (path.positionRef ?? path.id));
    if (under.length === 0) return path;
    const added: V4OpenQuestion[] = under.map((item, at) => ({ id: stillOpenId(path.id, at), kind: "STILL_ARGUED", text: item.text, star: false,
      pathId: path.id, stillOpen: { wouldSettle: item.would_settle, ...(item.place !== undefined && isFirst(item) ? { place: item.place } : {}) } }));
    return { ...path, open: [...added, ...path.open] };
  });
}

/**
 * On a person's own map, what each dig of a card under the main question gave back: each main-answer version written for one (its path named
 * "<path id>@<dig run>", so the result is that dig's, not the card's: a card dug twice keeps each dig's own), with what moved in the answer;
 * then a dug card no version names, by its place alone. Null when none.
 */
function cardResultsOf(answer: Answer): V4CardResult[] | null {
  const results: V4CardResult[] = [];
  for (const version of answer.main_answer?.history ?? []) {
    const view = digResultViewOf(version.dig_result);
    const place = version.dig_result?.place ?? null;
    if (view === null || place === null) continue;
    const digRunId = digRunOfPathRef(version.position_ref);
    const moved = version.moved?.trim() ?? "";
    const card: V4CardResult = { place, digRunId, view, moved: moved.length > 0 ? moved : null };
    // A newer version for the same dig (or, unnamed, the same card) stands for it.
    const known = results.findIndex((one) => (digRunId === null ? one.digRunId === null && one.place === place : one.digRunId === digRunId));
    if (known >= 0) results[known] = card;
    else results.push(card);
  }
  for (const card of answer.dug_cards ?? []) {
    if (card.result === undefined || results.some((one) => one.place === card.place)) continue;
    results.push({ place: card.place, digRunId: null, view: { result: card.result, basis: null, settled: null, stillOpen: null }, moved: null });
  }
  return results.length === 0 ? null : results;
}

/** DATA-2: V3's toStoryView fallback — today's composed answer, null when nothing was composed (e.g. COMPONENTS_ONLY). */
export function composedText(answer: Answer): string | null {
  const composed = answer.composed_text
    .map((segment) => segment.text.trim())
    .filter((text) => text.length > 0)
    .join("\n\n");
  return composed.length > 0 ? composed : null;
}

export function buildV4Map(input: Readonly<{
  runId: string;
  answer: Answer;
  story: AnswerStory | null;
  /** The page stopped waiting for the story (no more tries): a missing story then reads as unavailable. */
  storyGaveUp?: boolean;
  /** On the owner's map of a public debate: what its page shows that the answer does not (absent or null: nothing, as on any other map). */
  publicChanges?: OwnerPublicChanges | null;
  /** The language the debate was argued in, for what its paths decide and settled (an end game's paths only); absent or null: not known. */
  language?: string | null;
  /** Only AIs from one company wrote it (its run read's `one_company`): no sure word on its answer or a path (lib/v4/trust.ts oneCompanyMap). */
  oneCompany?: boolean;
}>): V4Map {
  const { answer } = input;
  // W4-6 (owner Q-D13): a dig writes no story, so its map never reads one, nor waits for one.
  // A dig on a public debate has no `dig` part (it would name the debate above it) and writes no story either: its `contribution` says it is one.
  const isDig = answer.dig !== undefined || answer.contribution !== undefined;
  const story = isDig ? null : input.story;
  const body = readyBody(story);
  // Task 60: a path debate's paths are the ones the person chose (a dig of one too); else the story's, or a dig's own.
  const branches = answer.branches;
  const specs = applyRewrites(answer, branches !== undefined ? branchSpecs(answer, branches, body) : isDig ? digSpecs(answer) : storySpecs(body));
  // Decision B on the map's own fates: the story's, a dig's own, a chosen path's answer so far, and what a rewrite made of a path.
  const fell = new Set(specs.flatMap((spec) => (spec.fate === "FELL" && spec.node !== null ? [spec.node] : [])));
  const byId = pointsOf(answer, story, fell, input.oneCompany === true);
  const allPoints = [...byId.values()];
  // map-f4 (Task 60): no made-up path. With no story path and no chosen path there is none, and every point is the question's own.
  const turning = turningPoint(answer, body);
  const turn = turning.text;
  const withAdded = withAddedPaths({ paths: placePaths(answer, specs, byId), open: rootOpen(answer, turn), more: branches === undefined ? undefined : moreOf(branches),
    changes: input.publicChanges });
  // The cards a dig took leave the open ground, as on the public page (the paths the page added already took theirs above): the debate's
  // own, and on the owner's map of a public debate every card its page's digs took, a link's other cards too.
  const added = withoutDugCards(withAdded, new Set([...dugCardPlaces(answer.dug_cards), ...dugCardPlaces(input.publicChanges?.dug_cards)]));
  // What the digs left open, under the paths they name: the debate's own; on the owner's map of a public debate also what its page's digs
  // left under the paths the page added (the debate's own paths show the owner's own text, so the page's points under them stay there).
  // The page's places name points of the public debate, not of this one: the owner digs those through their path.
  const pageOpen = stillOpenItems(input.publicChanges?.open_now).filter((item) => added.paths.some((path) => path.added !== undefined
    && path.positionRef === item.under)).map(({ place: _place, ...item }) => item);
  let paths = withStillOpen(withStillOpen(added.paths, answer.open_now), pageOpen);
  let open = added.open;
  // DATA-6: a still-argued point no path cites still counts as open; it hangs under the question itself (all of them, with no path).
  const covered = new Set(paths.flatMap((path) => path.open.map((question) => question.id)));
  open = [...open, ...stillArgued(allPoints, null).filter((question) => !covered.has(question.id))];
  const star = pickStar(open, paths);
  if (star !== null) {
    if (star.pathIndex === null) open = starred(open, star.question);
    else {
      const index = star.pathIndex;
      paths = paths.map((path, at) => (at === index ? { ...path, open: starred(path.open, star.question) } : path));
    }
  }
  const numbers = story === null ? null : story.point_numbers;
  const cardResults = cardResultsOf(answer);
  const tokens = new Set(numbers === null ? [] : Object.values(numbers));
  const built: V4Map = {
    runId: input.runId,
    answerId: answer.answer_id,
    answerVersion: answer.answer_version,
    question: answer.question_line,
    headline: body?.short.headline ?? null,
    summary: body?.short.summary ?? null,
    confidence: body?.short.confidence ?? null,
    why: body === null
      ? []
      : body.why.reasons.map((reason) => withoutPointNumbers(reason.text, tokens)).filter((text) => text.length > 0),
    sections: body === null
      ? []
      : body.long.sections.map((section) => ({
        title: section.title,
        paragraphs: section.paragraphs
          .map((paragraph) => withoutPointNumbers(paragraph.text, tokens))
          .filter((text) => text.length > 0)
      })),
    paths: answer.end_game === undefined || branches === undefined ? paths : withDecides(paths, branches, input.language ?? null),
    points: allPoints,
    open,
    ...countTrust(allPoints),
    wouldChange: turn,
    wouldChangeAlt: turning.alt,
    objections: answer.residual_objections.map((objection) => objection.trim()).filter((objection) => objection.length > 0),
    storyState: isDig ? "NONE" : storyStateOf(story, body, input.storyGaveUp === true),
    ...(isDig || body !== null ? {} : storyLateOf(story)),
    fallbackText: body === null ? composedText(answer) : null,
    reservation: body !== null && story?.status === "READY_WITH_RESERVATION",
    ...(body !== null && story?.status === "READY_WITH_RESERVATION" && story.reservation === STORY_NOT_CHECKED_RESERVATION ? { notChecked: true as const } : {}),
    webNote: webNoteOf(answer),
    digLevel: digLevelOf(answer),
    changedSince: answer.path_rewrites?.changed_since ?? null,
    dig: answer.dig ?? null,
    ...(branches === undefined ? {} : {
      more: added.more ?? [], alsoRaised: [...branches.also_raised], mainTrust: branches.main_trust,
      carryOnToReport: branches.carry_on_to_report
    }),
    ...(input.publicChanges?.report_older === true ? { publicReportOlder: true as const } : {}),
    ...(answer.open_now === undefined ? {} : { openNow: answer.open_now }),
    ...(cardResults === null ? {} : { cardResults })
  };
  // A debate of several companies whose main answer as it stands one company's AIs rewrote: that answer is capped and says so.
  const shown = input.oneCompany === true ? oneCompanyMap(built) : mainAnswerOneCompany(answer.main_answer?.current) ? answerOneCompanyMap(built) : built;
  // An answer no AI could check, on one company or several: nothing says how sure it is.
  return answer.end_game?.unchecked === true ? answerUncheckedMap(shown) : shown;
}

/** What each path of a debate whose answer is the thing asked for decides, and what it settled and left disputed, one item to a line. */
function withDecides(paths: readonly V4Path[], branches: AnswerBranches, language: string | null): readonly V4Path[] {
  const servedOf = new Map(branches.paths.map((branch) => [branch.path_id as string, branch] as const));
  return paths.map((path) => {
    if (path.branch === undefined) return path;
    const dug = path.rewrites?.history.some(isFinishedRewrite) === true;
    const served = servedOf.get(path.id);
    const settled = pathSettledOf(served?.settled_items, served?.outcome?.settled, dug);
    return { ...path, branch: { ...path.branch, decides: { question: path.branch.question, ...settled, ...(language === null ? {} : { lang: language }) } } };
  });
}

/**
 * The end game: the paths of a debate whose answer could not be written, though its paths were argued, so the page can show them under
 * the sentence that says so. Null for every other run (any other failure draws no path).
 */
export function v4FailedWritingPaths(run: RunProjection, language: string | null = null): readonly V4Path[] | null {
  if (run.state !== "FAILED" || run.branches === undefined || runFailureCode(run.terminal_reason ?? "") !== "END_GAME_WRITE_FAILED") return null;
  const paths = withDecides(runPaths(run), run.branches, language);
  // A one-company debate's words are capped here too, as on its map.
  return run.one_company === true ? oneCompanyMap({ ...runShape(run.run_ref, run.question_line, false), paths }).paths : paths;
}

/** A run read's paths, in their order, each with its progress or its findings. */
function runPaths(run: RunProjection): V4Path[] {
  const byPath = new Map((run.path_progress ?? []).map((entry) => [entry.path_id, entry] as const));
  return (run.branches?.paths ?? []).map((branch): V4Path => {
    const entry = byPath.get(branch.path_id) ?? null;
    const points = branch.state === "ARGUED" && entry !== null ? pointsOfFindings(entry.findings, entry.same_company_agreed) : [];
    const text = branch.outcome?.text ?? null;
    const shown = run.state === "WAITING" && branch.state === "LOOKING" ? { ...v4BranchOf(branch, null), waits: true as const } : v4BranchOf(branch, entry);
    return {
      id: branch.path_id, positionRef: branch.path_id, fate: text?.fate ?? null, line: text?.line ?? branch.title,
      points, ...countTrust(points), unchecked: 0, open: [], trust: shown.trust, branch: shown
    };
  });
}

/**
 * Task 60: the map's shape while a path debate runs or is about to: no answer, no story, nothing open and an empty bar for the
 * question (its bar waits for the main answer, which comes last).
 */
function runShape(runId: string, question: string, pending: boolean): V4Map {
  return {
    runId, answerId: "", answerVersion: 0, question, headline: null, summary: null, confidence: null, why: [], sections: [],
    paths: [], points: [], open: [], counts: emptyCounts(), unchecked: 0, wouldChange: null, wouldChangeAlt: null, objections: [],
    storyState: "NONE", fallbackText: null, reservation: false,
    phase: "RUN", pending, more: [], alsoRaised: [], mainTrust: null, carryOnToReport: false
  };
}

/**
 * V4 start step, Task 60 (wait-d1, map-d2, journey-f1, wait-f16): the map while a path debate runs, drawn from its run read
 * at once: the question as it was sent (its answers are sentences in it, r2-8 under answer Q17), and one path per chosen path,
 * in order, with the same ids the served answer gives them. A path being looked into shows its step and dots; a path whose
 * own checks are done shows its findings, its line and its word. Null for a failed run and for an R22 run read (no progress).
 * With `path_progress` [] the AIs are still choosing the paths (pending); before they are named the server sends the carry-on
 * part only when the box is ticked (Task 57b).
 */
export function buildV4RunMap(input: Readonly<{ runId: string; run: RunProjection }>): V4Map | null {
  const { run } = input;
  const progress = run.path_progress;
  if (run.state === "FAILED" || progress === undefined) return null;
  const paths = runPaths(run);
  // Every point once (the question's own panel groups them all).
  const points: V4Point[] = [];
  const seen = new Set<string>();
  for (const point of paths.flatMap((path) => path.points)) {
    if (seen.has(point.id)) continue;
    seen.add(point.id);
    points.push(point);
  }
  const built: V4Map = {
    ...runShape(input.runId, run.question_line, progress.length === 0),
    paths,
    points,
    more: moreOf(run.branches),
    alsoRaised: [...(run.branches?.also_raised ?? [])],
    carryOnToReport: run.branches === undefined ? run.carry_on_part !== undefined : run.branches.carry_on_to_report
  };
  // A one-company debate still running: its paths' own words withheld as its finished map's are.
  return run.one_company === true ? oneCompanyMap(built) : built;
}

/** Task 60: each tag's author, for the paths drawn during Start's 10 s (an AI's path when it has no tag or TOGETHER). */
const AUTHOR_OF_TAG: Readonly<Record<V4PathTag, StartPathAuthor>> = Object.freeze({
  TOGETHER: "AI_SUGGESTION", COMBINED: "AI_COMBINED", EDITED: "PERSON_EDITED", ADDED: "PERSON_OWN_VIEW"
});

/**
 * V4 start step, Task 60 (answer Q11, chat-undo-after-start): the map during Start's 10 s, before any run exists: the question
 * line and each chosen path being looked into, `b<n>` in the person's order, with no progress. Pure: it reads no server data
 * and is never cached (Task 76b draws it; Undo turns it back into the card).
 */
export function buildV4PendingMap(input: Readonly<{ questionLine: string;
  paths: readonly Readonly<{ title: string; question: string; tag: V4PathTag | null }>[] }>): V4Map {
  const paths = input.paths.map((path, index): V4Path => {
    const id = `b${index + 1}`;
    const branch: V4Branch = {
      order: index + 1, title: path.title, question: path.question, author: path.tag === null ? "AI_SUGGESTION" : AUTHOR_OF_TAG[path.tag],
      tag: path.tag, viewpoints: [], state: "LOOKING", answerSoFar: null, summary: null, whatChanged: [], view: null, trust: null, progress: null
    };
    return { id, positionRef: id, fate: null, line: path.title, points: [], counts: emptyCounts(), unchecked: 0, open: [], trust: null, branch };
  });
  return { ...runShape("", input.questionLine, paths.length === 0), paths };
}

/** W4-6: the path a dig rewrote on this map and that dig's rewrite of it (by the dig's run), or null when none here. */
export function rewriteByDig(map: V4Map, digRunId: string): Readonly<{ path: V4Path; rewrite: PathRewrite }> | null {
  for (const path of map.paths) {
    const rewrite = path.rewrites?.history.find((candidate) => candidate.dig_run_id === digRunId);
    if (rewrite !== undefined) return { path, rewrite };
  }
  return null;
}

/** W4-6: something on this map is still being rewritten: one of its paths, or (on a dig's own map) the path it came from. */
export function rewriteWaiting(map: V4Map): boolean {
  if (map.dig?.rewrite?.state === "WRITING") return true;
  return map.paths.some((path) => path.rewrites?.history.at(-1)?.state === "WRITING");
}

/** Every open question on the map: the question's own, then each path's, with the star first. */
export function openQuestionsOf(map: V4Map): readonly V4OpenQuestion[] {
  const all = [...map.open, ...map.paths.flatMap((path) => path.open)];
  const star = all.filter((question) => question.star);
  return [...star, ...all.filter((question) => !question.star)];
}

/**
 * FIT-1/FIT-2: every open question once by id (a point argued under several paths is one question), star first.
 * Use it for picks, counts and dig targets.
 */
export function uniqueOpenQuestions(map: V4Map): readonly V4OpenQuestion[] {
  const seen = new Set<string>();
  return openQuestionsOf(map).filter((question) => {
    if (seen.has(question.id)) return false;
    seen.add(question.id);
    return true;
  });
}

/** The open question with this id (a point still argued under several paths: the starred copy, else the first). */
export function findOpenQuestion(map: V4Map, id: string): V4OpenQuestion | null {
  return openQuestionsOf(map).find((question) => question.id === id) ?? null;
}

export function findPath(map: V4Map, id: string): V4Path | null {
  return map.paths.find((path) => path.id === id) ?? null;
}
