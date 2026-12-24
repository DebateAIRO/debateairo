import { START_STEP_LIMITS, type TypicalShare } from "@debateai/contract";
import type { AskRoom } from "../billing/room.js";
import { briefPlaceOf } from "./digBriefPlace.js";
import { digTypicalShare, digUpToPercent, typicalWholePercent } from "./money.js";
import { placesOf } from "./suggestions.js";
import type { DigTarget } from "./types.js";

/*
 * "How wide" in the dig brief, as a host page offers it: the second option, one path for each candidate, with what the room read for
 * the dig says of that many paths. Both pages (the owner's map and a public page) build it here, so the two say the same; each says a
 * share in its own words (`line`). Pure: nothing is read or kept.
 */

/** What the brief box (components/v4/V4DigBrief.tsx) needs to offer one path for each candidate. */
export type DigBriefWide = Readonly<{
  /** The usual share line of a dig of `paths` paths (the room read's share for that count); null: none known. */
  shareLine: (paths: number) => string | null;
  /** The most paths this person's plan lets one dig look into; null: not known. */
  widest: number | null;
  /** A dig of `paths` paths needs more than is left of the quota now (the room read's share for that count is all of it). */
  over: (paths: number) => boolean;
  /** The plan is Free (its own sentence for its widest). */
  free: boolean;
  /** The person wrote a view or chose a suggestion in the box: such a dig argues one path, theirs included, never the candidates apart. */
  picks: boolean;
  /** The page's language, for the plural forms. */
  locale: string;
}>;

/** A share of a dig of some paths as the room read gives it: its typical share where the read carries one per path count, its percent. */
export type DigPathsShare = Readonly<{ typical: TypicalShare | null; percent: number | null }>;

/** The read's own figure for `paths` paths in a list of one entry per path count (a count outside it reads the nearest entry). */
function entryFor<T>(list: readonly T[] | undefined, paths: number): T | null {
  if (list === undefined || list.length === 0 || !Number.isFinite(paths)) return null;
  return list[Math.min(list.length, Math.max(1, Math.trunc(paths))) - 1] ?? null;
}

/** The most paths one dig may look into for this person, from the room read's widths (Free at most its cap); null: not known. */
export function digWidestOf(room: AskRoom | null): number | null {
  const options = room?.start_step?.widths.options;
  if (room === null || options === undefined || options.length === 0) return null;
  const widest = Math.max(...options);
  return room.plan_id === "FREE" && !("funding" in room) ? Math.min(widest, START_STEP_LIMITS.freePathsMax) : widest;
}

/**
 * The share of a dig of `paths` paths, from the room read's figures per path count (`dig_share_by_paths`, `dig_typical_share_by_paths`);
 * null when the read carries neither: a dig's single share is one path's, never said for a wider dig.
 */
export function digPathsShareOf(room: AskRoom | null, paths: number): DigPathsShare | null {
  if (room === null) return null;
  const percent = entryFor(room.dig_share_by_paths, paths);
  const typicalByPaths = "funding" in room ? undefined : room.dig_typical_share_by_paths;
  const typical = typicalByPaths === undefined || typicalByPaths.length === 0 ? null : digTypicalShare(room, paths);
  return percent === null && typical === null ? null : Object.freeze({ typical, percent: percent !== null && percent > 0 ? percent : null });
}

/**
 * The whole percent a dig of `paths` paths takes, as a dig button and the Undo note say it ("up to 6%"): the typical figure the runs rarely go
 * past where the read carries one per path count, else its share for that count; null when the read carries neither.
 */
export function digPathsPercentOf(room: AskRoom | null, paths: number): number | null {
  const share = digPathsShareOf(room, paths);
  return share === null ? null : typicalWholePercent(share.typical, true) ?? share.percent;
}

/**
 * What the button and the Undo note of a dig of `paths` paths say it takes, from the room read `room`. Without a figure per path count, the
 * read's one figure is a dig of one path's.
 */
export function digSharePercentOf(room: AskRoom | null, paths: number): number | null {
  return digPathsPercentOf(room, paths) ?? (paths === 1 ? digUpToPercent(room) : null);
}

/**
 * A dig of `target` names exactly the one place its brief was asked for: only such a dig can send the brief's candidates, which the server
 * signed for that place alone (a dig of a point under a path that names the path too, or of several points, cannot).
 */
export function digNamesItsBriefPlace(target: DigTarget): boolean {
  const place = briefPlaceOf(target);
  const places = placesOf(target);
  return place !== null && places.length === 1 && places[0] === place;
}

/** A dig of `target` carries the person's own view or a chosen suggestion: it argues one path, theirs included. */
export function digHoldsPicks(target: DigTarget): boolean {
  return target.kind === "picks" && target.picks.some((pick) => pick.kind !== "OPEN");
}

/**
 * The brief's wider option for a host page. `picks`: the box already holds the person's own view or a chosen suggestion, so the dig argues
 * one path and the wider one is not offered. `line`: the host's words for a share (null: none to say).
 */
export function digBriefWideOf(input: Readonly<{ room: AskRoom | null; picks: boolean; locale: string;
  line: (share: DigPathsShare) => string | null }>): DigBriefWide {
  const { room } = input;
  return Object.freeze({
    shareLine: (paths: number) => {
      const share = digPathsShareOf(room, paths);
      return share === null ? null : input.line(share);
    },
    widest: digWidestOf(room),
    // The read's share for that many paths is all that is left now.
    over: (paths: number) => (entryFor(room?.dig_share_by_paths, paths) ?? 0) >= 100,
    free: room?.plan_id === "FREE",
    picks: input.picks,
    locale: input.locale
  });
}
