"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { I } from "@/components/ui/kit";
import { RESET_TIME_MARK, ResetSentence } from "@/components/billing/ResetSentence";
import { pillText, pillWindow } from "@/components/v4/V4QuotaPill";
import type { BillingUsage } from "@/lib/billing/usage";
import { contractClient } from "@/lib/contractClient";
import { dateLocale, t, tPlural, type MessageCatalog } from "@/lib/i18n/translate";
import { sharePermilleText } from "@/lib/v4/money";
import type { ReadyLine, ShareMeterModel } from "@/lib/v4/shareMeter";
import { sharedUsageRead } from "@/lib/v4/usageRead";

/*
 * UX review finding 22, design C (owner, 14 Dec 2026: "One meter has to stay as one meter"): what a choice will do, before Start, in
 * the same three parts on step 1 (under the level choice) and in the start bar (step 2, a phone included):
 *  - the time line: "Usually ready in 4 to 7 minutes.", measured from finished debates of the same kind, or "We can't say yet how
 *    long it takes." (never guessed);
 *  - the one meter (lib/v4/shareMeter.ts): the fill moves along one scale whenever a level, a width or a depth is pressed;
 *  - where no share can be said (a team grant, an estimate the server could not make): "We can't estimate this debate yet. Your
 *    quota now:" with the fullest window as the header's ring says it, and when it resets.
 * The share's own sentence stays where each step writes it. The meter is a picture of that sentence, so a screen reader is told the
 * one thing only the picture holds: the other depth's share.
 */

export type V4StartImpactProps = Readonly<{
  catalog: MessageCatalog;
  /** The billing catalogue, for the reset's words ("Resets {time}"); absent: the reset is not said. */
  quotaCatalog?: MessageCatalog;
  locale: string;
  meter: ShareMeterModel | null;
  ready: ReadyLine | null;
  /** No share can be said for this choice once the read answered: say so, and show the quota now. */
  noEstimate: boolean;
  /** "slab": inside the start bar's dark slab; "page": on the page (step 1). */
  tone: "slab" | "page";
}>;

export function V4StartImpact(props: V4StartImpactProps) {
  const { catalog, locale, meter, ready, noEstimate, tone } = props;
  if (meter === null && ready === null && !noEstimate) return null;
  return (
    <div className={`stack g8 a4Impact a4Impact--${tone}`}>
      {noEstimate ? <QuotaNow catalog={catalog} quotaCatalog={props.quotaCatalog} locale={locale} /> : null}
      {ready === null ? null : <ReadyTime catalog={catalog} locale={locale} ready={ready} />}
      {meter === null ? null : <ShareMeter catalog={catalog} locale={locale} meter={meter} />}
    </div>
  );
}

function ReadyTime({ catalog, locale, ready }: Readonly<{ catalog: MessageCatalog; locale: string; ready: ReadyLine }>) {
  const words = ready.kind === "RANGE" ? tPlural(catalog, "v4.start.ready.range", ready.high, locale, { low: ready.low, high: ready.high })
    : ready.kind === "ABOUT" ? tPlural(catalog, "v4.start.ready.about", ready.minutes, locale)
      : t(catalog, "v4.start.ready.unknown");
  return (
    <p className="sm t2 a4ImpactLine a4ImpactReady">
      <span className="a4ImpactIcon" aria-hidden="true"><I.clock /></span>
      <span>{words}</span>
    </p>
  );
}

function ShareMeter({ catalog, locale, meter }: Readonly<{ catalog: MessageCatalog; locale: string; meter: ShareMeterModel }>) {
  const ring = meter.ring;
  const ringWords = ring === null ? null : `${t(catalog, `v4.digMode.${ring.mode}`)} ${sharePermilleText(ring.permille, locale)}%`;
  const edge = ring === null ? "mid" : ring.at < 18 ? "start" : ring.at > 82 ? "end" : "mid";
  const marked = meter.marks.map((mark) => mark.paths);
  const key = [
    t(catalog, "v4.meter.keyFill"),
    marked.length > 1 ? tPlural(catalog, "v4.meter.keyMarks", marked[marked.length - 1]!, locale, { list: listOf(marked, locale) }) : null,
    ring === null ? null : t(catalog, "v4.meter.keyRing", { mode: t(catalog, `v4.digMode.${ring.mode}`) })
  ].filter((part): part is string => part !== null).join(" ");
  const style = {
    "--a4-fill": `${meter.fill}%`,
    "--a4-high": `${meter.high}%`,
    ...(ring === null ? {} : { "--a4-ring": `${ring.at}%` })
  } as CSSProperties;
  return (
    <div className="a4Meter" data-ring={ring === null ? undefined : edge} style={style}>
      <div className="a4MeterPicture" aria-hidden="true">
        {ringWords === null ? null : <span className="a4MeterRingWords">{ringWords}</span>}
        <span className="a4MeterTrack">
          <span className="a4MeterHigh" />
          <span className="a4MeterFill" />
          {ring === null ? null : <span className="a4MeterRing" />}
        </span>
        {meter.marks.length === 0 ? null : (
          <span className="a4MeterMarks">
            {meter.marks.map((mark) => (
              <span key={mark.paths} className={mark.on ? "a4MeterMark on" : "a4MeterMark"} style={{ "--a4-at": `${mark.at}%` } as CSSProperties}>
                {mark.paths}
              </span>
            ))}
          </span>
        )}
        <span className="a4MeterKey">{key}</span>
      </div>
      {ring === null ? null : (
        <span className="sr">{t(catalog, "v4.meter.otherSr", { mode: t(catalog, `v4.digMode.${ring.mode}`), percent: sharePermilleText(ring.permille, locale) })}</span>
      )}
    </div>
  );
}

/** "3, 5 and 7" in the page's language (English as the dates write it: the British form). */
function listOf(values: readonly number[], locale: string): string {
  const words = values.map(String);
  try {
    return new Intl.ListFormat(dateLocale(locale), { style: "long", type: "conjunction" }).format(words);
  } catch {
    return words.join(", ");
  }
}

/** "We can't estimate this debate yet. Your quota now:" and the fullest window, as the header's ring reads it, with its reset. */
function QuotaNow({ catalog, quotaCatalog, locale }: Readonly<{ catalog: MessageCatalog; quotaCatalog: MessageCatalog | undefined; locale: string }>) {
  const [usage, setUsage] = useState<BillingUsage | null>(null);
  useEffect(() => {
    let active = true;
    void sharedUsageRead(contractClient).then((read) => { if (active) setUsage(read); }, () => undefined);
    return () => { active = false; };
  }, []);
  const window = pillWindow(usage);
  const reset = window === null || usage === null ? null : usage.windows.find((each) => each.scope === window.scope)?.resets_at ?? null;
  return (
    <>
      <p className="sm t2 a4ImpactNone">{t(catalog, "v4.start.noEstimate")}</p>
      {window === null ? null : (
        <p className="sm t2 a4ImpactQuota">
          <span className="a4ImpactQuotaBar" aria-hidden="true"><i style={{ width: `${Math.min(100, window.percent)}%` }} /></span>
          <span>
            {pillText(window, catalog)}
            {reset === null || quotaCatalog === undefined ? null : (
              <>
                {" · "}
                <ResetSentence
                  text={t(quotaCatalog, window.scope === "PERSON_GRANT" ? "billing.usage.expires" : "billing.usage.resets", { time: RESET_TIME_MARK })}
                  at={reset}
                  locale={locale}
                />
              </>
            )}
          </span>
        </p>
      )}
    </>
  );
}
