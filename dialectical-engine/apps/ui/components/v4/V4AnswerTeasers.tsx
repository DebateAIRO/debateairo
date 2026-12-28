"use client";

import { useId, useState, useSyncExternalStore, type ReactNode, type Ref } from "react";
import { followShift, headingCutOf, teaserOf, TEASER_MARKS_MAX, type Edges, type Teaser } from "@/lib/v4/answerTeasers";
import type { V4Section } from "@/lib/v4/types";
import { I } from "@/components/ui/kit";
import { CitedText } from "./V4CitedText";

/*
 * V 2026-12-09 (canvas "C. Focus: ring, knots and peek"): the answer is not shown all at once. Each long paragraph shows its
 * first sentence, and the reader chooses which one to open:
 *   - a number, and under it one knot for each part inside; the arrow in a ring of as many arcs. Marks only, no words;
 *   - the peek: one line of what follows, fading out, so it is plain there is more to read. Opened, that line stays where it is
 *     and the rest unfolds under it, each part coming into focus in turn as its knot fills;
 *   - one paragraph is open at a time: it is lit, the others step back;
 *   - a paragraph low in the window opens upward: the page follows it, so its end stays in view and nobody has to scroll.
 * Closed, the whole item is the button. Open, only its first sentence is, so the text can be selected.
 * The whole paragraph is always in the page (a screen reader reads it through; the rest is only clipped for the eye), and the
 * pieces put together are the paragraph to the letter. An answer with no long paragraph is drawn as it always was.
 * The look is in app/design/screens/12-map.css (.m4Tz…); where a paragraph is cut is in lib/v4/answerTeasers.ts.
 *
 * V 2026-12-18 (draft A, "Index and page"): on a computer that list left half of the answer card empty and made the page long. With
 * `index`, the same paragraphs are also an index: from INDEX_MEDIA up the stylesheet lays them out as rows on the left and one page on
 * the right (.m4Ix…). A press shows a paragraph in place and nothing under it moves; a page is always shown, the first to begin with;
 * the foot of the page goes to the next paragraph. Narrower windows and paper keep the list above, from the same markup: the layout is
 * the stylesheet's alone, so the first HTML is right at any width. All the script needs of the width is what a press does and which
 * button says it is open. Every page stays in the page for a screen reader; the first sentence drawn again on a page, and what the
 * foot's button draws, are copies for the eye.
 */

/** The window width from which the answer card draws its paragraphs as an index and a page: the width its two columns begin at (12-map.css). */
export const INDEX_MEDIA = "(min-width:1180px)";
/** An index needs something to choose between, and its rows must fit one screen. */
const INDEX_MIN = 2;
const INDEX_MAX = 8;
/** A page with fewer letters than this is set larger, so it fills the page the longest one needs. */
const PAGE_SHORT = 440;

/** Follows the window's width; nothing to follow where there is no window (the server, a test without one). */
function followWide(changed: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  const query = window.matchMedia(INDEX_MEDIA);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
}
const isWide = (): boolean => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(INDEX_MEDIA).matches;
const notWide = (): boolean => false;

/** The room kept between an opening paragraph and the window's edge, and how long the page follows it (the unfolding, and a little). */
const FOLLOW_MARGIN = 24;
const FOLLOW_MS = 560;
/** The most the page moves in one frame: more than the unfolding ever asks for, so a paragraph half under the edge is met in a few frames, not one jump. */
const FOLLOW_STEP = 48;
/** The ring is measured as this, so its arcs are plain parts of it; the gap after each arc. */
const RING = 100;
const RING_GAP = 6;

/** The nearest part of the page that scrolls by itself around `element`; null when the window does. */
export function scrollerOf(element: HTMLElement): HTMLElement | null {
  for (let parent = element.parentElement; parent !== null && parent !== document.body && parent !== document.documentElement; parent = parent.parentElement) {
    const overflow = getComputedStyle(parent).overflowY;
    if ((overflow === "auto" || overflow === "scroll") && parent.scrollHeight > parent.clientHeight) return parent;
  }
  return null;
}

/** A bar pinned over the page at this point (the phone's action bar, a sticky head), unless it holds `item` itself. */
function pinnedAt(x: number, y: number, item: HTMLElement): Element | null {
  if (typeof document.elementFromPoint !== "function") return null;
  for (let hit = document.elementFromPoint(x, y); hit !== null && hit !== document.body && hit !== document.documentElement; hit = hit.parentElement) {
    if (hit.contains(item)) return null;
    const position = getComputedStyle(hit).position;
    if (position === "fixed" || position === "sticky") return hit;
  }
  return null;
}

/** What the reader can see of the page around `item`: the window, or the part that scrolls, less any bar pinned to its edges. */
function viewAround(item: HTMLElement, scroller: HTMLElement | null): Edges {
  const whole = document.documentElement.clientHeight;
  const frame = scroller?.getBoundingClientRect();
  let top = Math.max(0, frame?.top ?? 0);
  let bottom = Math.min(whole, frame?.bottom ?? whole);
  const box = item.getBoundingClientRect();
  const x = box.left + box.width / 2;
  const above = pinnedAt(x, top + 2, item);
  if (above !== null) top = Math.max(top, above.getBoundingClientRect().bottom);
  const below = pinnedAt(x, bottom - 2, item);
  if (below !== null) bottom = Math.min(bottom, below.getBoundingClientRect().top);
  return { top, bottom };
}

/**
 * Opening upward: while `item` unfolds, the page follows it frame by frame, so its end stays in view (followShift). Each move is
 * made at once, never handed to the browser's own smooth scroll: the unfolding is the motion, and a second easing would lag behind
 * it and overshoot. It lets go the moment the reader scrolls by hand.
 */
function followOpening(item: HTMLElement): void {
  if (typeof requestAnimationFrame !== "function") return;
  const scroller = scrollerOf(item);
  const view = viewAround(item, scroller);
  const from = performance.now();
  let released = false;
  const release = (): void => { released = true; };
  window.addEventListener("wheel", release, { passive: true, once: true });
  window.addEventListener("touchmove", release, { passive: true, once: true });
  const step = (now: number): void => {
    if (released || !item.isConnected || now - from > FOLLOW_MS) {
      window.removeEventListener("wheel", release);
      window.removeEventListener("touchmove", release);
      return;
    }
    const box = item.getBoundingClientRect();
    const by = followShift({ top: box.top, bottom: box.bottom }, view, FOLLOW_MARGIN);
    if (by !== 0) (scroller ?? window).scrollBy({ top: Math.sign(by) * Math.min(Math.abs(by), FOLLOW_STEP), left: 0, behavior: "instant" });
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** The arrow in its ring: one arc for each part inside; opened, a whole ring is drawn over them (the stylesheet moves it). */
function Ring(props: Readonly<{ parts: number }>) {
  const arc = RING / props.parts - RING_GAP;
  return (
    <span className="m4TzRing" aria-hidden="true">
      <svg className="m4TzArcs" viewBox="0 0 32 32" focusable="false">
        <circle className="m4TzArc" cx="16" cy="16" r="13" pathLength={RING} strokeDasharray={`${String(arc)} ${String(RING_GAP)}`} strokeDashoffset={-RING_GAP / 2} />
        <circle className="m4TzWhole" cx="16" cy="16" r="13" pathLength={RING} />
      </svg>
      <I.chev />
    </span>
  );
}

/** One entry of the index: a paragraph (its first sentence is its row) or a section of the whole answer (its title is). */
type Piece = Readonly<{
  /** All its words: what is pressed is kept with them, so a new answer starts afresh. */
  text: string;
  first: string;
  /** What `first` leaves out of the text's own spacing, so a paragraph's pieces stay the paragraph to the letter. */
  after: string;
  parts: readonly string[];
  /** Whether it has more than its row shows. */
  cut: boolean;
  /** A section: its row is a heading, and each of its parts a paragraph. */
  section: boolean;
}>;

function pieceOf(paragraph: string, cut: Teaser | null): Piece {
  if (cut === null) return { text: paragraph, first: paragraph, after: "", parts: [], cut: false, section: false };
  const first = cut.first.trimEnd();
  return { text: paragraph, first, after: cut.first.slice(first.length), parts: cut.rest, cut: true, section: false };
}

/** The pieces of an answer as an index and a page on a wide window, and as the list of teasers on a narrow one (see the note at the top). */
function AnswerIndex(props: Readonly<{ pieces: readonly Piece[]; className: (index: number) => string }>) {
  const id = useId();
  const wide = useSyncExternalStore(followWide, isWide, notWide);
  // As in the list: the piece pressed is kept with its words, so a new answer starts afresh.
  const [opened, setOpened] = useState<Readonly<{ at: number; text: string }> | null>(null);
  const { pieces } = props;
  const pressed = opened !== null && pieces[opened.at]?.text === opened.text ? opened.at : null;
  // The list's open piece (a paragraph with nothing to hide has nothing to open), and the page the index shows.
  const openAt = pressed !== null && pieces[pressed]!.cut ? pressed : null;
  const onAt = pressed ?? 0;
  const nextAt = (onAt + 1) % pieces.length;
  const press = (at: number, item: HTMLElement | null): void => {
    if (wide) {
      if (at !== onAt) setOpened({ at, text: pieces[at]!.text });
      return;
    }
    if (openAt === at) {
      setOpened(null);
      return;
    }
    setOpened({ at, text: pieces[at]!.text });
    if (item !== null) followOpening(item);
  };
  return (
    <div
      className={`m4TzList m4Ix${openAt === null ? "" : " m4TzHasOpen"}${pressed === null ? "" : " m4IxPressed"}`}
      data-n={pieces.length}
      data-at={onAt}
      {...(onAt === pieces.length - 1 ? { "data-last": "" } : {})}
    >
      {pieces.map((piece, at) => {
        const { first, parts } = piece;
        const on = onAt === at;
        const open = openAt === at;
        const firstId = `${id}-${String(at)}-first`;
        const bodyId = `${id}-${String(at)}`;
        const item = `${props.className(at)} m4Tz${piece.section ? " m4TzSection" : ""}${piece.cut ? "" : " m4TzPlain"}${open ? " m4TzOpen" : ""}${on ? " m4IxOn" : ""}`;
        // A section holds a heading and paragraphs, which a paragraph cannot.
        const Item = piece.section ? "div" : "p";
        const Box = piece.section ? "div" : "span";
        const Part = piece.section ? "p" : "span";
        const head = piece.cut ? (
          <button
            type="button"
            className="m4TzHead"
            aria-expanded={wide ? on : open}
            aria-controls={bodyId}
            onClick={(event) => press(at, event.currentTarget.closest<HTMLElement>(".m4Tz"))}
          >
            <span className="m4TzNum" aria-hidden="true"><span className="m4TzKnots">{parts.slice(0, TEASER_MARKS_MAX).map((_, part) => <i key={part} />)}</span></span>
            <span className="m4TzFirst" id={firstId}>{first}</span>
            <Ring parts={Math.min(parts.length, TEASER_MARKS_MAX)} />
          </button>
        ) : (
          <span className="m4TzHead">
            <span className="m4TzNum" aria-hidden="true" />
            <span className="m4TzFirst" id={firstId}>{first}</span>
            {/* Only the index draws it: there the row is cut to two lines, and this shows the paragraph's page. */}
            <button type="button" className="m4IxPick" aria-labelledby={firstId} aria-expanded={on} aria-controls={bodyId} onClick={() => press(at, null)} />
          </span>
        );
        return (
          <Item key={at} className={item} dir="auto">
            {piece.section ? <h3 className="m4TzTitle">{head}</h3> : head}
            {piece.after}
            <Box className={`m4TzBody${piece.text.length < PAGE_SHORT ? " m4IxShort" : ""}`} id={bodyId}>
              <Box className="m4TzClip">
                <span className="m4IxFirst" aria-hidden="true">{first}</span>
                {piece.cut ? <Box className="m4TzRest">{parts.map((part, index) => <Part key={index} className="m4TzS">{part}</Part>)}</Box> : null}
              </Box>
            </Box>
          </Item>
        );
      })}
      {/* The foot of the page: the next piece, and from the last one the first. It is named by that piece's own first sentence, or its title. */}
      <button
        type="button"
        className={`m4IxNext${nextAt < onAt ? " m4IxNextBack" : ""}`}
        aria-labelledby={`${id}-${String(nextAt)}-first`}
        onClick={() => press(nextAt, null)}
      >
        <span className="m4IxNextNum" aria-hidden="true">{String(nextAt + 1).padStart(2, "0")}</span>
        <span className="m4IxNextWords" aria-hidden="true" dir="auto">{pieces[nextAt]!.first}</span>
        <I.chev />
      </button>
    </div>
  );
}

const fitsIndex = (count: number): boolean => count >= INDEX_MIN && count <= INDEX_MAX;

/**
 * V 2026-12-28: the whole first answer, opened under its short one ("Read the whole answer"). It printed every section in full; now its
 * sections are the index and the page: a section's title is its row, its paragraphs its page. An answer that came with no titles (a
 * public page's) is an index of its paragraphs. Sections that make no index (one alone, more than eight, some with no title) keep
 * their headings, with their long paragraphs as teasers.
 */
export function V4AnswerSections(props: Readonly<{ sections: readonly V4Section[]; className: string }>) {
  const sections = props.sections
    .map((section) => ({ title: section.title.trim(), paragraphs: section.paragraphs.map((one) => one.trim()).filter((one) => one.length > 0) }))
    .filter((section) => section.title.length > 0 || section.paragraphs.length > 0);
  const className = (): string => props.className;
  if (sections.every((section) => section.title.length === 0)) {
    return <V4AnswerTeasers paragraphs={sections.flatMap((section) => section.paragraphs)} className={className} index />;
  }
  if (fitsIndex(sections.length) && sections.every((section) => section.title.length > 0 && section.paragraphs.length > 0)) {
    const pieces = sections.map(({ title, paragraphs }): Piece => (
      { text: [title, ...paragraphs].join("\n\n"), first: title, after: "", parts: paragraphs, cut: true, section: true }
    ));
    return <AnswerIndex pieces={pieces} className={className} />;
  }
  return (
    <>
      {sections.map((section, at) => (
        <section key={at} className="stack g8">
          {section.title.length > 0 ? <h3 className="h-sec m4AnswerSectionTitle">{section.title}</h3> : null}
          <V4AnswerTeasers paragraphs={section.paragraphs} className={className} index={sections.length === 1} />
        </section>
      ))}
    </>
  );
}

/**
 * The paragraphs of an answer, the long ones as teasers. `className` gives each paragraph the type classes it had before (the
 * caller's own rule for the first and the others). `index`: on a wide window they are an index and a page (the answer card).
 */
export function V4AnswerTeasers(props: Readonly<{ paragraphs: readonly string[]; className: (index: number) => string; index?: boolean }>) {
  const cuts = props.paragraphs.map((paragraph) => teaserOf(paragraph));
  if (cuts.every((cut) => cut === null)) {
    return <>{props.paragraphs.map((paragraph, at) => <p key={at} className={props.className(at)} dir="auto">{paragraph}</p>)}</>;
  }
  return props.index === true && fitsIndex(props.paragraphs.length)
    ? <AnswerIndex pieces={props.paragraphs.map((paragraph, at) => pieceOf(paragraph, cuts[at] ?? null))} className={props.className} />
    : <AnswerList paragraphs={props.paragraphs} cuts={cuts} className={props.className} />;
}

/**
 * V 2026-12-28: the story's short answer, one paragraph under the headline: its first sentence, and the rest a press away. It is alone, so
 * it carries no number (.m4ShortAnswer in 12-map.css); too short to hide anything, it is the plain paragraph it was.
 */
export function V4ShortAnswer(props: Readonly<{ text: string; className: string }>) {
  return <div className="m4ShortAnswer"><V4AnswerTeasers paragraphs={[props.text]} className={() => props.className} /></div>;
}

/** The list of teasers: one open at a time, none to begin with. */
function AnswerList(props: Readonly<{ paragraphs: readonly string[]; cuts: readonly (Teaser | null)[]; className: (index: number) => string }>) {
  const id = useId();
  // The open paragraph is kept with its words: when the answer changes under it (a new version arrives), nothing is open.
  const [opened, setOpened] = useState<Readonly<{ at: number; text: string }> | null>(null);
  const { cuts } = props;
  const openAt = opened !== null && props.paragraphs[opened.at] === opened.text ? opened.at : null;
  return (
    <div className={openAt === null ? "m4TzList" : "m4TzList m4TzHasOpen"}>
      {props.paragraphs.map((paragraph, at) => {
        const cut = cuts[at] ?? null;
        if (cut === null) {
          return (
            <p key={at} className={`${props.className(at)} m4Tz m4TzPlain`} dir="auto">
              <span className="m4TzHead"><span className="m4TzNum" aria-hidden="true" /><span className="m4TzFirst">{paragraph}</span></span>
            </p>
          );
        }
        const open = openAt === at;
        const first = cut.first.trimEnd();
        return (
          <p key={at} className={`${props.className(at)} m4Tz${open ? " m4TzOpen" : ""}`} dir="auto">
            <button
              type="button"
              className="m4TzHead"
              aria-expanded={open}
              aria-controls={`${id}-${String(at)}`}
              onClick={(event) => {
                if (open) {
                  setOpened(null);
                  return;
                }
                setOpened({ at, text: paragraph });
                const item = event.currentTarget.closest<HTMLElement>(".m4Tz");
                if (item !== null) followOpening(item);
              }}
            >
              <span className="m4TzNum" aria-hidden="true"><span className="m4TzKnots">{cut.rest.map((_, part) => <i key={part} />)}</span></span>
              <span className="m4TzFirst">{first}</span>
              <Ring parts={cut.rest.length} />
            </button>
            {cut.first.slice(first.length)}
            <span className="m4TzBody" id={`${id}-${String(at)}`}>
              <span className="m4TzClip">
                <span className="m4TzRest">{cut.rest.map((part, index) => <span key={index} className="m4TzS">{part}</span>)}</span>
              </span>
            </span>
          </p>
        );
      })}
    </div>
  );
}

/**
 * V 2026-12-10: a panel's heading. A short one is the heading, whole. A heading that is a whole answer (a path's line with no
 * short label of its own) is not set all in heading type: its first sentence is the heading, and the rest stands under it in
 * paragraphs, the long ones as teasers (the same design as the answer's). `marks` are the AI and language marks of the words,
 * put on both pieces. The look of the paragraphs on a panel (its own ink, not the slab's) is `.m4PanelTz` in 12-map.css.
 */
export function V4PanelHeading(props: Readonly<{
  text: string;
  /** False where the heading is never cut (the person's own question). */
  cut: boolean;
  headingRef?: Ref<HTMLHeadingElement> | undefined;
  marks: Readonly<Record<string, string | undefined>>;
}>) {
  const cut = props.cut ? headingCutOf(props.text) : null;
  return (
    <>
      <h2 className="q m4PanelH2" ref={props.headingRef} tabIndex={-1} {...props.marks}>{cut === null ? props.text : cut.first}</h2>
      {cut === null ? null : (
        <div className="m4PanelTz" {...props.marks}>
          <V4AnswerTeasers paragraphs={cut.paragraphs} className={() => "m4PanelText"} />
        </div>
      )}
    </>
  );
}

/** One point of "What we found", as V4PointTeasers draws it. */
export type PointTeaser = Readonly<{
  key: string;
  /** The point's words (AI text). */
  text: string;
  /** The codes in its words whose sources are listed under it, each to its item's id (lib/v4/sourceCodes): they are links. */
  targets: ReadonlyMap<string, string>;
  /** What is listed under its words (the basis line, the reasons, the sources); null when nothing is. */
  more: ReactNode;
  /** The item's own classes and marks (the caller's, kept from before), and its words' class. */
  className?: string;
  marks?: Readonly<Record<string, string>>;
  textClassName?: string;
  /** The language of its words, when the page knows it. */
  lang?: string;
}>;

/**
 * V 2026-12-13: the points under a trust word ("Sure for the case named", "Still argued") in the answer's design. Opened, a trust word
 * printed every point in full with its basis line and its sources, a wall of text. Now each point is a numbered item: its first sentence,
 * its knots and its ring, and one fading line of what is inside; pressing it opens the rest of its words and what is listed under them.
 * One point is open at a time. A point with nothing more to show is its number and its words.
 * Unlike a paragraph of the answer, a point carries links (the codes its words cite its sources by): so the item is not one button. The
 * ring is the button, named by the first sentence, and its cover takes a press anywhere on the closed item; the links stand above it.
 * Closed, what is inside is out of reach (inert): no key lands on a link that cannot be seen. A code's link opens the point it is in.
 */
export function V4PointTeasers(props: Readonly<{ points: readonly PointTeaser[]; className?: string }>) {
  const id = useId();
  const [opened, setOpened] = useState<string | null>(null);
  const openKey = opened !== null && props.points.some((point) => point.key === opened) ? opened : null;
  return (
    <ul className={`m4TzList m4TzPoints${openKey === null ? "" : " m4TzHasOpen"}${props.className === undefined ? "" : ` ${props.className}`}`}>
      {props.points.map((point, at) => {
        const hasMore = point.more !== null && point.more !== undefined && point.more !== false;
        const cut = teaserOf(point.text, hasMore ? TEASER_MARKS_MAX - 1 : TEASER_MARKS_MAX);
        const first = cut === null ? point.text : cut.first;
        const rest = cut?.rest ?? [];
        const words = { "data-ai-generated": "true", dir: "auto", ...(point.lang === undefined ? {} : { lang: point.lang }) };
        const firstId = `${id}-${String(at)}-first`;
        const bodyId = `${id}-${String(at)}-body`;
        const itemClass = point.className === undefined ? "" : ` ${point.className}`;
        const textClass = point.textClassName === undefined ? "" : ` ${point.textClassName}`;
        if (rest.length === 0 && !hasMore) {
          return (
            <li key={point.key} className={`m4Tz m4TzPlain${itemClass}`} {...point.marks}>
              <div className="m4TzHead">
                <span className="m4TzNum" aria-hidden="true" />
                <span className={`m4TzFirst${textClass}`} {...words}><CitedText text={point.text} targets={point.targets} /></span>
              </div>
            </li>
          );
        }
        const open = openKey === point.key;
        return (
          <li key={point.key} className={`m4Tz${open ? " m4TzOpen" : ""}${itemClass}`} {...point.marks}>
            <div className="m4TzHead">
              <span className="m4TzNum" aria-hidden="true">
                <span className="m4TzKnots">{[...rest, ...(hasMore ? [null] : [])].map((_, part) => <i key={part} />)}</span>
              </span>
              <span className={`m4TzFirst${textClass}`} id={firstId} {...words}><CitedText text={first} targets={point.targets} /></span>
              <button
                type="button"
                className="m4TzGo"
                aria-expanded={open}
                aria-controls={bodyId}
                aria-labelledby={firstId}
                onClick={(event) => {
                  if (open) {
                    setOpened(null);
                    return;
                  }
                  setOpened(point.key);
                  const item = event.currentTarget.closest<HTMLElement>(".m4Tz");
                  if (item !== null) followOpening(item);
                }}
              >
                <Ring parts={rest.length + (hasMore ? 1 : 0)} />
              </button>
            </div>
            <div className="m4TzBody" id={bodyId} inert={!open}>
              <div className="m4TzClip">
                <div className="m4TzRest">
                  {rest.length === 0 ? null : (
                    <p className={`m4TzWords${textClass}`} {...words}>
                      {rest.map((part, index) => <span key={index} className="m4TzS"><CitedText text={part} targets={point.targets} /></span>)}
                    </p>
                  )}
                  {hasMore ? <div className="m4TzS m4TzMore">{point.more}</div> : null}
                </div>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
