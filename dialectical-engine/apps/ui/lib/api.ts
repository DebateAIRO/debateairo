import {
  AskParentSchema,
  AskRequestSchema,
  PublicDigParentSchema,
  SavedQuestionIdSchema,
  StartCheckSchema,
  StartPathsSchema,
  ContractHttpError,
  DepthParamsSchema,
  PLAN_TIERS,
  type Answer,
  type ArgumentLanguage,
  type AskParent,
  type PublicDigParent,
  type PurposeLines,
  type AskRequest,
  type ContractClient,
  type DepthParams,
  type QuestionLanguageChoice,
  type RunProjection,
  type SiteLanguage,
  type StartCheck,
  type StartPaths
} from "@debateai/contract";
import type {
  DebateAdaptiveDepthApprovalRequest,
  DebateAdaptiveDepthApprovalResponse,
  DebateAdaptiveDepthDryRunResponse,
  DebateDetail,
  DebateScoringResponse,
  Generation,
  ScoringFeedbackResponse,
  ScoringFeedbackVote,
  WorkerStatus
} from "./types.js";
import { readAnswerFloor, type AnswerFloorRead } from "./v3/floorAnswer.js";
import { QuestionLanguageChoiceNeededError } from "./v3/requestFailure.js";
import { readAnswerMapView, type AnswerMapViewRead } from "./v3/mapView.js";
import { API_BASE, contractClient, COOKIE_SESSION_MARKER, isNotFound, readBrowserCsrfCookie } from "./contractClient.js";
import { isModelStrength } from "./modelStrength.js";
import {
  adaptiveDepthUnavailable,
  debateDetailFromAnswer,
  debateDetailFromRunProjection,
  scoringUnavailable,
  settingsViewFromDeployment,
  workersFromDeployment,
  type SettingsView
} from "./v3/adapter.js";
import composeEnglish from "../messages/en/compose.json" with { type: "json" };
import type { MessageCatalog } from "./i18n/translate.js";

/*
 * The contract client itself, the session-cookie reads and the fetch wrappers live in lib/contractClient.ts, so a part
 * that is on every page can read the client without this file's older debate functions. Everything there is exported
 * from here too.
 */
export * from "./contractClient.js";

function requireToken(token?: string | null): string {
  const resolved = token ?? COOKIE_SESSION_MARKER;
  if (resolved === null || resolved.length === 0) {
    throw new ContractHttpError("SESSION_REQUIRED", 401, "Every V3 read is asker-scoped; sign in first.");
  }
  return resolved;
}

/**
 * `questionLanguage` is the language the run read recorded for the question
 * (spec 2026-09-26 §14.3), on every kind of bundle: the page's "starting"
 * render did no server read, so this is where the page learns it. Null when
 * the run records none, or when the id was an answer id and no run was read.
 * `floorRead` is a served answer's floor (spec §14.4.4, Task M6), read beside
 * the answer: a components-only answer's record, and nothing for any other.
 */
export type DebateBundle =
  | { kind: "served"; answer: Answer; detail: DebateDetail; run: null; questionLanguage: ArgumentLanguage | null; floorRead: AnswerFloorRead; mapViewRead?: AnswerMapViewRead }
  | { kind: "loading"; answer: null; detail: DebateDetail; run: RunProjection; questionLanguage: ArgumentLanguage | null }
  | { kind: "failed"; answer: null; detail: DebateDetail; run: RunProjection; questionLanguage: ArgumentLanguage | null };

export type DebateBundleReadOptions = Readonly<{
  /** A terminal stream event says an answer may already exist even if the run projection lags. */
  answerExpected?: boolean;
  /** A served answer already rendered by SSR is authoritative over a lagging projection. */
  currentAnswer?: Answer | null;
  /** The reader's `compose` catalogue: the projected detail's labels follow the interface locale. */
  catalog?: MessageCatalog;
  /** The reader's locale, for the projection's plural forms. */
  locale?: string;
}>;

async function servedDebateBundle(
  answer: Answer,
  catalog: MessageCatalog,
  run: RunProjection | null,
  client: Pick<ContractClient, "readAnswerDisclosure" | "readAnswerMapView">
): Promise<DebateBundle> {
  // The floor and the map view (debate shape P2c) both need only the answer: one round trip.
  const [floorRead, mapViewRead] = await Promise.all([readAnswerFloor(client, answer), readAnswerMapView(client, answer)]);
  return {
    kind: "served",
    answer,
    detail: debateDetailFromAnswer(answer, catalog),
    run: null,
    questionLanguage: run?.argument_language ?? null,
    floorRead,
    mapViewRead
  };
}

/**
 * Reads the run projection first so an ask redirect does not poll two
 * deliberately absent answer resources while generation is in flight.
 * Answer ids remain supported through one run miss followed by readAnswer.
 */
export async function getDebateBundle(
  id: string,
  token: string,
  client: ContractClient = contractClient,
  options: DebateBundleReadOptions = {}
): Promise<DebateBundle> {
  const catalog = options.catalog ?? composeEnglish;
  let run: RunProjection | null = null;
  try {
    run = await client.readRun(id);
  } catch (failure) {
    if (!isNotFound(failure)) throw failure;
  }
  if (run !== null) {
    if (run.synthesis_check === "CHECKING") {
      return { kind: "loading", answer: null, detail: debateDetailFromRunProjection(run, catalog, options.locale),
        run, questionLanguage: run.argument_language ?? null };
    }
    // A terminal stream signal may arrive before the run projection catches up.
    // Background polls pass answerExpected=false; an explicit CHECKING projection
    // is held above even when a terminal signal has arrived.
    if (run.state === "SETTLED" || options.answerExpected) {
      try {
        return await servedDebateBundle(await client.readRunAnswer(id), catalog, run, client);
      } catch (failure) {
        // The projection and answer are committed by separate bounded writes.
        // Treat a momentary answer miss as finalizing, never as a user error.
        if (!isNotFound(failure)) throw failure;
        if (options.currentAnswer) return await servedDebateBundle(options.currentAnswer, catalog, run, client);
      }
    }
    if (options.currentAnswer) return await servedDebateBundle(options.currentAnswer, catalog, run, client);
    const questionLanguage = run.argument_language ?? null;
    if (run.state === "FAILED") {
      return { kind: "failed", answer: null, detail: debateDetailFromRunProjection(run, catalog, options.locale), run, questionLanguage };
    }
    return { kind: "loading", answer: null, detail: debateDetailFromRunProjection(run, catalog, options.locale), run, questionLanguage };
  }
  return await servedDebateBundle(await client.readAnswer(id), catalog, null, client);
}

export async function getDebate(
  id: string,
  client: ContractClient = contractClient,
  catalog: MessageCatalog = composeEnglish
): Promise<DebateDetail> {
  const bundle = await getDebateBundle(id, requireToken(), client, { catalog });
  return bundle.detail;
}

/**
 * DR-115 typed absence: V3 has no per-node scoring resource. The V2 scoring
 * surfaces receive their own "unavailable" state with an honest reason —
 * never a fabricated score payload, never a masked network call.
 */
export function getDebateScoring(
  id: string,
  catalog: MessageCatalog = composeEnglish
): Promise<DebateScoringResponse> {
  return Promise.resolve(scoringUnavailable(id, catalog));
}

export function getDebateAdaptiveDepthDryRun(
  id: string,
  catalog: MessageCatalog = composeEnglish
): Promise<DebateAdaptiveDepthDryRunResponse> {
  return Promise.resolve(adaptiveDepthUnavailable(id, catalog));
}

export function approveDebateAdaptiveDepthExpansion(
  _id: string,
  _payload: DebateAdaptiveDepthApprovalRequest,
  _token: string
): Promise<DebateAdaptiveDepthApprovalResponse> {
  return Promise.reject(new Error("V3_HAS_NO_ADAPTIVE_DEPTH_APPROVALS: V3 exposes no adaptive-depth approval resource."));
}

export function submitScoringFeedback(
  _debateId: string,
  _nodeId: string,
  _vote: ScoringFeedbackVote,
  _token: string
): Promise<ScoringFeedbackResponse> {
  return Promise.reject(new Error("V3_HAS_NO_SCORING_FEEDBACK: V3 exposes no scoring-feedback resource."));
}

export function regenerateNode(_nodeId: string, _token: string, _modelId?: string): Promise<{ job_id: string }> {
  return Promise.reject(new Error("V3_HAS_NO_NODE_REGENERATION: V3 exposes no node-regeneration resource."));
}

export function nodeGenerations(_nodeId: string, _token: string): Promise<Generation[]> {
  return Promise.reject(new Error("V3_HAS_NO_GENERATION_HISTORY: V3 exposes no generation-history resource."));
}

export async function backendStatus(
  token?: string | null,
  client: ContractClient = contractClient
): Promise<WorkerStatus[]> {
  requireToken(token);
  const deployment = await client.readDeployment();
  return workersFromDeployment(deployment);
}

export async function getSettingsView(
  token: string,
  client: ContractClient = contractClient
): Promise<SettingsView> {
  requireToken(token);
  return settingsViewFromDeployment(await client.readDeployment());
}

export interface EvaluatorDevMenuView {
  readonly catalog: {
    readonly state: "AVAILABLE" | "UNAVAILABLE";
    readonly probeId: string | null;
    readonly failureCode: string | null;
    readonly models: readonly { readonly modelId: string }[];
  };
  readonly selectedConsumer: {
    readonly consumerSelectionId: string;
    readonly modelId: string;
    readonly selectedAt: string;
  } | null;
  readonly dispatchBinding: {
    readonly state: "UNBOUND";
    readonly reason: "ROW_ABSENT" | "ROW_INVALID" | "EXPLICIT_UNBOUND";
    readonly registerVersion: number;
    readonly sourceRef: string | null;
  };
  readonly harvestedRows: number;
  readonly domains: readonly {
    readonly domainId: string;
    readonly canonicalName: string;
    readonly origin: "STARTER" | "GROWN";
    readonly provenanceRef: string;
    readonly admittedAt: string;
  }[];
  readonly profiles: readonly {
    readonly provider: string;
    readonly modelId: string;
    readonly modelVersion: string;
    readonly domainId: string | null;
    readonly domainName: string | null;
    readonly step: "AUTHORING" | "JUDGING" | "REVIEWING";
    readonly metric: string;
    readonly value: number | null;
    readonly n: number;
    readonly intervalLower: number | null;
    readonly intervalUpper: number | null;
    readonly derivationVersion: number;
    readonly rank: number | null;
  }[];
  readonly parkedRuns: readonly {
    readonly runId: string;
    readonly consecutiveFailures: number;
    readonly receipts: readonly {
      readonly state: "FAILED";
      readonly reason: string;
      readonly attemptId: string;
      readonly atSequence: number;
    }[];
  }[];
}

async function evaluatorDevMenuRequest<T>(path: string, token: string, init?: RequestInit): Promise<T> {
  const csrfToken = readBrowserCsrfCookie("__Host-debateai-csrf");
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    cache: "no-store",
    headers: {
      "content-type": "application/json",
      ...(csrfToken === null ? {} : { "x-csrf-token": csrfToken }),
      ...init?.headers
    }
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: unknown; message?: unknown } | null;
    const code = typeof body?.error === "string" ? body.error : "EVALUATOR_DEV_MENU_REQUEST_FAILED";
    const message = typeof body?.message === "string" ? body.message : `Evaluator dev menu request failed (${response.status})`;
    throw new Error(`${code}: ${message}`);
  }
  return await response.json() as T;
}

export function getEvaluatorDevMenu(token: string): Promise<EvaluatorDevMenuView> {
  return evaluatorDevMenuRequest("/v1/dev/evaluator", token);
}

export async function selectEvaluatorConsumerModel(token: string, modelId: string): Promise<void> {
  await evaluatorDevMenuRequest("/v1/dev/evaluator/consumer-selection", token, {
    method: "POST",
    body: JSON.stringify({ model_id: modelId })
  });
}

export function saveSettings(): Promise<never> {
  return Promise.reject(new Error("V3_HAS_NO_SETTINGS_WRITE: deployment configuration is register-governed, not UI-writable."));
}

type AskConfig = Record<string, unknown>;

function requiredString(config: AskConfig, key: string): string {
  const value = config[key];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`ASK_FIELD_REQUIRED: ${key} must be supplied explicitly; the UI invents no ask values.`);
  }
  return value.trim();
}

function requiredInteger(config: AskConfig, key: string, minimum: number): number {
  const value = config[key];
  if (typeof value !== "number" || !Number.isInteger(value) || value < minimum) {
    throw new Error(`ASK_FIELD_REQUIRED: ${key} must be an explicit whole number; the UI invents no ask values.`);
  }
  return value;
}

function optionalLines(config: AskConfig, key: string): string[] {
  const value = config[key];
  if (value === undefined || value === null) return [];
  if (Array.isArray(value) && value.every((line): line is string => typeof line === "string")) {
    return value.filter((line) => line.trim().length > 0);
  }
  throw new Error(`ASK_FIELD_REQUIRED: ${key} must be a list of lines when supplied.`);
}

const RISK_TIERS = new Set(["casual", "standard", "high-stakes"]);
const BUDGET_TIERS = new Set(["low", "medium", "high"]);
const PLAN_TIERS_SET: ReadonlySet<string> = new Set(PLAN_TIERS);

/**
 * Side-by-side spec §13 (Task S12): the settings version the page's room read named, sent back so the API can ask the
 * person to choose again if the version changed under the page. Absent sends nothing (an older page's ask).
 */
function optionalSettingsVersion(config: AskConfig): AskRequest["settings_version"] {
  const value = config.settings_version;
  if (value === undefined || value === null) return undefined;
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return value;
  throw new Error("ASK_FIELD_REQUIRED: settings_version must be a positive whole number when supplied.");
}

/** A21: optional — absent means the deployment's default strength; anything else must be a known strength. */
function optionalModelStrength(config: AskConfig): AskRequest["model_strength"] {
  const value = config.model_strength;
  if (value === undefined || value === null) return undefined;
  if (isModelStrength(value)) return value;
  throw new Error("ASK_FIELD_REQUIRED: model_strength must be ECONOMY, BALANCED or BEST when supplied.");
}

/**
 * Debate shape P2c (spec 2026-10-12 §3.2): depth mode, scrutiny and answer length (and V4's reading level) ride beside
 * the depth in `depth_params`, each only when the page chose it. A missing one means the API's
 * default, so older callers keep working. The contract's own field schema decides what is
 * valid, so the page never restates the choices.
 */
function optionalDepthChoice<K extends "depthMode" | "scrutiny" | "answerLength" | "readingLevel">(
  config: AskConfig,
  configKey: "depth_mode" | "scrutiny" | "answer_length" | "reading_level",
  key: K
): Partial<Pick<DepthParams, K>> {
  const value = config[configKey];
  if (value === undefined || value === null) return {};
  const parsed = DepthParamsSchema.shape[key].safeParse(value);
  if (!parsed.success || parsed.data === undefined) {
    throw new Error(`ASK_FIELD_REQUIRED: ${configKey} must be one of the offered choices when supplied.`);
  }
  return { [key]: parsed.data } as Partial<Pick<DepthParams, K>>;
}

/**
 * Question language (spec 2026-10-13): the server found a real mix and offers a one-language version
 * (`QuestionLanguageChoiceNeededError`), or refuses a stale answer to an offer with a 409
 * (`isQuestionLanguageCheckStale`). Both live in `./v3/requestFailure.ts` so a page can read them
 * without this module; they are re-exported here as the ask's own outcomes.
 */
export { isQuestionLanguageCheckStale, QuestionLanguageChoiceNeededError } from "./v3/requestFailure.js";
/** Side-by-side spec §13 (Task S12): the ask's 409 "the settings changed under the page" (`./v3/requestFailure.ts`). */
export { isAskSettingsChanged } from "./v3/requestFailure.js";

/**
 * Builds the V3 ask strictly from user-supplied fields (S14 precedent: every
 * contract value is explicit input — no hidden defaults, no invented
 * numbers). Missing or malformed fields fail loudly before any network call.
 */
export async function createDebate(
  topic: string,
  config: AskConfig,
  token: string,
  client: ContractClient = contractClient,
  /**
   * Question language (spec 2026-10-13): the page's language, and the person's answer to an offer
   * when there is one. Absent, the ask is today's ask, sent by today's call.
   */
  language?: Readonly<{ siteLanguage: SiteLanguage; choice?: QuestionLanguageChoice }>,
  /** Plan 2026-10-30 W3-4: a dig names the debate it digs, its places, mode and picks (AskParentSchema). */
  parent?: AskParent,
  /** Decision 5 of 31 Oct: the debate's place, time and purpose lines, structured, whatever the page's language. */
  purposeLines?: PurposeLines,
  /** Decision 13: a dig on someone's public debate instead of `parent`, and that this Free ask showed the notice. */
  publicLane?: Readonly<{ publicParent?: PublicDigParent; freePublicNotice?: true }>,
  /**
   * V4 start step, Task 68 (read-d2, choose-d2): Start's hand-over: the check of Next, the chosen paths and the carry-on box,
   * each only when present (none: today's ask, byte for byte). Each is parsed by its contract schema first, so a lane that
   * does not parse is refused before anything is sent.
   */
  startLane?: Readonly<{ startCheck?: StartCheck; startPaths?: StartPaths; carryOnToReport?: true; savedQuestionId?: string }>
): Promise<{ id: string; public_dig_not_joined?: boolean }> {
  const riskTier = requiredString(config, "risk_tier");
  if (!RISK_TIERS.has(riskTier)) throw new Error("ASK_FIELD_REQUIRED: risk_tier must be casual, standard, or high-stakes.");
  const planTier = requiredString(config, "plan_tier");
  if (!PLAN_TIERS_SET.has(planTier)) throw new Error("ASK_FIELD_REQUIRED: plan_tier must be free or premium.");
  const tierSource = requiredString(config, "tier_source");
  if (tierSource !== "ASKER" && tierSource !== "MACHINE_DEFAULT") {
    throw new Error("ASK_FIELD_REQUIRED: tier_source must identify an asker choice or machine default.");
  }
  const tierProvenanceRef = requiredString(config, "tier_provenance_ref");
  const budgetTier = requiredString(config, "composition_budget_tier");
  if (!BUDGET_TIERS.has(budgetTier)) throw new Error("ASK_FIELD_REQUIRED: composition_budget_tier must be low, medium, or high.");
  const asOf = new Date(requiredString(config, "as_of"));
  if (Number.isNaN(asOf.valueOf())) throw new Error("ASK_FIELD_REQUIRED: as_of must be an explicit date and time.");
  const modelStrength = optionalModelStrength(config);
  const settingsVersion = optionalSettingsVersion(config);
  const ask: AskRequest = {
    question_line: topic,
    plan_tier: planTier as AskRequest["plan_tier"],
    risk_tier: riskTier as AskRequest["risk_tier"],
    tier_source: tierSource,
    tier_provenance_ref: tierProvenanceRef,
    composition_budget_tier: budgetTier as AskRequest["composition_budget_tier"],
    depth_params: {
      depth: requiredInteger(config, "depth", 0),
      ...optionalDepthChoice(config, "depth_mode", "depthMode"),
      ...optionalDepthChoice(config, "scrutiny", "scrutiny"),
      ...optionalDepthChoice(config, "answer_length", "answerLength"),
      // V4 reading level (owner N6, 2026-10-29): the reader the final writers write for, beside the answer length.
      ...optionalDepthChoice(config, "reading_level", "readingLevel")
    },
    decision_scope: requiredString(config, "decision_scope"),
    as_of: asOf.toISOString(),
    steering_presets: optionalLines(config, "steering_presets"),
    steering_annotations: optionalLines(config, "steering_annotations"),
    ...(modelStrength === undefined ? {} : { model_strength: modelStrength }),
    ...(language === undefined ? {} : { site_language: language.siteLanguage }),
    ...(language?.choice === undefined ? {} : { question_language_choice: language.choice }),
    ...(purposeLines === undefined ? {} : { purpose_lines: purposeLines }),
    ...(settingsVersion === undefined ? {} : { settings_version: settingsVersion }),
    ...(parent === undefined ? {} : { parent: AskParentSchema.parse(parent) }),
    ...(publicLane?.publicParent === undefined ? {} : { public_parent: PublicDigParentSchema.parse(publicLane.publicParent) }),
    ...(publicLane?.freePublicNotice === true ? { free_public_notice: true as const } : {}),
    ...(startLane?.startCheck === undefined ? {} : { start_check: StartCheckSchema.parse(startLane.startCheck) }),
    ...(startLane?.startPaths === undefined ? {} : { start_paths: StartPathsSchema.parse(startLane.startPaths) }),
    ...(startLane?.carryOnToReport === undefined ? {} : { carry_on_to_report: AskRequestSchema.shape.carry_on_to_report.parse(startLane.carryOnToReport) }),
    // V4 start step, Task 76f (saved-questions spec §3.7): the question not started yet this ask starts from, last (absent: today's bytes).
    ...(startLane?.savedQuestionId === undefined ? {} : { saved_question_id: SavedQuestionIdSchema.parse(startLane.savedQuestionId) })
  };
  requireToken(token);
  if (language === undefined) {                                   // today's call, unchanged
    const accepted = await client.submitAsk(ask);
    return { id: accepted.run_ref, ...(accepted.public_dig_not_joined === true ? { public_dig_not_joined: true } : {}) };
  }
  const outcome = await client.submitAskOrLanguageChoice(ask);
  if (outcome.kind === "LANGUAGE_CHOICE_NEEDED") throw new QuestionLanguageChoiceNeededError(outcome.offer);
  return { id: outcome.accepted.run_ref, ...(outcome.accepted.public_dig_not_joined === true ? { public_dig_not_joined: true } : {}) };
}
