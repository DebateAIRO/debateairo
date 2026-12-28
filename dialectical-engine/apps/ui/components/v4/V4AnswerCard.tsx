"use client";

import { Component, createRef, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { AnswerMainAnswer, OpenNowItem, OtherCompanyChecked } from "@debateai/contract";
import { formatDate, t, type MessageCatalog } from "@/lib/i18n/translate";
import { useViewerZone } from "@/lib/i18n/viewerZone";
import { teaserOf } from "@/lib/v4/answerTeasers";
import { OPEN_NOW_SHOWN } from "@/lib/v4/digResult";
import { cardLabel } from "@/lib/v4/mapLooks";
import { answerStateOf, companyLineKey, type AnswerCompanies, SAME_COMPANY_MARK_KEY } from "@/lib/v4/oneCompany";
import type { V4Map } from "@/lib/v4/types";
import { scrollerOf, V4AnswerSections, V4AnswerTeasers, V4ShortAnswer } from "./V4AnswerTeasers";
import { shortText } from "./V4MapTree";
import { V4TrustBar } from "./V4TrustBar";
import { wordsOfMap } from "@/lib/v4/trust";
import { I, ShadeKey } from "@/components/ui/kit";
import { Fold } from "@/components/ui/live";

/*
 * V4 screen review (owner picks of 3 Nov): the answer card.
 *   - map-d1 A: one full-width card across the top, when the person arrives and whenever "Your question" is open. Opening
 *     any other question, or a short window, folds it into one line ("Answer: …") that opens it again (on a phone it goes
 *     back to "Your question"). The panel of "Your question" then shows the evidence, not a second copy of the answer.
 *   - map-f2: only one answer is ever called current: the newest of the first answer and the answers rewritten after digs.
 *     The others are under one fold, "Earlier versions of the answer", with their dates; the fold appears only once an
 *     earlier version exists. The card always shows the debate's own main answer: a report never takes its place (the report
 *     is one button near the top of the page, and its own page).
 *   - map-f8: the "How sure" line, built from the findings' trust words, beside the four-shade bar.
 * The fold is one of the six approved moves (under half a second; instant under reduced motion, app/design/screens/12-map.css).
 * V 2026-12-09: the current answer's long paragraphs are teasers (V4AnswerTeasers): the first sentence shows, a press opens the
 * rest. That holds for the answer rewritten after a dig and for the long first answer when no short one was written; the earlier
 * versions in their fold are read whole. V 2026-12-28: the story's short answer is a teaser too, and "Read the whole answer" opens the
 * index and the page (V4AnswerSections) across the card's whole width.
 * Nothing here fetches or stores anything; no score, price or model reaches it.
 */

/** `moved`: what moved in the answer because of the dig the version was written for (one sentence, AI text); absent on an older version. */
type Version =
  | Readonly<{ kind: "FIRST"; key: string; at: string | null }>
  | Readonly<{ kind: "MAIN"; key: string; at: string; version: number; segments: readonly string[]; trigger: string; reservation: boolean; positionRef: string;
    moved?: string; other_company_checked?: true }>
  /** A public page's changed main answer: the page carries its newest text and when it changed, with no history and no reason. */
  | Readonly<{ kind: "UPDATE"; key: string; at: string; segments: readonly string[]; moved?: string; other_company_checked?: true }>;

/** A sign no AI text holds, so a sentence splits around the path's name and the name alone is marked as AI text. */
const SLOT = "\u2063\u2063";

const time = (at: string | null): number => (at === null ? Number.NEGATIVE_INFINITY : Date.parse(at));

/**
 * map-f2: every answer this debate has had, newest first. The first answer is always the oldest (a rewrite comes after it); the
 * rewritten answers go by their dates.
 */
export function answerVersions(input: Readonly<{
  mainAnswer: AnswerMainAnswer | null | undefined;
  answeredAt: string | null;
  /** A public page's changed main answer (absent or null: none). */
  update?: Readonly<{ at: string; segments: readonly string[]; moved?: string | undefined; other_company_checked?: true | undefined }> | null;
}>): readonly Version[] {
  const all: Version[] = [{ kind: "FIRST", key: "first", at: input.answeredAt }];
  const moved = (text: string | undefined) => (text === undefined || text.trim().length === 0 ? {} : { moved: text.trim() });
  const checkedElsewhere = (version: AnswerCompanies) => (version.other_company_checked === true ? { other_company_checked: true as const } : {});
  if (input.update !== undefined && input.update !== null) {
    all.push({ kind: "UPDATE", key: "update", at: input.update.at, segments: input.update.segments, ...moved(input.update.moved), ...checkedElsewhere(input.update) });
  }
  for (const version of input.mainAnswer?.history ?? []) {
    all.push({
      kind: "MAIN",
      key: `main:${version.version}`,
      at: version.updated_at,
      version: version.version,
      segments: version.segments.map((segment) => segment.text),
      trigger: version.trigger,
      reservation: version.with_reservation === true,
      positionRef: version.position_ref,
      ...moved(version.moved),
      ...checkedElsewhere(version)
    });
  }
  const [first, ...later] = all;
  return [...later.sort((a, b) => time(b.at) - time(a.at)), first!];
}

/**
 * Keeps what it holds at the same spot on the screen when `settled` turns true: the short answer is drawn above the text, and
 * the page scrolls by exactly what that pushed it down. Only text in (or above) the reader's view is held; the place is read just
 * before the page changes, which is what a class component's snapshot is for. It is not left to the browser's own scroll anchoring,
 * which does nothing while the page stands at its very top.
 */
class HoldPlace extends Component<Readonly<{ settled: boolean; hold: boolean; children: ReactNode }>> {
  private readonly box = createRef<HTMLDivElement>();

  override getSnapshotBeforeUpdate(before: Readonly<{ settled: boolean }>): number | null {
    if (!this.props.hold || before.settled || !this.props.settled || this.box.current === null) return null;
    const top = this.box.current.getBoundingClientRect().top;
    return top < window.innerHeight ? top : null;
  }

  override componentDidUpdate(_props: unknown, _state: unknown, top: number | null): void {
    if (top === null || this.box.current === null) return;
    const by = this.box.current.getBoundingClientRect().top - top;
    if (by !== 0) (scrollerOf(this.box.current) ?? window).scrollBy({ top: by, left: 0, behavior: "instant" });
  }

  override render(): ReactNode {
    return <div ref={this.box} className="mp-inl m4PanelFullAnswer">{this.props.children}</div>;
  }
}

/**
 * V4 screen review (3 Nov 2026), map-f21: the long answer while the short one is written. It keeps what it was given, so when the
 * short answer arrives (and the long one is no longer the fallback) a reader who opened it goes on reading in the same place; the
 * short answer fills the empty place above it. Shared by the answer card above the map (map-d1) and the panel of "Your question"
 * when the card is not shown.
 * UX review finding 30 (11 Dec 2026): the page says the answer is ready, so its first sentence shows at once and "Read the full
 * answer" goes on from it. When the short answer arrives, text the reader opened stays as it is, where it is on the screen;
 * when nothing was opened, the short answer takes the first sentence's place and the fold holds the whole answer.
 */
export function V4FullAnswerFold(props: Readonly<{ paragraphs: readonly string[]; catalog: MessageCatalog;
  /** The type classes of the first sentence, as the place sets its answer. */
  openingClass: string }>) {
  const text = props.paragraphs.join("\n\n");
  const writing = text !== "";
  const [held, setHeld] = useState(text);
  useEffect(() => {
    if (text !== "") setHeld(text);
  }, [text]);
  const [open, setOpen] = useState(false);
  // What the reader had open when the short answer came: it keeps its first sentence outside the fold until they close it.
  const [kept, setKept] = useState(false);
  const [wasWriting, setWasWriting] = useState(writing);
  if (wasWriting !== writing) {
    setWasWriting(writing);
    setKept(!writing && open);
  }
  const shown = writing ? text : held;
  if (shown === "") return null;
  const paragraphs = shown.split("\n\n");
  const apart = writing || kept;
  const cut = apart ? teaserOf(paragraphs[0]!) : null;
  const inside = !apart ? paragraphs : [...(cut === null ? [] : [cut.rest.join("").trim()]), ...paragraphs.slice(1)];
  // The design's inline fold (12-map.js .mp-inl): underlined words and a chevron that open the long answer.
  return (
    <HoldPlace settled={!writing} hold={open}>
      {apart ? <p className={props.openingClass} dir="auto" data-ai-generated="true" data-answer-opening="">{cut === null ? paragraphs[0] : cut.first}</p> : null}
      {inside.length === 0 ? null : (
        <Fold
          head={t(props.catalog, "v4.panel.readFullAnswer")}
          open={open}
          onToggle={(next) => {
            setOpen(next);
            if (!next) setKept(false);
          }}
        >
          <div className="mp-inB m4PanelFallback" data-ai-generated="true">
            {inside.map((paragraph, index) => <p key={index} className="t2 m4PanelText">{paragraph}</p>)}
          </div>
        </Fold>
      )}
    </HoldPlace>
  );
}

/** The first answer's words: the story's short answer, else the whole composed answer (DATA-2). */
function FirstAnswer(props: Readonly<{ map: V4Map; catalog: MessageCatalog; lead: boolean; canDigNow: boolean }>) {
  const { map, catalog } = props;
  const headline = map.headline?.trim() ?? "";
  const summary = map.summary?.trim() ?? "";
  const fallback = (map.fallbackText ?? "").split(/\n\s*\n/).map((paragraph) => paragraph.trim()).filter((paragraph) => paragraph.length > 0);
  const writing = map.storyState === "WRITING";
  const noStory = map.storyState === "NONE";
  // map-f16 + r2-11 (review F10, as in V4Panel): "You can dig or write your report now." only where a dig can start now;
  // elsewhere the approved line stops after "You don't need to wait."
  const missingKey = props.canDigNow ? (fallback.length > 0 ? "v4.panel.fallbackMissing" : "v4.panel.storyMissing") : "v4.panel.noShortAnswerNoDig";
  // Late, not lost (0242), as in V4Panel: each line that would say the short answer is being written or missing says it is late.
  const lateKey = map.storyLate === undefined ? null : map.storyLate === "RETRYING" ? "v4.story.lateRetrying" : "v4.story.lateWithTheTeam";
  const words = headline.length > 0 || summary.length > 0
    ? (
      <>
        <div data-ai-generated="true">
          {headline.length > 0 ? (props.lead ? <h2 className="mp-ansH m4AnswerHeadline">{headline}</h2> : <p className="b m4AnswerText">{headline}</p>) : null}
          {summary.length === 0 ? null : props.lead
            ? <V4ShortAnswer text={summary} className="lead t2 m4AnswerText" />
            : <p className="t2 m4AnswerText">{summary}</p>}
        </div>
        {map.reservation ? <p className="sm mut m4AnswerNote">{map.notChecked === true ? t(catalog, "v4.story.notChecked") : t(catalog, "v4.story.reservation")}</p> : null}
      </>
    )
    : fallback.length > 0 && writing
      // map-f21 / wait-f9 (the ready-digs track), finding 30: while the short answer is written, one line says the full answer is
      // ready; its first sentence and "Read the full answer" stand below, so nothing swaps under the reader's eyes.
      ? <p className="sm mut m4AnswerNote">{t(catalog, lateKey ?? "v4.panel.fallbackWriting")}</p>
      : fallback.length > 0
        ? (
          <>
            <div className="stack g12 m4AnswerFallback" data-ai-generated="true">
              {props.lead
                ? <V4AnswerTeasers paragraphs={fallback} className={() => "lead t2 m4AnswerText"} index />
                : fallback.map((paragraph, index) => <p key={index} className="t2 m4AnswerText">{paragraph}</p>)}
            </div>
            {noStory ? null : <p className="sm mut m4AnswerNote">{t(catalog, lateKey ?? missingKey)}</p>}
          </>
        )
        : noStory ? null : <p className="t2">{t(catalog, lateKey ?? (writing ? "v4.panel.storyWriting" : missingKey))}</p>;
  return (
    <>
      {words}
      <V4FullAnswerFold paragraphs={writing ? fallback : []} catalog={catalog} openingClass={props.lead ? "lead t2 m4AnswerText" : "t2 m4AnswerText"} />
    </>
  );
}

/** A path of the map by its position reference (the first copy of a repeated one), as the card names it: its short label; null when none. */
export function answerPathName(map: Pick<V4Map, "paths">, positionRef: string): string | null {
  const path = map.paths.find((candidate) => (candidate.positionRef ?? candidate.id) === positionRef);
  return path === undefined ? null : shortText(cardLabel(path.line), 60);
}

/** The most a short answer set in headline type may hold: a few sentences, a few lines. Anything longer stays in body type. */
export const HEADLINE_SENTENCES_MAX = 3;
export const HEADLINE_CHARS_MAX = 320;

/** Whether this text is short enough to stand as the answer's headline (the rule the owner's report headline follows). */
export function headlineFits(text: string): boolean {
  const clean = text.replace(/\s+/gu, " ").trim();
  if (clean.length === 0 || clean.length > HEADLINE_CHARS_MAX) return false;
  const sentences = clean.split(/(?<=[.!?…。！？])\s+/u).filter((one) => one.length > 0);
  return sentences.length <= HEADLINE_SENTENCES_MAX;
}

/** The AI marks and, when the page knows it, the debate's language on a piece of AI text. */
function aiMarks(lang: string | undefined): Readonly<{ "data-ai-generated": "true"; lang?: string; dir?: "auto" }> {
  return lang === undefined ? { "data-ai-generated": "true" } : { "data-ai-generated": "true", lang, dir: "auto" };
}

/**
 * A rewritten answer's paragraphs: on top, the first stands in headline type when it is a short answer (a few sentences); anything longer
 * is never set as the headline, and every paragraph is in body type. The card keeps one heading either way.
 */
function Segments(props: Readonly<{ segments: readonly string[]; lead: boolean; lang?: string | undefined; heading: string; update?: boolean }>) {
  const paragraphs = props.segments.flatMap((segment) => segment.split(/\n\s*\n/u).map((one) => one.trim()).filter((one) => one.length > 0));
  // The headline is the first segment whole, when it is short: a first segment of several paragraphs is never cut into a headline.
  const first = props.segments[0]?.trim() ?? "";
  const headline = props.lead && paragraphs.length > 0 && first === paragraphs[0] && headlineFits(first);
  return (
    <div className="stack g12" {...aiMarks(props.lang)} {...(props.update === true ? { "data-answer-update": "" } : {})}>
      {props.lead && !headline ? <h2 className="sr">{props.heading}</h2> : null}
      {headline ? <h2 className="mp-ansH m4AnswerHeadline" dir="auto">{paragraphs[0]}</h2> : null}
      {props.lead
        // The current answer: its long paragraphs as teasers. With no headline the first paragraph keeps the answer's own ink.
        ? <V4AnswerTeasers paragraphs={headline ? paragraphs.slice(1) : paragraphs} className={(index) => (index === 0 && !headline ? "lead m4AnswerText" : "lead t2 m4AnswerText")} index />
        : paragraphs.map((paragraph, index) => <p key={index} className="t2 m4AnswerText" dir="auto">{paragraph}</p>)}
    </div>
  );
}

/** One line that names the answer when folded: its first words. */
function foldedWords(version: Version, map: V4Map): string {
  if (version.kind !== "FIRST") return version.segments[0] ?? "";
  const headline = map.headline?.trim() ?? "";
  if (headline.length > 0) return headline;
  return (map.fallbackText ?? "").trim();
}

type VersionProps = Readonly<{ version: Version; map: V4Map; catalog: MessageCatalog; locale: string; lead: boolean;
  pathName: (positionRef: string) => string | null; canDigNow: boolean;
  /** The first answer's words as the page draws them (a public page's floor answer and notes); absent: the map's. */
  firstWords?: ((lead: boolean) => ReactNode) | undefined;
  /** The debate's language, put on the AI text the card draws (a public page knows it); absent: none. */
  lang?: string | undefined }>;

/** A version's words: the answer itself. */
function VersionWords(props: VersionProps) {
  const { version, catalog } = props;
  if (version.kind === "FIRST") {
    return props.firstWords === undefined
      ? <FirstAnswer map={props.map} catalog={catalog} lead={props.lead} canDigNow={props.canDigNow} />
      : <>{props.firstWords(props.lead)}</>;
  }
  return <Segments segments={version.segments} lead={props.lead} lang={props.lang} heading={t(catalog, "v4.mainAnswer.title")} update={version.kind === "UPDATE"} />;
}

/** A rewritten version's notes: why and when it was updated, and its reservation (the design puts them beside the bar). */
function VersionNotes(props: VersionProps) {
  const { version, catalog } = props;
  const zone = useViewerZone();
  if (version.kind === "UPDATE") {
    return <p className="sm mut m4AnswerNote" data-answer-updated="">{t(catalog, "v4.public.mainUpdated", { date: formatDate(props.locale, version.at, { dateStyle: "long", timeZone: zone }) })}</p>;
  }
  if (version.kind !== "MAIN") return null;
  const name = props.pathName(version.positionRef);
  // The owner's answers of 5 Nov (question 4 A): the long form with the year, through the shared date helper.
  const date = formatDate(props.locale, version.at, { dateStyle: "long", timeZone: zone });
  // "Updated on 3 November 2026 because a dig changed “Whole-system costs”": the path's name is AI text, the rest the site's.
  const [before = "", after = ""] = t(catalog, `v4.answerCard.updated.${version.trigger}`, { date, path: SLOT }).split(SLOT);
  return (
    <>
      {name === null ? (
        <p className="sm mut m4AnswerNote">
          {t(catalog, `v4.mainAnswer.trigger.${version.trigger}`)} {t(catalog, "v4.mainAnswer.updated", { date })}
        </p>
      ) : (
        <p className="sm mut m4AnswerNote">{before}<span data-ai-generated="true">{name}</span>{after}</p>
      )}
      {version.reservation ? <p className="sm mut m4AnswerNote">{t(catalog, "v4.mainAnswer.reservation")}</p> : null}
    </>
  );
}

/**
 * What moved in the answer because of the dig a version was written for: under the current answer "What changed after the latest dig:",
 * under an earlier one "What changed after that dig:". Nothing for a version that does not say it (the first answer, an older version).
 */
function VersionMoved(props: Readonly<{ version: Version; current: boolean; catalog: MessageCatalog; lang?: string | undefined }>) {
  const { version } = props;
  if (version.kind === "FIRST" || version.moved === undefined) return null;
  return (
    <p className="sm m4AnswerMoved" data-answer-moved={props.current ? "current" : "earlier"}>
      <span className="mut">{t(props.catalog, props.current ? "v4.answerCard.moved" : "v4.answerCard.movedThen")}</span>{" "}
      <span {...aiMarks(props.lang)}>{version.moved}</span>
    </p>
  );
}

function VersionBody(props: VersionProps) {
  return <><VersionWords {...props} /><VersionMoved version={props.version} current={false} catalog={props.catalog} lang={props.lang} /><VersionNotes {...props} /></>;
}

/**
 * Where one item of "What would change it now" is, as the page works it out: what opens it on the map (null: nothing the page can open,
 * so it is plain words), and for a narrower point the name of the path it hangs under (null: not one the page can name).
 */
export type OpenNowPlace = Readonly<{ open: (() => void) | null; pathName: string | null }>;

/**
 * "What would change it now", as the read gives it: at most OPEN_NOW_SHOWN items, each a link that opens its place on the map when the page
 * has one, else plain words, then "and N more", which opens the map. An empty list says that nothing open is left that would change it.
 * Items are AI text; the path's name is the AI's too, the words around it the site's, and it sits beside the link, not in it.
 */
function OpenNowList(props: Readonly<{ items: readonly OpenNowItem[]; catalog: MessageCatalog; lang?: string | undefined;
  placeOf: (item: OpenNowItem) => OpenNowPlace; onOpenMap?: (() => void) | undefined }>) {
  const { items, catalog } = props;
  const shown = items.slice(0, OPEN_NOW_SHOWN);
  const rest = items.length - shown.length;
  const [before = "", after = ""] = t(catalog, "v4.answerCard.openNowUnder", { path: SLOT }).split(SLOT);
  if (items.length === 0) return <p data-open-now-none="">{t(catalog, "v4.answerCard.openNowNone")}</p>;
  return (
    <ul className="stack g4">
      {shown.map((item, at) => {
        const place = props.placeOf(item);
        const words = <span {...aiMarks(props.lang)}>{item.text}</span>;
        return (
          <li key={at} data-open-now={item.kind}>
            {place.open === null ? words : (
              <button type="button" className="link m4AnswerOpenNowLink" onClick={place.open}>{words}</button>
            )}
            {place.pathName === null ? null : <span className="sm mut"> {before}<span {...aiMarks(props.lang)}>{place.pathName}</span>{after}</span>}
          </li>
        );
      })}
      {rest <= 0 ? null : (
        <li data-open-now-more="">
          {props.onOpenMap === undefined
            ? <span className="mut">{t(catalog, "v4.answerCard.openNowMore", { count: rest })}</span>
            : <button type="button" className="link m4AnswerOpenNowLink" onClick={props.onOpenMap}>{t(catalog, "v4.answerCard.openNowMore", { count: rest })}</button>}
        </li>
      )}
    </ul>
  );
}

function versionTitle(version: Version, catalog: MessageCatalog, locale: string, zone: "UTC" | undefined): string {
  // Question 4 A (5 Nov): "Version 2, 3 November 2026" and "The first answer, 28 October 2026".
  const date = version.at === null ? null : formatDate(locale, version.at, { dateStyle: "long", timeZone: zone });
  if (version.kind === "MAIN") return t(catalog, "v4.mainAnswer.version", { version: version.version, date: date ?? "" });
  if (version.kind === "UPDATE") return t(catalog, "v4.public.mainUpdated", { date: date ?? "" });
  return date === null ? t(catalog, "v4.answerCard.first") : t(catalog, "v4.answerCard.firstOn", { date });
}

/** The earlier answers' fold: each with its date and its words. */
function EarlierVersions(props: Omit<VersionProps, "version" | "lead"> & Readonly<{ earlier: readonly Version[] }>) {
  const { earlier, ...version } = props;
  const zone = useViewerZone();
  if (earlier.length === 0) return null;
  return (
    <div className="mp-inl sm m4AnswerMore m4AnswerEarlier">
      <Fold head={t(props.catalog, "v4.mainAnswer.earlier")}>
        <div className="mp-inB">
          {earlier.map((one) => (
            <article key={one.key} className="stack g8 m4AnswerVersion">
              <h3 className="b m4AnswerSectionTitle">{versionTitle(one, props.catalog, props.locale, zone)}</h3>
              <VersionBody {...version} version={one} lead={false} />
            </article>
          ))}
        </div>
      </Fold>
    </div>
  );
}

/**
 * Where the answer is the thing the person asked for (V4EndGame.tsx draws it, so there is no answer card): what stands under it of the
 * answer's versions. What the latest dig moved, the answer being written again, why and when it was updated, the earlier answers (the
 * first one in its own words, `firstText`), and the page's own lines. Nothing when there is none of it.
 * `update`: a public page's changed main answer (it keeps no history); its words are the thing's own, so only its notes stand here.
 * `firstMore`: what the page keeps with the first answer (a public page: its paths as they first read).
 */
export function V4AnswerHistory(props: Readonly<{ map: V4Map; mainAnswer: AnswerMainAnswer | null | undefined; answeredAt: string | null;
  update?: Readonly<{ at: string; segments: readonly string[]; moved?: string | undefined; other_company_checked?: true | undefined }> | null; firstMore?: ReactNode;
  firstText: string | null; lang?: string | undefined; catalog: MessageCatalog; locale: string; children?: ReactNode }>) {
  const { map, catalog, locale, lang } = props;
  const versions = answerVersions({ mainAnswer: props.mainAnswer, answeredAt: props.answeredAt, update: props.update ?? null });
  const current = versions[0]!;
  const writing = props.mainAnswer?.writing === true;
  const own = props.children !== undefined && props.children !== null && props.children !== false;
  if (current.kind === "FIRST" && !writing && !own) return null;
  const pathName = (positionRef: string): string | null => answerPathName(map, positionRef);
  const shared = { map, catalog, locale, pathName, canDigNow: false, lang,
    firstWords: () => <><Segments segments={props.firstText === null ? [] : [props.firstText]} lead={false} lang={lang} heading="" />{props.firstMore}</> };
  return (
    <div className="stack g8 m4EndGameHistory" data-end-game-history="">
      <VersionMoved version={current} current catalog={catalog} lang={lang} />
      {writing ? <p className="sm mut m4AnswerNote" role="status">{t(catalog, "v4.mainAnswer.writing")}</p> : null}
      {props.children}
      <VersionNotes {...shared} version={current} lead />
      <EarlierVersions {...shared} earlier={versions.slice(1)} />
    </div>
  );
}

export function V4AnswerCard(props: Readonly<{
  map: V4Map;
  mainAnswer: AnswerMainAnswer | null | undefined;
  /** When the first answer was served (the answer's `as_of`), for its date among the earlier versions. */
  answeredAt: string | null;
  /** map-d1: another question is open, or the window is short. */
  folded: boolean;
  /** The folded line was pressed: unfold here (desktop) or go back to "Your question" (phone). */
  onUnfold: () => void;
  /** Folds an unfolded card again where it may fold (a short window); absent: no fold button. */
  onFold?: () => void;
  catalog: MessageCatalog;
  locale: string;
  /**
   * Review F10 (map-f16 + r2-11): false where no dig can start now (the deepest level, or new questions and digs waiting
   * for the quota's reset), so a missing short answer's line stops after "You don't need to wait.". Absent: true.
   */
  canDigNow?: boolean;
  /** Extra lines under the answer (the dig's own page says what it looked into). */
  children?: ReactNode;
  /**
   * A public page's own reads, where they differ from the owner's: its changed main answer (`update`, with no history), the first answer's
   * words as it draws them (`firstWords`: the floor answer, the reviewer's note), and how sure as it says it (`sure`: the debate's own word
   * and the storyteller's sentence, in place of the bar's sentence). Absent: the owner's map's.
   */
  update?: Readonly<{ at: string; segments: readonly string[]; moved?: string | undefined; other_company_checked?: true | undefined }> | null;
  firstWords?: (lead: boolean) => ReactNode;
  sure?: ReactNode;
  /** The debate's language, on the AI text the card draws (absent: none, as on the owner's map). */
  lang?: string;
  /**
   * Only AIs from one company took part (the run read's or the public read's `one_company`): beside how sure the answer is, the line that
   * one company's AIs wrote and checked it, so it is read with more care. Absent or false: no line.
   */
  oneCompany?: boolean;
  /**
   * With `oneCompany`: what AIs of another company checked in the debate (the same read's `other_company_checked`). The line then says that one
   * of them checked the answer, when it did and the card shows that first answer: a version a dig wrote was checked by its writers' company.
   */
  otherChecked?: OtherCompanyChecked | undefined;
  /**
   * What would change the answer now, as the read gives it (its `open_now`): then the card says "now" and lists them, or, empty, that nothing
   * open is left that would change it. Absent: the first answer's own line, said without "now".
   */
  openNow?: readonly OpenNowItem[] | null;
  /** Where each item is on the page's map (its link and its path's name); absent: plain lines, each point naming its path when the map has it. */
  openNowPlace?: (item: OpenNowItem) => OpenNowPlace;
  /** "and N more": opens the map; absent: plain words. */
  onOpenMap?: () => void;
  /**
   * What the card is called, where it is not a debate's answer: a dig that keeps a page of its own (lib/v4/digApart.ts) names it "What
   * this dig found", in its eyebrow, its region and its folded line. Absent: the answer's own words, as before.
   */
  label?: string;
  /**
   * The question asked for a thing on a subject that could harm, and this answer is its plain text (the answer's `advice_line`): the
   * warning line stands above its paragraphs, the same words as on the thing's own card. Absent or false: no line.
   */
  adviceLine?: boolean;
}>) {
  const { map, catalog, locale } = props;
  const canDigNow = props.canDigNow !== false;
  const bodyId = useId();
  // dig-f7 / map-d1: the control pressed hides itself (the folded line) or goes inert (Fold): focus moves on to the
  // card's eyebrow after unfolding, and back to the folded line after folding, never to the page's top. Only a press of
  // the card's own controls moves focus: a fold the page makes by itself (another question opened) leaves focus alone.
  const lineRef = useRef<HTMLButtonElement | null>(null);
  const eyebrowRef = useRef<HTMLParagraphElement | null>(null);
  const focusAfter = useRef<"line" | "eyebrow" | null>(null);
  useEffect(() => {
    const to = focusAfter.current;
    // Once the change the press asked for is drawn.
    if (to === null || (to === "line") !== props.folded) return;
    focusAfter.current = null;
    (to === "line" ? lineRef.current : eyebrowRef.current)?.focus();
  }, [props.folded]);
  // Keyboard audit 2026-11-12 (V4B-F9): a fold the page makes (Back, a question opened elsewhere) with focus in the body,
  // which turns inert, moves focus to the folded line instead of dropping it to the page. Read as the render begins.
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const focusInBody = typeof document !== "undefined" && (bodyRef.current?.contains(document.activeElement) ?? false);
  useLayoutEffect(() => {
    if (props.folded && focusInBody) lineRef.current?.focus({ preventScroll: true });
  }, [props.folded, focusInBody]);
  const versions = answerVersions({ mainAnswer: props.mainAnswer, answeredAt: props.answeredAt, update: props.update ?? null });
  const current = versions[0]!;
  const earlier = versions.slice(1);
  const pathName = (positionRef: string): string | null => answerPathName(map, positionRef);
  const label = props.label ?? t(catalog, "v4.panel.answerRoot");
  const lineWords = shortText(foldedWords(current, map), 90);
  const showWhole = current.kind === "FIRST" && map.sections.length > 0;
  // The redesign (12-map.js answer): the answer first, on the dark slab in a tray. On the left what is said (the label, the
  // headline, the short answer, "Read the whole answer"); on the right how sure it is (the sentence, the bar, what the
  // shades mean), when and why it was updated, and the earlier versions. map-d1: folded, it is one line on the slab.
  const fold = (words: string, body: ReactNode, className: string) => (
    <div className={`mp-inl ${className}`}>
      <Fold head={words}>{body}</Fold>
    </div>
  );
  return (
    <section
      className={`tray mp-answer m4AnswerCard${props.folded ? " mp-folded m4AnswerCardFolded" : ""}`}
      aria-label={props.label ?? t(catalog, "v4.answerCard.region")}
      {...(props.label === undefined ? {} : { "data-answer-label": "" })}
    >
      <button
        ref={lineRef}
        type="button"
        className="slab mp-ansLine m4AnswerFoldLine"
        aria-expanded={!props.folded}
        aria-controls={bodyId}
        hidden={!props.folded}
        onClick={() => {
          focusAfter.current = "eyebrow";
          props.onUnfold();
        }}
      >
        <span className="sm mut m4AnswerFoldLabel">{props.label ?? t(catalog, "v4.answerCard.folded")}</span>{" "}
        <span className="mp-ansLineWords m4AnswerFoldWords" data-ai-generated={lineWords.length > 0 ? "true" : undefined}>{lineWords}</span>
        <I.chev />
      </button>
      <div ref={bodyRef} className="mp-ansBody m4AnswerFold" id={bodyId} inert={props.folded} aria-hidden={props.folded ? "true" : undefined}>
        <div className="slab mp-ans m4AnswerInner">
          <div className="mp-ansL">
            <div className="row between g8 m4AnswerHead">
              <p ref={eyebrowRef} className="sm row g8 m4Eyebrow" tabIndex={-1}>
                <span className="aiBadge" aria-hidden="true">AI</span><span className="mut">{label}</span>
              </p>
              {props.onFold !== undefined ? (
                <button type="button" className="link sm m4AnswerFoldBtn" aria-expanded="true" aria-controls={bodyId} onClick={() => {
                  focusAfter.current = "line";
                  props.onFold?.();
                }}>
                  {t(catalog, "v4.answerCard.fold")}
                </button>
              ) : null}
            </div>
            {props.adviceLine === true ? <p className="m4ResultWarn" data-advice-line="">{t(catalog, "v4.result.notAdvice")}</p> : null}
            {map.answerUnchecked === true ? <p className="sm t2 m4AnswerNote" data-answer-unchecked="">{t(catalog, "v4.answer.uncheckedByAny")}</p> : null}
            <VersionWords version={current} map={map} catalog={catalog} locale={locale} lead pathName={pathName} canDigNow={canDigNow} firstWords={props.firstWords}
              lang={props.lang} />
            {/* V 2026-12-18: what stands after the answer's words, and on the right how sure, what would change the answer and the
                notes, each in a box of its own. The boxes do nothing to the two columns (their parts are the columns' rows); where the
                paragraphs are an index and a page, which takes the card's whole width, the stylesheet places them: how sure beside the
                headline, the others in one strip under the index. */}
            <div className="mp-ansAfter">
            <VersionMoved version={current} current catalog={catalog} lang={props.lang} />
            {props.mainAnswer?.writing === true ? <p className="sm mut m4AnswerNote" role="status">{t(catalog, "v4.mainAnswer.writing")}</p> : null}
            </div>
          </div>
          {/* V 2026-12-28: between the two columns in the page's order, and under both on a wide window, so opening it moves nothing above it. */}
          {showWhole ? (
            <div className="mp-ansWhole">
              {fold(t(catalog, "v4.answerCard.readWhole"), (
                <div className="mp-inB m4AnswerMoreBody" {...aiMarks(props.lang)}><V4AnswerSections sections={map.sections} className="t2 m4AnswerText" /></div>
              ), "m4AnswerMore")}
            </div>
          ) : null}
          <div className="mp-ansR">
            <div className="mp-ansSure">
            {props.sure !== undefined ? props.sure : (
              <>
                <div className="m4AnswerSure">
                  <V4TrustBar counts={map.counts} unchecked={map.unchecked} sameCompanyAgreed={map.sameCompanyAgreed} catalog={catalog} size="large" showCounts answerWord={map.mainTrust ?? null}
                    {...(map.oneCompany === true ? { oneCompany: true } : {})} {...(map.answerOneCompany === true ? { answerOneCompany: true } : {})} />
                </div>
                <ShadeKey
                  sure={t(catalog, "v4.trust.SURE")}
                  cased={t(catalog, "v4.trust.SURE_FOR_CASE")}
                  argued={t(catalog, "v4.trust.STILL_ARGUED")}
                  fell={t(catalog, "v4.trust.DIDNT_HOLD")}
                  {...((map.sameCompanyAgreed ?? 0) > 0 ? { same: t(catalog, SAME_COMPANY_MARK_KEY) } : {})}
                  // A one-company debate: only the shades its map shows (never "Sure" nor "Sure, for the case named").
                  {...(map.oneCompany === true ? { only: wordsOfMap(map) } : {})}
                />
              </>
            )}
            {/* The debate is one company's, or its main answer as it stands is (a one-company dig rewrote it): the note beside its word.
                (the one-company line is about how sure the answer is: it stays with the bar, in its box) */}
            {map.answerUnchecked !== true && (props.oneCompany === true || map.answerOneCompany === true)
              ? <p className="sm t2 m4AnswerNote" data-one-company-trust="">{t(catalog,
                companyLineKey(answerStateOf(current.kind === "FIRST" ? null : current, props.otherChecked), "ANSWER")!)}</p> : null}
            </div>
            <div className="mp-ansChange">
            {/* What would change the answer: "now" whenever the read says what would change it now (its open_now, even empty: then that
                nothing open is left); else the first answer's own line (the story's), said without "now". An empty list on an answer with no
                line of its own (the story is not written, or never will be) says nothing: what would change it is not known there. */}
            {props.openNow !== undefined && props.openNow !== null ? props.openNow.length === 0 && map.wouldChange === null ? null : (
              <div className="sm m4AnswerWouldChange" data-answer-would-change="now">
                <p className="mut">{t(catalog, "v4.answerCard.wouldChange")}</p>
                <OpenNowList items={props.openNow} catalog={catalog} lang={props.lang} onOpenMap={props.onOpenMap}
                  placeOf={props.openNowPlace ?? ((item) => ({ open: null, pathName: item.kind === "STILL_OPEN" ? pathName(item.under) : null }))} />
              </div>
            ) : (map.wouldChange?.trim() ?? "").length > 0 ? (
              <p className="sm m4AnswerWouldChange" data-answer-would-change="first">
                <span className="mut">{t(catalog, "v4.answerCard.wouldChangeFirst")}</span>{" "}
                <span {...aiMarks(props.lang)}>{map.wouldChange!.trim()}</span>
              </p>
            ) : null}
            </div>
            <div className="mp-ansNotes">
            {props.children}
            <VersionNotes version={current} map={map} catalog={catalog} locale={locale} lead pathName={pathName} canDigNow={canDigNow} />
            <EarlierVersions earlier={earlier} map={map} catalog={catalog} locale={locale} pathName={pathName} canDigNow={canDigNow}
              firstWords={props.firstWords} lang={props.lang} />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
