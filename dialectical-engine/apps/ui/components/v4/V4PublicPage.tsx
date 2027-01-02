"use client";

import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type FocusEvent, type KeyboardEvent, type ReactNode } from "react";
import { openPointPathOf, type OpenNowItem, type OtherCompanyChecked, type PublicDebate } from "@debateai/contract";
import { I, Mix, ShadeKey, Stance, Tile } from "@/components/ui/kit";
import { Fold } from "@/components/ui/live";
import { UNKNOWN_DEBATE_LANGUAGE } from "@/lib/i18n/debateLanguages";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { localeDirection } from "@/lib/i18n/questionLocale";
import { floorAnswerView, publicFloorHost, resolveFloor } from "@/lib/v3/floorAnswer";
import { cardLabel } from "@/lib/v4/mapLooks";
import { answerStateOf, companyLineKey, SAME_COMPANY_MARK_KEY, stillArguedMeaningKey } from "@/lib/v4/oneCompany";
import { publicHasWords, publicMapOf, publicSidesOf, publicStillOpenPlace, publicSubId, type PublicSide, type PublicSub } from "@/lib/v4/publicMap";
import { useOpenSide } from "@/lib/v4/useOpenSide";
import { basisKey, TRUST_WORDS, type TrustWord, type V4Map, type V4Point, type V4Selection } from "@/lib/v4/types";
import { mainAnswerOneCompany, sameCompanyAnswer, wordsOfMap } from "@/lib/v4/trust";
import { DIG_RETURN_PARAM, DIG_RETURN_UNDER_PARAM } from "./V4PublicSession";
import { glowOnPage, PublicOneCompanyContext, PublicPathLeadContext } from "./V4PublicDig";
import { shortText, V4MapTree, type MapPiecesProps, type V4SubPath } from "./V4MapTree";
import { V4Outline } from "./V4Outline";
import { answerPathName, V4AnswerCard, V4AnswerHistory, type OpenNowPlace } from "./V4AnswerCard";
import { V4AnswerTeasers, V4ShortAnswer } from "./V4AnswerTeasers";
import { openNowSelection, stillOpenSelection } from "@/lib/v4/openNow";
import { V4PaidPlanBand } from "./V4PaidPlanBand";
import { V4Totals } from "./V4Totals";
import { answerSureSentence } from "./V4TrustBar";
import { marksOf, V4EndGameCard, V4EndGameDetails } from "./V4EndGame";
import { v4EndGameOf } from "@/lib/v4/endGameModel";
import { PublicHowSure, publicBandCalls, shadesOf, V4PublicPanel } from "./V4PublicPanel";
import { digFromWords, useDigMakers } from "./V4PublicLane";
import { SAME_COMPANY_MEANING_KEY } from "@/lib/v4/oneCompany";

/*
 * A public debate's page body, the same for every reader (the owner's design of 2 December: one debate page for everyone). Under the page's
 * head (V4DebateHead: the question and the byline):
 *   - the answer now, in the owner's own answer card (V4AnswerCard): the short answer in large type, "Read the whole answer", how sure, what
 *     would change it now and the earlier versions; this page's reads fill it (its changed main answer, the floor answer, the debate's own
 *     word and the storyteller's sentence for how sure);
 *     When the person asked for a thing (a recipe, a plan), that thing stands there instead (V4EndGame.tsx), never folded, with what could
 *     still change it, why this version and what was set aside, and the debate's story after the map; one the team corrected shows their
 *     plain lines and says so. An ordinary answer to a question that could harm carries the line that it is no professional advice;
 *   - what the page hands it (`beforeMap`): the totals line, the report button, Copy link and Report a problem, in one block (V4DebateUnderAnswer);
 *   - the map, the body: the owner's map drawing (V4MapTree on a computer, V4Outline on a phone and a tablet) fed from the public read, with a
 *     side panel (V4PublicPanel) that reads a path, an open point or a path a dig found, and digs it: every open point and path offers its dig
 *     with its brief to a signed-in reader, and "To dig into this: Create a free account · Log in" to a visitor, which comes back to the same
 *     place. What a dig found under a path hangs under it on the map;
 *   - the paid-plan band and "Also raised", below the map.
 * The address keeps the place: `?at=<selection>` (a shared link to one path or point), `?path=<id>` (older links), `?dig=<ref>` with
 * `under=<dig>` (the way back after signing in, which opens that place's dig box) and `?view=map` (the report page's path cards), which opens
 * the page at the map. The server's page is already open at that place and is brought to the map before it is first painted (the
 * page hands the address it was asked by: PublicFirstAddressContext; the script beside the page: app/public/debate/[id]/mapAtFirst.ts).
 * public-f1: nothing here shows a score, a percentage, a capital-letter measure, a model or maker, a for/against count or the old disclaimer.
 * public-f3: there is no Challenge and no Regenerate. Nothing is kept in the browser.
 */

/** The page address's words: the open place, an older link's path, and the map asked for by name. */
const AT_PARAM = "at";
const PATH_PARAM = "path";
const VIEW_PARAM = "view";
const VIEW_MAP = "map";
/** The own map's widths (V4DebateClient useLayout): a phone, a tablet (the outline), a laptop (the folded tree), a wide screen. */
const PHONE_QUERY = "(max-width: 767px)";
const MID_QUERY = "(max-width: 1099px)";
const LAPTOP_QUERY = "(max-width: 1439px)";

type Layout = "phone" | "mid" | "laptop" | "desktop";

/** The drawing that fits the window as it is now; the desktop's where the browser has no width to ask. */
function layoutNow(): Layout {
  if (typeof window.matchMedia !== "function") return "desktop";
  const fits = (query: string): boolean => window.matchMedia(query).matches;
  return fits(PHONE_QUERY) ? "phone" : fits(MID_QUERY) ? "mid" : fits(LAPTOP_QUERY) ? "laptop" : "desktop";
}

function onLayoutChange(changed: () => void): () => void {
  if (typeof window.matchMedia !== "function") return () => undefined;
  const queries = [PHONE_QUERY, MID_QUERY, LAPTOP_QUERY].map((query) => window.matchMedia(query));
  for (const query of queries) query.addEventListener("change", changed);
  return () => {
    for (const query of queries) query.removeEventListener("change", changed);
  };
}

/** The server cannot measure the window. */
const layoutNotRead = (): null => null;

/**
 * Which of the own map's drawings fits this width. Null on the server and while the browser takes over the server's page: the width is
 * not read there, so the page draws every drawing and the stylesheet shows the one that fits (18-public-help.css, .pd-mapFirst), and a
 * phone or a laptop never sees the desktop's map first. A page drawn in the browser reads the width at once.
 */
function useLayout(): Layout | null {
  return useSyncExternalStore(onLayoutChange, layoutNow, layoutNotRead);
}

/**
 * The query of the address the server drew the page for ("?at=path:p-fares"), handed down by the page so that its first drawing, the
 * server's too, is open at the place the address names. Null where nobody hands it (a publication review, a private copy): the browser's
 * own address is read once the page runs, as before.
 */
export const PublicFirstAddressContext = createContext<string | null>(null);

/** What the server's page leaves on the window once its script has brought the map into view (app/public/debate/[id]/mapAtFirst.ts). */
type MapAtFirstWindow = Window & { __debateaiMapAtFirst?: boolean };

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
  /**
   * What stands between the answer and the map: the page's block with its buttons, right after the answer (V4DebateUnderAnswer), then the
   * owner's own notes (what their digs did, a dig at work), only when the page's owner reads it. None on a publication review.
   */
  beforeMap?: ReactNode;
}>;

/** The AI-text marks for a piece of text in the debate's language. */
function aiText(storyLocale: string): Readonly<{ "data-ai-generated": "true"; lang: string; dir: "auto" }> {
  return { "data-ai-generated": "true", lang: storyLocale, dir: "auto" };
}

/**
 * What each of the four trust words means, folded under the key. This page is where most readers first meet the words, so
 * their meaning is one press away from them. The sentences are the report's own, so a word means the same on both pages.
 */
function TrustWordsMeaning({ catalog, shown, points, otherChecked }: Readonly<{ catalog: MessageCatalog;
  /** What AIs of another company checked in a debate one company wrote. */
  otherChecked?: OtherCompanyChecked | undefined;
  /** The page's points: who checked those still argued says whose words explain "Still argued". */
  points: readonly V4Point[];
  /** A one-company debate: only the words its page shows are explained (none: no list). Absent: all four, as on every other debate. */
  shown?: ReadonlySet<TrustWord> }>) {
  const words = shown === undefined ? TRUST_WORDS : TRUST_WORDS.filter((word) => shown.has(word));
  const grey = points.some((point) => point.mark !== undefined);
  if (words.length === 0 && !grey) return null;
  return (
    // A one-company page explains only the words it shows: fewer than four, under a heading that does not count them.
    <Fold head={t(catalog, shown !== undefined && words.length < TRUST_WORDS.length ? "v4.public.wordsMeanOneCompany" : "v4.public.wordsMean")} className="pd-words">
      <dl className="pd-wordsList" data-public-words-mean>
        {words.map((word) => (
          <div key={word}>
            <dt className="b">{t(catalog, `v4.trust.${word}`)}</dt>
            <dd className="sm t2">{t(catalog, word === "SURE" ? basisKey("WEB_CHECKED_AND_AGREED")
              : word === "STILL_ARGUED" ? stillArguedMeaningKey(points, shown !== undefined, otherChecked) : `v4.report.word.${word}`)}</dd>
          </div>
        ))}
      </dl>
      {grey ? <p className="sm t2 pd-wordsSame" data-words-same-company="">{t(catalog, SAME_COMPANY_MEANING_KEY)}</p> : null}
    </Fold>
  );
}

/**
 * "How sure" beside the answer. The answer's own words lead: a path debate's own trust word for its answer (`branches.main_trust`, the
 * weakest-path rule, as the owner's map says it) and the storyteller's own sentence on how sure the answer is. The count of the points
 * (howSureSentence) speaks for the answer only when the debate has neither: a majority of agreed points can read "Mostly sure" over an
 * answer that is still argued. The bar and its key stay whenever the published tree has checked points.
 */
function AnswerHowSure({ map, words, otherChecked, catalog, storyLocale }: Readonly<{ map: V4Map; words: boolean; otherChecked: OtherCompanyChecked | undefined; catalog: MessageCatalog; storyLocale: string }>) {
  // No AI could check the answer: the page says that in its place, and nothing of how sure it is.
  if (map.answerUnchecked === true) return null;
  const word = map.mainTrust ?? null;
  const confidence = map.confidence?.trim() ?? "";
  const story = confidence.length > 0 ? <p className="t2" {...aiText(storyLocale)} data-public-confidence>{confidence}</p> : null;
  const key = words ? (
    <>
      <ShadeKey sure={t(catalog, "v4.trust.SURE")} cased={t(catalog, "v4.trust.SURE_FOR_CASE")}
        argued={t(catalog, "v4.trust.STILL_ARGUED")} fell={t(catalog, "v4.trust.DIDNT_HOLD")}
        {...((map.sameCompanyAgreed ?? 0) > 0 ? { same: t(catalog, SAME_COMPANY_MARK_KEY) } : {})} {...(map.oneCompany === true ? { only: wordsOfMap(map) } : {})} />
      <TrustWordsMeaning catalog={catalog} points={map.points} otherChecked={otherChecked} {...(map.oneCompany === true ? { shown: wordsOfMap(map) } : {})} />
    </>
  ) : null;
  if (word === null && story === null) {
    // The answer as it stands is one company's while the points are several companies': the count of the points never speaks for it (it
    // could say "Sure."), so the shades are drawn with no sentence.
    if (map.answerOneCompany === true) return words ? <><Mix {...shadesOf(map)} />{key}</> : null;
    return words ? <><PublicHowSure of={map} catalog={catalog} />{key}</> : null;
  }
  return (
    <>
      {word === null ? null : (
        <div className="howSure" data-public-how-sure={word}>
          <p className="sm"><span className="mut">{t(catalog, "v4.panel.confidence")}</span> <span className="b">{answerSureSentence(word, catalog, map.sameCompanyAgreed)}</span></p>
          {words ? <Mix {...shadesOf(map)} /> : null}
        </div>
      )}
      {story}
      {/* With grey points the sentence stands with the bar (it never says that the answer is sure). */}
      {word === null && words ? map.sameCompanyAgreed === undefined ? <Mix {...shadesOf(map)} /> : <PublicHowSure of={map} catalog={catalog} /> : null}
      {key}
    </>
  );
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
    ? <h2 key={key} className="mp-ansH m4AnswerHeadline">{text}</h2>
    : <p key={key} className="q">{text}</p>;
  const rest = (text: string, key: number) => <p key={key} className={place === "slab" ? "lead t2" : "t2"}>{text}</p>;
  const words = headline.length > 0 || summary.length > 0
    ? (
      <div className="pd-contents" {...aiText(storyLocale)} data-public-story>
        {headline.length > 0 ? lead(headline, 0) : null}
        {summary.length === 0 ? null : place === "slab" ? <V4ShortAnswer text={summary} className="lead t2" /> : rest(summary, 1)}
      </div>
    )
    : floorView !== null
      // The floor answer in the answer's own type (the lead line, the statement as the headline), keeping FloorAnswer's hooks.
      ? (
        <div className="pd-contents floorAnswer" lang={floorView.locale} dir={floorView.direction} data-floor-answer="true">
          <p className="sm mut floorAnswerLead">{floorView.lead}</p>
          {place === "slab"
            ? <h2 className="mp-ansH m4AnswerHeadline floorAnswerStatement" lang={floorView.statementLocale} dir={floorView.statementDirection} data-ai-generated="true">{floorView.statement}</h2>
            : <p className="q floorAnswerStatement" lang={floorView.statementLocale} dir={floorView.statementDirection} data-ai-generated="true">{floorView.statement}</p>}
          {floorView.thinBasis === null ? null : <p className="sm t2 floorAnswerNote">{floorView.thinBasis}</p>}
        </div>
      )
      : fallback.length > 0
        // On the slab the paragraphs under the first are teasers, as on the owner's card (V 2026-12-09); among the earlier versions they are read whole.
        ? (
          <div className="pd-contents" {...aiText(storyLocale)}>
            {lead(fallback[0]!, 0)}
            {place === "slab"
              ? <V4AnswerTeasers paragraphs={fallback.slice(1)} className={() => "lead t2"} index />
              : fallback.slice(1).map((paragraph, at) => rest(paragraph, at + 1))}
          </div>
        )
        // N14, the own report's approved line: nothing was written to read, and the paths below still say what the AIs found (no engine words).
        : <p className={place === "slab" ? "lead t2" : "t2"} data-public-no-answer>{t(catalog, "v4.report.storyUnavailable")}</p>;
  const thinBasis = headline.length > 0 || summary.length > 0 ? floorView?.thinBasis ?? null : null;
  return (
    <>
      {words}
      {/* A kept label that rests on less than usual says so under the story too (spec §14.4.4), in the question's words. */}
      {thinBasis === null ? null : <p className="sm t2" lang={floorView!.locale} dir={floorView!.direction}>{thinBasis}</p>}
      {/* A story nobody could check says so in place of the reservation line, which would suggest a part of it was checked. */}
      {map.reservation ? (
        <p className="sm mut" lang={storyLocale} data-public-reservation>
          {t(storyCatalog, map.notChecked === true ? "public.story.notChecked" : "public.story.reservation")}
        </p>
      ) : null}
      {note.length > 0 ? (
        <p className="sm t2" data-public-note>
          <span className="b" lang={storyLocale}>{t(storyCatalog, "public.story.noteTitle")}</span>{" "}
          <span {...aiText(storyLocale)}>{note}</span>
        </p>
      ) : null}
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

/**
 * Debate shape P2c: what came up but was not debated; with no map, nothing (AlsoRaisedList's rule). The points are in the debate's own
 * language (`ownLanguage`) and laid out in its direction; the heading is the site's.
 */
function AlsoRaised({ debate, storyCatalog, storyLocale, ownLanguage }: Readonly<{
  debate: PublicDebate; storyCatalog: MessageCatalog; storyLocale: string; ownLanguage: string;
}>) {
  const view = debate.map_view;
  if (view === null || view === undefined) return null;
  return (
    <section className="stack g16 alsoRaised" aria-labelledby="public-also-title" lang={storyLocale} dir={localeDirection(storyLocale)}>
      <div className="pd-secH"><h2 className="h-sec alsoRaisedTitle" id="public-also-title">{t(storyCatalog, "public.alsoRaised.title")}</h2></div>
      {view.also_raised.length === 0 ? (
        <div className="fact pd-none"><Tile icon="tick" size="sm" /><p className="alsoRaisedEmpty">{t(storyCatalog, "public.alsoRaised.empty")}</p></div>
      ) : (
        <ul className="facts" {...marksOf(ownLanguage)}>
          {view.also_raised.map((claim, index) => (
            <li key={`${String(index)}:${claim}`} className="fact alsoRaisedItem"><Tile icon="info" size="sm" /><div><p>{claim}</p></div></li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * Where one item of "What would change it now" is on the public map: a card opens itself; a narrower point opens its card under the page's
 * own path the server's place names ("open:<path ref>", the place a dig of it sends). A read that names no place, or a point the map holds
 * elsewhere, is placed by the contribution that left it (a dig's own paths can share a reference with the debate's): under one of the page's
 * own paths, or the panel of the dig's own path; a point neither places has no link and no path name.
 */
function publicOpenNowPlace(map: V4Map, subById: ReadonlyMap<string, PublicSub>, debate: PublicDebate, item: OpenNowItem):
  Readonly<{ selection: V4Selection | null; pathName: string | null }> {
  if (item.kind === "CARD") return { selection: openNowSelection(map, [], item), pathName: null };
  const named = item.place === undefined ? null : openPointPathOf(item.place);
  const byPlace = named === null ? null : stillOpenSelection(map, named, item.text);
  if (named !== null && byPlace?.startsWith("open:") === true) return { selection: byPlace, pathName: answerPathName(map, named) };
  const place = publicStillOpenPlace(debate, item);
  if (place === null) return { selection: null, pathName: null };
  if (place.kind === "path") return { selection: stillOpenSelection(map, place.ref, item.text), pathName: answerPathName(map, place.ref) };
  const sub = subById.get(place.id);
  return sub === undefined ? { selection: null, pathName: null } : { selection: `sub:${sub.id}`, pathName: shortText(cardLabel(sub.view.line), 60) };
}

/** The selection an address names, if it names one this map has; null otherwise. `search`: the address's query, the browser's own by default. */
function selectionByAddress(map: V4Map, subIds: ReadonlySet<string>, search: string = window.location.search): V4Selection | null {
  const query = new URLSearchParams(search);
  const known = (selection: string): V4Selection | null => {
    if (selection === "root") return "root";
    if (selection.startsWith("path:") && map.paths.some((path) => `path:${path.id}` === selection)) return selection as V4Selection;
    if (selection.startsWith("open:")) {
      const id = selection.slice("open:".length);
      if ([...map.open, ...map.paths.flatMap((path) => path.open)].some((question) => question.id === id)) return selection as V4Selection;
    }
    if (selection.startsWith("sub:") && subIds.has(selection.slice("sub:".length))) return selection as V4Selection;
    return null;
  };
  const at = query.get(AT_PARAM);
  if (at !== null && known(at) !== null) return known(at);
  const path = query.get(PATH_PARAM);
  if (path !== null && known(`path:${path}`) !== null) return `path:${path}`;
  // The way back after signing in names a dig box's place: a card or a point ("w", "o:1", "p:<node>"), a path, or a dig's own path.
  const dig = query.get(DIG_RETURN_PARAM);
  if (dig === null) return null;
  const under = query.get(DIG_RETURN_UNDER_PARAM);
  if (under !== null) return known(`sub:${publicSubId(under, dig)}`);
  const byPosition = map.paths.find((one) => one.positionRef === dig);
  return known(`open:${dig}`) ?? known(`path:${dig}`) ?? (byPosition === undefined ? null : known(`path:${byPosition.id}`));
}

/**
 * The address with this place open (the question itself: no place). The way back from signing in (`dig=`, `under=`) is dropped: it opened
 * one box once, and must not open it again on a later visit to that place. `keepDigReturn`: the page's first read keeps it for that box.
 */
function addressAt(selection: V4Selection, keepDigReturn = false): string {
  const url = new URL(window.location.href);
  url.searchParams.delete(PATH_PARAM);
  if (!keepDigReturn) {
    url.searchParams.delete(DIG_RETURN_PARAM);
    url.searchParams.delete(DIG_RETURN_UNDER_PARAM);
  }
  if (selection === "root") url.searchParams.delete(AT_PARAM);
  else url.searchParams.set(AT_PARAM, selection);
  return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * The public page's body under its head. PublicDebateOverview (the start-step's file) draws it through a thin switch, so the publication review shows the
 * same page with nothing to press.
 */
export function V4PublicAnswerFirst(props: V4PublicPageProps) {
  const { debate, catalog, publicCatalog, storyCatalog, storyLocale, locale } = props;
  const { map, views, subs, subById } = useMemo(() => publicMapOf(debate), [debate]);
  const words = publicHasWords(map);
  const { forSide, againstSide } = useMemo(() => publicSidesOf(debate, publicCatalog), [debate, publicCatalog]);
  const layout = useLayout();
  // The place the address names is open from the first drawing, so the server's page does not show the question's panel first.
  const firstAddress = useContext(PublicFirstAddressContext);
  const [selected, setSelected] = useState<V4Selection>(() => (firstAddress === null ? null : selectionByAddress(map, new Set(subById.keys()), firstAddress)) ?? "root");
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const mapRef = useRef<HTMLElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  /** Where focus goes once the panel shows the new place: its heading (a keyboard press, or a phone's tap, which moves the reader down). */
  const focusPanel = useRef(false);
  /** A place that is open already is opened again: drawn at once all the same, or the focus owed to it would be given at some later drawing. */
  const [, setOpened] = useState(0);
  const makers = useDigMakers();

  // The address decides the open place: at first, and again on Back and Forward. `?view=map` (or a place named in it) brings the map into
  // view once, when the page is first drawn, never again when the page reads the debate again. Before the browser paints (a layout
  // effect), so a page drawn in the browser is never seen at its top first; the server's page was brought there by its own script.
  const firstRead = useRef(true);
  /** Which tree this page first drew at a known width: the one it keeps ("fold": the laptop's, "wide": the desktop's). */
  const treeKept = useRef<"fold" | "wide" | null>(null);
  useLayoutEffect(() => {
    const read = (): void => {
      const named = selectionByAddress(map, new Set(subById.keys()));
      if (named !== null) setSelected(named);
    };
    if (firstRead.current) {
      firstRead.current = false;
      const query = new URLSearchParams(window.location.search);
      // Back from signing in: the place is kept in the address as any open place is; its box drops the way back once it has used it.
      const named = selectionByAddress(map, new Set(subById.keys()));
      // The browser's own address has the last word over the one the page was handed (a page kept by the browser may be older than it).
      setSelected(named ?? "root");
      if (query.get(DIG_RETURN_PARAM) !== null && named !== null) window.history.replaceState(null, "", addressAt(named, true));
      if (query.get(VIEW_PARAM) === VIEW_MAP || query.get(AT_PARAM) !== null || query.get(PATH_PARAM) !== null || query.get(DIG_RETURN_PARAM) !== null) {
        const here = window as MapAtFirstWindow;
        // Already there since before the first paint: a reader who has moved on since then is not pulled back.
        if (here.__debateaiMapAtFirst === true) here.__debateaiMapAtFirst = false;
        else {
          const toMap = (): void => mapRef.current?.scrollIntoView?.({ block: "start" });
          toMap();
          // Coming by a link, the router's own step to the top of the new page runs after this one, in the same drawing: once more, if
          // that step moved the page.
          const there = window.scrollY;
          queueMicrotask(() => { if (window.scrollY !== there) toMap(); });
        }
      }
    } else read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, [map, subById]);

  useEffect(() => {
    if (!focusPanel.current) return;
    focusPanel.current = false;
    if (layout === "phone") panelRef.current?.scrollIntoView?.({ block: "start" });
    headingRef.current?.focus({ preventScroll: layout !== "phone" });
  });

  const select = useCallback((selection: V4Selection, keyboard: boolean): void => {
    window.history.replaceState(null, "", addressAt(selection));
    // On a phone the panel stands under the list: the reader is taken to it. On a computer it is beside the map: a pointer stays where it is.
    focusPanel.current = keyboard || layout === "phone";
    setSelected(selection);
    setOpened((times) => times + 1);
  }, [layout]);

  // "See it on the page" of a dig's card: the path it changed or added is opened in the panel, which glows once. A path the page does not
  // have yet waits for the page read again; a read that comes back without it gives up.
  const leading = useRef<Readonly<{ ref: string; map: V4Map }> | null>(null);
  const leadTo = useCallback((ref: string | null): void => {
    if (ref === null) {
      leading.current = null;
      return;
    }
    const path = map.paths.find((one) => one.id === ref || one.positionRef === ref);
    if (path === undefined) {
      leading.current = { ref, map };
      return;
    }
    select(`path:${path.id}`, true);
    window.setTimeout(() => glowOnPage("public-panel"), 0);
  }, [map, select]);
  useEffect(() => {
    const lead = leading.current;
    if (lead === null || lead.map === map) return;
    leading.current = null;
    const path = map.paths.find((one) => one.id === lead.ref || one.positionRef === lead.ref);
    if (path === undefined) return;
    select(`path:${path.id}`, true);
    window.setTimeout(() => glowOnPage("public-panel"), 0);
  }, [map, select]);

  const subPaths = useCallback((pathId: string): readonly V4SubPath[] => (subs.get(pathId) ?? []).map((sub) => ({
    id: sub.id, line: sub.view.line, from: digFromWords(makers, sub.digRef, catalog)
  })), [subs, makers, catalog]);

  const pieces: MapPiecesProps = {
    map,
    digs: [],
    selected,
    changed: new Set(),
    picked: new Set(),
    onSelect: select,
    onTogglePick: () => undefined,
    catalog,
    locale,
    // The map's own cards open each place; the dig is the panel's (its box and brief), so the map carries no pick boxes.
    readOnly: true,
    subPaths,
    questionHead: t(catalog, "v4.public.panel.question"),
    textLang: storyLocale
  };
  const hasSides = forSide !== null || againstSide !== null;
  const bandCalls = props.plansHref === undefined ? null : publicBandCalls(debate, map);
  const update = debate.main_answer_update;
  const firstPaths = update === undefined ? [] : (debate.story_short?.paths ?? []).map((path) => path.line.trim()).filter((line) => line.length > 0);
  // The thing the person asked for, in the answer's place; the AIs' words in the debate's own language, which may be none of the site's (the
  // page's story locale is then the reader's), or in that locale when the debate names none. None: the answer card, as always.
  const ownLanguage = debate.language === undefined || debate.language === UNKNOWN_DEBATE_LANGUAGE ? storyLocale : debate.language;
  const endGame = v4EndGameOf(debate.end_game, ownLanguage, catalog);
  const changed = update === undefined ? null : { at: update.updated_at, segments: update.segments.map((segment) => segment.text), moved: update.moved, other_company_checked: update.other_company_checked };
  // Among the earlier versions, the first answer keeps its paths as they first read (the sealed snapshot's lines).
  const firstPathLines = firstPaths.length === 0 ? null : (
    <ul className="stack g4 sm t2" data-ai-generated="true" lang={storyLocale} data-public-first-paths>
      {firstPaths.map((line, at) => <li key={at} dir="auto">{line}</li>)}
    </ul>
  );
  const howSure = <AnswerHowSure map={map} words={words} otherChecked={debate.other_company_checked} catalog={catalog} storyLocale={storyLocale} />;
  const reviewDetails = props.reviewDoors === undefined ? null : (
    <p className="sm"><button type="button" className="pd-plain link publicDetailsAction" onClick={props.reviewDoors.onDetails}>{t(publicCatalog, "public.overview.details")}</button></p>
  );
  const panel = (
    <V4PublicPanel debate={debate} map={map} views={views} subs={subs} subById={subById} selected={selected} onSelect={select} words={words}
      catalog={catalog} publicCatalog={publicCatalog} storyLocale={storyLocale} locale={locale} actions={props.actions} headingRef={headingRef}
      // Before the width is read the way back is drawn too; the stylesheet shows it on a phone only.
      {...(layout === null || layout === "phone" ? { onBackToMap: () => {
        mapRef.current?.scrollIntoView?.({ block: "start" });
        mapRef.current?.querySelector<HTMLElement>("[data-rove][tabindex='0']")?.focus({ preventScroll: true });
      } } : {})} />
  );
  // Before the width is read: the outline, the laptop's folded tree and the whole tree, of which the stylesheet shows one. After: the
  // one that fits. Each keeps its own place in the list (its key), so the drawing on screen is the same one before and after, and the
  // tree stays the same one while a window is resized across the laptop's width.
  const treeNow = layout === "laptop" ? "fold" : "wide";
  if (treeKept.current === null && (layout === "laptop" || layout === "desktop")) treeKept.current = treeNow;
  const drawings: ReactNode[] = [];
  if (layout === null || layout === "phone" || layout === "mid") drawings.push(<V4Outline key="outline" {...pieces} />);
  if (layout === null) drawings.push(<V4MapTree key="fold" {...pieces} fold />, <V4MapTree key="wide" {...pieces} />);
  else if (layout === "laptop" || layout === "desktop") drawings.push(<V4MapTree key={treeKept.current ?? treeNow} {...pieces} fold={layout === "laptop"} />);
  return (
    <div className="pd-wrap" data-public-answer-first>
      {/* The reader's page has the totals line in its block under the answer; a publication review, which has no such block, keeps it here. */}
      {props.reviewDoors === undefined ? null : <V4Totals totals={debate.calls?.totals} catalog={catalog} locale={locale} className="pd-totals" />}
      <div data-public-answer {...(endGame === null ? {} : { className: "stack g24" })}>
      {endGame !== null ? (
        <>
          <V4EndGameCard game={endGame} catalog={catalog} locale={locale} folded={false} updatedAfterDig={false} sameCompanyOnly={sameCompanyAnswer(map, debate.one_company === true, debate.other_company_checked, debate.main_answer_update)} howSure={(
            <>
              {howSure}
              {debate.one_company === true || map.answerOneCompany === true
                ? <p className="sm t2 m4AnswerNote" data-one-company-trust="">{t(catalog,
                  companyLineKey(answerStateOf(debate.main_answer_update, debate.other_company_checked), "ANSWER")!)}</p> : null}
            </>
          )} />
          <V4EndGameDetails game={endGame} catalog={catalog} sameCompanyOnly={sameCompanyAnswer(map, debate.one_company === true, debate.other_company_checked, debate.main_answer_update)} />
          <V4AnswerHistory map={map} mainAnswer={null} answeredAt={debate.answer.as_of ?? null} update={changed} firstMore={firstPathLines}
            firstText={debate.answer.summary_segments.map((segment) => segment.text.trim()).filter((text) => text.length > 0).join("\n\n") || null}
            lang={storyLocale} catalog={catalog} locale={locale}>
            {reviewDetails}
          </V4AnswerHistory>
        </>
      ) : (
      <V4AnswerCard
        map={map}
        mainAnswer={null}
        answeredAt={debate.answer.as_of ?? null}
        folded={false}
        onUnfold={() => undefined}
        catalog={catalog}
        locale={locale}
        update={changed}
        firstWords={(lead) => (
          <>
            <AnswerWords debate={debate} map={map} catalog={catalog} storyCatalog={storyCatalog} storyLocale={storyLocale} place={lead ? "slab" : "first"} />
            {lead ? null : firstPathLines}
          </>
        )}
        sure={howSure}
        // A question that asked for a thing on a subject that could harm, answered in plain text: the warning line above its paragraphs.
        adviceLine={debate.advice_line === true}
        lang={storyLocale}
        oneCompany={debate.one_company === true}
        otherChecked={debate.other_company_checked}
        openNow={debate.open_now ?? null}
        // Each item opens its place on the map, which comes into view; "and N more" brings the map into view.
        {...(props.reviewDoors === undefined ? {
          openNowPlace: (item: OpenNowItem): OpenNowPlace => {
            const place = publicOpenNowPlace(map, subById, debate, item);
            return {
              open: place.selection === null ? null : () => {
                select(place.selection!, true);
                mapRef.current?.scrollIntoView?.({ block: "start" });
              },
              pathName: place.pathName
            };
          },
          onOpenMap: () => mapRef.current?.scrollIntoView?.({ block: "start" })
        } : {})}
      >
        {reviewDetails}
      </V4AnswerCard>
      )}
      </div>
      {/* A publication review keeps its "Read" doors on the strongest point of each side; a reader's page has the map for that. */}
      {props.reviewDoors !== undefined && hasSides ? (
        <div className="panel pd-more">
          <Sides forSide={forSide} againstSide={againstSide} catalog={catalog} publicCatalog={publicCatalog} storyLocale={storyLocale} onRead={props.reviewDoors.onRead} />
        </div>
      ) : null}

      {props.beforeMap ?? null}

      <section ref={mapRef} className="stack g16 pd-mapSec" aria-labelledby="public-map-title" data-public-map {...(layout === null ? {} : { "data-drawing": layout })} id="public-map" tabIndex={-1}>
        <div className="pd-secH"><h2 className="h-sec" id="public-map-title">{t(catalog, "v4.debate.mapTitle")}</h2></div>
        <PublicOneCompanyContext.Provider value={debate.one_company === true || mainAnswerOneCompany(debate.main_answer_update)}>
        <PublicPathLeadContext.Provider value={leadTo}>
          {/* The map's own parts read the V4 pages' root (their tokens); the page around them is the design's. */}
          <div className={`v4Root pd-mapRoot ${layout === null ? "pd-mapFirst" : `m4DebLayout-${layout}`}`}>
            <div className={`mp-cols m4DebGrid m4PubMapCols${layout === "phone" ? " mp-colsOne" : ""}`}>
              <section className="mp-map m4DebMapCol" aria-label={t(catalog, "v4.debate.mapRegion")}>
                {drawings}
              </section>
              <section ref={panelRef} id="public-panel" className="mp-panelCol m4DebPanelCol" aria-label={t(catalog, "v4.debate.panelRegion")} tabIndex={-1}>
                {panel}
              </section>
            </div>
          </div>
        </PublicPathLeadContext.Provider>
        </PublicOneCompanyContext.Provider>
      </section>

      {/* Where the thing asked for is the answer, the debate's own short answer is its story, read after the map. */}
      {endGame === null || debate.story_short === undefined ? null : (
        <section className="mp-inl m4AnswerMore m4EndGameStory" data-end-game-story="">
          <Fold head={t(catalog, "v4.report.fullStoryHeading")}>
            <div className="mp-inB m4AnswerMoreBody">
              <AnswerWords debate={debate} map={map} catalog={catalog} storyCatalog={storyCatalog} storyLocale={storyLocale} place="first" />
            </div>
          </Fold>
        </section>
      )}

      {bandCalls === null || props.plansHref === undefined ? null : (
        <V4PaidPlanBand calls={bandCalls} plansHref={props.plansHref} catalog={catalog} locale={locale} />
      )}

      <AlsoRaised debate={debate} storyCatalog={storyCatalog} storyLocale={storyLocale} ownLanguage={ownLanguage} />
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
