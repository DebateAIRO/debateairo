"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { resultLeadOf, type V4Result, type V4ResultLine } from "@/lib/v4/resultModel";
import { I } from "@/components/ui/kit";

/*
 * Intent first, part 3b (spec 2026-12-21 §5 "The finished page, top"; plan decisions 1 to 8): the result a debate built, directly under
 * the question and above the answer. The page's h1 is the question, so the block is a section named by its h2, "Your result"; the AI's
 * part headings are h3. In order: the warning on a question that could harm, the heading with "Builds on" (or the own-knowledge label),
 * the parts, "Still argued", "Not argued in this debate", "What testing changed", and the note the amounts no path argued point to.
 *
 * Every label is the site's (no AI mark); every heading, line and list item is AI text, marked with the debate's language. Its direction
 * comes from that language, not from the line's first letter: a Hebrew line that starts with "500 g" still reads right to left. An
 * amount's leading number is always one left-to-right piece; in any block not known to be left to right (right to left, or "auto")
 * the rest of the amount (a Hebrew unit, words) reads in the block's direction, and the number may be a range, a time or a fraction
 * (final review C-I2). Code, never the AI's dots, makes the amount column. On a phone away from the root the block
 * folds to its heading, a button that opens it in place. Nothing here fetches or stores anything; classes are in 12-map.css.
 */

/** A sign no AI text holds, so "Builds on: {pages}" splits around the list of pages (as the answer card splits a path's name). */
const SLOT = "\u2063\u2063";
/** The right-to-left languages a debate may be in (their primary subtag). */
const RTL = new Set(["ar", "he", "fa", "ur"]);

type Dir = "rtl" | "ltr" | "auto";

/** Plan decision 7: right to left for ar, he, fa and ur, left to right for any other known language, the words' own only when unknown. */
function dirOf(lang: string | undefined): Dir {
  const primary = lang?.trim().split(/[-_]/u)[0]?.toLowerCase() ?? "";
  if (primary.length === 0) return "auto";
  return RTL.has(primary) ? "rtl" : "ltr";
}

type Marks = Readonly<{ "data-ai-generated": "true"; lang?: string; dir: Dir }>;

function marksOf(lang: string | undefined): Marks {
  const known = lang?.trim() ?? "";
  return known.length === 0 ? { "data-ai-generated": "true", dir: dirOf(undefined) } : { "data-ai-generated": "true", lang: known, dir: dirOf(known) };
}

/** "Builds on: A home panettone and bakers.example": each page a link when it has an address, joined as the page's language joins a list. */
function BuildsOn(props: Readonly<{ pages: NonNullable<V4Result["buildsOn"]>; catalog: MessageCatalog; locale: string }>) {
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

function Line(props: Readonly<{ line: V4ResultLine; marks: Marks; noteId: string }>) {
  const { line } = props;
  const mark = line.unargued ? <span className="m4ResultMark" aria-hidden="true">*</span> : null;
  const tie = line.unargued ? { "aria-describedby": props.noteId } : {};
  // Final review C-I2: only a block known to be left to right keeps today's markup. A right-to-left block, and one of unknown language
  // (dir "auto", which a Hebrew or Arabic line turns right to left), take the wide number rule and the split amount.
  const wide = props.marks.dir !== "ltr";
  if (line.row === null) {
    // A leading amount is one left-to-right piece ("500 g" in a Hebrew line); the rest of the line is drawn as it is. Outside a
    // left-to-right block the number may also be a range, a time or a fraction ("20–25 דקות"); a left-to-right one keeps the model's lead.
    const plainLead = wide ? resultLeadOf(line.text, true) : line.lead;
    return (
      <li className="m4ResultLine m4ResultWrap" {...props.marks} {...tie}>
        {plainLead === null ? line.text : <><bdi dir="ltr">{plainLead.amount}</bdi>{plainLead.rest}</>}{mark}
      </li>
    );
  }
  // Outside a left-to-right block only the amount's leading number (with a Latin unit, when it has one) is a left-to-right piece; a
  // unit in the block's own script ("350 גרם") or words after the number follow the block's direction, so "350 גרם" never reads
  // "גרם 350" in an "auto" block either. A left-to-right block keeps the amount one piece, as before.
  const lead = wide ? resultLeadOf(line.row.amount, true) : null;
  return (
    <li className="m4ResultLine m4ResultRow m4ResultWrap" {...props.marks} {...tie}>
      <span className="m4ResultName m4ResultWrap">{line.row.name}</span>
      {lead === null || lead.rest.length === 0
        ? <bdi className="m4ResultAmount m4ResultWrap" dir="ltr">{line.row.amount}</bdi>
        : <span className="m4ResultAmount m4ResultWrap"><bdi dir="ltr">{lead.amount}</bdi>{lead.rest}</span>}
      {mark}
    </li>
  );
}

/** "Still argued" and "Not argued in this debate": the site's label over the AI's items; nothing when there are none. */
function List(props: Readonly<{ items: readonly string[]; label: string; className: string; marks: Marks }>) {
  if (props.items.length === 0) return null;
  return (
    <div className={`m4ResultList ${props.className}`}>
      <h3 className="m4ResultLabel">{props.label}</h3>
      <ul className="m4ResultItems">
        {props.items.map((item, index) => <li key={index} className="m4ResultItem m4ResultWrap" {...props.marks}>{item}</li>)}
      </ul>
    </div>
  );
}

export function V4ResultBlock(props: Readonly<{ result: V4Result; catalog: MessageCatalog; locale: string; folded: boolean }>) {
  const { result, catalog } = props;
  const headingId = useId();
  const bodyId = useId();
  const noteId = useId();
  const [opened, setOpened] = useState(false);
  // Folded again (a path selected on a phone once more), the block starts closed.
  useEffect(() => {
    if (props.folded) setOpened(false);
  }, [props.folded]);
  const shown = !props.folded || opened;
  const marks = marksOf(result.lang);
  const heading = t(catalog, "v4.result.heading");
  return (
    <section className="m4Result" aria-labelledby={headingId}>
      {result.harm ? <p className="m4ResultWarn">{t(catalog, "v4.result.notAdvice")}</p> : null}
      <div className="m4ResultHead">
        <h2 id={headingId} className="h-sec m4ResultTitle">
          {props.folded ? (
            <button type="button" className="m4ResultFold" aria-expanded={opened} aria-controls={bodyId} onClick={() => setOpened((now) => !now)}>
              {heading}<I.chev />
            </button>
          ) : heading}
        </h2>
        {shown && result.buildsOn === null ? <p className="sm mut m4ResultBasis">{t(catalog, "v4.result.ownKnowledge")}</p> : null}
        {shown && result.buildsOn !== null && result.buildsOn.length > 0
          ? <BuildsOn pages={result.buildsOn} catalog={catalog} locale={props.locale} />
          : null}
      </div>
      <div id={bodyId} className="m4ResultBody">
        {shown ? (
          <>
            {result.parts.map((part, index) => (
              <div key={index} className="m4ResultPart">
                {part.heading === null ? null : <h3 className="m4ResultPartTitle m4ResultWrap" {...marks}>{part.heading}</h3>}
                <ul className="m4ResultLines">
                  {part.lines.map((line, at) => <Line key={at} line={line} marks={marks} noteId={noteId} />)}
                </ul>
              </div>
            ))}
            <List items={result.stillArgued} label={t(catalog, "v4.result.stillArgued")} className="m4ResultStill" marks={marks} />
            <List items={result.notArgued} label={t(catalog, "v4.result.notArgued")} className="m4ResultNotArgued" marks={marks} />
            {result.testingChanged === null ? null : (
              <div className="m4ResultList m4ResultTesting">
                <h3 className="m4ResultLabel">{t(catalog, "v4.result.testingChanged")}</h3>
                <p className="m4ResultItem m4ResultWrap" {...marks}>{result.testingChanged}</p>
              </div>
            )}
            {result.anyUnargued
              ? <p id={noteId} className="sm mut m4ResultNote"><span aria-hidden="true">*</span> {t(catalog, "v4.result.amountsNote")}</p>
              : null}
          </>
        ) : null}
      </div>
    </section>
  );
}
