"use client";
import { useEffect, useRef, useState, type JSX, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import { barTicks, gapsOf, isUncounted, lineTicks, marksOf } from "../../lib/rightNow.js";
import type { RightNowCompany, RightNowPage } from "@debateai/contract";
import type { RightNowWords } from "./rightNowWords";

/*
 * The two graphs of the Team page's "Right now" tab. Both are drawn at the width they get, so their words keep their size on
 * a phone. Each one can be read four ways: by eye, by its name (what it shows, in a sentence), a point at a time with the
 * pointer or the arrow keys, and as the table of numbers beside it (RightNowPanel).
 */
const MINUTE = 60_000;
/** The width drawn at before the page has been measured. */
const FIRST_WIDTH = 600;
/** Half of the widest words a point says, so the box that says them stays inside the graph. */
const TIP_HALF = 84;

function useWidth(box: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(FIRST_WIDTH);
  useEffect(() => {
    const element = box.current;
    if (element === null) return;
    const measure = (): void => { if (element.clientWidth > 0) setWidth(element.clientWidth); };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(measure);
    watch.observe(element);
    return () => watch.disconnect();
  }, [box]);
  return width;
}

type Point = Readonly<{ x: number; y: number; value: string; when: string }>;
/**
 * Reading a graph a point at a time: the pointer picks the nearest point, the arrow keys, Home and End walk along them from
 * the newest. What the keys reach is also said aloud; what the pointer passes over is not.
 */
function useReading(points: readonly Point[]) {
  const [at, setAt] = useState<number | null>(null);
  const [spoken, setSpoken] = useState("");
  const kept = useRef<number | null>(null);
  const go = (index: number, aloud: boolean): void => {
    const next = Math.max(0, Math.min(points.length - 1, index));
    kept.current = next;
    setAt(next);
    setSpoken(aloud && points[next] !== undefined ? `${points[next].when}: ${points[next].value}` : "");
  };
  const leave = (): void => { setAt(null); setSpoken(""); };
  const handlers = {
    tabIndex: 0,
    onPointerMove: (event: PointerEvent<SVGSVGElement>) => {
      const x = event.clientX - event.currentTarget.getBoundingClientRect().left;
      let nearest = 0;
      points.forEach((point, index) => { if (Math.abs(point.x - x) < Math.abs(points[nearest]!.x - x)) nearest = index; });
      go(nearest, false);
    },
    onPointerLeave: leave,
    onFocus: () => go(kept.current ?? points.length - 1, true),
    onBlur: leave,
    onKeyDown: (event: KeyboardEvent<SVGSVGElement>) => {
      const from = at ?? kept.current ?? points.length - 1;
      const to = event.key === "ArrowLeft" ? from - 1 : event.key === "ArrowRight" ? from + 1 : event.key === "Home" ? 0 : event.key === "End" ? points.length - 1 : null;
      if (to === null) return;
      event.preventDefault();
      go(to, true);
    }
  };
  // After an update there may be fewer points than the one kept.
  const shown = at === null ? null : points[Math.min(at, points.length - 1)] ?? null;
  return { at: shown === null ? null : Math.min(at!, points.length - 1), shown, spoken, handlers };
}
function Tip({ point, width }: { point: Point | null; width: number }): JSX.Element | null {
  if (point === null) return null;
  return <div className="rn-tip" aria-hidden="true" style={{ left: Math.max(TIP_HALF, Math.min(width - TIP_HALF, point.x)), top: point.y - 8 }}><b>{point.value}</b><br/>{point.when}</div>;
}

const LINE = { height: 230, left: 24, right: 20, top: 34, bottom: 26 };
/** How far apart the numbered marks stay at least, so two moments close together do not cover each other. */
const MARK_ROOM = 22;

/** How many waited at each minute of the last hour. A stretch that was not counted is left open, never drawn as nobody waiting. */
export function LineChart({ page, words }: { page: RightNowPage; words: RightNowWords }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const width = useWidth(box);
  const { points } = page.line;
  const from = Date.parse(page.line.from);
  const length = Math.max(MINUTE, Date.parse(page.line.to) - from);
  const ticks = lineTicks(Math.max(0, ...points.map((point) => point.waiting ?? 0)));
  const x = (at: number): number => LINE.left + ((at - from) / length) * (width - LINE.left - LINE.right);
  const base = LINE.height - LINE.bottom;
  const y = (value: number): number => base - (value / ticks[ticks.length - 1]!) * (base - LINE.top);
  const reading = useReading(points.map((point) => ({ x: x(Date.parse(point.at)), y: y(point.waiting ?? 0), when: words.clock(point.at),
    value: point.waiting === null ? words.say("line.notCounted") : words.say("line.point", { count: point.waiting }) })));

  // One stepped path per counted stretch: the number holds until the minute it changes.
  const stretches: { edge: string; start: number; end: number }[] = [];
  for (const point of points) {
    const px = x(Date.parse(point.at));
    const open = stretches.at(-1);
    if (point.waiting === null) { if (open !== undefined && open.edge !== "") stretches.push({ edge: "", start: 0, end: 0 }); continue; }
    if (open === undefined || open.edge === "") {
      if (open !== undefined) stretches.pop();
      stretches.push({ edge: `M${px} ${y(point.waiting)}`, start: px, end: px });
    } else { open.edge += `H${px}V${y(point.waiting)}`; open.end = px; }
  }
  const drawn = stretches.filter((stretch) => stretch.edge !== "");
  const last = points.at(-1);

  // The marks keep their order and their moments; only the numbered circles move apart, then back inside the graph.
  const marks = [...marksOf(page)].map(([change, number]) => ({ number, at: x(Date.parse(change.at)), circle: 0 }));
  marks.forEach((mark, index) => { mark.circle = Math.max(mark.at, index === 0 ? 10 : marks[index - 1]!.circle + MARK_ROOM); });
  for (let index = marks.length - 1; index >= 0; index--) marks[index]!.circle = Math.min(marks[index]!.circle, index === marks.length - 1 ? width - 10 : marks[index + 1]!.circle - MARK_ROOM);

  return <div className="rn-chart" ref={box}>
    <svg viewBox={`0 0 ${width} ${LINE.height}`} height={LINE.height} role="img" aria-label={words.lineLabel(page)} {...reading.handlers} data-line-chart="">
      {ticks.map((tick) => <g key={tick}><line x1={LINE.left} x2={width - LINE.right} y1={y(tick)} y2={y(tick)} className="rn-rule"/><text x={0} y={y(tick) + 4}>{tick}</text></g>)}
      {points.map((point, minute) => minute % 15 !== 0 ? null
        : <text key={point.at} x={x(Date.parse(point.at))} y={LINE.height - 6} textAnchor={minute === 0 ? "start" : minute === points.length - 1 ? "end" : "middle"}>{words.clock(point.at)}</text>)}
      {gapsOf(points).map((gap) => <rect key={gap.from} x={x(Date.parse(gap.from))} y={LINE.top} width={Math.max(2, x(Date.parse(gap.to)) - x(Date.parse(gap.from)))} height={base - LINE.top} className="rn-gap" data-line-gap=""/>)}
      {marks.map((mark) => <g key={mark.number} data-line-mark={mark.number}>
        <path d={`M${mark.circle} 23L${mark.at} 32V${base}`} className="rn-markLine"/>
        <circle cx={mark.circle} cy={13} r={10} className="rn-markDot"/><text x={mark.circle} y={17} textAnchor="middle" className="rn-markNo">{mark.number}</text>
      </g>)}
      {drawn.map((stretch) => <g key={stretch.start}>
        <path d={`${stretch.edge}V${base}H${stretch.start}Z`} className="rn-area"/><path d={stretch.edge} className="rn-edge" data-line-stretch=""/>
      </g>)}
      {last === undefined || last.waiting === null ? null : <>
        <circle cx={x(Date.parse(last.at))} cy={y(last.waiting)} r={5} className="rn-end"/>
        <text x={x(Date.parse(last.at)) - 2} y={y(last.waiting) - 11} textAnchor="end" className="rn-key">{words.say("line.now", { count: last.waiting })}</text>
      </>}
      {reading.shown === null ? null : <line x1={reading.shown.x} x2={reading.shown.x} y1={24} y2={base} className="rn-cursor"/>}
    </svg>
    <Tip point={reading.shown} width={width}/>
    <span className="sr" aria-live="polite">{reading.spoken}</span>
  </div>;
}

const BARS = { height: 104, left: 28, top: 6, bottom: 22 };
/** One company's calls in five-minute bars: answered from the ground up, not answered on top of them, on every company's one scale. */
export function CompanyChart({ page, company, words }: { page: RightNowPage; company: RightNowCompany; words: RightNowWords }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const width = useWidth(box);
  const ticks = barTicks(page.companies);
  const base = BARS.height - BARS.bottom;
  const y = (value: number): number => base - (value / ticks[2]) * (base - BARS.top);
  const slot = (width - BARS.left) / Math.max(1, company.bars.length);
  const bar = Math.max(3, Math.min(24, slot - 4));
  const x = (index: number): number => BARS.left + slot * index + slot / 2;
  const end = (from: string): string => words.clock(new Date(Date.parse(from) + 5 * MINUTE).toISOString());
  const reading = useReading(company.bars.map((each, index) => ({ x: x(index), y: y(each.answered + each.not_answered),
    value: isUncounted(page, each) ? words.say("line.notCounted") : words.say("who.point", { answered: each.answered, notAnswered: each.not_answered }), when: words.say("who.span", { from: words.clock(each.from), to: end(each.from) }) })));
  /** A bar with its two upper corners rounded, standing at `foot`. */
  const cap = (index: number, foot: number, height: number): string => {
    const round = Math.min(4, height, bar / 2);
    return `M${x(index) - bar / 2} ${foot}V${foot - height + round}q0 ${-round} ${round} ${-round}H${x(index) + bar / 2 - round}q${round} 0 ${round} ${round}V${foot}Z`;
  };
  return <div className="rn-chart" ref={box}>
    <svg viewBox={`0 0 ${width} ${BARS.height}`} height={BARS.height} role="img" {...reading.handlers} data-company-chart={company.company}
      aria-label={words.say("who.label", { company: words.name(company.company), answered: company.last_hour.answered, notAnswered: company.last_hour.not_answered, from: company.bars[0] === undefined ? "" : words.clock(company.bars[0].from) })}>
      {ticks.map((tick) => <g key={tick}><line x1={BARS.left} x2={width} y1={y(tick)} y2={y(tick)} className="rn-rule"/><text x={0} y={y(tick) + 4}>{tick}</text></g>)}
      {company.bars.map((each, index) => <g key={each.from} opacity={reading.at === null || reading.at === index ? 1 : 0.45}>
        {isUncounted(page, each) ? <rect x={x(index) - slot / 2} y={BARS.top} width={slot} height={base - BARS.top} className="rn-gap" data-bar-gap=""/> : null}
        {each.answered === 0 ? null : each.not_answered === 0 ? <path d={cap(index, base, base - y(each.answered))} className="rn-yes"/>
          : <rect x={x(index) - bar / 2} y={y(each.answered)} width={bar} height={base - y(each.answered)} className="rn-yes"/>}
        {each.not_answered === 0 ? null : <path d={cap(index, y(each.answered) - (each.answered === 0 ? 0 : 2), base - y(each.not_answered))} className="rn-no"/>}
      </g>)}
      {company.bars.map((each, index) => index % 3 === 0 ? <text key={each.from} x={x(index)} y={BARS.height - 5} textAnchor="middle">{words.clock(each.from)}</text> : null)}
    </svg>
    <Tip point={reading.shown} width={width}/>
    <span className="sr" aria-live="polite">{reading.spoken}</span>
  </div>;
}
