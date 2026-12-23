"use client";

import { useEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from "react";
import { DIG_UNDO_MS } from "@/lib/v4/digUndo";
import { focusIsLost, isFocusParked } from "@/lib/focusGuard";
import { cx } from "@/components/ui/kit";

/*
 * THE Undo note of the V4 pages: one look, one Undo window, one confirmation. It only shows and offers; whoever owns the
 * thing that waits decides when it is sent and passes plain words in, so a dig, a Start or any later Undo looks and behaves
 * the same:
 *  - A quiet line under the words shrinks over the Undo window; no ticking number. With reduced motion the line stands
 *    still and a few words say it instead ("Starts in a few seconds").
 *  - dig-f7: focus moves to Undo when the note appears, Esc undoes, a screen reader hears one line once, and focus goes
 *    back where it was after Undo or the send.
 *  - After the Undo window the note says it is starting until the outcome, so there is no gap; after Undo it says
 *    "Cancelled. Your debate did not start." (the caller removes it after a few seconds).
 * The note draws no position of its own: the page places it (under the question on the ask page's waiting map, after
 * "Not started yet" on the ask page and on "My questions").
 * The redesign (28 Nov 2026): it is the design's dig toast (MapDigUndo's `.toast.mp-undo`, the same look as the map's
 * V4MapUndoNote); where the old note wrote " · " before the line it adds ("Starts in a few seconds"), the design ends a
 * sentence instead.
 */

/**
 * What goes between the note's words and the line after them: those lines are sentences of their own, so a full stop, or
 * only a space when the words already end one.
 */
function sentenceGap(words: ReactNode): string {
  return typeof words === "string" && /[.!?…]\s*$/u.test(words) ? " " : ". ";
}

/** How long the line shrinks when the caller does not say: the site's one Undo window, so it ends as the send starts. */
export const UNDO_NOTE_MS = DIG_UNDO_MS;

export type V4UndoNoteState = "counting" | "sending" | "cancelled" | "done";

export type V4UndoNoteProps = Readonly<{
  state: V4UndoNoteState;
  /** What waits, in the page's words (the caller marks any AI text inside). Shown while counting and sending. */
  label: ReactNode;
  /** When it is sent (ms since the epoch); the line shrinks from `sendsAt - durationMs` to `sendsAt`. */
  sendsAt: number;
  durationMs?: number;
  onUndo: () => void;
  /** The visible word ("Undo"). */
  undoLabel: string;
  /** The button's spoken name ("Undo this dig"); the visible word when absent. */
  undoName?: string;
  /** With reduced motion the line stands still and these words say it instead ("Starts in a few seconds"). */
  stillLine: string;
  /** Read out once, when the note takes focus ("Your dig starts in a few seconds. Undo is selected."). */
  announce: string;
  /** After the Undo window, until the outcome ("Starting your dig…"). */
  sendingLine: string;
  /** After Undo ("Cancelled. Your dig did not start."). */
  confirmedLine: string;
  /** state "done": the outcome (it may hold a link or a button); `doneAnnounce` is what a screen reader hears. */
  doneLine?: ReactNode;
  doneAnnounce?: string;
  /** A close button on a settled note (cancelled or done). */
  onClose?: () => void;
  closeLabel?: string;
  /** dig-f7: move focus to Undo when the note appears (default true). False on a page the note travelled to. */
  takeFocus?: boolean;
  onFocusTaken?: () => void;
  /**
   * Where focus goes back after Undo or the send when what had focus as the note appeared (the pressed button) is no
   * longer on the page (a phone's pinned bar swaps its button for the note).
   */
  returnFocus?: () => HTMLElement | null;
  /** An older note on a phone, folded to one line: its words and Undo, no line. */
  folded?: boolean;
  /**
   * Keyboard audit 2026-11-12 (V4C-13): told true when keyboard focus comes into the note and false when it leaves (or the
   * note goes), so whoever times the note out can wait while someone is using it.
   */
  onHold?: (held: boolean) => void;
}>;

/**
 * Keyboard audit 2026-11-12 (V4B-V1, WCAG 2.4.11): an element's real height as a room variable on the page root while it is
 * on screen, so the window's scroll padding (app/design/screens/12-map.css; V4WhereBar, V4DigUndoHost) keeps a focused control clear of it.
 */
export function useRoomVariable(element: HTMLElement | null, name: string): void {
  useEffect(() => {
    if (element === null) return;
    const root = document.documentElement;
    const set = (): void => root.style.setProperty(name, `${Math.ceil(element.getBoundingClientRect().height)}px`);
    set();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(set) : null;
    observer?.observe(element);
    return () => {
      observer?.disconnect();
      root.style.removeProperty(name);
    };
  }, [element, name]);
}

function focusable(element: Element | null): element is HTMLElement {
  return element instanceof HTMLElement && element !== document.body && !isFocusParked(element) && element.isConnected;
}

export function V4UndoNote(props: V4UndoNoteProps) {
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
    // A second run of this effect (React's development check) finds focus already on Undo: keep the first answer.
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
  // A control that went away with focus on it fires no blur everywhere: after each draw, a hold with no focus inside ends.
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

  // The redesign (build/app/screens/12-map.js, MapDigUndo: `.toast.mp-undo`, styled in app/design/screens/12-map.css): the
  // words and Undo on one row, the quiet line under them. The v4Undo* classes are hooks (tests, 20-lists-report.css's place on
  // "My questions"), styled by nothing of their own.
  const folded = props.folded === true;
  const counting = state === "counting";
  const words: ReactNode = counting || state === "sending"
    ? (
      <>
        {props.label}
        {counting
          ? <span className="mp-sStill v4UndoStill">{sentenceGap(props.label)}{props.stillLine}</span>
          : <span className="v4UndoSending">{sentenceGap(props.label)}{props.sendingLine}</span>}
      </>
    )
    : state === "cancelled" ? props.confirmedLine : props.doneLine;
  const settledClose = !counting && state !== "sending" && props.onClose !== undefined && props.closeLabel !== undefined;
  return (
    <div
      ref={rootRef}
      className={cx("toast mp-undo mp-sToast v4Undo", `v4Undo-${state}`, folded && "mp-sFolded v4UndoFolded")}
      onKeyDown={onKeyDown}
      onFocus={onFocus}
      onBlur={onBlur}
    >
      <span className="sr" role="status">{spoken}</span>
      <span className="row between g16 nowrap">
        <span className="mp-sToastText v4UndoText">{words}</span>
        {counting ? (
          <button
            ref={undoRef}
            type="button"
            className="v4UndoBtn"
            aria-label={props.undoName ?? props.undoLabel}
            onClick={props.onUndo}
          >
            {props.undoLabel}
          </button>
        ) : null}
        {settledClose ? <button type="button" className="v4UndoBtn" onClick={props.onClose}>{props.closeLabel}</button> : null}
      </span>
      {counting && !folded ? (
        <span
          className="mp-undoLine mp-sLine v4UndoLine v4UndoLineFill"
          aria-hidden="true"
          style={{ animationDuration: `${durationMs}ms`, animationDelay: `-${elapsed}ms` }}
        />
      ) : null}
    </div>
  );
}

/**
 * Several waiting things in one note (dig-d3 A): each line with its own Undo and its own line, newest last. At most
 * `max` lines; older ones fold to "+N more starting", which opens them. `foldOlder` (a phone): the lines above the
 * newest are folded to one line each.
 */
export function V4UndoNotes(props: Readonly<{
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
    <div className={cx("mp-sNotes v4UndoNotes", props.className)}>
      {hidden > 0 ? (
        <button type="button" className="toast mp-sMore v4UndoMore" aria-expanded="false" onClick={() => setOpen(true)}>
          {props.moreLabel(hidden)}
        </button>
      ) : null}
      {shown.map((item, index) => (
        <div key={item.key} className="mp-sNotesItem v4UndoNotesItem">
          {item.render(props.foldOlder === true && index < shown.length - 1)}
        </div>
      ))}
    </div>
  );
}
