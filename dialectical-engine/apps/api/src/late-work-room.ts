import { LATE_WORK_GRANT_STATEMENT_MS, type LateWorkRoomDue, type PostgresLateWorkRoomRepository } from "@debateai/db";
import type { PreviewGateRemaining } from "@debateai/providers";
import { gatedInterval, type ReleaseGate } from "./release-loops.js";
import {
  previewLateStoryCheck, previewRoomRefusal, previewUnfinishedRunFrom, type PreviewBudgetGateSettings, type PreviewGateKey
} from "./preview-budget-estimate.js";

/**
 * LATE, NOT LOST: ROOM FOR A LATE STORY'S TRY (migration 0242). The runner takes a late story's next try only on a fresh grant of room,
 * and the grant is given here, by the process that admits every Start, with the same check a Start gets: every gate the try can call,
 * the room left after the holds of all unfinished debates and of late tries granted or running, against the story's whole worst case
 * as the estimate counts one write of it. The granted try is held among the unfinished debates from the grant on, for two minutes or
 * until the runner takes it. No room: no grant; the item waits and nothing is counted as a try.
 *
 * Grants follow the runner's pace (0242's identity.read_late_work_room_due): one at a time, only for a story the runner asked for within
 * a grant's life, and none after a grant ran out untaken until the runner asks again. The runner takes late stories one after another,
 * so a second grant would only wait behind the first try's write, usually longer than a grant's two minutes, holding room for nothing.
 *
 * A Start must never wait on this loop for a gate: each gate's figure is read BEFORE the admission lock, all at once, each within
 * `gateReadMs`; after any gate could not be reached the pass grants nothing and the loop rests (`backoffMs`, doubling). The lock is the
 * Starts' own (their in-process queue, then the database lock), taken with the loop's short bounds and held only for the database part
 * of the check and the grant: the holds' reads within `holdsReadMs`, then the grant in a transaction opened before the lock, whose
 * statements the database stops after LATE_WORK_GRANT_STATEMENT_MS. A grant not committed before the lock is released never is.
 *
 * Reports are not granted here: the estimate has no way to price a closing's calls today, so a late report's try is bounded by its
 * closing's reserve, as a first report is.
 */
export type LateWorkRoomBounds = Readonly<{ everyMs: number; candidates: number; gateReadMs: number; figureMaxAgeMs: number; turnWaitMs: number;
  connectWaitMs: number; lockWaitMs: number; holdsReadMs: number; grantMs: number; backoffMs: number; backoffMaxMs: number }>;
export const LATE_WORK_ROOM_BOUNDS: LateWorkRoomBounds = Object.freeze({
  everyMs: 30_000,
  /** The late stories looked at in one pass; one grant at most. */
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
  grantMs: 2 * LATE_WORK_GRANT_STATEMENT_MS,
  /** After a gate could not be reached: no pass for this long, doubling up to `backoffMaxMs`. */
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

/** One pass: whether a grant was made, and whether a gate could not be reached (the loop then rests). */
export type LateWorkRoomPass = Readonly<{ granted: boolean; gateUnreachable: boolean }>;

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

export async function grantLateWorkRoom(input: LateWorkRoomInputs): Promise<LateWorkRoomPass> {
  const bounds: LateWorkRoomBounds = { ...LATE_WORK_ROOM_BOUNDS, ...input.bounds };
  const now = input.now ?? Date.now;
  const due = await input.repository.readRoomDue(bounds.candidates);
  if (due.length === 0) return Object.freeze({ granted: false, gateUnreachable: false });
  const gate = await input.gate();
  if (gate === undefined) {
    // A site with no preview gate has nothing to check; the list itself keeps the grants to the runner's pace.
    for (const item of due) if (await grantWithoutCheck(input, bounds, item)) return Object.freeze({ granted: true, gateUnreachable: false });
    return Object.freeze({ granted: false, gateUnreachable: false });
  }
  const figures = new Map<PreviewGateKey, Readonly<{ figure: PreviewGateRemaining; at: number }>>();
  for (const item of due) {
    let check: Awaited<ReturnType<typeof previewLateStoryCheck>>;
    try {
      const run = previewUnfinishedRunFrom({ envelope_basis: item.envelope_basis, discovered_panel: item.discovered_panel, phase: "STORY",
        composition_budget_tier: item.composition_budget_tier, register_version: item.register_version });
      check = await previewLateStoryCheck(gate, { basis: run.basis, panel: run.panel, registerVersion: run.registerVersion,
        ...(run.storyTier === undefined ? {} : { storyTier: run.storyTier }) });
    } catch {
      // A run this release cannot price is not granted; the others still may be.
      continue;
    }
    // Every gate the story needs, read now, before the lock: one that cannot be reached ends the pass with nothing granted.
    const missing = [...new Set(check.needs.map((need) => need.gate))].filter((key) => !figures.has(key));
    const read = await Promise.allSettled(missing.map((key) => figureOf(gate, key, bounds.gateReadMs)));
    for (const [at, result] of read.entries()) {
      if (result.status === "rejected") return Object.freeze({ granted: false, gateUnreachable: true });
      figures.set(missing[at]!, Object.freeze({ figure: result.value, at: now() }));
    }
    if (await grantUnderLock(input, bounds, gate, item, check, figures, now)) return Object.freeze({ granted: true, gateUnreachable: false });
  }
  return Object.freeze({ granted: false, gateUnreachable: false });
}

/** The database part of the check and the grant, under the Starts' admission lock with the loop's bounds. */
async function grantUnderLock(input: LateWorkRoomInputs, bounds: LateWorkRoomBounds, gate: PreviewBudgetGateSettings, item: LateWorkRoomDue,
  check: Awaited<ReturnType<typeof previewLateStoryCheck>>, figures: ReadonlyMap<PreviewGateKey, Readonly<{ figure: PreviewGateRemaining; at: number }>>,
  now: () => number): Promise<boolean> {
  const grant = await input.repository.openGrant().catch(() => null);
  if (grant === null) return false;
  const lock = gate.openAdmissionLock?.({ waitMs: bounds.turnWaitMs, connectWaitMs: bounds.connectWaitMs, lockTimeoutMs: bounds.lockWaitMs });
  try {
    await lock?.acquire();
    const held = await within(check.holdsNow(), bounds.holdsReadMs, "LATE_WORK_ROOM_HOLDS_SLOW");
    const oldest = now() - bounds.figureMaxAgeMs;
    const fresh = new Map([...figures].filter(([, read]) => read.at >= oldest).map(([key, read]) => [key, read.figure] as const));
    if (previewRoomRefusal(check.needs, fresh, held) !== null) return false;
    return await within(grant.grant(item.item_id), bounds.grantMs, "LATE_WORK_ROOM_GRANT_SLOW") === "GRANTED";
  } catch {
    // The lock, the holds or the grant within no bound: no grant; the next pass asks again.
    return false;
  } finally {
    // An uncommitted grant is ended before the lock is released, so it can never be committed after.
    grant.close();
    await lock?.release();
  }
}

/**
 * The pass every `everyMs` (default 30 seconds), one at a time, only while this process's release is current (`gate`), as the team's
 * email does. After a pass that could not reach a gate, no pass until `backoffMs` has passed, doubling to `backoffMaxMs`.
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
    void grantLateWorkRoom(input).then((pass) => {
      if (pass.gateUnreachable) {
        restUntil = now() + rest;
        rest = Math.min(rest * 2, bounds.backoffMaxMs);
      } else {
        rest = bounds.backoffMs;
      }
    }, () => undefined).finally(() => { active = false; });
  }, bounds.everyMs);
}
