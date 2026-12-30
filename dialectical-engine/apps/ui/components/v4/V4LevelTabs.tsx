"use client";

import { useLayoutEffect, useRef } from "react";

/*
 * The start step's level choice (owner, 6 Dec 2026, draft A "Glide"): three native radios drawn as the design's tabs, with one
 * pill that glides to the level picked. Its front edge goes first and its back edge follows 70ms later, so it stretches a
 * little on the way and settles. The gold level (Expert) turns the pill the pricing page's gold; as it lands a gold ripple
 * spreads from the point pressed and one glint crosses it, as the Max tile does (app/design/screens/landing.css).
 * Since 28 Dec 2026 (owner) the pill is one flat, larger key, and a small pointer glides with it (.lvTip), from the plate that holds the
 * level's sentence (V4LevelText) to the level picked.
 *
 * What it costs, after the pricing ring (components/landing/motion.mjs): every move is a Web Animation of transform and
 * opacity only, so the compositor plays it. The pill is drawn as two parts so it never scales: a clip with a round left end
 * that slides to the pill's left edge, and inside it a fill with a round right end that slides to the pill's right edge;
 * what shows is where they overlap. Each part sits at the row's start and the script measures from
 * the left, so it works in either writing direction. Sizes are read when the row changes size (a ResizeObserver, after layout), never on a
 * pick; every word is always bold, so picking moves no tab. A level set by the page (not picked here) moves
 * the pill without playing anything, and with less motion asked for, nothing plays.
 */

type Edges = { readonly l: number; readonly r: number };

const GLIDE_MS = 420;
const LAG_MS = 70;
const FRAMES = 24;
const SETTLE_MS = 420;
const GLINT_MS = 700;
const GLINT_DELAY_MS = 240;
const RIPPLE_MS = 650;
const EASE = "cubic-bezier(.23,1,.32,1)";
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/** The page's --ease, cubic-bezier(.23,1,.32,1), as a function of time (0..1), by bisection. */
function easeOut(x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const at = (t: number, a: number, b: number): number => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
  let lo = 0, hi = 1, t = x;
  for (let i = 0; i < 24; i += 1) {
    t = (lo + hi) / 2;
    if (at(t, 0.23, 0.32) < x) lo = t; else hi = t;
  }
  return at(t, 1, 1);
}

function lessMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

/** Whether the browser plays Web Animations (jsdom does not). */
function canAnimate(element: Element): boolean {
  return typeof (element as HTMLElement).animate === "function";
}

export function V4LevelTabs<T extends string>({ options, value, name, gold, labelOf, onPick }: Readonly<{
  options: readonly T[];
  value: T;
  /** The radios' shared name. */
  name: string;
  /** The level drawn in gold. */
  gold: T;
  labelOf: (option: T) => string;
  onPick: (option: T) => void;
}>) {
  const row = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLSpanElement>(null);
  const clip = useRef<HTMLSpanElement>(null);
  const fill = useRef<HTMLSpanElement>(null);
  const goldPill = useRef<HTMLSpanElement>(null);
  const glint = useRef<HTMLSpanElement>(null);
  const ripple = useRef<HTMLSpanElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const edges = useRef(new Map<string, Edges>());
  const width = useRef(0);
  /** Whether the row reads right to left: the gold pill and the ripple then sit at the row's and the tab's right. */
  const rtl = useRef(false);
  /** The level the pill stands on. */
  const shown = useRef<T>(value);
  /** Set by a pick here (pointer or keys), so only a pick plays; where the pointer pressed, inside the tab picked. */
  const picked = useRef<{ option: T; x: number | null; y: number | null } | null>(null);
  const playing = useRef<Animation[]>([]);

  const stop = (): void => {
    playing.current.forEach((animation) => animation.cancel());
    playing.current = [];
  };

  /** Where the pointer goes for these edges: under their middle, counted from the row's start. */
  const tipAt = (at: Edges): string => `translateX(${(at.l + at.r) / 2 - (rtl.current ? width.current : 0)}px)`;

  /** Puts the pill on these edges and the pointer under its middle, with no motion. */
  const place = (at: Edges): void => {
    if (thumb.current) thumb.current.style.transformOrigin = `${(at.l + at.r) / 2}px 50%`;
    if (tip.current) tip.current.style.transform = tipAt(at);
    if (clip.current) clip.current.style.transform = `translateX(${at.l}px)`;
    if (fill.current) fill.current.style.transform = `translateX(${at.r - at.l - width.current}px)`;
  };

  /** Reads the tabs' edges. Called at mount and when the row changes size, when layout is already done. */
  const measure = (): void => {
    const host = row.current;
    if (!host) return;
    width.current = host.clientWidth;
    rtl.current = getComputedStyle(host).direction === "rtl";
    for (const tab of host.querySelectorAll<HTMLElement>("[data-v]")) {
      edges.current.set(tab.dataset.v ?? "", { l: tab.offsetLeft, r: tab.offsetLeft + tab.offsetWidth });
    }
    for (const part of [clip.current, fill.current]) if (part) part.style.width = `${width.current}px`;
    const goldAt = edges.current.get(gold);
    if (goldPill.current && goldAt) {
      goldPill.current.style.width = `${goldAt.r - goldAt.l}px`;
      const start = rtl.current ? width.current - (goldAt.r - goldAt.l) : 0;
      goldPill.current.style.transform = `translateX(${goldAt.l - start}px)`;
    }
    const at = edges.current.get(shown.current);
    if (at && width.current > 0) {
      stop();
      place(at);
      host.dataset.glide = "1";
    }
  };

  useLayoutEffect(() => {
    measure();
    const host = row.current;
    if (!host || typeof ResizeObserver !== "function") return undefined;
    const observer = new ResizeObserver(() => measure());
    observer.observe(host);
    return () => {
      observer.disconnect();
      stop();
    };
    // measure reads refs only; the row is observed once
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useLayoutEffect(() => {
    if (value === shown.current) return;
    const from = edges.current.get(shown.current), to = edges.current.get(value);
    const pick = picked.current?.option === value ? picked.current : null;
    shown.current = value;
    picked.current = null;
    if (thumb.current) thumb.current.style.transform = "";
    if (!from || !to) return;
    stop();
    place(to);
    if (pick === null || lessMotion() || !clip.current || !fill.current || !canAnimate(clip.current)) return;

    // the front edge leads: moving right, the right edge; moving left, the left edge
    const total = GLIDE_MS + LAG_MS, rightLeads = to.l > from.l;
    const clipFrames: Keyframe[] = [], fillFrames: Keyframe[] = [];
    for (let i = 0; i <= FRAMES; i += 1) {
      const ms = (total * i) / FRAMES;
      const lead = easeOut(ms / GLIDE_MS), lag = easeOut((ms - LAG_MS) / GLIDE_MS);
      const l = from.l + (to.l - from.l) * (rightLeads ? lag : lead);
      const r = from.r + (to.r - from.r) * (rightLeads ? lead : lag);
      clipFrames.push({ transform: `translateX(${l}px)` });
      fillFrames.push({ transform: `translateX(${r - l - width.current}px)` });
    }
    playing.current.push(clip.current.animate(clipFrames, { duration: total, easing: "linear" }));
    playing.current.push(fill.current.animate(fillFrames, { duration: total, easing: "linear" }));
    if (tip.current) {
      playing.current.push(tip.current.animate([{ transform: tipAt(from) }, { transform: tipAt(to) }], { duration: GLIDE_MS, easing: EASE }));
    }

    const tab = row.current?.querySelector<HTMLElement>(`[data-v="${value}"]`);
    const word = tab?.querySelector<HTMLElement>(".lvWord");
    if (word) {
      playing.current.push(word.animate([
        { transform: "scale(.92)" }, { transform: "scale(1.04)", offset: 0.55 }, { transform: "none" }
      ], { duration: SETTLE_MS, easing: EASE }));
    }
    if (value !== gold || !tab) return;
    if (glint.current) {
      playing.current.push(glint.current.animate([
        { transform: "translateX(-130%) skewX(-20deg)" }, { transform: "translateX(230%) skewX(-20deg)" }
      ], { duration: GLINT_MS, easing: "linear", delay: GLINT_DELAY_MS }));
    }
    if (ripple.current) {
      // from the point pressed, or the tab's middle when picked with the keys; one size, twice the tab's diagonal, scaled
      const w = to.r - to.l, h = tab.offsetHeight;
      const x = pick.x ?? w / 2, y = pick.y ?? h / 2, size = Math.hypot(w, h) * 2;
      const cx = x - size / 2 - (rtl.current ? w - size : 0), cy = y - size / 2;
      ripple.current.style.width = ripple.current.style.height = `${size}px`;
      playing.current.push(ripple.current.animate([
        { transform: `translate(${cx}px,${cy}px) scale(0)`, opacity: 0.9 },
        { transform: `translate(${cx}px,${cy}px) scale(1)`, opacity: 0 }
      ], { duration: RIPPLE_MS, easing: EASE }));
    }
    // reads refs only; it runs on each new level
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  /** Pointed at, the pill leans 3px toward the tab. */
  const lean = (option: T | null): void => {
    const host = thumb.current;
    if (!host) return;
    const from = edges.current.get(shown.current), to = option === null ? undefined : edges.current.get(option);
    host.style.transform = option === null || option === shown.current || !from || !to || lessMotion()
      ? "" : `translateX(${to.l > from.l ? 3 : -3}px)`;
  };

  return (
    <div ref={row} className="tabs a4AskLevelRow" data-gold-on={value === gold ? "1" : undefined}>
      {options.map((option) => (
        <label
          key={option}
          className={option === value ? "tab on a4AskLevelChip" : "tab a4AskLevelChip"}
          data-checked={option === value}
          data-v={option}
          data-gold={option === gold ? "1" : undefined}
          onPointerDown={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            picked.current = { option, x: event.clientX - box.left, y: event.clientY - box.top };
          }}
          onPointerEnter={() => lean(option)}
          onPointerLeave={() => lean(null)}
        >
          {option === gold ? <span ref={ripple} className="lvRip" aria-hidden="true" /> : null}
          <input
            type="radio"
            className="sr a4AskLevelInput"
            name={name}
            value={option}
            checked={option === value}
            onChange={() => {
              if (picked.current?.option !== option) picked.current = { option, x: null, y: null };
              onPick(option);
            }}
          />
          <span className="lvWord">{labelOf(option)}</span>
        </label>
      ))}
      <span ref={thumb} className="lvThumb" aria-hidden="true">
        <span ref={clip} className="lvClip"><span ref={fill} className="lvFill" /></span>
        <span ref={goldPill} className="lvGold"><span ref={glint} className="lvGlint" /></span>
      </span>
      <span ref={tip} className="lvTip" aria-hidden="true" />
    </div>
  );
}
