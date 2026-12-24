"use client";

import { useEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from "react";
import { focusIsLost, isFocusParked } from "@/lib/focusGuard";
import { cx } from "@/components/ui/kit";
import { UNDO_NOTE_MS, type V4UndoNoteProps } from "./V4UndoNote";

/*
 * The map group's Undo note, drawn as the redesign's toast (build/app/screens/12-map.js, MapDigUndo: `.toast.mp-undo`): the
 * sentence and its Undo on one row, the quiet line under them that shrinks over the Undo window. It behaves exactly as the
 * shared V4UndoNote (the ask group's; its props are the same): focus moves to Undo when the note appears and goes back after
 * Undo or the send, Esc undoes, a screen reader hears one line once, focus inside holds a settled note, and with reduced
 * motion the line stands still and a few words say it instead. The dig notes (V4DigUndo), "Picks cleared" and a stopped
 * question's Continue use it, so every note on the map page has the design's one look.
 * Where the catalogue writes " · " between the parts of a note, the design writes a comma: the parts are joined that way.
 */

/** Where the design writes a comma between the parts of a note (" · " in the catalogue). */
export const NOTE_GAP = ", ";

/**
 * A catalogue line with " · " between its parts, as the design writes it (no middle dots in visible words): a comma before a
 * part that goes on the sentence ("Taking a short break, continues about 14:00"), a full stop before one that starts a new
 * sentence ("Started 14:31. You can leave this page.").
 */
export function unDot(text: string): string {
  return text.replace(/\s+·\s+(\S)/gu, (_match, next: string) =>
    (next !== next.toLowerCase() && next === next.toUpperCase() ? `. ${next}` : `${NOTE_GAP}${next}`));
}

/** A catalogue word without the arrow it carries ("Next change ›"): the design draws the chevron as an icon instead. */
export function noArrow(text: string): string {
  return text.replace(/\s*[›‹▸▾→←]\s*/gu, " ").trim();
}

/**
 * What goes between a note's words and the line after them ("Starts in a few seconds", "Starting your dig…"): those lines are
 * sentences of their own, so a full stop, or only a space when the words already end one.
 */
function sentenceGap(words: ReactNode): string {
  if (words === null) return "";
  return typeof words === "string" && /[.!?…]\s*$/u.test(words) ? " " : ". ";
}

function focusable(element: Element | null): element is HTMLElement {
  return element instanceof HTMLElement && element !== document.body && !isFocusParked(element) && element.isConnected;
}

export function V4MapUndoNote(props: V4UndoNoteProps & Readonly<{ className?: string }>) {
  const { state, durationMs = UNDO_NOTE_MS, takeFocus = true } = props;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const undoRef = useRef<HTMLButtonElement | null>(null);
  const backTo = useRef<HTMLElement | null>(null);
  const counted = useRef(state === "counting");
  // Kept once: a note drawn again on another page carries on from where its line had got to.
  const [elapsed] = useState(() => Math.min(durationMs, Math.max(0, Date.now() - (props.sendsAt - durationMs))));
  const [spoken, setSpoken] = useState("");
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });

  // dig-f7: focus moves to Undo once, and a screen reader hears one line (set after the region exists, so it is read).
  useEffect(() => {
    const now = latest.current;
    if (state !== "counting" || !takeFocus) return;
    const before = document.activeElement;
    if (focusable(before) && !(rootRef.current?.contains(before) ?? false)) backTo.current = before;
    undoRef.current?.focus();
    setSpoken(now.announce);
    now.onFocusTaken?.();
    // Only when the note first appears (its later states keep the focus rules below).
  }, []);

  // Once it no longer counts, focus goes back where it was, if it was on the note (or got lost with the Undo button).
  useEffect(() => {
    const now = latest.current;
    if (state === "counting") {
      counted.current = true;
      return;
    }
    if (state === "cancelled") setSpoken(now.confirmedLine);
    if (state === "done" && now.doneAnnounce !== undefined) setSpoken(now.doneAnnounce);
    if (!counted.current) return;
    counted.current = false;
    const active = document.activeElement;
    const lost = focusIsLost() || (rootRef.current?.contains(active) ?? false);
    if (!lost) return;
    const target = focusable(backTo.current) ? backTo.current : now.returnFocus?.() ?? null;
    if (focusable(target)) target.focus();
  }, [state]);

  // V4C-13: focus inside the note holds it; leaving it (or the note going away) lets it go.
  const holding = useRef(false);
  const hold = (held: boolean): void => {
    if (holding.current === held) return;
    holding.current = held;
    latest.current.onHold?.(held);
  };
  useEffect(() => () => {
    if (holding.current) latest.current.onHold?.(false);
  }, []);
  useEffect(() => {
    if (holding.current && !(rootRef.current?.contains(document.activeElement) ?? false)) hold(false);
  });
  const onFocus = (): void => hold(true);
  const onBlur = (event: FocusEvent<HTMLDivElement>): void => {
    const next = event.relatedTarget;
    if (!(next instanceof Node) || !event.currentTarget.contains(next)) hold(false);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== "Escape" || state !== "counting") return;
    // Esc undoes, and is not also taken by a dialog around the note (the phone map closes on Esc).
    event.preventDefault();
    event.stopPropagation();
    props.onUndo();
  };

  const folded = props.folded === true;
  const counting = state === "counting";
  const words: ReactNode = counting || state === "sending"
    ? (
      <>
        {props.label}
        {counting
          ? <span className="mp-sStill m4UndoStill">{sentenceGap(props.label)}{props.stillLine}</span>
          : <span className="m4UndoSending">{sentenceGap(props.label)}{props.sendingLine}</span>}
      </>
    )
    : state === "cancelled" ? props.confirmedLine : props.doneLine;
  const settledClose = !counting && state !== "sending" && props.onClose !== undefined && props.closeLabel !== undefined;
  return (
    <div
      ref={rootRef}
      className={cx("toast mp-undo mp-sToast m4Undo", `m4Undo-${state}`, folded && "mp-sFolded m4UndoFolded", props.className)}
      onKeyDown={onKeyDown}
      onFocus={onFocus}
      onBlur={onBlur}
    >
      <span className="sr" role="status">{spoken}</span>
      <span className="row between g16 nowrap">
        <span className="mp-sToastText m4UndoText">{words}</span>
        {counting ? (
          <button
            ref={undoRef}
            type="button"
            className="m4UndoBtn"
            aria-label={props.undoName ?? props.undoLabel}
            onClick={props.onUndo}
          >
            {props.undoLabel}
          </button>
        ) : null}
        {settledClose ? <button type="button" className="m4UndoBtn" onClick={props.onClose}>{props.closeLabel}</button> : null}
      </span>
      {counting && !folded ? (
        <span
          className="mp-undoLine mp-sLine m4UndoLine m4UndoLineFill"
          aria-hidden="true"
          style={{ animationDuration: `${durationMs}ms`, animationDelay: `-${elapsed}ms` }}
        />
      ) : null}
    </div>
  );
}

/**
 * Several waiting things in one place (dig-d3 A), each its own toast, newest last. At most `max`; older ones fold to "+N more",
 * which opens them. `foldOlder` (a phone): the toasts above the newest are folded to one line each.
 */
export function V4MapUndoNotes(props: Readonly<{
  items: readonly Readonly<{ key: string | number; render: (folded: boolean) => ReactNode }>[];
  max: number;
  foldOlder?: boolean;
  moreLabel: (count: number) => string;
  className?: string;
}>) {
  const { items, max } = props;
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (items.length <= max) setOpen(false);
  }, [items.length, max]);
  if (items.length === 0) return null;
  const hidden = open || items.length <= max ? 0 : items.length - Math.max(1, max - 1);
  const shown = items.slice(hidden);
  return (
    <div className={cx("mp-sNotes m4UndoNotes", props.className)}>
      {hidden > 0 ? (
        <button type="button" className="toast mp-sMore m4UndoMore" aria-expanded="false" onClick={() => setOpen(true)}>
          {props.moreLabel(hidden)}
        </button>
      ) : null}
      {shown.map((item, index) => (
        <div key={item.key} className="mp-sNotesItem m4UndoNotesItem">
          {item.render(props.foldOlder === true && index < shown.length - 1)}
        </div>
      ))}
    </div>
  );
}
