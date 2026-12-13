"use client";

import Link from "next/link";
import { useState } from "react";
import type { PrivateCopyDigState } from "@debateai/contract";
import { State } from "@/components/ui/kit";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { digNeedsAWord, digShowsAt, usePrivateCopyLane, type CopyPlace, type CopyRetried } from "@/lib/v4/privateCopy";
import { levelHref } from "@/lib/v4/storage";
import type { ReadingLevel } from "@/lib/v4/types";

/*
 * A dig of the person's private copy that has something to say where it was dug: still being written, or not finished (nothing of it, or
 * only part of it, is on the copy). A dig that did not finish offers Try again when the server says a later try can get past what stopped
 * it; the press goes on from what is already written and paid for. A written dig says nothing here: it shows as its changes, like any dig.
 * Each dig keeps its own debate, which the link opens.
 */

/**
 * The sentence for each answer of Try again but REOPENED (which reads the copy again and shows the dig as running) and NOT_FOUND (the copy
 * went: the page reads it again and says there is none).
 */
const RETRIED_KEY: Readonly<Record<Exclude<CopyRetried, "REOPENED" | "NOT_FOUND">, string>> = {
  NOT_ENDED: "v4.privateCopy.retried.NOT_ENDED",
  WRITTEN: "v4.privateCopy.retried.WRITTEN",
  NOT_REOPENABLE: "v4.privateCopy.retried.NOT_REOPENABLE",
  NO_MORE: "v4.privateCopy.retried.NO_MORE",
  RUNNING: "v4.privateCopy.retried.RUNNING",
  HIDDEN: "v4.privateCopy.retried.HIDDEN",
  FAILED: "v4.privateCopy.retried.FAILED"
};

export function V4PrivateCopyDigState({ dig, catalog, openHref, onRetry }: Readonly<{
  dig: PrivateCopyDigState; catalog: MessageCatalog;
  /** The dig's own debate. */
  openHref: string;
  onRetry: (runId: string) => Promise<CopyRetried>;
}>) {
  const [pressing, setPressing] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const running = dig.state === "RUNNING";
  const retry = async (): Promise<void> => {
    if (pressing) return;
    setPressing(true);
    setSaid(null);
    const answer = await onRetry(dig.run_ref);
    setPressing(false);
    if (answer !== "REOPENED" && answer !== "NOT_FOUND") setSaid(t(catalog, RETRIED_KEY[answer]));
  };
  return (
    <div className="fact stack g8" data-private-copy-dig={dig.run_ref} data-private-copy-dig-state={dig.state}>
      {running
        ? <p className="sm row g8"><State kind="run">{t(catalog, "v4.privateCopy.digRunning")}</State></p>
        : <p className="sm" data-private-copy-dig-unfinished="">{t(catalog, "v4.privateCopy.digNotFinished")}</p>}
      {!running && !dig.can_retry ? <p className="sm t2" data-private-copy-dig-final="">{t(catalog, "v4.privateCopy.digCannotRetry")}</p> : null}
      <p className="row g12 sm">
        {!running && dig.can_retry ? (
          <button type="button" className="btn out sm" aria-busy={pressing ? "true" : undefined} onClick={() => void retry()} data-private-copy-retry="">
            {t(catalog, "v4.privateCopy.tryAgain")}
          </button>
        ) : null}
        <Link className="link" href={openHref} data-private-copy-dig-open="">{t(catalog, "v4.privateCopy.openDig")}</Link>
      </p>
      <p className="sm t2" role="status" data-private-copy-retried="">{said ?? ""}</p>
    </div>
  );
}

/**
 * On the person's private copy, the digs that have something to say here: those whose home (lib/v4/privateCopy.ts copyDigHomes) is this
 * dig box's place, or the question's panel (`ROOT`). Nothing on any other page.
 */
export function V4PrivateCopyDigsHere({ place, catalog, level = null }: Readonly<{ place: CopyPlace | "ROOT"; catalog: MessageCatalog; level?: ReadingLevel | null }>) {
  const copy = usePrivateCopyLane();
  if (copy === null) return null;
  const here = copy.digs.filter((dig) => digNeedsAWord(dig)
    && (place === "ROOT" ? copy.homes.get(dig.run_ref)?.kind === "ROOT" : digShowsAt(dig, copy.homes.get(dig.run_ref), place)));
  if (here.length === 0) return null;
  return (
    <>
      {here.map((dig) => (
        <V4PrivateCopyDigState key={dig.run_ref} dig={dig} catalog={catalog} onRetry={copy.retry}
          openHref={levelHref(`/debates/${encodeURIComponent(dig.run_ref)}`, level)} />
      ))}
    </>
  );
}
