import type { AnswerIndex, TypicalShare, WaitsForAis } from "@debateai/contract";
import type { DigUndoEntry } from "./digUndo.js";
import type { OneCompanyAsk } from "./oneCompany.js";
import { openPick } from "./suggestions.js";
import type { DigTarget, V4DigPick } from "./types.js";

/*
 * Several cards under the main question of a public debate, dug with one press. Each ticked card is a dig of its own that adds a path of
 * its own; they share the press, the consent and the Undo. Pure functions: nothing here reads, sends or keeps anything.
 */

/**
 * The digs one press makes of picks under the main question of a public debate, on its owner's map: one for each card, in the order
 * picked. The same for the open questions an earlier dig named together there, when it is dug again. Null: the press is one dig (a single
 * card, a path, or picks of one path, which are paths of one dig).
 */
export function cardDigsOf(target: DigTarget): readonly DigTarget[] | null {
  const cards: readonly V4DigPick[] = target.kind === "picks" ? (target.path === null ? target.picks : [])
    : target.kind === "open" && target.questions.every((question) => question.pathId === null) ? target.questions.map(openPick) : [];
  if (cards.length < 2) return null;
  return cards.map((pick) => Object.freeze({ kind: "picks" as const, path: null, picks: Object.freeze([pick]) }));
}

/** The debates and digs one person may have running at once; the server holds to it (packages/db/src/pool-budget.ts). */
const RUNNING_AT_ONCE = 5;

/** Whether this many more digs may start beside `running` (null: not known, and then the server alone decides). */
export function severalFit(running: number | null, ticked: number): boolean {
  return running === null || running + ticked <= RUNNING_AT_ONCE;
}

/** How many of the person's debates and digs hold a place now. One that waits in line for a place holds none yet. */
export function runningNow(index: Pick<AnswerIndex, "open_runs">): number {
  return index.open_runs.filter((run) => run.state === "QUEUED" || run.state === "CLAIMED" || run.state === "RUNNING" || run.state === "HOLDING").length;
}

/** The usual share of `count` digs, each of the usual share of one. */
export function timesShare(share: TypicalShare, count: number): TypicalShare {
  const times = (permille: number | undefined): number | undefined => (permille === undefined ? undefined : permille * count);
  const [day, dayHigh] = [times(share.day_permille), times(share.day_high_permille)];
  return { month_permille: share.month_permille * count, month_high_permille: share.month_high_permille * count,
    ...(day === undefined || dayHigh === undefined ? {} : { day_permille: day, day_high_permille: dayHigh }),
    ...(share.basis === undefined ? {} : { basis: share.basis }) };
}

/** A card another dig already took: being dug now, or dug, with its path on the page. */
export type CardTaken = "DIGGING" | "DUG";

export type SeveralOutcome = Readonly<{
  /** How many digs the press asked for. */
  total: number;
  /** Whether the cards may be named: not once the debate is known to have left its public page. Then no card is said to be taken either. */
  named: boolean;
  started: readonly DigUndoEntry[];
  /** Digs that were taken and wait for their AIs, those of one reason together. */
  waits: readonly Readonly<{ why: WaitsForAis; entries: readonly DigUndoEntry[] }>[];
  /** Cards somebody else's dig had taken, in the order pressed. */
  taken: readonly Readonly<{ entry: DigUndoEntry; how: CardTaken }>[];
  /** Digs held because only one company's AIs can be reached. */
  held: readonly Readonly<{ entry: DigUndoEntry; ask: OneCompanyAsk }>[];
  /** The rest that did not start, with the digs of one reason together. */
  refused: readonly Readonly<{ message: string; entries: readonly DigUndoEntry[] }>[];
}>;

/** What became of the digs of one press, once none of them waits. */
export function severalOutcome(entries: readonly DigUndoEntry[]): SeveralOutcome {
  const started: DigUndoEntry[] = [];
  const waits = new Map<WaitsForAis, DigUndoEntry[]>();
  const taken: { entry: DigUndoEntry; how: CardTaken }[] = [];
  const held: { entry: DigUndoEntry; ask: OneCompanyAsk }[] = [];
  const refused = new Map<string, DigUndoEntry[]>();
  const named = !entries.some((entry) => entry.debateGone === true || entry.result?.kind === "REFUSED" && entry.result.debateGone === true);
  for (const entry of entries) {
    const result = entry.result;
    if (result?.kind === "STARTED" && result.waitsForAis !== undefined) waits.set(result.waitsForAis, [...waits.get(result.waitsForAis) ?? [], entry]);
    else if (result?.kind === "STARTED") started.push(entry);
    else if (result?.kind === "REFUSED") {
      if (result.oneCompany !== undefined) held.push({ entry, ask: result.oneCompany });
      else if (named && result.cardTaken !== undefined) taken.push({ entry, how: result.cardTaken });
      else refused.set(result.message, [...refused.get(result.message) ?? [], entry]);
    }
  }
  return { total: entries[0]?.batch?.size ?? entries.length, named, started, waits: [...waits].map(([why, of]) => ({ why, entries: of })), taken, held, refused: [...refused].map(([message, of]) => ({ message, entries: of })) };
}

/** Whether the digs of one press wait, are sent, were undone, or are over. */
export function severalPhase(entries: readonly DigUndoEntry[]): "COUNTING" | "SENDING" | "CANCELLED" | "DONE" {
  if (entries.some((entry) => entry.phase === "COUNTING")) return "COUNTING";
  if (entries.some((entry) => entry.phase === "SENDING")) return "SENDING";
  return entries.every((entry) => entry.phase === "CANCELLED") ? "CANCELLED" : "DONE";
}

/** The share of all of them: the sum, or null when one of them is not known. */
export function severalPercent(entries: readonly DigUndoEntry[]): number | null {
  return entries.reduce<number | null>((sum, entry) => (sum === null || entry.sharePercent === null ? null : sum + entry.sharePercent), 0);
}

/** The site's notes in their order, with the digs of one press together where the first of them stands. */
export function notesOf(entries: readonly DigUndoEntry[]): readonly (readonly DigUndoEntry[])[] {
  const notes: DigUndoEntry[][] = [];
  const byBatch = new Map<number, DigUndoEntry[]>();
  for (const entry of entries) {
    const known = entry.batch === undefined ? undefined : byBatch.get(entry.batch.id);
    if (known !== undefined) {
      known.push(entry);
      continue;
    }
    const note = [entry];
    notes.push(note);
    if (entry.batch !== undefined) byBatch.set(entry.batch.id, note);
  }
  return notes;
}
