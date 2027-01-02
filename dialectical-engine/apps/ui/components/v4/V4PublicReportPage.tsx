"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import type { PublicDebate } from "@debateai/contract";
import { CardGo, Tile, cx } from "@/components/ui/kit";
import { ReportActsRow, ReportTake, useReportActs } from "@/components/v4/V4ReportActs";
import { ReportBack } from "@/components/v4/V4ReportHeader";
import { CheckedSection, ReportFrame, ReportToc, ReportVersion, versionToc } from "@/components/v4/V4ReportClient";
import { V4Totals } from "@/components/v4/V4Totals";
import { formatDate, t, type MessageCatalog } from "@/lib/i18n/translate";
import { contributorName, reportsNewestFirst } from "@/lib/v4/publicPage";
import { asFinishedReport, newestPublicReport, publicReportHref, publicReportOf, publicReportPdfHref, publicReportWebChecked } from "@/lib/v4/publicReport";
import { publicPageHref } from "@/lib/v4/publicState";
import { publicMapOf } from "@/lib/v4/publicMap";
import { inZone, useDateZone } from "@/lib/v4/useDateZone";
import { mainAnswerOneCompany, oneCompanyReportPaths, wordsOfReportPaths } from "@/lib/v4/trust";

/*
 * The full report of a public debate, for everyone, signed in or not: the same document the owner's report page shows (the answer, what
 * would change it, how it went, what is still open, the paths and the sources), drawn from the public read alone, with the newest report's
 * PDF for every visitor. The debate's page offers only the newest report, through its one report button; the earlier ones are listed here, by date, each
 * opening in this page (`?version=`). The person's own views on the paths are named in the third person, as the PDF prints them.
 * Nothing is kept in the browser and nothing here is pressed but the ways to keep or share the report.
 */

type Props = Readonly<{
  debate: PublicDebate;
  /** The version the address names (null: the newest). */
  version: number | null;
  /** The question's language can be printed: the PDF is offered (else Print, with the plain line). */
  pdfOffered: boolean;
  /** The reader's V4 catalogue. */
  catalog: MessageCatalog;
  /** The reader's `public` catalogue: the third-person words for a person's own view, as the PDF prints them. */
  publicCatalog: MessageCatalog;
  /** The locale of the debate's own language (AI text is marked in it). */
  storyLocale: string;
  locale: string;
}>;

const LONG_DATE: Intl.DateTimeFormatOptions = { dateStyle: "long" };

export function V4PublicReportPage({ debate, version, pdfOffered, catalog, publicCatalog, storyLocale, locale }: Props) {
  const ref = debate.public_ref;
  const newest = newestPublicReport(debate);
  const asked = version === null ? null : publicReportOf(debate, version);
  // A version the debate does not show: the newest, with a line that says so.
  const shown = asked ?? newest;
  const missing = version !== null && asked === null && newest !== null;
  const isNewest = shown !== null && newest !== null && shown.report_version === newest.report_version;
  const debateHref = publicPageHref(ref);

  // The PDF is the newest report's only, as on the owner's page (owner, 16 Dec 2026); an earlier report is read and printed here.
  const pdf = isNewest && pdfOffered;
  // The cover rises in once, when the page opens. A version picked from the list takes its place without rising again: the cover and the
  // answer went blank and faded back at each press while the rest of the page stood (screen flicker check, 1 Jan 2027).
  const opened = useRef(false);
  useEffect(() => { opened.current = true; }, []);
  // The server draws this page's dates, so they are said in UTC until the page runs (lib/v4/useDateZone.ts).
  const zone = useDateZone();
  const acts = useReportActs(pdf ? publicReportPdfHref(ref, null) : null, newest?.report_version ?? null);
  const back = <ReportBack catalog={catalog} href={debateHref} backKey="v4.publicReport.backToDebate" />;
  // Everyone can see what this page shows, so Share asks nothing; its link opens the report on the screen.
  const actsRow = (
    <ReportActsRow acts={acts} pdf={pdf} readWho={async () => ({ kind: "PUBLIC", publicRef: ref })} mapHref={debateHref} printable={shown !== null}
      publicAddress={() => publicReportHref(ref, isNewest || shown === null ? null : shown.report_version)} catalog={catalog} />
  );
  // The person's question as the debate's page shows it: never marked as AI text, in the debate's language.
  const question = (
    <>
      <span className="sr">{t(catalog, "v4.report.titlePrefix")} </span>
      <span lang={storyLocale} dir="auto">{debate.question}</span>
    </>
  );

  if (shown === null) {
    // No report yet: the debate's page is where one is written.
    return (
      <ReportFrame catalog={catalog} back={back} share={actsRow}>
        <article className="rp-doc" aria-labelledby="v4-report-title" id="page-content" tabIndex={-1} data-public-report-page="NONE">
          <div className="rp-open rise">
            <section className="tray" aria-labelledby="v4-report-title">
              <div className="slab rp-cov lit crest">
                <h1 className="q rp-covQ" id="v4-report-title">{question}</h1>
                <div className="rp-writeRow">
                  <p className="rp-covH" data-public-report-none="">{t(catalog, "v4.publicReport.none")}</p>
                  <Link className="btn lg" href={debateHref}>{t(catalog, "v4.publicReport.backToDebate")}</Link>
                </div>
              </div>
            </section>
          </div>
        </article>
      </ReportFrame>
    );
  }

  const all = reportsNewestFirst(debate.reports);
  // Earlier reports: listed here only, by date, each opening in this page; none when the debate has one report. The list is drawn twice,
  // in the side column and under the cover, and the screen's width shows one of them (22-report.css: under the cover on a phone, design B's
  // phone). A hook that asked the browser for its width was false in the page the server sends, so a phone showed the list above the cover
  // until the page's script ran, and the cover then jumped up 100px (screen flicker check, 1 Jan 2027).
  const versionsAt = (place: "side" | "cover") => all.length < 2 ? null : (
    <div className={cx("rp-versBox rp-noPrint", place === "side" ? "rp-versWide" : "rp-versPhone")}>
      <h2 className="rp-lbl" id={`public-report-versions${place === "side" ? "" : "-cover"}`}>{t(catalog, "v4.publicReport.earlier")}</h2>
      <ul className="rp-vers" aria-labelledby={`public-report-versions${place === "side" ? "" : "-cover"}`}
        {...{ [place === "side" ? "data-public-report-versions" : "data-public-report-versions-cover"]: "" }}>
        {all.map((report) => {
          const on = report.report_version === shown.report_version;
          const label = t(catalog, report.report_version === newest?.report_version ? "v4.investigation.versionCurrent" : "v4.investigation.version", {
            n: report.report_version, date: formatDate(locale, report.written_at, inZone(LONG_DATE, zone))
          });
          const at = label.indexOf(" · ");
          return (
            <li key={report.report_version}>
              <Link className={cx("rowLink rp-ver", on && "on")} aria-current={on ? "page" : undefined} aria-label={label}
                href={publicReportHref(ref, report.report_version === newest?.report_version ? null : report.report_version)}
                {...{ [place === "side" ? "data-public-report-version" : "data-public-report-version-cover"]: report.report_version }}>
                {on ? <Tile icon="doc" kind="done" size="sm" /> : null}
                <span className="rp-verT">
                  <span className="rp-verN">{at < 0 ? label : label.slice(0, at)}</span>
                  <span className="sm">{at < 0 ? "" : label.slice(at + 3)}</span>
                </span>
                {on ? null : <CardGo />}
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
  const language = debate.language === undefined || debate.language === "und" ? null : debate.language;
  // What the owner's report says of its own limits, said here too: a debate that looked nothing up says so on the cover and in the legend.
  const webChecked = publicReportWebChecked(debate, shown);
  const notes = (
    <div className="stack g8 rp-noPrint" data-public-report-notes="">
      {missing ? <p className="sm t2" role="status" data-public-report-missing="">{t(catalog, "v4.publicReport.versionMissing")}</p> : null}
      {!isNewest ? (
        <p className="sm t2" data-public-report-earlier="">
          {t(catalog, "v4.publicReport.earlierNote")}{" "}
          <Link className="link" href={publicReportHref(ref)}>{t(catalog, "v4.publicReport.readNewest")}</Link>
        </p>
      ) : null}
      {/* The newest report was asked for before a later change reached the debate (the API works it out at each read). */}
      {isNewest && debate.report_older === true ? <p className="sm t2" data-public-report-older="">{t(catalog, "v4.public.report.older")}</p> : null}
    </div>
  );
  return (
    <ReportFrame catalog={catalog} back={back} versions={versionsAt("side")}
      contents={<ReportToc items={versionToc(asFinishedReport(shown), catalog)} label={t(catalog, "v4.report.onThisPage")} />}>
      <article className="rp-doc" aria-labelledby="v4-report-title" id="page-content" tabIndex={-1} data-public-report-page={isNewest ? "NEWEST" : "EARLIER"}>
        {/* On paper the document opens with the brand line. */}
        <p className="rp-printBrand" aria-hidden="true">DebateFirst</p>
        {notes}
        <ReportVersion key={shown.report_version} version={asFinishedReport(shown)} isCurrent={isNewest} webNote={webChecked ? null : "FREE"} question={question}
          entrance={!opened.current}
          // Only AIs from one company took part (the public read's `one_company`): its cover says so, as the owner's report does.
          oneCompany={debate.one_company === true}
          otherChecked={debate.other_company_checked}
          points={publicMapOf(debate).map.points}
          // Every report opens with the page's own answer as it stands (the API gives it at each read), so the page's yes speaks for each.
          answerUnchecked={debate.answer_unchecked === true}
          // The page's main answer as it stands one company's AIs rewrote, and this version was written after it: capped, with the note.
          // An earlier version, or one the page cannot place, keeps its words (the page knows only the newest main answer's fact).
          answerOneCompany={debate.one_company !== true && mainAnswerOneCompany(debate.main_answer_update)
            && Date.parse(shown.written_at) >= Date.parse(debate.main_answer_update!.updated_at)}
          answerOtherChecked={debate.main_answer_update?.other_company_checked === true}
          // A path card opens the debate's map, on its public page.
          mapHref={`${debateHref}?view=map`} locale={locale} language={language} catalog={catalog} publicWords={publicCatalog}
          byline={(
            <p className="sm mut" data-public-report-writer="">
              {t(catalog, "v4.public.report.writtenBy", { name: contributorName(shown.writer, catalog) })}
            </p>
          )}
          // What went into the answer as the page counts it now: only for the newest report (an earlier one was written with fewer digs).
          totals={isNewest ? <V4Totals totals={debate.calls?.totals} catalog={catalog} locale={locale} className="rp-totals" /> : null}
          actions={actsRow}
          versions={versionsAt("cover")}
          after={pdfOffered ? pdf ? <ReportTake acts={acts} catalog={catalog} line={t(catalog, "v4.investigation.versionWrittenLine", {
            n: shown.report_version, date: formatDate(locale, shown.written_at, inZone(LONG_DATE, zone))
          })} /> : null : <p className="sm t2 rp-noPrint" role="status">{t(catalog, "v4.investigation.pdfUnavailable")}</p>} />
        {/* A one-company debate explains only the words this report shows (lib/v4/trust.ts). */}
        <CheckedSection free={!webChecked} oneCompany={debate.one_company === true} otherChecked={debate.other_company_checked} catalog={catalog}
          points={publicMapOf(debate).map.points} paths={asFinishedReport(shown).paths}
          {...(debate.one_company === true ? { shown: wordsOfReportPaths(oneCompanyReportPaths(asFinishedReport(shown).paths)) } : {})} />
      </article>
    </ReportFrame>
  );
}
