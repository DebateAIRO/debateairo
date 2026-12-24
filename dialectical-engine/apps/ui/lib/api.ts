import {
  type Answer,
  type ArgumentLanguage,
  type ContractClient,
  type RunProjection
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
import { readAnswerMapView, type AnswerMapViewRead } from "./v3/mapView.js";
import { API_BASE, contractClient, isNotFound, readBrowserCsrfCookie, requireToken } from "./contractClient.js";
import { pageFetch } from "./pageAccount.js";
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
  const response = await pageFetch(`${API_BASE}${path}`, {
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

/*
 * Starting a debate (createDebate and the ask's own outcomes) lives in lib/askApi.ts, so the pages a person asks on can
 * start one without this file's older debate functions. Everything there is exported from here too.
 */
export * from "./askApi.js";
