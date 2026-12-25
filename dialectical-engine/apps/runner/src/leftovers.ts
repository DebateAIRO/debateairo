import { END_GAME_LIMITS, type Notebook, type NotebookEntry } from "@debateai/contract";
import { TypedDomainError, replyLanguageCheckFor, replyProseFieldsAt, type QuestionLanguage } from "@debateai/kernel";
import type { FramedMaterialField } from "@debateai/providers";
import {
  LEFTOVER_ATTACK_CALL_SITE_PREFIX, LEFTOVER_PROSE, LEFTOVER_REPLY_CALL_SITE_PREFIX, REPORT_REPLY_ISSUES, argueLeftover,
  endGameOrdinaryRefWordsOf, holdsHiddenSign, storyFailureCause, type LeftoverArgued, type LeftoverCall, type StoryBackupCandidate, type StoryRoleMaker
} from "@debateai/story";
import { materialField, type AnsweredBy } from "./end-game.js";
import { leftoversOf } from "./notebook.js";
import { RUN_HANDOVER_IMPOSSIBLE, replayingGateway, type ReplayBook } from "./run-replay.js";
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

/** Whether two AIs may not sit together: of one company, or in a debate on one company's AIs one model. */
const sameGroup = (oneCompany: boolean, modelOf: (ref: string) => string, one: StoryBackupCandidate, other: StoryBackupCandidate): boolean =>
  (oneCompany ? modelOf(one.providerRef) === modelOf(other.providerRef) : one.maker === other.maker);

/**
 * The attackers go round the debate's members in their order. The reply is by the next member of another company; in a debate on one company's AIs,
 * of another model (`modelOf` names the model behind a provider ref). So the two are never the same AI, and with one alone nobody argues: one AI
 * never closes a point (Rulings 58 and 80). A member that answered at a key on record keeps it, so its paid answer is handed back; a recorded
 * reply only beside an attacker it may answer.
 */
export function leftoverSeatsOf(input: Readonly<{ members: readonly StoryBackupCandidate[]; oneCompany: boolean; modelOf: (ref: string) => string;
  answeredBy: AnsweredBy }>): LeftoverSeats {
  const { members, oneCompany, modelOf, answeredBy } = input;
  const recordedAt = (key: string): readonly StoryBackupCandidate[] => {
    const refs = answeredBy((callSiteKey) => callSiteKey === key);
    return members.filter((member) => refs.includes(member.providerRef));
  };
  return Object.freeze({ seatsOf: (n: number) => {
    const attacker = recordedAt(`${LEFTOVER_ATTACK_CALL_SITE_PREFIX}${String(n)}`)[0] ?? members[(n - 1) % members.length];
    if (attacker === undefined) return null;
    const after = members.indexOf(attacker) + 1;
    const replier = [...recordedAt(`${LEFTOVER_REPLY_CALL_SITE_PREFIX}${String(n)}`), ...members.slice(after), ...members.slice(0, after)]
      .find((member) => !sameGroup(oneCompany, modelOf, member, attacker));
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
 * `leftOut`: how many found no room.
 */
function settledAround(entry: NotebookEntry, notebook: Notebook): Readonly<{ told: string; leftOut: number }> {
  const inConflict = new Set(notebook.entries.flatMap((one) => one.about ?? []));
  const near = new Set([entry.path_id, entry.belongs_to, ...notebook.entries.filter((one) => entry.about?.includes(one.ref)).map((one) => one.path_id)]);
  const settled = notebook.entries.filter((one) => one.kind === "SETTLED" && one.status === "SETTLED" && !inConflict.has(one.ref));
  const isNear = (one: NotebookEntry): boolean => one.path_id !== null && near.has(one.path_id);
  const kept = new Set<NotebookEntry>();
  const textOf = (one: NotebookEntry): string => withTitle(one.path, one.text);
  // The list's own size, item by item: its two brackets, then each text as it is written there, with a comma before every one but the first.
  let size = 2;
  for (const one of [...settled.filter(isNear), ...settled.filter((other) => !isNear(other))]) {
    const more = bytesOf(JSON.stringify(textOf(one))) + (kept.size === 0 ? 0 : 1);
    if (size + more > LEFTOVER_BOX_MAX_BYTES.settled_so_far) continue;
    size += more;
    kept.add(one);
  }
  return { told: JSON.stringify(settled.filter((one) => kept.has(one)).map(textOf)), leftOut: settled.length - kept.size };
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
  return Object.freeze([materialField("open_point", point), materialField("settled_so_far", settledAround(entry, notebook).told),
    ...(example === undefined ? [] : [materialField("example", example)])]);
}

/**
 * The most bytes `count` argued leftovers can add to the writer's notebook: four texts each, of 1,000 characters of three bytes. The fifth a point keeps when
 * the second AI does not agree (its other side) is not counted: room for all five would let a debate of two paths argue five points where it argues six.
 */
export const leftoverSpareBytes = (count: number): number => count * 4 * 1_000 * 3;

/* ----------------------------------------------------------------- the replies */

/** A word shaped like a notebook entry's ref. */
const ENTRY_REF_WORD = /(?<![\p{L}\p{N}])N[1-9][0-9]*(?![\p{L}\p{N}])/gu;

/**
 * The caller's check, after two more. A text with a sign nobody sees is refused by the rule of the answer's own `would_change` (packages/story
 * `holdsHiddenSign`), since a person may read each of these texts with something turned round or hidden in it. A text that names an entry of the notebook
 * is refused, in the words every such reply is asked again with, since a person cannot read "N3". A word of that shape the boxes themselves use
 * ("flour of type N3") may stand.
 */
function checkWithRefs(notebook: Notebook, material: readonly FramedMaterialField[], languageCheck: LeftoverCall["languageCheck"]): LeftoverCall["languageCheck"] {
  const ordinary = endGameOrdinaryRefWordsOf(material.map((field) => field.content));
  const refs = new Set(notebook.entries.map((entry) => entry.ref).filter((ref) => !ordinary.has(ref)));
  return (value) => {
    const texts = replyProseFieldsAt(value, LEFTOVER_PROSE);
    const hiding = texts.filter((prose) => holdsHiddenSign(prose.text));
    if (hiding.length > 0) return hiding.map((prose) => ({ code: "custom", path: prose.path, message: "SCHEMA_FAILED" }));
    const naming = texts.filter((prose) => (prose.text.match(ENTRY_REF_WORD) ?? []).some((word) => refs.has(word)));
    return naming.length > 0 ? naming.map((prose) => ({ code: "custom", path: prose.path, message: REPORT_REPLY_ISSUES.refInProse })) : languageCheck?.(value) ?? [];
  };
}

/* ----------------------------------------------------------------- the record */

/** Which of leftover n's two calls an earlier copy of the run got answered, for these very words. */
export type LeftoverRecorded = "NONE" | "ATTACK" | "BOTH";
type LeftoverStepCall = Omit<LeftoverCall, "n" | "attacker" | "replier" | "material">;
type LeftoverInputs = Readonly<{ notebook: Notebook; exampleTextOf: (entry: NotebookEntry) => string | null; call: LeftoverStepCall; shared: LeftoverShared }>;
type LeftoverHeld = Readonly<{ recorded: (n: number) => LeftoverRecorded; seats: LeftoverSeats }>;

/** What both calls about one leftover are handed. EXAMPLE_GONE: it is a page's example, and that page's text is not there. Null: a box does not fit. */
function materialFor(input: LeftoverInputs, entry: NotebookEntry): readonly FramedMaterialField[] | "EXAMPLE_GONE" | null {
  const example = entry.kind === "EXAMPLE" ? input.exampleTextOf(entry) : null;
  if (entry.kind === "EXAMPLE" && example === null) return "EXAMPLE_GONE";
  const own = leftoverMaterialOf(entry, input.notebook, example);
  return own === null ? null : [...input.shared, ...own];
}

/**
 * WHAT EARLIER COPIES OF THE RUN LEFT ON RECORD, asked before the first call. A call's name says only a number, so "both answered" is said when
 * the record hands back both answers for these very words, to two AIs still in the debate that may sit together: each leftover with a call on record
 * is argued once against `book` alone, where nothing can be bought. That book is a copy of its own, since what it hands back is used up; the step's
 * calls read the run's. `seats` then keeps those AIs in their places: the pair that is whole, before a first call another AI made alone.
 *
 * Where a page's example is gone its words cannot be compared: two answers at its number count as both, and the step stops this copy.
 */
export async function leftoversOnRecord(input: LeftoverInputs & Readonly<{ members: readonly StoryBackupCandidate[]; oneCompany: boolean;
  modelOf: (ref: string) => string; book: ReplayBook; structureReplay: boolean }>): Promise<LeftoverHeld> {
  const { notebook, members, oneCompany, modelOf, book, call } = input;
  const nothing = async (): Promise<never> => { throw new Error("not on record"); };
  const onRecord = replayingGateway(book, { call: nothing }, undefined, input.structureReplay);
  const held = new Map<string, string>();
  const gone = new Set<number>();
  for (const [at, entry] of leftoversOf(notebook).entries()) {
    const [attackKey, replyKey] = [`${LEFTOVER_ATTACK_CALL_SITE_PREFIX}${String(at + 1)}`, `${LEFTOVER_REPLY_CALL_SITE_PREFIX}${String(at + 1)}`];
    const [attacked, replied] = [attackKey, replyKey].map((key) => book.answeredBy?.((callSiteKey) => callSiteKey === key) ?? []);
    if (attacked!.length === 0) continue;
    let material: ReturnType<typeof materialFor>;
    try {
      material = materialFor(input, entry);
    } catch {
      // The step meets the same error where it takes this leftover, and says so there.
      continue;
    }
    if (material === "EXAMPLE_GONE" && replied!.length > 0) gone.add(at + 1);
    if (material === "EXAMPLE_GONE" || material === null) continue;
    for (const attacker of members.filter((member) => attacked!.includes(member.providerRef))) {
      let replier: StoryBackupCandidate | null = null;
      const mayReply = members.filter((member) => replied!.includes(member.providerRef) && !sameGroup(oneCompany, modelOf, member, attacker));
      const send: LeftoverCall["send"] = async (_maker, request) => {
        if (request.callSiteKey === attackKey) {
          const answer = await onRecord.call({ ...request, providerRef: attacker.providerRef });
          if (!held.has(attackKey)) held.set(attackKey, attacker.providerRef);
          return answer;
        }
        for (const member of mayReply) {
          try {
            const answer = await onRecord.call({ ...request, providerRef: member.providerRef });
            replier = member;
            return answer;
          } catch {
            // This AI's reply was to other words: the next one's.
          }
        }
        return await nothing();
      };
      const whole = await argueLeftover({ ...call, n: at + 1, attacker, replier: attacker, material, send, endsCopy: () => false, log: () => undefined,
        languageCheck: checkWithRefs(notebook, material, call.languageCheck) });
      if (whole === null || replier === null) continue;
      held.set(attackKey, attacker.providerRef);
      held.set(replyKey, (replier as StoryBackupCandidate).providerRef);
      break;
    }
  }
  return Object.freeze({
    recorded: (n: number): LeftoverRecorded => (gone.has(n) || held.has(`${LEFTOVER_REPLY_CALL_SITE_PREFIX}${String(n)}`) ? "BOTH"
      : held.has(`${LEFTOVER_ATTACK_CALL_SITE_PREFIX}${String(n)}`) ? "ATTACK" : "NONE"),
    seats: leftoverSeatsOf({ members, oneCompany, modelOf, answeredBy: (matches) => [...held].filter(([key]) => matches(key)).map(([, ref]) => ref) })
  });
}

/* ----------------------------------------------------------------- the step */

/**
 * The leftovers argued, by their refs, in their order. The pairs run side by side, a pair's two calls one after the other: at most two calls a leftover.
 *
 * WHICH ONES: those with a call on record are taken whatever `places` says now, since they are paid for (Ruling 94), and a half-made pair is finished;
 * the others, the most important first, get the places those leave. One that cannot be argued (no two AIs, a box that does not fit) takes no place.
 * `onRecordOnly` (Ruling 106: the writing has begun): only whole pairs are read back, since a new reply would change the notebook under it.
 *
 * A failure of either call leaves that leftover not argued and is logged where it happens (`argueLeftover`); so does an error met while its two AIs or
 * its texts are looked up. A stop that ends this copy of the run leaves as it came, after every call already out is back; from that moment no other
 * pair sends anything. A pair on record whose example is gone is paid work that cannot be placed, which stops this copy before any call.
 */
export async function argueLeftovers(input: LeftoverInputs & LeftoverHeld & Readonly<{ places: number; onRecordOnly: boolean }>): Promise<ReadonlyMap<string, LeftoverArgued>> {
  const { notebook, places, onRecordOnly, call } = input;
  const log: LeftoverCall["log"] = (event, detail) => {
    try {
      call.log(event, detail);
    } catch {
      // A failing log sink never costs the run its answer.
    }
  };
  /** What is looked up for one leftover; null, and logged, when that throws: it costs that leftover alone. */
  const lookedUp = <T>(n: number, look: () => T): T | null => {
    try {
      return look();
    } catch (error) {
      if (call.endsCopy(error)) throw error;
      log("LEFTOVER_NOT_ARGUED", { runId: call.runId, n, step: "ATTACK", reason: storyFailureCause(error) });
      return null;
    }
  };
  const found = leftoversOf(notebook).map((entry, at) => ({ entry, n: at + 1, recorded: lookedUp(at + 1, () => input.recorded(at + 1)) }));
  let exampleGone = 0;
  const arguable = ({ entry, n, recorded }: (typeof found)[number]) => lookedUp(n, () => {
    const seats = input.seats.seatsOf(n);
    const material = seats === null ? null : materialFor(input, entry);
    if (material === "EXAMPLE_GONE" && recorded === "BOTH") exampleGone += 1;
    return seats === null || material === null || material === "EXAMPLE_GONE" ? null : { entry, n, ...seats, material };
  });
  const paidFor = found.filter(({ recorded }) => recorded === "BOTH" || (recorded === "ATTACK" && !onRecordOnly)).flatMap((one) => arguable(one) ?? []);
  if (exampleGone > 0) {
    log("LEFTOVERS_CANNOT_BE_PLACED", { runId: call.runId, pairs: exampleGone });
    throw new TypedDomainError(RUN_HANDOVER_IMPOSSIBLE, "A leftover's paid pair cannot be placed: its example is gone");
  }
  // Looked up only until the places are full.
  const taken = [...paidFor];
  for (const one of onRecordOnly ? [] : found.filter(({ recorded }) => recorded === "NONE")) {
    if (taken.length >= places) break;
    const next = arguable(one);
    if (next !== null) taken.push(next);
  }
  taken.sort((one, other) => one.n - other.n);
  const leftOut = taken.map(({ entry }) => settledAround(entry, notebook).leftOut).filter((count) => count > 0);
  if (leftOut.length > 0) log("LEFTOVERS_SETTLED_LEFT_OUT", { runId: call.runId, leftovers: leftOut.length, mostLeftOut: Math.max(...leftOut) });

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
  log("LEFTOVERS", { runId: call.runId, found: found.length, places, argued: argued.size, agreed: [...argued.values()].filter((step) => step.agrees).length });
  return argued;
}
