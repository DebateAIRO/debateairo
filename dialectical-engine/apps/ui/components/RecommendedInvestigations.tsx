"use client";

import type { RecommendedInvestigation } from "@/lib/types";
import {
  formatRecommendationAction,
  recommendationTargetClaimId,
  selectAdditionalRecommendations,
  selectTopRecommendation,
} from "@/lib/recommendation";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { t, tPlural, type MessageCatalog } from "@/lib/i18n/translate";
import debateDrawersEnglish from "@/messages/en/debateDrawers.json";
import composeEnglish from "@/messages/en/compose.json";

export type RecommendedInvestigationsProps = {
  recommendations: RecommendedInvestigation[];
  canOpenTarget?: (targetClaimId: string) => boolean;
  onOpenTarget?: (targetClaimId: string) => void;
  onStartInvestigation?: (recommendation: RecommendedInvestigation) => void;
  emptyMessage?: string;
  catalog?: MessageCatalog;
  /** The interface locale's `compose` catalogue: the investigation action names. */
  composeCatalog?: MessageCatalog;
};

export function RecommendedInvestigations({
  recommendations,
  canOpenTarget,
  onOpenTarget,
  onStartInvestigation,
  emptyMessage,
  catalog = debateDrawersEnglish,
  composeCatalog = composeEnglish
}: RecommendedInvestigationsProps) {
  const { locale } = useChromeI18n();
  const topRecommendation = selectTopRecommendation(recommendations);
  const additionalRecommendations = selectAdditionalRecommendations(recommendations);
  const rankedRecommendations = topRecommendation ? [topRecommendation, ...additionalRecommendations] : [];

  function renderRecommendationItem(recommendation: RecommendedInvestigation, index: number) {
    const targetClaimId = recommendationTargetClaimId(recommendation);
    const targetAvailable = Boolean(targetClaimId && (canOpenTarget ? canOpenTarget(targetClaimId) : true));
    return (
      <li key={`${recommendation.action}-${recommendation.priority}-${targetClaimId ?? "none"}-${index}`} className="stack g8">
        <p className="sm mut cl-parts" data-rec-meta>
          <span>{t(catalog, "debateDrawers.recommendations.rank", { rank: index + 1 })}</span>
          <span>{formatRecommendationAction(recommendation.action, composeCatalog)}</span>
          <span>{t(catalog, "debateDrawers.recommendations.priority", { priority: recommendation.priority })}</span>
          <span>{t(catalog, targetAvailable ? "debateDrawers.recommendations.targetAvailable" : "debateDrawers.recommendations.targetUnavailable")}</span>
        </p>
        <p className="t2" data-rec-reason data-ai-generated="true">{recommendation.reason}</p>
        <div className="row g8" data-rec-actions>
          <button
            type="button"
            className="btn out sm"
            disabled={!targetClaimId || !targetAvailable || !onOpenTarget}
            onClick={() => {
              if (!targetClaimId || !targetAvailable || !onOpenTarget) return;
              onOpenTarget(targetClaimId);
            }}
          >
            {t(catalog, "debateDrawers.recommendations.openTarget")}
          </button>
          <button
            type="button"
            className="btn out sm"
            disabled={!onStartInvestigation}
            onClick={() => onStartInvestigation?.(recommendation)}
          >
            {t(catalog, "debateDrawers.recommendations.startInvestigation")}
          </button>
        </div>
      </li>
    );
  }

  // The scoring data this reads is never sent by the current engine, and the panel that holds it is out of sight
  // (DebatePageClient): it keeps the design's parts so it reads as the same page if it ever shows.
  return (
    <section className="stack g12" aria-label={t(catalog, "debateDrawers.recommendations.title")} data-recommendations>
      <div className="stack g4">
        <h3 className="b">{t(catalog, "debateDrawers.recommendations.title")}</h3>
        <p className="sm mut">{t(catalog, "debateDrawers.recommendations.fromScoringData", { count: rankedRecommendations.length })}</p>
      </div>
      {rankedRecommendations.length > 0 ? (
        <>
          <ol className="rows sm cl-recs">
            {renderRecommendationItem(rankedRecommendations[0], 0)}
          </ol>
          {additionalRecommendations.length > 0 ? (
            <details className="cl-more">
              <summary className="link sm">
                {tPlural(catalog, "debateDrawers.recommendations.more", additionalRecommendations.length, locale)}
              </summary>
              <ol className="rows sm cl-recs">
                {additionalRecommendations.map((recommendation, index) => renderRecommendationItem(recommendation, index + 1))}
              </ol>
            </details>
          ) : null}
        </>
      ) : (
        <p className="sm t2">{emptyMessage ?? t(catalog, "debateDrawers.recommendations.empty")}</p>
      )}
    </section>
  );
}
