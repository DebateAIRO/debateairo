"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  ContractHttpError, personHalfOf, savedQuestionDocFits, type ContractClient, type SavedQuestionDoc, type SavedQuestionSummary
} from "@debateai/contract";
import { focusIsLost } from "../focusGuard.js";
import { signInHasEnded } from "../signInEnded.js";
import { pressNow, pressStillGoes, wordsAreTheirs, type Press } from "../signInAgain.js";
import { DIG_UNDO_MS } from "./digUndo.js";
import { SAVE_PAUSE_MS } from "./savedQuestion.js";

/*
 * V4 start step, Task 76f (saved-questions spec 2026-11-04 §3.3; owner cards "When saved" and "How long"; answers S1 A, S2 A,
 * S3 A): the save queue of the question the account keeps. Once the page says saving may go (`enabled`: signed in, the start
 * step on the site, the consent given, step 2 shown and its check passed, no language offer waiting), the first save is one
 * POST of the document as it stands; then each change goes as one PUT of the whole document, at once for the moments the page
 * names (`immediate`: the list landing, a late merge, a combined question written or given up) and otherwise SAVE_PAUSE_MS
 * after the last change. One request at a time: a change made meanwhile waits, and the newest document goes next. Nothing is
 * kept in the browser: the id lives in the page (and its history entry), the document on the server.
 */

/**
 * OFF: never on for this question. IDLE: on, with nothing to send yet. PENDING: a change waits (its pause, a request before it,
 * or a box too long to send). SAVING: a request is out. SAVED: the newest document landed. FAILED: the last one did not land
 * (offline, a passing fault, crisis words): the next change tries again, and coming back online too. STOPPED: saving stopped
 * for this page (`stopped` says why).
 */
export type SaveState = "OFF" | "IDLE" | "PENDING" | "SAVING" | "SAVED" | "FAILED" | "STOPPED";
/** Why saving stopped: changed in another window (or gone), signed out, refused for any other reason, or 20 already kept. */
export type SaveStop = "ELSEWHERE" | "SIGNED_OUT" | "OFF" | "FULL";

/** What a refused or failed save means: a stop with its reason, or a failure (retried on `online` only when it may pass by itself). */
function failureOf(error: unknown): Readonly<{ stop: SaveStop }> | Readonly<{ retryOnline: boolean }> {
  if (!(error instanceof ContractHttpError)) return { retryOnline: false };
  const code = error.serverCode;
  if (error.status === 401 || signInHasEnded(error)) return { stop: "SIGNED_OUT" };
  if (error.status === 404 || code === "SAVED_QUESTION_REVISION") return { stop: "ELSEWHERE" };
  if (code === "SAVED_QUESTIONS_FULL") return { stop: "FULL" };
  if (code === "SAVED_QUESTIONS_OFF" || code === "SAVED_QUESTION_INVALID" || code === "SAVED_QUESTION_TOO_LARGE"
    || code === "SAVED_QUESTIONS_UNAVAILABLE" || error.status === 403) {
    return { stop: "OFF" };
  }
  // Offline (no answer) or a passing server fault; anything else (crisis words, 422) waits for the next change.
  return { retryOnline: error.status === 0 || error.status >= 500 };
}

/**
 * A copy the server completed is taken up this often in a row at most, so two that keep changing it never go round for ever. The server
 * writes each AI's answer as it comes, so a whole reading's answers may come between two saves.
 */
const ADOPTED_IN_A_ROW = 12;

/**
 * The page's own half of a document, as text, to compare: without what the server writes there by itself (personHalfOf). Undefined where
 * there is none.
 */
export function pageHalfText(doc: unknown): string | undefined {
  const page = (doc as Readonly<{ page?: unknown }> | null)?.page;
  return typeof page === "object" && page !== null ? JSON.stringify(personHalfOf(page as SavedQuestionDoc["page"])) : undefined;
}

type Wanted = Readonly<{ doc: SavedQuestionDoc; text: string }>;

export function useSavedQuestion(input: Readonly<{
  enabled: boolean;
  /** The question the page holds (its first save's answer, or one picked up or reopened); null: none yet. */
  savedId: string | null;
  /** The revision the page read with `savedId` when it took the question from the account (Pick up, a reload); null otherwise. */
  revision?: number | null;
  /**
   * With a question taken from the account: the page's own half of it as read (pageHalfText), so the page can tell a copy the server
   * completed by itself (a reading the AIs finished) from one another window changed. Null: the copy is to be read anew, so whatever the
   * page holds next is a change to send. Undefined: as null, except that the page's first document is what the account holds.
   */
  openedPage?: string | null;
  /** Counts the questions this page has taken up, so a new one starts afresh also when neither it nor the one before is kept yet. */
  taken?: number;
  doc: SavedQuestionDoc | null;
  /** Bumps on the list landing, a late merge, COMBINE_WRITTEN or COMBINE_FAILED: the document goes at once. */
  immediate: number;
  client: ContractClient;
  onSavedId(id: string): void;
}>): Readonly<{ state: SaveState; stopped: SaveStop | null; flush(): Promise<"SAVED" | "NOT_SAVED">;
  /** The document the account holds now, as text; null: none known. */
  keptText(): string | null }> {
  const latest = useRef(input);
  latest.current = input;
  const [state, setState] = useState<SaveState>("OFF");
  const [stopped, setStopped] = useState<SaveStop | null>(null);
  const held = useRef({
    /** Each question the page takes starts a new generation; an answer for an older one changes nothing. */
    generation: 0,
    id: null as string | null,
    revision: 0,
    /** The text of the document the account holds now (null: none known). */
    landed: null as string | null,
    /** The page's own half the account holds now, as far as this page knows; and how often it took up a copy the server completed. */
    landedPage: null as string | null,
    adopted: 0,
    taken: 0,
    wanted: null as Wanted | null,
    /** Whose the change is that waits: who was signed in when the page's own half last changed. */
    by: null as Press | null,
    flight: null as Promise<void> | null,
    again: false,
    timer: null as ReturnType<typeof setTimeout> | null,
    /** A question taken from the account: the page's first document of it is what the account holds (nothing to send). */
    baseline: false,
    firstTried: false,
    retryOnline: false,
    stopped: null as SaveStop | null,
    enabled: false
  });

  const clearTimer = useCallback((): void => {
    const box = held.current;
    if (box.timer !== null) clearTimeout(box.timer);
    box.timer = null;
  }, []);

  const send = useCallback((): void => {
    const box = held.current;
    if (box.stopped !== null) return;
    if (box.flight !== null) {
      box.again = true;
      return;
    }
    clearTimer();
    const wanted = box.wanted;
    if (wanted === null) return;
    if (wanted.text === box.landed) {
      setState("SAVED");
      return;
    }
    // Somebody else changed it, and another person is signed in by now: it is not kept in their account. Their own next change goes.
    if (box.by !== null && !wordsAreTheirs(box.by)) {
      box.retryOnline = false;
      setState("FAILED");
      return;
    }
    // A box (or a page) too large is not sent until it fits; the page already says the box is too long.
    if (savedQuestionDocFits(wanted.doc) !== "FITS") {
      box.retryOnline = false;
      setState("FAILED");
      return;
    }
    const generation = box.generation;
    const id = box.id;
    const client = latest.current.client;
    box.firstTried = true;
    box.again = false;
    setState("SAVING");
    const failed = (failure: ReturnType<typeof failureOf>): void => {
      if ("stop" in failure) {
        clearTimer();
        box.stopped = failure.stop;
        setStopped(failure.stop);
        setState("STOPPED");
        return;
      }
      box.retryOnline = failure.retryOnline;
      if (box.again) send();
      else setState("FAILED");
    };
    const request = (async () => id === null ? client.createSavedQuestion(wanted.doc)
      : client.saveSavedQuestion(id, box.revision, wanted.doc))();
    box.flight = request.then((written) => {
      if (box.generation !== generation) return;
      box.flight = null;
      box.id = written.id;
      box.revision = written.revision;
      box.landed = wanted.text;
      box.landedPage = pageHalfText(wanted.doc) ?? null;
      box.adopted = 0;
      if (id === null) latest.current.onSavedId(written.id);
      if (box.again) send();
      else setState(box.wanted?.text === box.landed ? "SAVED" : "PENDING");
    }, (error: unknown) => {
      if (box.generation !== generation) return;
      box.flight = null;
      if (id !== null && box.landedPage !== null && box.adopted < ADOPTED_IN_A_ROW && error instanceof ContractHttpError
        && error.serverCode === "SAVED_QUESTION_REVISION") {
        // The server puts each answer of the AIs into the copy as it comes. Then the person's own half is still the one this page last
        // knew, and the page goes on over it (the server keeps the answers the page does not have); any other change is another window's.
        box.adopted += 1;
        const known = box.landedPage;
        box.flight = client.readSavedQuestion(id).then((read) => {
          if (box.generation !== generation) return;
          box.flight = null;
          if (pageHalfText(read.doc) !== known) {
            failed({ stop: "ELSEWHERE" });
            return;
          }
          box.revision = read.revision;
          send();
        }, (unread: unknown) => {
          if (box.generation !== generation) return;
          box.flight = null;
          failed(failureOf(unread));
        });
        return;
      }
      failed(failureOf(error));
    });
  }, [clearTimer]);

  // The page took another question from the account (Pick up, a reload), or let this one go (Start): a fresh queue.
  useEffect(() => {
    const box = held.current;
    const taken = input.taken ?? 0;
    if (input.savedId === box.id && taken === box.taken) return;
    box.taken = taken;
    clearTimer();
    box.generation += 1;
    box.id = input.savedId;
    box.revision = latest.current.revision ?? 0;
    box.landed = null;
    box.wanted = null;
    box.flight = null;
    box.again = false;
    const page = latest.current.openedPage;
    box.landedPage = input.savedId === null ? null : page ?? null;
    box.adopted = 0;
    box.baseline = input.savedId !== null && page !== null;
    box.firstTried = false;
    box.retryOnline = false;
    box.stopped = null;
    setStopped(null);
    setState(input.savedId === null ? "OFF" : "SAVED");
  }, [input.savedId, input.taken, clearTimer]);

  // Each change of the document while saving may go: the first save at once (and the first after saving comes back on, so a new
  // reading of the same question goes by PUT right after its check), otherwise after the pause.
  const text = useMemo(() => input.doc === null ? null : JSON.stringify(input.doc), [input.doc]);
  useEffect(() => {
    const box = held.current;
    const cameOn = input.enabled && !box.enabled;
    box.enabled = input.enabled;
    if (cameOn && box.stopped === "FULL") {
      // The account kept 20. The person was on step 1 since, where one can be deleted, so the next save asks once more.
      box.stopped = null;
      setStopped(null);
    }
    if (!input.enabled || box.stopped !== null) return;
    if (input.doc === null || text === null) {
      setState((now) => now === "OFF" ? "IDLE" : now);
      return;
    }
    if (box.wanted?.text === text) {
      // Saving came back on with the document unchanged (Back, then Next with the same words; a refused Start): a change still
      // waiting goes now.
      if (cameOn && box.wanted.text !== box.landed && box.timer === null) send();
      return;
    }
    // Whoever is signed in now made this change. What the AIs bring is nobody's: a change that waits then stays whose it was, and with
    // both at once somebody else's stays theirs.
    const before = box.wanted;
    const waits = before !== null && before.text !== box.landed && box.by !== null;
    const broughtByAis = waits && JSON.stringify(input.doc.reading) !== JSON.stringify(before.doc.reading);
    if (!broughtByAis || (pageHalfText(input.doc) !== pageHalfText(before.doc) && wordsAreTheirs(box.by!))) box.by = pressNow();
    box.wanted = { doc: input.doc, text };
    if (box.baseline) {
      box.baseline = false;
      box.landed = text;
      setState("SAVED");
      return;
    }
    if (text === box.landed && box.flight === null) {
      clearTimer();
      setState("SAVED");
      return;
    }
    if (cameOn || (box.id === null && !box.firstTried)) {
      send();
      return;
    }
    setState("PENDING");
    clearTimer();
    box.timer = setTimeout(() => {
      box.timer = null;
      send();
    }, SAVE_PAUSE_MS);
  }, [input.enabled, input.doc, text, send, clearTimer]);

  // The moments that go at once.
  const lastImmediate = useRef(input.immediate);
  useEffect(() => {
    if (lastImmediate.current === input.immediate) return;
    lastImmediate.current = input.immediate;
    if (input.enabled) send();
  }, [input.immediate, input.enabled, send]);

  // Back online: a save that failed because the page was offline (or the server for a moment) goes again.
  useEffect(() => {
    const up = (): void => {
      const box = held.current;
      if (box.retryOnline && box.flight === null && box.stopped === null) send();
    };
    window.addEventListener("online", up);
    return () => window.removeEventListener("online", up);
  }, [send]);

  // Signed in again on this page: saving goes on with what the page holds now. Said by another event of the session, one save finds out.
  useEffect(() => {
    const back = (): void => {
      const box = held.current;
      if (box.stopped !== "SIGNED_OUT") return;
      box.stopped = null;
      setStopped(null);
      if (box.enabled && box.wanted !== null) send();
      else setState(box.id === null ? "IDLE" : "SAVED");
    };
    window.addEventListener("debateai:session-changed", back);
    return () => window.removeEventListener("debateai:session-changed", back);
  }, [send]);

  // Leaving the page sends nothing more (a change still waiting is what the leave question is about).
  useEffect(() => () => {
    clearTimer();
    held.current.generation += 1;
  }, [clearTimer]);

  /**
   * The latest change, now: the pause is cut short and the request waits for the one already out. Only a question the account
   * already keeps is saved here (a first save still on its way is waited for); "SAVED" when the account holds the page's latest.
   * Nothing waits after it (Start, a reload and Pick up follow): a change it could not send goes with the next change, or when
   * saving comes back on.
   */
  const flush = useCallback(async (): Promise<"SAVED" | "NOT_SAVED"> => {
    const box = held.current;
    for (let round = 0; round < 10; round += 1) {
      if (box.flight !== null) {
        await box.flight;
        continue;
      }
      if (box.stopped !== null || box.id === null || box.wanted === null || box.wanted.text === box.landed) break;
      send();
      if (box.flight === null) break;
    }
    clearTimer();
    return box.stopped === null && box.id !== null && (box.wanted === null || box.wanted.text === box.landed) ? "SAVED" : "NOT_SAVED";
  }, [send, clearTimer]);

  const keptText = useCallback((): string | null => held.current.landed, []);

  return { state, stopped, flush, keptText };
}

/** Task 76f: a saved question the account no longer holds (deleted, started, or its key gone) answers 404. */
export function savedQuestionGone(error: unknown): boolean {
  return error instanceof ContractHttpError && error.status === 404;
}

/** A deleted question that is not listed: its Undo note counts until `sendsAt`, and `sent` is once that is over with the site not having taken it yet. */
export type WaitingDelete = Readonly<{ item: SavedQuestionSummary; sendsAt: number; sent: boolean }>;

/** The list with this question in it, in its place (the newest first). */
export function withQuestionBack(list: readonly SavedQuestionSummary[], item: SavedQuestionSummary): readonly SavedQuestionSummary[] {
  if (list.some((one) => one.id === item.id)) return list;
  const at = list.findIndex((one) => one.saved_at < item.saved_at);
  return at < 0 ? [...list, item] : [...list.slice(0, at), item, ...list.slice(at)];
}

/** The waits between two tries of a Delete (or an Undo) that did not reach the site; the last one repeats. */
const SAVED_RETRY_MS: readonly number[] = [500, 1_000, 2_000, 4_000, 8_000, 15_000];
/** How long after a press it is still sent once the person left the page. */
const LEFT_SENDS_MS = 60_000;

/**
 * How the page's "Not started yet" lines are found: by their data hooks, on the ask page and in My questions' tray alike
 * (V4NotStarted, V4AllMaps). Each line carries `data-saved-id`.
 */
const SAVED_LINE = "[data-saved-line]";
const SAVED_PICK_UP = "[data-saved-pick-up]";
const SAVED_DELETE = "[data-saved-delete]";

/**
 * Task 76f (spec §3.6): Delete under "Not started yet", for the ask page and "My questions" alike. The line leaves the list at
 * once (the page leaves out every `waiting` item), the site is told at once, and the shared Undo note shows for DIG_UNDO_MS. The site
 * holds the question a little longer than the note stands and then destroys it by itself, so a page left or closed meanwhile changes
 * nothing. Undo asks the site to keep the question and brings the line back; one the site no longer holds goes from the list (`onGone`).
 * A Delete that does not reach the site is sent again by itself while the page is open, the line staying gone; only a sign-in that ended,
 * or a refusal, brings it back. After Undo focus goes to the line's Delete inside `lines`, where it was before the note took it.
 *
 * A line that goes while the keyboard is on it hands focus on, so focus is never left on nothing: a Delete's note that ends
 * its window with focus inside it (`holdDelete`, from the note), or a Pick up whose question turned out gone (`lineGoing`,
 * before the page reads its list again). Focus goes to the Pick up of the line now in that place (the one before it at the
 * end of the list), or to `whenEmpty` once no line is left; never when the person has moved focus elsewhere meanwhile.
 */
export function useSavedDeletes(input: Readonly<{
  client: Pick<ContractClient, "deleteSavedQuestion" | "keepSavedQuestion">;
  /** The account no longer holds this question: the page takes it out of the list it read. */
  onGone(id: string): void;
  /** Taken back: the page's list holds this question again, also when a read made meanwhile left it out. */
  onBack(item: SavedQuestionSummary): void;
  /** The part of the page that holds "Not started yet". */
  lines: RefObject<HTMLElement | null>;
  /** Where focus goes when the last line went while it held focus. */
  whenEmpty(): HTMLElement | null;
}>): Readonly<{
  waiting: readonly WaitingDelete[];
  deleteSaved(item: SavedQuestionSummary): void;
  undoDelete(id: string): void;
  /** The Delete's note says whether keyboard focus is inside it. */
  holdDelete(id: string, held: boolean): void;
  /** The line of this question is about to go (its question is gone): if it holds focus, focus is handed on once it has. */
  lineGoing(id: string): void;
}> {
  const latest = useRef(input);
  latest.current = input;
  const [waiting, setWaiting] = useState<readonly WaitingDelete[]>([]);
  /** The notes still counting, by question. */
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  /** Each Delete on its way, by question: whether the person took it back, and when its sending is over. */
  const sending = useRef(new Map<string, { undone: boolean; over: Promise<void>; undo: () => void }>());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    const held = timers.current;
    return () => {
      alive.current = false;
      for (const timer of held.values()) clearTimeout(timer);
      held.clear();
    };
  }, []);
  /** Sends until it lands, is refused, or is no longer wanted; never as somebody else than who pressed it (`by`). LANDED, or GONE (the site holds no such question), or REFUSED. */
  async function untilAnswered(send: () => Promise<void>, by: () => Press, wanted: () => boolean): Promise<"LANDED" | "GONE" | "REFUSED" | "DROPPED"> {
    for (let tries = 0; ; tries += 1) {
      if (!wanted()) return "DROPPED";
      if (!pressStillGoes(by())) return "REFUSED";
      try {
        await send();
        return "LANDED";
      } catch (error) {
        if (savedQuestionGone(error)) return "GONE";
        // A refusal the server states (signed out, not allowed) is not answered by sending again.
        if (error instanceof ContractHttpError && error.status >= 400 && error.status < 500 && error.status !== 429) return "REFUSED";
      }
      await new Promise((resolve) => setTimeout(resolve, SAVED_RETRY_MS[Math.min(tries, SAVED_RETRY_MS.length - 1)]));
    }
  }
  const focusAfterUndo = useRef<string | null>(null);
  // Where each deleted line stood, which note holds focus, and the place focus is owed once that line's fate is known.
  const deletedAt = useRef(new Map<string, number>());
  const heldNote = useRef<string | null>(null);
  const owed = useRef<Readonly<{ id: string; at: number }> | null>(null);
  const shownLines = (): HTMLElement[] => [...(latest.current.lines.current?.querySelectorAll<HTMLElement>(SAVED_LINE) ?? [])];
  const lineAt = (id: string): number => shownLines().findIndex((one) => one.dataset.savedId === id);

  /** The Undo is over and the site's answer is in: the line is gone for good, or back when it could not be deleted. */
  function settle(id: string, gone: boolean): void {
    if (gone) latest.current.onGone(id);
    setWaiting((now) => now.filter((one) => one.item.id !== id));
  }

  function deleteSaved(item: SavedQuestionSummary): void {
    if (waiting.some((one) => one.item.id === item.id)) return;
    deletedAt.current.set(item.id, Math.max(0, lineAt(item.id)));
    setWaiting((now) => [...now, { item, sendsAt: Date.now() + DIG_UNDO_MS, sent: false }]);
    const by = pressNow();
    // One at a time per question: a Delete pressed again right after its Undo waits until the site was told of that Undo.
    const before = sending.current.get(item.id)?.over ?? Promise.resolve();
    // Leaving the page takes neither press back: what was pressed is still sent for a while, from whatever page of the site comes next.
    const sendsUntil = Date.now() + LEFT_SENDS_MS;
    const mayStillSend = (): boolean => alive.current || Date.now() < sendsUntil;
    let decide: (what: "UNDONE" | "OVER") => void = () => undefined;
    const decided = new Promise<"UNDONE" | "OVER">((resolve) => { decide = resolve; });
    let landed = false;
    let undoneBy = by;
    const press = { undone: false, over: Promise.resolve(), undo: (): void => { press.undone = true; undoneBy = pressNow(); decide("UNDONE"); } };
    timers.current.set(item.id, setTimeout(() => {
      noteGone(item.id);
      if (!landed) setWaiting((now) => now.map((one) => one.item.id === item.id ? { ...one, sent: true } : one));
      decide("OVER");
    }, DIG_UNDO_MS));
    press.over = before.then(async () => {
      const answer = await untilAnswered(() => latest.current.client.deleteSavedQuestion(item.id), () => by, () => mayStillSend() && !press.undone);
      landed = true;
      if (!alive.current && !press.undone) return;
      if (answer === "REFUSED") {
        // Nothing was deleted: the line is back at once, without waiting for the note to run out.
        if (!press.undone) {
          noteGone(item.id);
          latest.current.onBack(item);
          settle(item.id, false);
        }
        return;
      }
      if (!press.undone && await decided === "OVER") {
        settle(item.id, true);
        return;
      }
      // Taken back: the site keeps the question, also when the answer to the Delete was lost. One it no longer holds goes from the list.
      const kept = answer === "GONE" ? answer
        : await untilAnswered(() => latest.current.client.keepSavedQuestion(item.id), () => undoneBy, mayStillSend);
      if (alive.current && kept === "GONE") latest.current.onGone(item.id);
    });
    sending.current.set(item.id, press);
  }

  /** The Undo note of this question goes: focus inside it is owed to the line that takes its place. */
  function noteGone(id: string): void {
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    if (heldNote.current === id) owed.current = { id, at: deletedAt.current.get(id) ?? 0 };
    deletedAt.current.delete(id);
  }

  function undoDelete(id: string): void {
    const timer = timers.current.get(id);
    if (timer === undefined) return;
    clearTimeout(timer);
    timers.current.delete(id);
    deletedAt.current.delete(id);
    focusAfterUndo.current = id;
    const back = waiting.find((one) => one.item.id === id);
    if (back !== undefined) latest.current.onBack(back.item);
    setWaiting((now) => now.filter((one) => one.item.id !== id));
    sending.current.get(id)?.undo();
  }

  function holdDelete(id: string, held: boolean): void {
    if (held) heldNote.current = id;
    else if (heldNote.current === id) heldNote.current = null;
  }

  function lineGoing(id: string): void {
    const lines = shownLines();
    const at = lines.findIndex((one) => one.dataset.savedId === id);
    if (at >= 0 && lines[at]!.contains(document.activeElement)) owed.current = { id, at };
  }

  // After every draw: focus owed for a line is handed on once that line is settled (its DELETE answered, or its line gone
  // from the list), and only while nothing holds focus.
  useEffect(() => {
    const wish = owed.current;
    if (wish === null) return;
    if (!focusIsLost()) {
      // Still on the line (its new read has not come): wait for it; anywhere else, the person has moved on.
      const onItsLine = shownLines().some((line) => line.dataset.savedId === wish.id && line.contains(document.activeElement));
      if (!onItsLine) owed.current = null;
      return;
    }
    // Its DELETE is still out: the line may yet come back.
    if (waiting.some((one) => one.item.id === wish.id)) return;
    owed.current = null;
    const lines = shownLines();
    const line = lines[Math.min(wish.at, lines.length - 1)];
    (line?.querySelector<HTMLElement>(SAVED_PICK_UP) ?? latest.current.whenEmpty())?.focus();
  });

  // After Undo the line is back; focus goes to its Delete, where it was before the note took it.
  useEffect(() => {
    const id = focusAfterUndo.current;
    if (id === null) return;
    focusAfterUndo.current = null;
    const line = [...(latest.current.lines.current?.querySelectorAll<HTMLElement>(SAVED_LINE) ?? [])].find((one) => one.dataset.savedId === id);
    line?.querySelector<HTMLElement>(SAVED_DELETE)?.focus();
  }, [waiting]);

  return { waiting, deleteSaved, undoDelete, holdDelete, lineGoing };
}
