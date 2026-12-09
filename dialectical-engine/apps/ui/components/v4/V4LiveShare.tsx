"use client";

import { useEffect, useRef, useState } from "react";
import type { RunProjection, RunQuotaExpected } from "@debateai/contract";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { LIVE_SHARE_EVERY_MS, liveShareLine } from "@/lib/v4/money";
import { quotaChanged } from "@/lib/v4/quotaPulse";

/*
 * While a debate or dig runs, its page says what its own work has used of the person's month so far beside what it was expected to take,
 * with a small bar: "Used so far: 1.2% of your month, of about 3.0% expected." Both figures ride on the run read the page already makes
 * every few seconds while the run is live (V4DebateClient's useWaitPolling): no read of its own, no new connection. The line takes a new
 * figure at a calm pace (LIVE_SHARE_EVERY_MS), and when the figure moved the header's quota circle reads again at that same moment
 * (quotaChanged), never while the tab is hidden: there the line keeps its figures, and the circle catches up once the tab is shown
 * again, by its own read on the tab's return (lib/v4/quotaPulse.ts useQuotaRefresh). Once the run ends the line goes and nothing more is read for it. The expected figure is the one stored at Start: the run
 * read's `quota_expected`, or until that read carries it the ask's own answer (the start's hand-off), never a fresh room read. A
 * team-funded person and a debate asked before the figure was stored have none, and see nothing new. Nothing is kept in the browser.
 */

/** The figures the live line shows: what was used so far and what was expected, for one run. */
export type LiveShareShown = Readonly<{ runId: string; soFar: number; expected: RunQuotaExpected }>;

/** An expected figure as one value, so two reads of the same figure are the same. */
function expectedKey(expected: RunQuotaExpected | null): string | null {
  return expected === null ? null
    : `${expected.basis}:${String(expected.month_low_permille)}:${String(expected.month_permille)}:${String(expected.month_high_permille)}`;
}

/**
 * The live line's figures from the run read while the run is live, taken at most every LIVE_SHARE_EVERY_MS; null once it ended, while
 * the read says nothing of its use yet, and without an expected figure. `askExpected`: the ask's own answer, for the first reads. A
 * figure that moved before its time is taken when its time comes, from what the page already read (a timer, never a read).
 */
export function useLiveShare(run: RunProjection | null, askExpected: RunQuotaExpected | null): LiveShareShown | null {
  const live = run !== null && run.state !== "SETTLED" && run.state !== "FAILED";
  const runId = live ? run.run_ref : null;
  const soFar = live ? run.quota_so_far_basis_points ?? null : null;
  const expected = live ? run.quota_expected ?? askExpected : null;
  // The figure itself, for the effect below, which runs only when its value (expectedNow) changes, not each read's new object.
  const latest = useRef(expected);
  useEffect(() => {
    latest.current = expected;
  });
  const expectedNow = expectedKey(expected);
  const [shown, setShown] = useState<LiveShareShown | null>(null);
  const [due, setDue] = useState(0);
  const takenAt = useRef(0);
  useEffect(() => {
    const figure = latest.current;
    if (runId === null || soFar === null || figure === null) return undefined;
    const same = shown !== null && shown.runId === runId;
    if (same && shown.soFar === soFar && expectedKey(shown.expected) === expectedNow) return undefined;
    const wait = LIVE_SHARE_EVERY_MS - (Date.now() - takenAt.current);
    if (same && wait > 0) {
      const timer = window.setTimeout(() => setDue((count) => count + 1), wait);
      return () => window.clearTimeout(timer);
    }
    takenAt.current = Date.now();
    setShown(Object.freeze({ runId, soFar, expected: figure }));
    // The first figure is the page's own first look; every later one is a moment the quota moved, so the header's circle reads again,
    // unless no one sees it: a hidden tab's figures are read again when it is shown (useQuotaRefresh), so nothing is owed then.
    if (same && document.visibilityState !== "hidden") quotaChanged();
    return undefined;
  }, [runId, soFar, expectedNow, shown, due]);
  return runId !== null && shown !== null && shown.runId === runId ? shown : null;
}

/** The live line with its small bar (of the expected high figure, full once it is passed); nothing without a figure to say. */
export function V4LiveShareLine({ shown, dig, catalog, locale }: Readonly<{ shown: LiveShareShown | null; dig: boolean; catalog: MessageCatalog;
  locale: string }>) {
  const live = shown === null ? null : liveShareLine(shown.soFar, shown.expected, dig, locale);
  if (live === null) return null;
  return (
    <p className="sm mut m4LiveShare" data-live-share={live.over ? "over" : "within"}>
      <span className="m4LiveBar" aria-hidden="true"><i style={{ width: `${String(Math.round(live.fill * 100))}%` }} /></span>
      <span>{t(catalog, live.line.key, live.line.values)}</span>
    </p>
  );
}
