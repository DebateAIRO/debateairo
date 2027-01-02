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
import type { DigMode } from "@/lib/v4/types";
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
 * The parts come from reads that answer one after the other (the plan, this choice, the other depth). While one is on its way its room
 * is kept (`hold`): the same boxes with nothing drawn in them, so what stands under the block does not move as each part lands.
 */

/**
 * The room to keep for parts still being read. Nothing of it is drawn or read out: its words are there for their height alone (the
 * line's own sentence with stand-in figures, so it wraps as the real one will).
 */
export type ImpactHold = Readonly<{
  /** This choice's read is on its way: the room of the time line and of the meter, whichever is missing. */
  lines: boolean;
  /** How wide's widths, which the meter marks on a plan with that choice (for the held key's words); null: no marks. */
  marks: readonly number[] | null;
  /** The other depth, still being read, whose ring the meter will carry above it; null: no ring to wait for. */
  ring: DigMode | null;
}>;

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
  /** The room kept for parts still being read; absent or null: none (a missing part takes no room, as before). */
  hold?: ImpactHold | null;
}>;

/** Stand-in minutes for the held time line: two figures of two digits at most, as the real line has. */
const HELD_READY = Object.freeze({ low: 4, high: 9 });

export function V4StartImpact(props: V4StartImpactProps) {
  const { catalog, locale, meter, ready, noEstimate, tone } = props;
  // Where no share can be said, no meter will come: nothing is held.
  const hold = noEstimate ? null : props.hold ?? null;
  const holdsReady = ready === null && hold?.lines === true;
  const heldMeter = meter === null && hold?.lines === true ? hold : null;
  if (meter === null && ready === null && !noEstimate && !holdsReady && heldMeter === null) return null;
  return (
    <div className={`stack g8 a4Impact a4Impact--${tone}`}>
      {noEstimate ? <QuotaNow catalog={catalog} quotaCatalog={props.quotaCatalog} locale={locale} /> : null}
      {ready !== null ? <ReadyTime catalog={catalog} locale={locale} ready={ready} /> : holdsReady ? (
        <p className="sm t2 a4ImpactLine a4ImpactHeld" aria-hidden="true">
          <span className="a4ImpactIcon" />
          <span data-text={tPlural(catalog, "v4.start.ready.range", HELD_READY.high, locale, HELD_READY)} />
        </p>
      ) : null}
      {meter !== null ? <ShareMeter catalog={catalog} locale={locale} meter={meter} ringRoom={hold?.ring ?? null} /> : heldMeter === null ? null : (
        <div className="a4Meter a4ImpactHeld" data-ring={heldMeter.ring === null ? undefined : "mid"} aria-hidden="true">
          <div className="a4MeterPicture">
            <span className="a4MeterTrack" />
            {heldMeter.marks === null || heldMeter.marks.length < 2 ? null : <span className="a4MeterMarks" />}
            <span className="a4MeterKey" data-text={meterKey(catalog, locale, heldMeter.marks ?? [], heldMeter.ring)} />
          </div>
        </div>
      )}
    </div>
  );
}

/** The key under the meter: what the fill and the fainter part are, then the marks and the ring when it has them. */
function meterKey(catalog: MessageCatalog, locale: string, marked: readonly number[], ring: DigMode | null): string {
  return [
    t(catalog, "v4.meter.keyFill"),
    marked.length > 1 ? tPlural(catalog, "v4.meter.keyMarks", marked[marked.length - 1]!, locale, { list: listOf(marked, locale) }) : null,
    ring === null ? null : t(catalog, "v4.meter.keyRing", { mode: t(catalog, `v4.digMode.${ring}`) })
  ].filter((part): part is string => part !== null).join(" ");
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

function ShareMeter({ catalog, locale, meter, ringRoom }: Readonly<{
  catalog: MessageCatalog; locale: string; meter: ShareMeterModel;
  /** The other depth, still being read: the room of its ring and of its part of the key is kept until it lands; null: none. */
  ringRoom: DigMode | null;
}>) {
  const ring = meter.ring;
  const ringWords = ring === null ? null : `${t(catalog, `v4.digMode.${ring.mode}`)} ${sharePermilleText(ring.permille, locale)}%`;
  const edge = ring === null ? "mid" : ring.at < 18 ? "start" : ring.at > 82 ? "end" : "mid";
  const marked = meter.marks.map((mark) => mark.paths);
  const key = meterKey(catalog, locale, marked, ring?.mode ?? null);
  const roomFor = ring === null ? ringRoom : null;
  const style = {
    "--a4-fill": `${meter.fill}%`,
    "--a4-high": `${meter.high}%`,
    ...(ring === null ? {} : { "--a4-ring": `${ring.at}%` })
  } as CSSProperties;
  return (
    <div className="a4Meter" data-ring={ring === null ? (roomFor === null ? undefined : "mid") : edge} style={style}>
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
        {roomFor === null ? <span className="a4MeterKey">{key}</span> : (
          // Both keys lie in one cell: the drawn one, and unseen the one with the ring's words, so the key keeps that one's height.
          <span className="a4MeterKey a4MeterKeyRoom">
            <span>{key}</span>
            <span className="a4ImpactHeld" data-text={meterKey(catalog, locale, marked, roomFor)} />
          </span>
        )}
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
