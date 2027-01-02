"use client";
import { fundingFailureMessage } from "@/lib/billing/fundingFailure";
import { focusIsLost } from "@/lib/focusGuard";

import { RESET_TIME_MARK, ResetSentence } from "@/components/billing/ResetSentence";
import debateChromeEnglish from "@/messages/en/debateChrome.json";
import debateDrawersEnglish from "@/messages/en/debateDrawers.json";
import miscEnglish from "@/messages/en/misc.json";
import publicEnglish from "@/messages/en/public.json";
import composeEnglish from "@/messages/en/compose.json";
import homeEnglish from "@/messages/en/home.json";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent, ReactNode } from "react";
import {
  COOKIE_SESSION_MARKER,
  contractClient,
  getDebateAdaptiveDepthDryRun,
  getDebateBundle,
  getDebateScoring,
  validateSession
} from "@/lib/api";
import {
  ContractHttpError,
  type Answer,
  type AnswerFloor,
  type AnswerStory,
  type DebateMapView,
  type ExecutionLedgerDigest,
  type Inspection,
  type InvestigationGap,
  type RunEvent
} from "@debateai/contract";
import {
  contractNodesById,
  liveDebateDetail,
  v3NodeScoreState,
  v3ScoreAbsenceOf,
  v3ScoringStatusLabel
} from "@/lib/v3/adapter";
import { buildAnswerExport, type AnswerExport } from "@/lib/v3/answerExport";
import { projectCanvasCensus } from "@/lib/v3/census";
import { classifyTokenUnlockFailure } from "@/lib/v3/tokenUnlock";
import { requestFailureMessage } from "@/lib/v3/requestFailure";
import { announceNewerVersion, newerVersionReasonOf } from "@/lib/v3/releaseWatch";
import { runFailureMessage } from "@/lib/v3/runFailure";
import {
  applyRunEvent,
  createLiveEventGate,
  createLiveRunState,
  liveTreeFromState,
  readRecordedEvents,
  refreshTriggeredBy,
  startLiveEventStream,
  type LiveRunState } from "@/lib/v3/liveEvents";
import { AnswerHonestyDrawer } from "@/components/AnswerHonestyDrawer";
import type {
  DebateAdaptiveDepthDryRunResponse,
  DebateDetail,
  DebateNode,
  DebateScoringResponse,
  LifecycleDecision,
  NodeScoringPayload,
  SingleShotResult
} from "@/lib/types";

import { DebateCanvas } from "@/components/DebateCanvas";
import { DebateThread } from "@/components/DebateThread";
import { DebateSplit } from "@/components/DebateSplit";
import { DebateMap } from "@/components/DebateMap";
import { SynthesisPanel } from "@/components/SynthesisPanel";
import { VerdictBanner } from "@/components/VerdictBanner";
import { QuestionLanguageOffer } from "@/components/QuestionLanguageOffer";
import { StoryPanel } from "@/components/StoryPanel";
import { toStoryView } from "@/lib/v3/storyView";
import { floorAnswerView, resolveFloor, type ResolvedFloor } from "@/lib/v3/floorAnswer";
import { reportSupportedForLocale } from "@/lib/report/reportLanguage";
import { useAnswerStory } from "@/lib/v3/useAnswerStory";
import { useStoryLocaleReady } from "@/lib/v3/useStoryLocaleReady";
import { DebateWorkspaceDrawer } from "@/components/DebateWorkspaceDrawer";
import { NodeDetailDrawer } from "@/components/NodeDetailDrawer";
import { ChallengePopover } from "@/components/ChallengePopover";
import { InvestigationDrawer } from "@/components/InvestigationDrawer";
import { GuideModal } from "@/components/GuideModal";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import type { LocaleCode } from "@/lib/i18n/locales";
import { localeDirection, questionLocale as questionLocaleOf } from "@/lib/i18n/questionLocale";
import { DebateTextLocaleProvider } from "@/components/debateTextLang";
import { t, tPlural, type MessageCatalog } from "@/lib/i18n/translate";
import { Toast } from "@/components/Toast";
import { AlsoRaisedPanel } from "@/components/AlsoRaisedList";
import { Beam, I, Says, Spot, State, cx, type IconName, type TileKind } from "@/components/ui/kit";
import { fellPositionsOf } from "@/lib/v4/trust";
import { PositionTitlesContext, type PositionTitles } from "@/components/PositionTitle";
import { positionTitlesFrom } from "@/lib/v3/mapView";
import type { DeleteEndings } from "@/lib/v4/deleteEndings";
import {
  PublicationControl,type PrivateDeletionStatus
} from "@/components/PublicationControl";
import { CheckRemovalNotice, useCrisisCountryHint } from "@/components/CheckRemovalNotice";
import { computeLean, renderStateOf } from "@/lib/debatePresentation";
import type { PopoverState } from "@/lib/scrutiny";
import { isComplete, statusLabel } from "@/lib/format";
import {
  formatScoringVisibilityState,
  indexScoringResponse
} from "@/lib/scoringResponse";
import type {
  ScoringVisibilityState
} from "@/lib/scoringResponse";
import { useDialogSurface } from "@/components/dialogSurface";
import { useSelectionChallenge } from "@/lib/useSelectionChallenge";

export function debateAfterRunTerminalFailure(debate: DebateDetail, reason: string): DebateDetail {
  return {
    ...debate,
    status: "failed",
    run_state: "FAILED",
    completion: { state: "failed", reasonCode: reason, humanReason: null }
  };
}

/**
 * The live stream carries no question text, so a tree built from it has an empty root claim.
 * The question line the page already read stays the topic and the root claim; without it the
 * h1, the tab title and the root card went blank until the run settled.
 */
export function withKnownTopic(debate: DebateDetail, topic: string | undefined): DebateDetail {
  if (debate.topic !== "" || !topic) return debate;
  return { ...debate, topic, tree: debate.tree === null ? null : { ...debate.tree, claim: topic } };
}

type SynthesisDraft = {
  model_id?: string;
  worker_id?: string;
  raw: string;
};

type StateUpdate<T> = T | ((current: T) => T);

export type DebatePageRunEventConsumerInput = {
  runRef: string;
  readLive: () => LiveRunState;
  writeLive: (next: LiveRunState) => void;
  hasAnswer: () => boolean;
  updateDebate: (update: (current: DebateDetail | null) => DebateDetail | null) => void;
  updateSynthesisDraft: (update: StateUpdate<SynthesisDraft | null>) => void;
  writeError: (next: string | null) => void;
  refresh: (answerExpected?: boolean) => void | Promise<void>;
  catalog?: MessageCatalog;
  /** The reader's `compose` catalogue: labels on the live tree (e.g. a shared crux). */
  composeCatalog?: MessageCatalog;
};

/** The single event-consumption seam used by the live stream and render tests. */
export function createDebatePageRunEventConsumer(input: DebatePageRunEventConsumerInput): (event: RunEvent) => void {
  // Parallel calls: several steps can fail and retry at the same time, and the page has ONE
  // error banner. These are the steps whose failure is on it and that have not retried yet;
  // a retry clears the banner only once none is left, never for another step's retry.
  const failedNodes = new Set<string>();
  const nodeOf = (event: RunEvent): string => {
    const node = event.subject_ref ?? event.payload.node_ref;
    return typeof node === "string" ? node : "";
  };
  return (event) => {
    const next = applyRunEvent(input.readLive(), event);
    input.writeLive(next);
    if (!input.hasAnswer()) {
      const tree = liveTreeFromState(next, input.runRef, "", input.composeCatalog ?? composeEnglish);
      if (tree) input.updateDebate((current) => input.hasAnswer()
        ? current
        : withKnownTopic(
          { ...liveDebateDetail(input.runRef, tree), run_state: current?.run_state === "FAILED" ? "FAILED" : "RUNNING" },
          current?.topic
        ));
    }
    if (event.event_type === "serve.composition_started") {
      input.updateSynthesisDraft({ raw: "" });
    } else if (event.event_type === "serve.composition_delta") {
      input.updateSynthesisDraft((current) => ({
        model_id: current?.model_id,
        worker_id: current?.worker_id,
        raw: next.compositionText
      }));
    } else if (event.event_type === "node.failed") {
      failedNodes.add(nodeOf(event));
      input.writeError(t(input.catalog ?? debateChromeEnglish, "debateChrome.error.claimGenerationFailed"));
    } else if (event.event_type === "node.retrying") {
      if (failedNodes.delete(nodeOf(event)) && failedNodes.size === 0) input.writeError(null);
    } else if (event.event_type === "run.terminal") {
      // The run's own final sentence owns the banner now: no late retry may clear it.
      failedNodes.clear();
      if (next.terminalFailure !== null) {
        input.updateDebate((current) => current === null
          ? current
          : debateAfterRunTerminalFailure(current, next.terminalFailure!));
      }
      input.writeError(next.terminalFailure === null
        ? null
        : runFailureMessage(next.terminalFailure, input.catalog ?? debateChromeEnglish));
    }
    if (refreshTriggeredBy(event.event_type)) void input.refresh(event.event_type === "run.terminal");
  };
}

type StreamState = {
  /** "offline": stopped for good, this page cannot read the stream (lib/v3/liveEvents.ts LiveStreamStatus). */
  status: "connecting" | "live" | "reconnecting" | "offline";
  retryInMs?: number;
};

export type ScoringAsyncState =
  | { status: "idle"; data: null; error: null }
  | { status: "loading"; data: DebateScoringResponse | null; error: null }
  | { status: "loaded"; data: DebateScoringResponse; error: null }
  | { status: "unavailable"; data: DebateScoringResponse; error: null }
  | { status: "error"; data: DebateScoringResponse | null; error: string };

type ScoringRefreshState =
  | { status: "idle"; jobId: null; error: null }
  | { status: "starting"; jobId: string | null; error: null }
  | { status: "error"; jobId: string | null; error: string };

type AdaptiveDepthDryRunAsyncState =
  | { status: "idle"; data: null; error: null }
  | { status: "loading"; data: DebateAdaptiveDepthDryRunResponse | null; error: null }
  | { status: "loaded"; data: DebateAdaptiveDepthDryRunResponse; error: null }
  | { status: "unavailable"; data: DebateAdaptiveDepthDryRunResponse | null; error: string | null }
  | { status: "error"; data: DebateAdaptiveDepthDryRunResponse | null; error: string };

// The run-events tail's own poll (1.5 s); forty reads cover a minute after run.terminal.
const POST_TERMINAL_READ_MS = 1_500;
/** A page that holds no debate yet and cannot read the answer: the new version normally comes well within this; then it says so. */
const UNREADABLE_SAID_MS = 5_000;
const POST_TERMINAL_READS = 40;

const SCORE_AWARE_FILTERS = [
  { id: "all", key: "debateChrome.filter.all" },
  { id: "issues", key: "debateChrome.filter.issues" },
  { id: "weak_uncertain", key: "debateChrome.filter.weakUncertain" },
  { id: "decisive", key: "debateChrome.filter.decisive" },
  { id: "unavailable", key: "debateChrome.filter.unavailable" }
] as const;

type ScoreAwareFilter = (typeof SCORE_AWARE_FILTERS)[number]["id"];

/**
 * "overview" is the published verdict-first summary and exists only in public
 * mode. V's ruling of 2026-09-20: a visitor lands on the conclusion and the
 * argument tree is one click away, so the overview is its own view rather than
 * something that replaces Tree.
 */
type DebateView = "overview" | "thread" | "split" | "tree" | "map";

function decodeJsonSnippet(value: string): string {
  try {
    return JSON.parse(`"${value}"`) as string;
  } catch {
    return value.replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  }
}

function partialJsonField(raw: string, key: string): string {
  const keyIndex = raw.indexOf(`"${key}"`);
  if (keyIndex < 0) return "";
  const colonIndex = raw.indexOf(":", keyIndex);
  if (colonIndex < 0) return "";
  const quoteIndex = raw.indexOf('"', colonIndex);
  if (quoteIndex < 0) return "";
  let escaped = false;
  let value = "";
  for (let index = quoteIndex + 1; index < raw.length; index += 1) {
    const char = raw[index];
    if (escaped) {
      value += `\\${char}`;
      escaped = false;
      continue;
    }
    if (char === "\\") {
      escaped = true;
      continue;
    }
    if (char === '"') return decodeJsonSnippet(value);
    value += char;
  }
  return decodeJsonSnippet(value);
}

function activeSynthesisDraft(debate: DebateDetail | null): SynthesisDraft | null {
  if (!debate?.active_synthesis || debate.synthesis) return null;
  return {
    model_id: debate.active_synthesis.model_id,
    worker_id: debate.active_synthesis.worker_id,
    raw: debate.active_synthesis.raw || ""
  };
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

function isSingleShotResult(value: unknown): value is SingleShotResult {
  if (!value || typeof value !== "object") return false;
  const result = value as Partial<SingleShotResult>;
  return (
    Array.isArray(result.pros) &&
    result.pros.every((item) => typeof item === "string") &&
    Array.isArray(result.cons) &&
    result.cons.every((item) => typeof item === "string") &&
    typeof result.strongest_pro === "string" &&
    typeof result.strongest_con === "string" &&
    Boolean(result.global_winner) &&
    typeof result.global_winner === "object" &&
    ["pro", "con", "balanced"].includes((result.global_winner as { side?: string }).side || "") &&
    typeof (result.global_winner as { reason?: unknown }).reason === "string" &&
    typeof result.final_text === "string" &&
    typeof result.model_id === "string" &&
    typeof result.tokens_in === "number" &&
    typeof result.tokens_out === "number" &&
    typeof result.created_at === "string"
  );
}

function findNode(root: DebateNode | null, id: string | null): DebateNode | null {
  if (!root || !id) return null;
  if (root.id === id) return root;
  for (const child of root.children || []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

/**
 * The control that stands for `nodeId` in whichever view is showing: its Details button in Tree
 * or Thread, else the first control on its Tree card. The argument drawer returns focus here when
 * the button that opened it has left the page — "Open target" switches the view under the drawer.
 */
function nodeFocusTarget(nodeId: string): HTMLElement | null {
  const details = document.getElementById(`canvas-details-${nodeId}`) ?? document.getElementById(`thread-details-${nodeId}`);
  if (details !== null) return details;
  const card = document.querySelector(`[data-node-id="${nodeId.replace(/["\\]/g, "\\$&")}"]`);
  return card?.querySelector<HTMLElement>("button:not([disabled]), a[href]") ?? null;
}

function hasHighPriorityScoringIssue(scoring: NodeScoringPayload): boolean {
  const highImpact = scoring.scores.impact >= 0.7;
  return (
    scoring.fatal_flags.some((flag) => flag.description.trim().length > 0) ||
    scoring.holes.some(
      (hole) => (hole.severity === "high" || highImpact) && hole.description.trim().length > 0
    )
  );
}

function matchesScoreAwareFilter(scoring: NodeScoringPayload, filter: ScoreAwareFilter): boolean {
  if (filter === "all") return true;
  if (filter === "issues") return hasHighPriorityScoringIssue(scoring);
  if (filter === "weak_uncertain") {
    return scoring.scores.strength <= 0.45 || scoring.scores.uncertainty >= 0.65;
  }
  if (filter === "decisive") {
    return scoring.scores.impact >= 0.7 && scoring.scores.uncertainty <= 0.45;
  }
  if (filter === "unavailable") return false;
  return true;
}







function adaptiveDepthDryRunStateFromPayload(
  payload: DebateAdaptiveDepthDryRunResponse,
  catalog: MessageCatalog = debateChromeEnglish
): AdaptiveDepthDryRunAsyncState {
  if (payload.status === "unavailable") {
    return {
      status: "unavailable",
      data: payload,
      error: payload.reason || t(catalog, "debateChrome.adaptiveDepth.unavailableDetail")
    };
  }
  return { status: "loaded", data: payload, error: null };
}

function localizedTokenUnlockFailure(error: unknown, catalog: MessageCatalog): string {
  const failure = classifyTokenUnlockFailure(error);
  if (failure.kind === "REJECTED") return t(catalog, "debateChrome.token.rejected");
  if (failure.kind === "UNREACHABLE") return t(catalog, "debateChrome.token.unreachable");
  if (failure.kind === "UNCLASSIFIED") return t(catalog, "debateChrome.token.unclassified");
  if (error instanceof ContractHttpError) {
    if (error.code === "RATE_LIMITED") return t(catalog, "debateChrome.token.rateLimited");
    if (error.code === "SERVER_FAILURE") {
      return t(catalog, "debateChrome.token.serverFailure", { status: error.status });
    }
    if (error.code === "NOT_FOUND") {
      return t(catalog, "debateChrome.token.endpointMissing", { status: error.status });
    }
  }
  return t(catalog, "debateChrome.token.replyUnreadable");
}

function localizedAnswerExport(
  answerExport: AnswerExport,
  ledgerError: string | null,
  catalog: MessageCatalog
): AnswerExport {
  if (answerExport.available) {
    return {
      ...answerExport,
      label: t(catalog, "debateChrome.export.label"),
      toast: t(catalog, "debateChrome.export.toast")
    };
  }
  switch (answerExport.reason) {
    case "NO_SERVED_ANSWER":
      return { ...answerExport, message: t(catalog, "debateChrome.export.noServedAnswer") };
    case "LEDGER_DIGEST_PENDING":
      return { ...answerExport, message: t(catalog, "debateChrome.export.ledgerPending") };
    case "LEDGER_DIGEST_UNREADABLE":
      return {
        ...answerExport,
        message: t(catalog, "debateChrome.export.ledgerUnreadable", {
          error: ledgerError ?? t(catalog, "debateChrome.export.unknownLedgerError")
        })
      };
    // Public (reader) mode with no published export supplied by the page (dev's reason).
    case "ANSWER_UNAVAILABLE":
      return { ...answerExport, message: t(catalog, "debateChrome.export.answerUnavailable") };
  }
}

/**
 * What the page says while the debate has not arrived yet: the stage it is at (connecting, planning, debating,
 * composing), and when the live connection dropped, when it reconnects. The design shows no numbers about a debate, so
 * the old "{settled} of {total} nodes" part is gone.
 */
function localizedPendingProgressCopy(
  live: LiveRunState,
  stream: StreamState,
  catalog: MessageCatalog,
  locale: string
): { title: string; note: string | null } {
  const total = live.nodeOrder.length;
  const noEvidence = live.runPhase === "idle" && total === 0;
  if (stream.status === "connecting" && noEvidence) {
    return { title: t(catalog, "debateChrome.progress.connecting"), note: null };
  }
  const stage = live.servePhase === "composing" || live.servePhase === "conformance"
    ? t(catalog, "debateChrome.progress.composing")
    : total > 0
      ? t(catalog, "debateChrome.progress.debating")
      : t(catalog, live.runPhase === "planning" ? "debateChrome.progress.planning" : "debateChrome.progress.accepted");
  const seconds = Math.max(1, Math.round((stream.retryInMs ?? 1000) / 1000));
  return {
    title: t(catalog, "debateChrome.progress.summary", { parts: stage }),
    note: stream.status === "reconnecting"
      ? tPlural(catalog, "debateChrome.progress.reconnecting", seconds, locale, { seconds })
      : null
  };
}

function localizedScoringVisibility(
  visibility: ScoringVisibilityState,
  scoringStatus: ScoringAsyncState["status"],
  refreshStatus: ScoringRefreshState["status"],
  response: DebateScoringResponse | null,
  error: string | null,
  catalog: MessageCatalog,
  locale: string,
  composeCatalog: MessageCatalog
): ScoringVisibilityState {
  const reason = error || response?.reason || null;
  const scoredCount = response?.scored_node_count ?? response?.items?.length ?? 0;
  const unavailableCount = response?.errors?.length ?? 0;
  const persisted = scoredCount > 0
    ? tPlural(catalog, "debateChrome.scoring.persistedClaim", scoredCount, locale, { count: scoredCount })
    : t(catalog, "debateChrome.scoring.noPersistedClaims");

  if (visibility.kind === "off") {
    return {
      kind: visibility.kind,
      title: t(catalog, "debateChrome.scoring.offTitle"),
      detail: t(catalog, "debateChrome.scoring.offDetail")
    };
  }
  if (visibility.kind === "refreshing") {
    const loadingPersisted = scoringStatus === "loading" && refreshStatus === "idle";
    const detail = loadingPersisted
      ? t(catalog, "debateChrome.scoring.readingPersisted")
      : scoredCount > 0
        ? t(catalog, "debateChrome.scoring.generatingWithRetained", { persisted })
        : t(catalog, "debateChrome.scoring.generatingJudgeOutputs");
    return {
      kind: visibility.kind,
      title: t(catalog, loadingPersisted
        ? "debateChrome.scoring.loadingTitle"
        : "debateChrome.scoring.inProgressTitle"),
      detail
    };
  }
  if (visibility.kind === "empty") {
    return {
      kind: visibility.kind,
      title: t(catalog, "debateChrome.scoring.pending"),
      detail: t(catalog, "debateChrome.scoring.noJudgeOutputsYet")
    };
  }
  if (visibility.kind === "provider_required") {
    return {
      kind: visibility.kind,
      title: t(catalog, "debateChrome.scoring.providerRequired"),
      detail: reason ?? t(catalog, "debateChrome.scoring.noPayload")
    };
  }
  if (visibility.kind === "unavailable") {
    const isV3ScoringAbsence = v3ScoringStatusLabel(reason, composeCatalog) !== null;
    return {
      kind: visibility.kind,
      title: isV3ScoringAbsence
        ? t(catalog, "debateChrome.scoring.graphScoredNoV2Endpoint")
        : t(catalog, "debateChrome.scoring.unavailableTitle"),
      detail: isV3ScoringAbsence
        ? t(catalog, "debateChrome.scoring.graphScoredNoV2EndpointDetail")
        : reason ?? t(catalog, "debateChrome.scoring.noPayload")
    };
  }
  if (response?.status === "partial") {
    const detail = unavailableCount > 0
      ? t(catalog, "debateChrome.scoring.partialDetail", {
          persisted,
          unavailable: tPlural(
            catalog,
            "debateChrome.scoring.unavailableClaim",
            unavailableCount,
            locale,
            { count: unavailableCount }
          )
        })
      : t(catalog, "debateChrome.scoring.detailSentence", { detail: persisted });
    return {
      kind: visibility.kind,
      title: t(catalog, "debateChrome.scoring.partialTitle"),
      detail
    };
  }
  return {
    kind: visibility.kind,
    title: t(catalog, "debateChrome.scoring.realScoresTitle"),
    detail: scoredCount > 0
      ? tPlural(catalog, "debateChrome.scoring.realScoresDetail", scoredCount, locale, { count: scoredCount })
      : t(catalog, "debateChrome.scoring.noPersistedClaimsAvailable")
  };
}

export default function DebatePageClient({
  id,
  initialDebate,
  initialAnswer = null,
  initialError = null,
  initialPending = false,
  timeCatalog,
  debateChromeCatalog = debateChromeEnglish,
  debateDrawersCatalog = debateDrawersEnglish,
  miscCatalog = miscEnglish,
  publicCatalog = publicEnglish,
  composeCatalog = composeEnglish,
  homeCatalog = homeEnglish,
  publicMode = false,
  publicNodesById = null,
  publicExport = null,
  renderPublicHonesty = null,
  publicOverview = null,
  publicHeader = null,
  questionLocale = null,
  storyLocale,
  storyCatalog,
  initialFloor = null,
  publicFloor = null,
  initialMapView = null,
  publicMapView = null,
  initialStory = null,
  starting = false,
  freePublicNotice = null,
  deleteEndings
}: {
  id: string;
  /**
   * The Free-plan line ("On the Free plan your question and its debate are public. Don't include personal details.",
   * `newDebate.freePublicNotice` in the reader's language). The Visibility card shows it under "Open the public version"
   * when the owner's plan read says Free (design 15-classic.js ClassicVisPublic); null shows nothing.
   */
  freePublicNotice?: string | null;
  /** The Delete's plain endings for a refusal the server states before anything is deleted (migration 0248), in the reader's language. */
  deleteEndings?: DeleteEndings | undefined;
  initialDebate: DebateDetail | null;
  /** UI-01: the raw V3 answer behind initialDebate — the honesty surfaces render from it. */
  initialAnswer?: Answer | null;
  initialError?: string | null;
  // True when the SSR fetch failed transiently (coordinator timeout/unreachable).
  // This is NOT an error: the page renders a loading/connecting state and the
  // client polling/stream below retries. Only a definitive failure sets
  // initialError, which is the sole seed of the fatal `error && !debate` gate.
  initialPending?: boolean;
  timeCatalog: MessageCatalog;
  debateChromeCatalog?: MessageCatalog;
  /** The interface locale's drawer/panel catalogue (synthesis, node detail, challenge, investigation, guide…). */
  debateDrawersCatalog?: MessageCatalog;
  /** The interface locale's `misc` catalogue (model identity lines, honesty drawer, scoring fallback). */
  miscCatalog?: MessageCatalog;
  /** The interface locale's `public` catalogue (publication control). */
  publicCatalog?: MessageCatalog;
  /** The interface locale's `compose` catalogue (projected detail, scrutiny, V3 score copy, model family). */
  composeCatalog?: MessageCatalog;
  /** The interface locale's `home` catalogue: the AI notice's label and link (review F1). */
  homeCatalog?: MessageCatalog;
  /**
   * Public read-only mode. A published debate is the same workspace seen by a
   * stranger: identical chrome, identical views, identical panels — minus every
   * affordance that needs an owner session. One component, so the public page
   * can never drift away from the private one.
   */
  publicMode?: boolean;
  /** Public projections, supplied by the caller because the public envelope is not an Answer. */
  publicNodesById?: ReturnType<typeof contractNodesById> | null;
  publicExport?: AnswerExport | null;
  renderPublicHonesty?: ((close: () => void) => ReactNode) | null;
  /** Turn 3b publication overview, rendered as the public Tree view. */
  publicOverview?: ((actions: Readonly<{
    onDetails: () => void;
    onRead: (nodeId: string) => void;
  }>) => ReactNode) | null;
  /**
   * Published-answer header: pseudonym, published date, badges, residual
   * objections and the indexing disclosure. These have no other public home,
   * so the public page supplies them and the workspace renders them under the
   * chrome.
   */
  publicHeader?: ReactNode;
  /**
   * The locale of the language the debate was argued in (spec 2026-09-26
   * §14.3), from the run read (owner) or the snapshot (public); null when it
   * is not known. When it differs from the interface locale the page offers
   * to switch to it.
   */
  questionLocale?: LocaleCode | null;
  /**
   * The locale the owner's verdict story strip speaks (spec 2026-09-26 §14.3):
   * the question's, or the interface's when the server's render learned none.
   */
  storyLocale: LocaleCode;
  /** The `public` catalogue of `storyLocale`: the story strip's fixed words. */
  storyCatalog: MessageCatalog;
  /**
   * The owner's floor (spec 2026-09-26 §14.4.4, Task M6), from the server's
   * read of the answer's record: a components-only answer's kept label and
   * leading position. The page's own refreshes read it again with the answer.
   */
  initialFloor?: AnswerFloor | null;
  /**
   * Public mode: the snapshot's floor, resolved by the public page against the
   * snapshot's own points. The public page reads nothing else.
   */
  publicFloor?: ResolvedFloor | null;
  /**
   * Debate shape P2c (spec 2026-10-12 §3.3 step 8): the owner's map view, from the server's
   * read beside the answer. The page's own refreshes read it again with the answer.
   */
  initialMapView?: DebateMapView | null;
  /** Public mode: the snapshot's map view. The public page reads nothing else. */
  publicMapView?: DebateMapView | null;
  /**
   * The owner's story, from the server's read beside the answer (lib/v3/answerStoryRead.ts): the story poll starts
   * from it, so the answer slab is drawn once, as the story. Null when the server read none: the poll reads it.
   */
  initialStory?: AnswerStory | null;
  /** The arrival right after Start (`?starting=1`): the loading view's own card stands until the debate has a stage to name. */
  starting?: boolean;
}) {
  const { catalog: chromeCatalog, locale } = useChromeI18n();
  const crisisCountryHint = useCrisisCountryHint();
  const [debate, setDebate] = useState<DebateDetail | null>(initialDebate);
  const [held, setHeld] = useState(
    initialPending && initialDebate?.run_state === "SETTLED" && initialDebate?.synthesis_check === "CHECKING"
  );
  const [removedByCheck, setRemovedByCheck] = useState(false);
  const heldRef = useRef(held);
  const removedByCheckRef = useRef(false);
  const seenRunRef = useRef(initialDebate !== null);
  const noticeTakingRef = useRef(false);
  const [answer, setAnswer] = useState<Answer | null>(initialAnswer);
  const [floor, setFloor] = useState<AnswerFloor | null>(initialFloor);
  const [mapView, setMapView] = useState<DebateMapView | null>(initialMapView);
  const [live, setLive] = useState<LiveRunState>(createLiveRunState);
  const [ledgerDigest, setLedgerDigest] = useState<ExecutionLedgerDigest | null>(null);
  const [ledgerError, setLedgerError] = useState<string | null>(null);
  const [inspection, setInspection] = useState<Inspection | null>(null);
  const [inspectionError, setInspectionError] = useState<string | null>(null);
  const [honestyOpen, setHonestyOpen] = useState(false);
  const [honestyActionState, setHonestyActionState] = useState<string | null>(null);
  const lowStrengthThreshold: number | undefined = undefined;
  const [investigationInput, setInvestigationInput] = useState<Record<string, string>>({});
  const [privateDeletionStatus,setPrivateDeletionStatus]=useState<PrivateDeletionStatus|null>(null);
  const privateDeletionRef=useRef<PrivateDeletionStatus|null>(null);
  const liveRef = useRef<LiveRunState>(createLiveRunState());
  // Live run events (2026-10-11): the events this page already applied, across reconnects —
  // each reconnect replays the run's history, and history is applied once.
  const liveGateRef = useRef(createLiveEventGate());
  const answerRef = useRef<Answer | null>(initialAnswer);
  // Side-by-side C9 (controller ruling (h)): the run_ref of the run projection the page last read. After a re-admission
  // GET /v1/runs/<old id> answers with the NEW run's projection, so a page opened from an old link learns the newest run
  // here; everything that acts on the debate (the stream, publication, deletion and their step-up target) names it.
  // Kept with the id it was read for, so a page reused for another debate never acts on the previous one's run.
  const [projectionRunRef, setProjectionRunRef] = useState<Readonly<{ forId: string; runRef: string }> | null>(null);
  const [synthesisDraft, setSynthesisDraft] = useState<SynthesisDraft | null>(() =>
    activeSynthesisDraft(initialDebate)
  );
  const [error, setError] = useState<string | null>(initialError);
  const [streamState, setStreamState] = useState<StreamState>({ status: "connecting" });
  /** A read or the stream answered something this build cannot read. */
  const [unreadable, setUnreadable] = useState(false);
  const [scoringState, setScoringState] = useState<ScoringAsyncState>({ status: "idle", data: null, error: null });
  const [scoringRefreshState, setScoringRefreshState] = useState<ScoringRefreshState>({
    status: "idle",
    jobId: null,
    error: null
  });
  const [adaptiveDepthDryRunState, setAdaptiveDepthDryRunState] = useState<AdaptiveDepthDryRunAsyncState>({
    status: "idle",
    data: null,
    error: null
  });
  const [scoreAwareFilter, setScoreAwareFilter] = useState<ScoreAwareFilter>("all");
  const [actionToken, setActionToken] = useState<string | null>(null);

  const [view, setView] = useState<DebateView>(publicMode && publicOverview ? "overview" : "tree");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [focusNodeId, setFocusNodeId] = useState<string | null>(null);
  // The view a person chose rises once as it arrives (design `fresh`); the first one arrives with the page.
  const [viewSwitched, setViewSwitched] = useState(false);
  // "Show set-aside paths": the page draws the box in its bar, the Tree reads it.
  const [showSetAside, setShowSetAside] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [detailNodeId, setDetailNodeId] = useState<string | null>(null);
  // anchorBottom lets the popover open below its anchor when there is no room above it; `part` is
  // set when a Challenge button opened it (the "Which part?" box's starting words).
  const [popover, setPopover] = useState<(PopoverState & { anchorBottom: number; part?: string; hang?: { left: number; width: number } }) | null>(null);
  const [investigation, setInvestigation] = useState<{ nodeId: string; status: string; flagged: string } | null>(
    null
  );
  const [scrutiny, setScrutiny] = useState<Record<string, string>>({});
  // ClassicVisPublic: whether the owner is on the Free plan, from their plan read, once the debate is shown; a failed
  // read (or an internal account, which has no plan) shows no Free-plan line.
  const [ownerOnFree, setOwnerOnFree] = useState(false);
  const debateShown = debate !== null;
  useEffect(() => {
    if (!debateShown || publicMode || freePublicNotice === null) return undefined;
    let live = true;
    void Promise.resolve().then(() => contractClient.getBillingUsage()).then(
      (usage) => { if (live) setOwnerOnFree(usage.plan_id === "FREE"); },
      () => undefined
    );
    return () => { live = false; };
  }, [debateShown, publicMode, freePublicNotice]);
  const [guideOpen, setGuideOpen] = useState(false);
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [scoringDiagnosticsOpen, setScoringDiagnosticsOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);
  const canvasElRef = useRef<HTMLDivElement | null>(null);
  const drawerReturnFocusRef = useRef<HTMLElement | null>(null);
  // The message or heading of a whole-page swap (deleted, held, fatal error, loading), for focus.
  const pageSwapFocusRef = useRef<HTMLElement | null>(null);
  const investigationReturnFocusRef = useRef<HTMLElement | null>(null);
  // The question's locale as the page's own run read recorded it (spec
  // 2026-09-26 §14.3); null until that read answers.
  const [readQuestionLocale, setReadQuestionLocale] = useState<LocaleCode | null>(null);

  const showRemovalNotice = useCallback(() => {
    if (removedByCheckRef.current) return;
    removedByCheckRef.current = true;
    heldRef.current = false;
    setHeld(false);
    setRemovedByCheck(true);
    answerRef.current = null;
    liveRef.current = createLiveRunState();
    setAnswer(null);
    setDebate(null);
    setLive(createLiveRunState());
    setSynthesisDraft(null);
    setError(null);
  }, []);

  const refresh = useCallback(async (answerExpected = false) => {
    if (privateDeletionRef.current!==null || removedByCheckRef.current) return;
    try {
      const bundle = await getDebateBundle(id, COOKIE_SESSION_MARKER, contractClient, {
        answerExpected,
        currentAnswer: answerRef.current,
        catalog: composeCatalog,
        locale
      });
      if (privateDeletionRef.current!==null || removedByCheckRef.current) return;
      seenRunRef.current = true;
      if (bundle.run !== null) setProjectionRunRef(Object.freeze({ forId: id, runRef: bundle.run.run_ref }));
      setReadQuestionLocale(questionLocaleOf(bundle.questionLanguage?.tag, locale));
      const checking = bundle.kind === "loading" && bundle.run.state === "SETTLED"
        && bundle.run.synthesis_check === "CHECKING";
      heldRef.current = checking;
      setHeld(checking);
      if (checking) {
        answerRef.current = null;
        liveRef.current = createLiveRunState();
        setAnswer(null);
        setLive(createLiveRunState());
        setSynthesisDraft(null);
        setDebate(bundle.detail);
        setError(null);
        return;
      }
      if (bundle.kind === "served") {
        // The floor is read with the answer (spec §14.4.4). A read that failed
        // keeps the floor the page already shows for this same answer version;
        // a new answer, or a definite answer, replaces it.
        const previous = answerRef.current;
        const sameAnswer = previous !== null
          && previous.answer_id === bundle.answer.answer_id
          && previous.answer_version === bundle.answer.answer_version;
        const floorRead = bundle.floorRead;
        setFloor((current) => (floorRead.failed && sameAnswer ? current : floorRead.floor));
        // Debate shape P2c: the map view is read with the answer too. A failed read, or a bundle
        // without one, keeps the view the page shows for this same answer version.
        const mapViewRead = bundle.mapViewRead;
        setMapView((current) => (mapViewRead === undefined || mapViewRead.failed
          ? (sameAnswer ? current : null)
          : mapViewRead.mapView));
        answerRef.current = bundle.answer;
        setAnswer(bundle.answer);
        setDebate(bundle.detail);
        // V3 composes prose into the served answer itself; a live composition
        // draft is superseded the moment a settled answer arrives.
        if (bundle.detail.synthesis) setSynthesisDraft(null);
      } else {
        setDebate((current) => current?.id === bundle.detail.id && current.tree?.children.length
          ? withKnownTopic({ ...current, run_state: bundle.detail.run_state, status: bundle.detail.status }, bundle.detail.topic)
          : bundle.detail);
      }
      // Self-heal: recovered data must always clear any stale error banner/fatal
      // screen (e.g. a transient SSR coordinator timeout, or an earlier failed
      // poll). Without this, a debate that arrives after a transient failure
      // would stay stuck behind an old error (see the `error && !debate` gate).
      setError(bundle.kind === "failed"
        ? fundingFailureMessage(bundle.run.terminal_reason, debateChromeCatalog) ?? runFailureMessage(bundle.run.terminal_reason, debateChromeCatalog)
        : null);
    } catch (exc) {
      if (privateDeletionRef.current!==null || removedByCheckRef.current) return;
      if (seenRunRef.current && exc instanceof ContractHttpError && exc.code === "NOT_FOUND") {
        if (noticeTakingRef.current) return;
        noticeTakingRef.current = true;
        try {
          if ((await contractClient.takeRemovalNotice()).notice) {
            showRemovalNotice();
            return;
          }
        } catch {
          // The ordinary not-found screen remains the fallback.
        } finally {
          noticeTakingRef.current = false;
        }
        if (removedByCheckRef.current) return;
      }
      // Side-by-side spec §7 (final fix wave W1): an answer this build cannot read (INVALID_RESPONSE) or one a newer
      // release made (MADE_BY_NEWER_RELEASE) brings the new version (lib/v3/newVersionLoad.ts): no DEBATE_READ banner, and
      // the page keeps what it already shows. Announced here too, so it comes whichever client made the read.
      const newerVersion = newerVersionReasonOf(exc);
      if (newerVersion !== null) {
        announceNewerVersion(newerVersion);
        setUnreadable(true);
        return;
      }
      // S01: a held debate never shows through a failure, and a debate no longer found leaves the screen. Any other
      // failure keeps what the page already shows, under the banner (side-by-side W1, as before S01).
      if (heldRef.current || (exc instanceof ContractHttpError && exc.code === "NOT_FOUND")) {
        heldRef.current = false;
        setHeld(false);
        setDebate(null);
      }
      // Existing in-flight runs resolve through the loading bundle above.
      // A remaining NOT_FOUND therefore means neither a visible run nor a
      // visible answer exists, and must remain an honest fatal result.
      // DL3-F7: the fatal screen and the inline banner both render this string,
      // so it is classified copy — never a contract code and never the server's
      // own sentence (lib/v3/requestFailure.ts).
      setError(requestFailureMessage("DEBATE_READ", exc, debateChromeCatalog));
    }
  }, [composeCatalog, debateChromeCatalog, id, locale, showRemovalNotice]);

  const purgePrivateDebate=useCallback((status:PrivateDeletionStatus)=>{
    privateDeletionRef.current=status;
    setPrivateDeletionStatus(status);
    answerRef.current=null;
    liveRef.current=createLiveRunState();
    setDebate(null);setAnswer(null);setLive(createLiveRunState());
    setLedgerDigest(null);setLedgerError(null);setInspection(null);setInspectionError(null);
    setHonestyOpen(false);setHonestyActionState(null);setInvestigationInput({});
    setSynthesisDraft(null);setError(null);setStreamState({ status:"connecting" });
    setScoringState({ status:"idle",data:null,error:null });
    setScoringRefreshState({ status:"idle",jobId:null,error:null });
    setAdaptiveDepthDryRunState({ status:"idle",data:null,error:null });
    setExpanded(new Set());setCollapsed(new Set());setFocusNodeId(null);
    setSelectedNodeId(null);setDetailNodeId(null);setPopover(null);setInvestigation(null);
    setScrutiny({});setWorkspaceOpen(false);setScoringDiagnosticsOpen(false);
    setGuideOpen(false);setToast(null);
  },[]);

  const debateTerminal = debate
    ? isComplete(debate.status) || (debate.status || "").toLowerCase() === "failed"
    : false;
  // Side-by-side C9 (ruling h): the run every action names — the served answer's, else the projection's, else the URL's.
  const actingRunRef = answer?.run_ref ?? (projectionRunRef?.forId === id ? projectionRunRef.runRef : null) ?? id;

  useEffect(() => {
    if (publicMode) return;
    if (privateDeletionStatus!==null) return;
    refresh();
  }, [publicMode,privateDeletionStatus,refresh]);

  useEffect(() => {
    if (removedByCheck || (!held && (debate === null || debateTerminal))) return;
    // A settled run can enter the check without a new visible event while the
    // existing stream stays open. A bounded owner read discovers that hold.
    const timer = setInterval(() => { void refresh(false); }, held ? 5_000 : 15_000);
    return () => clearInterval(timer);
  }, [debate, debateTerminal, held, removedByCheck, refresh]);

  // S01-R3 (REV-S01-p3 correctness N1, t_7baea3dd): a run.terminal can beat the settle, so its read still finds the
  // run RUNNING and the stream does not reconnect. Re-read the run at the stream's tail cadence until it reads settled
  // or held, for at most a minute, instead of leaving the streamed debate up until the 15 s poll.
  const runPhaseTerminal = live.runPhase === "terminal";
  const hasDebate = debate !== null;
  useEffect(() => {
    if (removedByCheck || held || !hasDebate || debateTerminal || !runPhaseTerminal) return;
    let reads = 0;
    const timer = setInterval(() => {
      reads += 1;
      if (reads > POST_TERMINAL_READS) { clearInterval(timer); return; }
      void refresh(false);
    }, POST_TERMINAL_READ_MS);
    return () => clearInterval(timer);
  }, [debateTerminal, hasDebate, held, removedByCheck, refresh, runPhaseTerminal]);

  useEffect(() => {
    setScoringState({ status: "idle", data: null, error: null });
    setScoringRefreshState({ status: "idle", jobId: null, error: null });
    setAdaptiveDepthDryRunState({ status: "idle", data: null, error: null });
  }, [id]);

  useEffect(() => {
    if (privateDeletionStatus!==null) return;
    let active = true;
    setScoringState((current) => ({ status: "loading", data: current.data, error: null }));
    getDebateScoring(id, composeCatalog)
      .then((payload) => {
        if (!active) return;
        setScoringState({
          status: payload.status === "unavailable" ? "unavailable" : "loaded",
          data: payload,
          error: null
        });
      })
      .catch((exc) => {
        if (!active) return;
        setScoringState((current) => ({
          status: "error",
          data: current.data,
          error: requestFailureMessage("SCORING_READ", exc, debateChromeCatalog)
        }));
      });
    return () => {
      active = false;
    };
  }, [composeCatalog,debateChromeCatalog,id,privateDeletionStatus]);

  useEffect(() => {
    if (privateDeletionStatus!==null) return;
    let active = true;
    if (publicMode) return;
    setAdaptiveDepthDryRunState((current) => ({ status: "loading", data: current.data, error: null }));
    getDebateAdaptiveDepthDryRun(id, composeCatalog)
      .then((payload) => {
        if (!active) return;
        setAdaptiveDepthDryRunState(adaptiveDepthDryRunStateFromPayload(payload, debateChromeCatalog));
      })
      .catch((exc) => {
        if (!active) return;
        setAdaptiveDepthDryRunState((current) => ({
          status: "error",
          data: current.data,
          error: requestFailureMessage("ADAPTIVE_DEPTH_READ", exc, debateChromeCatalog)
        }));
      });
    return () => {
      active = false;
    };
  }, [composeCatalog,debateChromeCatalog,id,privateDeletionStatus]);

  useEffect(() => {
    if (publicMode) return;
    let active = true;
    async function validateCookieSession() {
      try {
        await validateSession();
        if (active) setActionToken(COOKIE_SESSION_MARKER);
      } catch (error) {
        if (active) {
          setActionToken(null);
          setError(localizedTokenUnlockFailure(error, debateChromeCatalog));
        }
      }
    }
    void validateCookieSession();
    return () => {
      active = false;
    };
  }, [debateChromeCatalog, publicMode]);

  // UI-01 data-access swap: V2's coordinator EventSource becomes the V3 run
  // stream (cookie-authenticated fetch streaming — EventSource cannot carry
  // the authenticated same-origin cookie request). Every V3 event lands in the pure live-state
  // translator; while no settled answer exists, the tree the stream described
  // is materialized into the SAME debate state the V2 views already render.
  useEffect(() => {
    if (publicMode) return;
    if (privateDeletionStatus!==null) return;
    if (held || removedByCheck) return;
    const runRef = actingRunRef;

    const consume = createDebatePageRunEventConsumer({
      runRef,
      readLive: () => liveRef.current,
      writeLive: (next) => {
        liveRef.current = next;
        setLive(next);
      },
      hasAnswer: () => answerRef.current !== null,
      updateDebate: setDebate,
      updateSynthesisDraft: setSynthesisDraft,
      writeError: setError,
      refresh,
      catalog: debateChromeCatalog,
      composeCatalog
    });

    if (debateTerminal) {
      // Settled run: replay the recorded stream once so the honesty surfaces
      // (investigation gaps, cycle refusals, honesty/ledger events) render
      // without holding a live connection open.
      let active = true;
      // Security fixes run 3 (NV-20): a full stream cap answers 429; the replay waits its Retry-After and reads again.
      const replay = new AbortController();
      readRecordedEvents(() => contractClient.readEvents(runRef), replay.signal)
        .then((events) => {
          if (!active) return;
          let state = createLiveRunState();
          for (const event of events) state = applyRunEvent(state, event);
          liveRef.current = state;
          setLive(state);
        })
        .catch((failure) => {
          if (!active) return;
          // The new version is on its way; no "replay unavailable: INVALID_RESPONSE" line.
          const newerVersion = newerVersionReasonOf(failure);
          if (newerVersion !== null) {
            announceNewerVersion(newerVersion);
            return;
          }
          setHonestyActionState(
            failure instanceof ContractHttpError
              ? t(debateChromeCatalog, "debateChrome.error.recordedReplayUnavailableWithCode", {
                  code: failure.code
                })
              : t(debateChromeCatalog, "debateChrome.error.recordedReplayUnavailable")
          );
        });
      return () => {
        active = false;
        replay.abort();
      };
    }

    // Live run events (2026-10-11): one open stream that the server keeps following; only NEW
    // events are applied (and may re-read the page); a close reconnects after at least 5 s, with
    // back-off, and a 429 waits at least the server's Retry-After (lib/v3/liveEvents.ts).
    return startLiveEventStream({
      open: (emit, signal) => contractClient.streamEvents(runRef, emit, signal),
      consume,
      refresh: (answerExpected) => { void refresh(answerExpected); },
      isTerminal: () => liveRef.current.runPhase === "terminal",
      onStatus: (status) => {
        setStreamState(status);
        if (status.status === "offline") setUnreadable(true);
      },
      // Live stream (re)connected: clear any stale transient error so
      // recovered data is never masked by an old banner/fatal screen.
      onLive: () => setError(null),
      onFatal: (failure) => {
        if (failure instanceof ContractHttpError && (failure.code === "NOT_FOUND" || failure.code === "SESSION_REQUIRED" || failure.code === "FORBIDDEN")) {
          // Terminal stream refusal: this run is not visible to this asker.
          setError(failure.code);
          return true;
        }
        return false;
      },
      gate: liveGateRef.current
    });
  }, [actingRunRef,answer?.run_ref,composeCatalog,debateChromeCatalog,debateTerminal,held,privateDeletionStatus,refresh,removedByCheck]);

  // No newer version came (the website is the one this page is from): a page with nothing to show says that it could not read it.
  const nothingToShow = debate === null;
  useEffect(() => {
    if (!unreadable || !nothingToShow) return undefined;
    const timer = setTimeout(() => {
      setError(requestFailureMessage("DEBATE_READ", new ContractHttpError("INVALID_RESPONSE", 200, "UNREADABLE"), debateChromeCatalog));
    }, UNREADABLE_SAID_MS);
    return () => clearTimeout(timer);
  }, [unreadable, nothingToShow, debateChromeCatalog]);

  // Honesty surfaces: the execution-ledger digest rides every settled answer.
  useEffect(() => {
    if (answer === null) return;
    let active = true;
    contractClient
      .readLedgerDigest(answer.answer_id)
      .then((digest) => {
        if (!active) return;
        setLedgerDigest(digest);
        setLedgerError(null);
      })
      .catch((failure) => {
        if (!active) return;
        setLedgerError(failure instanceof ContractHttpError ? failure.code : "NETWORK_FAILURE");
      });
    return () => {
      active = false;
    };
  }, [answer]);

  // Verdict story (spec 2026-09-26 §10): owner-only. Polls its own route while
  // the story is being written; the public page reads nothing here. The strip
  // shows only once the first reply is in, so a reload never announces a story
  // "being written" that is already written, or never will be. It speaks the
  // question's language, so it also waits for that language's catalogue.
  // The server's read beside the answer is that first reply where there is one (`initialStory`): the page's first
  // look is then the story itself, not the composed answer with the story drawn over it a moment later.
  const story = useAnswerStory(publicMode ? null : answer?.answer_id ?? null, {
    answerVersion: answer?.answer_version,
    initial: initialStory
  });
  const storyLocaleReady = useStoryLocaleReady({ questionLocale, readQuestionLocale, storyLocale, hasAnswer: answer !== null });
  // The positions the story says fell: the Tree and the Thread mark them "Didn't hold" (lib/v4/trust.ts, Decision B).
  const fellNodeIds = useMemo(() => fellPositionsOf(story), [story]);
  // The floor answer (spec 2026-09-26 §14.4.4): a components-only answer whose
  // label the engine kept shows that label, "Our best answer:" and the leading
  // position's statement instead of the "Components-only…" line. The owner's
  // verdict area words it in the interface's language, like every fixed word
  // there; the public page in the question's, like its short story.
  const resolvedFloor = useMemo(
    () => (publicMode
      ? publicFloor
      : resolveFloor(answer === null ? null : { terminal: answer.terminal, verdict: answer.verdict_state, nodes: answer.nodes }, floor)),
    [publicMode, publicFloor, answer, floor]
  );
  const floorView = useMemo(
    () => (resolvedFloor === null
      ? null
      : floorAnswerView(resolvedFloor, publicMode ? storyCatalog : publicCatalog, publicMode ? storyLocale : locale, storyLocale)),
    [resolvedFloor, publicMode, storyCatalog, publicCatalog, storyLocale, locale]
  );
  const storyView = useMemo(
    () => (publicMode || answer === null || story === null || !storyLocaleReady
      ? null
      : toStoryView(answer, story, id, storyLocale, reportSupportedForLocale, resolvedFloor)),
    [publicMode, answer, story, storyLocaleReady, id, storyLocale, resolvedFloor]
  );
  // Whether the story was the page's first look. The page arrives once (the answer, then the view, rising); a story
  // that takes the composed answer's place later (read by the browser, or written after a live debate) is not an
  // arrival, so it is drawn in place without rising again (15-classic.css `.cl-late`).
  const [storyAtArrival] = useState(storyView !== null);
  // Debate shape P2c (ruling S2): "The case for {answer}, argued by {ai}" for each opening
  // position, in the question's language (`storyCatalog`), as the story strip speaks it. Like
  // the strip, the owner's titles wait until that language's catalogue has arrived
  // (`storyLocaleReady`), so a "starting" render never shows them in the interface's words.
  const shownMapView = publicMode ? publicMapView : (storyLocaleReady ? mapView : null);
  const positionTitles = useMemo<PositionTitles>(() => ({
    locale: storyLocale,
    byNodeId: positionTitlesFrom(
      shownMapView,
      publicMode ? [...(publicNodesById?.values() ?? [])] : answer?.nodes ?? [],
      storyCatalog
    )
  }), [shownMapView, publicMode, publicNodesById, answer, storyCatalog, storyLocale]);

  const showInspection = useCallback(async () => {
    if (answerRef.current === null) return;
    try {
      setInspection(await contractClient.readInspection(
        answerRef.current.answer_id,
        answerRef.current.answer_version
      ));
      setInspectionError(null);
    } catch (failure) {
      setInspectionError(failure instanceof ContractHttpError ? failure.code : "NETWORK_FAILURE");
    }
  }, []);

  const unlinkMemory = useCallback(async () => {
    if (answerRef.current === null) return;
    try {
      await contractClient.unlinkMemory(answerRef.current.answer_id);
      setHonestyActionState("MEMORY_UNLINKED");
      await refresh();
    } catch (failure) {
      setHonestyActionState(failure instanceof ContractHttpError ? failure.code : "NETWORK_FAILURE");
    }
  }, [refresh]);

  const recordInvestigation = useCallback(
    async (gap: InvestigationGap) => {
      if (answerRef.current === null) return;
      const verbatim = investigationInput[gap.gap_ref] ?? "";
      try {
        const accepted = await contractClient.recordInvestigation(
          answerRef.current.answer_id,
          gap.gap_ref,
          { user_input: gap.accepts_user_input && verbatim.length > 0 ? verbatim : null, human_steer_input: true }
        );
        setHonestyActionState(`${accepted.status}, replay ${accepted.replay_handle}`);
      } catch (failure) {
        setHonestyActionState(failure instanceof ContractHttpError ? failure.code : "NETWORK_FAILURE");
      }
    },
    [investigationInput]
  );

  // UI-01: V2's export.md endpoint does not exist in V3. The export is the
  // S14 shape — the served answer plus its honesty artifacts, verbatim — and
  // it keeps S14's DUAL GATE: no affordance, and no "+ ledger" claim, until
  // the execution-ledger digest is actually in hand. One decision serves both
  // the top bar and the honesty drawer so the label can never outrun the
  // payload.
  const answerExport = useMemo(
    () => publicMode
      ? (publicExport ?? {
          available: false,
          reason: "NO_SERVED_ANSWER",
          message: t(debateChromeCatalog, "debateChrome.error.exportUnavailable")
        } as const)
      : localizedAnswerExport(
          buildAnswerExport({ answer, ledgerDigest, ledgerError, live }),
          ledgerError,
          debateChromeCatalog
        ),
    [answer, debateChromeCatalog, ledgerDigest, ledgerError, live, publicExport, publicMode]
  );
  const v3NodeById = useMemo(
    () => publicMode ? publicNodesById : (answer === null ? null : contractNodesById(answer)),
    [publicMode, publicNodesById, answer]
  );
  // The honesty surface exists in both modes; only its contents differ.
  const honestyAvailable = publicMode ? renderPublicHonesty !== null : answer !== null;
  const canvasCensus = useMemo(() => answer === null ? null : projectCanvasCensus(answer), [answer]);
  const synthesisRaw = synthesisDraft?.raw || "";
  const strongestPro =
    debate?.synthesis?.strongest_pro || partialJsonField(synthesisRaw, "strongest_pro") || partialJsonField(synthesisRaw, "title") || "";
  const strongestCon = debate?.synthesis?.strongest_con || partialJsonField(synthesisRaw, "strongest_con") || "";
  // UI-01: V3 streams the composition as plain prose (never a JSON envelope),
  // so the raw draft itself is the honest live fallback after the V2 JSON
  // field probes find nothing.
  const verdict =
    debate?.synthesis?.verdict ||
    partialJsonField(synthesisRaw, "verdict") ||
    partialJsonField(synthesisRaw, "content") ||
    synthesisRaw ||
    "";
  const synthesisStreaming = Boolean(synthesisDraft && !debate?.synthesis);
  const synthesisProvenance = debate?.synthesis?.provenance || {};
  const synthesisSections = [
    { title: t(debateChromeCatalog, "debateChrome.synthesis.agreements"), items: stringList(synthesisProvenance.agreements) },
    { title: t(debateChromeCatalog, "debateChrome.synthesis.tensions"), items: stringList(synthesisProvenance.tensions) },
    { title: t(debateChromeCatalog, "debateChrome.synthesis.evidenceGaps"), items: stringList(synthesisProvenance.evidence_gaps) },
    { title: t(debateChromeCatalog, "debateChrome.synthesis.keyTakeaways"), items: stringList(synthesisProvenance.key_takeaways) }
  ].filter((section) => section.items.length > 0);
  // P4.1: prefer the backend-computed lean (coordinator/app/scoring/lean.py --
  // propagated DF-QuAD strength split when usable, else a labeled structural
  // count fallback). `synthesis.provenance.lean` was investigated and
  // confirmed vestigial (no backend path ever wrote it), so it is no longer
  // read; computeLean(debate.tree) is now only a client-side fallback for
  // payloads cached before the top-level `lean` field existed -- i.e. the
  // key is genuinely absent (`undefined`), NOT merely null. A present-but-
  // null backend `lean` is itself an honest answer (no live PRO/CON node
  // yet) and must not be overridden by a looser client-side recomputation.
  const backendLean = debate?.lean;
  const lean =
    backendLean === undefined
      ? debate?.synthesis
        ? computeLean(debate.tree, debateChromeCatalog)
        : null
      : backendLean && typeof backendLean.pct === "number" && typeof backendLean.label === "string"
        ? {
            pct: backendLean.pct,
            label: backendLean.label,
            source: backendLean.source === "dialectical" ? ("dialectical" as const) : ("structural" as const)
          }
        : null;
  const synthesisMeta = synthesisDraft?.model_id
    ? `${synthesisDraft.model_id}${synthesisDraft.worker_id ? `, ${synthesisDraft.worker_id}` : ""}`
    : debate?.synthesis
      ? `${debate.synthesis.model_id}${debate.synthesis.worker_name ? `, ${debate.synthesis.worker_name}` : ""}`
      : "";

  const singleShotResult = isSingleShotResult(debate?.config?.single_shot_result)
    ? debate.config.single_shot_result
    : null;

  const complete = debate ? isComplete(debate.status) : false;
  const generating = debate ? !complete && (debate.status || "").toLowerCase() !== "failed" : false;
  const hasTree = Boolean(debate?.tree);
  // A floor answer is an answer (spec §14.4.4): the top bar's "Components-only"
  // status gives way to it, as the verdict area's line does. The honesty
  // drawer keeps the true marks.
  const completionReason = floorView === null ? debate?.completion?.humanReason ?? null : null;
  // Budget spec §2.11: a waiting debate says when it will start (sentence C),
  // in the reader's time zone, formatted in the browser.
  const waitingStart = debate?.run_state === "WAITING" && typeof debate.waits_until === "string"
    ? debate.waits_until
    : null;
  // Final review Part 1b, Important 1: a debate that waits only for its
  // person's own running debates says so in C's place, with no time.
  const waitingOnOwnDebates = waitingStart !== null && debate?.waits_for === "OWN_DEBATES";

  const progress = useMemo(() => {
    if (!debate) return { pct: 0, label: "", count: "" };
    if (!hasTree) return {
      pct: 6,
      label: t(debateChromeCatalog, "debateChrome.progress.decomposingClaim"),
      count: ""
    };
    let total = 0;
    let done = 0;
    const walk = (node: DebateNode) => {
      if (node.node_type !== "ROOT_CLAIM") {
        total += 1;
        const state = renderStateOf(node);
        // "failed" is terminal too: a degraded debate must not report a
        // forever-stuck progress percentage.
        if (state === "done" || state === "empty" || state === "failed") done += 1;
      }
      (node.children || []).forEach(walk);
    };
    if (debate.tree) walk(debate.tree);
    if (total === 0 && !complete) {
      const label = statusLabel(debate.run_state ?? "generating", timeCatalog);
      return { pct: null, label, count: "" };
    }
    const pct = total ? Math.round((done / total) * 100) : 100;
    return {
      pct,
      label: t(debateChromeCatalog, "debateChrome.progress.modelsArguing"),
      count: `${pct}%`
    };
  }, [debate, debateChromeCatalog, hasTree, complete, timeCatalog]);

  const hasArtifacts = Boolean(
    debate &&
      (singleShotResult ||
        debate.analyzer_runs.length ||
        debate.selected_skills.length ||
        debate.selected_agents.length ||
        debate.agent_runs.length)
  );

  // Keyboard audit 2026-11-12: the page replaces itself whole (a private debate deleted, the run
  // held for the check, a fatal error, the debate gone) and the control that held focus goes with
  // it. The deleted screen always takes focus, as the step that asked for it; the others take it
  // only when it was lost, never from somewhere real. Not on mount: a page load keeps its own start.
  const pageSwap = privateDeletionStatus !== null ? "deleted"
    : held && !removedByCheck ? "held"
    : removedByCheck ? null
    : error && !debate ? "error"
    : !debate ? "loading"
    : null;
  const shownPageSwap = useRef(pageSwap);
  useEffect(() => {
    if (shownPageSwap.current === pageSwap) return;
    shownPageSwap.current = pageSwap;
    const target = pageSwapFocusRef.current;
    if (pageSwap === null || target === null) return;
    if (pageSwap === "deleted" || focusIsLost()) target.focus();
  }, [pageSwap]);

  const detailNode = findNode(debate?.tree ?? null, detailNodeId);
  const { scoringByNodeId, scoringErrorsByNodeId } = useMemo(
    () => indexScoringResponse(scoringState.data),
    [scoringState.data]
  );
  // W5a: bounded (latest-per-node) decision provenance, indexed for the
  // drawer's "Path decision" line. Absent on older cached/SSR payloads.
  const lifecycleDecisionByNodeId = useMemo(() => {
    const map = new Map<string, LifecycleDecision>();
    for (const decision of debate?.lifecycleDecisions ?? []) {
      map.set(decision.nodeId, decision);
    }
    return map;
  }, [debate?.lifecycleDecisions]);
  const { feedbackSummaryByNodeId, currentUserFeedbackByNodeId } = useMemo(
    () => indexScoringResponse(scoringState.data),
    [scoringState.data]
  );
  const scoreAwareFilterNodeIds = useMemo(() => {
    if (scoreAwareFilter === "all") return null;
    if (scoreAwareFilter === "unavailable") {
      return new Set(Array.from(scoringErrorsByNodeId.keys()));
    }
    return new Set(
      Array.from(scoringByNodeId.values())
        .filter((scoring) => matchesScoreAwareFilter(scoring, scoreAwareFilter))
        .map((scoring) => scoring.node_id)
    );
  }, [scoreAwareFilter, scoringByNodeId, scoringErrorsByNodeId]);
  const scoringVisibility = useMemo(() => {
    const visibility = formatScoringVisibilityState({
        enabled: true,
        hasActionToken: Boolean(actionToken),
        scoringStatus: scoringState.status,
        refreshStatus: scoringRefreshState.status,
        response: scoringState.data,
        error: scoringRefreshState.error || scoringState.error,
        composeCatalog
      });
    return localizedScoringVisibility(
      visibility,
      scoringState.status,
      scoringRefreshState.status,
      scoringState.data,
      scoringRefreshState.error || scoringState.error,
      debateChromeCatalog,
      locale,
      composeCatalog
    );
  }, [actionToken, composeCatalog, debateChromeCatalog, locale, scoringRefreshState.error, scoringRefreshState.status, scoringState]);

  function showToast(message: string) {
    setToast(message);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2600);
  }

  function toggleExpand(nodeId: string) {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  }

  function toggleCollapse(nodeId: string) {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  }

  function openInSplit(nodeId: string) {
    setFocusNodeId(nodeId);
    setView("split");
  }



  function openChallenge(node: DebateNode, anchor: HTMLElement, text = "") {
    if (publicMode) return;
    // 15-classic.js ClassicChallenge: the card hangs from the point's own card (the button's card), under it.
    const card = anchor.closest<HTMLElement>(".card") ?? anchor;
    const rect = card.getBoundingClientRect();
    // A Challenge button (no text) asks which part, starting from a selection in this argument's
    // prose: the keyboard's way to challenge a passage (keyboard audit 2026-11-12, DEB1-9).
    const part = text === "" ? proseSelectionOf(node.id) : undefined;
    setPopover({ nodeId: node.id, x: rect.left + rect.width / 2, y: rect.top - 8, anchorBottom: rect.bottom, text, part,
      hang: { left: rect.left, width: rect.width } });
  }

  // Thread, Split and Canvas each render a Challenge affordance only when they
  // are handed a handler. Withholding it is what makes the public view
  // read-only — a no-op handler would still paint a dead button.
  const challengeProps = publicMode
    ? {}
    : { onChallengeNode: (node: DebateNode, anchor: HTMLElement) => openChallenge(node, anchor) };

  // A touch selection inside an argument's prose opens the same challenge a mouse selection does
  // (the views' onMouseUp handles the mouse); a keyboard selection goes through the Challenge button.
  const proseSelectionOf = useSelectionChallenge(!publicMode && popover === null, (nodeId) => {
    const node = findNode(debate?.tree ?? null, nodeId);
    if (node) onProseSelect(node);
  });

  function onProseSelect(node: DebateNode, _event?: MouseEvent) {
    if (publicMode) return;
    const selection = window.getSelection();
    const text = selection?.toString().trim();
    if (!text || text.length < 4) return;
    const range = selection?.getRangeAt(0);
    const rect = range?.getBoundingClientRect();
    if (!rect) return;
    setPopover({ nodeId: node.id, x: rect.left + rect.width / 2, y: rect.top - 8, anchorBottom: rect.bottom, text });
  }

  function canFocusRecommendationNode(targetNodeId: string): boolean {
    return Boolean(findNode(debate?.tree ?? null, targetNodeId));
  }

  function focusRecommendationNode(targetNodeId: string): boolean {
    if (!findNode(debate?.tree ?? null, targetNodeId)) {
      showToast(t(debateChromeCatalog, "debateChrome.toast.recommendationNoLongerVisible"));
      return false;
    }
    setView("tree");
    setSelectedNodeId(targetNodeId);
    setDetailNodeId(targetNodeId);
    return true;
  }

  function rejectActionToken() {
    setActionToken(null);
  }



  // The page is the design's classic workspace (build/app/screens/15-classic.js): the debate's head row under the
  // layout's one top bar, the answer, the four views as tabs, the Visibility card last. Every whole-page swap below is a
  // page that says one thing: the design's statement card (kit.says) in the narrow column.
  // Fatal dead-end ONLY for a definitive error with no data. A transient SSR
  // failure never reaches here: it leaves error null (pending), so it falls
  // through to the loading/connecting state below and the client retries.
  const libraryLink = <Link className="btn out" href="/">{t(chromeCatalog, "chrome.library")}</Link>;
  // The page that takes the place of the debate holds focus on its heading, or for an error on the card itself
  // (keyboard audit 2026-11-12): the ref goes to that element.
  const swapRef = (element: HTMLElement | null) => { pageSwapFocusRef.current = element; };
  if (privateDeletionStatus!==null) {
    return (
      <div className="main narrow cl-page" id="page-content" tabIndex={-1}>
        <div className="cl-nf">
          <SwapCard icon="trash" kind="done" tag="h1" focus="heading" focusRef={swapRef}
            label={t(debateChromeCatalog, "debateChrome.privateDebate")}
            title={privateDeletionStatus==="CLEANED"
              ? t(debateChromeCatalog, "debateChrome.privateDebateDeleted")
              : t(debateChromeCatalog, "debateChrome.privateDebateDeletionProcessing")}
            more={<p className="t2" role="status">{privateDeletionStatus==="CLEANED"
              ? t(debateChromeCatalog, "debateChrome.privateDebateDeletedDetail")
              : t(debateChromeCatalog, "debateChrome.privateDebateDeletionProcessingDetail")}</p>}
            acts={libraryLink} />
        </div>
      </div>
    );
  }
  const aiLine = (
    <p className="ainote cl-ai" role="note" aria-label={t(homeCatalog, "home.aiDisclosure")}>
      <span className="aiBadge" aria-hidden="true">AI</span>
      <span>
        {t(debateChromeCatalog, "debateChrome.aiNoticeLine")}{" "}
        <a className="link" href="/ai-transparency" target="_blank" rel="noopener noreferrer"
          aria-label={t(homeCatalog, "home.aiLinkLabel")}>{t(homeCatalog, "home.aiLink")}</a>
      </span>
    </p>
  );
  if (held || removedByCheck) {
    // Keyboard audit round 4 (2026-11-12): the same two providers as the full page below, so releasing the hold keeps
    // what is around the page instead of rebuilding it under focus.
    return <PositionTitlesContext.Provider value={positionTitles}>
    <DebateTextLocaleProvider value={readQuestionLocale ?? storyLocale}>
    <div className="main wide cl-page">
      <header className="cl-head" id="page-content" tabIndex={-1} data-debate-reference-chrome>
        <div className="stack g12">
          {removedByCheck ? null : <h1 className="h-page" lang={readQuestionLocale ?? storyLocale}
            dir={localeDirection(readQuestionLocale ?? storyLocale)}>{debate?.topic}</h1>}
        </div>
        <div className="cl-tools" />
        {aiLine}
      </header>
      {removedByCheck
        ? <CheckRemovalNotice catalog={homeCatalog} locale={locale} countryHint={crisisCountryHint} onClose={() => window.location.assign("/?tab=yours")} />
        // A content check is really running on the debate, so the card's ring turns (design kit.spot run).
        : <SwapCard icon="shield" kind="tell" run h="h-sec" className="checkingNotice" tag="p" role="status"
            focus="heading" focusRef={swapRef} title={t(publicCatalog, "public.publication.checkingDebate")} />}
    </div>
    </DebateTextLocaleProvider>
    </PositionTitlesContext.Provider>;
  }
  if (error && !debate) {
    const [errorTitle, errorText] = firstSentenceAndRest(error);
    return (
      <div className="main narrow cl-page" id="page-content" tabIndex={-1}>
        <div className="cl-nf">
          <SwapCard icon="warn" kind="bad" h="h-sec" role="alert" className="error" focus="card" focusRef={swapRef}
            title={errorTitle} text={errorText} acts={libraryLink} />
        </div>
      </div>
    );
  }
  if (!debate) {
    // Once the stream is offline for good its progress is no longer known: the plain loading line stays until the new version comes.
    const pending = initialPending && streamState.status !== "offline"
      ? localizedPendingProgressCopy(live, streamState, debateChromeCatalog, locale) : null;
    // Right after Start the loading view already says "Debate accepted · Starting your debate…" (DebateLoadingView). While
    // the run has nothing more to tell than that, the page keeps that same card, so one card stands from the first paint.
    const stillStarting = starting && pending !== null && pending.note === null
      && live.runPhase === "idle" && live.servePhase === "idle" && live.nodeOrder.length === 0;
    return (
      <div className="main narrow cl-page" id="page-content" tabIndex={-1}>
        <div className="cl-nf">
          {stillStarting ? (
            <SwapCard icon="chat" run tag="h1" role="status" focus="heading" focusRef={swapRef}
              label={t(debateChromeCatalog, "debateChrome.loading.accepted")}
              title={t(debateChromeCatalog, "debateChrome.loading.starting")}
              text={t(debateChromeCatalog, "debateChrome.loading.connecting")} />
          ) : <SwapCard icon="chat" run h="h-sec" tag="p" role="status" focus="heading" focusRef={swapRef}
            title={pending === null ? t(debateChromeCatalog, "debateChrome.loading") : pending.title}
            text={pending?.note ?? null} />}
        </div>
      </div>
    );
  }

  const failed = (debate.status || "").toLowerCase() === "failed" || debate.run_state === "FAILED";
  const runStatusText = statusLabel(debate.run_state ?? debate.status, timeCatalog);
  // What state the debate is in, as the design's state line: done, running (with what it is doing), failed, waiting.
  const stateKind: "done" | "run" | "bad" | "wait" = complete ? "done" : failed ? "bad" : generating
    ? (debate.run_state === "WAITING" || debate.run_state === "QUEUED" ? "wait" : "run") : "wait";
  const stateExtra = completionReason !== null
    ? <span role="status" title={completionReason}>{completionReason}</span>
    : generating && progress.pct !== null && progress.label !== "" ? progress.label : null;
  // The debate's own text (topic, claims, arguments) is tagged with the language it was argued
  // in, so a screen reader reads it in that language's voice (components/debateTextLang.tsx).
  const debateTextLocale = readQuestionLocale ?? storyLocale;
  const debateTextDir = localeDirection(debateTextLocale);
  // Each view has a small picture of how it lays the debate out, so a tab is known before it is read (design VIEWS).
  const VIEW_TABS: ReadonlyArray<readonly [DebateView, string, ReactNode]> = [
    ["tree", t(chromeCatalog, "chrome.tree"), <I.map key="i" />],
    ["thread", t(chromeCatalog, "chrome.thread"), <svg key="i" className="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M2.5 3.5h9M4.5 6v6.5h2M4.5 8.5h2M9 8.5h4.5M9 12.5h3" /></svg>],
    ["split", t(chromeCatalog, "chrome.split"), <svg key="i" className="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><rect x="2" y="3" width="5" height="10" rx="1.5" /><rect x="9" y="3" width="5" height="10" rx="1.5" /></svg>],
    ["map", t(chromeCatalog, "chrome.map"), <svg key="i" className="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><rect x="2" y="2.5" width="12" height="4" rx="1.2" /><rect x="2" y="9" width="5" height="4.5" rx="1.2" /><rect x="9.5" y="9" width="4.5" height="4.5" rx="1.2" /></svg>]
  ];
  const chooseView = (next: DebateView) => {
    if (next === "split") setFocusNodeId((current) => current ?? debate.tree?.children[0]?.id ?? debate.tree?.id ?? null);
    setViewSwitched(true);
    setView(next);
  };
  // The "Show set-aside paths" box sits in the bar beside the tabs, on the Tree, once the debate is no longer running.
  const setAsideBox = view === "tree" && !generating ? (
    <label className={cx("chk", showSetAside && "on")}>
      <input type="checkbox" className="srOnly" checked={showSetAside} onChange={(event) => setShowSetAside(event.currentTarget.checked)} />
      <span className="chkBox" aria-hidden="true"><I.tick /></span>
      <span>{t(chromeCatalog, "debateViews.showSetAsidePaths")}</span>
    </label>
  ) : null;
  const viewBar = hasTree ? (
    <div className="cl-bar">
      <div className="tabs" role="group" aria-label={t(chromeCatalog, "chrome.view")}>
        {publicMode && publicOverview ? (
          <button type="button" className={cx("tab", view === "overview" && "on")} aria-pressed={view === "overview"} onClick={() => chooseView("overview")}>
            <span>{t(chromeCatalog, "chrome.overview")}</span>
          </button>
        ) : null}
        {VIEW_TABS.map(([id, label, icon]) => (
          <button key={id} type="button" className={cx("tab", view === id && "on")} aria-pressed={view === id} onClick={() => chooseView(id)}>
            {icon}<span>{label}</span>
          </button>
        ))}
      </div>
      {setAsideBox}
    </div>
  ) : null;
  const openNode = (nodeId: string) => {
    setSelectedNodeId(nodeId);
    setDetailNodeId(nodeId);
  };
  const challengeNodeId = popover?.nodeId ?? null;
  // The place where the tree would be, as an open slot (design ClassicFailed `.cl-none`).
  const noTree = (
    <section className="cl-none" aria-label={t(chromeCatalog, "chrome.tree")}>
      <span className="tile lg" aria-hidden="true"><I.map /></span>
      <p className="t2">{t(debateChromeCatalog, "debateChrome.tree.notProduced")}</p>
    </section>
  );
  const theView = hasTree && debate.tree ? (
    view === "thread" ? (
      <DebateThread
        root={debate.tree}
        expanded={expanded}
        collapsed={collapsed}
        scrutiny={scrutiny}
        v3NodesById={v3NodeById ?? undefined}
        openNodeId={detailNodeId}
        challengeNodeId={challengeNodeId}
        fellNodeIds={fellNodeIds}
        onOpenNode={openNode}
        {...challengeProps}
        onToggleExpand={toggleExpand}
        onToggleCollapse={toggleCollapse}
        onProseSelect={onProseSelect}
        miscCatalog={miscCatalog}
        debateChromeCatalog={debateChromeCatalog}
        composeCatalog={composeCatalog}
      />
    ) : view === "split" ? (
      <DebateSplit
        root={debate.tree}
        focusNodeId={focusNodeId}
        expanded={expanded}
        scrutiny={scrutiny}
        v3NodesById={v3NodeById ?? undefined}
        openNodeId={detailNodeId}
        challengeNodeId={challengeNodeId}
        onFocus={setFocusNodeId}
        onOpenNode={openNode}
        {...challengeProps}
        onToggleExpand={toggleExpand}
        onProseSelect={onProseSelect}
        miscCatalog={miscCatalog}
        debateChromeCatalog={debateChromeCatalog}
        composeCatalog={composeCatalog}
      />
    ) : view === "map" ? (
      <DebateMap
        root={debate.tree}
        focusNodeId={focusNodeId}
        onOpenSplit={openInSplit}
        miscCatalog={miscCatalog}
        debateChromeCatalog={debateChromeCatalog}
        composeCatalog={composeCatalog}
      />
    ) : (
      <DebateCanvas
        root={debate.tree}
        expanded={expanded}
        selectedNodeId={selectedNodeId}
        scrutiny={scrutiny}
        scoringByNodeId={scoringByNodeId}
        scoringErrorsByNodeId={scoringErrorsByNodeId}
        scoreFilterNodeIds={scoreAwareFilterNodeIds}
        v3NodesById={v3NodeById}
        lowStrengthThreshold={lowStrengthThreshold}
        showSetAside={showSetAside}
        openNodeId={detailNodeId}
        challengeNodeId={challengeNodeId}
        fellNodeIds={fellNodeIds}
        canvasRef={(el) => {
          canvasElRef.current = el;
        }}
        onOpenNode={openNode}
        {...challengeProps}
        onToggleExpand={toggleExpand}
        onProseSelect={onProseSelect}
        miscCatalog={miscCatalog}
        debateChromeCatalog={debateChromeCatalog}
        composeCatalog={composeCatalog}
      />
    )
  ) : singleShotResult ? (
    <SingleShotMain result={singleShotResult} catalog={debateChromeCatalog} />
  ) : generating ? (
    // Nothing of the tree has arrived yet: the tray it will fill, with the thread of a debate that is really running.
    <section className="tray cl-view cl-live" aria-label={t(chromeCatalog, "chrome.tree")}>
      <Beam />
      <p className="cl-building" role="status"><State kind="run">{t(debateChromeCatalog, "debateChrome.tree.building")}</State></p>
    </section>
  ) : noTree;
  // "Also raised, not debated" (owner; the public page shows it in its own answer), in the question's language.
  const alsoRaised = publicMode || !storyLocaleReady || mapView === null
    ? null
    : <AlsoRaisedPanel view={mapView} catalog={storyCatalog} locale={storyLocale} />;
  // The answer: its story once there is one; before it (or with none), the composed answer on the same slab.
  const answerArea = storyView !== null ? (
    <StoryPanel view={storyView} catalog={storyCatalog} locale={storyLocale} alsoRaised={alsoRaised} />
  ) : failed && !synthesisStreaming && !debate.synthesis ? null : (
    <SynthesisPanel
      ready={complete}
      pending={generating}
      streaming={synthesisStreaming}
      structured={Boolean(
        // UI-01: V3 supplies no strongest-pro/strongest-con projections, so
        // a served answer with neither renders in V2's own verdict-led
        // "structured" mode instead of two forever-"Pending" stance cards.
        debate?.synthesis && !strongestCon.trim() && (synthesisSections.length > 0 || !strongestPro.trim())
      )}
      proClaim={strongestPro}
      conClaim={strongestCon}
      verdict={verdict}
      verdictGate={
        process.env.NEXT_PUBLIC_VERDICT_FIRST_UI === "true" ? debate.synthesis?.verdict_gate : undefined
      }
      meta={synthesisMeta}
      lean={lean}
      sections={synthesisSections}
      floor={floorView}
      catalog={debateDrawersCatalog}
      title={t(storyCatalog, "public.story.panelTitle")}
      titleLang={storyLocale}
      after={alsoRaised === null ? null : <div className="cl-sub one">{alsoRaised}</div>}
    />
  );
  // A debate that failed says so first, on the statement card; the place of a tree it never made is an open slot beside it.
  // A tree that holds only the question is no tree: nothing was argued, so the slot stands beside the card and no view
  // tabs follow (design ClassicFailed).
  const failedBare = failed && (debate.tree?.children?.length ?? 0) === 0 && !singleShotResult;
  const failure = failed && error ? (() => {
    const [failTitle, failText] = firstSentenceAndRest(error);
    return (
      <div className={failedBare ? "cl-fail" : "cl-fail one"}>
        <Says icon="warn" kind="bad" h="h-sec" role="alert" className="error"
          title={failTitle} text={failText ?? undefined}
          acts={<Link className="btn cta" href="/debates">{t(chromeCatalog, "chrome.startRound")}</Link>} />
        {failedBare ? noTree : null}
      </div>
    );
  })() : null;
  const tools = (
    <div className="cl-tools">
      {publicMode ? <span className="tag">{t(chromeCatalog, "chrome.publicViewLocked")}</span> : null}
      {hasArtifacts && !publicMode ? (
        <button type="button" className="btn out sm" aria-label={t(chromeCatalog, "chrome.workspace")} onClick={() => setWorkspaceOpen(true)}>{t(chromeCatalog, "chrome.workspace")}</button>
      ) : null}
      {honestyAvailable ? (
        <button type="button" className="btn out sm" aria-label={t(chromeCatalog, "chrome.honesty")} onClick={() => setHonestyOpen(true)}>{t(chromeCatalog, "chrome.honesty")}</button>
      ) : null}
      {answerExport.available ? (
        <a className="btn out sm" href={answerExport.href} download={answerExport.filename} title={answerExport.label} aria-label={t(chromeCatalog, "chrome.export")} onClick={() => showToast(answerExport.toast)}>
          <I.download />{t(chromeCatalog, "chrome.export")}
        </a>
      ) : !publicMode && answerExport.reason === "LEDGER_DIGEST_PENDING" ? (
        // The answer is served and the ledger digest Export needs is being read: the button's own box, unseen and
        // out of reach, keeps its place, so Export does not push Honesty and "?" aside when it comes. Still no
        // affordance before the digest is in hand (the dual gate above); a refused read gives the room back.
        <span className="btn out sm cl-hold" aria-hidden="true"><I.download />{t(chromeCatalog, "chrome.export")}</span>
      ) : null}
      <button type="button" className="ibtn" aria-label={t(chromeCatalog, "chrome.howItWorks")} onClick={() => setGuideOpen(true)}><I.help /></button>
    </div>
  );
  const viewPart = failure !== null && failedBare ? null : (
    <>
      {viewBar}
      <div key={view} className={viewSwitched ? "rise" : undefined}>{theView}</div>
    </>
  );
  return (
    <PositionTitlesContext.Provider value={positionTitles}>
    <DebateTextLocaleProvider value={debateTextLocale}>
    <div
      className="main wide cl-page"
      data-public-mode={publicMode ? "true" : "false"}
      data-scoring-state={scoringState.status}
      data-scoring-enabled={true}
      data-scoring-visibility={scoringVisibility.kind}
      data-scoring-node-count={scoringByNodeId.size}
      data-adaptive-depth-dry-run-state={adaptiveDepthDryRunState.status}
    >
      {/* ---- the debate's head row: the question, its state, the page's own tools, the AI line. The held page draws the
          same row in the same place, so releasing the hold keeps what had focus in it (keyboard audit round 4, C7). ---- */}
      <header className="cl-head" id="page-content" tabIndex={-1} data-debate-reference-chrome>
        <div className="stack g12">
          <h1 className="h-page" lang={debateTextLocale} dir={debateTextDir}>{debate.topic}</h1>
          {/* While the debate runs, the state's mark beats (design k.state run): progress with no number. It is busy and
              says what it is doing ("Models arguing"), or only that it runs while the tree's size is not known yet. */}
          <State kind={stateKind} extra={stateExtra} aria-hidden={completionReason === null ? "true" : undefined}
            aria-busy={generating ? "true" : undefined}
            data-progress={generating ? (progress.pct === null ? "indeterminate" : "live") : undefined}>{runStatusText}</State>
        </div>
        {tools}
        {aiLine}
      </header>
      <p className="srOnly" role="status">{runStatusText}</p>

      {publicMode && publicHeader ? publicHeader : null}

      {/* ---- verdict-first banner (flag-gated: NEXT_PUBLIC_VERDICT_FIRST_UI) ---- */}
      {!publicMode && process.env.NEXT_PUBLIC_VERDICT_FIRST_UI === "true" ? <VerdictBanner verdict={debate.verdict} catalog={debateDrawersCatalog} debateChromeCatalog={debateChromeCatalog} /> : null}

      <div className="cl-notes">
        {/* The owner's page sends the line that keeps a dismissed offer unseen (page.tsx), so its server draws the offer. */}
        <QuestionLanguageOffer questionLocale={questionLocale} interfaceLocale={locale} catalog={chromeCatalog} serverDrawn={!publicMode} />
        {/* Budget spec §2.11: sentence C, with its start time, as a notice of its own under the head row. */}
        {waitingStart !== null ? (
          <div className="note tell debateWaitingNotice" role="status">
            <I.clock />
            <div><p>
              {waitingOnOwnDebates ? (
                t(debateChromeCatalog, "debateChrome.status.waitingOwnDebates")
              ) : (
                <ResetSentence
                  text={t(debateChromeCatalog, "debateChrome.status.waiting", { time: RESET_TIME_MARK })}
                  at={waitingStart}
                  locale={locale}
                />
              )}
            </p></div>
          </div>
        ) : null}
        {error && failure === null ? (
          <div className="note bad debateError" role="alert"><I.warn /><div><p>{error}</p></div></div>
        ) : null}
      </div>

      {/* ---- the answer first, then the views (the page arrives once: the answer, then the view) ---- */}
      {publicMode && view === "overview" && publicOverview ? (
        <>
          {viewBar}
          {publicOverview({ onDetails: () => setHonestyOpen(true), onRead: openNode })}
        </>
      ) : (
        <div className={storyAtArrival ? "rise cl-arrive" : "rise cl-arrive cl-late"}>
          {failure ?? answerArea}
          {failure !== null && !failedBare ? answerArea : null}
          {viewPart}
        </div>
      )}

      {debate && !publicMode ? <PublicationControl
        runId={actingRunRef}
        onPrivateDeletion={purgePrivateDebate}
        onRemovedByCheck={() => { void contractClient.takeRemovalNotice().then((taken) => {
          if (taken.notice) showRemovalNotice();
        }).catch((failure) => {
          setDebate(null);
          setError(requestFailureMessage("DEBATE_READ", failure, debateChromeCatalog));
        }); }}
        catalog={publicCatalog}
        freePlanNotice={ownerOnFree ? freePublicNotice : null}
        deleteEndings={deleteEndings}
      /> : null}

      {/* ---- what opens over the page ---- */}
      {detailNode ? (
        <NodeDetailDrawer
          node={detailNode}
          v3={v3NodeById?.get(detailNode.id)}
          // Why this card has no score, as the Tree's pill says it only in a tooltip (keyboard audit 2026-11-12).
          scoreAbsence={v3ScoreAbsenceOf(v3NodeScoreState(detailNode, v3NodeById))}
          // Owner-only stop causes never reach a public pill, even if an answer
          // were ever loaded in public mode: the public pill reads the neutral words.
          conditionRecords={publicMode ? [] : answer?.condition_mark_records ?? []}
          scoring={scoringByNodeId.get(detailNode.id)}
          scoringError={scoringErrorsByNodeId.get(detailNode.id)}
          feedbackSummary={feedbackSummaryByNodeId.get(detailNode.id)}
          currentUserFeedback={currentUserFeedbackByNodeId.get(detailNode.id)}
          lifecycleDecision={lifecycleDecisionByNodeId.get(detailNode.id)}
          token={publicMode ? null : actionToken}
          onClose={() => {
            drawerReturnFocusRef.current = nodeFocusTarget(detailNode.id);
            setDetailNodeId(null);
          }}
          returnFocusRef={drawerReturnFocusRef}
          {...(publicMode
            ? {}
            : { onChallenge: (anchor: HTMLElement, text: string) => openChallenge(detailNode, anchor, text) })}
          onFocusRecommendationNode={focusRecommendationNode}
          canFocusRecommendationNode={canFocusRecommendationNode}
          onQueued={() => {
            showToast(t(debateChromeCatalog, "debateChrome.toast.regenerationQueued"));
            refresh();
          }}
          onError={(message) => setError(message)}
          onAuthRejected={rejectActionToken}
          catalog={debateDrawersCatalog}
          miscCatalog={miscCatalog}
          debateChromeCatalog={debateChromeCatalog}
          composeCatalog={composeCatalog}
        />
      ) : null}

      {popover ? (
        <ChallengePopover
          state={popover}
          anchorBottom={popover.anchorBottom}
          hang={popover.hang}
          part={popover.part}
          returnFocus={() => nodeFocusTarget(popover.nodeId)}
          onClose={() => setPopover(null)}
          onChoose={(_actionKey, part) => {
            // The drawer and the popover close in this commit; when the control that opened the
            // drawer has left the page ("Open target"), the investigation opens from, and returns
            // focus to, the argument's control in the view now shown.
            drawerReturnFocusRef.current = nodeFocusTarget(popover.nodeId);
            setScrutiny((current) => ({ ...current, [popover.nodeId]: "working" }));
            setInvestigation({ nodeId: popover.nodeId, status: "working", flagged: part ?? popover.text });
            setDetailNodeId(null);
            setPopover(null);
          }}
          catalog={debateDrawersCatalog}
          composeCatalog={composeCatalog}
        />
      ) : null}

      {investigation ? (
        <InvestigationDrawer
          node={findNode(debate.tree, investigation.nodeId)}
          status={investigation.status}
          flagged={investigation.flagged}
          onClose={() => {
            investigationReturnFocusRef.current = nodeFocusTarget(investigation.nodeId);
            setInvestigation(null);
          }}
          returnFocusRef={investigationReturnFocusRef}
          onResolve={(status) => {
            setScrutiny((current) => ({ ...current, [investigation.nodeId]: status }));
            setInvestigation((current) => (current ? { ...current, status } : current));
          }}
          onClear={() => {
            investigationReturnFocusRef.current = nodeFocusTarget(investigation.nodeId);
            setScrutiny((current) => {
              const next = { ...current };
              delete next[investigation.nodeId];
              return next;
            });
            setInvestigation(null);
          }}
          catalog={debateDrawersCatalog}
          composeCatalog={composeCatalog}
        />
      ) : null}

      {workspaceOpen ? (
        <DebateWorkspaceDrawer
          debate={debate}
          singleShot={singleShotResult}
          onClose={() => setWorkspaceOpen(false)}
          catalog={debateDrawersCatalog}
        />
      ) : null}

      {honestyOpen && publicMode ? renderPublicHonesty?.(() => setHonestyOpen(false)) : null}

      {honestyOpen && !publicMode && answer ? (
        <AnswerHonestyDrawer
          answer={answer}
          live={live}
          ledgerDigest={ledgerDigest}
          ledgerError={ledgerError}
          inspection={inspection}
          inspectionError={inspectionError}
          onShowInspection={() => void showInspection()}
          onUnlinkMemory={() => void unlinkMemory()}
          actionState={honestyActionState}
          investigationInput={investigationInput}
          onInvestigationInput={(gapRef, value) =>
            setInvestigationInput((current) => ({ ...current, [gapRef]: value }))
          }
          onRecordInvestigation={(gap) => void recordInvestigation(gap)}
          answerExport={answerExport}
          token={actionToken}
          onClose={() => setHonestyOpen(false)}
          catalog={miscCatalog}
          debateChromeCatalog={debateChromeCatalog}
          composeCatalog={composeCatalog}
          publicCatalog={publicCatalog}
          floorShown={floorView !== null}
        />
      ) : null}

      {guideOpen ? <GuideModal onClose={() => setGuideOpen(false)} catalog={debateDrawersCatalog} /> : null}

      {toast ? <Toast message={toast} /> : null}
    </div>
    </DebateTextLocaleProvider>
    </PositionTitlesContext.Provider>
  );
}

/**
 * The first sentence of a message and the rest of it, so a statement card can lead with what happened and say what to
 * do under it (design ClassicFailed). A message of one sentence stays whole; the rest is null.
 */
export function firstSentenceAndRest(message: string): readonly [string, string | null] {
  const match = /^(.+?[.!?。！？])(\s+|(?<=[。！？]))(\S[\s\S]*)$/u.exec(message.trim());
  if (match === null) return [message, null];
  return [match[1]!, match[3]!];
}

function formatDebugValue(
  value: string | number | boolean | null | undefined,
  catalog: MessageCatalog = debateChromeEnglish
): string {
  if (value === null || value === undefined || value === "") {
    return t(catalog, "debateChrome.scoring.unavailable");
  }
  if (typeof value === "boolean") {
    return t(catalog, value ? "debateChrome.scoring.yes" : "debateChrome.scoring.no");
  }
  return String(value);
}

function formatCacheDebug(
  cache: DebateScoringResponse["cache"],
  catalog: MessageCatalog = debateChromeEnglish
): string {
  if (!cache) return t(catalog, "debateChrome.scoring.unavailable");
  const base = t(
    catalog,
    cache.hit ? "debateChrome.scoring.cacheHit" : "debateChrome.scoring.cacheMiss"
  );
  const staleReason = cache.stale?.reason;
  if (!staleReason) return base;
  return t(catalog, "debateChrome.scoring.cacheStale", { base, reason: staleReason });
}




export function ScoringDiagnosticsDrawer({
  scoringState,
  refreshState,
  onClose,
  catalog = debateChromeEnglish
}: {
  scoringState: ScoringAsyncState;
  refreshState: ScoringRefreshState;
  onClose: () => void;
  catalog?: MessageCatalog;
}) {
  const dialogRef = useDialogSurface<HTMLElement>(onClose);
  const data = scoringState.data;
  const error = refreshState.error || scoringState.error || data?.reason ||
    t(catalog, "debateChrome.error.noScoringError");
  const rows: Array<[string, string | number | boolean | null | undefined]> = [
    [t(catalog, "debateChrome.scoring.frontendState"), scoringState.status],
    [t(catalog, "debateChrome.scoring.refreshState"), refreshState.status],
    [t(catalog, "debateChrome.scoring.payloadStatus"), data?.status],
    [t(catalog, "debateChrome.scoring.provider"), data?.model_metadata?.provider],
    [t(catalog, "debateChrome.scoring.model"), data?.model_metadata?.model],
    [t(catalog, "debateChrome.scoring.checkedAt"), data?.model_metadata?.checked_at],
    [t(catalog, "debateChrome.scoring.generatedAt"), data?.generated_at],
    [t(catalog, "debateChrome.scoring.producer"), data?.producer],
    [t(catalog, "debateChrome.scoring.cache"), formatCacheDebug(data?.cache, catalog)],
    [t(catalog, "debateChrome.scoring.currentClaims"), data?.node_ids?.length],
    [t(catalog, "debateChrome.scoring.scoredClaims"), data?.scored_node_count],
    [t(catalog, "debateChrome.scoring.skippedClaims"), data?.skipped_node_count],
    [t(catalog, "debateChrome.scoring.truncated"), data?.truncated],
    [t(catalog, "debateChrome.scoring.callCount"), t(catalog, "debateChrome.scoring.notExposedByApi")],
    [t(catalog, "debateChrome.scoring.latency"), t(catalog, "debateChrome.scoring.notExposedByApi")],
    [t(catalog, "debateChrome.scoring.error"), error]
  ];

  // The design's drawer (build/app/screens/15-classic.js): the head band with a tile, the rows as a key and value list.
  return (
    <>
      <div className="scrim cl-over" onClick={onClose} />
      <aside
        ref={dialogRef}
        tabIndex={-1}
        className="drawer cl-d"
        role="dialog"
        aria-modal
        aria-label={t(catalog, "debateChrome.scoring.diagnostics")}
      >
        {/* A Tab stop of its own: the body is what scrolls (keyboard audit 2026-11-12). */}
        <div className="stack g24 cl-dBody" data-drawer-body tabIndex={0} role="region" aria-label={t(catalog, "debateChrome.scoring.diagnostics")}>
          <header className="cl-dh">
            <span className="tile" aria-hidden="true"><I.gear /></span>
            <div className="stack g4 grow">
              <h2 className="h-sec">{t(catalog, "debateChrome.scoring.diagnostics")}</h2>
              <p className="sm mut">{t(catalog, "debateChrome.scoring.developerDiagnostics")}</p>
            </div>
            <button type="button" className="ibtn bare" onClick={onClose} aria-label={t(catalog, "debateChrome.scoring.close")}>
              <I.x />
            </button>
          </header>
          <p className="sm t2">{t(catalog, "debateChrome.scoring.diagnosticsHint")}</p>
          <dl className="kv cl-kv sm">
            {rows.map(([label, value]) => (
              <div key={label} style={{ display: "contents" }}>
                <dt>{label}</dt>
                <dd>{formatDebugValue(value, catalog)}</dd>
              </div>
            ))}
          </dl>
        </div>
      </aside>
    </>
  );
}



function SingleShotMain({
  result,
  catalog = debateChromeEnglish
}: {
  result: SingleShotResult;
  catalog?: MessageCatalog;
}) {
  return (
    // An older format the engine no longer makes, drawn with the design's parts: the answer on the slab, the two
    // strongest cases and the two lists in panels. It is a tray in the page and the page scrolls it, so it is a named
    // region and no longer a scroll box that needed a Tab stop of its own (keyboard audit 2026-11-12).
    <section className="tray cl-view" role="region" aria-label={t(catalog, "debateChrome.singleShot.result")}>
      <div className="slab cl-ans" data-ai-generated="true">
        <div className="stack g16">
          <h2 className="q big">{result.final_text}</h2>
          <p className="lead t2">{result.global_winner.reason}</p>
        </div>
        <div className="stack g16">
          <div className="stack g4"><h3 className="b">{t(catalog, "debateChrome.singleShot.strongestPro")}</h3><p className="t2">{result.strongest_pro}</p></div>
          <div className="stack g4"><h3 className="b">{t(catalog, "debateChrome.singleShot.strongestCon")}</h3><p className="t2">{result.strongest_con}</p></div>
          <p className="sm mut">{result.model_id}</p>
        </div>
      </div>
      <div className="grid2 cl-sides" data-ai-generated="true">
        <div className="panel stack g8">
          <h3 className="h-sec cl-for">{t(catalog, "debateChrome.singleShot.pros", { count: result.pros.length })}</h3>
          <ul className="rows">{result.pros.map((item, index) => <li key={`${index}-${item}`} className="rowi t2">{item}</li>)}</ul>
        </div>
        <div className="panel stack g8">
          <h3 className="h-sec cl-con">{t(catalog, "debateChrome.singleShot.cons", { count: result.cons.length })}</h3>
          <ul className="rows">{result.cons.map((item, index) => <li key={`${index}-${item}`} className="rowi t2">{item}</li>)}</ul>
        </div>
      </div>
    </section>
  );
}

/**
 * A page that says one thing, in place of the debate (design kit.says, as in build/app/screens/15-classic.js ClassicFailed
 * and ClassicNotFound): the round mark, a small label, the sentence, a line, the way on. Unlike the kit's, it can hand
 * its heading or the card itself to the page, which moves focus there when the page swaps (keyboard audit 2026-11-12).
 * `mid` centres it in the narrow column; the held page sets it under the question, so it is not centred there.
 */
function SwapCard({ icon, kind = "pair", run = false, label, title, text = null, more, acts, h = "h-page", tag = "h2", role, className, focus, focusRef }: {
  icon: IconName; kind?: TileKind; run?: boolean; label?: ReactNode; title: ReactNode; text?: ReactNode | null; more?: ReactNode;
  acts?: ReactNode; h?: "h-page" | "h-sec"; tag?: "h1" | "h2" | "p"; role?: "status" | "alert"; className?: string;
  focus: "heading" | "card"; focusRef: (element: HTMLElement | null) => void;
}) {
  const Tag = tag;
  return (
    <section className={cx("says panel lg lit crest", className !== "checkingNotice" && "mid", className)} role={role}
      tabIndex={focus === "card" ? -1 : undefined} ref={focus === "card" ? focusRef : undefined}>
      <Spot icon={icon} kind={kind} run={run} />
      <div className="saysT">
        {label ? <p className="sm mut">{label}</p> : null}
        <Tag className={h} tabIndex={focus === "heading" ? -1 : undefined} ref={focus === "heading" ? focusRef : undefined}>{title}</Tag>
        {text ? <p className="t2">{text}</p> : null}
        {more}
        {acts ? <div className="saysA">{acts}</div> : null}
      </div>
    </section>
  );
}
