import { openTextsOf } from "./dig-admission.js";
import { publicMaterialOf } from "./public-tree.js";
import { isPublicAddedPathRef, openPointPathOf, parseEndGamePlace, trustOfPoint, type Answer, type EndGame, type OpenNow, type PathId, type PublicDebate, type PublicDebatePage, type StoryBody, type TrustRulePoint } from "@debateai/contract";
import type { DigBriefBesideItem, DigBriefBesidePath, DigBriefMaterial } from "@debateai/judgement";

/**
 * THE DIG BRIEF'S MATERIAL, assembled on the server from a debate it reads itself (the page sends only which point is dug). The rule
 * is the siblings rule: the dug point, what it hangs under, and only what stands beside it under that same parent, never the whole
 * debate. Under the main question: the main answer in short, each other path's one-line finding and what changed in it, and the other
 * open points there. Under a path: that path's finding, what changed in it, the points that held under it and its other open points.
 * A path a person wrote is marked as their own view, a view to be checked.
 *
 * Both a person's own debate (its stored answer and story, `briefSourceOfAnswer`) and a public page (`briefSourceOfPublic`) are read into
 * one shape, with the map's own ids for the points ("w", "o:<n>", the left-out path's own id, "p:<node>", "path:<id>"), so the same
 * place names the same point the page shows.
 */

/** How much of the debate a brief carries at most: enough to aim the dig, never a long read. */
const CAP = Object.freeze({ mainAnswerChars: 900, lineChars: 400, changedLines: 3, paths: 8, otherPoints: 8, pointsHeld: 6 });

type BriefPoint = Readonly<{ id: string; text: string; stillArgued: boolean }>;
type BriefPath = Readonly<{ id: string; line: string; changed: readonly string[]; ownView: boolean; points: readonly BriefPoint[] }>;

/** One debate as the brief reads it. `objections` keeps the answer's own order, so "o:<n>" names the same objection the page numbers. */
export type DigBriefSource = Readonly<{
  question: string;
  mainAnswer: string | null;
  change: string | null;
  objections: readonly string[];
  paths: readonly BriefPath[];
  leftOut: readonly Readonly<{ id: string; question: string }>[];
  /** Still-argued points no path holds: they hang under the main question (the map's own rule). */
  loosePoints: readonly BriefPoint[];
  /** The narrower point a dig left open on a path (the read's own `open_now`, the newest result of each path deciding), by the path's id. */
  openPoints: readonly Readonly<{ under: string; text: string; wouldSettle: string }>[];
  /** The open points a dig can start from in the end game in force, by its version and their place in its list; absent when the debate has none. */
  endGameOpen?: Readonly<{ version: string; points: readonly EndGamePoint[] }>;
}>;
/** `line`: the answer's own line the item says is open, with its other side; null when the item is no such line. */
type EndGamePoint = Readonly<{ index: number; text: string; pathId: string | null; line: Readonly<{ text: string; other: string }> | null }>;

const oneLine = (text: string): string => text.replace(/\s+/gu, " ").trim();
/** At most `max` characters (whole code points), with "…" when cut. */
function cut(text: string, max: number): string {
  const points = Array.from(oneLine(text));
  return points.length <= max ? points.join("") : `${points.slice(0, max - 1).join("").trimEnd()}…`;
}
/** The person's own words of a question line: the text before the first blank line. */
function ownWords(questionLine: string): string {
  const text = questionLine.trim();
  const at = text.search(/\n[^\S\n]*\n/u);
  return at === -1 ? text : text.slice(0, at).trim();
}
const blankToNull = (text: string | undefined | null): string | null => {
  const line = oneLine(text ?? "");
  return line.length === 0 ? null : line;
};

/** Any id shaped like a node's, in any letter case (packages/story's STORY_NODE_ID_TEXT, as the map reads it). */
const NODE_ID_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/giu;

/**
 * A text with every node id cut out and what the cut leaves tidied: the map's own cleaning of the raw "what would change it" and the
 * objections (apps/ui/lib/v4/mapModel.ts withoutNodeIds and tidy), so the brief reads the words the page shows and no id reaches the AI.
 */
export function withoutNodeIds(text: string): string {
  let cut = false;
  const stripped = text.replace(NODE_ID_TEXT, () => {
    cut = true;
    return "";
  });
  if (!cut) return text.trim();
  return stripped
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

type NodeLike = TrustRulePoint & Readonly<{ node_id: string; claim: string }>;
type EdgeLike = Readonly<{ edge_id: string; from_node_ref: string; target_kind: string; target_ref: string }>;

/**
 * The points of `refs`, each once, in order: still argued when the second AI disputed it or could not assess it (`trustOfPoint`). A
 * point any AI agreed with is no open question, one of its writer's own company included (it then carries the grey mark, no word).
 */
function pointsOf(nodes: readonly NodeLike[], refs: readonly string[], oneCompany = false): readonly BriefPoint[] {
  const byId = new Map(nodes.map((node) => [node.node_id, node] as const));
  const seen = new Set<string>();
  return refs.flatMap((ref) => {
    const node = byId.get(ref);
    if (node === undefined || seen.has(ref)) return [];
    seen.add(ref);
    return [{ id: ref, text: oneLine(node.claim), stillArgued: trustOfPoint(node, { free: false, fell: false, oneCompany }).trust === "STILL_ARGUED" }];
  });
}

/** Each node's parent through the edges (a point attacking an edge sits with the point that edge starts from), as the map reads them. */
function parentsOf(edges: readonly EdgeLike[]): ReadonlyMap<string, string> {
  const edgeFrom = new Map(edges.map((edge) => [edge.edge_id, edge.from_node_ref]));
  const parentOf = new Map<string, string>();
  for (const edge of edges) {
    const target = edge.target_kind === "NODE" ? edge.target_ref : edgeFrom.get(edge.target_ref);
    if (target !== undefined && target !== edge.from_node_ref && !parentOf.has(edge.from_node_ref)) parentOf.set(edge.from_node_ref, target);
  }
  return parentOf;
}

/** The root and every node whose parents climb to it (a loop in the edges ends the climb). */
function nodesUnder(nodes: readonly NodeLike[], parentOf: ReadonlyMap<string, string>, root: string): readonly string[] {
  const under = (id: string): boolean => {
    let at = id;
    for (let steps = 0; steps <= nodes.length; steps += 1) {
      const up = parentOf.get(at);
      if (up === undefined) return false;
      if (up === root) return true;
      at = up;
    }
    return false;
  };
  return nodes.filter((node) => node.node_id === root || under(node.node_id)).map((node) => node.node_id);
}

/** Story paths' ids as the map gives them: the position, and "<position>#2" for a position argued twice. */
function storyPathIds(paths: readonly Readonly<{ position_ref: string }>[]): readonly string[] {
  const seen = new Map<string, number>();
  return paths.map((path) => {
    const times = (seen.get(path.position_ref) ?? 0) + 1;
    seen.set(path.position_ref, times);
    return times === 1 ? path.position_ref : `${path.position_ref}#${String(times)}`;
  });
}

const PERSON_AUTHORS: ReadonlySet<string> = new Set(["PERSON_OWN_VIEW", "PERSON_EDITED"]);

/** The still-open points a read serves, by the path each hangs under (the first for a path: the read lists the newest first). */
function openPointsOf(openNow: OpenNow | undefined): DigBriefSource["openPoints"] {
  const seen = new Set<string>();
  return (openNow ?? []).flatMap((item) => {
    if (item.kind !== "STILL_OPEN" || seen.has(item.under)) return [];
    seen.add(item.under);
    return [{ under: item.under, text: oneLine(item.text), wouldSettle: oneLine(item.would_settle) }];
  });
}

/** The end game's open points a dig can start from: an item without `dig` (the debate settled it) is none, and keeps its number. */
function endGameOpenOf(endGame: EndGame, version: string): NonNullable<DigBriefSource["endGameOpen"]> {
  const open = endGame.parts.flatMap((part) => part.lines).flatMap((line) => (line.state === "STILL_OPEN" && line.other !== null ? [{ text: line.text, other: line.other }] : []));
  return { version, points: endGame.open.flatMap((item, index) => (item.dig === undefined ? []
    : [{ index, text: item.text, pathId: item.dig.path_id, line: open.find((line) => item.text.startsWith(sidesOf(line))) ?? null }])) };
}
/**
 * The page's own open points as such a list, by the places its read gives them (`dig_place`): one that lands on a path it adds, or has added,
 * belongs to none and hangs under the question. Null: the read says no places.
 */
export function openListOfPage(debate: Pick<PublicDebatePage, "end_game">): OpenList | null {
  const endGame = debate.end_game;
  if (endGame === undefined || "corrected" in endGame) return null;
  const version = endGame.open.flatMap(({ dig_place: place }) => (place === undefined ? [] : parseEndGamePlace(place)?.version ?? []))[0];
  return version === undefined ? null : Object.freeze({ version, endGame: { ...endGame, open: endGame.open.map((item) => (item.dig_lands_on === undefined ? item
    : { ...item, dig: { ref: null, path_id: isPublicAddedPathRef(item.dig_lands_on) ? null : item.dig_lands_on as PathId } })) } });
}
/** An end game whose open points a place counts, and which version of the answer it is. */
export type OpenList = Readonly<{ endGame: EndGame; version: string }>;
/** A line still open as the answer's list writes it: its words, and its other side in brackets (its reason follows). */
const sidesOf = (line: Readonly<{ text: string; other: string }>): string => `${line.text} (${line.other})`;
/**
 * An open item in at most a line's room. Its reason stands last, so it is cut first; a line whose two sides alone do not fit is two lines, its
 * other side on its own, so that the brief always holds both.
 */
function openItemText(point: EndGamePoint): string {
  const length = (text: string): number => Array.from(oneLine(text)).length;
  if (length(point.text) <= CAP.lineChars || point.line === null) return cut(point.text, CAP.lineChars);
  const sides = length(sidesOf(point.line));
  if (sides > CAP.lineChars) return `${cut(point.line.text, CAP.lineChars)}\n${cut(`(${point.line.other})`, CAP.lineChars)}`;
  return sides === CAP.lineChars ? oneLine(sidesOf(point.line)) : cut(point.text, CAP.lineChars);
}

/** The still-argued points of the debate no path holds. */
function looseOf(nodes: readonly NodeLike[], paths: readonly BriefPath[], oneCompany = false): readonly BriefPoint[] {
  const held = new Set(paths.flatMap((path) => path.points.map((point) => point.id)));
  return pointsOf(nodes, nodes.map((node) => node.node_id), oneCompany).filter((point) => point.stillArgued && !held.has(point.id));
}

/**
 * A person's own debate: its stored answer and, when ready, its story. A path debate's paths are its chosen paths (each with the points
 * under its root); any other debate's are its story's. A dig's rewrite of a path gives the path its new line and what the dig changed.
 */
export function briefSourceOfAnswer(answer: Answer, body: StoryBody | null, oneCompany = false): DigBriefSource {
  const rewrites = new Map((answer.path_rewrites?.paths ?? []).map((path) => [path.position_ref, path] as const));
  const withRewrite = (positionRef: string, line: string): Readonly<{ line: string; changed: readonly string[] }> => {
    const served = rewrites.get(positionRef);
    const newest = served?.history.filter((rewrite) => rewrite.state === "READY" || rewrite.state === "READY_WITH_RESERVATION").at(-1);
    return { line: served?.current?.line ?? line, changed: newest !== undefined && "what_changed" in newest ? newest.what_changed : [] };
  };
  const nodes = answer.nodes;
  let paths: BriefPath[];
  if (answer.branches !== undefined) {
    const parentOf = parentsOf(answer.edges);
    paths = answer.branches.paths.map((branch) => {
      const text = withRewrite(branch.path_id, branch.outcome?.text?.line ?? branch.title);
      return { id: branch.path_id, line: oneLine(text.line), changed: text.changed, ownView: PERSON_AUTHORS.has(branch.author),
        points: branch.root_node_id === null ? [] : pointsOf(nodes, nodesUnder(nodes, parentOf, branch.root_node_id), oneCompany) };
    });
  } else {
    const storyPaths = body?.short.paths ?? [];
    const ids = storyPathIds(storyPaths);
    paths = storyPaths.map((path, at) => {
      const text = withRewrite(path.position_ref, path.line);
      return { id: ids[at]!, line: oneLine(text.line), changed: text.changed, ownView: false, points: pointsOf(nodes, path.node_refs, oneCompany) };
    });
  }
  const current = answer.main_answer?.current?.segments.map((segment) => segment.text).join(" ") ?? null;
  const fromStory = body === null ? null : `${body.short.headline} ${body.short.summary}`;
  const composed = answer.composed_text.map((segment) => segment.text).join(" ");
  return Object.freeze({
    question: ownWords(answer.question_line),
    mainAnswer: blankToNull(current) ?? blankToNull(fromStory) ?? blankToNull(composed),
    change: blankToNull(withoutNodeIds(body?.short.change.text ?? "")) ?? blankToNull(withoutNodeIds(answer.reversal_point)),
    objections: answer.residual_objections.map(withoutNodeIds),
    paths,
    leftOut: (answer.branches?.more ?? []).map((item) => ({ id: item.more_id, question: oneLine(item.question) })),
    loosePoints: looseOf(nodes, paths, oneCompany),
    openPoints: openPointsOf(answer.open_now),
    ...(answer.end_game === undefined || answer.end_game_version === undefined ? {} : { endGameOpen: endGameOpenOf(answer.end_game, answer.end_game_version) })
  });
}

/**
 * A person's own debate, read with its one-company fact as its page shows it (`readRunOneCompanyShown`: a first debate's notes drop once
 * a several-company dig served; a dig's own receipt; absent or false: several companies), so the brief and the page word its points alike.
 */
export async function ownBriefSourceOf(reads: Readonly<{ readRunOneCompanyShown?(runId: string): Promise<boolean> }>, runId: string,
  answer: Answer, body: StoryBody | null): Promise<DigBriefSource> {
  return briefSourceOfAnswer(answer, body, await reads.readRunOneCompanyShown?.(runId) ?? false);
}

/**
 * A public page, as anyone may read it: its paths at their newest text (contributions included), and what each dig changed in them.
 * Under a contribution (`digRef`), the dig's own paths and its own line stand for the main answer there. `list`: whose open
 * points a place counts. The page's own when absent (a dig from the public page, anybody's); the owner's answer in force for a dig from their own
 * page of it, whose list can be longer, so the points keep that list's numbers, and only those whose very words the page shows as open are there.
 */
export function briefSourceOfPublic(debate: PublicDebate, digRef: string | null, now: Date, list: OpenList | null = openListOfPage(debate)): DigBriefSource | null {
  const material = publicMaterialOf(debate, { now });
  const nodes = (debate.answer.nodes ?? []) as readonly NodeLike[];
  const changedOf = (ref: string): readonly string[] => material.digs.filter((dig) => dig.position_ref === ref).at(-1)?.what_changed ?? [];
  if (digRef !== null) {
    const dig = material.digs.find((one) => one.ref === digRef);
    if (dig === undefined) return null;
    const paths = dig.paths.map((path) => ({ id: path.ref, line: oneLine(path.line), changed: changedOf(path.ref), ownView: false,
      points: path.points.map((point) => ({ id: point.id, text: oneLine(point.text), stillArgued: point.disputed })) }));
    return Object.freeze({ question: oneLine(debate.question), mainAnswer: blankToNull(`${dig.line} ${dig.summary}`), change: null, objections: [],
      paths, leftOut: [], loosePoints: [], openPoints: openPointsOf(debate.open_now) });
  }
  const storyPaths = debate.story_short?.paths ?? [];
  const nodeRefs = new Map(storyPathIds(storyPaths).map((id, at) => [id, storyPaths[at]!.node_refs] as const));
  const authors = new Map((debate.branches?.paths ?? []).map((branch) => [branch.path_id, branch.author] as const));
  const oneCompany = debate.one_company === true;
  const paths = material.paths.map((path) => ({ id: path.ref, line: oneLine(path.line), changed: changedOf(path.ref),
    ownView: PERSON_AUTHORS.has(authors.get(path.ref) ?? ""), points: pointsOf(nodes, nodeRefs.get(path.ref) ?? [], oneCompany) }));
  const main = material.main_answer?.segments.join(" ") ?? null;
  const shown = openTextsOf(debate.end_game);
  const story = material.answer === null ? null : `${material.answer.headline} ${material.answer.summary}`;
  return Object.freeze({
    question: oneLine(debate.question),
    mainAnswer: blankToNull(main) ?? blankToNull(story) ?? blankToNull(debate.answer.summary_segments.map((segment) => segment.text).join(" ")),
    change: blankToNull(withoutNodeIds(debate.story_short?.change.text ?? "")) ?? blankToNull(withoutNodeIds(debate.answer.reversal_point)),
    objections: debate.answer.residual_objections.map(withoutNodeIds),
    paths,
    leftOut: [],
    loosePoints: looseOf(nodes, paths, oneCompany),
    openPoints: openPointsOf(debate.open_now),
    ...(list === null ? {} : { endGameOpen: { version: list.version, points: endGameOpenOf(list.endGame, list.version).points.filter((point) => shown.has(point.text)) } })
  });
}

/**
 * A dig the debate's own author starts from their map of a debate that is public: it joins the public page, so it is prepared from the page
 * alone, as anyone's dig on that page is. The one thing their map holds that no page shows is a path left out before Start: `leftOut`, the one
 * the dig is on, brings its question and nothing else of the own answer.
 */
export function briefSourceOfOwnersPublicDig(debate: PublicDebate, digRef: string | null, leftOut: Readonly<{ id: string; question: string }> | null,
  now: Date, own: OpenList | null = null): DigBriefSource | null {
  const source = briefSourceOfPublic(debate, digRef, now, own);
  return source === null || leftOut === null ? source : Object.freeze({ ...source, leftOut: [Object.freeze({ id: leftOut.id, question: oneLine(leftOut.question) })] });
}

/** Everything open under the main question but the dug point, in the map's order: the objections, what would change it, the left-out paths, loose points. */
function openUnderMain(source: DigBriefSource, place: string): readonly DigBriefBesideItem[] {
  const items: (DigBriefBesideItem & { place: string })[] = [];
  source.objections.forEach((objection, index) => {
    const text = oneLine(objection);
    if (text.length > 0) items.push({ place: `o:${String(index)}`, kind: "OBJECTION", text: cut(text, CAP.lineChars) });
  });
  if (source.change !== null) items.push({ place: "w", kind: "WOULD_CHANGE", text: cut(source.change, CAP.lineChars) });
  for (const item of source.leftOut) items.push({ place: item.id, kind: "LEFT_OUT_PATH", text: cut(item.question, CAP.lineChars) });
  for (const point of source.loosePoints) items.push({ place: `p:${point.id}`, kind: "STILL_ARGUED", text: cut(point.text, CAP.lineChars) });
  return items.filter((item) => item.place !== place).slice(0, CAP.otherPoints).map(({ kind, text }) => ({ kind, text }));
}

function besidePath(path: BriefPath): DigBriefBesidePath {
  return { finding: cut(path.line, CAP.lineChars), changed: path.changed.slice(0, CAP.changedLines).map((line) => cut(line, CAP.lineChars)),
    ...(path.ownView ? { own_view: true as const } : {}) };
}

/**
 * The brief's material for the point at `place`, or null when the debate does not show that point (the page then offers the point's own
 * words and the dig goes on without a brief). `language`: the debate's language by its English name.
 */
export function digBriefMaterialOf(source: DigBriefSource, place: string, language: string): DigBriefMaterial | null {
  const underMain = (point: DigBriefMaterial["point"], skipPath: string | null, others = openUnderMain(source, place)): DigBriefMaterial => ({
    question: source.question, language, point,
    beside: { under: "MAIN_QUESTION", main_answer: source.mainAnswer === null ? null : cut(source.mainAnswer, CAP.mainAnswerChars),
      paths: source.paths.filter((path) => path.id !== skipPath).slice(0, CAP.paths).map(besidePath), other_points: others }
  });
  const underPath = (path: BriefPath, point: Pick<DigBriefMaterial["point"], "text" | "would_settle">, others: readonly DigBriefBesideItem[]): DigBriefMaterial => ({
    question: source.question, language,
    // A path the person wrote is their own view wherever its words go: the line the point hangs under, and the path's finding.
    point: { kind: "STILL_ARGUED", ...point, under: cut(path.line, CAP.lineChars), ...(path.ownView ? { under_own_view: true as const } : {}) },
    beside: { under: "PATH", path_finding: cut(path.line, CAP.lineChars), ...(path.ownView ? { path_own_view: true as const } : {}),
      path_changed: path.changed.slice(0, CAP.changedLines).map((line) => cut(line, CAP.lineChars)),
      points_held: path.points.filter((other) => !other.stillArgued).slice(0, CAP.pointsHeld).map((other) => cut(other.text, CAP.lineChars)),
      other_points: others }
  });
  const stillArguedOn = (path: BriefPath, dug: string | null): readonly DigBriefBesideItem[] => path.points.filter((other) => other.stillArgued && other.id !== dug)
    .slice(0, CAP.otherPoints).map((other) => ({ kind: "STILL_ARGUED" as const, text: cut(other.text, CAP.lineChars) }));
  // An open point of the answer in force: under the path it belongs to, or under the main question, beside the same version's other open points there.
  const openPlace = parseEndGamePlace(place);
  if (openPlace !== null) {
    const list = source.endGameOpen?.version === openPlace.version ? source.endGameOpen.points : [];
    const dug = list.find((point) => point.index === openPlace.index);
    if (dug === undefined) return null;
    const kind = dug.pathId === null ? "OPEN_POINT" as const : "STILL_ARGUED" as const;
    const others = list.filter((point) => point !== dug && point.pathId === dug.pathId).slice(0, CAP.otherPoints).map((point) => ({ kind, text: openItemText(point) }));
    if (dug.pathId === null) return underMain({ kind, text: openItemText(dug), under: null }, null, others);
    const path = source.paths.find((candidate) => candidate.id === dug.pathId);
    return path === undefined ? null : underPath(path, { text: openItemText(dug) }, others);
  }
  if (place === "w") return source.change === null ? null : underMain({ kind: "WOULD_CHANGE", text: cut(source.change, CAP.lineChars), under: null }, null);
  const objection = /^o:(0|[1-9][0-9]*)$/u.exec(place);
  if (objection !== null) {
    const text = oneLine(source.objections[Number(objection[1])] ?? "");
    return text.length === 0 ? null : underMain({ kind: "OBJECTION", text: cut(text, CAP.lineChars), under: null }, null);
  }
  const leftOut = source.leftOut.find((item) => item.id === place);
  if (leftOut !== undefined) return underMain({ kind: "LEFT_OUT_PATH", text: cut(leftOut.question, CAP.lineChars), under: null }, null);
  if (place.startsWith("path:")) {
    const path = source.paths.find((candidate) => candidate.id === place.slice("path:".length));
    return path === undefined ? null
      : underMain({ kind: "PATH", text: cut(path.line, CAP.lineChars), under: null, ...(path.ownView ? { own_view: true as const } : {}) }, path.id);
  }
  // A narrower point a dig left open on a path ("open:<path>"): the point and what would settle it are what is dug; beside it stand that
  // path's finding, what the dig that left it open changed there, the points that held under it and its other still-argued points.
  const openUnder = openPointPathOf(place);
  if (openUnder !== null) {
    const open = source.openPoints.find((candidate) => candidate.under === openUnder);
    const path = source.paths.find((candidate) => candidate.id === openUnder);
    return open === undefined || path === undefined ? null
      : underPath(path, { text: cut(open.text, CAP.lineChars), would_settle: cut(open.wouldSettle, CAP.lineChars) }, stillArguedOn(path, null));
  }
  if (place.startsWith("p:")) {
    const id = place.slice("p:".length);
    const path = source.paths.find((candidate) => candidate.points.some((point) => point.id === id && point.stillArgued));
    if (path === undefined) {
      const loose = source.loosePoints.find((point) => point.id === id);
      return loose === undefined ? null : underMain({ kind: "STILL_ARGUED", text: cut(loose.text, CAP.lineChars), under: null }, null);
    }
    const point = path.points.find((candidate) => candidate.id === id)!;
    return underPath(path, { text: cut(point.text, CAP.lineChars) }, stillArguedOn(path, id));
  }
  return null;
}

/** A BCP-47 tag's English name ("ro" → "Romanian"), or null when it names no language. */
export function languageNameOf(tag: string | null | undefined): string | null {
  if (tag === null || tag === undefined || tag.trim() === "" || tag === "und") return null;
  try {
    const name = new Intl.DisplayNames(["en"], { type: "language" }).of(tag);
    return name === undefined || name === tag ? null : name;
  } catch {
    return null;
  }
}
