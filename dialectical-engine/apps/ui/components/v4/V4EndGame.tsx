"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { EndGame } from "@debateai/contract";
import { debateLanguageDirection } from "@/lib/i18n/debateLanguages";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { endGameShownAtFirst, resultLeadOf, type V4EndGame, type V4EndGameLine } from "@/lib/v4/endGameModel";
import { companyLineKey } from "@/lib/v4/oneCompany";
import type { V4Decides } from "@/lib/v4/types";
import { textLangOf } from "@/components/debateTextLang";
import { I } from "@/components/ui/kit";

/*
 * The end game (design 2026-12-22, parts 5, 9 and 10): when a person asked for a thing, that thing is the answer, on the debate page, the
 * public page and both report pages. V4EndGameCard draws it in the answer's place: what was asked for, then the card with (in order) the
 * warning on a question that could harm, the line on one no AI could check (then nothing in the card says how sure it is) or only the same
 * company's, the badge, the title, what it builds on (or the own-knowledge line), its headings and lines,
 * "Show all", how sure it is, the team's line on one they corrected, the note on amounts no path argued, and "Updated after your dig" (the
 * reader's own debate only). V4EndGameDetails draws what stands under it: what could still change it, why this version, what was set aside.
 * One the team corrected is its plain lines and "Corrected by our team": no title (on the public page a heading for screen readers only), no mark, no fold.
 *
 * Marks ("still open: or 200 g", "not argued in this debate") come from the structure alone (lib/v4/endGameModel.ts), never from a text.
 * Every label is the site's, in the page's own direction and never marked as AI text; every title, heading, line and item is the AIs',
 * marked with the debate's language. A line's direction comes from that language, not from its first letter: a Hebrew line that starts
 * with "500 g" still reads right to left, its leading number one left-to-right piece. Code, never the AIs' dots, makes the amount column.
 *
 * Longer than fifteen headings and lines (and by more than a few) it shows the first fifteen and "Show all", which opens the rest for
 * good and hands focus to the first line it showed; a report shows it whole. On a phone away from the question's own screen the debate
 * page's card folds to its title; the other pages never fold it. Nothing here fetches or stores anything; classes are in 12-map.css.
 */

/** A sign no AI text holds, so a site's sentence splits around the AI text inside it. */
const SLOT = "\u2063\u2063";

type Dir = "rtl" | "ltr" | "auto";

/**
 * The direction the site gives a language everywhere (debateLanguageDirection, by its primary subtag: "ps-AF" is Pashto); the words' own
 * only when no language is known. "und" (it could not be told) is left to right, as any language the site knows no other direction for.
 */
export function dirOf(lang: string | undefined): Dir {
  const primary = lang?.trim().split(/[-_]/u)[0]?.toLowerCase() ?? "";
  if (primary.length === 0) return "auto";
  return debateLanguageDirection(primary);
}

export type Marks = Readonly<{ "data-ai-generated": "true"; lang?: string; dir: Dir }>;

/** The AI marks of a text that stands alone: its language, when the page knows it, and its direction. */
export function marksOf(lang: string | undefined): Marks {
  const known = lang?.trim() ?? "";
  return known.length === 0 ? { "data-ai-generated": "true", dir: dirOf(undefined) } : { "data-ai-generated": "true", lang: known, dir: dirOf(known) };
}

/** "Builds on: A home panettone and bakers.example": each page a link when it has an address, joined as the page's language joins a list. */
export function BuildsOn(props: Readonly<{ pages: readonly Readonly<{ label: string; link: string | null }>[]; catalog: MessageCatalog; locale: string }>) {
  const [before = "", after = ""] = t(props.catalog, "v4.result.buildsOn", { pages: SLOT }).split(SLOT);
  const page = (index: number): ReactNode => {
    const one = props.pages[index]!;
    return one.link === null
      ? <span key={index} className="m4ResultSource">{one.label}</span>
      : <a key={index} className="link m4Link m4ResultSource" href={one.link} target="_blank" rel="noopener noreferrer nofollow">{one.label}</a>;
  };
  let list: ReactNode[];
  try {
    let next = 0;
    list = new Intl.ListFormat(props.locale, { style: "long", type: "conjunction" })
      .formatToParts(props.pages.map((one) => one.label))
      .map((part, index) => (part.type === "element" ? page(next++) : <span key={`l${index}`}>{part.value}</span>));
  } catch {
    list = props.pages.flatMap((_, index) => (index === 0 ? [page(index)] : [<span key={`l${index}`}>, </span>, page(index)]));
  }
  return <p className="sm mut m4ResultBasis">{before}{list}{after}</p>;
}

/** The mark at the end of a line that is not settled, in the site's words; the other option inside it is the debate's text. */
function LineMark(props: Readonly<{ line: V4EndGameLine; marks: Marks; siteDir: Dir; catalog: MessageCatalog }>) {
  const { line, catalog } = props;
  if (line.state === "SETTLED") return null;
  const [before = "", after = ""] = line.state === "STILL_OPEN" && line.other !== null
    ? t(catalog, "v4.endGame.stillOpenOr", { other: SLOT }).split(SLOT)
    : [t(catalog, line.state === "STILL_OPEN" ? "v4.endGame.stillOpen" : "v4.endGame.notArgued")];
  return (
    <>
      {" "}
      <span className="sm m4EndGameMark" dir={props.siteDir} data-end-game-mark="">
        {before}{line.state === "STILL_OPEN" && line.other !== null ? <span {...props.marks}>{line.other}</span> : null}{after}
      </span>
    </>
  );
}

/** One line: a name and its amount in two cells, or a plain line; then the "*" of an amount no path argued, then its mark. */
function Line(props: Readonly<{ line: V4EndGameLine; marks: Marks; siteDir: Dir; noteId: string; catalog: MessageCatalog;
  focusRef: ((element: HTMLElement | null) => void) | null }>) {
  const { line, marks } = props;
  // The line holds the direction, so the site's mark can stand in it unmarked; its AI text carries the language.
  const { dir, ...ai } = marks;
  const star = line.unargued ? <span className="m4ResultMark" aria-hidden="true">*</span> : null;
  const held = {
    "data-end-game-row": "", dir, ...(line.unargued ? { "aria-describedby": props.noteId } : {}),
    ...(props.focusRef === null ? {} : { ref: props.focusRef, tabIndex: -1 })
  };
  const wide = dir !== "ltr";
  const mark = <LineMark line={line} marks={marks} siteDir={props.siteDir} catalog={props.catalog} />;
  if (line.row === null) {
    const lead = resultLeadOf(line.text, wide);
    return (
      <li className="m4ResultLine m4ResultWrap" {...held}>
        <span {...ai}>{lead === null ? line.text : <><bdi dir="ltr">{lead.amount}</bdi>{lead.rest}</>}</span>{star}{mark}
      </li>
    );
  }
  // Outside a left-to-right block only the amount's leading number is a left-to-right piece; the unit or words after it follow the block.
  const lead = wide ? resultLeadOf(line.row.amount, true) : null;
  return (
    <li className="m4ResultLine m4ResultRow m4ResultWrap" {...held}>
      <span className="m4ResultName m4ResultWrap" {...ai}>{line.row.name}</span>{" "}
      {lead === null || lead.rest.length === 0
        ? <bdi className="m4ResultAmount m4ResultWrap" {...ai} dir="ltr">{line.row.amount}</bdi>
        : <span className="m4ResultAmount m4ResultWrap" {...ai}><bdi dir="ltr">{lead.amount}</bdi>{lead.rest}</span>}
      {star}{mark}
    </li>
  );
}

export function V4EndGameCard(props: Readonly<{
  game: V4EndGame;
  catalog: MessageCatalog;
  locale: string;
  /** How sure the answer is, as the page says it (its bar, its words and its one-company note). Never drawn on one no AI could check. */
  howSure: ReactNode;
  /** A phone away from the question's own screen: the card is its title, a button that opens it in place. */
  folded: boolean;
  updatedAfterDig: boolean;
  /** Only the same company's AIs checked it: said over the thing, whose settled lines carry no mark. Not said beside `unchecked`, nor over our team's words. */
  sameCompanyOnly?: boolean;
  /** A report: every line, no "Show all", and no heading of its own on one the team corrected. Absent: the first lines and the button. */
  whole?: boolean;
}>): ReactNode {
  const { game, catalog } = props;
  // One the team corrected has no title to fold to: it is always open, whatever the page asks.
  const folded = props.folded && game.corrected === null;
  const titleId = useId();
  const bodyId = useId();
  const linesId = useId();
  const noteId = useId();
  const correctedId = useId();
  const [opened, setOpened] = useState(false);
  // Folded again (a path opened on a phone once more), the card starts closed.
  useEffect(() => {
    if (folded) setOpened(false);
  }, [folded]);
  const [all, setAll] = useState(false);
  const firstNew = useRef<HTMLElement | null>(null);
  const pressed = useRef(false);
  // "Show all" goes when pressed: focus moves on to the first line it showed, never to the page's top.
  useEffect(() => {
    if (!all || !pressed.current) return;
    pressed.current = false;
    firstNew.current?.focus();
  }, [all]);

  const marks = marksOf(game.lang);
  const siteDir = dirOf(props.locale);
  const cardDir = marks.dir === "auto" ? undefined : marks.dir;
  const shown = !folded || opened;
  const atFirst = endGameShownAtFirst(game.lineCount);
  const limit = all || props.whole === true || game.corrected !== null ? game.lineCount : atFirst;
  const [askedBefore = "", askedAfter = ""] = t(catalog, "v4.endGame.askedFor", { what: SLOT }).split(SLOT);
  // What was asked for is the person's own choice, not AI text: it keeps its language, with no AI mark.
  const { "data-ai-generated": _ai, ...theirs } = marks;
  const title = game.title === null ? null : <span {...marks}>{game.title}</span>;
  // The card is named by its title; one the team corrected has none, so the team's line names it where it is drawn.
  const namedBy = title !== null ? titleId : shown ? correctedId : undefined;

  // The first row "Show all" adds: a heading whose lines are all behind the fold is behind it too.
  let start = 0;
  let firstHidden = atFirst;
  for (const part of game.parts) {
    if (part.heading !== null && start === atFirst - 1) firstHidden = start;
    start += part.lines.length + (part.heading === null ? 0 : 1);
  }
  let at = 0;
  const focusRefOf = (index: number) => (all && index === firstHidden ? (element: HTMLElement | null) => { firstNew.current = element; } : null);
  const parts = game.parts.map((part, index) => {
    const headingAt = part.heading === null ? null : at++;
    const linesAt = at;
    at += part.lines.length;
    const lines = part.lines.slice(0, Math.max(0, limit - linesAt));
    if (lines.length === 0) return null;
    const headingRef = headingAt === null ? null : focusRefOf(headingAt);
    return (
      <div key={index} className="m4ResultPart">
        {part.heading === null ? null : (
          <h3 className="m4ResultPartTitle m4ResultWrap" {...marks} data-end-game-row="" {...(headingRef === null ? {} : { ref: headingRef, tabIndex: -1 })}>{part.heading}</h3>
        )}
        <ul className="m4ResultLines">
          {lines.map((line, lineIndex) => (
            <Line key={lineIndex} line={line} marks={marks} siteDir={siteDir} noteId={noteId} catalog={catalog} focusRef={focusRefOf(linesAt + lineIndex)} />
          ))}
        </ul>
      </div>
    );
  });

  return (
    <>
      {game.askedFor === null ? null
        : <p className="m4EndGameAsked" data-end-game-asked="">{askedBefore}<span {...theirs}>{game.askedFor}</span>{askedAfter}</p>}
      <section className="panel m4EndGame" data-end-game="" dir={cardDir} aria-labelledby={namedBy}>
        {game.harm ? <p className="m4ResultWarn" dir={siteDir}>{t(catalog, "v4.result.notAdvice")}</p> : null}
        {/* Over the thing itself, folded or not: whoever reads or uses it sees first that nobody checked it. */}
        {game.unchecked ? <p className="sm t2 m4ResultNote" dir={siteDir} data-answer-unchecked="">{t(catalog, "v4.answer.uncheckedByAny")}</p>
          : props.sameCompanyOnly === true && game.corrected === null
          ? <p className="sm t2 m4ResultNote" dir={siteDir} data-same-company-answer="">{t(catalog, companyLineKey("ONE", "WHOLE_ANSWER")!)}</p> : null}
        {/* The visible "AI" badge every answer card carries over its title (V4AnswerCard). */}
        <p className="sm row g8 m4Eyebrow"><span className="aiBadge" aria-hidden="true">AI</span></p>
        {/* No title: a heading only a screen reader finds, as an answer with no headline has (V4AnswerCard's Segments). Not on a report: its own
            heading stands over the card, and a kept version is not always the answer as it stands now. */}
        {game.corrected === null || props.whole === true ? null : <h2 className="sr" dir={siteDir}>{t(catalog, "v4.mainAnswer.title")}</h2>}
        {title === null ? null : (
          <div className="m4ResultHead">
            <h2 id={titleId} className="h-sec m4ResultTitle m4ResultWrap m4EndGameTitle">
              {folded ? (
                <button type="button" className="m4ResultFold" aria-expanded={opened} aria-controls={bodyId} onClick={() => setOpened((now) => !now)}>
                  {title}<I.chev />
                </button>
              ) : title}
            </h2>
            {!shown ? null : (
              <div className="m4EndGameBasis" dir={siteDir}>
                {game.buildsOn === null ? <p className="sm mut m4ResultBasis">{t(catalog, "v4.result.ownKnowledge")}</p>
                  : game.buildsOn.length > 0 ? <BuildsOn pages={game.buildsOn} catalog={catalog} locale={props.locale} /> : null}
              </div>
            )}
          </div>
        )}
        <div id={bodyId} className="m4ResultBody">
          {!shown ? null : (
            <>
              <div id={linesId} className="m4ResultBody">
                {game.corrected === null ? parts : (
                  <ul className="m4ResultLines">
                    {game.corrected.answer.map((line, index) => <li key={index} className="m4ResultLine m4ResultWrap" {...marks} data-end-game-row="">{line}</li>)}
                  </ul>
                )}
              </div>
              {limit < game.lineCount ? (
                <div className="m4EndGameSite" dir={siteDir}>
                  <button type="button" className="btn out sm m4EndGameAll" aria-expanded="false" aria-controls={linesId}
                    onClick={() => { pressed.current = true; setAll(true); }}>
                    {t(catalog, "v4.endGame.showAll")}<I.chev />
                  </button>
                </div>
              ) : null}
              <div className="stack g8 m4EndGameSite" dir={siteDir}>
                {game.unchecked ? null : props.howSure}
                {game.corrected === null ? null : <p id={correctedId} className="sm mut m4ResultNote" data-end-game-corrected="">{t(catalog, "v4.endGame.corrected")}</p>}
                {game.anyUnargued
                  ? <p id={noteId} className="sm mut m4ResultNote" data-end-game-note=""><span aria-hidden="true">*</span> {t(catalog, "v4.result.amountsNote")}</p>
                  : null}
                {props.updatedAfterDig ? <p className="sm mut m4ResultNote" data-end-game-updated="">{t(catalog, "v4.endGame.updatedAfterDig")}</p> : null}
              </div>
            </>
          )}
        </div>
      </section>
    </>
  );
}

const OPEN_LABEL: Readonly<Record<EndGame["open"][number]["mark"], string>> = {
  STILL_OPEN: "v4.endGame.stillOpen",
  NOT_CHECKED: "v4.endGame.notChecked",
  SETTLED_LEFT_OUT: "v4.endGame.settledLeftOut",
  FOUND_LEFT_OUT: "v4.endGame.foundLeftOut"
};

/**
 * Under the card: what could still change it (each point with the label of its mark; no button and no word on what it would change: the
 * way to look into a point stays on the map), why this version, and what was set aside. One the team corrected has only its plain lines.
 */
export function V4EndGameDetails(props: Readonly<{ game: V4EndGame; catalog: MessageCatalog;
  /** Only the same company's AIs checked the answer: what the debate settled and the answer leaves out is said to be agreed, not settled. */
  sameCompanyOnly?: boolean;
  /** A report's own text, at the end of "Why this version" (which then always stands). Never drawn on one the team corrected. */
  whyMore?: ReactNode;
  /** The sections' ids, for a page that lists its parts beside the text. */
  sectionIds?: Readonly<{ open: string; why: string; aside: string }> }>): ReactNode {
  const { game, catalog } = props;
  const ids = useId();
  const marks = marksOf(game.lang);
  if (game.corrected !== null) {
    return game.corrected.details.length === 0 ? null : (
      <div className="stack g8 m4EndGameDetails" data-end-game-details="">
        {game.corrected.details.map((line, index) => <p key={index} className="m4ResultItem m4ResultWrap" {...marks}>{line}</p>)}
      </div>
    );
  }
  const section = (key: "open" | "why" | "aside", heading: string, body: ReactNode) => (
    <section {...(props.sectionIds === undefined ? {} : { id: props.sectionIds[key] })} className="m4ResultList m4EndGameSection" aria-labelledby={`${ids}-${key}`}>
      <h2 id={`${ids}-${key}`} className="h-sec m4ResultTitle">{t(catalog, heading)}</h2>
      {body}
    </section>
  );
  const why = game.reasons.length > 0 || game.choices.length > 0 || game.checkingChanged !== null || (props.whyMore ?? null) !== null;
  if (game.open.length === 0 && !why && game.setAside.length === 0) return null;
  return (
    <div className="stack g24 m4EndGameDetails" data-end-game-details="">
      {game.open.length === 0 ? null : section("open", "v4.endGame.couldChange", (
        <ul className="m4ResultItems m4EndGameItems">
          {game.open.map((item, index) => (
            <li key={index} data-end-game-open="">
              <p className="m4ResultItem m4ResultWrap" {...marks}>{item.text}</p>{" "}
              <span className="sm m4EndGameMark" data-end-game-mark="">{t(catalog, props.sameCompanyOnly === true && item.mark === "SETTLED_LEFT_OUT" ? companyLineKey("ONE", "LEFT_OUT")! : OPEN_LABEL[item.mark])}</span>
            </li>
          ))}
        </ul>
      ))}
      {!why ? null : section("why", "v4.endGame.why", (
        <>
          {game.reasons.map((reason, index) => <p key={index} className="m4ResultItem m4ResultWrap" {...marks}>{reason}</p>)}
          {game.choices.length === 0 ? null : (
            <ul className="m4ResultItems m4EndGameItems">
              {game.choices.map((one, index) => (
                <li key={index}>
                  <p className="b m4ResultItem m4ResultWrap" {...marks}>{one.choice}</p>{" "}
                  <p className="t2 m4ResultItem m4ResultWrap" {...marks}>{one.why}</p>
                </li>
              ))}
            </ul>
          )}
          {game.checkingChanged === null ? null : (
            <>
              <h3 className="m4ResultLabel">{t(catalog, "v4.endGame.checkingChanged")}</h3>
              <p className="m4ResultItem m4ResultWrap" {...marks}>{game.checkingChanged}</p>
            </>
          )}
          {props.whyMore ?? null}
        </>
      ))}
      {game.setAside.length === 0 ? null : section("aside", "v4.endGame.setAside", (
        <ul className="m4ResultItems m4EndGameItems">
          {game.setAside.map((one, index) => (
            <li key={index}>
              <p className="b m4ResultItem m4ResultWrap" {...marks}>{one.what}</p>{" "}
              {one.site === true ? <p className="t2 m4ResultItem">{one.why}</p> : <p className="t2 m4ResultItem m4ResultWrap" {...marks}>{one.why}</p>}
            </li>
          ))}
        </ul>
      ))}
    </div>
  );
}

/** "Decides: which flour?": what a path of such a debate decides, as one line of its card (phrasing only: the card's button holds it). */
export function V4PathDecides(props: Readonly<{ decides: V4Decides; theirs: boolean; catalog: MessageCatalog }>) {
  return (
    <span className="sm t2 m4PathDecides" data-path-decides="">
      <span className="b">{t(props.catalog, "v4.paths.decides")}</span>{" "}
      <span data-ai-generated={props.theirs ? undefined : "true"} dir="auto" {...textLangOf(props.decides.lang)}>{props.decides.question}</span>
    </span>
  );
}

/** What a path settled, one item to a line. */
export function V4PathSettledList(props: Readonly<{ decides: V4Decides }>) {
  return (
    <ul className="mp-pList m4PathSettledList">
      {props.decides.settled.map((item, index) => <li key={index} data-ai-generated="true" dir="auto" {...textLangOf(props.decides.lang)}>{item}</li>)}
    </ul>
  );
}
