import { PLAN_TIER_ROSTERS } from "@debateai/contract";
import {
  ownExamplesMicrosOf, plannedCallsOfPathDebate, type CostEstimator, type ExpectedCostEstimator, type ExpectedFigure, type ExpectedReadyEstimator, type ExpectedRunKind,
  type PlannedCall, type PlannedDebate, type ReadyMinutesFigure
} from "@debateai/budget";
import {
  PREVIEW_V2_FINAL_SEATS, previewModelRow, previewModelRowForRef, previewPlanTierRosters, type PreviewProviderTestConfig
} from "@debateai/providers";
import {
  engineSettingsOf, pathRunInvestigations, policyWritesEndGame, resolveDebateShapeV2, webSitesOf, type DebateShapePolicy, type EngineVersionPolicy, type WebSites
} from "@debateai/register";
import type { ExpectedQuestion, ExpectedRoomEstimator } from "./ask-room.js";

/**
 * A SETTINGS VERSION'S EXPECTED FIGURE for the room (packages/budget/src/expected-estimate.ts holds the figure's rule). The version
 * knows what the room's question does not: the plan's panel (its roster's AIs and makers), the debate shape row that sizes a path
 * debate, and engine 2's judges and look-ups. From those it works out the question's kind and its planned calls, the same way for a
 * room read and for the ask, and asks the estimator.
 *
 * A question that is not a path debate on this version (no shape row in force, or a panel of one maker: today's single position) gets no
 * expected figure (null), and the room keeps today's figures for it. The one exception: a debate's start that asks for a thing, on a
 * version that writes end games, is a path debate on one company's AIs too, and has its figure.
 */
export function expectedRoomEstimatorOf(input: Readonly<{
  estimator: ExpectedCostEstimator;
  /** Finding 22 (design C): how long a debate of the question's kind usually takes until its answer is ready; absent: never said. */
  ready?: ExpectedReadyEstimator | null;
  shapePolicy: DebateShapePolicy | null;
  /** The version's engine row in force (the loader refuses a version without it). */
  enginePolicy: EngineVersionPolicy;
  /** The version's composed preview configuration (its rosters); undefined off the preview: the code's plan rosters. */
  previewConfig: PreviewProviderTestConfig | undefined;
  /** The version's web prices (`pathsWebPartMicros`), for what reading a path's own examples costs; absent: never counted. */
  webPart?: Pick<CostEstimator, "pathsWebPartMicros"> | null;
}>): ExpectedRoomEstimator {
  const rosters = previewPlanTierRosters(input.previewConfig, PLAN_TIER_ROSTERS);
  return Object.freeze({
    async expected(question: ExpectedQuestion): Promise<ExpectedFigure | null> {
      const plan = expectedPlanOf({ question, shapePolicy: input.shapePolicy, enginePolicy: input.enginePolicy,
        panelModels: rosters[question.settingsClass.planTier] });
      if (plan === null) return null;
      const ownExamplesMicros = expectedWebSitesOf(question, input.shapePolicy)?.ownExamples !== true ? 0
        : ownExamplesMicrosOf(input.webPart, { depth: question.web!, paths: question.paths, origin: question.origin },
          { depth: question.settingsClass.depth, shape: question.settingsClass.shape });
      return input.estimator.expectedCost({ kind: expectedKindOf(question), plan, ...(ownExamplesMicros === 0 ? {} : { ownExamplesMicros }) });
    },
    ...(input.ready === undefined || input.ready === null ? {} : {
      ready: (question: ExpectedQuestion): Promise<ReadyMinutesFigure | null> => input.ready!.readyMinutes(expectedKindOf(question))
    })
  });
}

/** The question's kind, as the expected figure and the ready minutes both measure it. */
function expectedKindOf(question: ExpectedQuestion): ExpectedRunKind {
  const settings = question.settingsClass;
  return Object.freeze({ planTier: settings.planTier, panel: settings.shape.plan, depth: settings.depth,
    depthMode: settings.shape.depthMode, scrutiny: settings.shape.scrutiny, answerLength: settings.shape.answerLength,
    web: question.web !== null, origin: question.origin, paths: question.paths });
}

/** The maker an AI belongs to, as the reviewed rows name it (the AI itself when no row names it). */
function makerOf(model: string): string {
  return previewModelRow(model)?.maker ?? model;
}

/**
 * The AI a charge's provider ref stands for, as the plan names the panel's AIs (a roster's model ids): the reviewed row's model, else
 * the ref itself. The call table is read with it, so a panel AI's own calls price its own planned calls.
 */
export function expectedModelOfProviderRef(providerRef: string): string {
  return previewModelRowForRef(providerRef)?.model ?? providerRef;
}

/**
 * The end game's attackers (`resolved`: how many admission resolves, the receipt's `end_game_attackers`) and the AIs they are of, by the
 * seat rules (apps/runner/src/end-game-seats.ts). Several companies: the panel's AIs of companies other than the writer's (the fixed
 * final writer; not on this panel: every company's, since any may write). One company: its own AIs, each model at most once.
 */
function endGameOf(resolved: number, panelModels: readonly string[], oneCompany: boolean): NonNullable<PlannedDebate["endGame"]> {
  const models = [...new Set(panelModels)];
  if (oneCompany) return Object.freeze({ attackers: Math.min(resolved, models.length), attackerModels: models });
  const { writer } = PREVIEW_V2_FINAL_SEATS;
  const attackerModels = models.includes(writer) ? models.filter((model) => makerOf(model) !== makerOf(writer)) : models;
  return Object.freeze({ attackers: resolved, attackerModels });
}

/**
 * The question's web part on this version, or null without one: the receipt's own counts (`webSitesOf`, a pack per path, from a start or a dig).
 * The end game, stage 2, Task 28b: on a version that writes end games, a debate that asks for a thing and a dig of one that has its answer
 * read their paths' own examples, by the same two facts as the run's mark (start-paths-at-ask.ts `ownExamplesAskContractMember`).
 */
export function expectedWebSitesOf(question: ExpectedQuestion, shapePolicy: DebateShapePolicy | null): WebSites | null {
  if (question.web === null) return null;
  const own = policyWritesEndGame(shapePolicy) && (question.origin === "START" ? question.result === true : question.rootResult === true);
  return webSitesOf({ kind: "PATHS", depth: question.web, paths: question.paths, origin: question.origin, ...(own ? { ownExamples: true as const } : {}) });
}

/**
 * The question's planned calls on this version, or null where it is not a path debate (no shape row, one maker on the plan's panel
 * for a question that asks for no thing, or sizes the row refuses for it). Its sizes are admission's (`resolveDebateShapeV2` for the
 * panel's makers), its web part the receipt's (`expectedWebSitesOf`), engine 2's judges and look-ups the
 * row's for those makers. The end game (stage 1): a start that asks for a thing (`question.result`) plans the calls that give it, its
 * attackers among them (`endGameOf`); a dig of a debate that has one (`question.rootResult`) plans the calls that write it
 * again. Such a dig works for the end game itself (`digEndGame`) only where the version writes end games, as its ask decides it
 * (start-paths-at-ask.ts `digAskContractMember`): its path's text may then be sent back once. Stage 2, Task 35a: a start with an end game
 * leaves out the extra rounds it holds back, unless one model alone takes part (start-paths-at-ask.ts `heldRoundsAskContractMember`). Where the
 * version writes end games, one without an end game is told that the others hold them (`answersHoldRounds`): finished ones may have cost less.
 */
export function expectedPlanOf(input: Readonly<{
  question: ExpectedQuestion;
  shapePolicy: DebateShapePolicy | null;
  enginePolicy: EngineVersionPolicy;
  panelModels: readonly string[];
}>): readonly PlannedCall[] | null {
  const { question } = input;
  const settings = question.settingsClass;
  const makers = new Set(input.panelModels.map(makerOf)).size;
  const thing = question.result === true && question.origin === "START";
  const oneCompany = makers === 1;
  if (input.shapePolicy === null || makers < 1 || (oneCompany && !(thing && policyWritesEndGame(input.shapePolicy)))) return null;
  let shape;
  try {
    shape = resolveDebateShapeV2(input.shapePolicy, settings.shape.plan, { depthMode: settings.shape.depthMode, scrutiny: settings.shape.scrutiny,
      answerLength: settings.shape.answerLength, paths: question.paths, pathsSource: question.pathsSource, result: thing }, makers, oneCompany);
  } catch {
    return null;
  }
  const engine = engineSettingsOf(input.enginePolicy, { makers, mapOpening: false });
  const web = expectedWebSitesOf(question, input.shapePolicy);
  return plannedCallsOfPathDebate({
    shape, depth: settings.depth, panelModels: input.panelModels,
    comparingJudges: engine.sites.comparingJudges,
    // A paid path debate looks up at least one point a path; Free keeps the row's cap.
    investigations: settings.shape.plan === "free" ? engine.sites.investigations
      : pathRunInvestigations(engine.sites.investigations, question.paths),
    web, origin: question.origin, digLevel: question.digLevel,
    ...(shape.endGameAttackers === undefined ? {} : { endGame: endGameOf(shape.endGameAttackers, input.panelModels, oneCompany),
      // Stage 2, Task 35a: the run holds half of its extra rounds by the same rule (`heldRoundsAskContractMember`): never with one model alone.
      ...(new Set(input.panelModels).size > 1 ? {} : { arguesEveryRound: true as const }) }),
    ...(policyWritesEndGame(input.shapePolicy) ? { answersHoldRounds: true as const } : {}),
    ...(question.origin === "DIG" && question.rootResult === true ? { endGameUpdate: true as const } : {}),
    ...(question.origin === "DIG" && question.rootResult === true && policyWritesEndGame(input.shapePolicy) ? { digEndGame: true as const } : {})
  });
}
