import type { JSX } from "react";
import { DEBATE_WORK } from "@/lib/billing/planWork";
import { formatNumber, t, type MessageCatalog } from "@/lib/i18n/translate";

/*
 * Under a public debate that looked nothing up on the web (a Free one): what a paid plan would add to the same question,
 * with the way to the plans. The marks set the debate's own AI calls beside those a paid debate typically makes
 * (lib/billing/planWork.ts). Counts only, never an amount. The marks are for the eye; the sentence above them says the same.
 */
export function V4PaidPlanBand({ calls, plansHref, catalog, locale }: Readonly<{
  /** The AI calls of this debate's paths, as the page counts them. */
  calls: number;
  plansHref: string;
  catalog: MessageCatalog;
  locale: string;
}>): JSX.Element {
  const paid = DEBATE_WORK.paid;
  const mine = Math.min(calls, paid.calls);
  const more = paid.calls - mine;
  const n = (value: number): string => formatNumber(locale, value);
  return (
    <section className="pd-paid" aria-labelledby="public-paid-title" data-public-paid-band>
      <h2 id="public-paid-title">{t(catalog, "v4.paidBand.title")}</h2>
      <p>{t(catalog, "v4.paidBand.body", { ais: n(paid.aisAtLeast), calls: n(paid.calls) })}</p>
      <span className="pd-paidMarks" role="img" aria-label={t(catalog, "v4.paidBand.marksLabel", { mine: n(mine), more: n(more) })}>
        {Array.from({ length: mine }, (_, at) => <i key={at} aria-hidden="true" />)}
        {Array.from({ length: more }, (_, at) => <i key={mine + at} className="more" aria-hidden="true" />)}
      </span>
      <p className="sm">{t(catalog, "v4.paidBand.marks", { count: n(calls) })}</p>
      <a className="btn cta" href={plansHref}>{t(catalog, "v4.paidBand.plans")}</a>
    </section>
  );
}
