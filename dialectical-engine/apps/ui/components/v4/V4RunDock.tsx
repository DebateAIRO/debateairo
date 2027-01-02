"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { flushSync } from "react-dom";
import type { RunProjection } from "@debateai/contract";
import { onConversationReset } from "@/components/support/sessionChange";
import { announce } from "@/components/Toast";
import { Beam, I } from "@/components/ui/kit";
import { contractClient, holdsNoSession, isNotFound } from "@/lib/contractClient";
import { t, tPlural, type MessageCatalog } from "@/lib/i18n/translate";
import { ownWords } from "@/lib/v4/ownWords";
import { dockMeterOf, dockWordsOf, ownDebateOf, runStillOpen } from "@/lib/v4/runDock";
import { clockText } from "@/lib/v4/stateWords";
import { liveLine } from "@/lib/v4/liveLine";
import { SESSION_ANSWER_LATE_MS } from "@/lib/v4/sessionDoubt";
import { useLiveChanges } from "@/lib/v4/useLiveChanges";
import { takenBack } from "@/lib/v4/takenBack";
import { useWaitPolling } from "@/lib/v4/useWaitPolling";
import { V4RunMeter } from "./V4RunMeter";

/*
 * UX review finding 24, design C at the foot of every page (the owner, 14 Dec 2026: "make it sticky to the footer instead of putting
 * it in the debate screen. Allow the user to browse other debates in the app, and keep it transparent unless the user hovers on it";
 * then "Build it as drawn"). While a person's own debate runs, a bar is pinned to the foot of every page they visit:
 *  - at rest it has no surface; its words and meter stay at full strength and the page fades out behind them;
 *  - a pointer on it, a tap (a phone has no pointer) or the Tab key opens it, solid, into C's band: the question, the count, the
 *    meter with its labels, when it is usually ready, and "Open the debate";
 *  - on the debate's own page it is solid at rest (there it is the main status); on a phone that page's own pinned bar takes the
 *    meter instead (V4BottomStack), so this bar steps back there;
 *  - when the debate is over it turns solid by itself, says "Your answer is ready" with the button, and stays until it is pressed or
 *    closed. On the debate's own page the page's own ready note says it (useV4Ready), so this bar steps back there too.
 * One line per debate when two are open (the second waits for the first: "Waiting for your other question to finish first"), at most
 * three, the newest. Digs keep their own notes, and a debate paused at the month's end its own page's, so neither is shown.
 * Times are clock times from the server, never a countdown (3 Nov rule): "Usually ready by 14:38" (`ready_by`, measured) or, once
 * the page's last read came after it, "Taking longer than usual". The Help button and the page's foot move up by the bar's height
 * (--run-dock-room). Only the page's memory: a debate that ended while no page was open is marked
 * Ready in My questions and is not announced here. Nothing is kept in the browser.
 */

/** How often a running debate is read while the tab is shown (useWaitPolling reads rarely while it is hidden). */
const DOCK_POLL_MS = 10_000;
/** The newest rows of the person's list, where a debate still open is (newest first). */
const INDEX_ROWS = 12;
/** At most this many debates on the bar (one runs; the others wait for it); the debate whose page is open is always one of them. */
const DOCK_RUNS_MAX = 3;
/** "Finished 14:37" only when the page read it running this recently, so the time is the one it ended at, not a guess. */
const FINISHED_SEEN_WITHIN_MS = 60_000;
/** The Help button waits for the bar's first read no longer than this: a slow or lost read must not keep it away. */
const HELP_WAITS_MS = 3_000;

type Live = Readonly<{ runId: string; run: RunProjection; order: number; readAt: number }>;
type Ended = Readonly<{ runId: string; question: string; kind: "READY" | "FAILED"; at: number | null }>;

function questionOf(run: RunProjection): string {
  return ownWords(run.question_line);
}

export function V4RunDock({ catalog, locale }: Readonly<{ catalog: MessageCatalog; locale: string }>) {
  const pathname = usePathname();
  const own = ownDebateOf(pathname);
  const ownRef = useRef(own);
  useEffect(() => {
    ownRef.current = own;
  }, [own]);
  const [live, setLive] = useState<readonly Live[]>([]);
  const liveRef = useRef<readonly Live[]>([]);
  const [ended, setEnded] = useState<readonly Ended[]>([]);
  const endedRef = useRef<readonly Ended[]>([]);
  useEffect(() => { endedRef.current = ended; }, [ended]);
  const dismiss = useCallback((runId: string): void => setEnded((shown) => shown.filter((each) => each.runId !== runId)), []);
  const [open, setOpen] = useState(false);
  // A tab shown again after the bar stopped reading (nothing ran) reads the list again, as a new page would.
  const [shownAgain, setShownAgain] = useState(0);
  // Signed out while this page is open: nothing more is asked, until somebody signs in or a new page opens.
  const [signedOut, setSignedOut] = useState(false);
  const restartKey = `${pathname ?? ""}#${String(shownAgain)}`;
  const listReadFor = useRef<string | null>(null);
  const endedAlone = useRef<() => void>(() => undefined);
  // Another session took the last one's place, and its reads are late or failed: the bar is not shown until they say what is theirs.
  const [doubt, setDoubt] = useState(false);
  /** What of the bar such reads have still to say; null: nothing. */
  const unsure = useRef<{ list: boolean; ended: boolean } | null>(null);
  const late = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const sure = useCallback((what: "list" | "ended"): void => {
    const asked = unsure.current;
    if (asked === null) return;
    asked[what] = false;
    if (asked.list || asked.ended) return;
    unsure.current = null;
    clearTimeout(late.current);
    setDoubt(false);
  }, []);
  const refused = (failure: unknown): never => {
    endedAlone.current();
    if (unsure.current !== null) setDoubt(true);
    throw failure;
  };

  const polling = useWaitPolling(async (stillWanted) => {
    const now = Date.now();
    const order = new Map(liveRef.current.map((each) => [each.runId, each.order] as const));
    // At each new page (and when the tab is shown again), the newest rows of the person's list say which debates are still open.
    if (listReadFor.current !== restartKey) {
      const index = await contractClient.readAnswerIndex(INDEX_ROWS, 0).catch(refused);
      if (!stillWanted()) return "AGAIN";
      listReadFor.current = restartKey;
      for (const row of index.open_runs) {
        if ((row.dug_from ?? null) !== null || row.dig_root !== undefined || !runStillOpen(row.state)) continue;
        if (!order.has(row.run_ref)) order.set(row.run_ref, row.created_at_sequence);
      }
    }
    const reads = await Promise.all([...order.keys()].map(async (runId) => {
      try {
        return { runId, run: await contractClient.readRun(runId) };
      } catch (failure) {
        if (isNotFound(failure)) return { runId, run: null };
        return refused(failure);
      }
    }));
    if (!stillWanted()) return "AGAIN";
    const before = new Map(liveRef.current.map((each) => [each.runId, each] as const));
    const next: Live[] = [];
    const over: Ended[] = [];
    for (const { runId, run } of reads) {
      // A debate paused at the month's end waits for weeks or for Continue: its own page and My questions say so, not every page.
      if (run === null || run.month_pause !== undefined) continue;
      if (runStillOpen(run.state)) {
        next.push({ runId, run, order: order.get(runId) ?? 0, readAt: now });
        continue;
      }
      const seen = before.get(runId);
      // Only a debate this page saw running ends here; on its own page, the page's own note says it.
      if (seen === undefined || runId === ownRef.current) continue;
      // Taken back by its person while it waited: their own act, already said where they pressed, and no ending to tell.
      if (takenBack(run.terminal_reason)) continue;
      over.push({ runId, question: questionOf(run), kind: run.state === "SETTLED" ? "READY" : "FAILED",
        at: now - seen.readAt <= FINISHED_SEEN_WITHIN_MS ? now : null });
    }
    // The newest few, the one that started first on top; the debate whose page is open is always on the bar.
    next.sort((a, b) => a.order - b.order);
    const kept = next.slice(-DOCK_RUNS_MAX);
    const here = next.find((each) => each.runId === ownRef.current);
    if (here !== undefined && !kept.includes(here)) kept.splice(0, 1, here);
    liveRef.current = kept.sort((a, b) => a.order - b.order);
    setLive(liveRef.current);
    sure("list");
    if (over.length > 0) {
      setEnded((shown) => [...shown.filter((each) => !over.some((ending) => ending.runId === each.runId)), ...over]);
      // A screen reader hears it once, as the debate's own page says it.
      for (const ending of over) {
        announce(ending.kind === "READY" ? t(catalog, "v4.ready.answer") : `${t(catalog, "v4.state.DIDNT_FINISH")}. ${ending.question}`);
      }
    }
    return next.length > 0 ? "AGAIN" : "DONE";
  }, { everyMs: DOCK_POLL_MS, restartKey, needsSession: true, enabled: !signedOut });

  // Shown again with nothing running: read the list again (while a debate runs, the polling reads at once by itself).
  useEffect(() => {
    const onVisible = (): void => {
      if (document.visibilityState === "visible" && liveRef.current.length === 0) setShownAgain((count) => count + 1);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  /** A finished debate that is no longer there for whoever holds the session now leaves the bar. */
  const lookAtEnded = useCallback((): void => {
    if (holdsNoSession()) return;
    void Promise.all(endedRef.current.map(({ runId }) => contractClient.readRun(runId).then(() => true, (failure: unknown) => {
      if (isNotFound(failure)) {
        dismiss(runId);
        return true;
      }
      endedAlone.current();
      return false;
    }))).then((said) => {
      if (said.every(Boolean)) sure("ended");
      else if (unsure.current !== null) setDoubt(true);
    });
  }, [dismiss, sure]);
  // Signed out, or somebody else signed in, without a new page: the last person's debates leave the bar at once, and the list is read afresh
  // for whoever holds the session now. So it is when the browser puts the page away, and when it takes it out again.
  useEffect(() => {
    const over = (): void => {
      unsure.current = null;
      clearTimeout(late.current);
      setDoubt(false);
      liveRef.current = [];
      setLive([]);
      setEnded([]);
      setOpen(false);
      setSignedOut(holdsNoSession());
      setShownAgain((count) => count + 1);
    };
    const changed = (event: Event | null): void => {
      if ((event instanceof CustomEvent && (event.detail as { ended?: unknown } | null)?.ended === true) || holdsNoSession()) return over();
      // A session takes the last one's place. Most often it is the same person's, so what the bar says stays; what is not theirs goes.
      setSignedOut(false);
      setShownAgain((count) => count + 1);
      if (liveRef.current.length > 0 || endedRef.current.length > 0) {
        if (unsure.current === null) late.current = setTimeout(() => setDoubt(true), SESSION_ANSWER_LATE_MS);
        unsure.current = { list: true, ended: true };
      }
      lookAtEnded();
    };
    // Another tab of this browser signed out, or in.
    const stopHearing = onConversationReset((reason) => { if (reason === "session-change") changed(null); });
    // A session that ended by itself: no tab says so, a refused line or read does.
    endedAlone.current = () => {
      if (holdsNoSession() && (liveRef.current.length > 0 || endedRef.current.length > 0)) over();
    };
    const stopWatching = liveLine().onOpenChange(() => queueMicrotask(() => endedAlone.current()));
    window.addEventListener("debateai:staff-session-ended", changed);
    window.addEventListener("debateai:session-changed", over);
    const kept = (event: PageTransitionEvent): void => { if (event.persisted) flushSync(over); };
    window.addEventListener("pagehide", kept);
    window.addEventListener("pageshow", kept);
    return () => {
      clearTimeout(late.current);
      stopHearing();
      stopWatching();
      endedAlone.current = () => undefined;
      window.removeEventListener("debateai:staff-session-ended", changed);
      window.removeEventListener("debateai:session-changed", over);
      window.removeEventListener("pagehide", kept);
      window.removeEventListener("pageshow", kept);
    };
  }, [lookAtEnded]);
  // A debate that ended stays on the bar until it is pressed or closed: one deleted meanwhile, on any page, leaves it too.
  const endedReadAt = ended.reduce((oldest, each) => Math.min(oldest, each.at ?? oldest), Number.POSITIVE_INFINITY);
  useLiveChanges(ended.length === 0 || signedOut ? null : { list: true, readAt: Number.isFinite(endedReadAt) ? endedReadAt : 0 }, lookAtEnded);

  // A new page closes the opened bar.
  useEffect(() => {
    setOpen(false);
    setSignedOut(false);
  }, [pathname]);

  const shownEnded = ended.filter((each) => each.runId !== own);

  // Until the first read has said whether a debate runs, a mark stands in this bar's place and the closed Help button is
  // not drawn (96-run-dock.css): Help stands in the corner this bar's room lifts, and it is on the page before the read
  // answers, so it was drawn at the window's foot and then jumped up by the bar's height. Now its first place is its final
  // one. The mark is in the server's page as well, so Help is not drawn there first and then taken away.
  const [helpWaited, setHelpWaited] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setHelpWaited(true), HELP_WAITS_MS);
    return () => window.clearTimeout(timer);
  }, []);
  const reading = !helpWaited && !signedOut && polling.checkedAt === null && !polling.reconnecting;

  // A pointer that rests where the bar arrives has not pointed at it: the band opens for a pointer only once it has moved
  // on the bar (a browser counts a bar that appears under a still pointer as hovered, and the band flew open over the page).
  const [pointed, setPointed] = useState(false);

  // The bar's real height at rest, as the page's bottom room: the page's last line and the Help button sit above it.
  // Measured in the layout phase, so the bar and the room it takes come in one frame.
  const dock = useRef<HTMLDivElement | null>(null);
  const anything = !doubt && (live.length > 0 || shownEnded.length > 0);
  useLayoutEffect(() => {
    const element = dock.current;
    const root = document.documentElement;
    if (element === null || !anything) {
      root.style.removeProperty("--run-dock-room");
      return;
    }
    const height = (): number => Math.ceil(element.getBoundingClientRect().height);
    const set = (): void => root.style.setProperty("--run-dock-room", `${height()}px`);
    // A reader brought back to the foot of a page (Back, a reload) before this bar came stands at the foot of a page shorter
    // by its room, where the bar would cover the last lines. They go down with the room, in the same frame.
    const atFoot = window.scrollY > 0 && root.scrollHeight - window.innerHeight - window.scrollY <= 1;
    set();
    if (atFoot && height() > 0) window.scrollBy({ top: height(), behavior: "instant" });
    const observer = new ResizeObserver(set);
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--run-dock-room");
    };
  }, [anything]);

  if (!anything) return reading ? <span hidden data-run-dock-reading="" /> : null;
  const checkedAt = polling.checkedAt ?? Date.now();
  const ownHere = live.some((each) => each.runId === own);
  const rows = live.map((each) => ({ ...each, words: dockWordsOf(each.run, catalog, locale, checkedAt), meter: dockMeterOf(each.run),
    question: questionOf(each.run), own: each.runId === own }));
  const first = rows[0];

  // A tap opens it (a phone has no pointer); a press on its link or button does what that says.
  const onPress = (event: MouseEvent<HTMLDivElement>): void => {
    if ((event.target as HTMLElement).closest("a,button") !== null) return;
    setOpen((was) => !was);
  };
  const onKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "Escape" && open) {
      setOpen(false);
      event.currentTarget.blur();
    }
  };

  return (
    <div ref={dock} className="runDock" data-run-dock="">
      {shownEnded.map((ending) => (
        <div key={ending.runId} className="rdDone lit crest" data-run-dock-ended={ending.kind}>
          <span className={`tile sm ${ending.kind === "READY" ? "done" : "bad"}`} aria-hidden="true">
            {ending.kind === "READY" ? <I.tick /> : <I.warn />}
          </span>
          <span className="stack g2 rdDoneT">
            <span className="b">{ending.kind === "READY" ? t(catalog, "v4.dock.done") : t(catalog, "v4.state.DIDNT_FINISH")}</span>
            <span className="sm mut num">
              {ending.at === null ? null : t(catalog, "v4.dock.finished", { time: clockText(ending.at, locale) ?? "" })}
              <span className={ending.at === null ? undefined : "rdQ1"}>{ending.at === null ? ending.question : ` · ${ending.question}`}</span>
            </span>
          </span>
          <Link className="btn sm" href={`/debates/${encodeURIComponent(ending.runId)}`} onClick={() => dismiss(ending.runId)}>
            {ending.kind === "READY" ? t(catalog, "v4.dock.read") : t(catalog, "v4.dock.open")}
          </Link>
          <button type="button" className="rdX" aria-label={t(catalog, "v4.dock.close")} title={t(catalog, "v4.dock.close")}
            onClick={() => dismiss(ending.runId)}>
            <I.x />
          </button>
        </div>
      ))}
      {first === undefined ? null : (
        <div
          className={`rdRun${ownHere ? " own" : ""}${open ? " open" : ""}${pointed ? " pointed" : ""}`}
          role="group"
          aria-label={t(catalog, "v4.dock.label", { status: first.words.count })}
          tabIndex={0}
          onClick={onPress}
          onPointerMove={pointed ? undefined : () => setPointed(true)}
          onKeyDown={onKey}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
          }}
          data-run-dock-run=""
        >
          {/* Opened: C's band, one row per debate. A screen reader reads it at full strength, opened or not. */}
          <div className="rdFull lit">
            <Beam />
            {rows.map((row) => (
              <div key={row.runId} className="rdRow" data-run-dock-row={row.runId}>
                {row.own ? null : <p className="rdQ">{row.question}</p>}
                <div className="rdTop">
                  <span className={`state lg ${row.words.working ? "run" : "wait"}`}><i aria-hidden="true" /><span>{row.words.count}</span></span>
                  <span className="rdTopR">
                    {row.words.when === null ? null : <span className="sm mut num">{row.words.when}</span>}
                    {row.own ? null : <Link className="link" href={`/debates/${encodeURIComponent(row.runId)}`}>{t(catalog, "v4.dock.open")}</Link>}
                  </span>
                </div>
                <V4RunMeter segments={row.meter} label={row.words.meterLabel} catalog={catalog} />
                {row.words.fell > 0 ? <p className="sm t2">{tPlural(catalog, "v4.dock.fell", row.words.fell, locale)}</p> : null}
                {row.words.longer ? <p className="sm">{t(catalog, "v4.wait.longer")}</p> : null}
              </div>
            ))}
          </div>
          {/* At rest: one line per debate. The opened band says the same to a screen reader, so this is for the eye. */}
          <div className="rdSlim" aria-hidden="true">
            {rows.map((row, index) => (
              <div key={row.runId} className="rdLine">
                <span className={`state ${row.words.working ? "run" : "wait"}`}><i /><span>{row.words.line}</span></span>
                <V4RunMeter segments={row.meter} label="" catalog={catalog} />
                {row.words.when === null ? null : <span className="rdWhen sm num">{row.words.when}</span>}
                {index === 0 ? <I.chev className="ic rdHint" /> : <span className="rdHint" />}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
