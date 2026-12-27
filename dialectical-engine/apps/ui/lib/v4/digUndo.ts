import { useEffect, useSyncExternalStore } from "react";
import type { WaitsForAis } from "@debateai/contract";
import type { OneCompanyAsk } from "./oneCompany.js";
import { carryOnSignInTrip } from "../signInTrip.js";
import { pageStartsAfresh } from "./tabKept.js";
import type { CardTaken } from "./severalDigs.js";
import { pressMayGo, pressNow, type Press } from "../signInAgain.js";
import type { DigTarget, PendingDig } from "./types.js";

/*
 * The digs waiting out their Undo window belong to the whole V4 site, not to one page. This module keeps them in the
 * page's memory only (no browser storage of any kind): a dig pressed on the map keeps its Undo window and its Undo when
 * the person opens the report, the ask page or another map, and several digs can each wait with their own Undo. Nothing
 * is sent before a dig's `sendsAt` (row D decision 1, ruling N4); the sends then go one at a time, so a second dig never
 * meets the first one's send in flight. While any dig still waits, closing the tab brings up the browser's own "Leave
 * site?" question.
 *
 * The page that pressed the dig hands in how to send it (`send`); that page may be gone by then, so the send keeps
 * working from the page's last state (useV4Ask reads everything through refs). What happened stays on the entry for the
 * note: started (with the new dig's run), refused (the plain reason), or cancelled ("Cancelled. Your dig did not start.").
 *
 * Several digs of one press (addDigs) share one window and one Undo: their window ends for all of them at once, Undo on any of them
 * stops them all, and their note stays whole until every one of them has its answer.
 */

/**
 * The Undo window: how long a dig, a Start or a Continue waits with its Undo before anything is sent. Every other Undo of
 * the V4 pages reads it from here, so they all keep the same length.
 */
export const DIG_UNDO_MS = 5_000;
/** journey-f21 / dig-f8: how long "Cancelled. Your dig did not start." stays. */
export const DIG_CANCELLED_SHOWN_MS = 4_000;
/** How long the "started" note stays (as the old note did). A refused dig's reason stays until it is closed. */
export const DIG_STARTED_SHOWN_MS = 6_000;
/** The same for a dig that waits for its AIs: three sentences to read, not one. */
export const DIG_WAITS_SHOWN_MS = 15_000;
/**
 * After this long without an answer a send's note says it is still starting. While the page that pressed it is still on
 * screen the send keeps the digs behind it waiting (its pop-ups can still be answered there, and a second send of the same
 * page would only meet the first one in flight). Once that page is gone a send that has not answered stops holding up the
 * digs behind it, and its note says the start could not be confirmed: it can hang only when its send waits for a screen
 * the gone page would have shown (the one-time data consent), and without this every later dig of the visit would wait.
 */
export const DIG_SEND_GIVE_UP_MS = 60_000;

/**
 * Words the person typed: for a dig, a view of their own, its question as they changed it, or an answer of their own to its brief; in
 * "Report a problem", where the problem is and what is wrong.
 */
export type DigTypedWords = Readonly<{ of: "VIEW" | "QUESTION" | "ANSWER" | "REPORT_WHERE" | "REPORT_CLAIM"; text: string;
  /** The part the person typed, where the rest of `text` is the page's. Absent: all of it is theirs. */
  own?: string }>;

/** The person's own words alone: what may still be shown once the debate they were typed on has left the page. */
export function onlyTyped(words: readonly DigTypedWords[]): readonly DigTypedWords[] {
  return words.flatMap((one) => (one.own === undefined ? [one] : one.own.trim() === "" ? [] : [{ of: one.of, text: one.own }]));
}

/** What a dig that was stopped before it was sent says: one dig, or one of several of one press. */
export type DigStopLines = Readonly<{ one: string; several: string }>;

export type DigUndoResult =
  /** `privateCopyHref`: a dig kept private whose page did not take the person to their copy; the note offers the way there. */
  | Readonly<{ kind: "STARTED"; childRunId: string; startedAt: string; privateCopyHref?: string;
    /** It was taken, but waits for its AIs: the note says so, never that it started. */
    waitsForAis?: WaitsForAis }>
  /**
   * `briefStale`: Start found the brief the dig was pressed from out of date (its signed paths refused); its box asks the brief again.
   * `onPrivateCopy`: that dig was going on the person's private copy.
   * `oneCompany`: only one company's AIs can be reached now (nothing started, nothing used): the note shows the notice, whose "Start with
   * one company" sends this dig again as it was sent, with the notice's sign, and "Wait for the others" to wait (sendHeldDig).
   * `typed`: what the person typed for it, where its box may be gone from the page: the note then holds it to be copied. A box that is
   * still there takes the refusal over with the words still in it, and the note goes.
   * `cardTaken`: another dig had already taken the card; of several linked cards, `takenCard` is the one: its own `words`, and what the refusal says `without` them. `debateGone`: the debate had left its public page, so its words are not repeated.
   */
  | Readonly<{ kind: "REFUSED"; message: string; briefStale?: true; onPrivateCopy?: true; oneCompany?: OneCompanyAsk; typed?: readonly DigTypedWords[];
    cardTaken?: CardTaken; takenCard?: Readonly<{ words: string; without: string }>; debateGone?: true }>
  /** A pop-up took over, or nothing was sent: the note goes quietly. */
  | Readonly<{ kind: "STOPPED" }>;

export type DigUndoPhase = "COUNTING" | "SENDING" | "STARTED" | "REFUSED" | "CANCELLED";

/** The quota window a dig's share is of (lib/v4/money.ts SharePeriod). */
export type DigSharePeriod = "PERSON_DAY" | "PERSON_WEEK" | "PERSON_MONTH";

export type DigUndoEntry = Readonly<{
  id: number;
  /** The debate the dig digs into. */
  parentRunId: string;
  /** That debate and the debates above it (top first, when known): a report page of any of them waits for this dig. */
  runIds: readonly string[];
  dig: PendingDig;
  /** One waiting dig per place: the same place's dig buttons say it is starting instead of starting a second one. */
  targetKey: string;
  /** The share of today the room read said for this dig when it was pressed (null: none said). Never worked out here. */
  sharePercent: number | null;
  /**
   * public-f14 / map-f33 (owner's screen review, 3 Nov): the window that share is of, when it is not today ("of this
   * month" on Free). Absent: today, as before.
   */
  sharePeriod?: DigSharePeriod;
  /** Owner N13: false on Free, which has no Quick look / Thorough choice, so no mode word is shown. */
  showMode: boolean;
  /**
   * public-f11 / dig-f25: a dig pressed on a public page names that page's reference instead of a debate (`parentRunId`
   * is then the page's place in this list, never a run id); once started, [See it] opens the dig's own page.
   */
  publicRef?: string;
  /** The page it was pressed on, and what that page needs to press it once more after a sign-in took the tab away (lib/signInTrip.ts). */
  page?: string;
  again?: unknown;
  /** One of several digs of one press: the press's own number, and how many digs it asked for. */
  batch?: Readonly<{ id: number; size: number }>;
  phase: DigUndoPhase;
  /** journey-f8: the period its share is of ("today", or "this month" on Free). */
  period: "today" | "month";
  /** Being sent for longer than DIG_SEND_GIVE_UP_MS: the note says it is still starting. */
  slow: boolean;
  /** dig-f7: focus moved to its Undo once (a page it travels to does not take focus again). */
  focused: boolean;
  /** Its debate left the page it was pressed on: the note names nothing of it any more. */
  debateGone?: true;
  result: DigUndoResult | null;
}>;

export type AddDigInput = Readonly<{
  parentRunId: string;
  runIds: readonly string[];
  dig: PendingDig;
  sharePercent: number | null;
  sharePeriod?: DigSharePeriod;
  showMode: boolean;
  /** A dig pressed on a public page: its reference (see DigUndoEntry.publicRef). */
  publicRef?: string;
  /** See DigUndoEntry.again. */
  again?: unknown;
  send: (dig: PendingDig) => Promise<DigUndoResult>;
  /** What the dig waits for before its request goes out (the words of its linked cards). Stopped meanwhile, it is not sent. */
  before?: () => Promise<unknown>;
  /** The plain line for a send that never answered ("We couldn't start this dig. Please try again."). */
  failedLine: string;
  /**
   * The line for a send given up on after its page had gone ("We couldn't confirm this dig started. …"); absent: failedLine.
   * A late answer that did start the dig still turns the note into "Started".
   */
  unconfirmedLine?: string;
  /** Whether the page that pressed the dig is still on screen (absent: treated as gone once the send hangs). */
  alive?: () => boolean;
  /** journey-f8: the period the share is of (absent: today). */
  period?: "today" | "month";
}>;

type Slot = {
  entry: DigUndoEntry;
  send: AddDigInput["send"];
  before: AddDigInput["before"];
  /** Whose the press was that sends it: the dig goes only as theirs. */
  press: Press;
  failedLine: string;
  unconfirmedLine: string;
  alive: () => boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
  /** Its request has gone out: from here on it may start, whatever happens on the page. */
  out: boolean;
  /** Keyboard audit 2026-11-12 (V4C-13): focus is inside the note, so a settled note is not dropped. */
  held: boolean;
  /** How long a settled note stays once it is let go (set when its drop was asked while held). */
  dropAfter: number | undefined;
};

const EMPTY: readonly DigUndoEntry[] = Object.freeze([]);
let slots: Slot[] = [];
let snapshot: readonly DigUndoEntry[] = EMPTY;
let serial = 0;
let claims = 0;
let chain: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();
let leaveGuard: ((event: BeforeUnloadEvent) => void) | null = null;
let stopCarrying: () => void = () => undefined;

const pageHere = (): string => (typeof window === "undefined" ? "" : window.location.pathname);
/** The digs of this page that still wait, for the page to press them again after a sign-in took the tab away. */
export function waitingDigsHere(is: (entry: DigUndoEntry) => boolean): readonly DigUndoEntry[] {
  return snapshot.filter((entry) => waiting(entry) && entry.page === pageHere() && is(entry));
}

function waiting(entry: DigUndoEntry): boolean {
  return entry.phase === "COUNTING" || entry.phase === "SENDING";
}

/** The browser's own "Leave site?" while a dig still waits (closing the tab cancels it, so the person is asked first). */
function guardLeaving(): void {
  if (typeof window === "undefined") return;
  const any = slots.some((slot) => waiting(slot.entry));
  if (any && leaveGuard === null) {
    leaveGuard = (event: BeforeUnloadEvent) => {
      if (pageStartsAfresh()) return;
      event.preventDefault();
      // Older browsers show the question only when a value is set; the words are the browser's own.
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", leaveGuard);
    // One pressed on another page could not be pressed again by this one: the tab then stays.
    stopCarrying = carryOnSignInTrip("digs of another page", () => (snapshot.some((entry) => waiting(entry) && entry.page !== pageHere()) ? "STAYS" : null));
  } else if (!any && leaveGuard !== null) {
    window.removeEventListener("beforeunload", leaveGuard);
    leaveGuard = null;
    stopCarrying();
  }
}

function emit(): void {
  snapshot = slots.length === 0 ? EMPTY : Object.freeze(slots.map((slot) => slot.entry));
  guardLeaving();
  for (const listener of [...listeners]) listener();
}

function slotOf(id: number): Slot | undefined {
  return slots.find((slot) => slot.entry.id === id);
}

function update(id: number, patch: Partial<DigUndoEntry>): void {
  const slot = slotOf(id);
  if (slot === undefined) return;
  slot.entry = Object.freeze({ ...slot.entry, ...patch });
  emit();
}

function drop(id: number): void {
  const slot = slotOf(id);
  if (slot === undefined) return;
  if (slot.timer !== undefined) clearTimeout(slot.timer);
  slots = slots.filter((candidate) => candidate !== slot);
  emit();
  settleTogether(slot);
}

/** The digs of the same press, this one included; a dig pressed on its own is alone. */
function togetherWith(slot: Slot): readonly Slot[] {
  const batch = slot.entry.batch;
  return batch === undefined ? [slot] : slots.filter((candidate) => candidate.entry.batch?.id === batch.id);
}

function startedShownMs(result: DigUndoResult | null): number {
  return result?.kind === "STARTED" && result.waitsForAis !== undefined ? DIG_WAITS_SHOWN_MS : DIG_STARTED_SHOWN_MS;
}

/** The digs of one press leave together: once none of them waits and none was refused, their note stays its usual time. */
function settleTogether(slot: Slot): void {
  if (slot.entry.batch === undefined) return;
  const all = togetherWith(slot);
  if (!all.every((each) => each.entry.phase === "STARTED")) return;
  const shown = Math.max(...all.map((each) => startedShownMs(each.entry.result)));
  for (const each of all) if (each.timer === undefined) dropLater(each.entry.id, shown);
}

function dropLater(id: number, ms: number): void {
  const slot = slotOf(id);
  if (slot === undefined) return;
  if (slot.timer !== undefined) clearTimeout(slot.timer);
  slot.timer = undefined;
  slot.dropAfter = ms;
  // V4C-13 (WCAG 2.2.1): a note with keyboard focus inside waits; its whole time starts again once focus leaves it.
  if (slot.held) return;
  slot.timer = setTimeout(() => drop(id), ms);
}

/**
 * Keyboard audit 2026-11-12 (V4C-13): the note's own "focus is inside me" (V4UndoNote). While held, a started or cancelled
 * note is not dropped (its See it and Close stay reachable); let go, it stays its usual time from then. The Undo window
 * itself is never paused.
 */
export function holdDig(id: number, held: boolean): void {
  const slot = slotOf(id);
  if (slot === undefined || slot.held === held) return;
  slot.held = held;
  if (waiting(slot.entry) || slot.dropAfter === undefined) return;
  if (held) {
    if (slot.timer !== undefined) clearTimeout(slot.timer);
    slot.timer = undefined;
    return;
  }
  dropLater(id, slot.dropAfter);
}

/** The Undo window is over: the dig is sent, after any send still in flight. */
function fire(id: number): void {
  const slot = slotOf(id);
  if (slot === undefined || slot.entry.phase !== "COUNTING") return;
  // The digs of one press all pass the point of no Undo in the same moment, so an Undo never stops only some of them.
  for (const each of togetherWith(slot)) {
    if (each.timer !== undefined) clearTimeout(each.timer);
    each.timer = undefined;
    update(each.entry.id, { phase: "SENDING" });
    sendInLine(each.entry.id, each);
  }
}

/**
 * "Start with one company", or "Wait for the others", on a dig the server held for the one-company notice: the same dig, now carrying what
 * was sent, goes again at once (its Undo window was already waited out), after any send still in flight, and its note follows it as before.
 * Any other note is left as it is.
 */
export function sendHeldDig(id: number, choice: "START" | "WAIT"): void {
  const slot = slotOf(id);
  const result = slot?.entry.result;
  if (slot === undefined || slot.entry.phase !== "REFUSED" || result?.kind !== "REFUSED" || result.oneCompany === undefined) return;
  if (slot.timer !== undefined) clearTimeout(slot.timer);
  slot.timer = undefined;
  slot.dropAfter = undefined;
  slot.out = false;
  slot.press = pressNow();
  update(id, { phase: "SENDING", result: null, slow: false, dig: Object.freeze({ ...slot.entry.dig, oneCompany: result.oneCompany,
    ...(choice === "WAIT" ? { waitForOthers: true as const } : {}) }) });
  sendInLine(id, slot);
}

/** Sends a dig, after any send still in flight; its answer settles its note. */
function sendInLine(id: number, slot: Slot): void {
  chain = chain.then(async () => {
    if (slotOf(id) === undefined || slot.entry.phase !== "SENDING") return;
    const goes = (): Promise<DigUndoResult> | null => {
      if (slotOf(id) === undefined || slot.entry.phase !== "SENDING") return null;
      const may = pressMayGo(slot.press, "DIG");
      if (may !== true) return may.then(() => slot.send(Object.freeze({ ...slot.entry.dig, notTheirs: true as const })));
      slot.out = true;
      return slot.send(slot.entry.dig);
    };
    const sent = (slot.before === undefined || pressMayGo(slot.press, "DIG") !== true ? Promise.resolve() : slot.before().catch(() => undefined))
      .then(goes)
      .catch((): DigUndoResult => ({ kind: "STOPPED" }));
    for (;;) {
      let watchdog: ReturnType<typeof setTimeout> | undefined;
      const slowNow = new Promise<"SLOW">((resolve) => {
        watchdog = setTimeout(() => resolve("SLOW"), DIG_SEND_GIVE_UP_MS);
      });
      const first = await Promise.race([sent, slowNow]);
      clearTimeout(watchdog);
      if (first !== "SLOW") {
        if (first !== null) settle(id, first);
        return;
      }
      // Still on its page: the send keeps its place in the line (nothing is called "couldn't start" while it may still
      // answer, and the next dig never meets this one in flight); the note says it is still starting.
      if (!slot.alive()) break;
      if (slotOf(id) !== undefined && !slot.entry.slow) update(id, { slow: true });
    }
    if (slotOf(id) !== undefined) update(id, { phase: "REFUSED", result: { kind: "REFUSED", message: slot.unconfirmedLine } });
    // A late answer still counts when it did start the dig (the map finds it in any case, from the account's records).
    void sent.then((late) => {
      if (late?.kind === "STARTED" && slotOf(id) !== undefined) settle(id, late);
    });
  });
}

function settle(id: number, answer: DigUndoResult): void {
  const settled = slotOf(id);
  if (settled === undefined) return;
  if (answer.kind === "STOPPED") {
    drop(id);
    return;
  }
  const { debateGone } = settled.entry;
  const result = debateGone === true && answer.kind === "REFUSED" ? withoutTheDebate(answer) : answer;
  update(id, { phase: result.kind, result, ...(debateGone === true ? unnamed(settled.entry.dig) : {}) });
  if (result.kind !== "STARTED") return;
  const slot = slotOf(id)!;
  if (slot.entry.batch === undefined) dropLater(id, startedShownMs(result));
  else settleTogether(slot);
}

/**
 * Which place a dig waits on: a path, open questions, or a group's picks (one dig of picks per path, owner Q-D1). One card alone under the
 * main question is a place of its own, the same whether it was ticked or dug from its own panel: several of them may wait side by side.
 */
export function digTargetKey(target: DigTarget): string {
  const card = target.kind === "picks" && target.path === null && target.picks.length === 1 ? target.picks[0]! : null;
  if (card !== null) return card.kind === "OPEN" ? `open:${card.question.id}` : `picks:root/${card.key}`;
  if (target.kind === "path") return `path:${target.path.id}`;
  if (target.kind === "open") return `open:${target.questions.map((question) => question.id).join(",")}`;
  return `picks:${target.path?.id ?? "root"}`;
}

/** The group a dig hangs under on the map (a path id, or "root" for the main question's own open questions). */
export function digGroupOf(target: DigTarget): string {
  if (target.kind === "path") return target.path.id;
  if (target.kind === "picks") return target.path?.id ?? "root";
  return target.questions[0]?.pathId ?? "root";
}

/**
 * A dig held for the one-company notice and now pressed again: the notice's own answer is taken away with it, so the same dig is never sent
 * twice, once by each. The other digs of its press keep theirs.
 */
function takeAnswered(inputs: readonly AddDigInput[]): void {
  slots = slots.filter(({ entry }) => entry.result?.kind !== "REFUSED" || entry.result.oneCompany === undefined
    || !inputs.some((input) => input.parentRunId === entry.parentRunId && samePlace(entry, input.dig.target)));
}

/** Starts a dig's Undo window. Returns its id (for Undo). */
export function addDig(input: AddDigInput): number {
  takeAnswered([input]);
  const id = putDig(input);
  emit();
  return id;
}

/** Starts one Undo window for the digs of one press, which all end it at `sendsAt`. Returns their ids, in the order given. */
export function addDigs(inputs: readonly AddDigInput[], sendsAt: number): readonly number[] {
  if (inputs.length === 0) return [];
  takeAnswered(inputs);
  serial += 1;
  const batch = Object.freeze({ id: serial, size: inputs.length });
  const ids = inputs.map((input) => putDig({ ...input, dig: { ...input.dig, sendsAt } }, batch));
  emit();
  return ids;
}

function putDig(input: AddDigInput, batch?: DigUndoEntry["batch"]): number {
  serial += 1;
  const id = serial;
  const entry: DigUndoEntry = Object.freeze({
    id,
    parentRunId: input.parentRunId,
    runIds: Object.freeze([...new Set([...input.runIds, input.parentRunId])]),
    dig: input.dig,
    targetKey: digTargetKey(input.dig.target),
    sharePercent: input.sharePercent,
    ...(input.sharePeriod === undefined ? {} : { sharePeriod: input.sharePeriod }),
    showMode: input.showMode,
    ...(input.publicRef === undefined ? {} : { publicRef: input.publicRef, ...(goneDebates.has(input.publicRef) ? { debateGone: true as const } : {}) }),
    page: pageHere(),
    ...(input.again === undefined ? {} : { again: input.again }),
    ...(batch === undefined ? {} : { batch }),
    phase: "COUNTING",
    period: input.period ?? "today",
    slow: false,
    focused: false,
    result: null
  });
  const slot: Slot = {
    entry,
    send: input.send,
    before: input.before,
    press: pressNow(),
    failedLine: input.failedLine,
    unconfirmedLine: input.unconfirmedLine ?? input.failedLine,
    alive: input.alive ?? (() => false),
    timer: undefined,
    out: false,
    held: false,
    dropAfter: undefined
  };
  slots = [...slots, slot];
  slot.timer = setTimeout(() => fire(id), Math.max(0, input.dig.sendsAt - Date.now()));
  return id;
}

/**
 * A dig refused before it was pressed (its brief's ask found its place gone, and the page redrawn no longer has the box to say so): the
 * site's note says the reason, with what the person had typed, until it is closed. Nothing is sent.
 */
export function addRefusedDig(input: Omit<AddDigInput, "send" | "failedLine" | "unconfirmedLine" | "alive" | "sharePercent" | "showMode">
  & Readonly<{ message: string; typed: readonly DigTypedWords[] }>): number {
  const id = addDig({ ...input, sharePercent: null, showMode: false, failedLine: input.message, send: async () => ({ kind: "STOPPED" }) });
  const slot = slotOf(id)!;
  if (slot.timer !== undefined) clearTimeout(slot.timer);
  slot.timer = undefined;
  settle(id, { kind: "REFUSED", message: input.message, ...(input.typed.length === 0 ? {} : { typed: input.typed }) });
  return id;
}

/** Undo: a dig still counting is never sent, nor any other dig of its press. Returns false when it was too late (already being sent). */
export function undoDig(id: number): boolean {
  const slot = slotOf(id);
  if (slot === undefined || slot.entry.phase !== "COUNTING") return false;
  for (const each of togetherWith(slot)) {
    if (each.timer !== undefined) clearTimeout(each.timer);
    each.timer = undefined;
    update(each.entry.id, { phase: "CANCELLED" });
    dropLater(each.entry.id, DIG_CANCELLED_SHOWN_MS);
  }
  return true;
}

type Refused = Extract<DigUndoResult, Readonly<{ kind: "REFUSED" }>>;
/** A refusal without the debate's words: of what was typed, only the person's own part. */
function withoutTheDebate({ typed, takenCard, ...refused }: Refused): Refused {
  const own = onlyTyped(typed ?? []);
  return { ...refused, ...(takenCard === undefined ? {} : { message: takenCard.without }), debateGone: true, ...(own.length === 0 ? {} : { typed: own }) };
}
/** A dig that will not be sent again, without what it was to look into, and with nothing left to press it again with. */
const unnamed = ({ mode, sendsAt }: PendingDig): Pick<DigUndoEntry, "dig" | "targetKey" | "again"> =>
  ({ again: undefined, dig: Object.freeze({ target: { kind: "open" as const, questions: [] }, mode, sendsAt }), targetKey: "" });
/** The public debates that left their page while it stayed open. */
const goneDebates = new Set<string>();

/** Held for the one-company notice, whose button would send it. */
const heldForNotice = ({ result }: DigUndoEntry): boolean => result?.kind === "REFUSED" && result.oneCompany !== undefined;

/** These digs are never sent, and their note says so until it is closed. */
function stop(which: (slot: Slot) => boolean, lines: DigStopLines): void {
  for (const slot of slots.filter(which)) {
    if (slot.timer !== undefined) clearTimeout(slot.timer);
    slot.timer = undefined;
    settle(slot.entry.id, { kind: "REFUSED", message: slot.entry.batch === undefined ? lines.one : lines.several });
  }
}

/**
 * The person signed out while the page stays open: no dig of theirs is sent any more, and their notes go, but for the ones that say so, the
 * other digs of the same press (that note counts them all), and the words they typed that only a note still holds. A dig whose request is
 * already out may still start; My questions has it.
 */
export function stopDigsAtSignOut(lines: DigStopLines): void {
  const unsent = slots.filter(({ entry, out }) => (waiting(entry) && !out) || heldForNotice(entry));
  const presses = new Set(unsent.flatMap(({ entry }) => (entry.batch === undefined ? [] : [entry.batch.id])));
  stop((slot) => unsent.includes(slot), lines);
  for (const slot of slots.filter((one) => !unsent.includes(one))) {
    const { batch, result } = slot.entry;
    if (batch !== undefined && presses.has(batch.id)) continue;
    if (result?.kind !== "REFUSED" || (result.typed ?? []).length === 0) drop(slot.entry.id);
  }
}

/** Somebody else is on the page: nothing of the last person's digs is sent, shown or kept. */
export function dropAllDigs(): void {
  for (const slot of slots) if (slot.timer !== undefined) clearTimeout(slot.timer);
  slots = [];
  emit();
}

/** A public debate left the page: its digs still in their Undo window are stopped, and no note names anything of it. */
export function digsOfGoneDebate(publicRef: string, lines: DigStopLines): void {
  goneDebates.add(publicRef);
  const ofIt = slots.filter(({ entry }) => entry.publicRef === publicRef && entry.debateGone !== true);
  for (const { entry } of ofIt) {
    update(entry.id, { debateGone: true, ...(waiting(entry) ? {} : unnamed(entry.dig)),
      ...(entry.result?.kind === "REFUSED" ? { result: withoutTheDebate(entry.result) } : {}) });
  }
  stop((slot) => ofIt.includes(slot) && ((waiting(slot.entry) && !slot.out) || heldForNotice(slot.entry)), lines);
}

/** The debate is on its page, for the first time or again. */
export function debateIsHere(publicRef: string): void {
  goneDebates.delete(publicRef);
}

/** Closes a note that no longer waits (started, refused, cancelled). A dig that still waits is never dropped here. */
export function dismissDig(id: number): void {
  const slot = slotOf(id);
  if (slot === undefined || waiting(slot.entry)) return;
  drop(id);
}

export function markDigFocused(id: number): void {
  const slot = slotOf(id);
  if (slot === undefined || slot.entry.focused) return;
  update(id, { focused: true });
}

/** The cards of the main question a dig names, by the tray's keys; on a public page a dig stands at the place of its first card. */
export function rootCardsOf(target: DigTarget): readonly string[] {
  if (target.kind === "picks") {
    return target.picks.filter((pick) => target.path === null || (pick.kind === "OPEN" && pick.question.pathId === null)).map((pick) => pick.key);
  }
  return target.kind === "open" ? target.questions.filter((question) => question.pathId === null).map((question) => `open:${question.id}`) : [];
}

/** Whether a dig of the list is of the same place as `target`, or, under the main question, of one of the same cards. */
function samePlace(entry: DigUndoEntry, target: DigTarget): boolean {
  if (entry.targetKey === digTargetKey(target)) return true;
  const cards = new Set(rootCardsOf(target));
  return rootCardsOf(entry.dig.target).some((card) => cards.has(card));
}

/**
 * The dig waiting (counting or being sent) on this place of this debate, or null. Under the main question that is any dig of one of the
 * same cards, dug alone or with others.
 */
export function waitingDigFor(entries: readonly DigUndoEntry[], parentRunId: string | null, target: DigTarget): DigUndoEntry | null {
  if (parentRunId === null) return null;
  return entries.find((entry) => waiting(entry) && entry.parentRunId === parentRunId && samePlace(entry, target)) ?? null;
}

/** The digs that still wait and belong to this debate (or to a debate under it, when the dig said so). */
export function waitingDigsOf(entries: readonly DigUndoEntry[], runId: string): readonly DigUndoEntry[] {
  const id = runId.toLowerCase();
  return entries.filter((entry) => waiting(entry) && entry.runIds.some((candidate) => candidate.toLowerCase() === id));
}

/** Resolves once no dig of this debate waits any more (sent, refused or undone). Ruling F7: the report waits for it. */
export function waitForDigs(runId: string): Promise<void> {
  if (waitingDigsOf(snapshot, runId).length === 0) return Promise.resolve();
  return new Promise((resolve) => {
    const listener = (): void => {
      if (waitingDigsOf(snapshot, runId).length > 0) return;
      listeners.delete(listener);
      resolve();
    };
    listeners.add(listener);
  });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getSnapshot = (): readonly DigUndoEntry[] => snapshot;
const getServerSnapshot = (): readonly DigUndoEntry[] => EMPTY;
const getClaimed = (): boolean => claims > 0;
const getServerClaimed = (): boolean => false;

/** Every dig note of the site now, oldest first (outside React). */
export function readDigUndo(): readonly DigUndoEntry[] {
  return snapshot;
}

/** Every dig note of the site, oldest first. */
export function useDigUndo(): readonly DigUndoEntry[] {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/**
 * journey-d3 / dig-f16: a page that draws the dig notes in its own bottom stack claims them, so the site-wide holder
 * (app/debates/layout.tsx) does not draw them a second time.
 */
export function useClaimDigNotes(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    claims += 1;
    emit();
    return () => {
      claims -= 1;
      emit();
    };
  }, [active]);
}

export function useDigNotesClaimed(): boolean {
  return useSyncExternalStore(subscribe, getClaimed, getServerClaimed);
}

/** Tests only: forgets every dig and its timer (the module lives as long as the page). */
export function resetDigUndo(): void {
  for (const slot of slots) if (slot.timer !== undefined) clearTimeout(slot.timer);
  slots = [];
  goneDebates.clear();
  claims = 0;
  chain = Promise.resolve();
  emit();
}
