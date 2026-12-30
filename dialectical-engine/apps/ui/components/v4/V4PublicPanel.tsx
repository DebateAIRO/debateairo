"use client";

import { Fragment, useContext, useEffect, useMemo, useState, type ReactNode, type RefObject } from "react";
import { cutQuoteAtWordEdge, LINKED_PUBLIC_CARDS_MAX, type PublicDebate, type WebSource } from "@debateai/contract";
import { cx, I, Mix, TrustWord, HowSure, type Trust } from "@/components/ui/kit";
import { Fold } from "@/components/ui/live";
import { formatDate, formatList, t, type MessageCatalog } from "@/lib/i18n/translate";
import { useViewerZone } from "@/lib/i18n/viewerZone";
import { publicDebateLevel } from "@/lib/v4/debateLevel";
import { cardLabel } from "@/lib/v4/mapLooks";
import { findOpenQuestion } from "@/lib/v4/mapModel";
import { partSettledKey, pointBasisKey, pointReasonsKey, SAME_COMPANY_MARK_KEY, whyOpenKey } from "@/lib/v4/oneCompany";
import { pathSureOf, pointPointer, type PublicSub } from "@/lib/v4/publicMap";
import { publicCardPathOf, publicCardView, publicPointView, publicStillOpenView, type PublicPathView } from "@/lib/v4/publicPage";
import { pointWasChecked, type PointCounts } from "@/lib/v4/trust";
import { storyFateWords } from "@/lib/v3/storyWords";
import { callsWithoutWeb, pathCallCounts } from "@/lib/v4/runCalls";
import { TRUST_WORDS, type ReadingLevel, type TrustBasis, type TrustCounts, type TrustWord as TrustWordName, type V4Map, type V4OpenQuestion,
  type V4Path, type V4Point, type V4Selection } from "@/lib/v4/types";
import { openKindWords, rootPanelOpen, shortText, viaKeyboard } from "./V4MapTree";
import { usePrivateCopyLane } from "@/lib/v4/privateCopy";
import { useCardTicks, type CardTicks } from "@/lib/v4/useCardTicks";
import { useLinkedCards, type LinkedCards } from "@/lib/v4/useLinkedCards";
import { takenCards } from "@/lib/v4/linkedCards";
import { digsHere, usePublicDigsOnPage, usePublicDigsTakenBack, waitingPublicDig } from "@/lib/v4/publicDig";
import { useDigUndo } from "@/lib/v4/digUndo";
import { digPageChangeOf } from "@/lib/v4/digPageChange";
import { picksMax } from "@/lib/v4/suggestions";
import { V4LinkedCards } from "./V4LinkedCards";
import { CardHeld, HeldCardsContext, severalCardsOf, V4SeveralCards } from "./V4SeveralCards";
import { digFromWords, useDigMakers, useLaneActions, V4EditedByAuthor, V4PublicDigBox, V4PublicPathNote } from "./V4PublicLane";
import { PublicSourceCard } from "./V4PublicSource";
import { V4PublicFlag } from "./V4PublicFlag";
import { usePublicSessionTurn } from "./V4PublicSession";
import { dotParts } from "./V4Sources";
import { V4PrivateCopyDigsHere } from "./V4PrivateCopyDigState";
import { answerSureSentence, howSureSentence } from "./V4TrustBar";
import { V4CallsFold, V4PublicDigCalls } from "./V4Calls";
import { V4DigGaveBack } from "./V4DigGaveBack";
import { V4PathSettledList } from "./V4EndGame";
import { V4PanelHeading, V4PointTeasers } from "./V4AnswerTeasers";
import { pointSourceTargets } from "@/lib/v4/sourceCodes";
import { resultWordKey } from "@/lib/v4/digResult";

/*
 * The side panel of a public debate's map: what the page holds about the question, one path, one open point or one path a dig found, for
 * every reader. It wears the owner's panel's look (`.mp-panel`: the where-you-are line, the kind word and the heading, then `.mp-sec`
 * sections) and holds what the page's folded rows held: who added a path, when and from which card; what a dig changed; a dig's own paths,
 * with their arguments word for word and their sources; each path's AI calls; how sure, in the words and the bar; "Report a problem"; and the
 * dig box with its brief, on every open point and path a reader may dig (a path a dig added is dug through what it found, not as a whole).
 * Nothing here shows a score, a percentage, a model or a count of the engine (public-f1); every line the AIs wrote is marked as AI text and
 * read in the debate's language.
 */

/** The design's trust word (kit.tw) for each of the four words. */
const TRUST_KIND: Readonly<Record<TrustWordName, Trust>> = { SURE: "sure", SURE_FOR_CASE: "case", STILL_ARGUED: "argued", DIDNT_HOLD: "failed" };

/** The AI-text marks for a piece of text in the debate's language. */
function aiText(storyLocale: string): Readonly<{ "data-ai-generated": "true"; lang: string; dir: "auto" }> {
  return { "data-ai-generated": "true", lang: storyLocale, dir: "auto" };
}

/** The points' counts as the design's shades (kit.mix), those with the grey mark as its grey part. */
export function shadesOf({ counts, sameCompanyAgreed = 0 }: Readonly<{ counts: TrustCounts; sameCompanyAgreed?: number }>): Parameters<typeof Mix>[0] {
  return { sure: counts.SURE, cased: counts.SURE_FOR_CASE, same: sameCompanyAgreed, argued: counts.STILL_ARGUED, fell: counts.DIDNT_HOLD };
}

/**
 * "How sure: …" over the large bar (kit.howSure): the sentence in words, a number only for the points with the grey mark (map-f8, map-f28).
 * One company's AIs wrote it and nothing is left to say but that it is sure: the shades alone.
 */
export function PublicHowSure({ of, catalog }: Readonly<{ of: PointCounts & Readonly<{ oneCompany?: true }>; catalog: MessageCatalog }>) {
  const sentence = howSureSentence(of.counts, catalog, of.unchecked, of.oneCompany === true, of.sameCompanyAgreed);
  return sentence.length === 0 ? <div className="howSure"><Mix {...shadesOf(of)} /></div>
    : <HowSure label={t(catalog, "v4.panel.confidence")} sentence={sentence} shares={shadesOf(of)} />;
}

/** The page's date, as written on it (a calendar day, read in UTC so it never moves a day), in the long form with the year. */
function pageDate(locale: string, day: string): string {
  return formatDate(locale, `${day}T00:00:00Z`, { dateStyle: "long", timeZone: "UTC" });
}

/** The basis line of a point: why it holds as it does (lib/v4/oneCompany pointBasisKey), with the date when it was true as of one. */
function basisLine(point: V4Point, catalog: MessageCatalog, locale: string, zone: "UTC" | undefined): string | null {
  if (point.basis === null) return null;
  if (point.basis === "AGREED_BUT_DATED") {
    return point.asOf === null
      ? t(catalog, "v4.basis.AGREED_BUT_DATED.noDate")
      : t(catalog, "v4.basis.AGREED_BUT_DATED", { date: formatDate(locale, point.asOf, { dateStyle: "long", timeZone: zone }) });
  }
  const key = pointBasisKey(point);
  return key === null ? null : t(catalog, key);
}

/** Question 27 A (owner, 5 Nov): the bases a second AI's check gave the point; a point with one and no sources gets, at Plain words, the folded line. */
const SECOND_AI_CHECKED: ReadonlySet<TrustBasis> = new Set<TrustBasis>(["LOOKED_UP_AND_AGREED", "ARGUED_AND_AGREED", "AGREED_BUT_DATED", "DISPUTED"]);

/** The sites a point's sources come from, every one named (journey-f23: nothing counts sources): "From iea.org and oecd-nea.org". */
function sourcesLine(sources: readonly WebSource[], catalog: MessageCatalog, locale: string): string {
  const sites = [...new Set(sources.map((source) => source.site.trim()).filter((site) => site.length > 0))];
  return t(catalog, "v4.web.sourcesFrom", { sites: formatList(locale, sites) });
}

/**
 * What is listed under one point's words: its basis line, the second AI's reasons (Expert), what answered it (Expert, Didn't hold), and its
 * sources folded, each card with the code the words cite it by (`scope` gives the cards the ids the codes link to). Null when nothing is.
 */
function publicPointMore({ point, word, level, scope, catalog, locale, zone, oneCompany = false }: Readonly<{
  point: V4Point; word: TrustWordName | null; level: ReadingLevel; scope: string; catalog: MessageCatalog; locale: string; zone: "UTC" | undefined; oneCompany?: boolean;
}>): ReactNode {
  const basis = level === "plain" ? null : basisLine(point, catalog, locale, zone);
  const sources = point.sources ?? [];
  const ownKnowledge = level === "plain" && sources.length === 0 && point.basis !== null && SECOND_AI_CHECKED.has(point.basis)
    ? basisLine(point, catalog, locale, zone)
    : null;
  // A point with the grey mark has no check line of its own to open: its own-knowledge line stands plain, not folded.
  const greyKnowledge = level === "plain" && sources.length === 0 && point.mark !== undefined;
  const knowledgeWords = point.sameCompany === true ? dotParts(t(catalog, "v4.public.ownKnowledgeSameCompany")).join(", ") : t(catalog, "v4.public.ownKnowledge");
  const reasons = level === "expert" ? point.reasons.filter((reason) => reason.trim().length > 0) : [];
  const answeredBy = level === "expert" && word === "DIDNT_HOLD" && point.answeredBy !== null ? point.answeredBy : null;
  if (basis === null && reasons.length === 0 && sources.length === 0 && ownKnowledge === null && !greyKnowledge && answeredBy === null) return null;
  const targets = pointSourceTargets(scope, sources);
  return (
    <>
      {basis === null ? null : <p className="sm t2" data-public-basis="">{basis}</p>}
      {reasons.length === 0 ? null : (
        <div className="sm t2"><span className="b">{t(catalog, pointReasonsKey(point))}</span>{" "}
          <span data-ai-generated="true">{reasons.join(" ")}</span>
        </div>
      )}
      {sources.length === 0 ? null : (
        <Fold className="pd-mini pd-miniS" head={sourcesLine(sources, catalog, locale)}>
          <div className="cards">
            {sources.map((source) => (
              <PublicSourceCard key={source.extract_id} code={source.extract_id} anchorId={targets.get(source.extract_id)} catalog={catalog}
                site={source.site} link={source.link} title={source.title ?? null}
                about={source.explanation?.text ?? null} aboutLang={source.explanation?.language} quote={cutQuoteAtWordEdge(source.quote)}
                date={source.published_on === null || source.published_on === undefined ? null : pageDate(locale, source.published_on)}
                flags={[
                  ...(source.read_depth === "WHOLE" ? [] : [t(catalog, "v4.web.previewOnly")]),
                  ...(source.fewer_readers === true ? [t(catalog, oneCompany ? "v4.web.oneReader" : "v4.web.fewerReaders")] : [])
                ]} />
            ))}
          </div>
        </Fold>
      )}
      {ownKnowledge === null ? null : (
        <Fold className="pd-mini pd-miniS" head={knowledgeWords}>
          <p className="sm t2">{ownKnowledge}</p>
        </Fold>
      )}
      {greyKnowledge ? <p className="sm t2" data-public-own-knowledge="">{knowledgeWords}</p> : null}
      {answeredBy === null ? null : (
        <p className="sm t2"><span className="b">{t(catalog, "v4.panel.answeredBy")}</span>{" "}<span data-ai-generated="true">{answeredBy}</span></p>
      )}
    </>
  );
}

/**
 * "What we found": a path's points under the four trust words, each word a fold; only words that have points. map-f1: the first word that has points
 * is open at first, in the words' order (Sure, then Sure for the case named, then Still argued); "Didn't hold" always starts folded. The
 * points only an AI of the writer's own company checked, and agreed with, follow in a grey group of their own, open when no word's group is.
 */
export function PublicFound({ points, level, catalog, locale, oneCompany = false }: Readonly<{ points: readonly V4Point[]; level: ReadingLevel;
  catalog: MessageCatalog; locale: string;
  /** Only AIs from one company took part in this debate: a quote one AI read says so plainly. */
  oneCompany?: boolean }>) {
  const zone = useViewerZone();
  const groups = [
    ...TRUST_WORDS.map((word) => ({ key: word as string, word: word as TrustWordName | null, says: `v4.trust.${word}`, points: points.filter((point) => point.trust === word) })),
    { key: "SAME_COMPANY", word: null, says: SAME_COMPANY_MARK_KEY as string, points: points.filter((point) => point.mark === "SAME_COMPANY_AGREED") }
  ].filter((group) => group.points.length > 0);
  if (groups.length === 0) return null;
  const opened = groups.find((group) => group.word !== "DIDNT_HOLD")?.key ?? null;
  return (
    <section className="mp-sec m4PanelSection">
      <h3 className="h-sec row g8 m4PanelH3">{t(catalog, "v4.panel.found")} <span className="aiBadge sm" aria-hidden="true">AI</span></h3>
      <div className="pd-found" data-public-found>
        {groups.map((group) => (
          <Fold key={group.key} defaultOpen={group.key === opened} className={`pd-grp pd-grp-${group.key}`}
            head={<TrustWord kind={group.word === null ? "check" : TRUST_KIND[group.word]}>{t(catalog, group.says)}</TrustWord>}>
            {/* V 2026-12-13: each point a numbered teaser (the answer's design); its codes link to its source cards. */}
            <V4PointTeasers className="m4PanelTz" points={group.points.map((point) => {
              const scope = `pp-${point.id}`;
              return {
                key: point.id, text: point.text, targets: pointSourceTargets(scope, point.sources),
                more: publicPointMore({ point, word: group.word, level, scope, catalog, locale, zone, oneCompany }),
                marks: { "data-public-point": point.id }
              };
            })} />
          </Fold>
        ))}
      </div>
    </section>
  );
}

/**
 * A path's "How sure", by pathSureOf's one rule: its own word with its bar (as the answer's), what a dig that rewrote it came to in the
 * story's fate words, or the sentence over its points when it has neither; nothing when there is nothing to say.
 */
export function PathHowSure({ path, view, words, catalog, publicCatalog }: Readonly<{
  path: V4Path; view: PublicPathView | undefined; words: boolean; catalog: MessageCatalog; publicCatalog: MessageCatalog;
}>) {
  const sure = pathSureOf(path, view);
  if (sure === null) return null;
  if (sure.kind === "counts") return <PublicHowSure of={path} catalog={catalog} />;
  if (sure.kind === "result") {
    const resultKey = resultWordKey(sure.result);
    // What the newest dig that rewrote or added it gave back, in place of the story's fate word ("Set aside" never shows beside it).
    return (
      <div className="howSure" data-public-path-result={sure.result.result}>
        <p className="sm"><span className="mut">{t(catalog, "v4.digResult.label")}</span> <span className="b">{t(catalog, resultKey)}</span></p>
      </div>
    );
  }
  const said = sure.kind === "word" ? answerSureSentence(sure.word, catalog, path.sameCompanyAgreed) : storyFateWords(sure.fate, publicCatalog);
  return (
    <div className="howSure" {...(sure.kind === "word" ? { "data-public-how-sure": sure.word } : { "data-public-path-fate": sure.fate })}>
      <p className="sm"><span className="mut">{t(catalog, "v4.panel.confidence")}</span> <span className="b">{said}</span></p>
      {sure.kind === "word" && words && path.points.some((point) => point.trust !== null) ? <Mix {...shadesOf(path)} /> : null}
    </div>
  );
}

/** The panel's sections: a heading and what it holds (the owner's panel's `.mp-sec`). */
function Section({ title, children, className }: Readonly<{ title: string; children: ReactNode; className?: string }>) {
  return (
    <section className={cx("mp-sec m4PanelSection", className)}>
      <h3 className="h-sec m4PanelH3">{title}</h3>
      {children}
    </section>
  );
}

/** A path's short name: its title on a path debate, else its line's label ("Free fares for everyone" of "Free fares for everyone: held up."). */
export function publicPathLabel(path: V4Path, view: PublicPathView | undefined, debate: PublicDebate): string {
  const firstLine = debate.story_short?.paths.find((one) => one.position_ref === path.positionRef)?.line;
  const named = (line: string): string | null => {
    const label = cardLabel(line);
    return label === line.replace(/\s+/gu, " ").trim() ? null : label;
  };
  return view?.title ?? named(path.line) ?? (firstLine === undefined ? null : named(firstLine)) ?? cardLabel(path.line);
}

export type PublicPanelProps = Readonly<{
  debate: PublicDebate;
  map: V4Map;
  views: ReadonlyMap<string, PublicPathView>;
  subs: ReadonlyMap<string, readonly PublicSub[]>;
  subById: ReadonlyMap<string, PublicSub>;
  selected: V4Selection;
  onSelect: (selection: V4Selection, viaKeyboard: boolean) => void;
  /** The page has its words and bars (a published tree with checked points). */
  words: boolean;
  catalog: MessageCatalog;
  publicCatalog: MessageCatalog;
  storyLocale: string;
  locale: string;
  /** False on a publication review: nothing to press, nothing to report. */
  actions: boolean;
  headingRef: RefObject<HTMLHeadingElement | null>;
  /** On a phone the panel stands under the map's list: its way back up to it. Absent: none. */
  onBackToMap?: () => void;
}>;

/** What one selection is on the public map. */
type Resolved =
  | Readonly<{ kind: "root" }>
  | Readonly<{ kind: "path"; path: V4Path }>
  | Readonly<{ kind: "open"; question: V4OpenQuestion; path: V4Path | null }>
  | Readonly<{ kind: "sub"; sub: PublicSub; path: V4Path | null }>;

function resolve(props: PublicPanelProps): Resolved {
  const { selected, map } = props;
  if (selected.startsWith("path:")) {
    const path = map.paths.find((candidate) => candidate.id === selected.slice("path:".length));
    if (path !== undefined) return { kind: "path", path };
  } else if (selected.startsWith("open:")) {
    const question = findOpenQuestion(map, selected.slice("open:".length));
    if (question !== null) return { kind: "open", question, path: map.paths.find((candidate) => candidate.id === question.pathId) ?? null };
  } else if (selected.startsWith("sub:")) {
    const sub = props.subById.get(selected.slice("sub:".length));
    if (sub !== undefined) return { kind: "sub", sub, path: map.paths.find((candidate) => candidate.id === sub.parentId) ?? null };
  }
  return { kind: "root" };
}

/** The where-you-are line: every part but the last can be pressed (the owner's panel's crumbs). */
function Crumbs({ parts, onSelect, catalog }: Readonly<{
  parts: readonly Readonly<{ id: V4Selection; text: string; ai: boolean }>[]; onSelect: PublicPanelProps["onSelect"]; catalog: MessageCatalog;
}>) {
  return (
    <nav className="mp-crumb sm m4PanelCrumbs" aria-label={t(catalog, "v4.panel.crumbsLabel")}>
      <ol className="mp-pCrumbs">
        {parts.map((part, index) => {
          const last = index === parts.length - 1;
          const words = <span data-ai-generated={part.ai ? "true" : undefined}>{part.text}</span>;
          return (
            <li key={part.id} className={last ? "sr" : undefined}>
              {last ? <span aria-current="location">{words}</span> : (
                <>
                  <button type="button" className="mp-pCrumb m4Link" onClick={(event) => onSelect(part.id, viaKeyboard(event))}>{words}</button>
                  <I.right />
                </>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** One open point as a row that opens it: its kind, the star's words when it carries the star, its text (a pointer when the panel shows it whole). */
function OpenRow({ question, onSelect, catalog, storyLocale, pointer = false }: Readonly<{
  question: V4OpenQuestion; onSelect: PublicPanelProps["onSelect"]; catalog: MessageCatalog; storyLocale: string; pointer?: boolean;
}>) {
  return (
    <li>
      <button type="button" className="rowLink mp-pRow m4PanelRowBtn" onClick={(event) => onSelect(`open:${question.id}`, viaKeyboard(event))}
        data-public-open={question.id}>
        <span className="mp-pRowB stack g4">
          <span className="sm mut">{openKindWords(question, catalog)}</span>
          {question.star ? <span className="sm b" data-public-star><span className="pd-star" aria-hidden="true">★</span> {t(catalog, "v4.map.starHint")}</span> : null}
          <span {...aiText(storyLocale)} {...(pointer ? { "data-public-open-pointer": "" } : {})}>{pointer ? pointPointer(question.text) : shortText(question.text, 140)}</span>
        </span>
        <I.right />
      </button>
    </li>
  );
}

/**
 * What the panel keeps while the page is open: the cards ticked under the question, or, where they may be linked (`linked`), their list;
 * `onDigOne` opens a card with its dig box open.
 */
type PanelMemory = Readonly<{ ticks: CardTicks; linked: LinkedCards | null; onDigOne: (card: string) => void }>;

/**
 * The question's own panel: where to dig from here (the cards under the question, and the star when it sits on a path). A signed-in reader
 * may tick several of the cards and dig them together; on a person's private copy, and with one card alone, each is dug from its own panel.
 */
function RootBody(props: PublicPanelProps & PanelMemory) {
  const actions = useLaneActions();
  const onCopy = usePrivateCopyLane() !== null;
  const open = rootPanelOpen(props.map, []);
  const cards = severalCardsOf(open);
  const several = props.actions && !onCopy && actions?.startSeveral !== undefined && cards.length > 1;
  const rows = several ? open.filter((question) => !cards.some((one) => one.question === question)) : open;
  // On a person's private copy, a dig whose place the view cannot show anywhere else says how it stands here.
  const copyDigs = <V4PrivateCopyDigsHere place="ROOT" catalog={props.catalog} />;
  if (open.length === 0) return copyDigs;
  return (
    <>
      {copyDigs}
      <Section title={t(props.catalog, "v4.panel.whereToDig")}>
        {rows.length === 0 ? null : (
          <ul className="stack g8" aria-label={t(props.catalog, "v4.panel.whereToDig")}>
            {rows.map((question) => <OpenRow key={question.id} question={question} onSelect={props.onSelect} catalog={props.catalog} storyLocale={props.storyLocale} />)}
          </ul>
        )}
        {several && props.linked !== null ? (
          <V4LinkedCards questions={cards.map((one) => one.question)} list={props.linked} onOpen={(card, keyboard) => props.onSelect(`open:${card}`, keyboard)}
            onDigOne={props.onDigOne} catalog={props.catalog} locale={props.locale} storyLocale={props.storyLocale} />
        ) : several ? (
          <V4SeveralCards questions={cards.map((one) => one.question)} ticks={props.ticks} onOpen={(card, keyboard) => props.onSelect(`open:${card}`, keyboard)}
            onDigOne={props.onDigOne} catalog={props.catalog} locale={props.locale} storyLocale={props.storyLocale} />
        ) : null}
      </Section>
    </>
  );
}

/** A path's panel: its line and own words, how sure, what changed and who added it, what was found, where to dig, its dig, its calls. */
function PathBody(props: PublicPanelProps & Readonly<{ path: V4Path; label: string }>) {
  const { path, catalog, storyLocale, locale, debate } = props;
  const view = props.views.get(path.id);
  const line = path.line.replace(/\s+/gu, " ").trim();
  const ownWords = (view?.ownWords ?? []).filter((one) => one !== view?.title);
  const found = path.points.some(pointWasChecked)
    ? <PublicFound points={path.points} level={publicDebateLevel(debate)} catalog={catalog} locale={locale} oneCompany={debate.one_company === true} />
    : null;
  // The open points that are this path's own checked points, by the id publicMap gives them ("p:" and the point's id): shown whole above.
  const foundIds = new Set(path.points.filter(pointWasChecked).map((point) => `p:${point.id}`));
  // A path a dig added from a card is dug through what that dig found (its own paths, under it on the map), not as a whole.
  const added = path.added !== undefined;
  const onOpenSub = (digRef: string | null, ref: string): void => {
    const sub = (props.subs.get(path.id) ?? []).find((one) => one.digRef === digRef && one.view.ref === ref);
    if (sub !== undefined) props.onSelect(`sub:${sub.id}`, true);
  };
  return (
    <>
      <section className="mp-sec m4PanelSection" data-public-path={path.id}>
        {line !== props.label ? <p className="pd-line" {...aiText(storyLocale)}>{line}</p> : null}
        {/* The path's line, here or in the panel's heading, as its author edited it. */}
        {view?.edited?.line === true ? <V4EditedByAuthor catalog={catalog} /> : null}
        {ownWords.length > 0 ? (
          <div className="stack g4" data-public-own-words>
            <p className="sm b">{t(catalog, "v4.public.pathOwnWords")}</p>
            <ul className="stack g4">{ownWords.map((one, at) => <li key={at} lang={storyLocale} dir="auto">{one}</li>)}</ul>
          </div>
        ) : null}
        {pathSureOf(path, view) === null ? null : (
          <PathHowSure path={path} view={view} words={props.words} catalog={catalog} publicCatalog={props.publicCatalog} />
        )}
        {/* What the dig gave back: the word is on the line above; its note, what it settled and what is still open here. */}
        {path.result === undefined ? null : <V4DigGaveBack view={path.result} catalog={catalog} word={pathSureOf(path, view)?.kind !== "result"} lang={storyLocale} />}
        {path.result !== undefined && (view?.edited?.settled === true || view?.edited?.stillOpen === true) ? <V4EditedByAuthor catalog={catalog} /> : null}
        {view === undefined ? null : <V4PublicPathNote path={view} catalog={catalog} locale={locale} actions={props.actions} onOpenSub={onOpenSub}
          level={publicDebateLevel(debate)} />}
      </section>
      {/* Where the answer is the thing asked for: what this path decides and what it settled, as the owner's panel says it. */}
      {path.decides === undefined ? null : (
        <Section title={t(catalog, "v4.paths.decides")}>
          <p className="m4PanelText" {...(path.decides.theirs ? { lang: storyLocale, dir: "auto" as const } : aiText(storyLocale))}>{path.decides.question}</p>
        </Section>
      )}
      {path.decides === undefined || path.decides.settled.length === 0 ? null : (
        <Section title={t(catalog, partSettledKey(path))}><V4PathSettledList decides={{ ...path.decides, lang: storyLocale }} /></Section>
      )}
      {found}
      {path.open.length > 0 ? (
        <Section title={t(catalog, "v4.panel.whereToDig")}>
          <ul className="stack g8">
            {path.open.map((question) => (
              <OpenRow key={question.id} question={question} onSelect={props.onSelect} catalog={catalog} storyLocale={storyLocale}
                pointer={found !== null && foundIds.has(question.id)} />
            ))}
          </ul>
        </Section>
      ) : null}
      {props.actions && view !== undefined && view.canDig && !added ? (
        <section className="mp-sec m4PanelSection m4PanelDig" data-public-path-dig>
          <V4PublicDigBox path={view} catalog={catalog} locale={locale} />
        </section>
      ) : null}
      {/* Each path's AI calls, counted when the debate was published; a path a dig added has none of its own (its note shows the dig's). */}
      {added ? null : <V4CallsFold counts={pathCallCounts(debate.calls, path.positionRef ?? path.id)} scope="path" catalog={catalog} look="public" />}
      {props.actions ? <V4PublicFlag publicRef={debate.public_ref} catalog={catalog} locale={props.locale} where={props.label} placement="foot" /> : null}
    </>
  );
}

/** Stands in for the path's name while the sentence around it is read from the catalogue (the name is AI text). */
const NAME_MARK = "\u0000name\u0000";

/**
 * The narrower point a dig left open under a path: why it is open and what would settle it, then its dig. Where the read names the point's
 * own place ("open:<path ref>"), the dig and its brief are about this point and the dig lands on its path; without it, the dig is the
 * path's, said plainly, with this point's words above it. On a path a dig added, which is dug through what that dig found, the ways to
 * those paths, each with its own dig, as the added path's own panel offers them.
 */
function StillOpenBody(props: PublicPanelProps & Readonly<{ question: V4OpenQuestion; path: V4Path | null }>) {
  const { question, path, catalog, locale, debate } = props;
  const view = path === null ? undefined : props.views.get(path.id);
  const subs = path === null ? [] : props.subs.get(path.id) ?? [];
  const label = path === null ? null : shortText(publicPathLabel(path, view, debate), 60);
  const [before = "", after = ""] = t(catalog, "v4.digResult.digsThePath", { path: NAME_MARK }).split(NAME_MARK);
  const own = path === null || view === undefined ? null : publicStillOpenView(question, { ref: path.positionRef ?? path.id, line: path.line });
  return (
    <>
      <Section title={t(catalog, "v4.panel.answerHere")}>
        <p className="m4PanelText">{t(catalog, "v4.digResult.whyOpen")}</p>
        {question.stillOpen === undefined ? null : (
          <p className="sm t2 m4PanelText" data-still-open-settle="">
            <span className="b">{t(catalog, "v4.digResult.wouldSettle")}</span>{" "}
            <span {...aiText(props.storyLocale)}>{question.stillOpen.wouldSettle}</span>
          </p>
        )}
      </Section>
      {!props.actions || path === null || view === undefined ? null : path.added !== undefined ? (
        subs.length === 0 ? null : (
          <Section title={t(catalog, "v4.digResult.digThroughFound")} className="m4PanelDig">
            <ul className="stack g8" data-still-open-subs="">
              {subs.map((sub) => (
                <li key={sub.id}>
                  <button type="button" className="pd-plain link" onClick={(event) => props.onSelect(`sub:${sub.id}`, viaKeyboard(event))} data-still-open-sub={sub.id}>
                    <span {...aiText(props.storyLocale)}>{cardLabel(sub.view.line)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </Section>
        )
      ) : !view.canDig ? null : own !== null ? (
        <section className="mp-sec m4PanelSection m4PanelDig" data-public-still-open-dig>
          <V4PublicDigBox path={own} catalog={catalog} locale={locale} />
        </section>
      ) : (
        <section className="mp-sec m4PanelSection m4PanelDig" data-public-still-open-dig>
          <p className="sm t2 m4PanelText" data-still-open-digs-path="">{before}<span {...aiText(props.storyLocale)}>{label}</span>{after}</p>
          <V4PublicDigBox path={view} catalog={catalog} locale={locale} />
        </section>
      )}
      {props.actions ? <V4PublicFlag publicRef={debate.public_ref} catalog={catalog} locale={props.locale} where={shortText(question.text, 120)} placement="foot" /> : null}
    </>
  );
}

/** An open point's panel: why it is open, the point itself when it is a checked one, and its dig (a card that was dug leads to its path). */
function OpenBody(props: PublicPanelProps & Readonly<{ question: V4OpenQuestion; path: V4Path | null; digAtFirst: boolean }>) {
  const { question, path, catalog, locale, debate } = props;
  if (question.stillOpen !== undefined) return <StillOpenBody {...props} />;
  const point = question.kind === "STILL_ARGUED" ? props.map.points.find((candidate) => `p:${candidate.id}` === question.id) ?? null : null;
  const card = publicCardView(question);
  const dug = card === null ? null : publicCardPathOf(debate, card.ref);
  const pointView = path === null ? null : publicPointView(question, { ref: path.positionRef ?? path.id, line: path.line });
  const box = card ?? pointView;
  // Somebody is digging this card: nothing to press here until their path is on the page. The reader's own dig shows in the box itself.
  const isHeld = useContext(HeldCardsContext).has(card?.ref ?? "");
  const started = usePublicDigsOnPage(debate.public_ref);
  const back = usePublicDigsTakenBack();
  const waits = useDigUndo();
  const heldByAnother = card !== null && isHeld && !started.some((dig) => !back.has(dig.childRunId) && digsHere(dig, card)) && waitingPublicDig(waits, debate.public_ref, card) === null;
  return (
    <>
      <Section title={t(catalog, "v4.panel.answerHere")}>
        <p className="m4PanelText">{t(catalog, whyOpenKey(question))}</p>
        {question.star ? <p className="sm b m4PanelText" data-public-star><span className="pd-star" aria-hidden="true">★</span> {t(catalog, "v4.map.starHint")}</p> : null}
      </Section>
      {point === null ? null : <PublicFound points={[point]} level={publicDebateLevel(debate)} catalog={catalog} locale={locale} oneCompany={debate.one_company === true} />}
      {dug !== null ? (
        <p className="sm t2" data-public-card-dug={dug}>
          {t(catalog, "v4.public.card.dug")}{" "}
          <button type="button" className="pd-plain link" onClick={(event) => props.onSelect(`path:${dug}`, viaKeyboard(event))} data-public-card-path>
            {t(catalog, "v4.public.card.toPath")}
          </button>
        </p>
      ) : props.actions && heldByAnother ? (
        <section className="mp-sec m4PanelSection m4PanelDig" data-public-open-held="">
          <CardHeld catalog={catalog} />
        </section>
      ) : props.actions && box !== null ? (
        <section className="mp-sec m4PanelSection m4PanelDig" data-public-open-dig>
          <V4PublicDigBox path={box} catalog={catalog} locale={locale} openAtFirst={props.digAtFirst} />
        </section>
      ) : box === null ? (
        // A still-argued point no path cites hangs under the question itself: a dig on a public page needs a path, so it says so here.
        <p className="sm t2 m4PanelText" data-public-point-no-dig>{t(catalog, "v4.public.panel.pointNeedsPath")}</p>
      ) : null}
      {props.actions ? <V4PublicFlag publicRef={debate.public_ref} catalog={catalog} locale={props.locale} where={shortText(question.text, 120)} placement="foot" /> : null}
    </>
  );
}

/** A path a dig found: whose dig it came from, its arguments word for word, its sources, the digs on it, its own dig, the dig's calls. */
function SubBody(props: PublicPanelProps & Readonly<{ sub: PublicSub; path: V4Path | null }>) {
  const { sub, catalog, locale, debate } = props;
  const makers = useDigMakers();
  const dig = (props.views.get(sub.parentId)?.digs ?? []).find((one) => one.ref === sub.digRef);
  return (
    <>
      <section className="mp-sec m4PanelSection" data-public-sub={sub.id}>
        <p className="sm mut" data-public-dig-from>{digFromWords(makers, sub.digRef, catalog)}</p>
        {sub.view.edited?.line === true ? <V4EditedByAuthor catalog={catalog} /> : null}
        {sub.view.result === undefined ? null : <V4DigGaveBack view={sub.view.result} catalog={catalog} lang={props.storyLocale} />}
        <V4PublicPathNote path={sub.view} catalog={catalog} locale={locale} actions={props.actions} depth={1} level={publicDebateLevel(debate)} />
      </section>
      {dig === undefined ? null : <V4PublicDigCalls calls={dig.calls} catalog={catalog} />}
      {props.actions ? <V4PublicFlag publicRef={debate.public_ref} catalog={catalog} locale={props.locale} where={shortText(cardLabel(sub.view.line), 120)} placement="foot" /> : null}
    </>
  );
}

/** The list of the question's cards where the page's read lets a signed-in reader link them; null anywhere else. */
function useLinkedList({ debate, map, actions: canPress }: PublicPanelProps, turn: number): LinkedCards | null {
  const actions = useLaneActions();
  const onCopy = usePrivateCopyLane() !== null;
  const digs = usePublicDigsOnPage(debate.public_ref);
  const cards = useMemo(() => severalCardsOf(rootPanelOpen(map, [])).map(({ card }) => card), [map]);
  // A dig its reader took back while it waited holds no card.
  const back = usePublicDigsTakenBack();
  const taken = useMemo(() => takenCards(debate, digs.filter((dig) => dig.digRef === null && !back.has(dig.childRunId)).flatMap((dig) => dig.cards ?? [dig.pathRef])), [debate, digs, back]);
  const freePlan = actions?.planTier !== "premium";
  return useLinkedCards({
    enabled: debate.cards_link === true && canPress && !onCopy && actions?.startSeveral !== undefined, publicRef: debate.public_ref, turn,
    readingLevel: publicDebateLevel(debate), freePlan, max: Math.min(LINKED_PUBLIC_CARDS_MAX, picksMax(freePlan ? "free" : "premium")), cards, taken,
    // The page is read again and shows which card it was; the list then says what to do.
    onRefused: (failure) => {
      const change = digPageChangeOf(failure, "PUBLIC");
      if (change !== null) void actions?.readAgain?.(change, document.querySelector("[data-several-cards]"));
    }
  });
}

export function V4PublicPanel(props: PublicPanelProps) {
  const { catalog, debate, selected, onSelect } = props;
  const resolved = resolve(props);
  // Kept here, above the open place's own body: the ticks stay while another place is read.
  const ticks = useCardTicks(debate.public_ref, useMemo(() => severalCardsOf(props.map.open).map(({ question }) => question.id), [props.map]));
  // Ticked by somebody who is no longer on the page.
  const turn = usePublicSessionTurn();
  const { clear } = ticks;
  useEffect(() => { if (turn > 0) clear(); }, [turn, clear]);
  const linked = useLinkedList(props, turn);
  const held = useMemo(() => new Set(debate.held_cards ?? []), [debate.held_cards]);
  const [digAt, setDigAt] = useState<V4Selection | null>(null);
  useEffect(() => {
    // Once: opened again later, the card's box starts closed as ever.
    if (digAt !== null && digAt !== selected) setDigAt(null);
  }, [digAt, selected]);
  const onDigOne = (card: string): void => {
    setDigAt(`open:${card}`);
    onSelect(`open:${card}`, false);
  };
  const root = { id: "root" as const, text: t(catalog, "v4.public.panel.question"), ai: false };
  const pathPart = (path: V4Path | null) => (path === null ? [] : [{ id: `path:${path.id}` as const, text: shortText(publicPathLabel(path, props.views.get(path.id), debate), 40),
    ai: !(props.views.get(path.id)?.ownWords.includes(props.views.get(path.id)?.title ?? "\u0000") ?? false) }]);
  let kind: string;
  let heading: Readonly<{ text: string; ai: boolean }>;
  let body: ReactNode;
  let parts: Readonly<{ id: V4Selection; text: string; ai: boolean }>[];
  if (resolved.kind === "path") {
    const view = props.views.get(resolved.path.id);
    const label = publicPathLabel(resolved.path, view, debate);
    kind = resolved.path.added === undefined ? t(catalog, "v4.panel.kind.path") : t(catalog, "v4.public.panel.added");
    heading = { text: label, ai: !(view?.title !== undefined && view.title !== null && view.ownWords.includes(view.title)) };
    body = <PathBody {...props} path={resolved.path} label={label} />;
    parts = [root, ...pathPart(resolved.path)];
  } else if (resolved.kind === "open") {
    kind = openKindWords(resolved.question, catalog);
    heading = { text: resolved.question.text, ai: true };
    body = <OpenBody {...props} question={resolved.question} path={resolved.path} digAtFirst={digAt === selected} />;
    parts = [root, ...pathPart(resolved.path), { id: `open:${resolved.question.id}`, text: shortText(resolved.question.text, 40), ai: true }];
  } else if (resolved.kind === "sub") {
    kind = t(catalog, "v4.public.panel.sub");
    heading = { text: resolved.sub.view.line, ai: true };
    body = <SubBody {...props} sub={resolved.sub} path={resolved.path} />;
    parts = [root, ...pathPart(resolved.path), { id: `sub:${resolved.sub.id}`, text: shortText(cardLabel(resolved.sub.view.line), 40), ai: true }];
  } else {
    kind = t(catalog, "v4.public.panel.question");
    // The question is the asker's own words, never marked as AI text.
    heading = { text: debate.question, ai: false };
    body = <RootBody {...props} ticks={ticks} linked={linked} onDigOne={onDigOne} />;
    parts = [root];
  }
  return (
    <HeldCardsContext value={held}>
    <div className={`mp-panel m4Panel m4Panel-${resolved.kind}`} data-public-panel={resolved.kind}>
      <div className="mp-pBody">
        <div className="stack g8">
          {props.onBackToMap === undefined ? null : (
            <p><button type="button" className="pd-plain link sm" onClick={props.onBackToMap} data-public-to-map><I.left />{t(catalog, "v4.public.panel.toMap")}</button></p>
          )}
          {resolved.kind === "root" ? null : <Crumbs parts={parts} onSelect={props.onSelect} catalog={catalog} />}
          <p className="sm mut m4Eyebrow">{kind}</p>
          {/* V 2026-12-10: a heading that is a whole answer shows its first sentence; the rest follows as paragraph teasers. */}
          <V4PanelHeading
            text={heading.text}
            cut={heading.ai && resolved.kind !== "root"}
            headingRef={props.headingRef}
            marks={heading.ai ? aiText(props.storyLocale) : { lang: props.storyLocale, dir: "auto" }}
          />
        </div>
        {/* Each place has its own body: its dig box starts closed, asks for its brief only when pressed there, and nothing typed for one place
            is carried to another. A dig started elsewhere settles in the site's note of waiting digs. */}
        <Fragment key={props.selected}>{body}</Fragment>
      </div>
    </div>
    </HeldCardsContext>
  );
}

/** What the paid-plan band counts: the calls of a debate that looked nothing up on the web (null: it did, or nothing to count). */
export function publicBandCalls(debate: PublicDebate, map: V4Map): ReturnType<typeof callsWithoutWeb> {
  return callsWithoutWeb(debate.calls, map.paths.flatMap((path) => path.points));
}
