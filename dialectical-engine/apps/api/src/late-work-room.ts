import type { LateWorkRoomDue, PostgresLateWorkRoomRepository } from "@debateai/db";
import { gatedInterval, type ReleaseGate } from "./release-loops.js";
import type { PreviewAdmissionLock } from "./preview-budget-estimate.js";

/**
 * LATE, NOT LOST: ROOM FOR A LATE STORY'S TRY (migration 0242). The runner takes a late story's next try only on a fresh grant of room,
 * and the grant is given here, by the process that admits every Start: for each late story due, the same check a Start gets
 * (`admits`: every gate the try can call, the room left after the holds of all unfinished debates and of running late tries, against
 * the story's whole worst case as the estimate counts one write of it). The check and the grant are made under the admission lock, so
 * a Start or another grant cannot count the same room; the granted try is held among the unfinished debates from the grant on, for two
 * minutes or until the runner takes it. No room: no grant; the item waits and nothing is counted as a try. A site with no preview gate
 * has nothing to check: every due story is granted. Reports are not granted here: the estimate has no way to price a closing's calls
 * today, so a late report's try is bounded by its closing's reserve, as a first report is.
 */
export type LateWorkRoomInputs = Readonly<{
  repository: Pick<PostgresLateWorkRoomRepository, "readRoomDue" | "grantRoom">;
  /** The Start's own check for one more write of this story; resolves when there is room, rejects when not. Absent: no gate to ask. */
  admits?: (due: LateWorkRoomDue, lock: PreviewAdmissionLock) => Promise<void>;
  /** The admission lock Starts take; held from before the check until after the grant. */
  lock?: () => PreviewAdmissionLock;
  everyMs?: number;
}>;

/** One pass: each late story due checked and, with room, granted. Never rejects for one item. */
export async function grantLateWorkRoom(input: LateWorkRoomInputs): Promise<number> {
  let granted = 0;
  for (const due of await input.repository.readRoomDue(10)) {
    if (input.admits === undefined) {
      if (await input.repository.grantRoom(due.item_id) === "GRANTED") granted += 1;
      continue;
    }
    const outer = input.lock?.();
    // The check releases the lock it is handed at its end; the real one is released here, after the grant.
    const held: PreviewAdmissionLock = { acquire: async () => { await outer?.acquire(); }, release: async () => undefined };
    try {
      await input.admits(due, held);
      if (await input.repository.grantRoom(due.item_id) === "GRANTED") granted += 1;
    } catch {
      // No room now (or the gate could not be asked): no grant; the next pass asks again.
    } finally {
      await outer?.release().catch(() => undefined);
    }
  }
  return granted;
}

const LATE_WORK_ROOM_EVERY_MS = 30_000;
/** The pass runs only while this process's release is current (`gate`), as the team's email does. */
export function startLateWorkRoom(input: LateWorkRoomInputs, gate: ReleaseGate): NodeJS.Timeout {
  let active = false;
  return gatedInterval(gate, () => {
    if (active) return;
    active = true;
    void grantLateWorkRoom(input).catch(() => undefined).finally(() => { active = false; });
  }, input.everyMs ?? LATE_WORK_ROOM_EVERY_MS);
}
