/**
 * The room read and the ask plan the same debate (apps/api/src/ask-room.ts `expectedQuestionOf`, debate-shape-ask.ts
 * `startShapeOfCarried`): for every way the page sends a first debate or a dig, the room read's question for the choice it shows and
 * the ask's question, built through the ask's own steps (start-paths-at-ask.ts `verifyStartPathsAtAsk` for a dig's picks, `startOfAsk`,
 * index.ts `expectedChoicesOfAsk`), are equal, and so are the kind, the planned calls and the figure they are expected at.
 *
 * What the runner runs for a dig whose picks are sent without paths: the hand-over makes one path per pick (`pathsOfPicks`, DIG_PICKS),
 * sealed with the run, so that is what both sides plan. Every question and figure is made up.
 */
import { describe, expect, it } from "vitest";
import type { AskRequest, DigPick, StartPathChoice } from "@debateai/contract";
import type { ExpectedFigure, ExpectedRunKind } from "@debateai/budget";
import type { PreviewProviderTestConfig } from "@debateai/providers";
import { debateShapePolicyStartValues, engineVersionPolicyStartValues, withEndGamePolicy, type DebateShapeWidths } from "@debateai/register";
import { expectedQuestionOf, ownPathsOf, runSettingsClassOfAsk, type RoomQuestion } from "../../apps/api/src/ask-room.js";
import { expectedPlanOf, expectedRoomEstimatorOf } from "../../apps/api/src/expected-room.js";
import { expectedChoicesOfAsk } from "../../apps/api/src/index.js";
import { startOfAsk, verifyStartPathsAtAsk, type AskStartHandOver } from "../../apps/api/src/start-paths-at-ask.js";
import { newStartStepKey } from "../../apps/api/src/start-step/signing.js";
import type { DigPickAuthor } from "../../apps/api/src/dig-admission.js";

const KEY = newStartStepKey();
const OWNER = "7e1f6c1a-3b9d-4d5e-8f00-000000000247";
const PARENT = "3c0a3c1e-5c0e-4c4e-8a38-000000000247";
const PLAN = "plus" as const;
const VERSION = 41;
const WIDTHS: DebateShapeWidths = Object.freeze({ options: Object.freeze([1, 3, 5, 7]), default: 3 });
/** The version writes end games, as every version this release publishes. */
const POLICY = withEndGamePolicy(debateShapePolicyStartValues());
const PANEL = Object.freeze(["claude-haiku-5-5", "deepseek-ai/DeepSeek-V4.1-Flash-1017", "zai-org/GLM-5.3-Flash"]);
const DEPTH = Object.freeze({ depth: 1, depthMode: "adaptive" as const, scrutiny: "standard" as const, answerLength: "standard" as const });
const ACCESS = Object.freeze({ ownerRef: OWNER, legacyAskerId: null });
/** This site has no search gate here, so neither the ask nor the read reads the web. */
const VIEW = Object.freeze({});
/** The version's engine row in force: every version a debate is admitted on has it. */
const ENGINE = engineVersionPolicyStartValues();

const pick = (index: number): DigPick => ({ kind: "OWN_VIEW", suggestion_id: null, place: "w", text: `Made-up pick ${index + 1}?` });
const ask = (extra: Partial<AskRequest> = {}): AskRequest => ({ question_line: "Should the town build a second bridge?", risk_tier: "casual",
  tier_source: "ASKER", tier_provenance_ref: "asker:agree", composition_budget_tier: "low", depth_params: DEPTH, decision_scope: "agree",
  as_of: "2026-12-09T00:00:00.000Z", steering_presets: [], plan_tier: "premium", steering_annotations: [], ...extra });

type Row = Readonly<{
  name: string;
  /** A first debate's chosen width, or a dig's picks and the paths sent for them (null: none sent). */
  first?: number;
  /** The person's answer to the outcome question asks for a thing. */
  thing?: true;
  /** The plan's AIs; absent: three companies. */
  panel?: readonly string[];
  dig?: Readonly<{ picks: number; sentPaths: number | null; level: number; public?: true }>;
}>;

const ROWS: readonly Row[] = [
  { name: "a first debate of 1 path", first: 1 },
  { name: "a first debate of 3 paths", first: 3 },
  { name: "a first debate of 5 paths", first: 5 },
  { name: "a first debate of 3 paths that asks for a thing", first: 3, thing: true },
  { name: "a first debate that asks for a thing, on one company's AIs", first: 3, thing: true, panel: ["claude-haiku-5-5"] },
  { name: "an own dig with no pick", dig: { picks: 0, sentPaths: null, level: 1 } },
  { name: "an own dig with 3 picks and no paths", dig: { picks: 3, sentPaths: null, level: 1 } },
  { name: "an own dig with 3 picks sent as 2 paths", dig: { picks: 3, sentPaths: 2, level: 1 } },
  { name: "an own dig at level 3 with 2 picks and no paths", dig: { picks: 2, sentPaths: null, level: 3 } },
  { name: "a public dig with 2 picks and no paths", dig: { picks: 2, sentPaths: null, level: 2, public: true } },
  { name: "a public dig with no pick", dig: { picks: 0, sentPaths: null, level: 2, public: true } }
];

/** The ask's own question: its start through the ask's steps, its choices as submit names them. */
function askQuestionOf(row: Row): RoomQuestion {
  let request: AskRequest;
  let handOver: AskStartHandOver | null = null;
  if (row.first !== undefined) {
    request = ask(row.thing === true ? { purpose_lines: { answers: [{ question: "What should the answer give you?", answer: "A plan", result: true,
      brief: "Every step, in order." }] } } : {});
    // The paths Next verified from the person's menu: what startOfAsk reads of them is their source and how many.
    const verified = { source: "MENU", paths: Array.from({ length: row.first }, (_, index) => ({ pathId: `b${index + 1}` })), carryOnToReport: false };
    handOver = { binding: { planKey: PLAN, settingsVersion: VERSION }, verified, lock: null } as unknown as AskStartHandOver;
  } else {
    const dig = row.dig!;
    const picks = Array.from({ length: dig.picks }, (_, index) => pick(index));
    const parent = { parent_run_id: PARENT, places: [], mode: "quick" as const, ...(picks.length === 0 ? {} : { picks }) };
    const sentPaths = dig.sentPaths === null ? undefined : {
      source: "DIG_PICKS" as const, width: dig.sentPaths, chosen_by: "PERSON" as const,
      paths: Array.from({ length: dig.sentPaths }, (_, index): StartPathChoice => ({ title: `Path ${index + 1}`, question: `Made-up path ${index + 1}?`,
        members: index === 0 ? Array.from({ length: dig.picks - dig.sentPaths! + 1 }, (_, member) => ({ pick_no: member + 1 }))
          : [{ pick_no: dig.picks - dig.sentPaths! + index + 1 }] }))
    };
    request = ask(dig.public === true ? { public_parent: { public_ref: PARENT, places: [], mode: "quick", ...(picks.length === 0 ? {} : { picks }) } } as never
      : { parent, ...(sentPaths === undefined ? {} : { start_paths: sentPaths }) });
    if (picks.length > 0) {
      // The route's hand-over: the paths sent for the picks, verified, or one path per pick when none were sent.
      const verified = verifyStartPathsAtAsk({ key: KEY, ownerScope: `owner:${OWNER}`, ask: request, planKey: PLAN, settingsVersion: VERSION,
        widths: WIDTHS, now: new Date("2026-12-09T10:00:00.000Z"),
        dig: { parentRunId: PARENT, picks, place: null, pickAuthors: picks.map((): DigPickAuthor => "PERSON_OWN_VIEW") } as never });
      handOver = { binding: { planKey: PLAN, settingsVersion: VERSION }, verified, lock: null } as unknown as AskStartHandOver;
    }
  }
  const start = startOfAsk({ widths: WIDTHS, plan: PLAN, registerVersion: VERSION, ask: request, handOver, policy: POLICY })!;
  const digRun = row.dig !== undefined;
  return Object.freeze({ access: ACCESS, settingsClass: runSettingsClassOfAsk(request, undefined, PLAN, start.shape.paths),
    expected: expectedChoicesOfAsk(VIEW, request, PLAN, start, digRun, row.dig?.level) });
}

/** The room read's question, as GET /v1/asks/room builds it, and the width of the choice the page shows. */
function readQuestionOf(row: Row): Readonly<{ question: RoomQuestion; shown: number }> {
  if (row.first !== undefined) {
    const question: RoomQuestion = Object.freeze({ access: ACCESS, settingsClass: runSettingsClassOfAsk(ask(), undefined, PLAN, WIDTHS.default),
      start: Object.freeze({ maxPaths: 7, web: null, ...(row.thing === true ? { result: true as const } : {}) }) });
    return { question, shown: row.first };
  }
  const dig = row.dig!;
  const question: RoomQuestion = Object.freeze({ access: ACCESS, settingsClass: runSettingsClassOfAsk(ask(), undefined, PLAN, undefined),
    dig: Object.freeze({ parentRunId: PARENT, mode: "quick" as const, picks: dig.picks === 0 ? null : dig.picks, level: dig.level,
      paths: Object.freeze({ maxPaths: 7, web: null }) }) });
  // The page shows the dig's own share, or with paths sent for its picks, the share of that many paths.
  return { question, shown: dig.sentPaths ?? ownPathsOf(question)! };
}

/** A made-up figure that depends on everything it is asked with: its kind and its plan. */
function figureOf(kind: ExpectedRunKind, calls: number): ExpectedFigure {
  const typicalMicros = 1_100 * calls + (kind.origin === "DIG" ? 11 : 0) + kind.paths;
  return { typicalMicros, lowMicros: typicalMicros, highMicros: typicalMicros * 2, basis: "FIRST", measuredRuns: 0 };
}

describe("the room read and the ask agree on what a debate or a dig will run", () => {
  for (const row of ROWS) {
    it(row.name, async () => {
      const asked = askQuestionOf(row);
      const askQuestion = expectedQuestionOf(asked, asked.settingsClass.shape!.paths!)!;
      const read = readQuestionOf(row);
      const readQuestion = expectedQuestionOf(read.question, read.shown)!;
      expect(readQuestion).toEqual(askQuestion);
      const plan = (question: typeof askQuestion) => expectedPlanOf({ question, shapePolicy: POLICY, enginePolicy: ENGINE,
        panelModels: row.panel ?? PANEL });
      expect(plan(readQuestion)).toEqual(plan(askQuestion));
      expect(plan(readQuestion)).not.toBeNull();
      expect(plan(readQuestion)!.some((call) => call.kind === "ENDGAME:ATTACK")).toBe(row.thing === true);
      const kinds: ExpectedRunKind[] = [];
      // The version's own estimator reads the plan's rosters: a row's own panel is the version's rosters there.
      const previewConfig = row.panel === undefined ? undefined
        : { free_model_ids: row.panel, premium_model_ids: row.panel } as unknown as PreviewProviderTestConfig;
      const estimator = expectedRoomEstimatorOf({ shapePolicy: POLICY, enginePolicy: ENGINE, previewConfig,
        estimator: { expectedCost: async ({ kind, plan: calls }) => { kinds.push(kind); return figureOf(kind, calls?.reduce((sum, call) => sum + call.calls, 0) ?? 0); } } });
      const figures = [await estimator.expected(readQuestion), await estimator.expected(askQuestion)];
      expect(kinds[0]).toEqual(kinds[1]);
      expect(figures[0]).toEqual(figures[1]);
      expect(figures[0]).not.toBeNull();
    });
  }

  it("a dig whose picks are sent without paths runs one path per pick, as the room read plans it", () => {
    const asked = askQuestionOf({ name: "", dig: { picks: 3, sentPaths: null, level: 1 } });
    expect(expectedQuestionOf(asked, asked.settingsClass.shape!.paths!)).toMatchObject({ paths: 3, pathsSource: "DIG_PICKS" });
    const none = askQuestionOf({ name: "", dig: { picks: 0, sentPaths: null, level: 1 } });
    expect(expectedQuestionOf(none, none.settingsClass.shape!.paths!)).toMatchObject({ paths: 1, pathsSource: "RUN_BUILT" });
  });
});
