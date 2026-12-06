"use client";

import Link from "next/link";
import { PendingMark } from "@/components/ui/PendingMark";
import { useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from "react";
import { I, Tile } from "@/components/ui/kit";
import { t, type MessageCatalog } from "@/lib/i18n/translate";

/*
 * report-f12 (owner screen review, 3 Nov 2026): the report's own controls. "Back to the map" on the start side; "Share"
 * (Download PDF, Print, Copy link) with a separate "Print" pill; no level menu (the owner's reading-level ruling, 5 Nov: the
 * level is chosen only when asking). No quota share on the report (row D cut it). What a Share choice is doing is said in one
 * status line ("Making your PDF…", "Link copied.").
 *
 * The redesign (build/app/screens/22-report.js, 28 Nov 2026): these are the parts of the report's side column. The top bar
 * is the app's one bar (components/TopBar.tsx: the account menu is there, so the report draws none of its own, and no
 * "Open in the classic view", question 12 B), and the side column holds the way back (a living link with the map's
 * two-sided tile), where the reader is, the versions, and Share and Print as two outlined pills. The four steps open the
 * document, with "Your report" marked and "The map" a link back.
 */

/** One Share choice. */
export type ReportShareItem = Readonly<{ id: string; label: string; onSelect: () => void }>;

/** A small menu: a button that opens a list below it; a click outside, Escape or focus leaving it closes it. */
function ShareMenu({ buttonLabel, buttonText, title, children }: Readonly<{
  /** The button's accessible name. */
  buttonLabel: string;
  buttonText: string;
  /** The list's name (read out). */
  title: string;
  children: (close: (refocus: boolean) => void) => ReactNode;
}>) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const listId = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (root.current !== null && event.target instanceof Node && !root.current.contains(event.target)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  // Opening puts focus on a pressed choice, else the first one (Share's choices are never pressed: its first).
  useEffect(() => {
    if (!open) return;
    (list.current?.querySelector<HTMLButtonElement>("[aria-pressed=\"true\"]") ?? list.current?.querySelector<HTMLButtonElement>("button"))?.focus();
  }, [open]);

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) toggle.current?.focus();
  };
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Escape" || !open) return;
    event.preventDefault();
    close(true);
  }
  // UI-11: focus moving outside closes it; a blur with no new target is left to the click handler.
  function onBlur(event: FocusEvent<HTMLDivElement>) {
    const next = event.relatedTarget;
    if (open && next instanceof Node && root.current !== null && !root.current.contains(next)) setOpen(false);
  }

  return (
    <div className="rp-share" ref={root} onKeyDown={onKeyDown} onBlur={onBlur} data-report-share="">
      <button
        ref={toggle}
        type="button"
        className="btn out sm"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={buttonLabel}
        data-report-share-button=""
        onClick={() => setOpen((value) => !value)}
      >
        {buttonText}<I.chev />
      </button>
      {open ? (
        <div className="pop rp-shareList" ref={list} id={listId} role="group" aria-label={title}>
          {children(close)}
        </div>
      ) : null}
    </div>
  );
}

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

/** Share and Print, and the one status line that says what a Share choice is doing. */
export function ReportShare({ catalog, share, status }: Readonly<{
  catalog: MessageCatalog;
  /** The Share choices in their order; none: no Share button. */
  share: readonly ReportShareItem[];
  /** What a Share choice is doing, or null. */
  status: ReactNode;
}>) {
  const print = share.find((item) => item.id === "print");
  return (
    <>
      {share.length === 0 ? null : (
        <div className="rp-acts">
          <ShareMenu buttonLabel={t(catalog, "v4.report.shareButton")} buttonText={t(catalog, "v4.report.share")} title={t(catalog, "v4.report.shareButton")}>
            {(close) => share.map((item) => (
              <button
                key={item.id}
                type="button"
                data-share={item.id}
                onClick={() => {
                  close(true);
                  item.onSelect();
                }}
              >
                {item.label}
              </button>
            ))}
          </ShareMenu>
          {print === undefined ? null : (
            <button type="button" className="btn out sm" data-report-print="" onClick={print.onSelect}>{print.label}</button>
          )}
        </div>
      )}
      <div className="rp-shareNote sm t2" role="status" data-report-share-status="">{status}</div>
    </>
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
