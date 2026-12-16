"use client";

import Link from "next/link";
import { PendingMark } from "@/components/ui/PendingMark";
import { Tile } from "@/components/ui/kit";
import { t, type MessageCatalog } from "@/lib/i18n/translate";

/*
 * report-f12 (owner screen review, 3 Nov 2026): the report's own controls. "Back to the map" on the start side; no level menu
 * (the owner's reading-level ruling, 5 Nov: the level is chosen only when asking). No quota share on the report (row D cut it).
 * What a reader does with the report (Download PDF, Share, More) is V4ReportActs.tsx, on the report's cover since 16 Dec 2026.
 *
 * The redesign (build/app/screens/22-report.js, 28 Nov 2026): these are the parts of the report's side column. The top bar
 * is the app's one bar (components/TopBar.tsx: the account menu is there, so the report draws none of its own, and no
 * "Open in the classic view", question 12 B), and the side column holds the way back (a living link with the map's
 * two-sided tile), where the reader is and the versions. The four steps open the
 * document, with "Your report" marked and "The map" a link back.
 */

/** "Back to the map" (or "Back to your question" for a debate that did not finish, map-f30), with the map's tile. */
export function ReportBack({ catalog, href, backKey = "v4.report.backToMap" }: Readonly<{
  catalog: MessageCatalog;
  /** null: there is no map to go back to (a report that cannot be found): nothing is drawn. */
  href: string | null;
  /** The way back's words: to the map, to the question, or (a public report) to the debate's public page. */
  backKey?: "v4.report.backToMap" | "v4.report.backToQuestion" | "v4.publicReport.backToDebate";
}>) {
  if (href === null) return null;
  return (
    <Link className="rp-back" href={href} data-report-back="">
      <Tile icon="map" kind="pair" size="sm" /><span>{t(catalog, backKey)}</span><PendingMark />
    </Link>
  );
}

const STEP_KEYS = ["v4.rail.stepQuestion", "v4.rail.stepRead", "v4.rail.stepMap", "v4.rail.stepReport"] as const;

/**
 * journey-f18 / read-f25: the four steps of a question (kit.steps), "Your report" marked; "The map" leads back to the map when
 * there is one.
 */
export function ReportSteps({ catalog, mapHref }: Readonly<{ catalog: MessageCatalog; mapHref: string | null }>) {
  return (
    <ol className="steps" aria-label={t(catalog, "v4.rail.label")} data-report-steps="">
      {STEP_KEYS.map((key, at) => {
        const here = at === STEP_KEYS.length - 1;
        return (
          <li key={key} className={here ? "on" : "done"} aria-current={here ? "step" : undefined}>
            <span className="knot" aria-hidden="true" />
            {at === 2 && mapHref !== null
              ? <Link className="stepT" href={mapHref}>{t(catalog, key)}</Link>
              : <span className="stepT">{t(catalog, key)}</span>}
          </li>
        );
      })}
    </ol>
  );
}
