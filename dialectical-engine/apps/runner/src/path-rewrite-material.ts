import { PUBLIC_OPEN_POINT_PLACE, cutQuoteAtWordEdge, parseEndGamePlace, publicAddedPathPlaceOf, settledTextOf, settlesBytesOf, type NotebookEntry, type PathSettles, type StoryFate } from "@debateai/contract";
import { PATH_RESULT_LIMITS, TypedDomainError, withQuestionLanguageField, withReaderField, type QuestionLanguage, type ReadingLevel } from "@debateai/kernel";
import { buildFramedPrompt, underLineByCount, type FramedMaterialField, type PromptPacket, type SentPacketCount } from "@debateai/providers";
import {
  ordinaryRefWordsOf, pathRewriteContractsOf, pathSettlesOf, pathSettlesOfDraft, withoutStoryNodeIds, type PathRewriteCallMaterial, type PathRewriteDraft,
  type PathRewritePickMark, type PathRewriteRunCall, type PathRewriteVersion, type StoryNodeEnrichment, type StoryWriteInput
} from "@debateai/story";
import { earlierItemsIn, isBackAs, itemForm, itemsNamedBy, namesItem, replacementsNotProven, type ItemsMayGo } from "./end-game-checks.js";

/**
 * THE PATH REWRITE'S MATERIAL (dig-model revision 2026-10-30, task W3-5), built by code from what the runner and the store
 * hand in, the same bytes every time for the same input:
 *  - the main question, with its place, time and purpose lines when step 2 gave them, and the reading level (the kernel's
 *    `reader` field) and the locked language (`question_language`) last;
 *  - the parent path's current text (its newest checked rewrite, else the story's line and fate), its points with their
 *    trust words, and only the extracts its points cite (the approved item-7 rule);
 *  - the dig's picks word for word, each marked AI_SUGGESTION, PERSON_EDITED or PERSON_OWN_VIEW;
 *  - the dig's own paths in the judges' order, their points, which of them are still disputed, and the extracts they cite.
 * Everything a model or the person wrote is evidence: it travels only inside the fence, one named field each, as JSON.
 * Points are named P1…Pn (the parent path's first, then each dig path's) and the dig's paths D1…Dk; ids never reach a
 * model, and the maps here turn the refs back before anything is stored.
 *
 * THE 100K GUARD (W0-1 §1.4): a call may go only if (body bytes / 2) + 2,048 ≤ 100,000, a body of at most 195,904 bytes.
 * The largest call is the writer's second round (the material, its own draft, the checker's problem), so the material is
 * fitted to the first round's packet plus a fixed room for that turn; every packet sent passes the guard again
 * (`pathRewriteGuard`). THE LADDER (W0-1's whole-statement rule, never a cut inside a text): the first step that fits is
 * used; each step keeps fewer whole points (disputed points first) and only the extracts of the points kept; the question,
 * the path's text, the picks and every path's statement always stay whole. Nothing fits: TOO_LARGE, the rewrite fails.
 * A dig that names COMPLETE EXAMPLES (a recipe, up to 16,000 bytes; the end game, stage 2, Task 28d) has two steps more before any point is left
 * out: each example's text once in the whole rewrite, naming every point that cites it; then each cut to the short quote people are shown, as the
 * story cuts it, and so on every later step. A dig without one has the steps it always had.
 */

export const PATH_REWRITE_TOKEN_LINE = 100_000 as const;
/** The guard's room for what the body holds besides the messages, in tokens (W0-1 §1.4). */
export const PATH_REWRITE_GUARD_ROOM_TOKENS = 2_048 as const;
/** (195,904 / 2) + 2,048 = 100,000: the largest body a rewrite call may send. */
export const PATH_REWRITE_BODY_MAX_BYTES = 195_904 as const;
/** The body's members besides the messages (model, max_tokens, response format, thinking), counted at a fixed allowance. */
export const PATH_REWRITE_BODY_OTHER_MEMBERS_BYTES = 1_024 as const;
/** Room for round 2's turn: the writer's own draft (at most 8,192 tokens) and the checker's problem. */
export const PATH_REWRITE_ROUND_TWO_ROOM_BYTES = 40 * 1024;
export const PATH_REWRITE_INPUT_OVER_LIMIT = "PATH_REWRITE_INPUT_OVER_LIMIT" as const;

/** The guard: true exactly when (bodyBytes / 2) + 2,048 ≤ 100,000. */
export function pathRewriteBodyFits(bodyBytes: number): boolean {
  if (!Number.isSafeInteger(bodyBytes) || bodyBytes < 0) throw new RangeError("PATH_REWRITE_BODY_BYTES_INVALID");
  return bodyBytes / 2 + PATH_REWRITE_GUARD_ROOM_TOKENS <= PATH_REWRITE_TOKEN_LINE;
}

/** A packet's body as the guard measures it: the messages as JSON, plus the fixed allowance for the other members. */
export function pathRewriteBodyBytes(packet: PromptPacket): number {
  return Buffer.byteLength(JSON.stringify({ messages: packet.messages }), "utf8") + PATH_REWRITE_BODY_OTHER_MEMBERS_BYTES;
}

/**
 * Every packet a rewrite call sends passes here before it goes (the gateway's `vendorPacketOf`). One the estimate puts over the
 * line is asked the vendor's own count (`count`, the gateway's), and refused, nothing sent, only when that count is over the line
 * or none can be had (`underLineByCount`).
 */
export async function pathRewriteGuard(packet: PromptPacket, count?: SentPacketCount): Promise<PromptPacket> {
  if (await underLineByCount(!pathRewriteBodyFits(pathRewriteBodyBytes(packet)), packet, count, PATH_REWRITE_TOKEN_LINE)) return packet;
  throw new TypedDomainError(PATH_REWRITE_INPUT_OVER_LIMIT, "A path-rewrite call stays under 100,000 tokens");
}

/* ----------------------------------------------------------------- the input */

export type PathRewriteQuestion = Readonly<{
  /** The main question (the investigation's first debate), as the person asked it. */
  line: string;
  place: string | null;
  time: string | null;
  purpose: string | null;
  readingLevel: ReadingLevel | null;
  /** The locked question language (its one named field), or null. */
  language: QuestionLanguage | null;
}>;

/** One point as the rewrite reads it. `trust` is the trust word code set (the parent's), null when none. */
export type PathRewritePoint = Readonly<{
  id: string;
  text: string;
  /** The point it argues for or against (another point's id), or null when it argues the path's own answer. */
  onId: string | null;
  side: "for" | "against" | null;
  trust: string | null;
  disputed: boolean;
}>;

/**
 * What a point cites, as the rewrite reads it. Decision 6: on the dig's own paths, the rewrite right after it, the checked
 * extract word for word; on the parent path, an older debate's, only its 120-character shown quote.
 */
export type PathRewriteExtract = Readonly<{
  pointId: string; label: string; site: string; title: string | null; quote: string;
  /** Decision 8: reader 1's note on the page; absent when it wrote none. */
  note?: string;
  /** Task 28d (true only): `quote` is a complete example of what the person asked for, whole. Never sent: it decides only how often its text is. */
  example?: true;
}>;

export type PathRewriteParentPath = Readonly<{
  positionRef: string;
  /** The parent's answer version the path's text belongs to. */
  answerVersion: number;
  /** The path's current text: its newest checked rewrite, else the story's line (no summary) and fate. */
  line: string;
  summary: string | null;
  fate: StoryFate;
  points: readonly PathRewritePoint[];
  extracts: readonly PathRewriteExtract[];
  /**
   * The path is not on the page yet: its text is the card under a public debate's main question a dig adds it from, so whatever the
   * dig writes there is a change. Never sent to a writer: the material reads only the text, the points and the extracts.
   */
  newPath?: true;
  /** With `newPath`: the dig put several cards together, and `line` holds the words of each, a line each. */
  cardsTogether?: true;
  /**
   * What the path settles now, item by item, read only for a dig that rewrites it in items: null when it never settled anything; absent when it
   * was not asked for, or when the path holds a settled text without items, or items that cannot be read (`itemsBeforeOf`).
   */
  settles?: PathSettles | null;
  /** The debate's other paths, asked for with `settles`: what a refusal may say an objection belongs to. */
  otherPaths?: readonly OtherPath[];
}>;
export type OtherPath = Readonly<{ id: string; title: string; question: string }>;

/**
 * What a path settled before a dig, three cases and never one null: its items; none, because it never settled anything; or a text only, so that
 * today's rewrite is asked and the path keeps what it has (asked for items without being shown that text, the AI would give a path without it).
 */
export type ItemsBefore = Readonly<{ kind: "ITEMS"; settles: PathSettles }> | Readonly<{ kind: "NONE" }> | Readonly<{ kind: "TEXT_ONLY" }>;
export function itemsBeforeOf(parent: Pick<PathRewriteParentPath, "settles">): ItemsBefore {
  return parent.settles === undefined ? Object.freeze({ kind: "TEXT_ONLY" }) : parent.settles === null ? Object.freeze({ kind: "NONE" })
    : Object.freeze({ kind: "ITEMS", settles: parent.settles });
}

/**
 * The end game's part of a rewrite's material, for a dig that carries the mark (`PathRewriteDig.endGame`); nothing for any other. `itemsMayGo`: asked
 * in the words that let an item go (`itemsMayGoIn`, ./run-words.ts).
 */
export function endGameOf(dig: Readonly<{ endGame?: Readonly<{ dug: NotebookEntry | null }> }>, parent: Pick<PathRewriteParentPath, "settles" | "otherPaths">, itemsMayGo = false):
  Pick<PathRewriteMaterialInput, "endGame"> {
  return dig.endGame === undefined ? {} : { endGame: Object.freeze({ before: itemsBeforeOf(parent), otherPaths: parent.otherPaths ?? [], dug: dig.endGame.dug,
    ...(itemsMayGo ? { itemsMayGo: true as const } : {}) }) };
}

export type PathRewritePick = Readonly<{ text: string; by: PathRewritePickMark }>;

/** One of the dig's own paths, in the judges' order: its answer and its points. */
export type PathRewriteDigPath = Readonly<{
  positionRef: string;
  statement: string;
  points: readonly PathRewritePoint[];
  extracts: readonly PathRewriteExtract[];
  /**
   * A path debate dig's own finding for this path, its answer so far's fate (HELD_UP, PARTLY_HELD, FELL, SET_ASIDE), so the rewrite can
   * say plainly that a position did not hold. Absent: none read (an R22 dig, or a path with no answer so far).
   */
  verdict?: StoryFate;
}>;

export type PathRewriteMaterialInput = Readonly<{
  question: PathRewriteQuestion;
  parent: PathRewriteParentPath;
  picks: readonly PathRewritePick[];
  digPaths: readonly PathRewriteDigPath[];
  /**
   * The dig's own question as it was asked (its stored ask's line): what the dig set out to settle, with the lines it carried (a dig
   * started from its brief carries the person's answers and the brief's note for the debaters). Absent: not read.
   */
  digQuestion?: string;
  /**
   * "v4": a dig's own rewrite, written by the v4 writer: the material adds what was dug (`dug`), and a path new on the page is marked
   * `new`, with no fate. Absent: v3's material, a climb's, byte for byte as before.
   */
  version?: PathRewriteVersion;
  /** v4: the point the dig was started from (`dugPointOf`). */
  dug?: DugPoint;
  /**
   * The end game, stage 2: set for a dig that carries its mark, on the dig's own rewrite and on each level above it. The path is rewritten in
   * items (the writer, the box `items`, `other_paths`, what the reply is checked against), unless it holds a text only. `dug`: the notebook's
   * entry the dig was started from. `itemsMayGo`: in the words in which the AI may say why an item goes and which one it replaces; absent, in the
   * first ones, as a rewrite begun in them goes on. Absent: today's material, byte for byte.
   */
  endGame?: Readonly<{ before: ItemsBefore; otherPaths: readonly OtherPath[]; dug: NotebookEntry | null; itemsMayGo?: true }>;
}>;
const inItems = (input: Pick<PathRewriteMaterialInput, "endGame">): boolean => input.endGame !== undefined && input.endGame.before.kind !== "TEXT_ONLY";

/** The kinds of point a dig is started from, as the writer reads them: plain words, no codes. */
export const DUG_POINT_KINDS = Object.freeze({
  WOULD_CHANGE: "what would change the answer",
  OBJECTION: "an objection still standing against the answer",
  LEFT_OUT_PATH: "a path left out before the debate started",
  /** An open point of the answer (its end game) that belongs to no path: the brief's own words for it (`DIG_BRIEF_POINT_KINDS`). */
  // OWNER WORDING
  OPEN_POINT: "a point the answer left open",
  CARDS_TOGETHER: "several open points looked at together, one on each line",
  POINT: "a point under a path",
  PATH: "a whole path"
} as const);
export type DugPointKind = keyof typeof DUG_POINT_KINDS;
/** The point a dig was started from: its kind and its words. */
export type DugPoint = Readonly<{ kind: DugPointKind; text: string }>;

/**
 * What a place under the main question is; null for every other place (a path's, a point's, a narrower point's "open:<path>"). An open point of the
 * answer goes by its own words on a public page and a private copy ("op:…"), by its number on a person's own map ("eg:…"). Whoever asks what a
 * place is asks here.
 */
function cardKindOf(place: string): DugPointKind | null {
  if (place === "w") return "WOULD_CHANGE";
  if (/^o:(?:0|[1-9][0-9]*)$/u.test(place)) return "OBJECTION";
  if (place.startsWith("more-")) return "LEFT_OUT_PATH";
  return PUBLIC_OPEN_POINT_PLACE.test(place) || parseEndGamePlace(place) !== null ? "OPEN_POINT" : null;
}
/** Whether a pick's place is one under the main question. */
export const isCardPlace = (place: string): boolean => cardKindOf(place) !== null;
/** That place's kind, in the plain words the writers read. Asked only of a place `isCardPlace` knows; any other reads as it always did. */
export const cardKindWordsOf = (place: string): string => DUG_POINT_KINDS[cardKindOf(place) ?? "LEFT_OUT_PATH"];

/**
 * The point a dig was started from, from what the rewrite reads: the notebook's entry its mark names, in the entry's own words, an open point
 * of the answer when it belongs to no path; a card under the main question when the path is new (made from that card, which its reference
 * names: what would change the answer, an objection, a path left out before Start, an open point; or from several put together), its words
 * the path's text before; else one point when the dig carried one pick, its words; else the whole path, its text before.
 */
export function dugPointOf(input: Readonly<{ positionRef: string; parent: Pick<PathRewriteParentPath, "line" | "newPath" | "cardsTogether">; picks: readonly PathRewritePick[];
  endGame?: PathRewriteMaterialInput["endGame"] }>): DugPoint {
  const entry = input.endGame?.dug ?? null;
  if (entry !== null) return Object.freeze({ kind: (entry.belongs_to ?? entry.path_id) === null ? "OPEN_POINT" : "POINT", text: entry.text });
  const place = input.parent.newPath === true ? publicAddedPathPlaceOf(input.positionRef) : null;
  if (place !== null) {
    const kind = input.parent.cardsTogether === true ? "CARDS_TOGETHER" : cardKindOf(place) ?? "LEFT_OUT_PATH";
    return Object.freeze({ kind, text: input.parent.line });
  }
  if (input.picks.length === 1) return Object.freeze({ kind: "POINT", text: input.picks[0]!.text });
  return Object.freeze({ kind: "PATH", text: input.parent.line });
}

export type PathRewriteMaterial =
  | Readonly<{
    kind: "BUILT";
    material: PathRewriteCallMaterial;
    /** P-ref → point id, D-ref → the dig path's position ref. */
    pointIds: ReadonlyMap<string, string>;
    digPathRefs: ReadonlyMap<string, string>;
    /** What a reply in items is checked against (`PathRewriteRunCall.endGame`, without the runner's own errors); null: today's reply. */
    endGame: Omit<NonNullable<PathRewriteRunCall["endGame"]>, "endsCopy"> | null;
    /** The ladder step used, 1 (everything whole) to 5; to 7 on a dig that names complete examples (`stepsOf`). */
    ladderStep: number;
    /** The first round's writer body, as the guard measures it. */
    bodyBytes: number;
  }>
  | Readonly<{ kind: "TOO_LARGE"; bodyBytes: number }>;

/** Each step's caps: whole points kept per dig path, and on the parent path (Infinity: all). */
export const PATH_REWRITE_LADDER = Object.freeze([
  Object.freeze({ digPoints: Number.POSITIVE_INFINITY, parentPoints: Number.POSITIVE_INFINITY }),
  Object.freeze({ digPoints: 8, parentPoints: Number.POSITIVE_INFINITY }),
  Object.freeze({ digPoints: 4, parentPoints: 12 }),
  Object.freeze({ digPoints: 2, parentPoints: 6 }),
  Object.freeze({ digPoints: 0, parentPoints: 3 })
]);

/** How a step writes complete examples: whole for every point that cites one, whole once for all of them, or once and cut to the shown quote. */
type ExampleForm = "EACH" | "ONCE" | "CUT";
type LadderStep = (typeof PATH_REWRITE_LADDER)[number] & Readonly<{ examples: ExampleForm }>;

/** The steps of one rewrite: the ladder's, and for a dig that names complete examples the two that keep every point (Task 28d). */
function stepsOf(input: PathRewriteMaterialInput): readonly LadderStep[] {
  const [whole, ...fewer] = PATH_REWRITE_LADDER;
  if (!input.digPaths.some((path) => path.extracts.some((extract) => extract.example === true))) {
    return PATH_REWRITE_LADDER.map((step) => ({ ...step, examples: "EACH" }));
  }
  return [{ ...whole!, examples: "EACH" }, { ...whole!, examples: "ONCE" }, { ...whole!, examples: "CUT" },
    ...fewer.map((step): LadderStep => ({ ...step, examples: "CUT" }))];
}

/* ----------------------------------------------------------------- the build */

const field = (name: string, content: string): FramedMaterialField => Object.freeze({ name, content });

/** The points a step keeps: disputed points first, then in order, up to the cap; written in their own order. */
function keptPoints(points: readonly PathRewritePoint[], cap: number): readonly PathRewritePoint[] {
  if (points.length <= cap) return points;
  const chosen = new Set([...points.filter((point) => point.disputed), ...points.filter((point) => !point.disputed)]
    .slice(0, cap).map((point) => point.id));
  return points.filter((point) => chosen.has(point.id));
}

type Refs = Readonly<{ pointRef: ReadonlyMap<string, string>; digRef: ReadonlyMap<string, string> }>;

/** Refs over the WHOLE input, before any step: a point keeps its P-number on every step of the ladder. */
function refsOf(input: PathRewriteMaterialInput): Refs {
  const pointRef = new Map<string, string>();
  for (const point of [...input.parent.points, ...input.digPaths.flatMap((path) => path.points)]) {
    if (pointRef.has(point.id)) throw new TypedDomainError("PATH_REWRITE_POINT_IDS_INVALID", "A point is given once");
    pointRef.set(point.id, `P${String(pointRef.size + 1)}`);
  }
  const digRef = new Map<string, string>();
  for (const path of input.digPaths) {
    if (digRef.has(path.positionRef)) throw new TypedDomainError("PATH_REWRITE_DIG_PATHS_INVALID", "A dig path is given once");
    digRef.set(path.positionRef, `D${String(digRef.size + 1)}`);
  }
  return Object.freeze({ pointRef, digRef });
}

/** A point argues its path's answer (`on` the path's ref) or another point kept beside it (that point's ref). */
function pointsJson(points: readonly PathRewritePoint[], refs: Refs, ownRef: string) {
  const here = new Set(points.map((point) => point.id));
  return points.map((point) => ({
    ref: refs.pointRef.get(point.id)!,
    text: point.text,
    on: point.onId !== null && here.has(point.onId) ? refs.pointRef.get(point.onId)! : ownRef,
    ...(point.side === null ? {} : { side: point.side }),
    ...(point.trust === null ? {} : { trust: point.trust }),
    ...(point.disputed ? { disputed: true } : {})
  }));
}

/**
 * Only the extracts the kept points cite, in the order given. `examples`: the points of the whole rewrite that cite each complete example, by its
 * label; then an example stands once, under the first path that cites it, `point` naming them all (each entry is taken out of the map as it is
 * written). Absent: every point with its own.
 */
function sourcesJson(extracts: readonly PathRewriteExtract[], kept: readonly PathRewritePoint[], refs: Refs, examples?: Map<string, string[]>, cut = false) {
  const keptIds = new Set(kept.map((point) => point.id));
  return extracts.filter((extract) => keptIds.has(extract.pointId)).flatMap((extract) => {
    const once = examples !== undefined && extract.example === true;
    const citing = once ? examples.get(extract.label) : [refs.pointRef.get(extract.pointId)!];
    if (once) examples.delete(extract.label);
    return citing === undefined ? [] : [{ extract, citing, quote: once && cut ? cutQuoteAtWordEdge(extract.quote) : extract.quote }];
  }).map(({ extract, citing, quote }) => ({
    ref: extract.label,
    point: citing.join(", "),
    site: extract.site,
    ...(extract.title === null ? {} : { title: extract.title }),
    quote,
    ...(extract.note === undefined ? {} : { note: extract.note })
  }));
}

/** The items the path holds, each with the refs of the points it rests on that the material keeps: no older point is named, and no id. */
function itemsJson(input: PathRewriteMaterialInput, refs: Refs, kept: ReadonlySet<string>) {
  const before = input.endGame?.before;
  return before?.kind !== "ITEMS" ? [] : before.settles.items.map((one) => ({ item: one.item,
    rests_on: one.rests_on.flatMap((id) => { const ref = refs.pointRef.get(id); return ref !== undefined && kept.has(ref) ? [ref] : []; }),
    disputed: one.disputed, other: one.other }));
}

type Step = Readonly<{ fields: readonly FramedMaterialField[]; keptRefs: ReadonlySet<string> }>;

/** The kept points of the dig's paths that cite each complete example, by its label, each once, in their order. */
function examplePointsOf(digPaths: readonly PathRewriteDigPath[], cap: number, refs: Refs): Map<string, string[]> {
  const citing = new Map<string, string[]>();
  for (const path of digPaths) {
    const kept = new Set(keptPoints(path.points, cap).map((point) => point.id));
    for (const extract of path.extracts) {
      if (extract.example !== true || !kept.has(extract.pointId)) continue;
      const named = citing.get(extract.label) ?? [];
      const ref = refs.pointRef.get(extract.pointId)!;
      if (!named.includes(ref)) citing.set(extract.label, [...named, ref]);
    }
  }
  return citing;
}

function fieldsAt(input: PathRewriteMaterialInput, refs: Refs, step: LadderStep): Step {
  const question = input.question;
  const parentPoints = keptPoints(input.parent.points, step.parentPoints);
  const kept = new Set(parentPoints.map((point) => refs.pointRef.get(point.id)!));
  // v4: a path the dig made from a card is new: no earlier fate (nobody weighed it), and the writer is told so.
  const isNew = input.version === "v4" && input.parent.newPath === true;
  const examples = step.examples === "EACH" ? undefined : examplePointsOf(input.digPaths, step.digPoints, refs);
  const digPaths = input.digPaths.map((digPath, at) => {
    const ownRef = refs.digRef.get(digPath.positionRef)!;
    const keptHere = keptPoints(digPath.points, step.digPoints);
    for (const point of keptHere) kept.add(refs.pointRef.get(point.id)!);
    return { ref: ownRef, place: at + 1, statement: digPath.statement, ...(digPath.verdict === undefined ? {} : { verdict: digPath.verdict }),
      points: pointsJson(keptHere, refs, ownRef), sources: sourcesJson(digPath.extracts, keptHere, refs, examples, step.examples === "CUT") };
  });
  const items = itemsJson(input, refs, kept);
  const otherPaths = inItems(input) ? input.endGame!.otherPaths.map(({ id, title, question: asked }) => ({ id, title, question: asked })) : [];
  const path = {
    ...(isNew ? { new: true } : {}),
    line: input.parent.line,
    ...(input.parent.summary === null ? {} : { summary: input.parent.summary }),
    ...(isNew ? {} : { fate: input.parent.fate }),
    ...(items.length === 0 ? {} : { items }),
    points: pointsJson(parentPoints, refs, "path"),
    sources: sourcesJson(input.parent.extracts, parentPoints, refs)
  };
  return Object.freeze({ keptRefs: kept, fields: Object.freeze([
    field("question", question.line),
    ...(question.place === null ? [] : [field("place", question.place)]),
    ...(question.time === null ? [] : [field("time", question.time)]),
    ...(question.purpose === null ? [] : [field("purpose", question.purpose)]),
    field("path", JSON.stringify(path)),
    field("picks", JSON.stringify(input.picks.map((pick) => ({ text: pick.text, marked: pick.by })))),
    ...(input.digQuestion === undefined ? [] : [field("dig_question", input.digQuestion)]),
    ...(input.version !== "v4" || input.dug === undefined ? [] : [field("dug", JSON.stringify({ kind: DUG_POINT_KINDS[input.dug.kind], text: input.dug.text }))]),
    ...(otherPaths.length === 0 ? [] : [field("other_paths", JSON.stringify(otherPaths))]),
    field("dig_paths", JSON.stringify(digPaths))
  ]) });
}

/** The reader and locked-language fields, last, as every final writer's material ends. */
function closing(input: PathRewriteMaterialInput, fields: readonly FramedMaterialField[]): readonly FramedMaterialField[] {
  return Object.freeze(withQuestionLanguageField(withReaderField(fields, input.question.readingLevel), input.question.language));
}

/** The writer a material is measured for and sent to: v5 for a dig's own rewrite, the climb's writer for a climb's; in items, the end game's of each. */
export function pathRewriteWriterContractOf(version: PathRewriteVersion | undefined, endGame?: PathRewriteMaterialInput["endGame"]) {
  return pathRewriteContractsOf(version ?? "v3", inItems({ ...(endGame === undefined ? {} : { endGame }) }), endGame?.itemsMayGo === true).writer;
}

/**
 * What a reply in items is checked against. An item may rest on every point the material kept, a refusal may name the dig's alone. `direct`:
 * the dig's points that stand on a dig path's own opening and speak against it, read from the input before the packet is cut (a kept point
 * whose own parent was cut also reads as standing on the path there); none on a climb, whose debates below answered them.
 */
function endGameIndexOf(input: PathRewriteMaterialInput, refs: Refs, kept: ReadonlySet<string>): Extract<PathRewriteMaterial, { kind: "BUILT" }>["endGame"] {
  if (!inItems(input)) return null;
  const { before, otherPaths } = input.endGame!;
  const digPoints = input.digPaths.flatMap((path) => path.points);
  const refsOfPoints = (points: readonly PathRewritePoint[]) => new Set(points.map((point) => refs.pointRef.get(point.id)!));
  const notTaken = new Set([...refsOfPoints(digPoints)].filter((ref) => kept.has(ref)));
  const items = before.kind === "ITEMS" ? before.settles.items : [];
  const digIds = new Set(digPoints.map((point) => point.id));
  // An item the reply leaves out without a reason is put back, never as settled where the dig's own findings may be why it went: disputed, the
  // other side having given no version. A level above a dig says so only of an item that rests on the debate below, which has just changed.
  const backAs = (one: PathSettles["items"][number]) => (!one.disputed && (input.version === "v4" || one.rests_on.some((id) => digIds.has(id)))
    ? { ...one, disputed: true, other: null } : one);
  const idsOfRefs = new Map([...refs.pointRef].flatMap(([id, ref]) => (kept.has(ref) ? [[ref, id] as const] : [])));
  // A point held up unless the dig left it disputed or answered it: a point against it stands on it that is not disputed itself, read from the input
  // before the packet is cut. An item then stays.
  const answered = new Set(digPoints.flatMap((point) => (point.side === "against" && !point.disputed && point.onId !== null ? [point.onId] : [])));
  const mayGo: ItemsMayGo | undefined = input.endGame!.itemsMayGo === undefined ? undefined : { items, idOf: (ref) => idsOfRefs.get(ref),
    heldUp: new Set([...refsOfPoints(digPoints.filter((point) => !point.disputed && !answered.has(point.id)))].filter((ref) => kept.has(ref))),
    // A level above reads the points of the debate below, never the dig's: what the dig changed there stands in that path's items (`childStatementOf`).
    leftDisputed: input.version === "v4" ? refsOfPoints(digPoints.filter((point) => point.disputed)) : new Set(),
    below: input.version === "v4" ? [] : input.digPaths.flatMap((path) => path.statement.split("\n").slice(1)) };
  const texts = items.map((one) => one.item);
  return Object.freeze({
    refs: idsOfRefs,
    notTaken,
    ...(mayGo === undefined ? {} : { mayGo: { earlier: texts, sameWords: (one: string, other: string) => itemForm(one) === itemForm(other), sameItem: namesItem,
      namedBy: (what: string) => itemsNamedBy(what, texts), notProven: (draft: Parameters<typeof earlierItemsIn>[1], prior?: Parameters<typeof replacementsNotProven>[3]) => replacementsNotProven(draft, notTaken, mayGo, prior) } }),
    otherPaths: new Set(otherPaths.map((path) => path.id)),
    direct: input.version === "v4" ? refsOfPoints(digPoints.filter((point) => point.onId === null && point.side === "against")) : new Set<string>(),
    earlier: items.length === 0 ? null : Object.freeze({ path: input.parent.positionRef, items: Object.freeze(items.map(backAs)),
      placesIn: (draft: Parameters<typeof earlierItemsIn>[1]) => earlierItemsIn(items, draft, notTaken, mayGo) })
  });
}

/**
 * The material, at the first ladder step whose first-round writer packet plus round 2's room passes the guard. The refs
 * the reply may rest on are the points that step kept.
 */
export function buildPathRewriteMaterial(input: PathRewriteMaterialInput, options: Readonly<{ fromStep?: number }> = {}): PathRewriteMaterial {
  const refs = refsOf(input);
  const personWords = input.picks.some((pick) => pick.by !== "AI_SUGGESTION");
  let bodyBytes = 0;
  for (const [at, step] of stepsOf(input).entries()) {
    if (at + 1 < (options.fromStep ?? 1)) continue;
    const { fields, keptRefs } = fieldsAt(input, refs, step);
    const writer = closing(input, fields);
    bodyBytes = pathRewriteBodyBytes(buildFramedPrompt({ contract: pathRewriteWriterContractOf(input.version, input.endGame), material: writer }).packet);
    if (!pathRewriteBodyFits(bodyBytes + PATH_REWRITE_ROUND_TWO_ROOM_BYTES)) continue;
    const index = Object.freeze({ pointRefs: keptRefs, digPathRefs: Object.freeze([...refs.digRef.values()]), personWords,
      ordinaryRefWords: ordinaryRefWordsOf(writer.map((one) => one.content)), questionLine: input.question.line,
      ...(input.question.language === null ? {} : { languageCode: input.question.language.code }),
      ...(input.version === "v4" ? { version: "v4" as const, newPath: input.parent.newPath === true,
        ...(input.dug === undefined ? {} : { dugText: input.dug.text }) } : {}) });
    const checkerOf = (candidate: PathRewriteDraft): readonly FramedMaterialField[] =>
      closing(input, [...fields, field("rewrite", JSON.stringify(candidate))]);
    return Object.freeze({
      kind: "BUILT" as const,
      material: Object.freeze({ writer, checkerOf, index }),
      pointIds: new Map([...refs.pointRef].map(([id, name]) => [name, id] as const)),
      digPathRefs: new Map([...refs.digRef].map(([id, name]) => [name, id] as const)),
      endGame: endGameIndexOf(input, refs, keptRefs),
      ladderStep: at + 1,
      bodyBytes
    });
  }
  return Object.freeze({ kind: "TOO_LARGE" as const, bodyBytes });
}

/**
 * A path as the level above reads it: its line and its summary, and, when it was read with what it settles, those items below, one to a line, so
 * an amount that changed among them alone reaches the level above.
 */
export function childStatementOf(path: Pick<PathRewriteParentPath, "line" | "summary" | "settles">): string {
  const text = path.summary === null ? path.line : `${path.line} ${path.summary}`;
  const settles = path.settles ?? null;
  return settles === null || settles.items.length === 0 ? text : `${text}\n${settledTextOf(settles)}`;
}

/* ----------------------------------------------------------------- the rewrite's items, as they are kept */

type Settled = PathSettles["items"][number];
/** An item as two versions of it are compared: its text and its other side (`itemForm`), and whether it is disputed. */
export const settledItemForm = (one: Settled): string => JSON.stringify([itemForm(one.item), one.disputed, itemForm(one.other ?? "")]);
/**
 * Whether `one` is `earlier` as code puts it back when a reply leaves it out: the same item, now disputed without the other side's version, and on
 * no point it did not rest on. That is no finding of the dig (path-change.ts), and it keeps its points (`settlesOfRewrite`).
 */
export const isPutBack = (earlier: Settled, one: Settled): boolean => !earlier.disputed && one.disputed && one.other === null
  && itemForm(one.item) === itemForm(earlier.item) && one.rests_on.every((id) => earlier.rests_on.includes(id));

/**
 * What a rewrite in items leaves the path with: the reply's items and refusals by their points' ids, and what the AI was not asked to repeat.
 *  - An item kept as it was (its text, its dispute and its other side) keeps the points it rested on that the material did not show, all of them
 *    when the reply names none; never a point the reply itself refuses. So does an item code put back as disputed.
 *  - The path's earlier refusals stay, before the dig's own, less every point an item now rests on or the reply refuses anew.
 *  - That list has an end: where both together pass `settlesNotTakenMax` or `settlesMaxBytes`, the oldest go, counted in the log, never one of
 *    the reply's. Each stands in the notebook as an entry of its own.
 * `refs`: the reply's index. Undefined when the draft is no reply in items.
 *
 * `itemsMayGo`: the AI could say why an item goes and what replaces it. A point that shows an item must go was taken, not refused, so another item
 * keeps it; and the reason such an item went, which names a point an item may rest on, stays as long as the item is gone: what a later dig settled
 * is set aside no more, whatever point either names.
 */
export function settlesOfRewrite(draft: PathRewriteDraft, refs: ReadonlyMap<string, string>, before: ItemsBefore,
  log: (event: string, detail: Record<string, unknown>) => void, itemsMayGo = false): PathSettles | undefined {
  const given = pathSettlesOfDraft(draft);
  if (given === null) return undefined;
  const reply = pathSettlesOf(given, (ref) => refs.get(ref));
  if (before.kind !== "ITEMS") return reply;
  const shown = new Set(refs.values());
  const old = [...before.settles.items];
  const wentFor = (what: string): boolean => itemsMayGo && itemsNamedBy(what, before.settles.items.map((one) => one.item)).length > 0;
  // By the reply's own words: what is stored of an item too long for a refusal is its beginning.
  const refused = new Set(given.not_taken.filter((one) => !wentFor(one.what)).flatMap((one) => refs.get(one.point) ?? []));
  const items = reply.items.map((one) => {
    const same = old.findIndex((earlier) => settledItemForm(earlier) === settledItemForm(one));
    const at = same !== -1 ? same : one.rests_on.length === 0 ? old.findIndex((earlier) => isPutBack(earlier, one)) : -1;
    if (at === -1) return one;
    const back = old.splice(at, 1)[0]!.rests_on.filter((id) => !refused.has(id) && (one.rests_on.length === 0 || !shown.has(id)));
    return { ...one, rests_on: [...new Set([...one.rests_on, ...back])] };
  });
  const fits = (settles: PathSettles): boolean => settlesBytesOf(settles) <= PATH_RESULT_LIMITS.settlesMaxBytes;
  let kept: PathSettles = { ...reply, items };
  if (!fits(kept)) {
    log("PATH_REWRITE_OLD_POINTS_LEFT_OUT", { items: items.length });
    kept = reply;
  }
  const rested = new Set(kept.items.flatMap((one) => one.rests_on));
  // Only the reason an item went names a point that an item of the same row rests on (`pathSettlesIssues`).
  const restedBefore = new Set(before.settles.items.flatMap((one) => one.rests_on));
  const stoodBefore = before.settles.items.map((one) => one.item);
  const isBack = (what: string): boolean => itemsMayGo && kept.items.some((one) => isBackAs(what, one.item, stoodBefore));
  const reasons = before.settles.not_taken.filter((one) => !refused.has(one.point) && !isBack(one.what)
    && ((itemsMayGo && restedBefore.has(one.point)) || !rested.has(one.point)));
  const withReasonsFrom = (at: number): PathSettles => ({ ...kept, not_taken: [...reasons.slice(at), ...reply.not_taken] });
  let from = Math.max(0, reasons.length + reply.not_taken.length - PATH_RESULT_LIMITS.settlesNotTakenMax);
  while (from < reasons.length && !fits(withReasonsFrom(from))) from += 1;
  if (from > 0) log("PATH_REWRITE_OLD_REASONS_LEFT_OUT", { count: from });
  return withReasonsFrom(from);
}

/* ----------------------------------------------------------------- the dig's own paths, from its settled run */

/**
 * The dig's own paths from the snapshot its story would have read: its positions in the judges' order (the winner, the
 * runner-up, then by final strength, then by id), each with the points that argue it, each point right after the one it
 * argues, following the arrows in their recorded order, each point once; a set-aside node is left out. `disputed` is the second AI's dispute (the story's
 * enrichment). Node ids in free text become "(a point)", as the story's do.
 */
export function pathRewriteDigPathsOf(
  snapshot: Pick<StoryWriteInput, "nodes" | "arrows" | "verdictBasis">,
  enrichment: ReadonlyMap<string, Pick<StoryNodeEnrichment, "reviewOutcome">>,
  extracts: ReadonlyMap<string, readonly PathRewriteExtract[]> = new Map()
): readonly PathRewriteDigPath[] {
  const live = snapshot.nodes.filter((node) => node.excludedReason === null);
  const first = [snapshot.verdictBasis.winner_node_id, snapshot.verdictBasis.runner_up_node_id];
  const rank = (nodeId: string): number => { const at = first.indexOf(nodeId); return at < 0 ? first.length : at; };
  const positions = live.filter((node) => node.isPosition).sort((a, b) => rank(a.nodeId) - rank(b.nodeId)
    || (b.finalStrength ?? Number.NEGATIVE_INFINITY) - (a.finalStrength ?? Number.NEGATIVE_INFINITY)
    || (a.nodeId < b.nodeId ? -1 : a.nodeId > b.nodeId ? 1 : 0));
  return pathRewriteDigPathsOfRoots(snapshot, enrichment, extracts, positions.map((node) => ({ ref: node.nodeId, rootNodeId: node.nodeId })));
}

/**
 * V4 start step, Task 55 (spec 2026-11-03 §4.4): a dig's own paths. A dig that is itself a path debate hands its roots in force (its
 * paths b<n>, by root index): its own paths are those, each read from its own root and named by its id. An R22 dig hands none: its
 * positions in the judges' order, by their node ids, exactly as before.
 */
export function pathRewriteDigPathsOfDig(
  snapshot: Pick<StoryWriteInput, "nodes" | "arrows" | "verdictBasis">,
  enrichment: ReadonlyMap<string, Pick<StoryNodeEnrichment, "reviewOutcome">>,
  extracts: ReadonlyMap<string, readonly PathRewriteExtract[]>,
  roots: readonly Readonly<{ ref: string; rootNodeId: string }>[]
): readonly PathRewriteDigPath[] {
  return roots.length === 0 ? pathRewriteDigPathsOf(snapshot, enrichment, extracts) : pathRewriteDigPathsOfRoots(snapshot, enrichment, extracts, roots);
}

/**
 * V4 start step, Task 49: the same walk from the roots given, in their order (a path run's roots, from 0160's `readPathRoots`), each
 * path named by its own ref (`b<n>`) instead of its root's node id. Each point is still given once across the paths, and a point set
 * aside is left out. A root the snapshot does not hold is left out; a root in force that a mark set aside is NOT: it is its path's own
 * answer, argued and answered (a halted leg under it marks the root itself as set aside, and a dig of one path then wrote back nothing).
 * Given the judges' order and each root's own id, it is `pathRewriteDigPathsOf` exactly.
 */
export function pathRewriteDigPathsOfRoots(
  snapshot: Pick<StoryWriteInput, "nodes" | "arrows">,
  enrichment: ReadonlyMap<string, Pick<StoryNodeEnrichment, "reviewOutcome">>,
  extracts: ReadonlyMap<string, readonly PathRewriteExtract[]>,
  roots: readonly Readonly<{ ref: string; rootNodeId: string }>[]
): readonly PathRewriteDigPath[] {
  const live = snapshot.nodes.filter((node) => node.excludedReason === null);
  const byId = new Map(live.map((node) => [node.nodeId, node] as const));
  const anyById = new Map(snapshot.nodes.map((node) => [node.nodeId, node] as const));
  const held = roots.flatMap((root) => {
    const position = anyById.get(root.rootNodeId);
    return position === undefined ? [] : [{ ref: root.ref, position }];
  });
  const claimed = new Set<string>(held.map((root) => root.position.nodeId));
  return Object.freeze(held.map(({ ref, position }) => {
    const points: PathRewritePoint[] = [];
    const visit = (targetId: string) => {
      for (const arrow of snapshot.arrows) {
        if (arrow.targetNodeId !== targetId || claimed.has(arrow.sourceNodeId)) continue;
        const node = byId.get(arrow.sourceNodeId);
        if (node === undefined) continue;
        claimed.add(node.nodeId);
        points.push(Object.freeze({
          id: node.nodeId,
          text: withoutStoryNodeIds(node.claim),
          onId: targetId === position.nodeId ? null : targetId,
          side: arrow.polarity === "support" ? "for" as const : "against" as const,
          trust: null,
          disputed: enrichment.get(node.nodeId)?.reviewOutcome === "dispute"
        }));
        visit(node.nodeId);
      }
    };
    visit(position.nodeId);
    const pointIds = new Set(points.map((point) => point.id));
    return Object.freeze({
      positionRef: ref,
      statement: withoutStoryNodeIds(position.claim),
      points: Object.freeze(points),
      extracts: Object.freeze([...points.flatMap((point) => extracts.get(point.id) ?? [])].filter((entry) => pointIds.has(entry.pointId)))
    });
  }));
}
