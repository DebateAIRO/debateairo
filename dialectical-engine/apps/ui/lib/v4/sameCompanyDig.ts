import type { PathRewrite } from "@debateai/contract";
import type { DigView, V4Map, V4Path, V4Point } from "./types.js";

/*
 * Whether only the writer's own company stands behind what a dig found, decided here for every place that says a dig's result (the path's
 * card and panel, the dig's own card and panel, "What your digs did"). It follows the dig, not only the debate: a debate of several
 * companies can have a dig one company's AIs wrote. Nothing is said to be settled, confirmed or holding on such a dig.
 */

type FinishedRewrite = Extract<PathRewrite, { state: "READY" | "READY_WITH_RESERVATION" }>;
function isFinished(rewrite: PathRewrite): rewrite is FinishedRewrite {
  return rewrite.state === "READY" || rewrite.state === "READY_WITH_RESERVATION";
}

/**
 * The server's own word that the dig behind this entry (a rewrite, a path the public page added) ran on one company's AIs. A read that does
 * not carry it says nothing either way: the page then goes by what it has read of the dig itself.
 */
export function saysOneCompany(entry: object): boolean {
  return (entry as Readonly<{ one_company?: unknown }>).one_company === true;
}

/**
 * Whether a point held: at least one came out "Sure" or "Sure, for the case named" (true), none did (false), or none did while an AI of
 * the writer's own company agreed with at least one ("SAME_COMPANY"): that confirms nothing, and it is not "nothing new" either.
 * null: the page cannot tell.
 */
export type PointsHeld = boolean | "SAME_COMPANY" | null;

function heldOf(sure: boolean, sameCompanyAgreed: boolean): PointsHeld {
  return sure ? true : sameCompanyAgreed ? "SAME_COMPANY" : false;
}

type DigRead = Pick<DigView, "points" | "counts" | "sameCompanyAgreed" | "oneCompany" | "rewrite">;

/** The dig's own points, read so. */
export function digPointsHeld(dig: DigRead): PointsHeld {
  if (dig.points !== undefined) {
    return heldOf(dig.points.some((point) => point.trust === "SURE" || point.trust === "SURE_FOR_CASE"), dig.points.some((point) => point.mark !== undefined));
  }
  if (dig.counts !== null) return heldOf(dig.counts.SURE + dig.counts.SURE_FOR_CASE > 0, (dig.sameCompanyAgreed ?? 0) > 0);
  return null;
}

/** The points a rewrite rests on, read so (the server's words, W4-8), when it names them; `but`: without these points. */
export function restingPointsHeld(rewrite: FinishedRewrite, but: ReadonlySet<string> = new Set()): PointsHeld {
  if (rewrite.trust === undefined || rewrite.rests_on === undefined) return null;
  const rests = new Set(rewrite.rests_on);
  const resting = rewrite.trust.filter((point) => rests.has(point.node_id) && !but.has(point.node_id));
  return heldOf(resting.some((point) => point.word === "SURE" || point.word === "SURE_FOR_CASE"), resting.some((point) => point.mark !== undefined));
}

/** The points a rewrite rests on held only for the writer's own company: an AI of it agreed with them, and no other company's did. */
export function restsOnSameCompanyOnly(rewrite: PathRewrite): boolean {
  return isFinished(rewrite) && restingPointsHeld(rewrite) === "SAME_COMPANY";
}

/** A dig the page has read: one company's AIs wrote it (its run or its rewrite says so), or only its writer's own company agreed with what it found. */
export function isSameCompanyDig(dig: DigRead): boolean {
  return dig.oneCompany === true || saysOneCompany(dig.rewrite ?? {}) || digPointsHeld(dig) === "SAME_COMPANY";
}

/** What a read dig says of its companies: its run, the places it was dug from, and `isSameCompanyDig`. Plain values, so a page can compare them. */
export type DigCompanies = Readonly<{ run: string; places: readonly string[]; sameCompany: boolean }>;

/** The digs of a map whose own read came back, each with what it says of its companies; one not read yet is left out. */
export function digCompaniesOf(digs: readonly DigView[]): readonly DigCompanies[] {
  return digs.filter((dig) => dig.state === "DONE" && (isSameCompanyDig(dig) || digPointsHeld(dig) !== null))
    .map((dig) => ({ run: dig.link.childRunId, places: dig.link.openQuestionIds, sameCompany: isSameCompanyDig(dig) }));
}

/**
 * The digs of a path that only the writer's own company stands behind, by their runs. The server's word on the rewrite stands, before the
 * dig is read and after; without it, a dig the page has read says so itself, and of any other its rewrite does, by the points it rests on
 * that are not the path's own (another company's word on those is no word on the dig).
 */
export function sameCompanyDigsOf(history: readonly PathRewrite[] | undefined, own: readonly Pick<V4Point, "id">[],
  read: readonly DigCompanies[] = []): readonly string[] {
  const before = new Set(own.map((point) => point.id));
  const found = (history ?? []).filter(isFinished).filter((rewrite) => saysOneCompany(rewrite)
    || (read.find((dig) => dig.run === rewrite.dig_run_id)?.sameCompany ?? restingPointsHeld(rewrite, before) === "SAME_COMPANY")).map((rewrite) => rewrite.dig_run_id);
  return [...new Set(found)];
}

/** Whether nothing may be called confirmed on this rewrite of the path: one company wrote the debate, or only its own stands behind the dig. */
export function isSameCompanyRewrite(path: Readonly<Partial<Pick<V4Path, "oneCompany" | "sameCompanyDigs">>>, rewrite: Pick<PathRewrite, "dig_run_id">): boolean {
  return path.oneCompany === true || path.sameCompanyDigs?.includes(rewrite.dig_run_id) === true;
}

/** Whether nothing may say that the main answer holds: one company wrote the debate, or a dig of one company rewrote the answer that stands. */
export function answerHoldsWithheld(map: Readonly<{ oneCompany?: boolean | undefined; answerOneCompany?: boolean | undefined }>): boolean {
  return map.oneCompany === true || map.answerOneCompany === true;
}

/**
 * The map with what its digs, once read, say of their companies: on each path they rewrote, and on a path the public page added from a card
 * they dug (its result names no dig, so any such dig there counts, and the server's word on it stays whatever they say). The same map when
 * they add nothing to it.
 */
export function withDigCompanies(map: V4Map, read: readonly DigCompanies[]): V4Map {
  let changed = false;
  const paths = map.paths.map((path): V4Path => {
    const digs = sameCompanyDigsOf(path.rewrites?.history, path.points, read);
    const { added, result } = path;
    const newest = (path.rewrites?.history ?? []).filter(isFinished).at(-1);
    const same = newest !== undefined ? digs.includes(newest.dig_run_id) || restsOnSameCompanyOnly(newest)
      : added !== undefined && (result?.sameCompany === true
        || read.some((dig) => dig.sameCompany && (dig.places.includes(added.place) || dig.places.includes(`path:${path.id}`))));
    if (digs.join() === (path.sameCompanyDigs ?? []).join() && (result === undefined || same === (result.sameCompany === true))) return path;
    changed = true;
    const { sameCompanyDigs: _digs, result: _result, ...rest } = path;
    const { sameCompany: _same, ...bare } = result ?? {};
    return { ...rest, ...(digs.length === 0 ? {} : { sameCompanyDigs: digs }),
      ...(result === undefined ? {} : { result: { ...(bare as typeof result), ...(same ? { sameCompany: true as const } : {}) } }) };
  });
  return changed ? { ...map, paths } : map;
}
