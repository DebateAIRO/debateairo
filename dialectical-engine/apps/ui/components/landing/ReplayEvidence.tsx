import type { JSX } from "react";
import { formatNumber } from "@/lib/i18n/translate";
import type { ReplayCopy } from "./replayCopy";
import { TWICE } from "./twice";

const airport = "https://bucharestairports.ro/aeroportul-international-henri-coanda-bucuresti/acces-la-si-de-la-aeroport/";
const station = "https://magistrala6.ro/sectiunea-nord/statia-aeroport-otopeni/";

function Source({ href, label, fact }: { href: string; label: string; fact: string }): JSX.Element {
  return <li><a href={href} target="_blank" rel="noopener noreferrer nofollow">{label} ↗</a> · {fact}</li>;
}

type EvidenceProps = {
  copy: ReplayCopy;
  fares: boolean;
  locale: string;
  value: number;
  onChange: (value: number) => void;
};

export function ReplayEvidence({ copy: c, fares }: Pick<EvidenceProps, "copy" | "fares">): JSX.Element {
  const basis = TWICE.paid.source;
  return <>
    <h3>{fares ? c.gap : c.evidence}</h3>
    {fares ? <>
      <p>{c.richmond}</p>
      <blockquote cite={basis.href}>
        <span lang={basis.language}>{basis.quote}</span>{" "}
        <a href={basis.href} target="_blank" rel="noopener noreferrer nofollow">{c.source} ↗</a>
      </blockquote>
    </> : <>
      <ul className="replayFacts">
        <Source href={airport+"tren/"} label={c.rail} fact={c.railFact}/>
        <Source href={airport+"autobuz/"} label={c.road} fact={c.roadFact}/>
        <Source href={station} label={c.station} fact={c.stationFact}/>
      </ul>
      <p className="replayNote">{c.date}</p>
    </>}

    <p>{fares ? c.breakEven : c.unknownStill}</p>
    {!fares && <p className="replayNote">{c.waitHint}</p>}
  </>;
}

// Illustrative inputs, never a live timetable or an estimate of actual avoidable costs.
export function Scenario({ copy: c, fares, locale, value, onChange }: EvidenceProps): JSX.Element {
  const railMinutes = 20;
  const busWait = 5;
  const tie = value + railMinutes - busWait;
  const gap = 7_000_000 - 2_000_000 * value / 100;
  const usd = (value: number) => formatNumber(locale, value, { style: "currency", currency: "USD", maximumFractionDigits: 0 });
  const units = fares ? value + "%" : value + " " + c.minuteUnit;
  return <div className="replayCalc">
    {fares && <p className="replayNote">{c.trialSummary}</p>}
    <label>
      <span>{fares ? c.avoid : c.wait}</span> <b>{units}</b>
      <input type="range" min={0} max={fares ? 100 : 40} step={5} value={value}
        aria-valuetext={units} onChange={event => onChange(event.currentTarget.valueAsNumber)}/>
    </label>
    {fares ? <>
      <div className="replaySum">{c.gapLabel} <strong>{usd(gap)}</strong></div>
      <output>{gap <= 5_500_000 ? c.covered : c.short}</output>
    </> : <>
      <div className="replaySum">{c.busWait} <b>{busWait} {c.minuteUnit}</b></div>
      <div className="replaySum">{c.busLimit} <strong>≈ {tie} {c.minuteUnit}</strong></div>
      <output>{c.tie.replace("{minutes}", String(tie))}</output>
      <details><summary>{c.formula}</summary><p className="replayNote">{c.calculation}</p></details>
    </>}
  </div>;
}
