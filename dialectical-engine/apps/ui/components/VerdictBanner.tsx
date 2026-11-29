"use client";

import { formatDialecticalSupport } from "@/lib/debatePresentation";
import type { LiveVerdictState, VerdictSummary } from "@/lib/types";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import debateDrawersEnglish from "@/messages/en/debateDrawers.json";
import debateChromeEnglish from "@/messages/en/debateChrome.json";
import { Note } from "@/components/ui/kit";
import { Fold } from "@/components/ui/live";

// OWNER WORDING — approve before R2b's upload (Q1 ships live, engine 1 included). Q1 option 1: CONTESTED's word becomes the locale's
// close-call word, and SPLIT takes the old "Contested" word.
const BAND_LABEL_KEYS: Record<VerdictSummary["verdictBand"], string> = {
  supported: "debateDrawers.verdict.stronglySupported",
  contested: "debateDrawers.verdict.contested",
  split: "debateDrawers.verdict.split",
  unsupported: "debateDrawers.verdict.weaklySupported",
  unavailable: "debateDrawers.verdict.analysisUnavailable",
  insufficient_scoring: "debateDrawers.verdict.insufficientScoring",
  suppressed: "debateDrawers.verdict.withheld"
};

/**
 * What each verdict state means, in one sentence that is true of EVERY way the
 * engine can reach that state (V's ruling D77 of 2026-09-18, confirm-item 4).
 *
 * - "contested" is reached three ways: the comparison was missing a limb, the
 *   positions were within the tie margin OR the judges disagreed at the
 *   threshold, or the winner sat in the middle band. The sentence names all of
 *   them as alternatives, because the summary does not carry which one fired.
 *   Their ORDER is deliberate: the tie-adjacent case is tested before the high
 *   cut is, so a winner far above the high cut still prints "contested" when
 *   its margin is narrow -- the run of 2026-09-17 is exactly that. "Not strong
 *   enough" would be false for that reader, so it does not lead.
 * - "unsupported" is reached exactly one way: the winning position's propagated
 *   strength fell below the low cut. It is a weak case, NOT a refuted one, and
 *   NOT a statement about whether evidence was looked up -- the sentence this
 *   replaced said exactly that, and it was false.
 * - "supported" needs no sentence: the band label already says it.
 * - "split" (R2, ruling E8) carries no sentence: the coordinator's summary never holds it.
 *
 * The record is total over the union, so every state the mapping can produce
 * has an entry. A value from OUTSIDE the union -- a retired word arriving in an
 * older stored payload -- renders no sentence rather than a fabricated one.
 */
const STATE_SENTENCE_KEYS: Record<LiveVerdictState, string | null> = {
  supported: null,
  contested: "debateDrawers.verdict.contestedExplanation",
  unsupported: "debateDrawers.verdict.unsupportedExplanation",
  // R2: SPLIT ("no majority") never reaches this V2 banner; its badge says the word and no sentence is invented.
  split: null
};

function formatConvergence(
  catalog: MessageCatalog,
  convergence: VerdictSummary["basis"]["convergence"]
): string {
  if (!convergence) return t(catalog, "debateDrawers.common.notAvailable");
  const converged = convergence["converged"];
  const reason = convergence["reason"];
  const convergedLabel = converged === true
    ? t(catalog, "debateDrawers.common.true")
    : converged === false
      ? t(catalog, "debateDrawers.common.false")
      : t(catalog, "debateDrawers.common.notAvailable");
  const reasonLabel = typeof reason === "string" && reason.trim().length > 0
    ? reason
    : t(catalog, "debateDrawers.common.notAvailable");
  return t(catalog, "debateDrawers.verdict.convergenceSummary", {
    converged: convergedLabel,
    reason: reasonLabel
  });
}

export function VerdictBanner({
  verdict,
  catalog = debateDrawersEnglish,
  debateChromeCatalog = debateChromeEnglish
}: {
  verdict: VerdictSummary | undefined;
  catalog?: MessageCatalog;
  /** The interface locale's `debateChrome` catalogue: the dialectical-support line. */
  debateChromeCatalog?: MessageCatalog;
}) {
  if (!verdict) return null;

  // Unknown/future bands must never crash the banner, and never print a code (the owner's "no codes in reader text";
  // R2b final wave P8): a band outside the record reads as "analysis unavailable", never a fabricated label. Only the
  // record's own keys count, so an inherited member's name ("constructor") is unknown too.
  const bandLabelKey = Object.hasOwn(BAND_LABEL_KEYS, verdict.verdictBand)
    ? BAND_LABEL_KEYS[verdict.verdictBand]
    : BAND_LABEL_KEYS.unavailable;
  const bandLabel = t(catalog, bandLabelKey);
  const stateSentenceKey = verdict.verdictState && Object.hasOwn(STATE_SENTENCE_KEYS, verdict.verdictState)
    ? STATE_SENTENCE_KEYS[verdict.verdictState] : null;
  const stateSentence = stateSentenceKey ? t(catalog, stateSentenceKey) : null;

  // A caveat line reads "Caveat — what: why"; the design writes no long dashes, so its parts are the note's title and text.
  const caveat = (key: string) => {
    const [title, ...rest] = t(catalog, key).split(/\s+[—–]\s+/u);
    return rest.length === 0
      ? <Note kind="quiet" key={key} className="verdictCaveat">{title}</Note>
      : <Note kind="quiet" key={key} className="verdictCaveat" title={title}>{rest.join(" ")}</Note>;
  };

  // Shown only when NEXT_PUBLIC_VERDICT_FIRST_UI is on (off by default): the design's panel, a tag for the band, the
  // claim, its caveats as quiet notes, and the four technical rows in a fold.
  return (
    <section
      className="panel stack g12 verdictBanner"
      aria-label={t(catalog, "debateDrawers.verdict.title")}
      data-verdict-band={verdict.verdictBand}
      data-verdict-state={verdict.verdictState}
      data-ai-generated="true"
    >
      <div className="row g12">
        <h2 className="h-sec">{t(catalog, "debateDrawers.verdict.title")}</h2>
        <span className="tag line verdictBadge" data-verdict-band={verdict.verdictBand}>
          {bandLabel}
        </span>
        <span className="sm mut">{verdict.verdictThresholdsVersion}</span>
      </div>
      <p className="q verdictClaimLanguage">{verdict.claimLanguage}</p>
      {stateSentence ? <p className="t2 verdictCaveat">{stateSentence}</p> : null}
      {verdict.caveats?.map((each) => {
        if (each.code === "evidence_unverified") return caveat("debateDrawers.verdict.evidenceUnverifiedCaveat");
        if (each.code === "claim_type_unknown") return caveat("debateDrawers.verdict.claimTypeUnknownCaveat");
        return null;
      })}
      <div className="cl-folds">
        <Fold head={<span className="sm">{t(catalog, "debateDrawers.verdict.details")}</span>}>
          <div className="stack g4 sm t2">
            <span className="verdictDetailRow">
              {typeof verdict.basis.dialecticalStrength === "number" && verdict.basis.semanticsVersion
                ? formatDialecticalSupport(verdict.basis.dialecticalStrength, verdict.basis.semanticsVersion, debateChromeCatalog)
                : t(catalog, "debateDrawers.common.notAvailable")}
            </span>
            <span className="verdictDetailRow">
              {t(catalog, "debateDrawers.verdict.verificationStatus", {
                status: verdict.basis.verificationStatus ?? t(catalog, "debateDrawers.common.notAvailable")
              })}
            </span>
            <span className="verdictDetailRow">
              {t(catalog, "debateDrawers.verdict.judgeScoreCoverage", {
                coverage: typeof verdict.basis.tauCoverage === "number"
                  ? verdict.basis.tauCoverage
                  : t(catalog, "debateDrawers.common.notAvailable")
              })}
            </span>
            <span className="verdictDetailRow">
              {t(catalog, "debateDrawers.verdict.convergence", {
                version: verdict.basis.semanticsVersion ?? t(catalog, "debateDrawers.common.notAvailable"),
                convergence: formatConvergence(catalog, verdict.basis.convergence)
              })}
            </span>
          </div>
        </Fold>
      </div>
    </section>
  );
}
