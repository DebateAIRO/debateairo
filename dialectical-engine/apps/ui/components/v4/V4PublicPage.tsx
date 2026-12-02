"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from "react";
import { cutQuoteAtWordEdge, type PublicDebate, type WebSource } from "@debateai/contract";
import { I, Mix, ShadeKey, Stance, Tile, TrustWord, HowSure, type Trust } from "@/components/ui/kit";
import { Fold } from "@/components/ui/live";
import { formatDate, t, type MessageCatalog } from "@/lib/i18n/translate";
import { localeDirection } from "@/lib/i18n/questionLocale";
import { floorAnswerView, publicFloorHost, resolveFloor } from "@/lib/v3/floorAnswer";
import { publicDebateLevel } from "@/lib/v4/debateLevel";
import { answerSureKey, cardLabel } from "@/lib/v4/mapLooks";
import { openQuestionsOf } from "@/lib/v4/mapModel";
import { pathSureOf, pointPointer, publicHasWords, publicMapOf, publicSidesOf, type PublicSide } from "@/lib/v4/publicMap";
import { storyFateWords } from "@/lib/v3/storyWords";
import { publicCardPathOf, publicCardView, type PublicPathView } from "@/lib/v4/publicPage";
import { publicPathAnchor } from "@/lib/v4/publicDig";
import { focusIsLost } from "@/lib/focusGuard";
import { useOpenSide } from "@/lib/v4/useOpenSide";
import { basisKey, TRUST_WORDS, type ReadingLevel, type TrustBasis, type TrustCounts, type TrustWord as TrustWordName, type V4Map, type V4OpenQuestion, type V4Path, type V4Point, type V4Selection } from "@/lib/v4/types";
import { DIG_RETURN_PARAM } from "./V4PublicSession";
import { V4PublicDigBox, V4PublicPathNote } from "./V4PublicLane";
import { glowOnPage, PublicPathLeadContext } from "./V4PublicDig";
import { PublicSourceCard } from "./V4PublicSource";
import { V4PublicFlag } from "./V4PublicFlag";
import { V4MapTree, type MapPiecesProps } from "./V4MapTree";
import { V4Outline } from "./V4Outline";
import { howSureSentence } from "./V4TrustBar";
import { V4CallsFold } from "./V4Calls";
import { V4PaidPlanBand } from "./V4PaidPlanBand";
import { V4Totals } from "./V4Totals";
import { callsWithoutWeb, pathCallCounts } from "@/lib/v4/runCalls";

/*
 * Owner's screen review, 3 Nov 2026 (public-d1 A, with the chat answers and Round 2): the public page, answer first. A stranger reads, in this order:
 *   - the answer: the answer (a contribution's update first, the first answer one click away) and how sure it is, as the own map says it (the
 *     four-shade bar and the "How sure" sentence, never a number), then "For" and "Against": the strongest published point on each side, one sentence
 *     each, with no score, model code or count; then what is still open under the question itself;
 *   - the paths (r2-1 A: "path"), each a card with its one trust word and its bar (r2-20 A: no outcome tags). A card opens what was found (with its
 *     sources), who added to it, the deeper questions, "Dig here" and, at its foot, "Report a problem" (public-f4) already naming the path;
 *   - the one star, "★ A good place to start" (journey-f12), on an open question a public page can dig into;
 *   - "Explore the map": the same map as the person's own (V4MapTree, or V4Outline below 1100 px, as the own page chooses), with the read-only switch
 *     (MapPiecesProps.readOnly). It lives in the page address (?view=map), so Back and a shared link keep it. Picking a card on it comes back to that
 *     path's card, opened (?path=<id>);
 *   - the report is one button at the top of the page, beside the question (V4PublicReportBar, drawn by the page's head), and its full page
 *     is the report's own (/public/debate/<ref>/report).
 * The redesign (build/app/screens/18-public-help.js, 28 Nov 2026): the answer sits on the dark slab exactly as the map shows it, the two sides on their
 * own tints, each path a living card that opens into a well holding what was found, a point's source a small living card. The markup and classes are
 * the design's (app/design/screens/18-public-help.css); the behaviour is the page's as it was.
 * public-f1: nothing here shows a score, a percentage, a capital-letter measure, a model or maker, a for/against count or the old disclaimer; the scores
 * only choose the strongest point on each side (lib/v4/publicMap.ts) and stay there. public-f3: there is no Challenge and no Regenerate. Every line the
 * AIs wrote is marked as AI text and read in the debate's language (`storyLocale`). Nothing is kept in the browser.
 * V4 start step, Task 63: on a path debate each card is named by its path's title, and the person's own words (a path they added or rewrote, the views
 * they wrote into one) show as theirs, never marked as AI text, as the question is.
 */

/** The page address's word for the map view: `?view=map` (journey-d4: each view has its own address). */
const VIEW_PARAM = "view";
const VIEW_MAP = "map";
/** The page address's open path: `?path=<id>` (a map card picked, or a shared link to one path). */
const PATH_PARAM = "path";
/** The own map's widths (V4DebateClient useLayout): below 1100 px the outline, up to 1439 px the folded tree. */
const OUTLINE_QUERY = "(max-width: 1099px)";
const FOLD_QUERY = "(max-width: 1439px)";

/** The design's trust word (kit.tw) for each of the four words. */
const TRUST_KIND: Readonly<Record<TrustWordName, Trust>> = { SURE: "sure", SURE_FOR_CASE: "case", STILL_ARGUED: "argued", DIDNT_HOLD: "failed" };

type V4PublicPageProps = Readonly<{
  debate: PublicDebate;
  /** The reader's V4 catalogue (every language has its own, laid over the English one). */
  catalog: MessageCatalog;
  /** The interface's `public` catalogue (what the strongest point on each side is read with, and the also-raised words). */
  publicCatalog: MessageCatalog;
  /** The `public` catalogue of the debate's language (the floor answer and the also-raised list read in it). */
  storyCatalog: MessageCatalog;
  storyLocale: string;
  locale: string;
  /** False on a publication review: nothing to press, nothing to report. */
  actions: boolean;
  /**
   * A publication review only (PublicationReviewsPanel, through PublicDebateOverview with no lane): the reviewer's own two doors, "Details" on the
   * answer and "Read" on each side's strongest point, which open the review's local panels. A stranger's page never has them.
   */
  reviewDoors?: Readonly<{ onDetails: () => void; onRead: (nodeId: string) => void }>;
  /** The plans page's address while paid plans are sold: a debate that looked nothing up on the web then says what a paid plan adds. */
  plansHref?: string;
}>;

/** A text the AIs wrote as paragraphs (a blank line between them), each paragraph once, empty ones left out. */
function paragraphsOf(text: string): string[] {
  return text.split(/\n\s*\n/u).map((paragraph) => paragraph.trim()).filter((paragraph) => paragraph.length > 0);
}

/** The AI-text marks for a piece of text in the debate's language. */
function aiText(storyLocale: string): Readonly<{ "data-ai-generated": "true"; lang: string; dir: "auto" }> {
  return { "data-ai-generated": "true", lang: storyLocale, dir: "auto" };
}

/** The four counts as the design's shades (kit.mix). */
function shadesOf(counts: TrustCounts): Parameters<typeof Mix>[0] {
  return { sure: counts.SURE, cased: counts.SURE_FOR_CASE, argued: counts.STILL_ARGUED, fell: counts.DIDNT_HOLD };
}

/** "How sure: …" over the large bar (kit.howSure): the sentence in words, never a count (map-f8, map-f28). */
function PublicHowSure({ counts, unchecked, catalog }: Readonly<{ counts: TrustCounts; unchecked: number; catalog: MessageCatalog }>) {
  return <HowSure label={t(catalog, "v4.panel.confidence")} sentence={howSureSentence(counts, catalog, unchecked)} shares={shadesOf(counts)} />;
}

/**
 * "How sure" beside the answer. The answer's own words lead: a path debate's own trust word for its answer (`branches.main_trust`, the
 * weakest-path rule, as the owner's map says it) and the storyteller's own sentence on how sure the answer is. The count of the points
 * (howSureSentence) speaks for the answer only when the debate has neither: a majority of agreed points can read "Mostly sure" over an
 * answer that is still argued. The bar and its key stay whenever the published tree has checked points.
 */
function AnswerHowSure({ map, words, catalog, storyLocale }: Readonly<{ map: V4Map; words: boolean; catalog: MessageCatalog; storyLocale: string }>) {
  const word = map.mainTrust ?? null;
  const confidence = map.confidence?.trim() ?? "";
  const story = confidence.length > 0 ? <p className="t2" {...aiText(storyLocale)} data-public-confidence>{confidence}</p> : null;
  const key = words ? (
    <ShadeKey sure={t(catalog, "v4.trust.SURE")} cased={t(catalog, "v4.trust.SURE_FOR_CASE")}
      argued={t(catalog, "v4.trust.STILL_ARGUED")} fell={t(catalog, "v4.trust.DIDNT_HOLD")} />
  ) : null;
  if (word === null && story === null) return words ? <><PublicHowSure counts={map.counts} unchecked={map.unchecked} catalog={catalog} />{key}</> : null;
  return (
    <>
      {word === null ? null : (
        <div className="howSure" data-public-how-sure={word}>
          <p className="sm"><span className="mut">{t(catalog, "v4.panel.confidence")}</span> <span className="b">{t(catalog, answerSureKey(word))}</span></p>
          {words ? <Mix {...shadesOf(map.counts)} /> : null}
        </div>
      )}
      {story}
      {word === null && words ? <Mix {...shadesOf(map.counts)} /> : null}
      {key}
    </>
  );
}

/** The paths whose cards the address opens: `?path=<id>`, or the path that holds the dig box `?dig=<ref>` names (the way back after signing in). */
function rowsOpenedByAddress(map: V4Map, views: ReadonlyMap<string, PublicPathView>): ReadonlySet<string> {
  const query = new URLSearchParams(window.location.search);
  const opened = new Set<string>();
  const path = query.get(PATH_PARAM);
  if (path !== null && map.paths.some((candidate) => candidate.id === path)) opened.add(path);
  const dig = query.get(DIG_RETURN_PARAM);
  if (dig !== null) {
    const holds = (view: PublicPathView): boolean => view.ref === dig || view.digs.some((one) => one.paths.some(holds));
    for (const [id, view] of views) if (holds(view)) opened.add(id);
  }
  return opened;
}

function mapShownByAddress(): boolean {
  return new URLSearchParams(window.location.search).get(VIEW_PARAM) === VIEW_MAP;
}

/** The address with the map view on or off and, optionally, one path open. */
function addressWith(showMap: boolean, path: string | null): string {
  const url = new URL(window.location.href);
  if (showMap) url.searchParams.set(VIEW_PARAM, VIEW_MAP);
  else url.searchParams.delete(VIEW_PARAM);
  if (path === null) url.searchParams.delete(PATH_PARAM);
  else url.searchParams.set(PATH_PARAM, path);
  return `${url.pathname}${url.search}${url.hash}`;
}

/** The path a map card stands on: the path itself, or the path its open question hangs under (null: the question itself). */
function pathOfSelection(map: V4Map, selection: V4Selection): string | null {
  if (selection.startsWith("path:")) return selection.slice("path:".length);
  if (selection.startsWith("open:")) {
    const id = selection.slice("open:".length);
    return map.paths.find((path) => path.open.some((question) => question.id === id))?.id ?? null;
  }
  return null;
}

/** Which of the own map's two drawings fits this width: "outline" (phones and tablets), "fold" (laptops) or "tree". */
function useMapDrawing(): "outline" | "fold" | "tree" {
  const [drawing, setDrawing] = useState<"outline" | "fold" | "tree">("tree");
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const outline = window.matchMedia(OUTLINE_QUERY);
    const fold = window.matchMedia(FOLD_QUERY);
    const update = (): void => setDrawing(outline.matches ? "outline" : fold.matches ? "fold" : "tree");
    update();
    outline.addEventListener("change", update);
    fold.addEventListener("change", update);
    return () => {
      outline.removeEventListener("change", update);
      fold.removeEventListener("change", update);
    };
  }, []);
  return drawing;
}

/**
 * The answer's words, on the slab ("slab": the headline in the answer's large face, the summary under it) or inside the fold that keeps the first
 * answer ("first": the headline as a question line, the summary in grey). The story's short answer, the floor, or the composed text; the story's fixed
 * words (its reservation line, "Worth knowing") read in the debate's language, as they always have on this page (spec 2026-09-26 §14.3).
 */
function AnswerWords({ debate, map, catalog, storyCatalog, storyLocale, place }: Readonly<{
  debate: PublicDebate; map: V4Map; catalog: MessageCatalog; storyCatalog: MessageCatalog; storyLocale: string; place: "slab" | "first";
}>) {
  const story = debate.story_short;
  const floor = resolveFloor(publicFloorHost(debate.answer), debate.floor);
  const floorView = floor === null ? null : floorAnswerView(floor, storyCatalog, storyLocale, storyLocale);
  const headline = map.headline?.trim() ?? "";
  const summary = map.summary?.trim() ?? "";
  const fallback = (map.fallbackText ?? "").split(/\n\s*\n/u).map((paragraph) => paragraph.trim()).filter((paragraph) => paragraph.length > 0);
  const note = story?.reviewer_note?.text.trim() ?? "";
  const lead = (text: string, key: number) => place === "slab"
    ? <h2 key={key} className="pd-ansH">{text}</h2>
    : <p key={key} className="q">{text}</p>;
  const rest = (text: string, key: number) => <p key={key} className={place === "slab" ? "lead t2" : "t2"}>{text}</p>;
  const words = headline.length > 0 || summary.length > 0
    ? (
      <div className="pd-contents" {...aiText(storyLocale)} data-public-story>
        {headline.length > 0 ? lead(headline, 0) : null}
        {summary.length > 0 ? rest(summary, 1) : null}
      </div>
    )
    : floorView !== null
      // The floor answer in the answer's own type (the lead line, the statement as the headline), keeping FloorAnswer's hooks.
      ? (
        <div className="pd-contents floorAnswer" lang={floorView.locale} dir={floorView.direction} data-floor-answer="true">
          <p className="sm mut floorAnswerLead">{floorView.lead}</p>
          {place === "slab"
            ? <h2 className="pd-ansH floorAnswerStatement" lang={floorView.statementLocale} dir={floorView.statementDirection} data-ai-generated="true">{floorView.statement}</h2>
            : <p className="q floorAnswerStatement" lang={floorView.statementLocale} dir={floorView.statementDirection} data-ai-generated="true">{floorView.statement}</p>}
          {floorView.thinBasis === null ? null : <p className="sm t2 floorAnswerNote">{floorView.thinBasis}</p>}
        </div>
      )
      : fallback.length > 0
        ? <div className="pd-contents" {...aiText(storyLocale)}>{fallback.map((paragraph, at) => (at === 0 ? lead(paragraph, at) : rest(paragraph, at)))}</div>
        // N14, the own report's approved line: nothing was written to read, and the paths below still say what the AIs found (no engine words).
        : <p className={place === "slab" ? "lead t2" : "t2"} data-public-no-answer>{t(catalog, "v4.report.storyUnavailable")}</p>;
  const thinBasis = headline.length > 0 || summary.length > 0 ? floorView?.thinBasis ?? null : null;
  return (
    <>
      {words}
      {/* A kept label that rests on less than usual says so under the story too (spec §14.4.4), in the question's words. */}
      {thinBasis === null ? null : <p className="sm t2" lang={floorView!.locale} dir={floorView!.direction}>{thinBasis}</p>}
      {map.reservation ? <p className="sm mut" lang={storyLocale} data-public-reservation>{t(storyCatalog, "public.story.reservation")}</p> : null}
      {note.length > 0 ? (
        <p className="sm t2" data-public-note>
          <span className="b" lang={storyLocale}>{t(storyCatalog, "public.story.noteTitle")}</span>{" "}
          <span {...aiText(storyLocale)}>{note}</span>
        </p>
      ) : null}
    </>
  );
}

/**
 * The answer on the slab: the update first when a contribution changed it, with the first answer, sealed as it was (its paths at their first text
 * too), one click away in a small fold; else the story's short answer, the floor, or the composed text.
 */
function PublicAnswer({ debate, map, catalog, storyCatalog, storyLocale, locale }: Readonly<{
  debate: PublicDebate; map: V4Map; catalog: MessageCatalog; storyCatalog: MessageCatalog; storyLocale: string; locale: string;
}>) {
  const update = debate.main_answer_update;
  if (update === undefined) return <AnswerWords debate={debate} map={map} catalog={catalog} storyCatalog={storyCatalog} storyLocale={storyLocale} place="slab" />;
  const firstPaths = (debate.story_short?.paths ?? []).map((path) => path.line.trim()).filter((line) => line.length > 0);
  return (
    <>
      <div className="pd-contents" data-public-main-update>
        {/* The updated answer is whole paragraphs, not a headline: the section keeps one heading of its own, for the page's outline. */}
        <h2 className="sr">{t(catalog, "v4.mainAnswer.title")}</h2>
        <div className="pd-contents" data-ai-generated="true" lang={storyLocale}>
          {update.segments.flatMap((segment, at) => paragraphsOf(segment.text).map((paragraph, line) => (
            <p key={`${at}:${line}`} className={at === 0 ? "lead" : "lead t2"} dir="auto">{paragraph}</p>
          )))}
        </div>
        <p className="sm mut">
          {t(catalog, "v4.public.mainUpdated", { date: formatDate(locale, update.updated_at, { year: "numeric", month: "long", day: "numeric" }) })}
        </p>
      </div>
      <Fold className="pd-mini publicFirstAnswer" head={t(catalog, "v4.public.firstAnswer")}>
        <div className="pd-first">
          <AnswerWords debate={debate} map={map} catalog={catalog} storyCatalog={storyCatalog} storyLocale={storyLocale} place="first" />
          {firstPaths.length > 0 ? (
            <ul className="stack g4 sm t2" data-ai-generated="true" lang={storyLocale}>
              {firstPaths.map((line, at) => <li key={at} dir="auto">{line}</li>)}
            </ul>
          ) : null}
        </div>
      </Fold>
    </>
  );
}

/** public-d1 A: "For" and "Against", one sentence each, each on its own tint; a side with no published point is left out. */
function Sides({ forSide, againstSide, catalog, publicCatalog, storyLocale, onRead }: Readonly<{
  forSide: PublicSide | null; againstSide: PublicSide | null; catalog: MessageCatalog; publicCatalog: MessageCatalog; storyLocale: string;
  onRead?: (nodeId: string) => void;
}>) {
  const side = (word: string, value: PublicSide | null, kind: "for" | "against") => (value === null ? null : (
    <div className={`pd-side ${kind === "for" ? "pro" : "con"}`} data-public-side={kind}>
      <Stance side={kind === "for" ? "pro" : "con"}>{t(catalog, word)}</Stance>
      <p {...aiText(storyLocale)}>{value.line}</p>
      {onRead === undefined ? null : (
        <p className="sm"><button type="button" className="pd-plain link publicReadAction" onClick={() => onRead(value.nodeId)}>{t(publicCatalog, "public.overview.read")}</button></p>
      )}
    </div>
  ));
  return (
    <div className="pd-sides">
      {side("v4.public.side.for", forSide, "for")}
      {side("v4.public.side.against", againstSide, "against")}
    </div>
  );
}

/** One open question: its kind in the site's words, the star's words when it carries the star, and its text as the AIs wrote it. */
function OpenLine({ question, catalog, storyLocale, pointer = false, children }: Readonly<{
  question: V4OpenQuestion; catalog: MessageCatalog; storyLocale: string;
  /** The page already shows this question's whole text (a still-argued point, under "What we found"): only a short pointer to it here. */
  pointer?: boolean;
  /** What can be done with it on this page (a card under the main question: its dig box, or the path its dig added). */
  children?: ReactNode;
}>) {
  return (
    <li className="stack g4" data-public-open={question.id}>
      <span className="sm mut">{t(catalog, `v4.map.openKind.${question.kind}`)}</span>
      {question.star ? (
        <span className="sm b" data-public-star><span className="pd-star" aria-hidden="true">★</span> {t(catalog, "v4.map.starHint")}</span>
      ) : null}
      <p {...aiText(storyLocale)} {...(pointer ? { "data-public-open-pointer": "" } : {})}>{pointer ? pointPointer(question.text) : question.text}</p>
      {children}
    </li>
  );
}

/**
 * A card under the main question (what would change the answer, an objection) adds one path when it is dug: until then it offers the path
 * cards' dig box; once its path is on the page it says so and leads to that path, which is what can be dug now. Nothing for any other question.
 */
function CardDig({ question, debate, catalog, locale, actions, onOpenPath }: Readonly<{
  question: V4OpenQuestion; debate: PublicDebate; catalog: MessageCatalog; locale: string; actions: boolean; onOpenPath: (id: string) => void;
}>) {
  const view = useMemo(() => publicCardView(question), [question]);
  const dug = view === null ? null : publicCardPathOf(debate, view.ref);
  const link = useRef<HTMLAnchorElement>(null);
  const boxShown = useRef(false);
  // The page read again with the card's path on it: the dig box gives way to the link, and focus that was in the box goes to the link, never
  // to the page itself.
  useEffect(() => {
    if (dug !== null && boxShown.current && focusIsLost()) link.current?.focus();
    boxShown.current = dug === null;
  });
  if (view === null) return null;
  if (dug !== null) {
    return (
      <p className="sm t2" data-public-card-dug={dug}>
        {t(catalog, "v4.public.card.dug")}{" "}
        <a ref={link} className="link" href={addressWith(false, dug)} onClick={(event) => { event.preventDefault(); onOpenPath(dug); }} data-public-card-path>
          {t(catalog, "v4.public.card.toPath")}
        </a>
      </p>
    );
  }
  return actions ? <V4PublicDigBox path={view} catalog={catalog} locale={locale} /> : null;
}

/** The page's date, as written on it (a calendar day, read in UTC so it never moves a day), in the long form with the year. */
function pageDate(locale: string, day: string): string {
  return formatDate(locale, `${day}T00:00:00Z`, { dateStyle: "long", timeZone: "UTC" });
}

/** The basis line of a point: why it holds as it does (lib/v4/types basisKey), with the date when it was true as of one. */
function basisLine(point: V4Point, catalog: MessageCatalog, locale: string): string | null {
  if (point.basis === null) return null;
  if (point.basis === "AGREED_BUT_DATED") {
    return point.asOf === null
      ? t(catalog, "v4.basis.AGREED_BUT_DATED.noDate")
      : t(catalog, "v4.basis.AGREED_BUT_DATED", { date: formatDate(locale, point.asOf, { dateStyle: "long" }) });
  }
  return t(catalog, basisKey(point.basis));
}

/**
 * Question 27 A (owner, 5 Nov): the bases a second AI's check gave the point (it agreed, agreed but the point may be dated, or disagreed); a point
 * with one of them and no sources gets, at Plain words, the folded "From the AIs' own knowledge" line.
 */
const SECOND_AI_CHECKED: ReadonlySet<TrustBasis> = new Set<TrustBasis>(["LOOKED_UP_AND_AGREED", "ARGUED_AND_AGREED", "AGREED_BUT_DATED", "DISPUTED"]);

/** The sites a point's sources come from, every one named (journey-f23: nothing counts sources): "From iea.org and oecd-nea.org". */
function sourcesLine(sources: readonly WebSource[], catalog: MessageCatalog, locale: string): string {
  const sites = [...new Set(sources.map((source) => source.site.trim()).filter((site) => site.length > 0))];
  let named: string;
  try {
    named = new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(sites);
  } catch {
    named = sites.join(", ");
  }
  return t(catalog, "v4.web.sourcesFrom", { sites: named });
}

/** One point: its text (AI), its basis line, the second AI's reasons (Expert), what answered it (Expert, Didn't hold), and its sources folded. */
function PublicPoint({ point, word, level, catalog, locale }: Readonly<{ point: V4Point; word: TrustWordName; level: ReadingLevel; catalog: MessageCatalog; locale: string }>) {
  const basis = level === "plain" ? null : basisLine(point, catalog, locale);
  const sources = point.sources ?? [];
  // Question 27 A: at Plain words a point a second AI checked that has no sources gets one folded line, the twin of a sourced point's "From …";
  // opened, it shows the check line the other levels show.
  const ownKnowledge = level === "plain" && sources.length === 0 && point.basis !== null && SECOND_AI_CHECKED.has(point.basis)
    ? basisLine(point, catalog, locale)
    : null;
  const reasons = level === "expert" ? point.reasons.filter((reason) => reason.trim().length > 0) : [];
  return (
    <div className="pd-pt" data-public-point={point.id}>
      <p data-ai-generated="true" dir="auto">{point.text}</p>
      {basis === null ? null : <p className="sm t2" data-public-basis="">{basis}</p>}
      {reasons.length === 0 ? null : (
        <div className="sm t2"><span className="b">{t(catalog, "v4.panel.reasons")}</span>{" "}
          <span data-ai-generated="true">{reasons.join(" ")}</span>
        </div>
      )}
      {sources.length === 0 ? null : (
        <Fold className="pd-mini pd-miniS" head={sourcesLine(sources, catalog, locale)}>
          <div className="cards">
            {sources.map((source) => (
              <PublicSourceCard key={source.extract_id} catalog={catalog} site={source.site} link={source.link} title={source.title ?? null}
                about={source.explanation?.text ?? null} aboutLang={source.explanation?.language} quote={cutQuoteAtWordEdge(source.quote)}
                date={source.published_on === null || source.published_on === undefined ? null : pageDate(locale, source.published_on)}
                flags={[
                  ...(source.read_depth === "WHOLE" ? [] : [t(catalog, "v4.web.previewOnly")]),
                  ...(source.fewer_readers === true ? [t(catalog, "v4.web.fewerReaders")] : [])
                ]} />
            ))}
          </div>
        </Fold>
      )}
      {ownKnowledge === null ? null : (
        <Fold className="pd-mini pd-miniS" head={t(catalog, "v4.public.ownKnowledge")}>
          <p className="sm t2">{ownKnowledge}</p>
        </Fold>
      )}
      {level === "expert" && word === "DIDNT_HOLD" && point.answeredBy !== null ? (
        <p className="sm t2"><span className="b">{t(catalog, "v4.panel.answeredBy")}</span>{" "}<span data-ai-generated="true">{point.answeredBy}</span></p>
      ) : null}
    </div>
  );
}

/**
 * "What we found": a path's points under the four trust words, each word a fold; only words that have points. map-f1: the first word that has points
 * is open at first, in the words' order (Sure, then Sure for the case named, then Still argued); "Didn't hold" always starts folded.
 */
function PublicFound({ points, level, catalog, locale }: Readonly<{ points: readonly V4Point[]; level: ReadingLevel; catalog: MessageCatalog; locale: string }>) {
  const groups = TRUST_WORDS.map((word) => ({ word, points: points.filter((point) => point.trust === word) })).filter((group) => group.points.length > 0);
  if (groups.length === 0) return null;
  const opened = groups.find((group) => group.word !== "DIDNT_HOLD")?.word ?? null;
  return (
    <>
      <h4 className="h-sec row g8">{t(catalog, "v4.panel.found")} <span className="aiBadge sm">AI</span></h4>
      <div className="pd-found" data-public-found>
        {groups.map((group) => (
          <Fold key={group.word} defaultOpen={group.word === opened} className={`pd-grp pd-grp-${group.word}`}
            head={<TrustWord kind={TRUST_KIND[group.word]}>{t(catalog, `v4.trust.${group.word}`)}</TrustWord>}>
            {group.points.map((point) => <PublicPoint key={point.id} point={point} word={group.word} level={level} catalog={catalog} locale={locale} />)}
          </Fold>
        ))}
      </div>
    </>
  );
}

/** A line's short name ("Free fares for everyone" of "Free fares for everyone: held up."), or null when its shape names none. */
function namedBy(line: string): string | null {
  const label = cardLabel(line);
  return label === line.replace(/\s+/gu, " ").trim() ? null : label;
}

/**
 * An opened path's "How sure", by pathSureOf's one rule: its own word with its bar (as the answer's), what a dig that rewrote it came to in
 * the story's fate words, or the sentence over its points when it has neither; nothing when there is nothing to say.
 */
function PathHowSure({ path, view, words, catalog, publicCatalog }: Readonly<{
  path: V4Path; view: PublicPathView | undefined; words: boolean; catalog: MessageCatalog; publicCatalog: MessageCatalog;
}>) {
  const sure = pathSureOf(path, view);
  if (sure === null) return null;
  if (sure.kind === "counts") return <PublicHowSure counts={path.counts} unchecked={path.unchecked} catalog={catalog} />;
  const said = sure.kind === "word" ? t(catalog, answerSureKey(sure.word)) : storyFateWords(sure.fate, publicCatalog);
  return (
    <div className="howSure" {...(sure.kind === "word" ? { "data-public-how-sure": sure.word } : { "data-public-path-fate": sure.fate })}>
      <p className="sm"><span className="mut">{t(catalog, "v4.panel.confidence")}</span> <span className="b">{said}</span></p>
      {sure.kind === "word" && words && path.points.some((point) => point.trust !== null) ? <Mix {...shadesOf(path.counts)} /> : null}
    </div>
  );
}

/** One path: a living card whose whole face opens it; opened, its card heads a well holding everything the page holds about it. */
function PathCard({ path, view, open, onToggle, words, props }: Readonly<{
  path: V4Path; view: PublicPathView | undefined; open: boolean; onToggle: () => void; words: boolean; props: V4PublicPageProps;
}>) {
  const { catalog, storyLocale, locale } = props;
  const bodyId = useId();
  // Task 63: a path debate's card is named by its path's title; a title the person wrote (a path they added or rewrote) is never marked as AI text.
  const title = view?.title ?? null;
  // The design (18-public-help.js, PublicDebateUpdated): a path keeps its short name on its card after a dig rewrote its line; the new line is read
  // in the open card. A rewritten line whose shape names no label is named by the line the path first had.
  const firstLine = props.debate.story_short?.paths.find((one) => one.position_ref === path.positionRef)?.line;
  const label = title ?? namedBy(path.line) ?? (firstLine === undefined ? null : namedBy(firstLine)) ?? cardLabel(path.line);
  const titleTheirs = title !== null && (view?.ownWords.includes(title) ?? false);
  const ownWords = (view?.ownWords ?? []).filter((one) => one !== title);
  const line = path.line.replace(/\s+/gu, " ").trim();
  const star = path.open.some((question) => question.star);
  const checked = path.points.some((point) => point.trust !== null);
  const trust = path.trust ?? null;
  const card = (
    <div className={`card pd-path${open ? " open" : ""}`} {...(open ? {} : { id: `public-path-${path.id}`, "data-public-path": path.id })}>
      <h3>
        <button type="button" className="pd-pathH" aria-expanded={open} aria-controls={open ? bodyId : undefined} onClick={onToggle}>
          <span className="q" {...(titleTheirs ? {} : { "data-ai-generated": "true" })} lang={storyLocale} dir="auto">{label}</span>
        </button>
      </h3>
      {open ? null : <span className="cardMore sm b" aria-hidden="true">{t(catalog, "v4.panel.found")}</span>}
      <span className="pd-pathM">
        {/* r2-20 A: the path's one trust word; a path that fell says "Didn't hold" even when its tree was not published. */}
        {trust === null ? null : <TrustWord kind={TRUST_KIND[trust]}>{t(catalog, `v4.trust.${trust}`)}</TrustWord>}
        {/* The browser check (4 Nov): an open card shows its bar once, the large one in its body; the small bar and the star step aside. */}
        {open ? null : (
          <>
            {star ? <span className="sm b" data-public-star><span className="pd-star" aria-hidden="true">★</span><span className="sr"> {t(catalog, "v4.map.starHint")}</span></span> : null}
            {words && checked ? <Mix {...shadesOf(path.counts)} /> : null}
          </>
        )}
      </span>
      <span className="cardGo pd-mark" aria-hidden="true"><I.chev /></span>
    </div>
  );
  if (!open) return card;
  const first = (
    <>
      {line !== label ? <p className="pd-line" {...aiText(storyLocale)}>{line}</p> : null}
      {ownWords.length > 0 ? (
        // Task 63 (spec 2026-11-03 §7): what the person wrote into the path, like the question itself, as they wrote it.
        <div className="stack g4" data-public-own-words>
          <p className="sm b">{t(catalog, "v4.public.pathOwnWords")}</p>
          <ul className="stack g4">
            {ownWords.map((one, at) => <li key={at} lang={storyLocale} dir="auto">{one}</li>)}
          </ul>
        </div>
      ) : null}
      {view === undefined ? null : <V4PublicPathNote path={view} catalog={catalog} locale={locale} actions={props.actions} />}
      {/* Each path's AI calls, counted when the debate was published; counts only, never the owner's share of credits. */}
      <V4CallsFold counts={pathCallCounts(props.debate.calls, path.positionRef ?? path.id)} scope="path" catalog={catalog} look="public" />
    </>
  );
  const found = checked ? <PublicFound points={path.points} level={publicDebateLevel(props.debate)} catalog={catalog} locale={locale} /> : null;
  // The open questions that are this path's own points, by the id publicMap gives them ("p:" and the point's id).
  const foundIds = new Set(path.points.filter((point) => point.trust !== null).map((point) => `p:${point.id}`));
  const dig = (
    <>
      {path.open.length > 0 ? (
        <>
          <h4 className="h-sec">{t(catalog, "v4.panel.whereToDig")}</h4>
          <ul className="stack g12">
            {/* A still-argued point is both a finding and a place to dig: "What we found" holds its whole text, so here it is a pointer. */}
            {path.open.map((question) => (
              <OpenLine key={question.id} question={question} catalog={catalog} storyLocale={storyLocale} pointer={found !== null && foundIds.has(question.id)} />
            ))}
          </ul>
        </>
      ) : null}
      {props.actions && view !== undefined && view.canDig ? <V4PublicDigBox path={view} catalog={catalog} locale={locale} /> : null}
      {props.actions ? <V4PublicFlag publicRef={props.debate.public_ref} catalog={catalog} where={label} placement="foot" /> : null}
    </>
  );
  return (
    <div className="tray pd-opened" id={`public-path-${path.id}`} data-public-path={path.id}>
      {card}
      <div className="pd-body" id={bodyId}>
        <div className="pd-col">
          <div className="pd-blk pd-b1">{first}</div>
          {found === null ? null : <div className="pd-blk pd-b3">{found}</div>}
        </div>
        <div className="pd-col">
          {pathSureOf(path, view) === null ? null : (
            <div className="pd-blk pd-b2"><PathHowSure path={path} view={view} words={words} catalog={catalog} publicCatalog={props.publicCatalog} /></div>
          )}
          <div className="pd-blk pd-b4">{dig}</div>
        </div>
      </div>
    </div>
  );
}

/** "Explore the map": the own map's drawing for this width, with nothing to tick; a card picked comes back to the page. */
function PublicMapView({ map, catalog, locale, onBack, focusBack }: Readonly<{
  map: V4Map; catalog: MessageCatalog; locale: string; onBack: (path: string | null) => void;
  /** Opened with "Explore the map" (not from the address): focus starts on the way back. */
  focusBack: boolean;
}>) {
  const drawing = useMapDrawing();
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focusBack) back.current?.focus({ preventScroll: true });
  }, [focusBack]);
  const pieces: MapPiecesProps = {
    map,
    digs: [],
    selected: "root",
    changed: new Set(),
    picked: new Set(),
    onSelect: (selection) => onBack(pathOfSelection(map, selection)),
    onTogglePick: () => undefined,
    catalog,
    locale,
    readOnly: true
  };
  return (
    <div className="stack g24 pd-mapView" data-public-map data-drawing={drawing}>
      <p>
        <button type="button" ref={back} className="btn out sm" onClick={() => onBack(null)} data-public-map-back>
          <I.left />{t(catalog, "v4.public.mapBack")}
        </button>
      </p>
      {/* The map's own parts read the V4 pages' root (their tokens); the page around them is the design's. */}
      <div className="v4Root pd-mapRoot">
        {drawing === "outline" ? <V4Outline {...pieces} /> : <V4MapTree {...pieces} fold={drawing === "fold"} />}
      </div>
    </div>
  );
}

/** A section of the page: its heading, what sits beside it, and what it holds (the design's `sec`). */
function Section({ id, title, side, children }: Readonly<{ id: string; title: string; side?: ReactNode; children: ReactNode }>) {
  return (
    <section className="stack g16" aria-labelledby={id}>
      <div className="pd-secH"><h2 className="h-sec" id={id}>{title}</h2>{side}</div>
      {children}
    </section>
  );
}

/** Debate shape P2c: what came up but was not debated, in the question's language; with no map, nothing (AlsoRaisedList's rule). */
function AlsoRaised({ debate, storyCatalog, storyLocale }: Readonly<{ debate: PublicDebate; storyCatalog: MessageCatalog; storyLocale: string }>) {
  const view = debate.map_view;
  if (view === null || view === undefined) return null;
  return (
    <section className="stack g16 alsoRaised" aria-labelledby="public-also-title" lang={storyLocale} dir={localeDirection(storyLocale)}>
      <div className="pd-secH"><h2 className="h-sec alsoRaisedTitle" id="public-also-title">{t(storyCatalog, "public.alsoRaised.title")}</h2></div>
      {view.also_raised.length === 0 ? (
        <div className="fact pd-none"><Tile icon="tick" size="sm" /><p className="alsoRaisedEmpty">{t(storyCatalog, "public.alsoRaised.empty")}</p></div>
      ) : (
        <ul className="facts" data-ai-generated="true">
          {view.also_raised.map((claim, index) => (
            <li key={`${String(index)}:${claim}`} className="fact alsoRaisedItem"><Tile icon="info" size="sm" /><div><p>{claim}</p></div></li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * The public page's body under its head. PublicDebateOverview (the start-step's file) draws it through a thin switch, so the publication review shows the
 * same page with nothing to press.
 */
export function V4PublicAnswerFirst(props: V4PublicPageProps) {
  const { debate, catalog, publicCatalog, storyCatalog, storyLocale, locale } = props;
  const { map, views } = useMemo(() => publicMapOf(debate), [debate]);
  const words = publicHasWords(map);
  const { forSide, againstSide } = useMemo(() => publicSidesOf(debate, publicCatalog), [debate, publicCatalog]);
  const [openRows, setOpenRows] = useState<ReadonlySet<string>>(() => new Set());
  const [showMap, setShowMap] = useState(false);
  const exploreButton = useRef<HTMLButtonElement>(null);
  const openedByButton = useRef(false);
  /** Where focus goes once the page is drawn again after the map: a path's card (its id), "Explore the map" (""), or nowhere (null). */
  const returning = useRef<string | null>(null);

  // The address decides the view and the open cards: at first, and again on Back and Forward.
  useEffect(() => {
    const read = (): void => {
      setShowMap(mapShownByAddress());
      const opened = rowsOpenedByAddress(map, views);
      if (opened.size > 0) setOpenRows((before) => new Set([...before, ...opened]));
    };
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, [map, views]);

  // Back from the map: the picked path's card is opened, scrolled to and focused once it is drawn; else focus goes back to "Explore the map".
  useEffect(() => {
    const id = returning.current;
    if (id === null || showMap) return;
    returning.current = null;
    if (id === "") {
      exploreButton.current?.focus();
      return;
    }
    const row = document.getElementById(`public-path-${id}`);
    row?.scrollIntoView?.({ block: "start" });
    row?.querySelector<HTMLButtonElement>(".pd-pathH")?.focus({ preventScroll: true });
  });

  const toggleRow = useCallback((id: string) => setOpenRows((before) => {
    const next = new Set(before);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  }), []);

  const openMap = (): void => {
    window.history.pushState(null, "", addressWith(true, null));
    openedByButton.current = true;
    setShowMap(true);
  };
  // A card's path link: the path's card opened, scrolled to and focused, as on the way back from the map.
  const openPath = (id: string): void => {
    window.history.pushState(null, "", addressWith(false, id));
    returning.current = id;
    setOpenRows((before) => new Set([...before, id]));
  };
  // "See it on the page" of a card's dig: the path it added, which this page did not show when it was drawn. Its card is opened now, and once
  // the page read again draws it, it is glowed and focused as any path is (glowOnPage); a page read again without it gives up.
  const leading = useRef<Readonly<{ ref: string; debate: PublicDebate }> | null>(null);
  const leadToPath = useCallback((ref: string): void => {
    window.history.pushState(null, "", addressWith(false, ref));
    leading.current = { ref, debate };
    setOpenRows((before) => new Set([...before, ref]));
  }, [debate]);
  useEffect(() => {
    const lead = leading.current;
    if (lead === null || showMap) return;
    const anchor = publicPathAnchor({ ref: lead.ref, digRef: null });
    if (document.getElementById(anchor) === null) {
      if (lead.debate !== debate) leading.current = null;
      return;
    }
    leading.current = null;
    glowOnPage(anchor);
  });
  const closeMap = (path: string | null): void => {
    window.history.pushState(null, "", addressWith(false, path));
    openedByButton.current = false;
    setShowMap(false);
    returning.current = path ?? "";
    if (path !== null) setOpenRows((before) => new Set([...before, path]));
  };

  if (showMap) return <PublicMapView map={map} catalog={catalog} locale={locale} onBack={closeMap} focusBack={openedByButton.current} />;

  const hasSides = forSide !== null || againstSide !== null;
  const paidBandCalls = props.plansHref === undefined ? null : callsWithoutWeb(debate.calls, map.paths.flatMap((path) => path.points));
  // The design (18-public-help.js): under the two sides the slab lists the starred open question first, also when it hangs
  // under a path ("Still argued", "A good place to start"), then the question's own; the map's root panel does the same
  // (rootPanelOpen, map-f14). The path's card still lists it under "Where to dig from here".
  const pathStar = openQuestionsOf(map).find((question) => question.star && question.pathId !== null);
  const open = pathStar === undefined ? map.open : [pathStar, ...map.open];
  return (
    <div className="pd-wrap" data-public-answer-first>
      {/* The answer: the slab as on the map, then the two sides and what is still open. They rise once. */}
      <section className="tray rise" aria-label={t(catalog, "v4.answerCard.region")} data-public-answer>
        <div className="slab pd-ans">
          <div className="pd-ansL">
            <p className="sm row g8">
              <span className="aiBadge">AI</span><span className="mut">{t(catalog, "v4.panel.answerRoot")}</span>
              {props.reviewDoors === undefined ? null : (
                <button type="button" className="pd-plain link publicDetailsAction" onClick={props.reviewDoors.onDetails}>{t(publicCatalog, "public.overview.details")}</button>
              )}
            </p>
            <PublicAnswer debate={debate} map={map} catalog={catalog} storyCatalog={storyCatalog} storyLocale={storyLocale} locale={locale} />
          </div>
          <div className="pd-ansR">
            <AnswerHowSure map={map} words={words} catalog={catalog} storyLocale={storyLocale} />
          </div>
        </div>
        {hasSides || open.length > 0 ? (
          <div className="panel pd-more">
            {hasSides ? (
              <Sides forSide={forSide} againstSide={againstSide} catalog={catalog} publicCatalog={publicCatalog} storyLocale={storyLocale}
                {...(props.reviewDoors === undefined ? {} : { onRead: props.reviewDoors.onRead })} />
            ) : null}
            {hasSides && open.length > 0 ? <hr className="hr" /> : null}
            {open.length > 0 ? (
              <PublicPathLeadContext.Provider value={leadToPath}>
                <ul className="pd-open" aria-label={t(catalog, "v4.public.openQuestions")}>
                  {open.map((question) => (
                    <OpenLine key={question.id} question={question} catalog={catalog} storyLocale={storyLocale}>
                      <CardDig question={question} debate={debate} catalog={catalog} locale={locale} actions={props.actions} onOpenPath={openPath} />
                    </OpenLine>
                  ))}
                </ul>
              </PublicPathLeadContext.Provider>
            ) : null}
          </div>
        ) : null}
      </section>

      {/* What went into the answer, its digs counted in, as the owner published it; nothing for a copy published before. */}
      <V4Totals totals={debate.calls?.totals} catalog={catalog} locale={locale} className="pd-totals" />

      {map.paths.length > 0 ? (
        <Section id="public-paths-title" title={t(catalog, "v4.map.colPaths")} side={(
          <button type="button" ref={exploreButton} className="btn out sm" onClick={openMap} data-public-explore>
            <I.map />{t(catalog, "v4.public.exploreMap")}
          </button>
        )}>
          <div className="pd-paths">
            {map.paths.map((path) => (
              <PathCard
                key={path.id}
                path={path}
                view={views.get(path.id)}
                open={openRows.has(path.id)}
                onToggle={() => toggleRow(path.id)}
                words={words}
                props={props}
              />
            ))}
          </div>
        </Section>
      ) : null}

      {paidBandCalls === null || props.plansHref === undefined ? null : (
        <V4PaidPlanBand calls={paidBandCalls} plansHref={props.plansHref} catalog={catalog} locale={locale} />
      )}

      <AlsoRaised debate={debate} storyCatalog={storyCatalog} storyLocale={storyLocale} />
    </div>
  );
}

/**
 * public-f4 (owner review, 3 Nov): a top bar's page links folded into a menu on a phone. The redesign puts "Copy link" and "Report a problem" in the
 * page's own head (they wrap under the title on a phone), so the public page no longer uses this; it stays for any bar that still needs the fold.
 */
export function V4PublicTopMenu({ catalog, children }: Readonly<{ catalog: MessageCatalog; children: ReactNode }>) {
  const [open, setOpen] = useState(false);
  const itemsId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const side = useOpenSide(button, open);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (event: MouseEvent): void => {
      if (root.current !== null && event.target instanceof Node && !root.current.contains(event.target)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);
  const onBlur = (event: FocusEvent<HTMLDivElement>): void => {
    const next = event.relatedTarget;
    if (open && next instanceof Node && root.current !== null && !root.current.contains(next) && !next.contains(root.current)) setOpen(false);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== "Escape" || !open || event.defaultPrevented) return;
    event.preventDefault();
    setOpen(false);
    button.current?.focus();
  };
  return (
    <div ref={root} className="v4PubTopMenu" data-open={open ? "true" : "false"} data-side={side} onKeyDown={onKeyDown} onBlur={onBlur}
      data-public-top-menu>
      <button type="button" ref={button} className="btn out sm v4PubTopMenuButton" aria-expanded={open} aria-controls={itemsId}
        onClick={() => setOpen((value) => !value)}>
        {t(catalog, "v4.public.menu")}<I.chev />
      </button>
      <div className="v4PubTopMenuItems" id={itemsId}>{children}</div>
    </div>
  );
}
