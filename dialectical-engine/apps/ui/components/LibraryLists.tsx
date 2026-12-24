"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useState, useTransition, type MouseEvent, type ReactNode } from "react";
import { Spinner } from "@/components/ui/kit";

type LibraryTab = "yours" | "public";

const TAB_HREF: Readonly<Record<LibraryTab, string>> = { yours: "/?tab=yours", public: "/?tab=public" };

/**
 * A part over the list that redraws it (the Debates library's languages): it hands its redraw here, and the list waits as it does
 * for a tab, the spinner where the count was and the cards' outline until the list arrives. Null outside the library.
 */
export const LibraryWait = createContext<((redraw: () => void) => void) | null>(null);

/** The widths of a waiting card's lines: a question of two lines, its totals line, and its state at the foot. */
const WAITING_LINES: readonly (readonly [height: number, width: string])[] = [[18, "82%"], [18, "54%"], [12, "64%"], [12, "30%"]];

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
  /** What stands between the tabs and the list (the public tab's languages); it stays while the list waits. */
  tools?: ReactNode;
  children: ReactNode;
}) {
  const router = useRouter();
  const [waiting, startTransition] = useTransition();
  const [asked, setAsked] = useState<LibraryTab>(tab);
  const shown = waiting ? asked : tab;
  const open = (next: LibraryTab) => (event: MouseEvent<HTMLAnchorElement>) => {
    // A press that opens a new tab or window is the browser's own.
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    setAsked(next);
    startTransition(() => { router.push(TAB_HREF[next]); });
  };
  const wait = useCallback((redraw: () => void) => { startTransition(redraw); }, []);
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
      {tools}
      {waiting ? (
        <div className="lb-wait" data-library-waiting="">
          <p className="sr" role="status">{loadingLabel}</p>
          <ul className="cards two" aria-hidden="true">
            {[0, 1, 2, 3].map((card) => (
              <li key={card} className="card lb-card">
                {WAITING_LINES.map(([height, width], line) => (
                  <span key={line} className="sk" style={{ height, width }} />
                ))}
              </li>
            ))}
          </ul>
        </div>
      ) : children}
    </LibraryWait.Provider>
  );
}
