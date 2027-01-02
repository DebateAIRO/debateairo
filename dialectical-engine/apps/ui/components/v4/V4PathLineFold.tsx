"use client";

import { useCallback, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject, type TransitionEvent } from "react";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { lettersWide } from "@/lib/v4/lettersWide";
import { I } from "@/components/ui/kit";

/*
 * V 2026-12-07 (canvas "Debate pane — collapsible cards", option A with its animation): a path card's line stops after four
 * lines and fades out; "Read it all" opens the rest and "Show less" closes it again. The line grows to its own height and
 * the fade goes as it opens; closed, it shrinks back to four lines under the fade. A line that fits in four lines has no fade
 * and no button. The person's system asking for less motion opens and closes it at once.
 *
 * The card is one button that holds all its words (12-map.css, .mp-cbMain), and a button cannot hold another, so the
 * "Read it all" button is laid over the card as its dots are: the line keeps the button's room under it (.m4LineRoom), and
 * the button sits on that room, at the same distance from the card's foot, which never changes height while the line moves.
 * The whole line stays in the page, so a screen reader reads all of it, folded or not.
 *
 * V 2026-12-14 (design B, "On the fold", ui_designs/path-line-read-draft.html): the pill became the card's fold line. The line
 * fades over its last line and a half only, and a thin rule under it carries the words and an arrow; pressed, the words slide to
 * the other ones on the same spot and the fade goes as the line opens. The rule takes a row of 20 px; the button laid over it is
 * a finger's height, its middle on the row's middle.
 */

/**
 * Past this many letters (lettersWide) a line is taken to run past four lines until it is measured, so the page the server draws has the
 * fold's row and its button, and the card does not grow when they come. Four lines hold 133 to 145 letters, by language, in the map's
 * column.
 */
const LIKELY_LONG = 140;
/**
 * In a laptop's tree the column changes with the window, and the server does not know the window: four lines hold about 195 letters
 * below 1200 px, where the cards stand two beside each other, 90 from there, and more with every step up to the map's own column
 * (measured in five languages, 2 Jan 2027). So the row and the button are drawn for a line that runs past them somewhere, with the
 * window's width from which the line fits, and 12-map.css leaves them out there until the line is measured.
 */
const NARROW_HOLDS = [[90, "1200"], [103, "1240"], [114, "1280"], [130, "1320"], [140, "1366"], [195, "1440"]] as const;

/** From which window width on the line fits a laptop's column ("never" when it runs past it at each); null when it fits at every width. */
export function lineFitsFrom(letters: number): string | null {
  const from = NARROW_HOLDS.find(([holds]) => letters <= holds)?.[1] ?? "never";
  return from === "1200" ? null : from;
}

export type PathLineFold = Readonly<{
  /** The box the button is laid over (the card's own positioned box): put it on that element's `ref`. */
  hostRef: RefObject<HTMLElement | null>;
  /** The line, folded to four lines with its room under it while it runs longer. */
  line: ReactNode;
  /** The "Read it all" / "Show less" button, a sibling of the card's button inside the host (null while the line fits). */
  toggle: ReactNode;
}>;

function lessMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * The folded line of a path card. `text` is the line; `pathId` names the row the button hangs under on the map's keys;
 * `className` and `extra` are the line's own (as the card drew it before).
 */
export function usePathLineFold(props: Readonly<{
  text: string;
  pathId: string;
  catalog: MessageCatalog;
  className: string;
  extra?: Readonly<Record<string, string | undefined>>;
  /** The card stands in a laptop's tree, whose column is narrower. */
  narrow?: boolean;
}>): PathLineFold {
  const { text, catalog } = props;
  const lineId = useId();
  const hostRef = useRef<HTMLElement | null>(null);
  const lineRef = useRef<HTMLSpanElement | null>(null);
  const roomRef = useRef<HTMLSpanElement | null>(null);
  const toggleRef = useRef<HTMLButtonElement | null>(null);
  const [long, setLong] = useState(() => props.narrow === true ? lineFitsFrom(lettersWide(text)) !== null : lettersWide(text) > LIKELY_LONG);
  /** Until the line is measured in a laptop's tree: the window's width from which it is taken to fit. */
  const [fitsFrom, setFitsFrom] = useState(() => props.narrow === true ? lineFitsFrom(lettersWide(text)) ?? undefined : undefined);
  const [open, setOpen] = useState(false);
  // While it moves the fade stays on; once open and still, the line has no height limit (so a narrower window never cuts it).
  const [moving, setMoving] = useState(false);
  const [height, setHeight] = useState<string | undefined>(undefined);

  // The button rides on its room, as far from the card's bottom as the room is (the foot under it keeps its height). It is
  // taller than the room's row, so its middle sits on the row's middle.
  const place = useCallback(() => {
    const host = hostRef.current;
    const room = roomRef.current;
    const toggle = toggleRef.current;
    if (host === null || room === null || toggle === null) return;
    const row = room.getBoundingClientRect();
    // `bottom` counts from inside the host's border: the card's own box has a 1 px border, a host around the card has none.
    const border = host.offsetHeight - host.clientHeight - host.clientTop;
    const gap = host.getBoundingClientRect().bottom - border - row.bottom - (toggle.offsetHeight - row.height) / 2;
    toggle.style.bottom = `${Math.max(0, Math.round(gap))}px`;
  }, []);

  useLayoutEffect(() => {
    const line = lineRef.current;
    if (line === null) return;
    const measure = () => {
      // Folded and still, the line is as tall as four lines: it runs longer when its words need more. Never while it moves: a
      // line shrinking from its full height is as tall as its words, and taking the button away then would drop its focus.
      if (!open && !moving) setLong(line.scrollHeight > line.clientHeight + 1);
      setFitsFrom(undefined);
      place();
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(measure);
    watch.observe(line);
    if (hostRef.current !== null) watch.observe(hostRef.current);
    return () => watch.disconnect();
  }, [open, moving, text, place, long, fitsFrom]);

  const press = () => {
    const line = lineRef.current;
    const host = hostRef.current;
    const still = lessMotion();
    if (line === null) return;
    if (!open) {
      setOpen(true);
      setMoving(!still);
      setHeight(still ? "none" : `${line.scrollHeight}px`);
      return;
    }
    // From no limit to four lines: start from the height it has now, so the line has somewhere to shrink from.
    line.style.maxHeight = `${line.scrollHeight}px`;
    void line.offsetHeight;
    setOpen(false);
    setMoving(!still);
    setHeight(undefined);
    // A long line read to its end may have taken the card's top off the screen: bring the card's top back.
    if (host !== null && host.getBoundingClientRect().top < 0) host.scrollIntoView({ block: "start", behavior: still ? "auto" : "smooth" });
  };

  const settle = (event: TransitionEvent<HTMLSpanElement>) => {
    if (event.target !== event.currentTarget || event.propertyName !== "max-height") return;
    setMoving(false);
    if (open) setHeight("none");
  };

  // The fade goes as the line opens and comes back as it closes (12-map.css animates its depth with the height).
  const faded = long && !open;
  const line = (
    <>
      <span
        ref={lineRef}
        id={lineId}
        className={`${props.className} m4PathLine${faded ? " m4PathLineFaded" : ""}`}
        data-line-open={long ? String(open) : undefined}
        data-line-fits={fitsFrom}
        style={height === undefined ? undefined : { maxHeight: height }}
        onTransitionEnd={settle}
        {...props.extra}
      >
        {text}
      </span>
      {long ? <span ref={roomRef} className="mp-cbRoom m4LineRoom" data-line-fits={fitsFrom} aria-hidden="true" /> : null}
    </>
  );
  const toggle = long ? (
    <button
      ref={toggleRef}
      type="button"
      className="m4LineToggle"
      data-line-fits={fitsFrom}
      // The map's keys reach it as a row under its path, as the path's dots (useMapKeys).
      data-row={`line:${props.pathId}`}
      data-parent={`path:${props.pathId}`}
      aria-expanded={open}
      aria-controls={lineId}
      onClick={press}
    >
      {/* The rule's two halves are the button's ::before and ::after. Both labels share one spot, so the words slide in place
          and the arrow never moves; the one not shown is left out of the button's name. */}
      <span className="m4LineTab">
        <span className="m4LineWords">
          <span className="m4LineAll" aria-hidden={open ? "true" : undefined}>{t(catalog, "v4.paths.lineAll")}</span>
          <span className="m4LineLess" aria-hidden={open ? undefined : "true"}>{t(catalog, "v4.paths.lineLess")}</span>
        </span>
        <I.chev />
      </span>
    </button>
  ) : null;
  return { hostRef, line, toggle };
}

/** The same fold for a card drawn inline in a list (hooks cannot run in a loop): `children` draws the card with it. */
export function PathLineFoldHost(props: Readonly<{
  text: string;
  pathId: string;
  catalog: MessageCatalog;
  className: string;
  extra?: Readonly<Record<string, string | undefined>>;
  /** The card stands in a laptop's tree, whose column is narrower. */
  narrow?: boolean;
  children: (fold: PathLineFold) => ReactNode;
}>) {
  const { children, ...rest } = props;
  return <>{children(usePathLineFold(rest))}</>;
}
