"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useState, useTransition, type MouseEvent, type ReactNode } from "react";
import { Spinner } from "@/components/ui/kit";
import { useWaitNudge } from "@/lib/useWaitNudge";

type LibraryTab = "yours" | "public";

const TAB_HREF: Readonly<Record<LibraryTab, string>> = { yours: "/?tab=yours", public: "/?tab=public" };

/**
 * A part over the list that redraws it (the Debates library's languages): it hands its redraw here, and the list waits as it does
 * for a tab, the spinner where the count was and the cards' outline until the list arrives. Null outside the library.
 */
export const LibraryWait = createContext<((redraw: () => void) => void) | null>(null);

/** The widths of a waiting card's lines: a question of two lines, its totals line, and its state at the foot. */
const WAITING_LINES: readonly (readonly [height: number, width: string])[] = [[18, "82%"], [18, "54%"], [12, "64%"], [12, "30%"]];

/** The outline's waiting cards: two rows of two. */
const WAITING_CARDS: readonly number[] = [0, 1, 2, 3];

/**
 * The cards' outline, which stands where a list is on its way: four waiting cards in the cards' own shape, and one "Loading…" for a
 * screen reader. The tabs draw it after a press, and "Your debates" draws the same while its cards may not be shown yet
 * (components/OwnHomeLive.tsx), so the list's place keeps one look and one height from the first paint to the cards.
 * `rows`: how many cards the list on its way holds, where that is known. With more of them than the outline's own cards, the list's
 * place reaches below the screen, as the cards will, so the page's foot does not stand under the outline for a moment and get pushed
 * away by the cards. With fewer, only those are drawn; an empty list keeps one card's room and draws none, for what comes is a sentence.
 */
export function LibraryOutline({ loadingLabel, rows }: Readonly<{ loadingLabel: string; rows?: number | undefined }>) {
  const room = rows === 0 ? "148px" : rows !== undefined && rows > WAITING_CARDS.length ? "100vh" : undefined;
  return (
    <div className="lb-wait" data-library-waiting="" style={room === undefined ? undefined : { minHeight: room }}>
      <p className="sr" role="status">{loadingLabel}</p>
      <ul className="cards two" aria-hidden="true">
        {WAITING_CARDS.slice(0, rows).map((card) => (
          <li key={card} className="card lb-card">
            {WAITING_LINES.map(([height, width], line) => (
              <span key={line} className="sk" style={{ height, width }} />
            ))}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The library's two tabs, the count beside them and the list under them. The server draws the tab it was asked for; this
 * part only answers a press at once: the pressed tab is marked, the design's spinner turns where the count was, and until
 * the list arrives the cards' places are drawn as the design's quiet blocks (`sk`) in the cards' own shape, standing still
 * as the map's loading outline does. So the page never stays on the list it is leaving. A screen reader hears one
 * "Loading…". A tab stays a link: without scripts, or opened in a new tab, it loads the page as before.
 */
export function LibraryLists({ tab, label, yoursLabel, publicLabel, count, loadingLabel, tools, children }: {
  /** The tab the server drew. */
  tab: LibraryTab;
  /** The name of the two tabs together ("Debate library"). */
  label: string;
  yoursLabel: string;
  publicLabel: string;
  /** The count of the rows on screen, in words ("14 total"). */
  count: ReactNode;
  /** What a screen reader hears while a list is on its way ("Loading…"). */
  loadingLabel: string;
  /**
   * What stands between the tabs and the list (the public tab's languages). It stays while its own tab's list waits. It is the drawn
   * tab's, so it goes at once with that tab's cards when the other tab is pressed: kept until the other list came, it held the
   * outline one row lower than the place the outline and the cards then took.
   */
  tools?: ReactNode;
  children: ReactNode;
}) {
  const router = useRouter();
  const [waiting, startTransition] = useTransition();
  useWaitNudge(waiting);
  const [asked, setAsked] = useState<LibraryTab>(tab);
  const shown = waiting ? asked : tab;
  const open = (next: LibraryTab) => (event: MouseEvent<HTMLAnchorElement>) => {
    // A press that opens a new tab or window is the browser's own.
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    setAsked(next);
    startTransition(() => { router.push(TAB_HREF[next]); });
  };
  // The tab's own redraw waits on the tab that is drawn, whichever tab was pressed last: after Back the two can differ.
  const wait = useCallback((redraw: () => void) => { setAsked(tab); startTransition(redraw); }, [tab]);
  const tabLink = (name: LibraryTab, words: string) => (
    <Link aria-current={shown === name ? "page" : undefined} href={TAB_HREF[name]} className={shown === name ? "tab on" : "tab"}
      onClick={open(name)}>
      {words}
    </Link>
  );
  return (
    <LibraryWait.Provider value={wait}>
      <div className="lb-bar">
        <div className="tabs" aria-label={label}>
          {tabLink("yours", yoursLabel)}
          {tabLink("public", publicLabel)}
        </div>
        {waiting ? <span className="lb-busy"><Spinner /></span> : <span className="sm mut" data-library-count="">{count}</span>}
      </div>
      {waiting && asked !== tab ? null : tools}
      {waiting ? <LibraryOutline loadingLabel={loadingLabel} /> : children}
    </LibraryWait.Provider>
  );
}
