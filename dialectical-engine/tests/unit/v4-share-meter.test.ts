import { describe, expect, it } from "vitest";
import { StartStepRoomSchema } from "../../packages/contract/src/index.js";
import type { AskRoom } from "../../apps/ui/lib/billing/room.js";
import { readyLineOf, shareMeterOf } from "../../apps/ui/lib/v4/shareMeter.js";

/*
 * UX review finding 22, design C (owner, 14 Dec 2026): ONE meter, the same on step 1 and in the start bar. The fill is this choice's
 * usual share of the month, the fainter part up to what it rarely goes past, the marks How wide's widths where this depth puts them,
 * the ring the other depth at this width; one scale the page keeps for every width, depth and level, so a press moves the fill along it
 * and never the scale. The time
 * line says what finished debates of the kind took, or that it cannot say yet. Every share and time here is made up.
 */

/** Quick: 10, 20, … tenths of a percent a path (high half again); Thorough: twice that. */
function roomOf(perPath: number, extra: Readonly<Record<string, unknown>> = {}): AskRoom {
  const step = StartStepRoomSchema.parse({ lists: "ON", widths: { options: [3, 5, 7], default: 5 },
    typical_share_by_paths: [1, 2, 3, 4, 5, 6, 7].map((paths) => ({ month_permille: perPath * paths, month_high_permille: Math.round(perPath * paths * 1.5),
      basis: "MEASURED" })), ...extra });
  return { room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: "PLUS", start_step: step } as AskRoom;
}

const QUICK = roomOf(10);
const THOROUGH = roomOf(20);

describe("the one meter", () => {
  it("one scale for both depths and every width: 1.75 times the widest Thorough's high, room for a fuller level", () => {
    // The far end: 7 paths Thorough, 140 usual and 210 high, so 367.5 tenths of a percent.
    const meter = shareMeterOf({ room: QUICK, otherRoom: THOROUGH, otherMode: "thorough", widths: [3, 5, 7], width: 5 })!;
    expect(meter.top).toBe(367.5);
    expect(meter.fill).toBeCloseTo((50 / 367.5) * 100, 6);
    expect(meter.high).toBeCloseTo((75 / 367.5) * 100, 6);
    expect(meter.marks.map((mark) => [mark.paths, Number(mark.at.toFixed(3)), mark.on])).toEqual([
      [3, Number(((30 / 367.5) * 100).toFixed(3)), false], [5, Number(((50 / 367.5) * 100).toFixed(3)), true],
      [7, Number(((70 / 367.5) * 100).toFixed(3)), false]]);
    expect(meter.ring).toEqual({ mode: "thorough", at: (100 / 367.5) * 100, permille: 100 });
  });

  it("a level press moves the fill, not the scale: the page's kept far end holds while the new read fits under it", () => {
    const plain = shareMeterOf({ room: QUICK, otherRoom: THOROUGH, otherMode: "thorough", widths: [3, 5, 7], width: 5 })!;
    // A fuller level, everything 1.3 times: its widest Thorough high (273) fits under 367.5, so the scale stays and the fill grows.
    const fuller = shareMeterOf({ room: roomOf(13), otherRoom: roomOf(26), otherMode: "thorough", widths: [3, 5, 7], width: 5, keepTop: plain.top })!;
    expect(fuller.top).toBe(367.5);
    expect(fuller.fill).toBeCloseTo(plain.fill * 1.3, 6);
    // Back to the first level: the same scale, the fill back where it was.
    expect(shareMeterOf({ room: QUICK, otherRoom: THOROUGH, otherMode: "thorough", widths: [3, 5, 7], width: 5, keepTop: fuller.top })!.fill)
      .toBeCloseTo(plain.fill, 9);
    // Past it (everything twice: 420): the scale moves out once, 1.75 times the new reach.
    expect(shareMeterOf({ room: roomOf(20), otherRoom: roomOf(40), otherMode: "thorough", widths: [3, 5, 7], width: 5, keepTop: plain.top })!.top)
      .toBeCloseTo(735, 9);
  });

  it("pressing Thorough or a width moves the fill along the same scale; the ring goes to the depth not pressed", () => {
    const quick = shareMeterOf({ room: QUICK, otherRoom: THOROUGH, otherMode: "thorough", widths: [3, 5, 7], width: 5 })!;
    const thorough = shareMeterOf({ room: THOROUGH, otherRoom: QUICK, otherMode: "quick", widths: [3, 5, 7], width: 5 })!;
    expect(thorough.fill).toBeCloseTo(quick.ring!.at, 9);
    expect(thorough.ring).toMatchObject({ mode: "quick", at: quick.fill, permille: 50 });
    const wider = shareMeterOf({ room: QUICK, otherRoom: THOROUGH, otherMode: "thorough", widths: [3, 5, 7], width: 7 })!;
    expect(wider.fill).toBeCloseTo(quick.marks[2]!.at, 9);
    expect(wider.marks.find((mark) => mark.on)?.paths).toBe(7);
  });

  it("Free: no depth choice and one width, so the fill and the fainter part alone", () => {
    const meter = shareMeterOf({ room: QUICK, otherRoom: null, otherMode: null, widths: [], width: 3 })!;
    expect(meter.marks).toEqual([]);
    expect(meter.ring).toBeNull();
    // The far end is 1.75 times this choice's own high: the fill sits at 30 of 78.75.
    expect(meter.fill).toBeCloseTo((30 / 78.75) * 100, 6);
    expect(meter.high).toBeCloseTo((45 / 78.75) * 100, 6);
  });

  it("no meter without a usual share for this choice; no ring until the other depth is read", () => {
    const bare = { room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: null,
      start_step: StartStepRoomSchema.parse({ lists: "ON", widths: { options: [3, 5, 7], default: 5 } }) } as unknown as AskRoom;
    expect(shareMeterOf({ room: bare, otherRoom: THOROUGH, otherMode: "thorough", widths: [3, 5, 7], width: 5 })).toBeNull();
    expect(shareMeterOf({ room: null, otherRoom: null, otherMode: null, widths: [], width: 5 })).toBeNull();
    expect(shareMeterOf({ room: QUICK, otherRoom: null, otherMode: "thorough", widths: [3, 5, 7], width: 5 })?.ring).toBeNull();
  });

  it("never past the track's ends", () => {
    const meter = shareMeterOf({ room: roomOf(90), otherRoom: null, otherMode: null, widths: [3, 5, 7], width: 7 })!;
    for (const at of [meter.fill, meter.high, ...meter.marks.map((mark) => mark.at)]) {
      expect(at).toBeGreaterThanOrEqual(0);
      expect(at).toBeLessThanOrEqual(100);
    }
  });
});

describe("the time line", () => {
  const step = (minutes: unknown) => StartStepRoomSchema.parse({ lists: "ON", widths: { options: [3, 5, 7], default: 5 },
    ready_minutes_by_paths: minutes });

  it("a measured width: a range, or about one figure when both ends meet", () => {
    const measured = step([null, null, { low: 4, high: 7 }, null, { low: 6, high: 6 }, null, { low: 9, high: 14 }]);
    expect(readyLineOf(measured, 3)).toEqual({ kind: "RANGE", low: 4, high: 7 });
    expect(readyLineOf(measured, 5)).toEqual({ kind: "ABOUT", minutes: 6 });
    // Past the widest: the widest's.
    expect(readyLineOf(measured, 9)).toEqual({ kind: "RANGE", low: 9, high: 14 });
  });

  it("a width not measured, or a read with no times at all: it cannot say yet; without a start step: nothing", () => {
    expect(readyLineOf(step([null, null, { low: 4, high: 7 }, null, null, null, null]), 5)).toEqual({ kind: "UNKNOWN" });
    expect(readyLineOf(StartStepRoomSchema.parse({ lists: "ON", widths: { options: [3, 5, 7], default: 5 } }), 5)).toEqual({ kind: "UNKNOWN" });
    expect(readyLineOf(null, 5)).toBeNull();
  });
});
