"use client";

import type { MouseEvent, ReactNode } from "react";
import { useTopBarLeaveGuard } from "@/components/TopBar";
import type { MessageCatalog } from "@/lib/i18n/translate";
import type { ReadingLevel } from "@/lib/v4/types";

/** The page's own knowledge of the session, when it has one (the ask page learns it beside the page). */
export type V4HeaderSession = "CHECKING" | "IN" | "OUT";

/** Which of the header's pages the person is on: the ask page (and every page of a question), or "My questions". */
export type V4HeaderPlace = "ask" | "questions";

/*
 * Since the redesign (28 Nov 2026) the header row below is the app's one top bar (components/TopBar.tsx); this component
 * only draws a page's own extras and hands the page's brand handler to the bar (see its body). The notes that follow are
 * the old header's history, kept for the rulings they record; the classes and sheets they name are gone.
 *
 * V4 initial (spec "/v4", header everywhere): brand + badge to /debates and the page's own extras.
 * V4 screen review (3 Nov 2026), ask-d6 A / ask-f5 / journey-f19: this is the V4 pages' one header row (the site's old top
 * bar steps back on them). It ended in the round account button (the old V4AccountMenu), whose menu also held the classic-view
 * link, once; the header itself shows no classic link any more.
 * The owner's answers of 5 Nov 2026:
 *  - The reading level is chosen only when asking and is kept for that debate, its digs and its report, so no header has a
 *    level menu or a "Plain words" label, and no header link carries a level. The level props stay accepted for the pages
 *    that still pass them, and do nothing.
 *    RELEASE ORDER: until the ask page offers the level choice for every question (the start-step session's V4AskClient
 *    item: the choice on every question, starting on "Plain words", nothing kept in the account), this header was the
 *    only way a person who already holds a level could change it. This header must not reach a release before that item.
 *  - Questions 14 B and 15: the quota shows as one round circle that fills as quota is used (V4QuotaPill.tsx), the
 *    fullest period the plan counts, at every screen size.
 *  - Question 15: on a phone the header is one row, the brand's mark (its name stays its accessible name), the circle and
 *    the round account button (the old app/v4/v4-base.css, retired with the redesign). Question 18 A (no "Write my report" in the top bar while the bottom
 *    bar shows it) is built in the map's own report item (useMapReport's `bottomShowsReport`, V4BottomStack's
 *    `onReportShown`); only the map page's wiring of the two remains (V4DebateClient, the start-step session's).
 * Design Document v2 (16 Nov 2026):
 *  - The brand is the wordmark alone, "Dialectical Engine" in the display face with "Engine" in the brand colour; the
 *    diamond mark stays only as the phone's one-row brand, and the "V4 preview" badge is gone.
 * While the site is in Beta, a small "Beta" mark follows the wordmark on every V4 page (on a phone it follows the diamond
 * mark). It is inside the brand's link, so a screen reader hears it with the site's name.
 *  - Beside it, the header's own links: Ask, My questions (signed-in people only, as the page is theirs) and How it
 *    works. The link of the page the person is on is underlined in the brand colour and is `aria-current`. On a phone
 *    the links step back (the one-row rule above); the brand and the account menu still reach the same pages.
 */

export function V4Header({
  catalog, classicHref = null, showQuota = true, session, children, after, onBrandClick, place = "ask"
}: Readonly<{
  catalog: MessageCatalog;
  /** The page the header's links mark as the current one; a page of a question counts as "ask". */
  place?: V4HeaderPlace;
  /** Accepted and unused (the 5 Nov reading-level ruling: no level in any header). */
  readingLevel?: ReadingLevel | null;
  /** Accepted and unused (the 5 Nov reading-level ruling: no header link carries a level). */
  linkLevel?: ReadingLevel | null;
  /** Accepted and unused (the 5 Nov reading-level ruling: the level is chosen only when asking). */
  onReadingLevel?: (level: ReadingLevel) => void;
  /** Accepted and unused: the app's one account menu (TopBar) offers no classic view, and no page passes one. */
  classicHref?: string | null;
  /**
   * journey-f19: the quota share shows only on the ask, choosing and map pages. False on any other page (a public page's
   * note, for one): no share is shown and the usage is not read.
   */
  showQuota?: boolean;
  /** The page's own knowledge of the session (the ask page learns it beside the page); absent: the menu reads it. */
  session?: V4HeaderSession;
  /** Extras before the account button (e.g. the Report button). */
  children?: ReactNode;
  /**
   * What comes after the account button, on its own row at the end side (the map's report strip, report-d1 A). It is
   * after the button in the page too, so the keyboard meets it in the order it is seen (WCAG 2.4.3; the wave-2 checks).
   * It is a row of the header itself, not of the controls beside the brand, so opening it moves none of them (the browser
   * check, 4 Nov: on a phone they jumped from the start side to the end side).
   */
  after?: ReactNode;
  /**
   * Called when the brand link is pressed, before the browser follows it to /debates; a handler may call event.preventDefault()
   * to keep the page where it is. Asked for by the start-step session (5 Nov), which will pass it; not one of the owner's
   * answers. Absent: the plain link it always was.
   */
  onBrandClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
}>) {
  // The redesign has one top bar for the whole app (components/TopBar.tsx): the wordmark, My questions, Library, Help, the
  // quota ring, the Ask button and the account menu are all there now. What a V4 page still hands its header (a Report
  // button, the report strip) is the page's own: it is drawn here, in the page, where the page's design puts it.
  // The page's handler for the bar's links to it (the wordmark, Ask): the ask page asks before something is lost (Task 76c).
  useTopBarLeaveGuard(onBrandClick);
  void catalog; void classicHref; void showQuota; void session; void place;
  if (children === undefined && after === undefined) return null;
  return <div className="v4Extras">{children}{after}</div>;
}
