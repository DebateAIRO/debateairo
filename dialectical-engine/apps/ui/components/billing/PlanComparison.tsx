import type { CSSProperties, JSX, ReactNode } from "react";
import { planName } from "@/lib/billing/format";
import { DEBATE_WORK, PAID_DEBATE_SQUARE_SIDES, monthTotal, workTimesFreeMonth } from "@/lib/billing/planWork";
import { formatNumber, t, type MessageCatalog } from "@/lib/i18n/translate";
import billingEnglish from "@/messages/en/billing.json";

/** One mark per AI call, or one square per debate: drawn for the eye only, the words beside them say the same. */
function Marks({ count, className, label }: Readonly<{ count: number; className: string; label: string }>): JSX.Element {
  return (
    <span className={className} role="img" aria-label={label}>
      {Array.from({ length: count }, (_, index) => <i key={index} aria-hidden="true" />)}
    </span>
  );
}

/**
 * The same question on Free and on a paid plan, side by side, above the plans: what one debate is on each (its AI
 * calls as marks, whether the web is checked, the AIs, the paths, the time, who can read it), then a whole month, where
 * each debate is a square drawn to the size of the AI work in it. It answers why a paid plan costs what it does: Free's
 * debates are few and small, a paid plan's are more and each far larger. The figures are typical ones
 * (lib/billing/planWork.ts); the paid month is Plus, the smallest size, and the sizes below say their own.
 */
export function PlanComparison({
  catalog = billingEnglish,
  locale,
  freeRatio,
  sizesHref
}: Readonly<{
  catalog?: MessageCatalog; locale: string;
  /** Free's size against Plus from the plans answer; none when the answer has no Free plan. */
  freeRatio: string | null;
  /** Where "Choose a size" leads: the plans tray on the same page. */
  sizesHref: string;
}>): JSX.Element {
  const { free, paid } = DEBATE_WORK;
  const n = (value: number): string => formatNumber(locale, value);
  const freeDebates = free.debatesAMonth;
  const plusDebates = paid.plusDebatesAMonth;
  const times = workTimesFreeMonth("1", freeRatio);
  const row = (key: string, freeCell: ReactNode, paidCell: ReactNode, note?: string): JSX.Element => (
    <tr>
      <th scope="row">
        {t(catalog, `billing.compare.row.${key}`)}
        {note === undefined ? null : <span className="pl-cmpNote">{note}</span>}
      </th>
      <td className="pl-cmpFree">{freeCell}</td>
      <td className="pl-cmpPaid">{paidCell}</td>
    </tr>
  );
  return (
    <section
      className="pl-cmp" aria-labelledby="pl-cmp-title" data-plan-comparison
      style={{ "--pl-sq-sides": PAID_DEBATE_SQUARE_SIDES } as CSSProperties}
    >
      <div className="pl-cmpHead">
        <h2 className="h-page" id="pl-cmp-title">{t(catalog, "billing.compare.title")}</h2>
        <p className="t2 read">{t(catalog, "billing.compare.intro", { ais: n(paid.aisAtLeast) })}</p>
      </div>
      <table className="pl-cmpTable">
        <thead>
          <tr>
            <td />
            <th scope="col" className="pl-cmpFree">
              <span className="pl-cmpName">{planName(catalog, "FREE")}</span>
              <span className="pl-cmpSub">{t(catalog, "billing.compare.freeSub")}</span>
            </th>
            <th scope="col" className="pl-cmpPaid">
              <span className="pl-cmpName">{t(catalog, "billing.compare.paid")}</span>
              <span className="pl-cmpSub">
                {t(catalog, "billing.compare.paidSub", {
                  plus: planName(catalog, "PLUS"), pro: planName(catalog, "PRO"), max: planName(catalog, "MAX")
                })}
              </span>
            </th>
          </tr>
        </thead>
        <tbody>
          {row("work", (
            <>
              <span className="pl-cmpBig">{t(catalog, "billing.compare.calls", { count: n(free.calls) })}</span>
              <Marks count={free.calls} className="pl-cmpMarks" label={t(catalog, "billing.compare.marksLabel", { count: n(free.calls) })} />
              <span className="pl-cmpSmall">{t(catalog, "billing.compare.marksCaption")}</span>
            </>
          ), (
            <>
              <span className="pl-cmpBig">{t(catalog, "billing.compare.calls", { count: n(paid.calls) })}</span>
              <Marks count={paid.calls} className="pl-cmpMarks" label={t(catalog, "billing.compare.marksLabel", { count: n(paid.calls) })} />
              <span className="pl-cmpSmall">{t(catalog, "billing.compare.callsFor")}</span>
            </>
          ))}
          {row("web", t(catalog, "billing.compare.webFree"), t(catalog, "billing.compare.webPaid", {
            searchesFrom: n(paid.searchesFrom), searchesTo: n(paid.searchesTo), pagesFrom: n(paid.pagesFrom), pagesTo: n(paid.pagesTo)
          }))}
          {row("ais", t(catalog, "billing.compare.aisFree", { count: n(free.ais) }), t(catalog, "billing.compare.aisPaid", { count: n(paid.aisAtLeast) }))}
          {row("paths", t(catalog, "billing.compare.pathsFree", { count: n(free.paths) }), t(catalog, "billing.compare.pathsPaid"))}
          {row("time", t(catalog, "billing.compare.minutes", { count: n(free.minutes) }), t(catalog, "billing.compare.minutes", { count: n(paid.minutes) }))}
          {row("readers", t(catalog, "billing.compare.readersFree"), t(catalog, "billing.compare.readersPaid"))}
          {row("month", (
            <>
              <Marks count={freeDebates} className="pl-cmpSquares" label={t(catalog, "billing.compare.squaresLabel", { count: n(freeDebates) })} />
              <span className="pl-cmpBig sm">{t(catalog, "billing.compare.monthFree", { count: n(freeDebates) })}</span>
              <span className="pl-cmpSmall">{t(catalog, "billing.compare.monthFreeNote", { calls: n(monthTotal(freeDebates, free.calls)) })}</span>
              <a className="btn out" href="/sign-up">{t(catalog, "billing.pricing.startFree")}</a>
            </>
          ), (
            <>
              <Marks count={plusDebates} className="pl-cmpSquares" label={t(catalog, "billing.compare.squaresLabel", { count: n(plusDebates) })} />
              <span className="pl-cmpBig sm">
                {times === null
                  ? t(catalog, "billing.compare.monthPaid", { count: n(plusDebates) })
                  : t(catalog, "billing.compare.monthPaidTimes", { count: n(plusDebates), times: n(times) })}
              </span>
              <span className="pl-cmpSmall">
                {t(catalog, "billing.compare.monthPaidNote", {
                  plan: planName(catalog, "PLUS"), calls: n(monthTotal(plusDebates, paid.calls)),
                  searches: n(monthTotal(plusDebates, paid.searchesFrom)), pages: n(monthTotal(plusDebates, paid.pagesFrom))
                })}
              </span>
              <a className="btn cta" href={sizesHref}>{t(catalog, "billing.compare.chooseSize")}</a>
            </>
          ), t(catalog, "billing.compare.squaresCaption"))}
        </tbody>
      </table>
    </section>
  );
}
