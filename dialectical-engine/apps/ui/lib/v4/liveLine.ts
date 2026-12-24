import { heldSessionCookie } from "../contractClient.js";
import { createLiveWire, LIVE_SPREAD_MAX_MS, livePath, type LiveAddress, type LiveDebate, type LiveEnd, type LiveKind, type LiveWire } from "./liveWire.js";

/*
 * The tab's one live line to the server. Every part of the page that wants to hear of a change listens here (`useLiveChanges`), and they
 * share one connection. The line only ever says "something changed": it reads nothing for the page and draws nothing.
 *
 * News belongs to an account: when the person signs out, or another one signs in, what waits and what is asked for the old one is dropped.
 *
 * It is quiet about its own troubles. When there is no line (too many are open, an older server, a network that holds answers back) the tab
 * looks once a minute instead, while it is on screen and when it comes back to the front, and the listeners hear of changes later.
 */

/** With no listener left for this long the line closes; a page that follows the last one finds it open. */
export const LINGER_MS = 10_000;
/** The parts of a page start and stop listening within a moment of each other: the line is aimed once for all of them. */
export const SETTLE_MS = 200;
/** A tab out of sight for this long closes its line, and opens it again when it is looked at. */
export const HIDDEN_CLOSE_MS = 60_000;
/** The server sends a heartbeat every 15 s: no byte for this long is a line that died without a word. */
export const SILENT_DEAD_MS = 40_000;
/** The first return after a drop comes at a random moment in this window, so an upload does not bring every tab back in one second. */
export const RETURN_FIRST_MS: readonly [number, number] = [1_000, 5_000];
/** The window doubles after each failure, up to here. */
export const RETURN_LONGEST_MS = 60_000;
/** A line that lived this long worked: the next return starts again from the first window. */
export const LIVED_MS = 30_000;
/** Without a line, one look this often. */
export const LOOK_EVERY_MS = 60_000;
/**
 * When a line that worked is lost and has not come back by itself, the first look comes in this window, so that what happened as it broke
 * is not a minute late. Only the first: an office of many pages without a line must stay within what the server allows one address.
 */
export const LOOK_FIRST_MS: readonly [number, number] = [10_000, 15_000];
/** A look without an answer for this long is given up. */
export const LOOK_LIMIT_MS = 30_000;
/** After "too many lines", an older server or a network that holds answers back, the line is tried again this much later, */
export const ASIDE_MS = 15 * 60_000;
/** and up to this much later still: tabs refused together do not come back together. */
export const ASIDE_SPREAD_MS = 3 * 60_000;
/** The longest wait a server can ask for. A browser's timer that is set for weeks ahead fires at once. */
export const ASIDE_LONGEST_MS = 60 * 60_000;
/** No listener is told more often than this: each telling may cost a read and a redraw. */
export const TELL_GAP_MS = 10_000;
/** Data read at most this long before the line opened counts as read at its opening. */
export const FRESH_ENOUGH_MS = 3_000;
/** Coming back to the front, back online or to another page opens a failing line, or looks, at most this often. */
const RETURN_GAP_MS = 5_000;
const LOOK_GAP_MS = 10_000;

/**
 * What a listener wants to hear about, and how fresh what it shows is. That is what closes the gap between the page's read and the line's
 * opening, so it is asked for: `token` is what the public read answered in its `x-debateai-live` header (null when it had none), `readAt`
 * the moment (`Date.now()`) the read now on screen was sent.
 */
export type LiveWatch =
  | Readonly<{ publicRef: string; token: string | null }>
  | Readonly<{ runId: string; readAt: number }>
  | Readonly<{ list: true; readAt: number }>;

export type LiveChange = Readonly<{
  kinds: readonly LiveKind[];
  /** True: the server said so. False: a slow look, or a gap the line cannot vouch for; it may be nothing, so compare before drawing. */
  certain: boolean;
}>;

/** What the line asks of the browser; a test hands in its own. */
export type LiveSurroundings = Readonly<{
  hidden: () => boolean;
  /** Something that names the session this browser holds, or null. Compared, never sent or kept. */
  session: () => string | null;
  /** Calls back when the tab is shown or hidden, comes back online, is put away or taken out (back/forward), or the session changes. */
  watch: (heard: (what: "shown" | "hidden" | "online" | "putAway" | "session") => void) => () => void;
  random: () => number;
}>;

export type LiveLine = Readonly<{
  /** Starts listening; answers how to stop. */
  listen: (watch: LiveWatch, heard: (change: LiveChange) => void) => Readonly<{ update: (watch: LiveWatch) => void; stop: () => void }>;
  /** True while a line is open and heard from: a page may rest its own timers. */
  isOpen: () => boolean;
  /** Told as the line opens and closes, and as it is refused because the session is over. */
  onOpenChange: (heard: () => void) => () => void;
}>;

/** A token, where it came from (a line's, or a slow look's, stands for all that the line watches; a public read's for that page alone), and when. */
type Token = Readonly<{ value: string; from: "LINE" | "READ"; at: number }>;
type Line = { stop: AbortController; startedAt: number; byteAt: number; alive: boolean; sent: Token | null; heardAt: number | null };

type Listener = {
  watch: LiveWatch;
  heard: (change: LiveChange) => void;
  /** What this listener shows is known to hold everything up to this moment. */
  freshAt: number;
  toldAt: number;
  pending: { kinds: Set<LiveKind>; certain: boolean; due: number } | null;
  /** The account whose list or debate this listener shows, by its session; null for none. Of no meaning for a public debate. */
  account: string | null;
};

const PUBLIC_KINDS: readonly LiveKind[] = ["PAGE", "CARDS"];
const RUN_KINDS: readonly LiveKind[] = ["PAGE", "CARDS", "DEBATE"];
const LIST_KINDS: readonly LiveKind[] = ["LIST"];
const kindsOf = (watch: LiveWatch): readonly LiveKind[] => "list" in watch ? LIST_KINDS : "runId" in watch ? RUN_KINDS : PUBLIC_KINDS;

function debateOf(watch: LiveWatch): LiveDebate | null {
  return "list" in watch ? null : "runId" in watch ? { runId: watch.runId } : { publicRef: watch.publicRef };
}

export function createLiveLine(surroundings: LiveSurroundings, wire: LiveWire = createLiveWire()): LiveLine {
  const listeners: Listener[] = [];
  const openWatchers = new Set<() => void>();
  let leaveSurroundings: (() => void) | null = null;

  /** Where the line goes now, and for which account: `key` changes with both. Null: nothing here can be listened to. */
  let target: Readonly<{ address: LiveAddress; key: string; account: string | null }> | null = null;
  let token: Token | null = null;
  let current: Line | null = null;
  /** No line for now: why, and until when. */
  let aside: Readonly<{ why: "OVER" | "MISSING" | "HELD_BACK"; until: number }> | null = null;
  /** The session the server said is over: a browser that still holds its cookie does not ask with it again. */
  let endedSession: string | null = null;
  let failures = 0;
  let silent = 0;
  let refusedLooks = 0;
  let triedAt = Number.NEGATIVE_INFINITY;
  let lookedAt = Number.NEGATIVE_INFINITY;
  let hiddenSince: number | null = null;
  let look: AbortController | null = null;

  // One timer per name, so there is one return, one look and one telling ahead at a time, never two.
  const timers = new Map<"aim" | "open" | "linger" | "hide" | "watchdog" | "look" | "lookLimit" | "tell", ReturnType<typeof setTimeout>>();
  type Timer = Parameters<typeof timers.set>[0];
  const drop = (...names: readonly Timer[]): void => {
    for (const name of names) {
      clearTimeout(timers.get(name));
      timers.delete(name);
    }
  };
  const later = (name: Timer, ms: number, run: () => void): void => {
    drop(name);
    timers.set(name, setTimeout(() => {
      timers.delete(name);
      run();
    }, Math.max(0, ms)));
  };
  const between = (from: number, to: number): number => from + surroundings.random() * (to - from);

  // ---- the account ----

  /** The session this browser holds, unless the server said that it is over. */
  const accountNow = (): string | null => {
    const session = surroundings.session();
    return session === endedSession ? null : session;
  };
  /** Signed out, or another person signed in, here or in another tab, since the line was aimed or a listener was last told whose it is. */
  const accountMoved = (): boolean => {
    const account = accountNow();
    return (target !== null && target.account !== account) || listeners.some((one) => !("publicRef" in one.watch) && one.account !== account);
  };
  /**
   * What waits to be told of the old account's list and debates is dropped. When there is a new account, whoever shows them is told once to
   * look, so that nothing of the old one stays on the screen. After a sign-out nobody is told: there is nothing to read.
   */
  const handOver = (): void => {
    const account = accountNow();
    for (const one of listeners) {
      if ("publicRef" in one.watch || one.account === account) continue;
      one.account = account;
      one.pending = null;
      if (account === null) continue;
      one.toldAt = Number.NEGATIVE_INFINITY;
      maybeChanged(one);
      one.freshAt = Date.now();
    }
  };

  const isOpen = (): boolean => current?.alive === true;
  const tellOpen = (): void => {
    for (const heard of [...openWatchers]) heard();
  };

  // ---- telling the listeners ----

  const heardByLine = (listener: Listener): boolean => {
    if (target === null) return false;
    const { debate, signedIn } = target.address;
    if ("list" in listener.watch) return signedIn;
    return debate !== null && JSON.stringify(debate) === JSON.stringify(debateOf(listener.watch));
  };

  /** Tells what is due, and sets the timer for the rest. A tab out of sight is told when it is looked at. */
  const tell = (): void => {
    drop("tell");
    if (surroundings.hidden()) return;
    if (accountMoved()) replan();
    const now = Date.now();
    let next = Number.POSITIVE_INFINITY;
    for (const listener of [...listeners]) {
      const { pending } = listener;
      if (pending === null || !listeners.includes(listener)) continue;
      // Further ahead than any wait here: the device's clock was set back, and the news is due.
      if (pending.due > now && pending.due - now <= LIVE_SPREAD_MAX_MS + TELL_GAP_MS) {
        next = Math.min(next, pending.due);
        continue;
      }
      listener.pending = null;
      listener.toldAt = now;
      try {
        listener.heard(Object.freeze({ kinds: Object.freeze([...pending.kinds]), certain: pending.certain }));
      } catch {
        // One listener's failure never stops the others, or the line.
      }
    }
    if (next !== Number.POSITIVE_INFINITY) later("tell", next - Date.now(), tell);
  };

  const queue = (listener: Listener, kinds: readonly LiveKind[], certain: boolean, waitMs = 0): void => {
    const now = Date.now();
    const gap = Math.min(TELL_GAP_MS, Math.max(0, listener.toldAt + TELL_GAP_MS - now));
    const due = now + Math.max(waitMs, gap);
    const { pending } = listener;
    if (pending === null) listener.pending = { kinds: new Set(kinds), certain, due };
    else {
      for (const kind of kinds) pending.kinds.add(kind);
      pending.certain &&= certain;
      pending.due = Math.min(pending.due, due);
    }
  };
  const maybeChanged = (listener: Listener): void => queue(listener, kindsOf(listener.watch), false);

  /** Does the server, comparing with this token, compare with what the listener shows? If not, a change may have gone by untold. */
  const compared = (listener: Listener, sent: Token | null): boolean => {
    if (sent === null) return false;
    if (sent.from === "LINE" && listener.freshAt >= sent.at - FRESH_ENOUGH_MS) return true;
    return "publicRef" in listener.watch && listener.watch.token === sent.value;
  };
  const missedSomething = (listener: Listener, sent: Token | null): boolean => !compared(listener, sent) && Date.now() - listener.freshAt > FRESH_ENOUGH_MS;

  // ---- the slow look ----

  const looksNeeded = (): boolean => listeners.length > 0 && !surroundings.hidden() && (!isOpen() || listeners.some((one) => !heardByLine(one)));
  /** A look already ahead keeps its time unless `anew`: a line that keeps failing must not keep putting it off. */
  const planLook = (ms: number, anew = false): void => {
    if (!looksNeeded()) drop("look");
    else if (anew || !timers.has("look")) later("look", ms, () => void lookNow());
  };

  const endLook = (): void => {
    look?.abort();
    look = null;
    drop("lookLimit");
  };

  /** A look takes the place of one that is still waiting: whatever became of the last one, there is a next. */
  const lookNow = async (): Promise<void> => {
    if (accountMoved()) return replan();
    if (!looksNeeded()) return;
    endLook();
    lookedAt = Date.now();
    planLook(LOOK_EVERY_MS, true);
    // A second debate on the same page is not what the line watches: its listener reads for itself.
    const apart = listeners.filter((one) => !heardByLine(one));
    // Without a session the person's own list and debates have nothing to read.
    for (const one of apart) if ("publicRef" in one.watch || accountNow() !== null) maybeChanged(one);
    if (!isOpen() && aside?.why === "MISSING") listeners.filter(heardByLine).forEach(maybeChanged);
    tell();
    if (isOpen() || target === null || aside?.why === "MISSING") return;

    const watched = target;
    const known = token;
    const asking = new AbortController();
    look = asking;
    later("lookLimit", LOOK_LIMIT_MS, endLook);
    const answer = await wire.once(watched.address, known?.value ?? null, asking.signal);
    if (look !== asking) return;
    endLook();
    if (watched !== target || isOpen()) return;
    const mine = listeners.filter(heardByLine);
    if (answer.kind !== "OVER") refusedLooks = 0;
    if (answer.kind === "TOKEN") {
      const moved = known !== null && answer.token !== known.value;
      for (const one of mine) {
        if (moved || missedSomething(one, known)) maybeChanged(one);
        one.freshAt = Date.now();
      }
      token = { value: answer.token, from: "LINE", at: Date.now() };
    } else if (answer.kind === "SIGNED_OUT") signedOut();
    else if (answer.kind === "MISSING") {
      setAside("MISSING");
      mine.forEach(maybeChanged);
    } else if (answer.kind === "OVER") {
      // The looks have a limit of their own. One refused look is passed over; when they keep being refused, the listeners read for themselves.
      refusedLooks += 1;
      if (refusedLooks > 1) mine.forEach(maybeChanged);
    } else if (answer.answered) mine.forEach(maybeChanged);
    tell();
  };

  // ---- the line ----

  const setAside = (why: "OVER" | "MISSING" | "HELD_BACK", atLeastMs = 0): void => {
    const ms = Math.min(ASIDE_LONGEST_MS, Math.max(ASIDE_MS, atLeastMs)) + between(0, ASIDE_SPREAD_MS);
    aside = { why, until: Date.now() + ms };
    planOpen(ms);
  };

  /** Asked again when the moment comes: by then the listeners may have left, or the tab gone out of sight. */
  const mayOpen = (): boolean => current === null && target !== null && listeners.length > 0 && !surroundings.hidden();
  const planOpen = (ms: number): void => {
    if (!mayOpen()) return;
    if (ms > 0) later("open", ms, open);
    else open();
  };

  /** Now, unless the line was put aside, or failed a moment ago: neither a quick change of tabs nor of pages may hammer a server in trouble. */
  const openWhenAllowed = (): void => {
    const now = Date.now();
    if (aside !== null) planOpen(Math.min(ASIDE_LONGEST_MS + ASIDE_SPREAD_MS, aside.until - now));
    else planOpen(failures > 0 ? Math.min(RETURN_GAP_MS, triedAt + RETURN_GAP_MS - now) : 0);
  };

  const close = (): void => {
    const line = current;
    if (line === null) return;
    current = null;
    drop("watchdog");
    line.stop.abort();
    if (line.alive) {
      for (const one of listeners) if (heardByLine(one)) one.freshAt = Math.max(one.freshAt, line.byteAt);
      tellOpen();
    }
  };

  const open = (): void => {
    if (!mayOpen() || target === null) return;
    drop("open");
    aside = null;
    endLook();
    const now = Date.now();
    const line: Line = { stop: new AbortController(), startedAt: now, byteAt: now, alive: false, sent: token, heardAt: null };
    current = line;
    triedAt = now;
    const mine = (run: () => void) => (): void => {
      if (current === line) run();
    };
    const watchdog = (): void => later("watchdog", SILENT_DEAD_MS, mine(() => ended({ kind: "CLOSED" }, true)));
    watchdog();
    void wire.open(target.address, token?.value ?? null, {
      onByte: mine(() => {
        // The line belongs to the account it was opened for.
        if (accountMoved()) replan();
        if (current !== line) return;
        line.byteAt = Date.now();
        watchdog();
        if (!line.alive) lineIsOpen(line);
      }),
      onToken: (value) => mine(() => {
        token = { value, from: "LINE", at: Date.now() };
      })(),
      onChange: (kind, spreadMs) => mine(() => {
        line.heardAt = Date.now();
        const wait = between(0, spreadMs);
        for (const one of listeners) if (heardByLine(one) && kindsOf(one.watch).includes(kind)) queue(one, [kind], true, wait);
        tell();
      })()
    }, line.stop.signal).then((end) => mine(() => ended(end, false))());
  };

  /** The first byte: the line works. Whoever shows something older than what the server compares with is told to look. */
  const lineIsOpen = (line: Line): void => {
    line.alive = true;
    aside = null;
    silent = 0;
    refusedLooks = 0;
    for (const one of listeners) if (heardByLine(one) && missedSomething(one, line.sent)) maybeChanged(one);
    planLook(LOOK_EVERY_MS);
    tellOpen();
    tell();
  };

  const ended = (end: LiveEnd, silently: boolean): void => {
    const line = current;
    if (line === null) return;
    if (line.alive && Date.now() - line.startedAt >= LIVED_MS) failures = 0;
    const neverHeard = silently && !line.alive;
    close();
    if (end.kind === "SIGNED_OUT") return signedOut();
    if (end.kind === "OVER") {
      setAside("OVER", end.retryAfterMs);
      // Refused before anything was compared: the first look comes soon, and not at the same moment in every refused tab.
      return planLook(between(0, LOOK_EVERY_MS), true);
    }
    if (end.kind === "MISSING") {
      setAside("MISSING");
      // The same answer says "this debate is gone", which its page must learn now.
      return void lookNow();
    }
    // Opened, and never a byte: something on the way holds the answer back. Twice is enough to know.
    silent = neverHeard ? silent + 1 : silent;
    if (end.kind === "UNREADABLE" || silent >= 2) setAside("HELD_BACK");
    else {
      const longest = Math.min(RETURN_LONGEST_MS, RETURN_FIRST_MS[1] * 2 ** failures);
      planOpen(between(failures === 0 ? RETURN_FIRST_MS[0] : longest / 2, longest));
      failures += 1;
    }
    // Behind a line that never worked a look is ahead already, and keeps its time.
    planLook(between(...LOOK_FIRST_MS));
  };

  const signedOut = (): void => {
    endedSession = target?.account ?? null;
    replan();
    // A page of the person's own has no visitor's line to open next, so this is the only word it gets that their session is over.
    tellOpen();
  };

  /** Goes where the listeners now point: the debate last asked for, and the account when there is a session. */
  const replan = (): void => {
    const account = accountNow();
    const signedIn = account !== null;
    const debates = listeners.map((one) => debateOf(one.watch)).filter((debate) => debate !== null && (signedIn || "publicRef" in debate));
    const address: LiveAddress = { signedIn, debate: debates.at(-1) ?? null };
    const path = listeners.length === 0 ? null : livePath(address);
    const next = path === null ? null : { address, key: `${path} ${account ?? ""}`, account };
    if (next?.key !== target?.key) {
      endLook();
      close();
      drop("open");
      // "Too many" is about this browser, so it stands for the next debate too; "not here" was about that debate or that server.
      if (aside?.why === "MISSING" || next?.address.signedIn !== target?.address.signedIn) aside = null;
      target = next;
      token = null;
    } else target = next;
    // After the close: that one counts what is on the screen as fresh, and it is the old account's.
    if (accountMoved()) {
      handOver();
      tell();
    }
    if (target === null) return planLook(LOOK_EVERY_MS);
    if (token === null) {
      const read = listeners.find((one) => heardByLine(one) && "publicRef" in one.watch && one.watch.token !== null)?.watch;
      if (read !== undefined && "publicRef" in read && read.token !== null) token = { value: read.token, from: "READ", at: Date.now() };
    }
    if (!timers.has("open")) openWhenAllowed();
    planLook(LOOK_EVERY_MS);
  };
  /** The parts of a page come and go together: the line is aimed once for all of them. */
  const aim = (): void => later("aim", SETTLE_MS, () => {
    if (listeners.length > 0) replan();
  });

  // ---- the tab ----

  /** Shown again, or back online: one line opened, or one look, however many of these events come together. */
  const back = (networkChanged: boolean): void => {
    if (surroundings.hidden()) return;
    drop("hide");
    const now = Date.now();
    const away = hiddenSince === null ? 0 : now - hiddenSince;
    hiddenSince = null;
    if (listeners.length === 0) return;
    if (current !== null) {
      const old = now - current.byteAt > SILENT_DEAD_MS || away >= HIDDEN_CLOSE_MS;
      if (old || (networkChanged && now - current.startedAt > RETURN_GAP_MS)) close();
    }
    replan();
    if (aside !== null && (now >= aside.until || (networkChanged && aside.why === "HELD_BACK"))) aside = null;
    if (aside === null) openWhenAllowed();
    if (looksNeeded() && (aside !== null || isOpen()) && now - lookedAt >= LOOK_GAP_MS) void lookNow();
    tell();
  };

  const putAway = (): void => {
    endLook();
    close();
    drop("aim", "open", "hide", "watchdog", "look", "tell");
  };

  const heardFromTab = (what: "shown" | "hidden" | "online" | "putAway" | "session"): void => {
    if (what === "shown") back(false);
    else if (what === "online") back(true);
    else if (what === "session") replan();
    else {
      hiddenSince ??= Date.now();
      if (what === "putAway") return putAway();
      // The line stays for a short look elsewhere; everything else waits for the tab to be looked at.
      drop("open", "look", "tell");
      later("hide", HIDDEN_CLOSE_MS, putAway);
    }
  };

  // ---- listening ----

  /** Since the line last heard anything this listener wants, is what it shows newer? If not, it is told to look. */
  const catchUp = (listener: Listener): void => {
    const line = current;
    if (line === null || !line.alive || !heardByLine(listener)) return;
    const { watch } = listener;
    const sameAsLine = "publicRef" in watch && watch.token !== null
      && (watch.token === token?.value || (line.heardAt === null && watch.token === line.sent?.value));
    if (sameAsLine) return;
    const since = Math.max(line.heardAt ?? 0, line.startedAt - FRESH_ENOUGH_MS);
    if (listener.freshAt < since) {
      maybeChanged(listener);
      tell();
    }
  };

  // A public read says how fresh it is by its token alone.
  const freshnessOf = (watch: LiveWatch): number => "publicRef" in watch ? 0 : watch.readAt;

  return Object.freeze({
    listen(watch, heard) {
      const listener: Listener = { watch, heard, freshAt: freshnessOf(watch), toldAt: Number.NEGATIVE_INFINITY, pending: null, account: accountNow() };
      listeners.push(listener);
      drop("linger");
      leaveSurroundings ??= surroundings.watch(heardFromTab);
      hiddenSince = surroundings.hidden() ? hiddenSince ?? Date.now() : null;
      aim();
      catchUp(listener);
      return Object.freeze({
        update(next: LiveWatch) {
          listener.watch = next;
          listener.freshAt = Math.max(listener.freshAt, freshnessOf(next));
        },
        stop() {
          const at = listeners.indexOf(listener);
          if (at === -1) return;
          listeners.splice(at, 1);
          if (listeners.length > 0) return aim();
          drop("aim", "look", "tell");
          later("linger", LINGER_MS, () => {
            putAway();
            leaveSurroundings?.();
            leaveSurroundings = null;
            target = null;
            token = null;
            failures = 0;
          });
        }
      });
    },
    isOpen,
    onOpenChange(heard) {
      openWatchers.add(heard);
      return () => {
        openWatchers.delete(heard);
      };
    }
  });
}

/** The browser as the line sees it. */
export function browserSurroundings(): LiveSurroundings {
  return Object.freeze({
    hidden: () => document.visibilityState === "hidden",
    session: heldSessionCookie,
    random: Math.random,
    watch(heard) {
      const onVisibility = (): void => heard(document.visibilityState === "hidden" ? "hidden" : "shown");
      const onOnline = (): void => heard("online");
      // An open line keeps a page out of the back/forward cache, and a page that is left needs none.
      const onPageHide = (): void => heard("putAway");
      const onPageShow = (event: PageTransitionEvent): void => {
        if (event.persisted) heard("shown");
      };
      // Fired in this tab when it signs out or its session is replaced (lib/endSession.ts). A sign-out in another tab is seen at the next heartbeat.
      const onSession = (): void => heard("session");
      document.addEventListener("visibilitychange", onVisibility);
      window.addEventListener("online", onOnline);
      window.addEventListener("pagehide", onPageHide);
      window.addEventListener("pageshow", onPageShow);
      window.addEventListener("debateai:staff-session-ended", onSession);
      return () => {
        document.removeEventListener("visibilitychange", onVisibility);
        window.removeEventListener("online", onOnline);
        window.removeEventListener("pagehide", onPageHide);
        window.removeEventListener("pageshow", onPageShow);
        window.removeEventListener("debateai:staff-session-ended", onSession);
      };
    }
  });
}

let tabLine: LiveLine | null = null;
/** This tab's line, made when the first part of a page listens. */
export function liveLine(): LiveLine {
  tabLine ??= createLiveLine(browserSurroundings());
  return tabLine;
}
