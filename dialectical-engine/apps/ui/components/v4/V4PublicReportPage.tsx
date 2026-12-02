"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { PublicDebate } from "@debateai/contract";
import { CardGo, Tile, cx } from "@/components/ui/kit";
import { ReportBack, ReportShare, type ReportShareItem } from "@/components/v4/V4ReportHeader";
import { CheckedSection, ReportFrame, ReportToc, ReportVersion, savePdf, versionToc } from "@/components/v4/V4ReportClient";
import { V4Totals } from "@/components/v4/V4Totals";
import { formatDate, t, type MessageCatalog } from "@/lib/i18n/translate";
import { contributorName, reportsNewestFirst } from "@/lib/v4/publicPage";
import { asFinishedReport, newestPublicReport, publicReportHref, publicReportOf, publicReportPdfHref, publicReportWebChecked } from "@/lib/v4/publicReport";
import { publicPageHref } from "@/lib/v4/publicState";

/*
 * The full report of a public debate, for everyone, signed in or not: the same document the owner's report page shows (the answer, what
 * would change it, how it went, what is still open, the paths and the sources), drawn from the public read alone, with the PDF for every
 * visitor. The debate's page offers only the newest report, through its one report button; the earlier ones are listed here, by date, each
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

type ShareNote = "MAKING" | "PDF_FAILED" | "COPIED" | "COPY_FAILED";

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

  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  // What a Share choice says stays until the next one, as on the owner's report page.
  const [shareNote, setShareNote] = useState<ShareNote | null>(null);
  const pdfHref = shown === null ? null : publicReportPdfHref(ref, isNewest ? null : shown.report_version);
  const savePdfNow = async (): Promise<void> => {
    if (pdfHref === null || shown === null) return;
    setShareNote("MAKING");
    const saved = await savePdf(pdfHref, `report-version-${shown.report_version}.pdf`);
    if (alive.current) setShareNote(saved ? null : "PDF_FAILED");
  };
  const copyLink = async (): Promise<void> => {
    setShareNote(null);
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${publicReportHref(ref, isNewest || shown === null ? null : shown.report_version)}`);
      if (alive.current) setShareNote("COPIED");
    } catch {
      if (alive.current) setShareNote("COPY_FAILED");
    }
  };
  const share: ReportShareItem[] = [];
  if (shown !== null && pdfOffered) {
    share.push({ id: "pdf", label: t(catalog, "v4.investigation.downloadVersion", { n: shown.report_version }), onSelect: () => void savePdfNow() });
  }
  if (shown !== null) {
    share.push({ id: "print", label: t(catalog, "v4.report.print"), onSelect: () => {
      setShareNote(null);
      window.print();
    } });
  }
  share.push({ id: "copy", label: t(catalog, "v4.publicMark.copyLink"), onSelect: () => void copyLink() });
  const status = shareNote === null ? null : shareNote === "PDF_FAILED" ? (
    <span data-report-share-line="">
      {t(catalog, "v4.report.pdfFailed")}{" "}
      <button type="button" className="link rp-plain" onClick={() => void savePdfNow()}>{t(catalog, "v4.common.retry")}</button>
    </span>
  ) : (
    <span data-report-share-line="">
      {t(catalog, shareNote === "MAKING" ? "v4.report.pdfMaking" : shareNote === "COPIED" ? "v4.report.linkCopied" : "v4.report.copyFailed")}
    </span>
  );
  const back = <ReportBack catalog={catalog} href={debateHref} backKey="v4.publicReport.backToDebate" />;
  const shareBlock = <ReportShare catalog={catalog} share={share} status={status} />;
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
      <ReportFrame catalog={catalog} back={back} share={shareBlock}>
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
  // Earlier reports: listed here only, by date, each opening in this page; none when the debate has one report.
  const versions = all.length < 2 ? null : (
    <div className="rp-versBox rp-noPrint">
      <h2 className="rp-lbl" id="public-report-versions">{t(catalog, "v4.publicReport.earlier")}</h2>
      <ul className="rp-vers" aria-labelledby="public-report-versions" data-public-report-versions="">
        {all.map((report) => {
          const on = report.report_version === shown.report_version;
          const label = t(catalog, report.report_version === newest?.report_version ? "v4.investigation.versionCurrent" : "v4.investigation.version", {
            n: report.report_version, date: formatDate(locale, report.written_at, LONG_DATE)
          });
          const at = label.indexOf(" · ");
          return (
            <li key={report.report_version}>
              <Link className={cx("rowLink rp-ver", on && "on")} aria-current={on ? "page" : undefined} aria-label={label}
                href={publicReportHref(ref, report.report_version === newest?.report_version ? null : report.report_version)}
                data-public-report-version={report.report_version}>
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
    <ReportFrame catalog={catalog} back={back} share={shareBlock} versions={versions}
      contents={<ReportToc items={versionToc(asFinishedReport(shown), catalog)} label={t(catalog, "v4.report.onThisPage")} />}>
      <article className="rp-doc" aria-labelledby="v4-report-title" id="page-content" tabIndex={-1} data-public-report-page={isNewest ? "NEWEST" : "EARLIER"}>
        {/* On paper the document opens with the brand line. */}
        <p className="rp-printBrand" aria-hidden="true">Dialectical Engine</p>
        {notes}
        <ReportVersion key={shown.report_version} version={asFinishedReport(shown)} isCurrent={isNewest} webNote={webChecked ? null : "FREE"} question={question}
          // A path card opens the debate's map, on its public page.
          mapHref={`${debateHref}?view=map`} locale={locale} language={language} catalog={catalog} publicWords={publicCatalog}
          byline={(
            <p className="sm mut" data-public-report-writer="">
              {t(catalog, "v4.public.report.writtenBy", { name: contributorName(shown.writer, catalog) })}
            </p>
          )}
          // What went into the answer as the page counts it now: only for the newest report (an earlier one was written with fewer digs).
          totals={isNewest ? <V4Totals totals={debate.calls?.totals} catalog={catalog} locale={locale} className="rp-totals" /> : null}
          after={pdfOffered ? null : <p className="sm t2 rp-noPrint" role="status">{t(catalog, "v4.investigation.pdfUnavailable")}</p>} />
        <CheckedSection free={!webChecked} catalog={catalog} />
      </article>
    </ReportFrame>
  );
}
