"use client";

import Link from "next/link";
import { useEffect, useId, useState, type ReactNode } from "react";
import { t, tPlural, type MessageCatalog } from "@/lib/i18n/translate";
import { I, Tile } from "@/components/ui/kit";
import { digTargetQuestions } from "@/lib/v4/askText";
import { clock24 } from "@/lib/v4/clock";
import {
  digGroupOf,
  dismissDig,
  holdDig,
  markDigFocused,
  startDigWithOneCompany,
  undoDig,
  useDigNotesClaimed,
  useDigUndo,
  waitingDigsOf,
  type DigTypedWords,
  type DigUndoEntry
} from "@/lib/v4/digUndo";
import { cardLabel, firstByOf } from "@/lib/v4/mapLooks";
import type { DigTarget } from "@/lib/v4/types";
import { NOTE_GAP, unDot, V4MapUndoNote, V4MapUndoNotes } from "./V4MapUndoNote";
import { V4OneCompanyNotice } from "./V4OneCompanyNotice";
import { useRoomVariable, type V4UndoNoteState } from "./V4UndoNote";

/*
 * V4 UX fixes (owner picks 3 Nov: dig-d3 B, dig-f7, dig-f8, dig-f10, journey-f21): the dig's words around the shared
 * Undo note (V4UndoNote.tsx), read from the site-wide list of waiting digs (lib/v4/digUndo.ts).
 *  - The note: "Digging into “Mostly renewables” · up to 4% of today [Undo]" (no mode word on Free), then "Starting your
 *    dig…", then "Started 14:31 · You can leave this page." with [See it] unless the person is already on the dig, or the
 *    plain reason it was refused; after Undo, "Cancelled. Your dig did not start." for 4 seconds.
 *  - The panel of the place being dug: "Your dig starts in a few seconds. You can still undo it. [Undo]".
 *  - The site-wide holder (app/debates/layout.tsx) draws the notes on every V4 page that does not draw them in its own bottom
 *    stack (the map page does), so the note travels with the person.
 *  - The report page: "Your dig on “…” starts in a few seconds. Your report will wait for it." (ruling F7).
 * Only the words of a first pick the AIs wrote are marked as AI text: the person's own view and their own wording of a
 * suggestion are theirs.
 */

const QUESTION_MARK = "\u0000question\u0000";
const SHORT_QUESTION = 70;
/** dig-d3 A: at most three lines on a computer and two on a phone; older ones fold to "+N more starting". */
const LINES_WIDE = 3;
const LINES_PHONE = 2;
const NARROW_QUERY = "(max-width: 767px)";

function shorten(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= SHORT_QUESTION ? flat : `${flat.slice(0, SHORT_QUESTION - 1).trimEnd()}…`;
}

/** Whether the first words a dig names were written by the AIs (RULES-14; dig-f20, the map track's one rule, firstByOf). */
function firstIsAi(target: DigTarget): boolean {
  return firstByOf(target) === "AI";
}

/**
 * The first thing a dig looks into, shortened, with its AI mark when the AIs wrote it. A whole path is named by its short
 * label ("Digging into “Mostly renewables”", dig-f8), never by its whole line with its outcome words (map-f25, r2-20 A).
 */
export function DigFirstQuestion(props: Readonly<{ target: DigTarget }>) {
  const first = shorten(props.target.kind === "path" ? cardLabel(props.target.path.line) : digTargetQuestions(props.target)[0] ?? "");
  return <span data-ai-generated={firstIsAi(props.target) ? "true" : undefined}>{first}</span>;
}

/** A sentence of the catalogue with the dig's first question put in at {question}. */
function withQuestion(sentence: string, target: DigTarget): ReactNode {
  const [before = "", after = ""] = sentence.split(QUESTION_MARK);
  return <>{before}<DigFirstQuestion target={target} />{after}</>;
}

/** journey-f15 / f16: one way to write a time on every V4 page ("Started 14:31"). */
function clock(iso: string, locale: string): string {
  return clock24(iso, locale) ?? "";
}

/**
 * The window the note's share is of (public-f14, map-f33): the one the server named for the pressed button when it named
 * one, else the page's own rule (Free's month, every other plan's day).
 */
function digShareKey(entry: DigUndoEntry): string {
  const window = entry.sharePeriod ?? (entry.period === "month" ? "PERSON_MONTH" : "PERSON_DAY");
  return window === "PERSON_DAY" ? "v4.undo.digShare" : `v4.undo.digShare.${window}`;
}

/** "Digging into “…” and 1 more · Thorough · up to 4% of today" (journey-f8: "of this month" on Free). */
function digLabel(entry: DigUndoEntry, catalog: MessageCatalog, locale: string): ReactNode {
  const { target, mode } = entry.dig;
  const more = digTargetQuestions(target).length - 1;
  return (
    <>
      {withQuestion(t(catalog, "v4.dig.digging", { question: QUESTION_MARK }), target)}
      {more > 0 ? <>{" "}{tPlural(catalog, "v4.dig.andMore", more, locale)}</> : null}
      {entry.showMode ? <span className="m4UndoMode">{NOTE_GAP}{t(catalog, `v4.digMode.${mode}`)}</span> : null}
      {entry.sharePercent !== null && entry.sharePercent > 0
        ? <>{NOTE_GAP}{t(catalog, digShareKey(entry), { percent: entry.sharePercent })}</>
        : null}
    </>
  );
}

function noteState(entry: DigUndoEntry): V4UndoNoteState {
  if (entry.phase === "COUNTING") return "counting";
  if (entry.phase === "SENDING") return "sending";
  if (entry.phase === "CANCELLED") return "cancelled";
  return "done";
}

/**
 * Where a started dig can be seen: on its debate's map, at the path it digs (when it digs one). A dig pressed on a public
 * page has no debate of the person's above it: its own page (public-d2's "Open it").
 */
function mapHrefOf(entry: DigUndoEntry, childRunId: string): string {
  if (entry.publicRef !== undefined) return `/debates/${encodeURIComponent(childRunId)}`;
  const base = `/debates/${encodeURIComponent(entry.parentRunId)}`;
  const group = digGroupOf(entry.dig.target);
  return group === "root" ? base : `${base}?path=${encodeURIComponent(group)}`;
}

export type V4DigNotesProps = Readonly<{
  entries: readonly DigUndoEntry[];
  catalog: MessageCatalog;
  locale: string;
  /** A phone: two lines at most, the older one folded. */
  narrow: boolean;
  /** The debate whose map draws these notes (null or absent: not a map page). */
  hereRunId?: string | null;
  /**
   * dig-f10: on the map of the dig's debate (`hereRunId`), [See it] opens the new dig in the panel, and is left out when
   * the person is already on it; anywhere else it is a link to that map.
   */
  onSeeIt?: (entry: DigUndoEntry, childRunId: string) => void;
  /** The dig the person is on (`dig:<run>` selections), so its own note does not offer [See it]. */
  viewingDig?: string | null;
  /** Where focus goes back when the pressed button is gone (a phone's pinned bar swaps it for the note). */
  returnFocus?: () => HTMLElement | null;
}>;

/** What each box of typed words is called: the names their fields had where they were typed. */
const TYPED_LABELS: Readonly<Record<DigTypedWords["of"], string>> = Object.freeze({
  VIEW: "v4.suggest.ownViewLabel", QUESTION: "v4.digBrief.noneLabel", ANSWER: "v4.digBrief.otherLabel"
});

/** What the person typed for a dig whose place went from the page, each in a box to copy from (focus selects it). Nothing is kept anywhere else. */
function DigTypedWordsKept({ typed, catalog }: Readonly<{ typed: readonly DigTypedWords[]; catalog: MessageCatalog }>) {
  const id = useId();
  return (
    <span className="stack g8 m4UndoTyped" data-dig-typed-kept="">
      {typed.map((words, at) => (
        <span className="stack g4" key={`${String(at)}:${words.of}`}>
          <label className="sm b" htmlFor={`${id}-${String(at)}`}>{t(catalog, TYPED_LABELS[words.of])}</label>
          <textarea id={`${id}-${String(at)}`} className="textarea" rows={2} dir="auto" readOnly value={words.text}
            onFocus={(event) => event.currentTarget.select()} />
        </span>
      ))}
    </span>
  );
}

/** The site's dig notes, oldest first, in one note (V4UndoNotes). */
export function V4DigNotes(props: V4DigNotesProps) {
  const { entries, catalog, locale } = props;
  if (entries.length === 0) return null;
  const items = entries.map((entry) => ({
    key: entry.id,
    render: (folded: boolean) => {
      const result = entry.result;
      const started = result?.kind === "STARTED" ? result : null;
      const here = props.hereRunId !== undefined && props.hereRunId !== null && entry.parentRunId === props.hereRunId;
      // A dig kept private, whose page did not take the person to their copy (they were typing elsewhere): the way to the copy.
      const toCopy = started?.privateCopyHref ?? null;
      const seeIt = toCopy !== null ? <Link className="m4UndoLink" href={toCopy} data-private-copy-note-link="">{t(catalog, "v4.privateCopy.openCopy")}</Link>
        : started === null || (here && props.viewingDig === `dig:${started.childRunId}`)
        ? null
        : here && props.onSeeIt !== undefined
          ? (
            <button type="button" className="m4UndoLink" onClick={() => props.onSeeIt?.(entry, started.childRunId)}>
              {t(catalog, "v4.dig.seeIt")}
            </button>
          )
          : <Link className="m4UndoLink" href={mapHrefOf(entry, started.childRunId)}>{t(catalog, "v4.dig.seeIt")}</Link>;
      const doneWords = toCopy !== null ? t(catalog, "v4.privateCopy.startedNote")
        : started !== null
        ? unDot(t(catalog, "v4.dig.started", { time: clock(started.startedAt, locale) }))
        : result?.kind === "REFUSED" ? result.message : "";
      // Only one company's AIs can be reached: the notice in place of the outcome, with "Start with one company" (the same dig again)
      // and "Try again later" (the note goes; nothing started).
      const oneCompany = result?.kind === "REFUSED" && result.oneCompany !== undefined;
      const typed = result?.kind === "REFUSED" ? result.typed ?? [] : [];
      // V4C-4, as Close: a press that takes the note's buttons away with focus on them gives focus back where the note's Undo would have.
      const focusBack = (): void => {
        if ((document.activeElement?.closest(".m4Undo") ?? null) !== null) props.returnFocus?.()?.focus();
      };
      const doneLine = oneCompany
        ? <V4OneCompanyNotice kind="dig" onStart={() => { focusBack(); startDigWithOneCompany(entry.id); }}
          onLater={() => { focusBack(); dismissDig(entry.id); }} catalog={catalog} />
        : <>{doneWords}{seeIt === null ? null : <>{" "}{seeIt}</>}
          {typed.length === 0 ? null : <DigTypedWordsKept typed={typed} catalog={catalog} />}</>;
      return (
        <V4MapUndoNote
          state={noteState(entry)}
          label={digLabel(entry, catalog, locale)}
          sendsAt={entry.dig.sendsAt}
          onUndo={() => void undoDig(entry.id)}
          undoLabel={t(catalog, "v4.dig.undo")}
          undoName={t(catalog, "v4.dig.undoLabel")}
          stillLine={t(catalog, "v4.undo.still")}
          announce={t(catalog, "v4.undo.announceDig")}
          sendingLine={t(catalog, entry.slow ? "v4.undo.sendingSlow" : "v4.undo.sendingDig")}
          confirmedLine={t(catalog, "v4.undo.cancelled")}
          doneLine={doneLine}
          doneAnnounce={oneCompany ? `${t(catalog, "v4.oneCompany.ask.title")} ${doneWords}` : doneWords}
          onClose={() => {
            // V4C-4 (keyboard audit 2026-11-12): Close takes the note away with focus on it; on the map, focus goes back where
            // the note's Undo would have given it (else the site's focus guard keeps the place).
            if ((document.activeElement?.closest(".m4Undo") ?? null) !== null) props.returnFocus?.()?.focus();
            dismissDig(entry.id);
          }}
          closeLabel={t(catalog, "v4.dig.close")}
          takeFocus={!entry.focused}
          onFocusTaken={() => markDigFocused(entry.id)}
          // V4C-13: a started note's See it and Close do not time out while focus is in the note.
          onHold={(held) => holdDig(entry.id, held)}
          {...(props.returnFocus === undefined ? {} : { returnFocus: props.returnFocus })}
          // A note that holds the one-company notice or typed words is never folded: folded, they would be hidden yet still in the tab order.
          folded={oneCompany || typed.length > 0 ? false : folded}
        />
      );
    }
  }));
  return (
    <V4MapUndoNotes
      items={items}
      max={props.narrow ? LINES_PHONE : LINES_WIDE}
      foldOlder={props.narrow}
      moreLabel={(count) => t(catalog, "v4.undo.more", { count })}
    />
  );
}

/**
 * dig-f8 / dig-d3 B: the line where the dig was pressed, while it waits (MapDigUndo: the panel's foot says it beside the clock
 * tile of the engine, `.mp-tHead`). Its Undo is the same as the note's.
 */
export function V4DigStartingLine(props: Readonly<{ entry: DigUndoEntry; onUndo: (id: number) => void; catalog: MessageCatalog }>) {
  const { entry, catalog } = props;
  if (entry.phase === "SENDING") {
    return (
      <div className="mp-tHead mp-sStarting">
        <Tile icon="clock" kind="pair" size="sm" />
        <p className="sm b m4PanelHint m4DigStarting" role="status">{t(catalog, entry.slow ? "v4.undo.sendingSlow" : "v4.undo.sendingDig")}</p>
      </div>
    );
  }
  return (
    <div className="mp-tHead mp-sStarting">
      <Tile icon="clock" kind="pair" size="sm" />
      <p className="sm b m4PanelHint m4DigStarting">
        {t(catalog, "v4.panel.digStarting")}{" "}
        <button type="button" className="link mp-sLinkBtn m4DigStartingUndo" aria-label={t(catalog, "v4.dig.undoLabel")} onClick={() => props.onUndo(entry.id)}>
          {t(catalog, "v4.dig.undo")}
        </button>
      </p>
    </div>
  );
}

function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia(NARROW_QUERY);
    const update = (): void => setNarrow(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return narrow;
}

/**
 * dig-d3 A: the site-wide holder, in app/debates/layout.tsx. On a V4 page that does not draw the notes itself (the report,
 * the ask page, a page loading), the waiting digs keep their note and their Undo, bottom-left on a computer.
 */
export function V4DigUndoHost(props: Readonly<{ catalog: MessageCatalog; locale: string }>) {
  const entries = useDigUndo();
  const claimed = useDigNotesClaimed();
  const narrow = useNarrow();
  // V4C-12 (keyboard audit 2026-11-12): the note is fixed at the window's foot; its real height is the window's room there.
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  useRoomVariable(host, "--v4-undo-room");
  if (claimed || entries.length === 0) return null;
  return (
    <div className="mp-sHost m4UndoHost" ref={setHost}>
      <V4DigNotes entries={entries} catalog={props.catalog} locale={props.locale} narrow={narrow} />
    </div>
  );
}

/** The report page says it will wait for a dig still in its Undo window (or being sent). */
export function V4ReportDigWait(props: Readonly<{ runId: string; catalog: MessageCatalog }>) {
  const entries = useDigUndo();
  const waiting = waitingDigsOf(entries, props.runId);
  if (waiting.length === 0) return null;
  return (
    <div className="note tell mp-sNoPrint m4RepDigWait m4RepNoPrint" role="status">
      <I.clock />
      <div>
      {waiting.map((entry) => (
        <p key={entry.id} className="m4RepNote">
          {withQuestion(t(props.catalog, "v4.report.digWait", { question: QUESTION_MARK }), entry.dig.target)}
        </p>
      ))}
      </div>
    </div>
  );
}
