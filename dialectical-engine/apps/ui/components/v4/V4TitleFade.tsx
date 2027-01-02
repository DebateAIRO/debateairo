"use client";

import { useId, useLayoutEffect, useRef, useState, type ComponentPropsWithRef, type CSSProperties, type ReactNode, type RefObject } from "react";
import { titleInkOf } from "@/lib/v4/answerTeasers";
import { lettersWide } from "@/lib/v4/lettersWide";
import { I } from "@/components/ui/kit";

/*
 * A debate's title is the question
 * as the person typed it, however long. It is no longer cut with dots in the middle of a word, nor printed whole in the largest
 * type: it keeps its own type and is held to a few lines, two on a card and three as a page's title. When its words run longer
 * the last line fades out along the line.
 *   - The sentence that asks stands in full ink, and what the person wrote around it stands lighter behind it (titleInkOf in
 *     lib/v4/answerTeasers.ts). People often give the background first: then the question is drawn first, and the title is still
 *     said as it was typed, for a screen reader and for the browser's tab (the drawn words are for the eye only).
 *   - A card never opens in place: the card opens the debate (V4TitleFade).
 *   - The debate's own page title opens where it stands (V4TitleHead): a ring beside the heading, a button that says "Read it
 *     all"; a press on the words does the same. The ring has one arc for each part behind the title's sentence.
 * The whole title is always in the page. Whether the words run past their lines is measured, since it depends on the width
 * they are given; until it is measured the title is only held to its lines, save a page's title that is surely longer (firstLook). The look is in app/design/app.css (.tf…).
 */

/** The ring is measured as this, so its arcs are plain parts of it; the gap after each arc (as the answer card's ring). */
const RING = 100;
const RING_GAP = 6;

/** The words of the button that opens a page's title, and of the same button once it is open. */
export type TitleOpens = Readonly<{ all: string; less: string }>;

type Fade = Readonly<{
  box: RefObject<HTMLSpanElement | null>;
  words: RefObject<HTMLSpanElement | null>;
  /** The words run past their lines. */
  clipped: boolean;
  /** How tall the words are, whole; null until measured. */
  full: number | null;
  /**
   * The words are written right to left (their own direction, which a title takes from its words; not the page's). The title
   * carries it as data-tf-rtl, so its fade runs to the left on every browser, also those that cannot tell it in a stylesheet.
   */
  rtl: boolean;
}>;

/** What a title is drawn as until it is measured, where the page does not say more. */
const NOT_MEASURED = { clipped: false, rtl: false } as const;

/** Where a page's title is drawn, for what can be known of it before it is measured: a phone's width, or a wider page. */
export type TitleWidth = "phone" | "wide";

/**
 * From this length on, a page's title runs past its three lines wherever it is drawn: three lines of the page title's type hold about 70
 * letters on the widest phones and about 140 on a wide page (counted as lettersWide counts them).
 */
const SURELY_LONGER: Readonly<Record<TitleWidth, number>> = { phone: 84, wide: 170 };

/**
 * What the page's server draws a title as, before any browser has measured it. Only a title that is surely longer than its lines is drawn
 * cut, with its fade and its ring: they used to come on a moment after the page on every long question, and the ring's room broke the
 * lines again. Any other title waits for the measure, as before, and the measure has the last word on both.
 */
function firstLook(text: string, width: TitleWidth | undefined): Readonly<{ clipped: boolean; rtl: boolean }> {
  if (width === undefined) return NOT_MEASURED;
  if (lettersWide(text) < SURELY_LONGER[width]) return NOT_MEASURED;
  // The heading's own direction is its first letter's (dir="auto"): the fade and the ring stand at the end of its lines.
  return { clipped: true, rtl: /^\P{L}*[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/u.test(text) };
}

/**
 * Measures a title held to `lines` lines. The lines are counted from the words' own line height, never from the box as it is
 * now: an opened title's box is as tall as its words, and one that is closing is on its way down.
 */
function useFade(text: string, lines: number, first: Readonly<{ clipped: boolean; rtl: boolean }> = NOT_MEASURED): Fade {
  const box = useRef<HTMLSpanElement | null>(null);
  const words = useRef<HTMLSpanElement | null>(null);
  const [clipped, setClipped] = useState(first.clipped);
  const [full, setFull] = useState<number | null>(null);
  const [rtl, setRtl] = useState(first.rtl);
  useLayoutEffect(() => {
    const outer = box.current;
    const inner = words.current;
    if (outer === null || inner === null) return;
    const measure = (): void => {
      const height = inner.offsetHeight;
      const style = getComputedStyle(inner);
      const line = Number.parseFloat(style.lineHeight);
      const room = Number.isFinite(line) ? line * lines : outer.clientHeight;
      setFull(height);
      setClipped(height > room + 1);
      setRtl(style.direction === "rtl");
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(measure);
    watch.observe(inner);
    watch.observe(outer);
    return () => watch.disconnect();
  }, [text, lines]);
  return { box, words, clipped, full, rtl };
}

/** The title's words in their inks. `plain`: one ink (a line that is not a title). `said`: what is said when it is not what is drawn. */
function Words({ text, said, plain }: Readonly<{ text: string; said: string; plain: boolean }>) {
  const ink = plain ? null : titleInkOf(text);
  // Drawn in another order than typed (the question first), or in other words than it is said in: said first, drawn for the eye.
  const moved = ink !== null && ink.before !== "";
  const drawn = ink === null ? text : (
    <>
      <span className="tfLead">{moved ? `${ink.lead.trimEnd()} ` : ink.lead}</span>
      <span className="tfRest">{ink.before}{ink.after}</span>
    </>
  );
  if (!moved && said === text) return <>{drawn}</>;
  return <><span className="sr">{said}</span><span aria-hidden="true">{drawn}</span></>;
}

/**
 * A title held to its lines, for a card or a list: put it where the title's words were. `children` ride at the end of the words
 * (the mark shown while the card's page loads). `plain`: a line that is not a title of its own ("Dig on: ...") only fades.
 */
export function V4TitleFade(props: Readonly<{ text: string; lines: 2 | 3; plain?: boolean; children?: ReactNode }>) {
  const fade = useFade(props.text, props.lines);
  return (
    <span ref={fade.box} className="tf" data-tf-lines={props.lines} {...(fade.clipped ? { "data-tf-clipped": "" } : {})}
      {...(fade.rtl ? { "data-tf-rtl": "" } : {})}>
      <span ref={fade.words} className="tfIn">
        <Words text={props.text} said={props.text} plain={props.plain === true} />
        {props.children}
      </span>
    </span>
  );
}

/** The ring of the button that opens a title: one arc for each part behind it; opened, a whole ring is drawn over them. */
function Ring({ parts }: Readonly<{ parts: number }>) {
  const arc = RING / parts - RING_GAP;
  return (
    <>
      <svg className="tfArcs" viewBox="0 0 32 32" focusable="false" aria-hidden="true">
        <circle className="tfArc" cx="16" cy="16" r="13" pathLength={RING} strokeDasharray={`${String(arc)} ${String(RING_GAP)}`} strokeDashoffset={-RING_GAP / 2} />
        <circle className="tfWhole" cx="16" cy="16" r="13" pathLength={RING} />
      </svg>
      <I.chev />
    </>
  );
}

/**
 * A page's title held to three lines, with the heading itself: `heading` is the heading's own (its class, its ref, the language
 * of its words, its marks). `text` is what is drawn and `said` what the title says when that differs (a running debate draws
 * its question as it was sent). When the words run longer, the button stands beside the heading, never inside it, so the
 * heading's words stay the title alone. It stands at the end of the title's own lines: on the left for a title written right
 * to left, whichever way the page around it is written. `width`: where a page the server draws puts it (firstLook); absent: the
 * title is drawn uncut until it is measured.
 */
export function V4TitleHead(props: Readonly<{
  text: string;
  said?: string;
  opens: TitleOpens;
  width?: TitleWidth;
  heading: Omit<ComponentPropsWithRef<"h1">, "children"> & Readonly<Record<`data-${string}`, string | undefined>>;
}>) {
  const fade = useFade(props.text, 3, firstLook(props.text, props.width));
  const id = useId();
  const [opened, setOpened] = useState(false);
  const more = fade.clipped;
  const open = more && opened;
  const toggle = (): void => setOpened(!open);
  // A press on the words opens it too; never while the reader is selecting them.
  const pressWords = (): void => {
    if (more && (window.getSelection()?.toString() ?? "") === "") toggle();
  };
  const ink = titleInkOf(props.text);
  return (
    <div className="tfHead" {...(more ? { "data-tf-more": "" } : {})} {...(fade.rtl ? { "data-tf-rtl": "" } : {})}>
      <h1 {...props.heading}>
        <span ref={fade.box} className="tf" data-tf-lines={3} {...(more ? { "data-tf-clipped": "" } : {})} {...(open ? { "data-tf-open": "" } : {})}
          {...(fade.rtl ? { "data-tf-rtl": "" } : {})}
          style={more && fade.full !== null ? { "--tf-full": `${String(fade.full)}px` } as CSSProperties : undefined} onClick={pressWords}>
          <span ref={fade.words} className="tfIn" id={more ? id : undefined}>
            <Words text={props.text} said={props.said ?? props.text} plain={false} />
          </span>
        </span>
      </h1>
      {more ? (
        <button type="button" className="tfRing" aria-expanded={open} aria-controls={id} aria-label={open ? props.opens.less : props.opens.all} onClick={toggle}>
          <Ring parts={ink?.parts ?? 1} />
        </button>
      ) : null}
    </div>
  );
}
