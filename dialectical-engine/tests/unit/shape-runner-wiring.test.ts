// Debate shape, plan Task 13 fix round 1: the runner's shape rules that are not whole-debate behaviour — the writer
// rule's maker bar (a backup or a moved call never writes as the maker a leg must avoid), a halted leg's planned count
// (only legs that can run), the re-claim exhausted-site check reading the shape's own root order, and a cross-reply
// with no recorded writer failing typed. Pure helpers are tested as functions; their wiring is pinned in the source.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { resolveDebateShapeV2, debateShapePolicyStartValues, debateShapeStartStepStartValues } from "@debateai/register";
import { buildKeptShapePlan, pathPlanFitsReceipt, shapePositionsFromPaths, type PathsRunPath } from "../../apps/runner/src/path-plan.js";
import { leftoverPlacesOf } from "../../apps/runner/src/result-debate.js";
import { buildScrutinyLegs, buildShapePlan, shapeLegCanRun, shapePositionsForTodaysOpening, type ShapePlan } from "../../apps/runner/src/shape-plan.js";
import { shapeMakerBar, shapeRootMakerBar } from "../../apps/runner/src/shape-seats.js";

const RUNNER = readFileSync(new URL("../../apps/runner/src/index.ts", import.meta.url), "utf8");
const slice = (from: string, to: string): string => {
  const at = RUNNER.indexOf(from);
  expect(at, from).toBeGreaterThanOrEqual(0);
  const end = RUNNER.indexOf(to, at);
  expect(end, to).toBeGreaterThan(at);
  return RUNNER.slice(at, end);
};

describe("the writer rule bars the avoided maker for every member and every moved call (spec §3.3 step 3)", () => {
  it("bars exactly the named makers; with none named there is no rule (today's call)", () => {
    const bar = shapeMakerBar(["maker-a", undefined, ""]);
    expect(bar).toBeDefined();
    expect(bar!({ maker: "maker-a" })).toBe(false);
    expect(bar!({ maker: "maker-b" })).toBe(true);
    expect(shapeMakerBar([undefined, ""])).toBeUndefined();
    expect(shapeMakerBar([])).toBeUndefined();
  });

  it("is wired: the leg passes it, the seat plan reads it for main and backup, and a cheaper-maker move honours it", () => {
    const leg = slice("const argueLeg = async (", "const legChain = (");
    // A one-company debate bars no maker (every AI that may answer is the company's); every other shaped leg bars its parent's.
    expect(leg).toContain("const makerBar = shapeLeg === null || oneCompany ? undefined : shapeMakerBar([answeredMakers[leg.parentIndex]]);");
    expect(leg).toContain("...(makerBar === undefined ? {} : { makerBar }),");
    const author = slice("const authorAndPanel = async (", "const childReduced = reduceAssessment({");
    expect(author).toContain("input.seat.role === \"POSITION\" ? positionSeatRule(input.seat, input.makerBar) : input.makerBar");
    // Final review M-1: a POSITION seat's own rule stays, and a shaped root's bar narrows it for main and backup alike;
    // without a bar (today's roots) the rule is today's, the same function.
    expect(RUNNER).toContain("const positionSeatRule = (seat: RunSeat, bar?: (member: Readonly<{ maker: string }>) => boolean) => bar === undefined\n      ? positionRule(seat) : (member: SeatIdentity): boolean => positionRule(seat)(member) && bar(member);");
    expect(author).toContain("if (input.makerBar !== undefined) movedCallBars.set(seatBaseCallSiteKey(input.callSiteKey), input.makerBar);");
    const fallback = slice("const bodyGatewayFor = (", "onServed:");
    expect(fallback).toContain("const bar = movedCallBars.get(seatBaseCallSiteKey(request.callSiteKey));");
    expect(fallback).toContain("candidate.maker !== author && (bar === undefined || bar(candidate))");
  });
});

/**
 * Final review M-1: a cheaper-model move (B9) or a backup on a shaped ROOT or CROSS-REPLY had no maker bar, so a refused
 * root could move to the maker already arguing another position (two positions by one AI), and a cross-reply to the very
 * maker it answers. Shaped path only: today's roots and cross-exchanges pass no bar.
 */
describe("a shaped root or cross-reply never lands on a maker arguing another position (M-1)", () => {
  it("a root's bar refuses the makers that answered the OTHER roots, read at call time, never its own seat's maker", () => {
    const answered: (string | undefined)[] = ["maker-a", undefined, "maker-c"];
    const bar = shapeRootMakerBar("maker-b", () => answered.filter((_maker, index) => index !== 1));
    expect(bar({ maker: "maker-a" })).toBe(false);
    expect(bar({ maker: "maker-c" })).toBe(false);
    expect(bar({ maker: "maker-d" })).toBe(true);
    expect(bar({ maker: "maker-b" })).toBe(true);
    // A root answered later is barred from then on (the bar reads the makers when a member is weighed).
    answered[3] = "maker-d";
    expect(bar({ maker: "maker-d" })).toBe(false);
    // A SHARE hand-over: the root's own seat's maker already argues another position by design, and stays allowed.
    expect(shapeRootMakerBar("maker-a", () => ["maker-a"])({ maker: "maker-a" })).toBe(true);
  });

  it("is wired on the shaped path only: shaped roots and cross-replies pass a bar, registered for a moved call", () => {
    const root = slice("const rootChain = async (", "let authoredRoot: Awaited<ReturnType<typeof authorAndPanel>>;");
    // V4 start step, Task 53: a path debate's roots pass none (a company may write roots in more than one path).
    expect(root).toContain("...(shapePlan === null || pathsRunPaths !== null ? {} : { makerBar: shapeRootMakerBar(rootSeats[rootIndex]!.main.maker,");
    const cross = slice("const argueShapeCross = async (", "let authored: Awaited<ReturnType<typeof authorAndPanel>>;");
    expect(cross).toContain("const crossBar = shapeMakerBar([answeredMakers[target]]);");
    expect(cross).toContain("...(crossBar === undefined ? {} : { makerBar: crossBar }),");
    // Today's cross-exchanges and the root 0 call pass none.
    expect(slice("const openFirstPosition = async (", "let primaryAttempt = await openFirstPosition(")).not.toContain("makerBar");
  });
});

describe("the adaptive or fixed rounds are the receipt's (final review M-2)", () => {
  it("reads the depth mode the price was made from (the receipt's shape), never the run's settings", () => {
    expect(RUNNER).toContain("const adaptiveShape = shapePlan !== null && shapeRun !== null && shapeRun.shape.depthMode === \"adaptive\";");
    expect(RUNNER).not.toContain("shapeRun.settings.depthMode");
  });
});

describe("a halted leg's planned count counts only the legs that can run", () => {
  const plan = buildShapePlan({ positions: shapePositionsForTodaysOpening({ answers: 2, pointsPerAnswer: 2 }), depth: 2,
    scrutiny: { roundsPerPoint: 1, pointsPerDebate: 1 } });
  const point = plan.legs.find((leg) => leg.kind === "POINT")!;
  const reply = plan.legs.find((leg) => leg.kind === "REPLY")!;
  const base = { deselected: false, adaptive: true, chosen: true, depth: 2 };

  it("a root or today's leg always counts; a deselected leg never does", () => {
    expect(shapeLegCanRun(null, { ...base, deselected: true })).toBe(true);
    expect(shapeLegCanRun(point, base)).toBe(true);
    expect(shapeLegCanRun(reply, { ...base, deselected: true })).toBe(false);
  });

  it("adaptive: a deeper leg counts only once the round-1 choice was made (and kept its chain)", () => {
    expect(shapeLegCanRun(reply, { ...base, chosen: false })).toBe(false);
    expect(shapeLegCanRun(reply, base)).toBe(true);
    // Fixed mode runs every chain; a scrutiny leg (round past the depth) is priced on its own.
    expect(shapeLegCanRun(reply, { ...base, adaptive: false, chosen: false })).toBe(true);
    expect(shapeLegCanRun({ ...reply, round: 3 }, { ...base, chosen: false })).toBe(true);
  });

  it("is wired into the leg's planned count and its halt record", () => {
    const leg = slice("const argueLeg = async (", "const legChain = (");
    expect(leg).toContain("const plannedLegCount = plannedSubtreeIndices.filter(legCanRun).length;");
    expect(leg).toContain("plannedLegCount,\n");
    expect(leg).toContain("const halted = { ...authored.record, plannedLegCount };");
  });
});

describe("re-claim and cross-reply checks read the shape's own roots", () => {
  it("the exhausted-site check at claim reads root 1's seat in the shape's root order", () => {
    // The check ends where the cited row is read; an answer site is no longer part of it (it is reached and its backups answer).
    const check = slice("const spentSites: { readonly row: SeatKeyRow }[] = [];", "const cited = spentSites.find(");
    expect(check).toContain("const seat = claimRootSeats[rootIndex];");
    expect(RUNNER).toContain("const claimRootSeats: readonly RunSeat[] = shapeRun === null ? seatBook.position : shapeSeatOrder(seatBook.position);");
  });

  it("a cross-reply with no recorded writer fails typed, as today's cross-exchange does", () => {
    const cross = slice("const argueShapeCross = async (", "const recorded = recordedSlotBySite.get(shapeLeg.callSiteKey);");
    expect(cross).toContain("throw new TypedDomainError(\"DEBATE_ROOT_MISSING\"");
    expect(cross).not.toContain("if (writer === undefined) return;");
  });
});

/**
 * The end game, stage 2, Task 35a: a first debate that writes an answer, marked at Start, argues half of its extra rounds. The runner plans the
 * rounds once and every later step reads the plan, so all of them hold for the same number; the receipt keeps what was paid for as the ceiling.
 */
describe("the extra rounds a debate argues: one plan, and every reader of the rounds follows it", () => {
  const POLICY = { ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues() };
  const DEPTH = 2;
  const receipt = resolveDebateShapeV2(POLICY, "plus", { depthMode: "adaptive", scrutiny: "deep", answerLength: "standard", paths: 3, pathsSource: "MENU" }, 4);
  const paths = [1, 2, 3].map((pathNo): PathsRunPath => ({ pathNo, pathId: `b${String(pathNo)}` as PathsRunPath["pathId"], title: "T", question: "Q?", viewpoints: [], ownWords: [], gapPoints: [] }));
  const paid = { rounds: receipt.scrutinyRoundsPerPoint, points: receipt.scrutinyPointsPerDebate };
  const planned = (rounds: number, points: number) => ({ positions: shapePositionsFromPaths(paths, receipt.pointsPerPath), depth: DEPTH,
    scrutiny: { roundsPerPoint: rounds, pointsPerDebate: points }, cross: false });
  /** The plan a run argues, as the runner builds it: paid for `rounds`, marked or not, with these calls on record. */
  const planOf = (holdsRounds: boolean, recorded: readonly string[] = [], rounds = paid.rounds): ShapePlan => buildKeptShapePlan(planned(rounds, paid.points),
    leftoverPlacesOf({ writesEndGame: true, holdsRounds, rounds, points: paid.points }).rounds, recorded);
  const chosen = Array.from({ length: paid.points }, (_one, at) => ({ position: at, rootIndex: at % 3 }));
  const keysOf = (plan: ShapePlan) => buildScrutinyLegs({ plan, depth: DEPTH, selected: chosen }).map((leg) => leg.callSiteKey);

  it("with the mark the first round's calls are the same calls, and the held round has none; without it every round is there", () => {
    expect(paid).toEqual({ rounds: 2, points: 6 });
    const [marked, unmarked] = [planOf(true), planOf(false)];
    expect(unmarked).toEqual(buildShapePlan(planned(paid.rounds, paid.points)));
    expect(keysOf(unmarked)).toHaveLength(24);
    expect(keysOf(marked)).toEqual(keysOf(unmarked).slice(0, 12));
    // What the runner takes from the plan: the slots, the review batches' ends, the nodes in all; all of one number of rounds.
    for (const [plan, rounds] of [[marked, 1], [unmarked, 2]] as const) {
      expect(plan.scrutiny).toMatchObject({ roundsPerNode: rounds, nodesPerDebate: 6, count: rounds * 12 });
      expect(plan.totalPlannedNodes).toBe(plan.scrutiny.start + rounds * 12);
      expect(pathPlanFitsReceipt(plan, receipt, DEPTH)).toBe(true);
    }
    expect(marked.scrutiny.start).toBe(unmarked.scrutiny.start);
    expect(marked.legs).toEqual(unmarked.legs);
  });

  it("where the one extra round is held, the plan is one with no extra round and no point, as a quick look's", () => {
    expect(planOf(true, [], 1)).toEqual(buildShapePlan(planned(0, 0)));
    expect(planOf(true, [], 1).scrutiny.count).toBe(0);
    expect(planOf(false, [], 1).scrutiny.count).toBe(12);
  });

  it("a copy that finds a held round's calls on record (a release before this one argued them) keeps every round, so what was paid for is used", () => {
    const [marked, whole] = [planOf(true), planOf(false)];
    const rounds = marked.legs.map((leg) => leg.callSiteKey);
    const first = keysOf(whole).slice(0, 12);
    const others = ["JUDGE", "JUDGE:root:1", "JUDGE:review:00000000-0000-4000-8000-0000000000p9", "PANEL:path:b1", "MAP:gap-paths:1"];
    expect(planOf(true, [...others, ...rounds, ...first])).toEqual(marked);
    for (const key of keysOf(whole).slice(12)) {
      expect(planOf(true, [...rounds, ...first, key]), key).toEqual(whole);
      expect(planOf(true, [`${key}:BACKUP`]), key).toEqual(whole);
    }
  });

  it("the runner takes the paid rounds in one place only, the plan; the thresholds are no rounds", () => {
    expect(RUNNER.match(/scrutinyRoundsPerPoint/gu)).toHaveLength(1);
    expect(RUNNER.match(/scrutinyPointsPerDebate/gu)).toHaveLength(1);
    const plan = slice("const shapePlan: ShapePlan | null = ", "// V4 start step, Task 53: the plan must stay inside");
    expect(plan).toContain("const paid = { roundsPerPoint: shapeRun.shape.scrutinyRoundsPerPoint, pointsPerDebate: shapeRun.shape.scrutinyPointsPerDebate };");
    expect(plan).toContain("leftoverPlacesOf({ writesEndGame: writesEndGame !== null, holdsRounds, rounds: paid.roundsPerPoint, points: paid.pointsPerDebate }).rounds");
    expect(plan).toContain("replayBook.recordedWords.map((recorded) => recorded.callSiteKey)");
    // Task 35c: the places come from the plan that is argued, so a debate that argues every paid round after all has none.
    expect(plan).toContain("leftoverPlaces = leftoverPlacesArgued(paid, kept);");
  });
});
