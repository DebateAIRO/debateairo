import type { JSX } from "react";
import { formatNumber, t, type MessageCatalog } from "@/lib/i18n/translate";
import { TWICE } from "./twice";

/** One mark per AI call the debate made: for the eye, the totals line above says the count. */
function Marks({ count, label }: Readonly<{ count: number; label: string }>): JSX.Element {
  return (
    <span className="twMarks" role="img" aria-label={label}>
      {Array.from({ length: count }, (_, at) => <i key={at} aria-hidden="true" />)}
    </span>
  );
}

/*
 * One question asked twice, between the method and the plans: once on Free and once on a paid plan, as two practice
 * debates really ran it (./twice.ts). Each card says what the debate took, shows its marks, then the answer, how sure
 * it is and one point, in the AIs' own words (marked as AI text). Free's point rests on what the AIs know; the paid
 * one's on a page, quoted and linked. Shown only while paid plans are sold: without them there is nothing to compare.
 */
export function LandingTwice({ catalog, locale = "en", plansHref, billingOn = false }: {
  /** The home words, with the section's own (billing.twice.*) and the map's (v4) words for "How sure" and a point's basis line. */
  catalog: MessageCatalog; locale?: string;
  /** Where "See the plans" leads: the plans section of the same page. */
  plansHref: string; billingOn?: boolean;
}): JSX.Element | null {
  if (!billingOn) return null;
  const { free, paid } = TWICE;
  const n = (value: number): string => formatNumber(locale, value);
  const ai = { "data-ai-generated": "true", dir: "auto" } as const;
  return (
    <section className="sec twice" id="twice" data-landing-section="twice" aria-labelledby="twice-title">
      <div className="inr">
        <header className="secHead" data-rv="1">
          <h2 id="twice-title">{t(catalog, "billing.twice.title")}</h2>
          <p className="secLede">{t(catalog, "billing.twice.lede")}</p>
        </header>
        <div className="twAsk" data-rv="1">
          <p className="twQ">{t(catalog, "billing.twice.question")}</p>
          <p className="twNote">{t(catalog, "billing.twice.note")}</p>
        </div>
        <div className="twGrid" data-rv="1">
          <article className="twCard twFree" aria-labelledby="twice-free" data-twice="free">
            <header className="twHead">
              <h3 className="twName" id="twice-free">{t(catalog, "billing.twice.free.name")}</h3>
              <p className="twTotals">{t(catalog, "billing.twice.free.totals", { ais: n(free.ais), calls: n(free.calls), minutes: n(free.minutes) })}</p>
            </header>
            <Marks count={free.calls} label={t(catalog, "billing.twice.marksLabel", { count: n(free.calls) })} />
            <div className="twAns">
              <span className="twLbl">{t(catalog, "home.exampleAnswerLabel")}</span>
              <p className="twAnsT" {...ai}>{t(catalog, "billing.twice.free.answer")}</p>
              <p className="twSure"><span className="twLbl">{t(catalog, "v4.panel.confidence")}</span> <span {...ai}>{t(catalog, "billing.twice.free.sure")}</span></p>
            </div>
            <div className="twPoint">
              <p className="twPointT" {...ai}>{t(catalog, "billing.twice.free.point")}</p>
              <p className="twBasis">{t(catalog, "v4.web.ownKnowledge")}</p>
            </div>
            <p className="twEnd">{t(catalog, "billing.twice.free.closing")}</p>
            <a className="btn2" href="/sign-up">{t(catalog, "billing.twice.free.cta")}</a>
          </article>
          <article className="twCard twPaid" aria-labelledby="twice-paid" data-twice="paid">
            <header className="twHead">
              <h3 className="twName" id="twice-paid">{t(catalog, "billing.twice.paid.name")}</h3>
              <p className="twTotals">
                {t(catalog, "billing.twice.paid.totals", {
                  ais: n(paid.ais), calls: n(paid.calls), searches: n(paid.searches), pages: n(paid.pages), minutes: n(paid.minutes)
                })}
              </p>
            </header>
            <Marks count={paid.calls} label={t(catalog, "billing.twice.marksLabel", { count: n(paid.calls) })} />
            <div className="twAns">
              <span className="twLbl">{t(catalog, "home.exampleAnswerLabel")}</span>
              <p className="twAnsT" {...ai}>{t(catalog, "billing.twice.paid.answer")}</p>
              <p className="twSure"><span className="twLbl">{t(catalog, "v4.panel.confidence")}</span> <span {...ai}>{t(catalog, "billing.twice.paid.sure")}</span></p>
            </div>
            <div className="twPoint">
              <p className="twPointT" {...ai}>{t(catalog, "billing.twice.paid.point")}</p>
              <blockquote className="twQuote" cite={paid.source.href} lang={paid.source.language}>{paid.source.quote}</blockquote>
              <p className="twBasis">
                {t(catalog, "billing.twice.paid.quoteAbout")}{" "}
                <a href={paid.source.href} target="_blank" rel="noopener noreferrer nofollow">{paid.source.site}</a>
                {" · "}{t(catalog, "v4.web.sureBasis")}
              </p>
            </div>
            <p className="twEnd">{t(catalog, "billing.twice.paid.closing")}</p>
            <a className="go" href={plansHref}>{t(catalog, "billing.twice.paid.cta")}</a>
          </article>
        </div>
      </div>
    </section>
  );
}
