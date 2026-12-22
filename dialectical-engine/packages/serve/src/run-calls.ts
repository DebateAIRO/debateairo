import { CALL_KINDS, RUN_CALLS_LIMITS, RunCallsSchema, type CallCount, type CallKind, type RunCalls } from "@debateai/contract";
import { STRUCTURE_REPAIR_CALL_SITE_PREFIX, firstCheckerKeyOfBackup } from "@debateai/kernel";
import { readRunCallRows } from "./run-call-rows.js";
import type { Pool } from "pg";
import { seatBaseCallSiteKey } from "./synthesis.js";

/**
 * How many AI calls a debate made, and what for (contract ./run-calls.ts). Pure, but for the one read at the end.
 *
 * Plain words: the ledger keeps one entry per try of a model call, each with its call site. The call site says what the
 * call was for and, for most calls, which path it served. The rules below read that. A path is named by its place among
 * the debate's roots: root 0 argues path b1, root 1 path b2, and so on (the runner's rule for a path debate). A check of
 * one point names the point; the point's path is the root above it. The first try at a call site is the call; a later try
 * at the same call site (a retry, the backup model, a structure repair) is a retry. A call site the rules do not know
 * still counts, for the debate as a whole, so no call is ever left out.
 */

/** Where a call belongs: what it was for, the path (0-based root place) it served or null, and its call site for retries. */
export type CallPlace = Readonly<{ kind: CallKind; pathAt: number | null; site: string }>;

const NODE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
/** A composer's numbered tries (`COMPOSER:SYNTHESIZER:INITIAL:1`, `…:RETRY:2`) are tries of one call. */
const COMPOSER_TRY = /:(?:INITIAL|RETRY):\d+$/u;

/** The call site a try belongs to: without a structure repair's prefix, a backup checker's suffix or a seat. */
export function callSiteOfTry(key: string): string {
  let site = key.startsWith(STRUCTURE_REPAIR_CALL_SITE_PREFIX) ? key.slice(STRUCTURE_REPAIR_CALL_SITE_PREFIX.length) : key;
  site = firstCheckerKeyOfBackup(site) ?? site;
  site = seatBaseCallSiteKey(site);
  return site.replace(COMPOSER_TRY, "");
}

/** A 1-based number in a call site as a 0-based place; null when it is not one of a debate's paths. */
function placeOfNumber(text: string | undefined): number | null {
  if (text === undefined || !/^\d+$/u.test(text)) return null;
  const n = Number(text);
  return n >= 1 && n <= RUN_CALLS_LIMITS.pathsMax ? n - 1 : null;
}

/** A 0-based place in a call site; null when it is not one of a debate's paths. */
function placeOfIndex(text: string | undefined): number | null {
  if (text === undefined || !/^\d+$/u.test(text)) return null;
  const n = Number(text);
  return n < RUN_CALLS_LIMITS.pathsMax ? n : null;
}

/**
 * The root place an arguing call site names (`JUDGE`, `JUDGE:root:secondary`, `JUDGE:root:2`, `JUDGE:critic:root3:…`), or null.
 * Read from the front, so a grader's name after it (`…:preview:<model>`) changes nothing.
 */
function arguedPlace(site: string): number | null {
  if (site === "JUDGE") return 0;
  const parts = site.split(":");
  if (parts[0] !== "JUDGE") return null;
  if (parts[1] === "root") return parts[2] === "secondary" ? 1 : placeOfIndex(parts[2]);
  if (parts[1] === "cross-root") return placeOfIndex(parts[2]?.split("->")[0]);
  const root = /^root(\d+)$/u.exec(parts[2] ?? "");
  return root === null ? null : placeOfIndex(root[1]);
}

/** What one try was for and which path it served. `pathOfNode` gives the root place of a point a check names. */
export function callPlaceOf(key: string, pathOfNode: (nodeId: string) => number | null): CallPlace {
  const site = callSiteOfTry(key);
  const parts = site.split(":");
  const at = (kind: CallKind, pathAt: number | null): CallPlace => Object.freeze({ kind, pathAt, site });
  const family = parts[0] ?? "";
  if (family === "WEB") {
    if (parts[1] === "plan") return at("WEB", placeOfNumber(parts[2]));
    return at("WEB", parts[1] === "read1" || parts[1] === "pick" || parts[1] === "read-top" || parts[1] === "prepick"
      ? placeOfIndex(parts[2]) : null);
  }
  if (family === "JUDGE") {
    if (parts[1] === "review") {
      const node = parts[parts.length - 1] ?? "";
      return at("CHECKING", NODE_ID.test(node) ? pathOfNode(node.toLowerCase()) : null);
    }
    return at("ARGUING", arguedPlace(site));
  }
  if (family === "PANEL") {
    // `PANEL:root` grades root 0; `PANEL:path:<b1…|root0…>:r<n>:<grader>` a path's round; else `PANEL:<graded call site>:<grader>`.
    if (parts[1] === "root") return at("SCORING", 0);
    if (parts[1] === "path") {
      const ref = parts[2] ?? "";
      const branch = /^b(\d)$/u.exec(ref);
      const root = /^root(\d+)$/u.exec(ref);
      return at("SCORING", branch !== null ? placeOfNumber(branch[1]) : root !== null ? placeOfIndex(root[1]) : null);
    }
    return at("SCORING", arguedPlace(site.slice("PANEL:".length)));
  }
  if (family === "PATH_OUTCOME") return at("SUMMING", placeOfNumber(parts[2]));
  if (family === "PATH_REWRITE") return at("SUMMING", parts[1] === "SUGGEST" ? placeOfNumber(parts[2]) : null);
  // Intent first, part 3a: the result the person asked for is built, tested and repaired for the answer; the end game is attacked for it.
  if (family === "COMPOSER" || family.startsWith("POST_COMPOSE") || family === "RESULT" || family === "ENDGAME") return at("ANSWER", null);
  if (family === "STORY") return at("STORY", null);
  return at("OTHER", null);
}

/** One try as the ledger keeps it: its call site, in the order the tries were made. */
export type RunCallTry = Readonly<{ callSiteKey: string }>;

/** The counts, kinds in their order, a kind with no calls left out. */
function countsOf(tally: ReadonlyMap<CallKind, { calls: number; retries: number }>): CallCount[] {
  return CALL_KINDS.flatMap((kind) => {
    const one = tally.get(kind);
    return one === undefined ? [] : [{ kind, calls: one.calls, retries: one.retries }];
  });
}

/** The debate's calls from its tries, oldest first. */
export function runCallsOf(input: Readonly<{
  runRef: string;
  tries: readonly RunCallTry[];
  pathOfNode: (nodeId: string) => number | null;
}>): RunCalls {
  const seen = new Set<string>();
  const paths = new Map<number, Map<CallKind, { calls: number; retries: number }>>();
  const whole = new Map<CallKind, { calls: number; retries: number }>();
  for (const one of input.tries) {
    const place = callPlaceOf(one.callSiteKey, input.pathOfNode);
    const tally = place.pathAt === null ? whole : paths.get(place.pathAt) ?? new Map();
    if (place.pathAt !== null) paths.set(place.pathAt, tally);
    const count = tally.get(place.kind) ?? { calls: 0, retries: 0 };
    if (seen.has(place.site)) count.retries += 1;
    else count.calls += 1;
    seen.add(place.site);
    tally.set(place.kind, count);
  }
  return RunCallsSchema.parse({
    run_ref: input.runRef,
    paths: [...paths.keys()].sort((a, b) => a - b).map((pathAt) => ({ path_id: `b${String(pathAt + 1)}`, counts: countsOf(paths.get(pathAt)!) })),
    whole: countsOf(whole)
  });
}

/** All of a run's calls by kind, its paths' and its own added together, kinds in their order (a dig's whole picture). */
export function runCallCountsByKind(calls: Pick<RunCalls, "paths" | "whole">): CallCount[] {
  const tally = new Map<CallKind, { calls: number; retries: number }>();
  for (const one of [...calls.paths.flatMap((path) => path.counts), ...calls.whole]) {
    const count = tally.get(one.kind) ?? { calls: 0, retries: 0 };
    count.calls = Math.min(count.calls + one.calls, RUN_CALLS_LIMITS.countMax);
    count.retries = Math.min(count.retries + one.retries, RUN_CALLS_LIMITS.countMax);
    tally.set(one.kind, count);
  }
  return countsOf(tally);
}

/** The debate's calls, read from its ledger. The caller has checked that the run is the reader's. */
export async function readRunCalls(pool: Pick<Pool, "query">, runId: string): Promise<RunCalls> {
  const rows = await readRunCallRows(pool, runId);
  return runCallsOf({ runRef: runId, tries: rows.tries, pathOfNode: (nodeId) => rows.rootPlaceOf.get(nodeId) ?? null });
}
