import type { ReadyMinutes, StartStepRoom } from "@debateai/contract";
import type { AskRoom } from "../billing/room.js";
import { startTypicalShare } from "./money.js";
import type { DigMode } from "./types.js";

/*
 * UX review finding 22 ("Show the impact of the chosen settings"), design C as the owner picked it on 14 Dec 2026, with his one
 * caveat: ONE meter, the same everywhere (step 1 under the level choice, the start bar, a phone), that moves whenever an option is
 * pressed. Never three level rows that swap.
 *  - Filled: what this choice usually takes of the month (the typical share's month figure, the unit its sentence leads with).
 *  - Lighter, past the fill: up to what it rarely goes past (the typical share's month high).
 *  - Marks: the other widths How wide offers, each where this depth puts it; the chosen one bold. One width: none.
 *  - A ring: the other depth (Quick look / Thorough) at this width. Free has no depth choice: none.
 * One fixed scale, so a press moves the fill and never the scale (as the draft's fixed far end did): the first read sets the far end
 * at 1.75 times the largest figure the marks and the ring can reach (both depths at the widest width), room for a fuller level, and
 * the page keeps it (keepTop) while each later read still fits under it. Only a read past it moves it out, once.
 * Shares only, never a price or what is left (the money rule).
 */

/** One mark under the meter: a width How wide offers, where this depth puts it (0 to 100 along the track). */
export type ShareMeterMark = Readonly<{ paths: number; at: number; on: boolean }>;

export type ShareMeterModel = Readonly<{
  /** The fill, 0 to 100 along the track: this choice's usual share. */
  fill: number;
  /** The lighter part's end, 0 to 100: what this choice rarely goes past (never before the fill). */
  high: number;
  marks: readonly ShareMeterMark[];
  /** The other depth at this width: where its ring sits and its usual share in tenths of a percent of the month; null: none. */
  ring: Readonly<{ mode: DigMode; at: number; permille: number }> | null;
  /** The scale's far end in tenths of a percent of the month: for the page to keep and give back as keepTop. */
  top: number;
}>;

/** How wide's widths and the one chosen; a width outside the room's options is drawn where it is, unmarked. */
export type ShareMeterInput = Readonly<{
  room: AskRoom | null;
  /** The same question's read at the other depth (null: not read, or no depth choice). */
  otherRoom: AskRoom | null;
  otherMode: DigMode | null;
  widths: readonly number[];
  width: number;
  /** The far end an earlier read on this page set (tenths of a percent of the month); null or absent: none yet. */
  keepTop?: number | null;
}>;

/** A new far end: 1.75 times the largest reach, so a fuller level (Expert's longer answer) moves the fill, not the scale. */
const HEADROOM = 1.75;

/** The usual and the rarely-past month figures of a read for `paths` paths (tenths of a percent); null when it carries none. */
function monthFigures(room: AskRoom | null, paths: number): Readonly<{ usual: number; high: number }> | null {
  const share = startTypicalShare(room, paths);
  if (share === null || !(share.month_permille > 0)) return null;
  return { usual: share.month_permille, high: Math.max(share.month_permille, share.month_high_permille) };
}

const along = (permille: number, top: number): number => Math.min(100, Math.max(0, (permille / top) * 100));

/** The meter for a choice (see the top of this file); null when the read carries no usual share for it. */
export function shareMeterOf(input: ShareMeterInput): ShareMeterModel | null {
  const own = monthFigures(input.room, input.width);
  if (own === null) return null;
  const widths = input.widths.length > 1 ? input.widths : [];
  const other = input.otherMode === null ? null : monthFigures(input.otherRoom, input.width);
  const reach = [own.high, other?.high ?? 0, other?.usual ?? 0];
  for (const paths of widths) {
    reach.push(monthFigures(input.room, paths)?.high ?? 0, input.otherMode === null ? 0 : monthFigures(input.otherRoom, paths)?.high ?? 0);
  }
  const most = Math.max(...reach);
  const kept = input.keepTop ?? null;
  const top = kept !== null && Number.isFinite(kept) && kept >= most ? kept : most * HEADROOM;
  const marks = widths.flatMap((paths) => {
    const figures = monthFigures(input.room, paths);
    return figures === null ? [] : [Object.freeze({ paths, at: along(figures.usual, top), on: paths === input.width })];
  });
  return Object.freeze({
    fill: along(own.usual, top),
    high: along(own.high, top),
    marks: Object.freeze(marks),
    ring: other === null || input.otherMode === null ? null : Object.freeze({ mode: input.otherMode, at: along(other.usual, top), permille: other.usual }),
    top
  });
}

/** How long a debate of `paths` paths usually takes until its answer is ready (whole minutes), as the read says it. */
export type ReadyLine =
  | Readonly<{ kind: "RANGE"; low: number; high: number }>
  | Readonly<{ kind: "ABOUT"; minutes: number }>
  | Readonly<{ kind: "UNKNOWN" }>;

/**
 * The time line for `paths` paths: a range, or "about" one figure when both ends meet; UNKNOWN when the read has a start step but no
 * measured time for that width (never guessed: the waiting card's law); null without a start step (nothing to say).
 */
export function readyLineOf(step: StartStepRoom | null | undefined, paths: number): ReadyLine | null {
  if (step === null || step === undefined) return null;
  const byPaths = step.ready_minutes_by_paths;
  const minutes: ReadyMinutes | null = byPaths === undefined || byPaths.length === 0 || !Number.isFinite(paths) ? null
    : byPaths[Math.min(byPaths.length, Math.max(1, Math.trunc(paths))) - 1] ?? null;
  if (minutes === null) return Object.freeze({ kind: "UNKNOWN" });
  return minutes.low === minutes.high ? Object.freeze({ kind: "ABOUT", minutes: minutes.high })
    : Object.freeze({ kind: "RANGE", low: minutes.low, high: minutes.high });
}
