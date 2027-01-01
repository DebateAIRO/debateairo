import type { PublicDebate } from "@debateai/contract";
import { I } from "@/components/ui/kit";
import type { LocaleCode } from "@/lib/i18n/locales";
import { formatDateAndTime, t, type MessageCatalog } from "@/lib/i18n/translate";
import { useViewerZone } from "@/lib/i18n/viewerZone";

export function PublicAnswerDisclosure({
  answer,
  catalog,
  locale,
  engineLines = true,
  title
}: {
  answer: PublicDebate["answer"];
  catalog: MessageCatalog;
  locale: LocaleCode;
  /**
   * Owner's screen review, 3 Nov 2026 (public-f1): false on the V4 public page, which names no engine state. It then says only what a stranger needs:
   * that published debates may be indexed, and when the evidence dates from. True (the default): every line, as before.
   */
  engineLines?: boolean;
  /**
   * The redesign (18-public-help.js): on the public page the lines are the page's standing notice on the blue tint (we tell), under this word
   * ("Public") and the globe. The page's own section names the region then. Absent: the plain lines in their own named region, as before.
   */
  title?: string;
}) {
  const zone = useViewerZone();
  const lines = <>
    <p className={title === undefined ? undefined : "t2"}>{t(catalog, "public.disclosure.indexing")}</p>
    {engineLines ? <p className={title === undefined ? undefined : "t2"}>{t(catalog, "public.disclosure.answerStatus", { status: answer.terminal })}</p> : null}
    {engineLines && !answer.verdict_available
      ? <p className={title === undefined ? undefined : "t2"}>{t(catalog, "public.disclosure.verdictUnavailableMode")}</p>
      : null}
    {engineLines && answer.tree_included !== true
      ? <p className={title === undefined ? undefined : "t2"}>{t(catalog, "public.disclosure.legacySummaryOnly")}</p>
      : null}
    {/* The owner's answer to question 4 (5 Nov 2026, A): the long form with the year, and its clock on the 24-hour form. The
        third round: a page keeps the comma between them ("20 October 2026, 11:00"); only the data download, the sign-in link
        email and the classic report PDF keep "at". */}
    <p className={title === undefined ? undefined : "t2"}>{t(catalog, "public.disclosure.evidenceAsOf", { date: formatDateAndTime(locale, answer.as_of, zone) })}</p>
  </>;
  if (title === undefined) return <div aria-label={t(catalog, "public.disclosure.aria")}>{lines}</div>;
  return (
    <div className="note tell">
      <I.globe />
      <div><p className="b">{title}</p>{lines}</div>
    </div>
  );
}
