import { END_GAME_LIMITS, type Notebook, type NotebookEntry } from "@debateai/contract";
import { replyLanguageCheckFor, replyProseFieldsAt, type QuestionLanguage } from "@debateai/kernel";
import type { FramedMaterialField } from "@debateai/providers";
import {
  LEFTOVER_ATTACK_CALL_SITE_PREFIX, LEFTOVER_PROSE, LEFTOVER_REPLY_CALL_SITE_PREFIX, REPORT_REPLY_ISSUES, argueLeftover, endGameOrdinaryRefWordsOf,
  type LeftoverArgued, type LeftoverCall, type StoryBackupCandidate, type StoryRoleMaker
} from "@debateai/story";
import { materialField, type AnsweredBy } from "./end-game.js";
import { leftoversOf } from "./notebook.js";
import { OWN_EXAMPLES_MAX_BYTES } from "./web-packs.js";

/**
 * THE STEP THAT ARGUES WHAT A DEBATE LEFT OVER (design 2026-12-22, part 5), before the answer is written: the notebook's leftovers in their order,
 * each given to one AI and that AI's proposal to another (packages/story leftover.ts), and what both said, by the entry's ref. What the notebook
 * says of them afterwards is `notebookWithArgued`'s (./notebook.ts). A leftover's number, from 1, is its place in that order: its calls' keys hold it.
 *
 * It never stops a debate (Ruling 56): a leftover it could not argue is in no result, so its entry stays exactly as it was, "not checked".
 * It reads nothing stored: it gets the notebook, and the examples' texts from its caller.
 */

/* ----------------------------------------------------------------- who argues and who answers */

/** Leftover n's two AIs; null when the debate has no two that may sit together. */
export type LeftoverSeats = Readonly<{ seatsOf: (n: number) => Readonly<{ attacker: StoryRoleMaker; replier: StoryRoleMaker }> | null }>;

/**
 * The attackers go round the debate's members in their order. The reply is by the next member of another company; in a debate on one company's AIs,
 * of another model (`modelOf` names the model behind a provider ref). So the two are never the same AI, and with one alone nobody argues: one AI
 * never closes a point (Rulings 58 and 80). A member that answered at a key on record keeps it, so its paid answer is handed back; a recorded
 * reply only beside an attacker it may answer.
 */
export function leftoverSeatsOf(input: Readonly<{ members: readonly StoryBackupCandidate[]; oneCompany: boolean; modelOf: (ref: string) => string;
  answeredBy: AnsweredBy }>): LeftoverSeats {
  const { members, oneCompany, modelOf, answeredBy } = input;
  const groupOf = (member: StoryBackupCandidate): string => (oneCompany ? modelOf(member.providerRef) : member.maker);
  const recordedAt = (key: string): readonly StoryBackupCandidate[] => {
    const refs = answeredBy((callSiteKey) => callSiteKey === key);
    return members.filter((member) => refs.includes(member.providerRef));
  };
  return Object.freeze({ seatsOf: (n: number) => {
    const attacker = recordedAt(`${LEFTOVER_ATTACK_CALL_SITE_PREFIX}${String(n)}`)[0] ?? members[(n - 1) % members.length];
    if (attacker === undefined) return null;
    const after = members.indexOf(attacker) + 1;
    const replier = [...recordedAt(`${LEFTOVER_REPLY_CALL_SITE_PREFIX}${String(n)}`), ...members.slice(after), ...members.slice(0, after)]
      .find((member) => groupOf(member) !== groupOf(attacker));
    return replier === undefined ? null : Object.freeze({ attacker, replier });
  } });
}

/* ----------------------------------------------------------------- what they are handed */

/**
 * The most bytes of each box. `open_point`: the notebook's own guard for an entry's long texts; the point's text has none of its own.
 * `settled_so_far`: as much again. `example`: what one path's complete examples may hold together in a call that argues it. A guard against a
 * runaway, never a cut: what does not fit whole is left out, and without its point or its example a leftover is not argued.
 */
export const LEFTOVER_BOX_MAX_BYTES = Object.freeze({ open_point: END_GAME_LIMITS.entryTextMaxChars, settled_so_far: 12_000, example: OWN_EXAMPLES_MAX_BYTES });
const bytesOf = (text: string): number => Buffer.byteLength(text, "utf8");

/**
 * What both calls read first. The question's box is `question` and no other: `argueLeftover` finds it by that name, and under another a question
 * about an earlier report could not be answered about it. The type holds a caller to it.
 */
export type LeftoverShared = readonly [Readonly<{ name: "question"; content: string }>, ...FramedMaterialField[]];
export const leftoverSharedOf = (question: string, wanted: string): LeftoverShared =>
  Object.freeze([Object.freeze({ name: "question", content: question }), materialField("wanted", wanted)] as const);

/** The language check of both replies: every text of either, since a person may read each. */
export const leftoverLanguageCheckFor = (questionLine: string, language: QuestionLanguage | null | undefined): LeftoverCall["languageCheck"] =>
  replyLanguageCheckFor(questionLine, language, LEFTOVER_PROSE);

/** An entry's text after the title of its path, as a conflict's halves are written (./notebook.ts `halfOf`); one of no path, its text alone. */
const withTitle = (title: string | null, text: string): string => (title === null ? text : `${title} — ${text}`);
/** The title of the path a point belongs to, where that is another path than the one that raised it; else its own. */
const titleOf = (entry: NotebookEntry, notebook: Notebook): string | null =>
  notebook.entries.find((one) => entry.belongs_to !== undefined && one.path_id === entry.belongs_to && one.path !== null)?.path ?? entry.path;

/**
 * What the debate settled, as a list of texts within its box: the items of the point's own path first (of both paths, for a conflict), then the
 * others', each whole or not at all, told in the notebook's order. An item two paths settled differently is not told as settled: it is itself open.
 */
function settledAround(entry: NotebookEntry, notebook: Notebook): string {
  const inConflict = new Set(notebook.entries.flatMap((one) => one.about ?? []));
  const near = new Set([entry.path_id, entry.belongs_to, ...notebook.entries.filter((one) => entry.about?.includes(one.ref)).map((one) => one.path_id)]);
  const settled = notebook.entries.filter((one) => one.kind === "SETTLED" && one.status === "SETTLED" && !inConflict.has(one.ref));
  const isNear = (one: NotebookEntry): boolean => one.path_id !== null && near.has(one.path_id);
  const kept = new Set<NotebookEntry>();
  const told = (): string => JSON.stringify(settled.filter((one) => kept.has(one)).map((one) => withTitle(one.path, one.text)));
  for (const one of [...settled.filter(isNear), ...settled.filter((other) => !isNear(other))]) {
    kept.add(one);
    if (bytesOf(told()) > LEFTOVER_BOX_MAX_BYTES.settled_so_far) kept.delete(one);
  }
  return told();
}

/**
 * The three boxes of L26 for one leftover: `open_point`, `settled_so_far` and, for a page's example, `example`. Null: it cannot be argued, because its
 * point is too long for its box, or its example is not there or too long.
 *
 * The entry's words and its path's title, nothing else of it: never a ref (an AI that reads "N3" may write "N3"), a point's id, an address or a run, and
 * never a `reason`. A path's reason for refusing an objection stays in the debate's own notebook and is on no public page's; the notebook does not
 * say which of the two it is, so no reason is sent from either.
 */
export function leftoverMaterialOf(entry: NotebookEntry, notebook: Notebook, exampleText: string | null): readonly FramedMaterialField[] | null {
  const point = withTitle(titleOf(entry, notebook), entry.text);
  const example = entry.kind === "EXAMPLE" ? exampleText : undefined;
  if (bytesOf(point) > LEFTOVER_BOX_MAX_BYTES.open_point || example === null || bytesOf(example ?? "") > LEFTOVER_BOX_MAX_BYTES.example) return null;
  return Object.freeze([materialField("open_point", point), materialField("settled_so_far", settledAround(entry, notebook)),
    ...(example === undefined ? [] : [materialField("example", example)])]);
}

/** The most bytes `count` argued leftovers can add to the writer's notebook: four texts each, of 1,000 characters of three bytes. */
export const leftoverSpareBytes = (count: number): number => count * 4 * 1_000 * 3;

/* ----------------------------------------------------------------- the replies */

/** A word shaped like a notebook entry's ref. */
const ENTRY_REF_WORD = /(?<![\p{L}\p{N}])N[1-9][0-9]*(?![\p{L}\p{N}])/gu;

/**
 * The caller's check, after one more: a text that names an entry of the notebook is refused, in the words every such reply is asked again with, since
 * a person cannot read "N3". A word of that shape the boxes themselves use ("flour of type N3") may stand.
 */
function checkWithRefs(notebook: Notebook, material: readonly FramedMaterialField[], languageCheck: LeftoverCall["languageCheck"]): LeftoverCall["languageCheck"] {
  const ordinary = endGameOrdinaryRefWordsOf(material.map((field) => field.content));
  const refs = new Set(notebook.entries.map((entry) => entry.ref).filter((ref) => !ordinary.has(ref)));
  return (value) => {
    const naming = replyProseFieldsAt(value, LEFTOVER_PROSE).filter((prose) => (prose.text.match(ENTRY_REF_WORD) ?? []).some((word) => refs.has(word)));
    return naming.length > 0 ? naming.map((prose) => ({ code: "custom", path: prose.path, message: REPORT_REPLY_ISSUES.refInProse })) : languageCheck?.(value) ?? [];
  };
}

/* ----------------------------------------------------------------- the step */

/** Which of leftover n's two calls an earlier copy of the run got answered. */
export type LeftoverRecorded = "NONE" | "ATTACK" | "BOTH";

/**
 * The leftovers argued, by their refs, in their order. The pairs run side by side, a pair's two calls one after the other: at most two calls a leftover.
 *
 * WHICH ONES: those with a call on record are taken whatever `places` says now, since they are paid for (Ruling 94), and a half-made pair is finished;
 * the others, the most important first, get the places those leave. One that cannot be argued (no two AIs, a box that does not fit) takes no place.
 * `onRecordOnly` (Ruling 106: the writing has begun): only whole pairs are read back, since a new reply would change the notebook under it.
 *
 * A failure of either call leaves that leftover not argued and is logged where it happens (`argueLeftover`). A stop that ends this copy of the run
 * leaves as it came, after every call already out is back; from that moment no other pair sends anything.
 */
export async function argueLeftovers(input: Readonly<{ notebook: Notebook; places: number; onRecordOnly: boolean; recorded: (n: number) => LeftoverRecorded;
  seats: LeftoverSeats; exampleTextOf: (entry: NotebookEntry) => string | null; call: Omit<LeftoverCall, "n" | "attacker" | "replier" | "material">;
  shared: LeftoverShared }>): Promise<ReadonlyMap<string, LeftoverArgued>> {
  const { notebook, places, onRecordOnly, call } = input;
  const found = leftoversOf(notebook).map((entry, at) => ({ entry, n: at + 1, recorded: input.recorded(at + 1) }));
  const arguable = found.filter(({ recorded }) => (onRecordOnly ? recorded === "BOTH" : true)).flatMap((one) => {
    const seats = input.seats.seatsOf(one.n);
    const own = seats === null ? null : leftoverMaterialOf(one.entry, notebook, input.exampleTextOf(one.entry));
    return seats === null || own === null ? [] : [{ ...one, ...seats, material: [...input.shared, ...own] }];
  });
  const paidFor = arguable.filter(({ recorded }) => recorded !== "NONE");
  const taken = [...paidFor, ...arguable.filter(({ recorded }) => recorded === "NONE").slice(0, Math.max(0, places - paidFor.length))].sort((one, other) => one.n - other.n);

  let stop: Readonly<{ error: unknown }> | null = null;
  const endsCopy = (error: unknown): boolean => {
    if (!call.endsCopy(error)) return false;
    stop ??= { error };
    return true;
  };
  const send: LeftoverCall["send"] = async (maker, request) => {
    if (stop !== null) throw stop.error;
    return await call.send(maker, request);
  };
  const ended = await Promise.allSettled(taken.map(async ({ entry, n, attacker, replier, material }) => ({ ref: entry.ref, step: await argueLeftover({
    ...call, n, attacker, replier, material, send, endsCopy, languageCheck: checkWithRefs(notebook, material, call.languageCheck) }) })));
  const failed = ended.find((one) => one.status === "rejected");
  if (failed !== undefined) throw failed.reason;
  const argued = new Map(ended.flatMap((one) => (one.status === "fulfilled" && one.value.step !== null ? [[one.value.ref, one.value.step] as const] : [])));
  try {
    call.log("LEFTOVERS", { runId: call.runId, found: found.length, places, argued: argued.size, agreed: [...argued.values()].filter((step) => step.agrees).length });
  } catch {
    // A failing log sink never costs the run its answer.
  }
  return argued;
}
