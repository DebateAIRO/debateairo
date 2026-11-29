"use client";

import { useEffect, useRef, useState } from "react";
import type { MouseEvent, ReactNode, RefObject } from "react";
import { nodeGenerations } from "@/lib/api";
import type {
  CurrentUserFeedbackVote,
  DebateNode,
  Generation,
  LifecycleDecision,
  NodeFeedbackSummary,
  NodeScoringError,
  NodeScoringPayload
} from "@/lib/types";
import { roleOf } from "@/lib/debatePresentation";
import { isAbandonedArgumentStatus } from "@/lib/debateTreeUtils";
import {
  formatRecommendationAction,
  manualInvestigationActionState,
  recommendationTargetClaimId,
  selectAdditionalRecommendations,
  selectTopRecommendation
} from "@/lib/recommendation";
import { ModelMetaLine } from "@/components/ModelPresentation";
import { ScoringErrorBoundary } from "@/components/ScoringErrorBoundary";
import type { Answer } from "@debateai/contract";
import { DEBATE_SHAPE_MARKS, ENGINE_MARKS } from "@debateai/kernel";
import type { ContractNode } from "@/lib/v3/adapter";
import type { V3NodeScoreAbsence } from "@/lib/v3/adapter";
import { v3NodeHonestyRows, v3NodeScoreState, v3ScoreAbsenceOf, wayOfKnowingLabel } from "@/lib/v3/adapter";
import { abstentionKindLabel, markLabelFromRecords } from "@/lib/v3/labels";
import { formatScorePercent, formatStrengthPill } from "@/lib/scoringFormat";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { t, tPlural, type MessageCatalog } from "@/lib/i18n/translate";
import debateDrawersEnglish from "@/messages/en/debateDrawers.json";
import miscEnglish from "@/messages/en/misc.json";
import debateChromeEnglish from "@/messages/en/debateChrome.json";
import composeEnglish from "@/messages/en/compose.json";
import { useDialogSurface } from "@/components/dialogSurface";
import { useDebateTextLang } from "@/components/debateTextLang";
import { I, Note, cx } from "@/components/ui/kit";
import { Fold } from "@/components/ui/live";

function isSetAsidePath(node: DebateNode): boolean {
  const pathStatus = node.path_status?.trim().toLowerCase();
  const stoppingStatus = node.stopping_status?.trim().toLowerCase();
  return (
    pathStatus === "abandoned" ||
    stoppingStatus === "abandon" ||
    stoppingStatus === "abandoned"
  );
}

/** Debate shape P2c (rulings C-TONE, C-DRAWER): the twelve shape marks (R3 added the answer check's four) are information, not a dispute. */
const SHAPE_MARKS: ReadonlySet<string> = new Set<string>(DEBATE_SHAPE_MARKS);

/**
 * R2a (Ruling W1, Ruling (A7 Minors) 1): engine 2's four marks carry no raw code as a tooltip either. A point a
 * second AI model could not check reads like an under-explored one (gold); the three verdict marks are information.
 */
const ENGINE_MARK_TONES: Readonly<Record<string, "gold" | "neutral">> = Object.freeze({
  "VERDICT-JUDGE-MISSING": "neutral",
  "VERDICT-JUDGES-UNAVAILABLE": "neutral",
  "VERDICT-VOTES-IGNORED": "neutral",
  "UNASSESSED-AT-REDUCED-WEIGHT": "gold"
} satisfies Record<(typeof ENGINE_MARKS)[number], "gold" | "neutral">);

const DECISION_KIND_LABEL_KEYS: Record<string, string> = {
  continue: "debateDrawers.node.decisionContinue",
  deepen: "debateDrawers.node.decisionDeepen",
  seek_evidence: "debateDrawers.node.decisionSeekEvidence",
  challenge: "debateDrawers.node.decisionChallenge",
  abandon: "debateDrawers.node.decisionAbandon",
  reopen: "debateDrawers.node.decisionReopen"
};

// Why a card has no score, in plain words: the pill's own tooltip names internals (keyboard audit 2026-11-12).
const NO_SCORE_KEYS: Readonly<Record<V3NodeScoreAbsence, string>> = {
  QUESTION_CARD_IS_NOT_A_NODE: "debateDrawers.node.noScore.question",
  NO_SERVED_ANSWER: "debateDrawers.node.noScore.notYet",
  NODE_ABSENT_FROM_SERVED_ANSWER: "debateDrawers.node.noScore.notInAnswer"
};

function decisionKindLabel(catalog: MessageCatalog, decision: string): string {
  const key = DECISION_KIND_LABEL_KEYS[decision];
  return key ? t(catalog, key) : decision;
}

/** A catalogue line that joins its parts with " · " (the design writes no middle dots): its parts, side by side. */
function Parts({ text, className, ...hooks }: { text: string; className?: string } & { [hook: `data-${string}`]: string | boolean | undefined }) {
  return (
    <p className={cx("cl-parts", className)} {...hooks}>
      {text.split(/\s+·\s+/u).map((part, index) => <span key={index}>{part}</span>)}
    </p>
  );
}

/**
 * W5a: honest causality phrasing for a node's latest lifecycle decision.
 * childSpawnCount > 0 is the ground truth for "this decision caused growth"
 * (see coordinator serialization.py's _decision_outcome) -- only then may the
 * copy say the expansion HAPPENED BECAUSE of the decision. Every other
 * decision (annotate-only, scalar-grounded, budget/capacity refused) steered
 * nothing, so the copy stays in "noted" register, never implying causation.
 */
function pathDecisionCopy(catalog: MessageCatalog, decision: LifecycleDecision): string {
  const reason = decision.reason?.trim();
  const kind = decisionKindLabel(catalog, decision.decision);
  if (decision.childSpawnCount > 0) {
    return reason
      ? t(catalog, "debateDrawers.node.pathExpandedWithReason", { reason, kind })
      : t(catalog, "debateDrawers.node.pathExpanded", { kind });
  }
  return reason
    ? t(catalog, "debateDrawers.node.pathNotedWithReason", { kind, reason })
    : t(catalog, "debateDrawers.node.pathNoted", { kind });
}

/**
 * The argument drawer (design 15-classic `pointDrawer`): a band across its top with a tile that wears the point's side
 * (blue For, orange Against, grey for a position), who made it and how it is known, and the claim; then the argument,
 * Challenge, and the technical record as folds. The drawer holds still; its body is what scrolls, a Tab stop of its own.
 * Removed with the redesign (they never worked): Regenerate (always switched off), the scoring feedback's UP and DOWN
 * (switched off), and the history line that always said there was none. The history still shows when there is one.
 */
export function NodeDetailDrawer({
  node,
  v3,
  scoreAbsence,
  scoring,
  scoringError,
  feedbackSummary: _feedbackSummary,
  currentUserFeedback: _currentUserFeedback,
  lifecycleDecision,
  token,
  onClose,
  onChallenge,
  onFocusRecommendationNode,
  canFocusRecommendationNode,
  onQueued: _onQueued,
  onError: _onError,
  onAuthRejected: _onAuthRejected,
  catalog = debateDrawersEnglish,
  miscCatalog = miscEnglish,
  debateChromeCatalog = debateChromeEnglish,
  composeCatalog = composeEnglish,
  conditionRecords = [],
  returnFocusRef
}: {
  node: DebateNode;
  /**
   * UI-01 additive: the V3 contract node behind this claim card. V2's drawer
   * has no home for V3's per-node honesty (way of knowing, labeled scores
   * with replay handles, restatement check, defeater obligation, condition
   * marks, abstention, freshness) — DR-145's no-honesty-regression law puts
   * it here, rendered with the drawer's own section vocabulary.
   */
  v3?: ContractNode;
  /**
   * Why the card carries no V3 number, when it carries none (keyboard audit 2026-11-12, DEB1-11): the Tree's "no
   * score" pill gives the reason only in a tooltip, so the drawer says it. The page knows which reason it is; with
   * none handed over, the drawer can tell only the question card's.
   */
  scoreAbsence?: V3NodeScoreAbsence;
  scoring?: NodeScoringPayload;
  scoringError?: NodeScoringError;
  /** Kept for the page's call; the switched-off feedback buttons that showed it are gone with the redesign. */
  feedbackSummary?: NodeFeedbackSummary;
  /** Kept for the page's call; the switched-off feedback buttons that showed it are gone with the redesign. */
  currentUserFeedback?: CurrentUserFeedbackVote;
  lifecycleDecision?: LifecycleDecision;
  token: string | null;
  onClose: () => void;
  onChallenge?: (anchor: HTMLElement, text: string) => void;
  onFocusRecommendationNode: (targetClaimId: string) => boolean;
  canFocusRecommendationNode: (targetClaimId: string) => boolean;
  /** Kept for the page's call: Regenerate, which reported here, never worked and is gone with the redesign. */
  onQueued: () => void;
  /** Kept for the page's call (see onQueued). */
  onError: (message: string) => void;
  /** Kept for the page's call (see onQueued). */
  onAuthRejected: () => void;
  catalog?: MessageCatalog;
  /** The interface locale's `misc` catalogue, for the model identity lines and the scoring fallback. */
  miscCatalog?: MessageCatalog;
  /** The interface locale's `debateChrome` catalogue: condition and abstention labels. */
  debateChromeCatalog?: MessageCatalog;
  /** The interface locale's `compose` catalogue: way of knowing, V3 honesty rows, recommendations, model family. */
  composeCatalog?: MessageCatalog;
  /**
   * The answer's condition-mark records (Task M6, fix round 2): a node's mark is
   * worded by the answer's record for it, so a stop's mark says which stop it
   * was. Empty on the public page, whose snapshot carries no records.
   */
  conditionRecords?: readonly Pick<Answer["condition_mark_records"][number], "mark" | "reason">[];
  /**
   * Where focus goes on close when the control that opened the drawer has left the page —
   * "Open target" switches the view underneath, which unmounts it.
   */
  returnFocusRef?: RefObject<HTMLElement | null>;
}) {
  const dialogRef = useDialogSurface<HTMLElement>(onClose, returnFocusRef);
  // "Open target" swaps the argument under the open drawer and can unmount the button that was
  // pressed, so focus goes back to the top of the drawer, as when it opened, and it reads the new
  // argument from the start. Not on mount: the dialog helper puts initial focus there itself.
  const shownNodeId = useRef(node.id);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (shownNodeId.current === node.id) return;
    shownNodeId.current = node.id;
    const dialog = dialogRef.current;
    if (dialog === null) return;
    // The body is the drawer's scroller; the panel itself does not scroll.
    if (bodyRef.current !== null) bodyRef.current.scrollTop = 0;
    dialog.focus();
  }, [node.id, dialogRef]);
  const { locale, catalog: chromeCatalog } = useChromeI18n();
  const textLang = useDebateTextLang();
  // The question card is never a scored node, whatever the page has loaded; any other card's reason is the page's to give.
  const noScoreReason = scoreAbsence ?? (node.node_type === "ROOT_CLAIM" ? v3ScoreAbsenceOf(v3NodeScoreState(node, null)) : undefined);
  const role = roleOf(node);
  const generation = node.active_generation;
  const isAbandoned = isAbandonedArgumentStatus(node.status);
  const stoppingReason = (node.stopping_reason_human ?? node.stopping_reason)?.trim();
  const claimIsAi = node.node_type === "ROOT_CLAIM" ? undefined : "true";

  const [history, setHistory] = useState<Generation[]>([]);
  const [selectedVersion, setSelectedVersion] = useState(0);
  const [compareOn, setCompareOn] = useState(false);
  const [focusFailedTargetNodeId, setFocusFailedTargetNodeId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (!token) {
      setHistory([]);
      return;
    }
    nodeGenerations(node.id, token)
      .then((items) => {
        if (active) setHistory(items);
      })
      .catch(() => {
        if (active) setHistory([]);
      });
    return () => {
      active = false;
    };
  }, [node.id, token]);

  useEffect(() => {
    setFocusFailedTargetNodeId(null);
  }, [node.id, scoring]);

  function selectProse(event: MouseEvent) {
    if (!onChallenge) return;
    const selection = window.getSelection();
    const text = selection?.toString().trim();
    if (!text || text.length < 4) return;
    onChallenge(event.currentTarget as HTMLElement, text);
  }

  function recommendationTargetButton(recommendation: NodeScoringPayload["recommended_investigations"][number]) {
    const targetClaimId = recommendationTargetClaimId(recommendation);
    const canFocusTarget = Boolean(targetClaimId && canFocusRecommendationNode(targetClaimId));
    return (
      <span className="stack g4">
        <button
          type="button"
          className="btn out sm"
          disabled={!targetClaimId || !canFocusTarget}
          aria-label={t(catalog, canFocusTarget
            ? "debateDrawers.node.openRecommendedTargetClaim"
            : "debateDrawers.node.recommendedTargetUnavailable")}
          onClick={() => {
            if (!targetClaimId || !canFocusTarget) return;
            if (onFocusRecommendationNode(targetClaimId) === false) {
              setFocusFailedTargetNodeId(targetClaimId);
            } else {
              setFocusFailedTargetNodeId(null);
            }
          }}
        >
          {t(catalog, canFocusTarget
            ? "debateDrawers.recommendations.openTarget"
            : "debateDrawers.recommendations.targetUnavailable")}
        </button>
        {targetClaimId && !canFocusTarget ? (
          <span className="sm mut" role="status">
            {t(catalog, "debateDrawers.node.targetNotVisible")}
          </span>
        ) : null}
        {targetClaimId && focusFailedTargetNodeId === targetClaimId ? (
          <span className="sm mut" role="status">
            {t(catalog, "debateDrawers.node.targetFocusFailed")}
          </span>
        ) : null}
      </span>
    );
  }

  const current = history[selectedVersion];
  // The tile on a point's own drawer wears its side, as its label does: blue For, orange Against, grey for a position.
  const sideTile = role === "pro" ? "cl-tFor" : role === "con" ? "cl-tCon" : "";
  const sideWord = role === "pro"
    ? <span className="stance pro">{t(chromeCatalog, "debateViews.sideFor")}</span>
    : role === "con"
      ? <span className="stance con">{t(chromeCatalog, "debateViews.sideAgainst")}</span>
      : null;
  const dialogName = t(catalog, "debateDrawers.node.argumentDetail");

  return (
    <>
      <div className="scrim cl-over" data-drawer-scrim onClick={onClose} />
      <aside
        className="drawer cl-d"
        data-drawer-panel
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal
        aria-label={dialogName}
      >
        {/* A Tab stop of its own: the body is what scrolls (keyboard audit 2026-11-12). */}
        <div className="stack g24 cl-dBody" data-drawer-body ref={bodyRef} tabIndex={0} role="region" aria-label={dialogName}>
          <header className="cl-dh top">
            <span className={cx("tile", sideTile)} aria-hidden="true"><I.chat /></span>
            <div className="stack g4 grow">
              <div className="cl-ptTop">
                {sideWord}
                {generation || node.maker !== undefined ? (
                  <ModelMetaLine
                    modelId={generation?.model_id ?? null}
                    maker={node.maker}
                    className="sm mut"
                    catalog={miscCatalog}
                    composeCatalog={composeCatalog}
                  />
                ) : null}
                {v3 ? <span className="tag" data-drawer-way-of-knowing>{wayOfKnowingLabel(v3.way_of_knowing, composeCatalog)}</span> : null}
              </div>
              <h2 className="q" {...textLang} data-ai-generated={claimIsAi}>{node.claim}</h2>
            </div>
            <button type="button" className="ibtn bare" onClick={onClose} aria-label={t(catalog, "debateDrawers.common.close")}>
              <I.x />
            </button>
          </header>

          {isAbandoned || isSetAsidePath(node) ? (
            <div role="status">
              <Note kind="quiet" title={t(catalog, "debateDrawers.node.stoppedPath")}>
                <p className="t2">{t(catalog, "debateDrawers.node.stoppedPathExplanation")}</p>
                {isSetAsidePath(node) && stoppingReason ? (
                  <p className="t2">{t(catalog, "debateDrawers.node.setAsideReason", { reason: stoppingReason })}</p>
                ) : null}
              </Note>
            </div>
          ) : null}
          {lifecycleDecision ? (
            <div role="status">
              <Note kind="quiet" title={t(catalog, "debateDrawers.node.pathDecision")}>
                {pathDecisionCopy(catalog, lifecycleDecision)}
              </Note>
            </div>
          ) : null}

          {generation?.argument ? (
            <p className="t2 read" {...textLang} data-ai-generated={claimIsAi} data-challenge-prose={node.id} onMouseUp={onChallenge ? selectProse : undefined}>
              {generation.argument}
            </p>
          ) : (
            <p className="t2">{t(catalog, "debateDrawers.node.noArgumentText")}</p>
          )}

          {onChallenge ? (
            <div className="stack g8">
              <button type="button" className="btn out" onClick={(event) => onChallenge(event.currentTarget, "")}>
                {t(catalog, "debateDrawers.node.challenge")}
              </button>
              {/* The hint belongs to prose that exists: absence never invites a selection of text that is not there. */}
              {generation?.argument ? <p className="sm mut">{t(catalog, "debateDrawers.node.selectToChallenge")}</p> : null}
            </div>
          ) : null}

          {v3 ? <NodeHonestyDetails
              v3={v3}
              conditionRecords={conditionRecords}
              catalog={catalog}
              miscCatalog={miscCatalog}
              debateChromeCatalog={debateChromeCatalog}
              composeCatalog={composeCatalog}
              locale={locale}
            /> : noScoreReason !== undefined ? (
              // The card's "no score" pill gave its reason only in a tooltip (keyboard audit 2026-11-12).
              <p className="sm t2" data-no-score-reason>{t(catalog, NO_SCORE_KEYS[noScoreReason])}</p>
            ) : null}

          {token && history.length > 0 ? (
            <div className="cl-folds">
              <Fold head={t(catalog, "debateDrawers.node.generationHistory")}>
                <div className="stack g12">
                  {history.length > 1 ? (
                    <button type="button" className="btn quiet sm" onClick={() => setCompareOn((value) => !value)}>
                      {t(catalog, compareOn ? "debateDrawers.node.hideCompare" : "debateDrawers.node.compareVersions")}
                    </button>
                  ) : null}
                  {compareOn && current ? (
                    <div className="grid2 cl-compare">
                      <div className="stack g8">
                        <div className="row g8">
                          <span className="tag ink">{t(catalog, "debateDrawers.node.current")}</span>
                          {generation || node.maker !== undefined ? (
                            <ModelMetaLine modelId={generation?.model_id ?? null} maker={node.maker} className="sm mut" catalog={miscCatalog} composeCatalog={composeCatalog} />
                          ) : null}
                        </div>
                        <p className="sm" {...textLang} data-ai-generated={claimIsAi}>{node.claim}</p>
                      </div>
                      <div className="stack g8">
                        <div className="row g8">
                          <ModelMetaLine modelId={current.model_id} className="tag" catalog={miscCatalog} composeCatalog={composeCatalog} />
                        </div>
                        <p className="sm t2" data-ai-generated="true">{current.argument.slice(0, 200)}</p>
                      </div>
                    </div>
                  ) : null}
                  <ul className="rows sm cl-recs">
                    {history.map((item, index) => {
                      const selected = index === selectedVersion;
                      return (
                        <li key={item.id}>
                          <button
                            type="button"
                            className={cx("rowLink cl-hist", selected && "on")}
                            aria-pressed={selected}
                            onClick={() => {
                              setSelectedVersion(index);
                              setCompareOn(false);
                            }}
                          >
                            <span className="stack g4 grow">
                              <span className="row g8">
                                <ModelMetaLine modelId={item.model_id} className="sm mut" catalog={miscCatalog} composeCatalog={composeCatalog} />
                                <span className="tag">{t(catalog, item.is_active ? "debateDrawers.node.active" : "debateDrawers.node.archived")}</span>
                              </span>
                              <span className="sm t2" {...textLang} data-ai-generated="true">{item.argument}</span>
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              </Fold>
            </div>
          ) : null}

          {scoring || scoringError ? (
            <ScoringErrorBoundary catalog={miscCatalog}>
              <NodeScoringDetails
                scoring={scoring}
                scoringError={scoringError}
                recommendationTargetButton={recommendationTargetButton}
                catalog={catalog}
                debateChromeCatalog={debateChromeCatalog}
                composeCatalog={composeCatalog}
                locale={locale}
              />
            </ScoringErrorBoundary>
          ) : null}
        </div>
      </aside>
    </>
  );
}

/**
 * UI-01 additive: V3 per-node honesty, as the design's two folds: the second opinion (its reviewer named in the head,
 * the reviewer's reasons inside), and how the point was checked (way of knowing, replay, restatement, defeaters, judge
 * disagreement, freshness, abstention). The condition marks follow as quiet notes. Every line is a served contract value
 * or a typed absence, no invented numbers and no defaults. The two percentages (base score, final strength) are not shown:
 * the product shows no numbers about a debate.
 */
function NodeHonestyDetails({
  v3,
  conditionRecords,
  catalog,
  miscCatalog,
  debateChromeCatalog,
  composeCatalog,
  locale
}: {
  v3: ContractNode;
  conditionRecords: readonly Pick<Answer["condition_mark_records"][number], "mark" | "reason">[];
  catalog: MessageCatalog;
  miscCatalog: MessageCatalog;
  debateChromeCatalog: MessageCatalog;
  composeCatalog: MessageCatalog;
  locale: string;
}) {
  const reviewLabel = v3.review?.outcome === "agree"
    ? t(catalog, "debateDrawers.node.reviewAgreedBy")
    : v3.review?.outcome === "dispute"
      ? t(catalog, "debateDrawers.node.reviewDisputedBy")
      : v3.review?.outcome === "cannot-assess"
        ? t(catalog, "debateDrawers.node.reviewCouldNotAssess")
        : null;
  // v3NodeHonestyRows puts the base score and the final strength first: the design shows no numbers, so the record
  // starts at the replay.
  const [, , replay, restatement, defeaters, disagreement] = v3NodeHonestyRows(v3, composeCatalog, locale);
  const rows: { key: string; value: string }[] = [
    { key: t(catalog, "debateDrawers.node.wayOfKnowing"), value: wayOfKnowingLabel(v3.way_of_knowing, composeCatalog) },
    { key: t(catalog, "debateDrawers.node.check.replay"), value: replay!.value },
    { key: t(catalog, "debateDrawers.node.check.restatement"), value: restatement!.value },
    { key: t(catalog, "debateDrawers.node.check.defeaters"), value: defeaters!.value },
    { key: t(catalog, "debateDrawers.node.check.judgeDisagreement"), value: disagreement!.value }
  ];
  const textLang = useDebateTextLang();

  return (
    <>
      <section aria-label={t(catalog, "debateDrawers.node.honestyAriaLabel")} className="cl-folds">
        <Fold
          defaultOpen
          head={
            <span data-node-review={v3.review?.outcome ?? "absent"}>
              {reviewLabel === null ? t(catalog, "debateDrawers.node.noSecondOpinion") : (
                <>
                  <span data-review-label>{reviewLabel}</span>{" "}
                  <ModelMetaLine
                    modelId={v3.review?.reviewer_lineage.model_id ?? null}
                    maker={v3.review?.reviewer_lineage.maker ?? null}
                    className="sm mut cl-w4"
                    catalog={miscCatalog}
                    composeCatalog={composeCatalog}
                  />
                </>
              )}
            </span>
          }
        >
          {v3.review === null ? (
            <p className="sm t2">{t(catalog, "debateDrawers.node.noCompletedReview")}</p>
          ) : (
            <p className="sm t2" data-review-reasons {...textLang} data-ai-generated="true">{v3.review.reasons.join(" ")}</p>
          )}
        </Fold>
        <Fold head={t(catalog, "debateDrawers.node.howChecked")}>
          <div className="stack g12">
            <dl className="kv cl-kv sm" data-drawer-section-table>
              {rows.map((row) => (
                <div key={row.key} data-drawer-section-row>
                  <dt data-drawer-section-key>{row.key}</dt>
                  <dd data-drawer-section-value>{row.value}</dd>
                </div>
              ))}
            </dl>
            <Parts className="sm t2" data-drawer-freshness text={t(catalog, "debateDrawers.node.freshness", { state: v3.staleness_state, date: v3.relevant_as_of })} />
            {v3.abstention !== null ? (
              <Parts className="sm t2" text={t(catalog, "debateDrawers.node.abstention", {
                kind: abstentionKindLabel(v3.abstention.kind, debateChromeCatalog),
                condition: v3.abstention.unlock_condition
              })} />
            ) : null}
          </div>
        </Fold>
      </section>
      {v3.condition_marks.length > 0 ? (
        <div className="stack g8">
          {v3.condition_marks.map((mark) => {
            const shape = SHAPE_MARKS.has(mark);
            const engineTone = Object.hasOwn(ENGINE_MARK_TONES, mark) ? ENGINE_MARK_TONES[mark] : undefined;
            const tone = shape
              ? "neutral"
              : engineTone !== undefined
                ? engineTone
                : mark === "UNFALSIFIED-AFTER-ROTATION"
                  ? "agree"
                  : mark === "UNDER-EXPLORED"
                    ? "gold"
                    : "dispute";
            return (
              <div key={mark} data-condition-pill data-mark={tone} title={shape || engineTone !== undefined ? undefined : mark}>
                <Note kind="quiet">{markLabelFromRecords(mark, conditionRecords, debateChromeCatalog)}</Note>
              </div>
            );
          })}
        </div>
      ) : null}
    </>
  );
}

/**
 * The per-node scoring record, which the current engine never sends (kept for its data): each part a fold that
 * shows only when its data exists. The scoring feedback's UP and DOWN, switched off for want of a resource, are gone.
 */
function NodeScoringDetails({
  scoring,
  scoringError,
  recommendationTargetButton,
  catalog,
  debateChromeCatalog,
  composeCatalog,
  locale
}: {
  scoring?: NodeScoringPayload;
  scoringError?: NodeScoringError;
  recommendationTargetButton: (
    recommendation: NodeScoringPayload["recommended_investigations"][number]
  ) => ReactNode;
  catalog: MessageCatalog;
  debateChromeCatalog: MessageCatalog;
  composeCatalog: MessageCatalog;
  locale: string;
}) {
  const rationaleShort = scoring?.rationale?.short?.trim();
  // The card's strength and uncertainty pills explained themselves only in a tooltip, so the drawer says it: the
  // strength sentence, and the uncertainty's drivers joined as the pill joined them.
  const uncertaintyDrivers = (scoring?.uncertainty_drivers ?? []).map((driver) => driver.label).join("; ");
  const pillTitles = scoring?.scores
    ? [
        formatStrengthPill(scoring.strength_kind, formatScorePercent(scoring.scores.strength, debateChromeCatalog), debateChromeCatalog).title,
        uncertaintyDrivers === "" ? undefined : uncertaintyDrivers
      ].filter((title): title is string => title !== undefined)
    : [];
  const holes = scoring?.holes.filter((hole) => hole.description.trim()) ?? [];
  const fatalFlags = scoring?.fatal_flags.filter((flag) => flag.description.trim()) ?? [];
  const hasScoringFindings = holes.length > 0 || fatalFlags.length > 0;
  const topRecommendation = selectTopRecommendation(scoring?.recommended_investigations);
  const additionalRecommendations = selectAdditionalRecommendations(scoring?.recommended_investigations);

  function manualInvestigationButton(recommendation: NodeScoringPayload["recommended_investigations"][number]) {
    const manualInvestigationState = manualInvestigationActionState(recommendation.action, { runFlowWired: false }, composeCatalog);
    return (
      <span className="stack g4">
        <button
          type="button"
          className="btn out sm"
          disabled={manualInvestigationState.disabled}
          aria-label={manualInvestigationState.label}
        >
          {manualInvestigationState.label}
        </button>
        {manualInvestigationState.status === "unavailable" && manualInvestigationState.reason ? (
          <span className="sm mut" role="status">
            {manualInvestigationState.reason}
          </span>
        ) : null}
      </span>
    );
  }

  return (
    <div className="cl-folds">
      {scoringError ? (
        <section aria-label={t(catalog, "debateDrawers.node.scoringUnavailable")}>
          <Fold head={t(catalog, "debateDrawers.node.scoringUnavailable")}>
            <p className="sm t2">{scoringError.reason}</p>
          </Fold>
        </section>
      ) : null}

      {rationaleShort || pillTitles.length > 0 ? (
        <section aria-label={t(catalog, "debateDrawers.node.scoringRationale")} data-scoring-rationale>
          <Fold head={t(catalog, "debateDrawers.node.scoringRationale")}>
            <div className="stack g4">
              {rationaleShort ? <p className="sm t2">{rationaleShort}</p> : null}
              {pillTitles.map((title) => <p key={title} className="sm t2">{title}</p>)}
            </div>
          </Fold>
        </section>
      ) : null}

      {hasScoringFindings ? (
        <section aria-label={t(catalog, "debateDrawers.node.scoringFindingsAria")}>
          <Fold head={t(catalog, "debateDrawers.node.scoringFindings")}>
            <div className="stack g12">
              {fatalFlags.length > 0 ? (
                <div className="stack g4">
                  <p className="b sm">{t(catalog, "debateDrawers.node.fatalFlags")}</p>
                  <ul className="rows sm cl-recs">
                    {fatalFlags.map((flag, index) => (
                      <li key={`${flag.type}-${index}`}>
                        <span className="cl-parts mut"><span>{flag.severity}</span><span>{flag.type}</span></span>
                        <p className="t2">{flag.description}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {holes.length > 0 ? (
                <div className="stack g4">
                  <p className="b sm">{t(catalog, "debateDrawers.node.holes")}</p>
                  <ul className="rows sm cl-recs">
                    {holes.map((hole, index) => (
                      <li key={`${hole.type}-${index}`}>
                        <span className="cl-parts mut">
                          <span>{hole.severity}</span>
                          <span>{hole.type}</span>
                          {hole.source ? <span>{hole.source}</span> : null}
                        </span>
                        <p className="t2">{hole.description}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          </Fold>
        </section>
      ) : null}

      {scoring ? (
        <section aria-label={t(catalog, "debateDrawers.node.topRecommendation")}>
          <Fold head={t(catalog, "debateDrawers.node.topRecommendation")}>
            {topRecommendation ? (
              <div className="stack g12">
                <span className="cl-parts sm mut">
                  <span>{formatRecommendationAction(topRecommendation.action, composeCatalog)}</span>
                  <span>{t(catalog, "debateDrawers.recommendations.priority", { priority: topRecommendation.priority })}</span>
                </span>
                <p className="sm t2" data-ai-generated="true">{topRecommendation.reason}</p>
                <div className="row g8 top">
                  {recommendationTargetButton(topRecommendation)}
                  {manualInvestigationButton(topRecommendation)}
                </div>
                {additionalRecommendations.length > 0 ? (
                  <details className="cl-more">
                    <summary className="link sm">
                      {tPlural(catalog, "debateDrawers.recommendations.more", additionalRecommendations.length, locale)}
                    </summary>
                    <ul className="rows sm cl-recs">
                      {additionalRecommendations.map((recommendation, index) => (
                        <li key={`${recommendation.action}-${recommendation.priority}-${index}`}>
                          <span className="cl-parts mut">
                            <span>{formatRecommendationAction(recommendation.action, composeCatalog)}</span>
                            <span>{t(catalog, "debateDrawers.recommendations.priority", { priority: recommendation.priority })}</span>
                          </span>
                          <p className="t2" data-ai-generated="true">{recommendation.reason}</p>
                          <div className="row g8 top">
                            {recommendationTargetButton(recommendation)}
                            {manualInvestigationButton(recommendation)}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </div>
            ) : (
              <p className="sm t2">{t(catalog, "debateDrawers.node.noScoringRecommendation")}</p>
            )}
          </Fold>
        </section>
      ) : null}
    </div>
  );
}
