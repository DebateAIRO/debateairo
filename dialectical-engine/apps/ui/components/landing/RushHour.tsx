import { useState, type JSX } from "react";
import { I } from "@/components/ui/kit";
import { formatNumber } from "@/lib/i18n/translate";
import type { RushCopy } from "./mapCopy";

const places = 80;
const intervals = [3, 2, 1] as const;
const initial = { riders: 2000, minutes: 2 };
const maxRiders = 6000;

// A stylised bus stop. The queue illustrates demand, not a count of actual riders.
function Street({ riders, minutes }: typeof initial): JSX.Element {
  return <div className="rushStreet" aria-hidden="true" data-minutes={minutes}>
    <span className="rushSun"/>
    <span className="rushSky">{Array.from({ length: 24 }, (_, i) =>
      <i key={i} style={{ height: (20 + (i * 31 + i * i) % 46) + "%" }}/>)}</span>
    <span className="rushRoad"/>
    <span className="rushStop"><b>B</b></span>
    <span className="rushCrowd">{Array.from({ length: Math.ceil(riders / 500) }, (_, i) => <i key={i}/>)}</span>
    <span className="rushBus"><b/></span><span className="rushBus"><b/></span>
    <span className="rushTime">08:00 – 09:00</span>
  </div>;
}

export function RushHour({ copy: c, locale, onBack }: { copy: RushCopy; locale: string; onBack: () => void }): JSX.Element {
  const [scenario, setScenario] = useState(initial);
  const { riders, minutes } = scenario;
  const trips = 60 / minutes;
  const capacity = trips * places;
  const spare = capacity - riders;
  const verdict = spare > 0 ? c.fits : spare === 0 ? c.tight : riders > 60 * places ? c.beyond : c.more;
  const written = (value: number) => formatNumber(locale, value);
  const count = (text: string, value: number) => text.replace("{n}", written(value));

  return <section className="rushHour" aria-labelledby="rush-title">
    <div className="mapHeader">
      <h3 id="rush-title" tabIndex={-1} className="rushTitle">{c.title}</h3>
      <button type="button" className="replayText" onClick={onBack}><I.left/>{c.back}</button>
    </div>
    <Street {...scenario}/>
    <p className="mapExample">{c.note}</p>
    <div className="rushLayout">
      <div>
        <label className="mapHeader" htmlFor="rush-demand">{c.demand}<b>{written(riders)}</b></label>
        <input id="rush-demand" type="range" min="600" max={maxRiders} step="100" value={riders}
          onChange={event => setScenario({ ...scenario, riders: event.currentTarget.valueAsNumber })}/>
        <div role="group" aria-labelledby="rush-interval">
          <span id="rush-interval">{c.interval}</span>
          <div className="replayChoices">
            {intervals.map(value => <button key={value} type="button" aria-pressed={minutes === value}
              onClick={() => setScenario({ ...scenario, minutes: value })}>{value} {c.minute}</button>)}
          </div>
        </div>
      </div>
      <div className="rushCapacity" data-room={spare > 0} aria-live="polite" aria-atomic="true">
        <span>{count(c.trips, trips)}</span>
        <strong>{count(c.capacity, capacity)}</strong>
        <div className="rushMeter" aria-hidden="true">
          <i style={{ width: riders / maxRiders * 100 + "%" }}/><b style={{ insetInlineStart: capacity / maxRiders * 100 + "%" }}/>
        </div>
        <b>{spare === 0 ? c.full : count(spare > 0 ? c.spare : c.shortage, Math.abs(spare))}</b>
      </div>
    </div>
    <div className="mapAnswer" role="status"><span className="mapKicker">{c.verdict}</span><p>{verdict}</p></div>
    <div className="mapFooter">
      <button type="button" className="replayText" onClick={() => setScenario(initial)}><I.refresh/>{c.reset}</button>
      <button type="button" className="replayGo" onClick={onBack}><I.left/>{c.back}</button>
    </div>
  </section>;
}
