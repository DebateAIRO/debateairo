import { LATE_WORK_GRANT, type LateWorkRoomDue, type PostgresLateWorkRoomRepository } from "@debateai/db";
import type { PreviewGateRemaining } from "@debateai/providers";
import { gatedInterval, type ReleaseGate } from "./release-loops.js";
import {
  previewLateGrantFits, previewLateStoryCheck, previewRoomRefusal, previewUnfinishedRunFrom, type PreviewBudgetGateSettings, type PreviewGateKey
} from "./preview-budget-estimate.js";

/**
 * LATE, NOT LOST: ROOM FOR A LATE STORY'S TRY (migration 0242). The runner takes a late story's next try only on a fresh grant of room,
 * and the grant is given here, by the process that admits every Start, with the same check a Start gets: every gate the try can call,
 * the room left after the holds of all unfinished debates and of late tries granted or running, against the story's whole worst case
 * as the estimate counts one write of it. The granted try is held among the unfinished debates from the grant on, for two minutes or
 * until the runner takes it. No room: no grant; the item waits and nothing is counted as a try.
 *
 * Grants follow the runner's pace (0242's identity.read_late_work_room_due): the runner writes late stories one after another, so there
 * is one grant at a time and none while a story's try runs; only for a story the runner asked for within a grant's life; a round the
 * team started by pressing "Try again" first; none after a grant ran out untaken until the runner asks again. A grant is also refused
 * once the late holds read, with it, would reach what a Start's read always brings (`previewLateGrantFits`), so late work alone can
 * never make a Start's read come up short.
 *
 * One pass looks at one story (the first on that list it can price) and takes the lock at most once. A Start never waits on this loop
 * for a gate: each gate's figure is read BEFORE the admission lock, all at once, each within `gateReadMs`. The lock is the Starts' own
 * (their in-process queue, then the database lock), taken with the loop's short bounds and held only for the database part of the
 * check and the grant: the holds' reads within `holdsReadMs`, then the grant in a transaction opened before the lock, whose statements
 * the database stops after LATE_WORK_GRANT.statementMs, within `grantMs`. A grant not committed when the lock is released is ended
 * first; only a COMMIT already sent and slower than `grantMs` can still finish on the server after the lock is released: at most one
 * story's need granted outside the lock, toward granting. After a gate could not be reached, or the holds could not be read in time,
 * the pass grants nothing and the loop rests (`backoffMs`, doubling).
 *
 * Reports are not granted here: the estimate has no way to price a closing's calls today, so a late report's try is bounded by its
 * closing's reserve, as a first report is.
 */
export type LateWorkRoomBounds = Readonly<{ everyMs: number; candidates: number; gateReadMs: number; figureMaxAgeMs: number; turnWaitMs: number;
  connectWaitMs: number; lockWaitMs: number; holdsReadMs: number; grantMs: number; backoffMs: number; backoffMaxMs: number }>;
export const LATE_WORK_ROOM_BOUNDS: LateWorkRoomBounds = Object.freeze({
  everyMs: 30_000,
  /** The stories read in one pass, to find the first one this release can price; one is checked, and the lock taken once. */
  candidates: 5,
  /** Each gate's figure, read before the lock; one older than `figureMaxAgeMs` when compared is not used. */
  gateReadMs: 3_000,
  figureMaxAgeMs: 10_000,
  /** The lock: this process's turn (nothing is held while waiting for it), a connection, then the database lock. */
  turnWaitMs: 2_000,
  connectWaitMs: 1_000,
  lockWaitMs: 1_000,
  /** Holding it: the holds' database reads, then the grant (its two statements, each stopped by the database). */
  holdsReadMs: 2_000,
  grantMs: 2 * LATE_WORK_GRANT.statementMs,
  /** After a gate could not be reached or the holds were slow: no pass for this long, doubling up to `backoffMaxMs`. */
  backoffMs: 60_000,
  backoffMaxMs: 900_000
});

export type LateWorkRoomInputs = Readonly<{
  repository: Pick<PostgresLateWorkRoomRepository, "readRoomDue" | "openGrant">;
  /** The settings Starts are admitted by (their gates, holds and lock); undefined: no preview gate, so nothing to check. */
  gate: () => Promise<PreviewBudgetGateSettings | undefined>;
  bounds?: Partial<LateWorkRoomBounds>;
  now?: () => number;
}>;

/** One pass: whether a grant was made, and whether the loop rests (a gate could not be reached, or the holds were slow). */
export type LateWorkRoomPass = Readonly<{ granted: boolean; rest: boolean }>;
const pass = (granted: boolean, rest: boolean): LateWorkRoomPass => Object.freeze({ granted, rest });

/** Resolves with `work`, or rejects once `ms` pass (what `work` does after that is not waited for). */
function within<T>(work: Promise<T>, ms: number, code: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => { reject(new TypeError(code)); }, ms);
    work.then((value) => { clearTimeout(timer); resolve(value); }, (error: unknown) => { clearTimeout(timer); reject(error); });
  });
}

/** One gate's figure, asked with the loop's own bound (the request is cancelled at it). */
async function figureOf(gate: PreviewBudgetGateSettings, key: PreviewGateKey, ms: number): Promise<PreviewGateRemaining> {
  const port = gate.remaining[key];
  if (port === undefined) throw new TypeError("LATE_WORK_ROOM_NO_PORT");
  const abort = new AbortController();
  try {
    return await within(port(abort.signal), ms, "LATE_WORK_ROOM_GATE_SLOW");
  } finally {
    abort.abort();
  }
}

async function grantWithoutCheck(input: LateWorkRoomInputs, bounds: LateWorkRoomBounds, item: LateWorkRoomDue): Promise<boolean> {
  const grant = await input.repository.openGrant();
  try {
    return await within(grant.grant(item.item_id), bounds.grantMs, "LATE_WORK_ROOM_GRANT_SLOW") === "GRANTED";
  } catch {
    return false;
  } finally {
    grant.close();
  }
}

type LateCheck = Awaited<ReturnType<typeof previewLateStoryCheck>>;

export async function grantLateWorkRoom(input: LateWorkRoomInputs): Promise<LateWorkRoomPass> {
  const bounds: LateWorkRoomBounds = { ...LATE_WORK_ROOM_BOUNDS, ...input.bounds };
  const now = input.now ?? Date.now;
  const due = await input.repository.readRoomDue(bounds.candidates);
  if (due.length === 0) return pass(false, false);
  const gate = await input.gate();
  // A site with no preview gate has nothing to check; the list itself keeps the grants to the runner's pace.
  if (gate === undefined) return pass(await grantWithoutCheck(input, bounds, due[0]!), false);
  // The one story of this pass: the first on the list (a pressed round first, then the oldest due) this release can price.
  let chosen: Readonly<{ item: LateWorkRoomDue; check: LateCheck }> | undefined;
  for (const item of due) {
    try {
      const run = previewUnfinishedRunFrom({ envelope_basis: item.envelope_basis, discovered_panel: item.discovered_panel, phase: "STORY",
        composition_budget_tier: item.composition_budget_tier, register_version: item.register_version });
      chosen = { item, check: await previewLateStoryCheck(gate, { basis: run.basis, panel: run.panel, registerVersion: run.registerVersion,
        ...(run.storyTier === undefined ? {} : { storyTier: run.storyTier }) }) };
      break;
    } catch {
      // A run this release cannot price is passed over; the next one on the list is this pass's story.
    }
  }
  if (chosen === undefined) return pass(false, false);
  // Every gate the story needs, read now, before the lock: one that cannot be reached ends the pass with nothing granted.
  const keys = [...new Set(chosen.check.needs.map((need) => need.gate))];
  const read = await Promise.allSettled(keys.map((key) => figureOf(gate, key, bounds.gateReadMs)));
  const figures = new Map<PreviewGateKey, Readonly<{ figure: PreviewGateRemaining; at: number }>>();
  for (const [at, result] of read.entries()) {
    if (result.status === "rejected") return pass(false, true);
    figures.set(keys[at]!, Object.freeze({ figure: result.value, at: now() }));
  }
  const outcome = await grantUnderLock(input, bounds, gate, chosen.item, chosen.check, figures, now);
  return pass(outcome === "GRANTED", outcome === "HOLDS_SLOW");
}

/** The database part of the check and the grant, under the Starts' admission lock with the loop's bounds: taken once. */
async function grantUnderLock(input: LateWorkRoomInputs, bounds: LateWorkRoomBounds, gate: PreviewBudgetGateSettings, item: LateWorkRoomDue,
  check: LateCheck, figures: ReadonlyMap<PreviewGateKey, Readonly<{ figure: PreviewGateRemaining; at: number }>>, now: () => number)
  : Promise<"GRANTED" | "NOT_GRANTED" | "HOLDS_SLOW"> {
  const grant = await input.repository.openGrant().catch(() => null);
  if (grant === null) return "NOT_GRANTED";
  const lock = gate.openAdmissionLock?.({ waitMs: bounds.turnWaitMs, connectWaitMs: bounds.connectWaitMs, lockTimeoutMs: bounds.lockWaitMs });
  try {
    await lock?.acquire();
    let holds: Awaited<ReturnType<LateCheck["holdsNow"]>>;
    try {
      holds = await within(check.holdsNow(), bounds.holdsReadMs, "LATE_WORK_ROOM_HOLDS_SLOW");
    } catch {
      return "HOLDS_SLOW";
    }
    // Never so many late holds that a Start's read could come up short.
    if (!previewLateGrantFits(holds.lateHolds)) return "NOT_GRANTED";
    const oldest = now() - bounds.figureMaxAgeMs;
    const fresh = new Map([...figures].filter(([, read]) => read.at >= oldest).map(([key, read]) => [key, read.figure] as const));
    if (previewRoomRefusal(check.needs, fresh, holds.held) !== null) return "NOT_GRANTED";
    return await within(grant.grant(item.item_id), bounds.grantMs, "LATE_WORK_ROOM_GRANT_SLOW") === "GRANTED" ? "GRANTED" : "NOT_GRANTED";
  } catch {
    // The lock or the grant within no bound: no grant; the next pass asks again.
    return "NOT_GRANTED";
  } finally {
    // A grant not committed is ended before the lock is released (only a COMMIT already sent can still finish on the server).
    grant.close();
    await lock?.release();
  }
}

/**
 * The pass every `everyMs` (default 30 seconds), one at a time, only while this process's release is current (`gate`), as the team's
 * email does. After a pass that rests (a gate not reached, or the holds slow), no pass until `backoffMs` has passed, doubling to
 * `backoffMaxMs`.
 */
export function startLateWorkRoom(input: LateWorkRoomInputs, gate: ReleaseGate): NodeJS.Timeout {
  const bounds: LateWorkRoomBounds = { ...LATE_WORK_ROOM_BOUNDS, ...input.bounds };
  const now = input.now ?? Date.now;
  let active = false;
  let restUntil = 0;
  let rest = bounds.backoffMs;
  return gatedInterval(gate, () => {
    if (active || now() < restUntil) return;
    active = true;
    void grantLateWorkRoom(input).then((done) => {
      if (done.rest) {
        restUntil = now() + rest;
        rest = Math.min(rest * 2, bounds.backoffMaxMs);
      } else {
        rest = bounds.backoffMs;
      }
    }, () => undefined).finally(() => { active = false; });
  }, bounds.everyMs);
}
