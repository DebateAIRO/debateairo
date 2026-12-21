"use client";

import { useId, useState, type ReactNode } from "react";
import { cutQuoteAtWordEdge, type WebOtherPage, type WebResearched, type WebSearchStatus, type WebSource } from "@debateai/contract";
import { I } from "@/components/ui/kit";
import { formatDate, t, type MessageCatalog } from "@/lib/i18n/translate";
import { quotedPassageLink, sourceItemId } from "@/lib/v4/sourceCodes";
import type { V4WebNote } from "@/lib/v4/types";

/*
 * Perplexity plan W2-6 (2026-10-30): the web part of the V4 pages — the sources under a point, a path's search note and
 * the other pages it found — read from the answer's optional web fields (contract W1-6). Owner rules (OWNER-ANSWERS,
 * "Perplexity design round" to the end):
 *  - each quote shown is at most 120 characters (cut again here at a word edge; a served quote is already cut), with
 *    reader 1's one line ABOVE it saying what the page is about and why it matters (in the site's language), then the
 *    link and the site;
 *  - pages we could read only in part are marked "preview only"; a page fewer AIs read than planned says so;
 *  - never a grade or a score (the contract carries none);
 *  - Free says "Not checked on the web; paid plans look things up."; a failed search says so.
 * The quote and the page title are the page's own words; reader 1's line and the planner's reason are AI text (marked).
 * W4-4: "Add to researched" is offered only where the map passes `onAddResearched`: never on Free, on the report or when new starts wait.
 * Nothing here fetches or stores anything.
 * The redesign (28 Nov 2026, build/app/screens/12-map.js): a point's sources are the design's inline fold (`.mp-inl`, a line
 * of underlined words and a chevron); each page is its title as a link and "site, date" under it. PanelFold is the design's
 * fold (kit.fold) with the hooks the map's parts and tests find it by.
 */

/** " · " joins the parts of some catalogue lines; the design shows no middle dot, so the parts are shown apart. */
export function dotParts(text: string): readonly string[] {
  return text.split(/\s+·\s+/u).map((part) => part.trim()).filter((part) => part.length > 0);
}

/**
 * The design's fold (kit.fold): a heading that opens what is under it. `inline` draws it as a line of underlined words
 * (`.mp-inl`, "sm" for the small one). Controlled when `open` and `onToggle` are given; otherwise it keeps its own state.
 */
export function PanelFold(props: Readonly<{
  head: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  open?: boolean;
  onToggle?: (next: boolean) => void;
  /** Classes on the fold itself (hooks). */
  className?: string;
  /** Classes on its heading button (hooks). */
  headClassName?: string;
  /** Drawn as a line of words: "" (16 px) or "sm". Absent: the design's full-width fold. */
  inline?: "" | "sm";
}>) {
  const [own, setOwn] = useState(props.defaultOpen === true);
  const open = props.open ?? own;
  const id = useId();
  const toggle = (): void => {
    const next = !open;
    if (props.open === undefined) setOwn(next);
    props.onToggle?.(next);
  };
  const fold = (
    <div className={`fold${open ? " open" : ""}${props.className === undefined ? "" : ` ${props.className}`}`}>
      <button type="button" className={`foldH${props.headClassName === undefined ? "" : ` ${props.headClassName}`}`} aria-expanded={open}
        aria-controls={id} onClick={toggle}>
        <span>{props.head}</span><I.chev />
      </button>
      <div className="foldB" id={id}>
        <div>{props.inline === undefined ? props.children : <div className="mp-inB">{props.children}</div>}</div>
      </div>
    </div>
  );
  return props.inline === undefined ? fold : <div className={`mp-inl${props.inline === "sm" ? " sm" : ""}`}>{fold}</div>;
}

/** A note's catalogue key. */
const NOTE_KEYS: Readonly<Record<V4WebNote, string>> = Object.freeze({
  FREE: "v4.web.free",
  FAILED: "v4.web.failed",
  SWITCHED_OFF: "v4.web.switchedOff"
});

/** The debate's one web note (Free, a failed search, the web switched off), or nothing. */
export function V4WebNoteLine(props: Readonly<{ note: V4WebNote | null | undefined; catalog: MessageCatalog; className?: string }>) {
  if (props.note === null || props.note === undefined) return null;
  return <p className={`sm t2 m4WebNote${props.className === undefined ? "" : ` ${props.className}`}`}>{t(props.catalog, NOTE_KEYS[props.note])}</p>;
}

/** A sign the planner's reason can never contain, so the sentence splits around it and the reason alone is marked AI text. */
const REASON_SLOT = "⁣⁣";

/** One path's search note: why it was not looked up, that the search failed, Free, or switched off; nothing if it searched. */
export function V4SearchNote(props: Readonly<{ search: WebSearchStatus; catalog: MessageCatalog; className?: string }>) {
  const { search, catalog } = props;
  const className = `sm t2 m4WebNote${props.className === undefined ? "" : ` ${props.className}`}`;
  if (search.status === "SEARCHED") return null;
  if (search.status === "NO_SEARCH_PLANNED") {
    const reason = search.reason?.trim() ?? "";
    if (reason.length === 0) return <p className={className}>{t(catalog, "v4.web.noSearch.noReason")}</p>;
    const [before = "", after = ""] = t(catalog, "v4.web.noSearch", { reason: REASON_SLOT }).split(REASON_SLOT);
    return <p className={className}>{before}<span data-ai-generated="true">{reason}</span>{after}</p>;
  }
  const note: V4WebNote = search.status === "NOT_ON_PLAN" ? "FREE" : search.status;
  return <p className={className}>{t(catalog, NOTE_KEYS[note])}</p>;
}

/**
 * The page's date, as written on it (a calendar day: read in UTC so it never moves a day). Questions 4 A and 5 B (owner,
 * 5 Nov; Task 76k): the long form with the year, day first in English ("12 June 2025").
 */
function pageDate(locale: string, day: string): string {
  return formatDate(locale, `${day}T00:00:00Z`, { dateStyle: "long", timeZone: "UTC" });
}

type PageLike = Readonly<Pick<WebSource, "title" | "site" | "link" | "read_depth" | "explanation">>;

/** Reader 1's one line about the page (AI text, in the language it was written in). */
function Explanation(props: Readonly<{ page: PageLike }>) {
  const explanation = props.page.explanation;
  if (explanation === null) return null;
  return <p className="t2 m4SourceWhy" data-ai-generated="true" lang={explanation.language}>{explanation.text}</p>;
}

/**
 * The link (the page's title, else its site), then "site, date" under it (the design's two lines); a new tab, and no
 * referrer is sent. A source's code (`code`, "S1-22") starts the second line, so a code in a point's words is found here. With its quote
 * (`quote`), the link goes to the quoted words where the browser can (a text fragment); the link text stays the same.
 */
function PageLine(props: Readonly<{ page: PageLike; date?: string | null; locale: string; code?: string; quote?: string }>) {
  const { page } = props;
  const href = props.quote === undefined ? page.link : quotedPassageLink(page.link, props.quote);
  const title = page.title?.trim() ?? "";
  const dated = props.date !== undefined && props.date !== null;
  return (
    <div className="mp-pMeta m4SourceMeta">
      <p>
        <a className="link m4Link m4SourceLink" href={href} target="_blank" rel="noopener noreferrer nofollow">
          {title.length > 0 ? title : page.site}
        </a>
      </p>
      <p className="mut">
        {props.code === undefined ? null : <><span className="m4SourceCode">{props.code}</span>, </>}
        <span className="m4SourceSite">{page.site}</span>
        {dated ? <>, <time className="m4SourceDate" dateTime={props.date!}>{pageDate(props.locale, props.date!)}</time></> : null}
      </p>
    </div>
  );
}

function PreviewOnly(props: Readonly<{ page: PageLike; catalog: MessageCatalog }>) {
  return props.page.read_depth === "WHOLE" ? null : <p className="sm mut m4SourceFlag">{t(props.catalog, "v4.web.previewOnly")}</p>;
}

/**
 * The sources under one point: reader 1's line, the quote (at most 120 characters), the link, the code the AIs' text cites it by and the site, then
 * marks. `anchorScope` (the point's own) gives each item an id the codes in the point's words link to (`sourceItemId`).
 */
export function V4SourceList(props: Readonly<{ sources: readonly WebSource[] | undefined; catalog: MessageCatalog; locale: string; anchorScope?: string;
  /** Only AIs from one company took part: a quote one AI read says so plainly (`v4.web.oneReader`). Absent: as always. */
  oneCompany?: boolean }>) {
  const sources = props.sources ?? [];
  if (sources.length === 0) return null;
  return (
    <ul className="mp-pSrcs m4Sources">
      {sources.map((source) => (
        <li key={source.extract_id} className="mp-pSrc m4Source" data-source-code={source.extract_id}
          {...(props.anchorScope === undefined ? {} : { id: sourceItemId(props.anchorScope, source.extract_id), tabIndex: -1 })}>
          <Explanation page={source} />
          <blockquote className="mp-pQuote m4SourceQuote" cite={source.link}>
            <p>{cutQuoteAtWordEdge(source.quote)}</p>
          </blockquote>
          <PageLine page={source} date={source.published_on} locale={props.locale} code={source.extract_id} quote={cutQuoteAtWordEdge(source.quote)} />
          <PreviewOnly page={source} catalog={props.catalog} />
          {source.fewer_readers === true
            ? <p className="sm mut m4SourceFlag">{t(props.catalog, props.oneCompany === true ? "v4.web.oneReader" : "v4.web.fewerReaders")}</p> : null}
        </li>
      ))}
    </ul>
  );
}

/**
 * map-d4 A: a point's folded source line, "From iea.org and oecd-nea.org". journey-f23 (the wave-2 review, 4 Nov):
 * nothing counts sources, so every site is named, never "and N more".
 */
export function sourcesLine(sources: readonly WebSource[], catalog: MessageCatalog, locale: string): string {
  const sites = [...new Set(sources.map((source) => source.site.trim()).filter((site) => site.length > 0))];
  let named: string;
  try {
    named = new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(sites);
  } catch {
    named = sites.join(", ");
  }
  return t(catalog, "v4.web.sourcesFrom", { sites: named });
}

/**
 * map-d4 A (owner pick, 3 Nov): under each point its sources are folded into one grey line naming their sites; opening it
 * shows each page as V4SourceList does (reader 1's line, the quote, the link). Evidence stays one tap away, so the panel
 * is short enough that the dig button is never far. Nothing when the point has no sources.
 */
export function V4SourcesFold(props: Readonly<{ sources: readonly WebSource[] | undefined; catalog: MessageCatalog; locale: string; anchorScope?: string;
  oneCompany?: boolean }>) {
  const sources = props.sources ?? [];
  if (sources.length === 0) return null;
  return (
    <PanelFold inline="sm" className="m4SourcesFold" headClassName="m4SourcesFoldLine" head={sourcesLine(sources, props.catalog, props.locale)}>
      <V4SourceList sources={sources} catalog={props.catalog} locale={props.locale} {...(props.anchorScope === undefined ? {} : { anchorScope: props.anchorScope })}
        {...(props.oneCompany === true ? { oneCompany: true } : {})} />
    </PanelFold>
  );
}

/** What became of a page the person added to the researched part (the AIs read it at once, owner Q7). */
function ResearchedLine(props: Readonly<{ researched: WebResearched; catalog: MessageCatalog; locale: string }>) {
  const { researched } = props;
  return (
    <div className="stack g8 m4OtherPageOutcome" role={researched.state === "READING" ? "status" : undefined}>
      <p className="sm mut m4SourceFlag">{t(props.catalog, `v4.web.researched.${researched.state}`)}</p>
      {researched.state === "ADDS" ? <V4SourceList sources={researched.sources} catalog={props.catalog} locale={props.locale} /> : null}
    </div>
  );
}

/** The button on a page not added yet, and what the page knows of a press the answer does not say yet. */
function AddResearched(props: Readonly<{ page: string; press: V4ResearchedPress | undefined; onAdd: ((pageRef: string) => void) | undefined; catalog: MessageCatalog; locale: string }>) {
  const { press, catalog } = props;
  const onAdd = props.onAdd;
  if (press === "READING") return <ResearchedLine researched={{ state: "READING" }} catalog={catalog} locale={props.locale} />;
  if (press === "WAITS_FOR_RESET") return <p className="sm mut m4SourceFlag">{t(catalog, "v4.web.researched.waitsForReset")}</p>;
  if (onAdd === undefined) return null;
  const adding = press === "ADDING";
  return (
    <>
      {press === "TRY_AGAIN" ? <p className="err m4SourceFlag" role="alert"><I.warn /><span>{t(catalog, "v4.web.researched.tryAgain")}</span></p> : null}
      <button type="button" className="btn out sm m4Btn m4OtherPageAdd" disabled={adding} aria-busy={adding} onClick={() => onAdd(props.page)}>
        {t(catalog, adding ? "v4.web.researched.ADDING" : "v4.web.addResearched")}
      </button>
    </>
  );
}

/**
 * What the page knows of a press before the answer says so, kept in the page's state only: sending it, sent (the answer will say READING),
 * refused with nothing used (try again, or once the quota resets).
 */
export type V4ResearchedPress = "ADDING" | "READING" | "TRY_AGAIN" | "WAITS_FOR_RESET";

/**
 * A path's other pages (found outside its top pages): the link, site and reader 1's line, never a grade; on the map each
 * has "Add to researched" (`actions`), the report only lists them.
 */
export function V4OtherPages(props: Readonly<{
  pages: readonly WebOtherPage[];
  catalog: MessageCatalog;
  locale: string;
  /** false on the report (a document): no buttons. */
  actions: boolean;
  /** Without it (Free, a full quota, the report) no page offers the button; what became of an added page still shows. */
  onAddResearched?: (pageRef: string) => void;
  /** W4-4: the presses the answer does not say yet, by page. */
  presses?: ReadonlyMap<string, V4ResearchedPress>;
  /** false when the caller already heads the list. */
  heading?: boolean;
  headingClassName?: string;
}>) {
  const { pages, catalog } = props;
  if (pages.length === 0) return null;
  const onAdd = props.onAddResearched;
  return (
    <div className="stack g12 m4OtherPages">
      {props.heading === false
        ? null
        : <h4 className={props.headingClassName ?? "sm b m4PanelSmallHead"}>{t(catalog, "v4.web.otherPages")}</h4>}
      {props.actions && onAdd !== undefined && pages.some((page) => page.researched === undefined)
        ? <p className="sm t2 m4PanelHint">{t(catalog, "v4.web.addResearchedHint")}</p>
        : null}
      <ul className="mp-pSrcs m4Sources">
        {pages.map((page) => (
          <li key={page.page_ref} className="mp-pSrc m4Source m4OtherPage">
            <PageLine page={page} locale={props.locale} />
            <Explanation page={page} />
            <PreviewOnly page={page} catalog={catalog} />
            {page.researched !== undefined
              ? <ResearchedLine researched={page.researched} catalog={catalog} locale={props.locale} />
              : <AddResearched page={page.page_ref} press={props.presses?.get(page.page_ref)} onAdd={props.actions ? onAdd : undefined} catalog={catalog} locale={props.locale} />}
          </li>
        ))}
      </ul>
    </div>
  );
}
