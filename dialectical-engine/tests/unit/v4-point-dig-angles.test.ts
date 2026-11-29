// A dig of one point starts small. Pressed with nothing chosen, the server argues ONE path (apps/api/src/debate-shape-ask.ts
// DIG_RUN_BUILT). The point's angles are its path's AI suggestions that rest on it, in the AIs' order: the first is ticked,
// up to three may be, and each ticked angle is one path of the dig (a pick). The button's share follows the number of paths, from
// the room read's share per path count, and the point's own button keeps "Dig here". Made-up points, paths and shares.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { DigSuggestion } from "@debateai/contract";
import { DIG_RUN_BUILT } from "../../apps/api/src/debate-shape-ask.js";
import type { AskRoom } from "../../apps/ui/lib/billing/room.js";
import { digButtonLabel, labelWithWords, quotaByPaths, withPlaceWords, type V4DigQuota } from "../../apps/ui/lib/v4/digQuota.js";
import {
  DIG_UNPICKED_PATHS, POINT_DIG_ANGLES_MAX, askParentOf, digPathsOfTarget, isPointDigTarget, openPick, pointAnglesMax, pointAnglesOf,
  pointAnglesStart, pointDigTarget, pointNodeOf, suggestionPick, togglePointAngle
} from "../../apps/ui/lib/v4/suggestions.js";
import type { DigTarget, V4OpenQuestion, V4Path } from "../../apps/ui/lib/v4/types.js";
import { pointAnglesChosen } from "../../apps/ui/lib/v4/usePointAngles.js";

const CATALOG = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/v4.json"), "utf8")) as Record<string, string>;
const PARENT_RUN_ID = "11111111-1111-4111-8111-111111111111";

const angle = (id: string, points: readonly string[] | undefined): DigSuggestion => ({
  suggestion_id: id, kind: "CONTRADICTING", side: null, text: `Angle ${id} in plain words?`, places: ["path:b1"],
  ...(points === undefined ? {} : { points: [...points] })
});
const ANGLES = [angle("s-1", ["n7"]), angle("s-2", ["n3"]), angle("s-3", ["n7", "n3"]), angle("s-4", ["n7"]), angle("s-5", ["n7"]), angle("s-6", undefined)];
const PATH = { id: "b1", line: "Whole-system costs.", open: [], suggestions: ANGLES } as unknown as V4Path;
const POINT: V4OpenQuestion = { id: "p:n7", kind: "STILL_ARGUED", text: "Storage stays dear?", star: false, pathId: "b1" } as V4OpenQuestion;
const OBJECTION: V4OpenQuestion = { id: "o:1", kind: "OBJECTION", text: "What about winter?", star: false, pathId: "b1" } as V4OpenQuestion;

describe("a point's angles", () => {
  it("are its path's suggestions that rest on it, in the AIs' order; none for another kind of question or off its path", () => {
    expect(pointNodeOf(POINT)).toBe("n7");
    expect(pointAnglesOf(POINT, PATH).map((entry) => entry.suggestion_id)).toEqual(["s-1", "s-3", "s-4", "s-5"]);
    expect(pointAnglesOf(OBJECTION, PATH)).toEqual([]);
    expect(pointAnglesOf(POINT, null)).toEqual([]);
    expect(pointAnglesOf({ ...POINT, pathId: "b2" }, PATH)).toEqual([]);
  });

  it("start with the first ticked; up to three, never more than the plan combines; unticking works; past the most nothing changes", () => {
    const angles = pointAnglesOf(POINT, PATH);
    expect(pointAnglesStart(angles)).toEqual(["s-1"]);
    expect(pointAnglesStart([])).toEqual([]);
    expect(POINT_DIG_ANGLES_MAX).toBe(3);
    expect(pointAnglesMax("premium")).toBe(3);
    expect(pointAnglesMax("free")).toBe(3);
    let chosen = pointAnglesStart(angles);
    chosen = togglePointAngle(chosen, "s-3", 3);
    chosen = togglePointAngle(chosen, "s-4", 3);
    expect(chosen).toEqual(["s-1", "s-3", "s-4"]);
    expect(togglePointAngle(chosen, "s-5", 3)).toBe(chosen);
    expect(togglePointAngle(chosen, "s-1", 3)).toEqual(["s-3", "s-4"]);
  });

  it("the page keeps what the person ticked, drops angles no longer offered, and starts untouched points on the first", () => {
    const angles = pointAnglesOf(POINT, PATH);
    expect(pointAnglesChosen(undefined, angles)).toEqual(["s-1"]);
    expect(pointAnglesChosen([], angles)).toEqual([]);
    expect(pointAnglesChosen(["s-4", "s-2", "gone"], angles)).toEqual(["s-4"]);
  });
});

describe("what a point's button digs", () => {
  const angles = pointAnglesOf(POINT, PATH);

  it("with angles ticked: the point first, then each ticked angle as a pick of its path, in the AIs' order", () => {
    const target = pointDigTarget(POINT, PATH, angles, ["s-4", "s-1"]);
    expect(target.kind).toBe("picks");
    if (target.kind !== "picks") return;
    expect(target.path).toBe(PATH);
    expect(target.picks.map((pick) => pick.key)).toEqual(["open:p:n7", "suggestion:s-1", "suggestion:s-4"]);
    expect(isPointDigTarget(target)).toBe(true);
    expect(digPathsOfTarget(target)).toBe(2);
    // The ask names the point among its places (so the dig hangs under it) and sends the angles as picks, the point not.
    const parent = askParentOf(PARENT_RUN_ID, target, "quick");
    expect(parent?.places).toEqual(["path:b1", "p:n7"]);
    expect(parent?.picks?.map((pick) => pick.suggestion_id)).toEqual(["s-1", "s-4"]);
  });

  it("with none ticked, or none offered: the point alone, one path, as the server builds it", () => {
    const alone = pointDigTarget(POINT, PATH, angles, []);
    expect(alone).toEqual({ kind: "open", questions: [POINT] });
    expect(pointDigTarget(POINT, PATH, [], ["s-1"])).toEqual({ kind: "open", questions: [POINT] });
    expect(isPointDigTarget(alone)).toBe(false);
    expect(digPathsOfTarget(alone)).toBe(1);
    expect(DIG_UNPICKED_PATHS).toBe(DIG_RUN_BUILT.paths);
    expect(askParentOf(PARENT_RUN_ID, alone, "quick")).toEqual({ parent_run_id: PARENT_RUN_ID, places: ["p:n7"], mode: "quick" });
  });

  it("a whole path is one path; picks are one path each, open questions none; a mix the person made is not a point's dig", () => {
    expect(digPathsOfTarget({ kind: "path", path: PATH })).toBe(1);
    const mixed: DigTarget = { kind: "picks", path: PATH, picks: [openPick(POINT), suggestionPick("b1", ANGLES[1]!)] };
    expect(isPointDigTarget(mixed)).toBe(false);
    expect(digPathsOfTarget(mixed)).toBe(1);
    expect(digPathsOfTarget({ kind: "picks", path: PATH, picks: [openPick(POINT), openPick(OBJECTION)] })).toBe(1);
  });
});

describe("the quote follows the number of paths", () => {
  const room = (extra: Record<string, unknown> = {}): AskRoom =>
    ({ room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: "PLUS", ...extra }) as AskRoom;
  const quotaOf = (waitLine: string | null): V4DigQuota => Object.freeze({
    label: (target: DigTarget) => digButtonLabel({ target, share: 9, wait: null, catalog: CATALOG, locale: "en" }),
    share: () => 9,
    periodLine: null,
    waitLine
  });
  const angles = pointAnglesOf(POINT, PATH);
  const pathsOf = digPathsOfTarget;

  it("each button reads its own count's share: a point alone one path, two angles two, three angles three", () => {
    const quota = quotaByPaths({ quota: quotaOf(null), room: room({ dig_share_by_paths: [2, 4, 6, 8] }), pathsOf, catalog: CATALOG, locale: "en" });
    const alone = pointDigTarget(POINT, PATH, angles, []);
    const two = pointDigTarget(POINT, PATH, angles, ["s-1", "s-3"]);
    const three = pointDigTarget(POINT, PATH, angles, ["s-1", "s-3", "s-4"]);
    expect([alone, two, three].map((target) => quota.share(target))).toEqual([2, 4, 6]);
    expect(quota.label(alone)).toBe(`${CATALOG["v4.panel.dig"]} · up to 2%`);
    expect(quota.label({ kind: "path", path: PATH })).toBe(`${CATALOG["v4.panel.dig"]} · up to 2%`);
    expect(quota.periodLine).not.toBeNull();
  });

  it("without a share per count, or while new digs wait for a reset, the quota's own words stand", () => {
    const own = quotaOf(null);
    expect(quotaByPaths({ quota: own, room: room(), pathsOf, catalog: CATALOG, locale: "en" })).toBe(own);
    const waiting = quotaOf("Digging starts again after 08:00.");
    expect(quotaByPaths({ quota: waiting, room: room({ dig_share_by_paths: [2, 4] }), pathsOf, catalog: CATALOG, locale: "en" })).toBe(waiting);
  });

  it("a point's button keeps 'Dig here' with its angles ticked; the person's own picks keep theirs", () => {
    const quota = quotaByPaths({ quota: quotaOf(null), room: room({ dig_share_by_paths: [2, 4, 6] }), pathsOf, catalog: CATALOG, locale: "en" });
    const worded = withPlaceWords(quota, isPointDigTarget, CATALOG, "en");
    const two = pointDigTarget(POINT, PATH, angles, ["s-1", "s-3"]);
    expect(worded.label(two)).toBe(`${CATALOG["v4.panel.dig"]} · up to 4%`);
    const mine: DigTarget = { kind: "picks", path: PATH, picks: [suggestionPick("b1", ANGLES[0]!), suggestionPick("b1", ANGLES[1]!)] };
    expect(worded.label(mine)).toBe(`${CATALOG["v4.dig.yourPicks.other"]} · up to 4%`);
    expect(labelWithWords("Dig into your picks · up to 4%", "Dig into your picks", "Dig here")).toBe("Dig here · up to 4%");
    expect(labelWithWords("Something else", "Dig into your picks", "Dig here")).toBe("Something else");
  });
});

describe("a point's button when the room read has no share per path count", () => {
  // The page's reads as useDigQuota makes them with no picks waiting: the whole read's share for a path or one question, none for picks.
  const reads: V4DigQuota = Object.freeze({
    label: (target: DigTarget) => digButtonLabel({ target, share: reads.share(target), wait: null, catalog: CATALOG, locale: "en" }),
    share: (target: DigTarget) => target.kind === "picks" ? null : target.kind === "open" && target.questions.length !== 1 ? null : 3,
    periodLine: null,
    waitLine: null
  });
  const angles = pointAnglesOf(POINT, PATH);

  it("keeps the point's own share with its angles ticked, as it showed before any was ticked (the API leaves the count out where the start step does not run)", () => {
    const worded = withPlaceWords(reads, isPointDigTarget, CATALOG, "en");
    const two = pointDigTarget(POINT, PATH, angles, ["s-1", "s-3"]);
    expect(worded.share(two)).toBe(3);
    expect(worded.label(two)).toBe(`${CATALOG["v4.panel.dig"]} · up to 3%`);
    // The person's own picks are not a point's dig: they keep what their reads say.
    const mine: DigTarget = { kind: "picks", path: PATH, picks: [suggestionPick("b1", ANGLES[0]!), suggestionPick("b1", ANGLES[1]!)] };
    expect(worded.share(mine)).toBeNull();
  });

  it("while new digs wait for a reset, nothing is added", () => {
    const waiting: V4DigQuota = Object.freeze({ ...reads, share: () => null, waitLine: "Digging starts again after 08:00." });
    const worded = withPlaceWords(waiting, isPointDigTarget, CATALOG, "en");
    expect(worded.share(pointDigTarget(POINT, PATH, angles, ["s-1", "s-3"]))).toBeNull();
  });
});

describe("the point's dig lines are in the catalogue", () => {
  it("say how many may be ticked and that the AIs choose one angle otherwise", () => {
    expect(CATALOG["v4.pointDig.heading"]).toBe("Angles to look into");
    expect(CATALOG["v4.pointDig.hint"]).toContain("{count}");
    expect(CATALOG["v4.pointDig.aiChooses"]).toContain("one angle");
  });
});
