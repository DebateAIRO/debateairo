"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from "react";
import { I, Spinner, Tile } from "@/components/ui/kit";
import { PendingMark } from "@/components/ui/PendingMark";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { pageFetch } from "@/lib/pageAccount";
import type { ShareWho } from "@/lib/v4/publicState";

/*
 * What a reader does with a report (UX review finding 40, 16 Dec 2026; the owner picked design B, "On the cover"): "Download PDF" under
 * the report's headline and again at its end, for the newest finished version only (the owner's "only the newest"); Share, which says who
 * can see the report; and More, with Print and the private link. Until a finished version is shown, Share and More stand in the side
 * column. The owner's report page and a public debate's report page draw the same parts.
 */

/** report-f11: the PDF's file name from the route's Content-Disposition (its UTF-8 form first), or null. */
export function pdfFileName(disposition: string | null): string | null {
  if (disposition === null) return null;
  const utf8 = /filename\*=UTF-8''([^;]+)/iu.exec(disposition);
  if (utf8 !== null) {
    try {
      return decodeURIComponent(utf8[1]!.trim());
    } catch {
      // A malformed encoded name: the plain one below.
    }
  }
  return /filename="([^"]+)"/iu.exec(disposition)?.[1] ?? null;
}

/** report-f11: fetches the PDF and saves it as a file without leaving the page; false on any failure (nothing was saved). */
export async function savePdf(href: string, fallbackName: string): Promise<boolean> {
  try {
    const response = await pageFetch(href, { credentials: "same-origin" });
    if (!response.ok || !(response.headers.get("content-type") ?? "").startsWith("application/pdf")) return false;
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = pdfFileName(response.headers.get("content-disposition")) ?? fallbackName;
    link.hidden = true;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return true;
  } catch {
    return false;
  }
}

type PdfState = "IDLE" | "BUSY" | "SAVED" | "FAILED";
/** AGAIN: a copy pressed while the last copy's line stands: the line is emptied and keeps its room until the new one is said. */
type CopyNote = "COPIED" | "COPY_FAILED" | "AGAIN";
/** How long the button says "PDF saved" before it offers the download again. */
const SAVED_MS = 4_000;

export type ReportActs = Readonly<{
  pdf: PdfState;
  save: () => void;
  /**
   * Question 35 A: what a copy said stays until the next press; a second copy empties it first, so it is read out again. The emptied line
   * keeps its room (AGAIN), so what stands under it does not jump up and back within one press.
   */
  note: CopyNote | null;
  copy: (address: string) => void;
  print: () => void;
}>;

/** The PDF's state (shared by its two buttons) and what the last press said. `pdfHref`: the newest finished version's, or null. */
export function useReportActs(pdfHref: string | null, version: number | null): ReportActs {
  const [pdf, setPdf] = useState<PdfState>("IDLE");
  const [note, setNote] = useState<CopyNote | null>(null);
  const saving = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  useEffect(() => {
    if (pdf !== "SAVED") return;
    const timer = window.setTimeout(() => setPdf("IDLE"), SAVED_MS);
    return () => window.clearTimeout(timer);
  }, [pdf]);
  const save = async (): Promise<void> => {
    if (saving.current || pdfHref === null) return;
    saving.current = true;
    setNote(null);
    setPdf("BUSY");
    const saved = await savePdf(pdfHref, `report-version-${version ?? 1}.pdf`);
    saving.current = false;
    if (alive.current) setPdf(saved ? "SAVED" : "FAILED");
  };
  const copy = async (address: string): Promise<void> => {
    setNote((was) => (was === null ? null : "AGAIN"));
    try {
      await navigator.clipboard.writeText(address);
      if (alive.current) setNote("COPIED");
    } catch {
      if (alive.current) setNote("COPY_FAILED");
    }
  };
  return {
    pdf, save: () => void save(), note, copy: (address) => void copy(address),
    print: () => {
      setNote(null);
      window.print();
    }
  };
}

/**
 * The download button. One press makes one PDF: it locks, fades and turns until the file is saved, then says so. It is never natively
 * disabled, so the pressed button keeps its focus. A failure is said under it, with Try again.
 */
export function ReportPdfKey({ acts, catalog }: Readonly<{ acts: ReportActs; catalog: MessageCatalog }>) {
  const key = useRef<HTMLButtonElement>(null);
  const busy = acts.pdf === "BUSY";
  return (
    <div className="rp-keyBox">
      <button ref={key} type="button" className="rp-key" aria-label={t(catalog, "v4.report.downloadPdf")} data-report-pdf={acts.pdf}
        aria-busy={busy ? "true" : undefined} aria-disabled={busy ? "true" : undefined} onClick={acts.save}>
        {/* The three faces lie on each other, so the button keeps its width in every language. */}
        <span data-face="IDLE"><I.download />{t(catalog, "v4.report.downloadPdf")}</span>
        <span data-face="BUSY" aria-hidden="true"><Spinner />{t(catalog, "v4.report.pdfMaking")}</span>
        <span data-face="SAVED" aria-hidden="true"><I.tick />{t(catalog, "v4.report.pdfSaved")}</span>
      </button>
      {acts.pdf === "FAILED" ? (
        <p className="sm" data-report-pdf-failed="">
          {t(catalog, "v4.report.pdfFailed")}{" "}
          <button type="button" className="link rp-plain" onClick={() => {
            // This line goes away with the press: focus moves to the button it stands under.
            key.current?.focus();
            acts.save();
          }}>{t(catalog, "v4.common.retry")}</button>
        </p>
      ) : null}
    </div>
  );
}

/** A small menu: a button that opens a list below it; a press outside, Escape or focus leaving it closes it. */
function ReportMenu({ id, buttonLabel, buttonText, onOpen, children }: Readonly<{
  id: "share" | "more";
  /** The button's accessible name, and the list's. */
  buttonLabel: string;
  buttonText: string;
  onOpen?: () => void;
  children: (close: () => void) => ReactNode;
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
    // The press, not its mousedown: an iPhone sends no mousedown for a tap on plain text or empty page.
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  // Opening puts focus on the first choice there is; Share's words come first, and its choice may come after a read.
  useEffect(() => {
    if (open) list.current?.querySelector<HTMLElement>("button,a[href]")?.focus();
  }, [open]);

  const close = () => {
    setOpen(false);
    toggle.current?.focus();
  };
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Escape" || !open) return;
    event.preventDefault();
    close();
  }
  // UI-11: focus moving outside closes it; a blur with no new target is left to the click handler. So is one onto a part of
  // the page around the menu: every iPhone browser (WebKit) focuses no button or link tapped, but the nearest focusable part
  // around it (the report's article), and closing then would take the choice away before its click comes.
  function onBlur(event: FocusEvent<HTMLDivElement>) {
    const next = event.relatedTarget;
    if (open && next instanceof Node && root.current !== null && !root.current.contains(next) && !next.contains(root.current)) setOpen(false);
  }

  return (
    <div className="rp-share" ref={root} onKeyDown={onKeyDown} onBlur={onBlur} {...{ [`data-report-${id}`]: "" }}>
      <button ref={toggle} type="button" className="btn out sm" aria-expanded={open} aria-controls={listId} aria-label={buttonLabel}
        {...{ [`data-report-${id}-button`]: "" }}
        onClick={() => {
          if (!open) onOpen?.();
          setOpen(!open);
        }}>
        {buttonText}<I.chev />
      </button>
      {open ? (
        <div className={`pop rp-shareList rp-list-${id}`} ref={list} id={listId} role="group" aria-label={buttonLabel}>
          {children(close)}
        </div>
      ) : null}
    </div>
  );
}

/** Who can see the report, said plainly, with the way to show it to someone. */
function WhoPanel({ who, pdfOffered, ownPage, mapHref, onCopy, catalog }: Readonly<{
  /** null: the read is on its way. */
  who: ShareWho | null;
  pdfOffered: boolean;
  /** The owner's own page; else a public debate's report page, whose reports are public by being there. */
  ownPage: boolean;
  mapHref: string;
  onCopy: (publicRef: string) => void;
  catalog: MessageCatalog;
}>) {
  if (who === null) return <p className="sm t2 rp-whoP" data-report-who="LOADING">{t(catalog, "v4.common.loading")}</p>;
  if (who.kind === "UNKNOWN") return <p className="sm t2 rp-whoP" data-report-who="UNKNOWN">{t(catalog, "v4.makePublic.readFailed")}</p>;
  const open = who.kind === "PUBLIC";
  const coming = who.kind === "PRIVATE" && (who.stage?.kind === "WILL_BE_PUBLIC" || who.stage?.kind === "BEING_CHECKED") ? who.stage.kind : null;
  return (
    <div data-report-who={who.kind}>
      <p className="b rp-whoP">{t(catalog, "v4.report.who")}</p>
      <div className="rp-whoRow">
        <Tile icon={open ? "globe" : "lock"} kind={open ? "pair" : ""} size="sm" />
        <div>
          <p className="b">{t(catalog, !open ? "v4.report.whoYou" : ownPage ? "v4.report.whoAnyoneDebate" : "v4.report.whoAnyone")}</p>
          <p className="sm t2">{t(catalog, !open ? "v4.report.whoYouNote" : ownPage ? "v4.report.whoAnyoneNote" : "v4.report.whoPublicNote")}</p>
        </div>
      </div>
      {coming === null ? null : <p className="sm t2 rp-whoP">{t(catalog, `v4.publicMark.${coming}`)}</p>}
      {!open && pdfOffered ? <p className="sm t2 rp-whoP">{t(catalog, "v4.report.sendPdf")}</p> : null}
      {who.kind === "PRIVATE" && who.mayPublish ? (
        <>
          <p className="sm t2 rp-whoP">{t(catalog, "v4.report.orPublic")}</p>
          <Link href={mapHref} data-share="make-public"><I.globe /><span>{t(catalog, "v4.report.makePublicOnMap")}</span><PendingMark /></Link>
        </>
      ) : null}
      {who.kind === "PUBLIC" ? (
        <button type="button" data-share="copy" onClick={() => onCopy(who.publicRef)}><I.link /><span>{t(catalog, "v4.publicMark.copyLink")}</span></button>
      ) : null}
    </div>
  );
}

/**
 * The row: Download PDF (only where `pdf` says this version has one), Share and More, and the one status line. On the cover, or in the
 * side column while no finished version is shown; never in both, so one status line speaks.
 */
export function ReportActsRow({ acts, pdf, readWho, ownPage = false, mapHref, publicAddress, privateAddress = null, printable = true, catalog }: Readonly<{
  acts: ReportActs;
  pdf: boolean;
  /** Read again at each opening of Share, so it never says an old answer. */
  readWho: () => Promise<ShareWho>;
  ownPage?: boolean;
  mapHref: string;
  /** The address Share copies for a public debate. */
  publicAddress: (publicRef: string) => string;
  /** The owner-only address More copies; null: none (a reader of a public debate). */
  privateAddress?: string | null;
  /** There is something to print. */
  printable?: boolean;
  catalog: MessageCatalog;
}>) {
  const [who, setWho] = useState<ShareWho | null>(null);
  const reading = useRef(0);
  const askWho = () => {
    const turn = reading.current += 1;
    setWho(null);
    void readWho().catch((): ShareWho => ({ kind: "UNKNOWN" })).then((read) => { if (reading.current === turn) setWho(read); });
  };
  const full = (address: string) => `${window.location.origin}${address}`;
  // A non-breaking space stands for the line a second copy emptied: it holds the line's height and says nothing.
  const copied = acts.note === null ? null : acts.note === "AGAIN" ? "\u00a0" : t(catalog, acts.note === "COPIED" ? "v4.report.linkCopied" : "v4.report.copyFailed");
  // The button shows its own states; the line says them aloud only.
  const pdfSaid = { IDLE: null, BUSY: "v4.report.pdfMaking", SAVED: "v4.report.pdfSaved", FAILED: "v4.report.pdfFailed" }[acts.pdf];
  return (
    <div className="rp-do rp-noPrint" data-report-acts="">
      <div className="rp-acts">
        {pdf ? <ReportPdfKey acts={acts} catalog={catalog} /> : null}
        <ReportMenu id="share" buttonLabel={t(catalog, "v4.report.shareButton")} buttonText={t(catalog, "v4.report.share")} onOpen={askWho}>
          {(close) => (
            <div aria-live="polite">
              <WhoPanel who={who} pdfOffered={pdf} ownPage={ownPage} mapHref={mapHref} catalog={catalog} onCopy={(publicRef) => {
                close();
                acts.copy(full(publicAddress(publicRef)));
              }} />
            </div>
          )}
        </ReportMenu>
        {printable || privateAddress !== null ? (
          <ReportMenu id="more" buttonLabel={t(catalog, "v4.report.moreButton")} buttonText={t(catalog, "v4.report.more")}>
            {(close) => (
              <>
                {printable ? (
                  <button type="button" data-share="print" onClick={() => {
                    close();
                    acts.print();
                  }}><I.doc /><span>{t(catalog, "v4.report.print")}</span></button>
                ) : null}
                {privateAddress === null ? null : (
                  <button type="button" data-share="private-link" onClick={() => {
                    close();
                    acts.copy(full(privateAddress));
                  }}>
                    <I.lock /><span>{t(catalog, "v4.report.copyPrivate")}<span className="sm t2 rp-sub">{t(catalog, "v4.report.onlyYou")}</span></span>
                  </button>
                )}
              </>
            )}
          </ReportMenu>
        ) : null}
      </div>
      {/* With nothing to show (empty, or the PDF's state said aloud only) the line itself is out of the column's flow (.sr), so it opens
          no gap under the buttons: the cover grew 12px at each press of Download PDF and shrank again (screen flicker check, 1 Jan 2027). */}
      <div className={copied !== null ? "rp-shareNote sm t2" : "rp-shareNote sr"} role="status" data-report-share-status="">
        {copied !== null ? <span>{copied}</span> : pdfSaid === null ? null : <span className="sr">{t(catalog, pdfSaid)}</span>}
      </div>
    </div>
  );
}

/** The end of the newest report: the download again, where the reading ends. `line`: which version it is. */
export function ReportTake({ acts, line, catalog }: Readonly<{ acts: ReportActs; line: string; catalog: MessageCatalog }>) {
  return (
    <div className="panel rp-take rp-noPrint" data-report-take="">
      <div>
        <p className="b">{t(catalog, "v4.report.keep")}</p>
        <p className="sm t2">{line}</p>
      </div>
      <ReportPdfKey acts={acts} catalog={catalog} />
    </div>
  );
}
