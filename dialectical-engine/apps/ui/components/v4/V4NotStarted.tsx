"use client";

import { useEffect, useId, useRef, useState } from "react";
import { SAVED_QUESTION_LIMITS, type SavedQuestionSummary } from "@debateai/contract";
import { CardGo, Note, Tile } from "@/components/ui/kit";
import { V4TitleFade } from "@/components/v4/V4TitleFade";
import { V4UndoNote } from "@/components/v4/V4UndoNote";
import { formatDate, t, type MessageCatalog } from "@/lib/i18n/translate";
import { DIG_UNDO_MS } from "@/lib/v4/digUndo";
import type { WaitingDelete } from "@/lib/v4/useSavedQuestion";

/*
 * V4 start step, Task 76f (owner cards "Where shown" and "How long"; answer S3 A; saved-questions spec 2026-11-04 §3.4): "Not
 * started yet" on step 1, under the question box and its lines, above "Your maps". Each question the account keeps shows its
 * first line (two lines at most, cut by the page's styles), the day it was last saved, Pick up and Delete. The newest 5 show; with more,
 * "Show all (n)" shows the rest in the same place. Nothing shows without an item.
 */

/**
 * The day a question was last saved, in the page's language ("22 Oct"); nothing for a date the page cannot read. Review (wave
 * 16): through translate.ts's formatDate, so every English page writes the day first (the owner's answer Q5 B, 5 Nov).
 */
function dayOf(iso: string, locale: string): string {
  const when = new Date(iso);
  if (Number.isNaN(when.valueOf())) return "";
  return formatDate(locale, when, { day: "numeric", month: "short" });
}

export function V4NotStarted(props: Readonly<{
  items: readonly SavedQuestionSummary[];
  locale: string;
  catalog: MessageCatalog;
  onPickUp(id: string): void;
  onDelete(item: SavedQuestionSummary): void;
}>) {
  const { items, locale, catalog } = props;
  const ids = useId();
  const [all, setAll] = useState(false);
  // Keyboard audit 2026-11-12 (V4A-3): "Show all (n)" goes once pressed; focus goes to the first question it showed.
  const list = useRef<HTMLUListElement>(null);
  const showedAll = useRef(false);
  useEffect(() => {
    if (!all || !showedAll.current) return;
    showedAll.current = false;
    list.current?.querySelectorAll<HTMLElement>(".a4NotStartedPickUp")[SAVED_QUESTION_LIMITS.shown]?.focus();
  }, [all]);
  if (items.length === 0) return null;
  const shown = all ? items : items.slice(0, SAVED_QUESTION_LIMITS.shown);
  // The redesign (10-ask.js, Ask): a question typed and left is an open slot (.card.dash); Pick up is the card's stretched
  // press, Delete its own button on top of it. The a4NotStarted* classes are hooks (useSavedQuestion, tests), styled by nothing.
  return (
    <section className="stack g12 a4NotStarted" aria-labelledby={`${ids}-title`}>
      <h2 id={`${ids}-title`} className="h-sec ak-head a4NotStartedTitle"><Tile icon="pencil" kind="ask" size="sm" />{t(catalog, "v4.saved.title")}</h2>
      <ul ref={list} className="cards a4NotStartedList">
        {shown.map((item, at) => (
          <li key={item.id} className="card tight dash ak-ns a4NotStartedItem" data-saved-id={item.id} data-saved-line="">
            <span className="row between top nowrap g16">
              <span id={`${ids}-q${at}`} className="q grow ak-q2 a4NotStartedQuestion" dir="auto" title={item.question}><V4TitleFade text={item.question} lines={2} /></span>
              <CardGo />
            </span>
            <span className="row between g8">
              <span className="sm mut a4NotStartedDay">{dayOf(item.saved_at, locale)}</span>
              <span className="ak-rowL sm">
                <button type="button" className="link cardLink a4NotStartedPickUp" data-saved-pick-up="" aria-describedby={`${ids}-q${at}`} onClick={() => props.onPickUp(item.id)}>
                  {t(catalog, "v4.saved.pickUp")}
                </button>
                <button type="button" className="link ak-del a4NotStartedDelete" data-saved-delete="" aria-describedby={`${ids}-q${at}`} onClick={() => props.onDelete(item)}>
                  {t(catalog, "v4.saved.delete")}
                </button>
              </span>
            </span>
          </li>
        ))}
      </ul>
      {all || items.length <= SAVED_QUESTION_LIMITS.shown ? null : (
        <button type="button" className="link sm ak-linkBtn a4NotStartedAll" onClick={() => {
          showedAll.current = true;
          setAll(true);
        }}>
          {t(catalog, "v4.saved.showAll", { count: items.length })}
        </button>
      )}
    </section>
  );
}

/**
 * Each Delete waiting out its Undo window (useSavedDeletes), in the shared Undo note ("Deleted “…”", Undo, the shrinking line);
 * a note goes once its window ends. One the site has not taken by then says so, for as long as the page keeps sending it. The same note and the same words on the ask page and on "My questions"; the page
 * draws it right after "Not started yet".
 */
export function V4SavedDeleteNotes(props: Readonly<{
  waiting: readonly WaitingDelete[];
  catalog: MessageCatalog;
  onUndo(id: string): void;
  /** Keyboard focus came into a note (true) or left it (false): useSavedDeletes's `holdDelete`. */
  onHold(id: string, held: boolean): void;
}>) {
  const { catalog } = props;
  return (
    <>
      {props.waiting.filter((one) => !one.sent).map((one) => (
        <V4UndoNote
          key={one.item.id}
          state="counting"
          label={t(catalog, "v4.saved.deleted", { question: one.item.question })}
          sendsAt={one.sendsAt}
          durationMs={DIG_UNDO_MS}
          onUndo={() => props.onUndo(one.item.id)}
          onHold={(held) => props.onHold(one.item.id, held)}
          undoLabel={t(catalog, "v4.start.undo")}
          stillLine={t(catalog, "v4.saved.deleteStill")}
          announce={t(catalog, "v4.saved.deleteAnnounce")}
          sendingLine={t(catalog, "v4.saved.deleteStill")}
          confirmedLine={t(catalog, "v4.saved.deleteStill")}
        />
      ))}
      {props.waiting.filter((one) => one.sent).map((one) => (
        <Note key={one.item.id} kind="ask" role="status">{t(catalog, "v4.saved.deleteTrying", { question: one.item.question })}</Note>
      ))}
    </>
  );
}
