import Link from "next/link";
import type { JSX } from "react";
import type { PublicDebateSummary } from "@debateai/contract";
import { VoteArrow } from "@/components/ui/kit";
import { PendingMark } from "@/components/ui/PendingMark";
import { V4TitleFade } from "@/components/v4/V4TitleFade";
import { shortVoteCount } from "@/lib/upvoteWords";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { V4Totals } from "@/components/v4/V4Totals";
import { LandingCta } from "./LandingCta";
import { VERDICT_CHIP } from "./cards";
import { rowLabelOf } from "@/lib/v4/trust";

/*
 * The closing section (build/landing/gen.js): why this and not one model; the five public debates readers upvoted
 * most; and the two colours meeting once more at "Ask a question" (motion.mjs startClosing). The five are real: the
 * public list the library shows, ranked by their upvotes (cards.ts topDebates), each linking to its public page with the
 * list's own verdict word and its count, and, when the list gives it, its page's own totals line (V4Totals). The list carries
 * no answer, so no card quotes one. With fewer than five public debates there is no list, as before.
 */
export function LandingSample({ catalog, locale = "en", top = [], priceLineId }: {
  catalog: MessageCatalog; locale?: string;
  /** "pricing" while the page shows no plans: the nav's "Pricing" then leads to this line. */
  priceLineId?: string;
  /** The five public debates with the most upvotes, most first; none while there are fewer than five. */
  top?: readonly (PublicDebateSummary & { vote_count: number })[];
}): JSX.Element {
  return (
    <section className="closing" id="start" data-landing-section="closing" aria-labelledby="closing-title">
      <canvas id="flow2" aria-hidden="true" />
      <div className="inr closingIn">
        <h2 className="cTitle" id="closing-title">{t(catalog, "home.landing.closingTitle")}</h2>
        <p className="lede cLede">{t(catalog, "home.landing.closingLede")}</p>
        {top.length === 0 ? null : (
          <div className="top5" data-rv="1" data-landing-top>
            <div className="topHead">
              <h3 className="topT" id="top-title">{t(catalog, "home.landing.topTitle")}</h3>
              <p className="topBy"><span>{t(catalog, "home.landing.topBy")}</span></p>
            </div>
            <ol className="topList" aria-labelledby="top-title">
              {top.map((debate, i) => {
                // The answer its page shows now was rewritten by a dig of one company, or no AI could check it: never "Supported" (lib/v4/trust.ts rowLabelOf).
                const label = rowLabelOf(debate, debate.verdict ?? debate.floor_verdict ?? null);
                const chip = label === null ? null : VERDICT_CHIP[label];
                return (
                  <li key={debate.public_ref} className={`topItem${i === 0 ? " topLead" : ""}`}>
                    <span className="topN" aria-hidden="true">{i + 1}</span>
                    <div className="topBody">
                      <Link className="topQ" href={`/public/debate/${encodeURIComponent(debate.public_ref)}`}>
                        <V4TitleFade text={debate.question} lines={i === 0 ? 3 : 2}><PendingMark /></V4TitleFade>
                      </Link>
                      <p className="topMeta">
                        {chip === null
                          ? <span className="tw t-check">{t(catalog, "home.verdictUnavailable")}</span>
                          : <span className={`tw ${chip.cls}`}>{t(catalog, chip.key)}</span>}
                        <span className="voteMark">
                          <VoteArrow />
                          <b aria-hidden="true">{shortVoteCount(locale, debate.vote_count)}</b>
                          <span className="sr">{t(catalog, "home.landing.topVotes", { count: debate.vote_count })}</span>
                        </span>
                      </p>
                      <V4Totals totals={debate.totals} catalog={catalog} locale={locale} className="topTotals" />
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        )}
        <div className="actions cActions">
          <LandingCta id="cta2" catalog={catalog} />
        </div>
        <p className="cFree" id={priceLineId}>{t(catalog, "home.pricingCopyFree")}</p>
      </div>
    </section>
  );
}

/** The AI disclosure before the footer: the service is an AI system, with the link to how its content is labelled. */
export function LandingAiNote({ catalog }: { catalog: MessageCatalog }): JSX.Element {
  return (
    <aside className="notice" id="ai-transparency" aria-label={t(catalog, "home.aiDisclosure")}>
      <div className="inr">
        <p>
          {t(catalog, "home.landing.aiNote")}{" "}
          <a href="/ai-transparency" target="_blank" rel="noopener noreferrer" aria-label={t(catalog, "home.aiLinkLabel")}>
            {t(catalog, "home.aiLink")}
          </a>
        </p>
      </div>
    </aside>
  );
}
