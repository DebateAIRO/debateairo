"use client";

import { useId, useState } from "react";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import type { DigRetry } from "@/lib/v4/digRetry";
import { continueCounts, sayNothingTaken, stoppedKeptKey } from "@/lib/v4/failedRun";
import type { DigView } from "@/lib/v4/types";
import { V4FinishedMailTick } from "./V4FinishedMailTick";
import { unDot } from "./V4MapUndoNote";

/*
 * Owner review 3 Nov 2026 (wait-f18, dig-f12): what a dig that did not finish says in its panel, under "This dig didn't
 * finish.": its plain reason, said about the dig (the owner's answer to question 3, 5 Nov 2026: one line per reason group,
 * the same as the dig's own failed page), "Nothing was taken from your quota for this." only when the server confirms it
 * (never when some was used, question 20 A), then the way on. [Try this dig again] digs the same picks with the same
 * Quick/Thorough choice through the usual Undo note (lib/v4/digRetry.ts). After a second failure of the same dig:
 * "This keeps failing. Write your report; it uses everything that finished." ("Write my report" stays in the rail and the
 * header, never beside a dig button.) A dig already tried again shows no second button here, and its reason promises no
 * later try (the owner's third round, 5 Nov: the AIs-unavailable line drops "You can try it again in a while.").
 * V4 start step, Task 57m (owner 8 Nov, "Use these drafts"): a dig whose two continues failed again offers no button and says "This keeps
 * failing. We're looking into it, and a future fix will solve it. You can still write your report; it uses everything that finished."
 * Migration 0257: that line says the team is working on it, that the dig then continues from where it stopped by itself, and that what the
 * dig took is given back if what was found cannot be used again (so no other quota line stands beside it), and the panel offers the one tick "Email me when it has finished" for this dig.
 * Migration 0261: once the team ended the dig, the owner's own sentence that it cannot continue and that nothing was taken from the quota
 * stands alone: no reason line above it, no separate quota line, and no tick.
 * A dig that stopped partway with some of the quota used, and that its button continues, says what was found is kept (stoppedKeptKey).
 */

export type V4FailedDigs = Readonly<{
  /** What this failed dig's panel offers. */
  retryOf: (dig: DigView) => DigRetry;
  /** Starts the retry (the page's usual Undo window). */
  onRetry: (dig: DigView) => void;
  /**
   * The button's own words, with what the press takes, and why it cannot be pressed now (`rest`). Null or absent: "Try this dig again".
   */
  pressOf?: (dig: DigView) => Readonly<{ label: string; rest: string | null }> | null;
  /**
   * The plain line for a dig's stored reason, said about the dig (lib/v4/failedRun.ts digFailureMessage). `keepsFailing`
   * (optional): the same dig keeps failing, so the line promises no later try (the owner's third round, 5 Nov).
   */
  reasonText: (reason: string | null | undefined, keepsFailing?: boolean) => string;
}>;

export function V4DigFailed({ dig, failed, digBusy, rest: pageRest = null, catalog }: Readonly<{
  dig: DigView;
  failed: V4FailedDigs;
  /** Another dig is in its Undo window or being sent: the button waits. */
  digBusy: boolean;
  /**
   * ACCESS-9 / journey-f14 (the wave-2 checks, 4 Nov): digging rests while the report is written, with this reason. The
   * button stays where it is and focusable (aria-disabled), names the visible line under it, and a press gives that line
   * the shared 1-second highlight again. Null: no rest.
   */
  rest?: string | null;
  catalog: MessageCatalog;
}>) {
  const restId = useId();
  const [replay, setReplay] = useState(0);
  if (dig.state !== "FAILED") return null;
  const retry = failed.retryOf(dig);
  const press = retry.kind === "OFFER" ? failed.pressOf?.(dig) ?? null : null;
  const rest = pageRest ?? press?.rest ?? null;
  // A dig whose run could not be read has no reason of its own: the fixed "stopped partway" sentence is not said for it.
  // The owner's third round (5 Nov): a dig that keeps failing says its reason without "try it again in a while".
  const reason = dig.terminalReason === undefined ? null : failed.reasonText(dig.terminalReason, retry.kind === "KEEPS_FAILING");
  const canGoOn = retry.kind === "OFFER" && retry.continues === true;
  const keptKey = stoppedKeptKey(dig.terminalReason, dig.quotaSomeUsed === true, canGoOn, true);
  const countsThen = continueCounts(dig.terminalReason, canGoOn, catalog);
  const withTeam = retry.kind === "KEEPS_FAILING" && retry.afterContinues === true;
  // The team's line promises back what was taken; where the server says that nothing was, that is said instead of the promise.
  const untouched = dig.quotaUntouched === true;
  return (
    <div className="stack g12 m4DigFailed">
      {reason === null || (retry.kind === "KEEPS_FAILING" && retry.ended === true) ? null : <p className="m4PanelText">{countsThen === null ? reason : `${reason} ${countsThen}`}</p>}
      {retry.kind !== "KEEPS_FAILING" || retry.ended !== true ? null : <p className="sm t2 m4PanelText m4DigFailedAgain">{t(catalog, "v4.digFailed.ended")}</p>}
      {keptKey === null ? null : <p className="sm t2 m4PanelText" data-dig-kept="">{t(catalog, keptKey)}</p>}
      {!(retry.kind === "KEEPS_FAILING" && retry.ended === true) && sayNothingTaken(dig.terminalReason, untouched)
        ? <p className="sm t2 m4PanelText">{t(catalog, "v4.digFailed.nothingTaken")}</p>
        : null}
      {retry.kind === "OFFER" ? (
        <button
          type="button"
          className={`btn m4Btn m4BtnPrimary m4DigFailedRetry${rest === null ? "" : " mp-pOff m4DigWaiting"}`}
          disabled={digBusy && rest === null}
          aria-disabled={rest === null ? undefined : "true"}
          aria-describedby={rest === null ? undefined : restId}
          onClick={() => {
            if (rest !== null) setReplay((count) => count + 1);
            else failed.onRetry(dig);
          }}
        >
          {press === null ? t(catalog, "v4.digFailed.retry") : unDot(press.label)}
        </button>
      ) : null}
      {retry.kind === "OFFER" && rest !== null ? (
        <p key={replay} id={restId} className={`sm t2 m4PanelHint${replay > 0 ? " v4Highlight" : ""}`} data-dig-rest="">{rest}</p>
      ) : null}
      {retry.kind === "TOO_MANY_CARDS" ? <p className="sm t2 m4PanelText" data-dig-too-many="">{t(catalog, "v4.digFailed.tooManyCards")}</p> : null}
      {retry.kind === "KEEPS_FAILING" && retry.ended !== true ? (
        <p className="sm t2 m4PanelText m4DigFailedAgain">
          {t(catalog, !withTeam ? "v4.digFailed.keepsFailing" : untouched ? "v4.digFailed.keepsFailingUntouched" : "v4.digFailed.keepsFailingContinues")}
        </p>
      ) : null}
      {withTeam
        ? <V4FinishedMailTick runId={dig.link.childRunId} initial={dig.finishedMail === true} catalog={catalog} /> : null}
    </div>
  );
}
