"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ContractClient, DebateDeletion } from "@debateai/contract";
import { contractClient } from "@/lib/contractClient";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { allMapsHref } from "@/lib/v4/allMaps";
import { readDeletionState } from "@/lib/v4/deleteRun";
import { useWaitPolling } from "@/lib/v4/useWaitPolling";
import { Note, Says } from "@/components/ui/kit";
import publicEnglish from "@/messages/en/public.json";

/*
 * A debate (or a dig with a page of its own) the person asked to delete, in place of the debate on its own address: from the press, and
 * again whenever the address is opened while the site is still finishing (a reload, another tab, another device). It reads by itself how far
 * the deletion is and says the newest state; there is nothing to press and nothing to wait for, so the person may leave at any time.
 */

export type DeletionState = DebateDeletion["state"];

/** How often it reads: often while the site most likely finishes, then rarely. */
export const DELETION_READ_MS = 2_000;
const OFTEN_FOR_MS = 60_000;
const RARELY_MS = 30_000;

function stateLine(state: DeletionState, dig: boolean, catalog: MessageCatalog): string {
  if (state === "DONE") return t(catalog, dig ? "v4.deleteDig.deleted" : "v4.deletePrivate.deleted");
  if (state === "WENT_PUBLIC") return t(catalog, dig ? "v4.deleteDig.notOffered" : "v4.deletePrivate.wentPublic");
  if (state === "MARKED") return t(catalog, dig ? "v4.deleteDig.marked" : "v4.deletePrivate.marked");
  return t(catalog, dig ? "v4.deletePrivate.deleting" : "v4.deletePrivate.working");
}

/** Over a debate that is still being deleted: that it is, not that there is something left to do. */
function heading(over: boolean, dig: boolean, catalog: MessageCatalog, publicCatalog: MessageCatalog): string {
  if (over) return dig ? t(catalog, "v4.deleteDig.heading") : t(publicCatalog, "public.publication.deleteHeading");
  return t(catalog, dig ? "v4.deleteDig.beingDeletedTitle" : "v4.deletePrivate.beingDeletedTitle");
}

export function V4DeletionState({ runId, initial, dig = false, above = null, onDone, catalog, publicCatalog = publicEnglish, client = contractClient,
  everyMs = DELETION_READ_MS }: Readonly<{
  runId: string;
  /** Where it stands as this is first shown. */
  initial: DeletionState;
  dig?: boolean;
  /** What the page holds for the person from before the deletion: over the state, in its column. */
  above?: ReactNode;
  /** It is gone now: the page leaves for the person's list. Not called for one that was already gone when this was first shown. */
  onDone: () => void;
  catalog: MessageCatalog;
  publicCatalog?: MessageCatalog;
  client?: Pick<ContractClient, "readDebateDeletion">;
  everyMs?: number;
}>) {
  const [state, setState] = useState<DeletionState>(initial);
  const over = state === "DONE" || state === "WENT_PUBLIC";
  const [often, setOften] = useState(true);
  useEffect(() => {
    const timer = window.setTimeout(() => setOften(false), OFTEN_FOR_MS);
    return () => window.clearTimeout(timer);
  }, []);
  useWaitPolling(async (stillWanted) => {
    const next = await readDeletionState(client, runId);
    // Signed out, or not readable just now: what was last said stays true, and it is read again later.
    if (next === "SIGNED_OUT" || next === "UNREAD") throw new Error("the deletion could not be read");
    // The server holds nothing about it any more: the last word stays.
    if (next === "NONE") return "DONE";
    if (!stillWanted()) return "DONE";
    setState(next);
    if (next === "DONE") onDone();
    return next === "DONE" || next === "WENT_PUBLIC" ? "DONE" : "AGAIN";
  }, { everyMs: often ? everyMs : Math.max(everyMs, RARELY_MS), needsSession: true, enabled: !over, restartKey: runId });
  const title = useRef<HTMLHeadingElement | null>(null);
  // The debate and whatever held focus on it are gone: the page's one heading takes it.
  useEffect(() => {
    title.current = document.querySelector<HTMLHeadingElement>("[data-deletion-state] h1");
    if (title.current === null) return;
    title.current.tabIndex = -1;
    title.current.focus();
  }, []);
  const line = stateLine(state, dig, catalog);
  return (
    <div className="mp-one mp-mid m4DebCentre" id="page-content" tabIndex={-1} data-deletion-state={state}>
      {above}
      <Says icon={state === "WENT_PUBLIC" ? "globe" : "trash"} kind={state === "DONE" ? "done" : state === "WENT_PUBLIC" ? "tell" : "pair"} run={!over}
        cls="mid m4Card m4DebStatus" tag="h1" h="h-page"
        title={<span className="m4DebStatusTitle">{heading(over, dig, catalog, publicCatalog)}</span>}
        more={<div role="status" data-deletion-line="">{over ? <Note kind="tell">{line}</Note> : <p className="t2">{line}</p>}</div>}
        acts={
          <>
            {state === "WENT_PUBLIC" ? <a className="btn cta m4Btn" href={`/debates/${encodeURIComponent(runId)}`}>{t(catalog, "v4.dock.open")}</a> : null}
            <Link className={state === "WENT_PUBLIC" ? "btn out m4Btn" : "btn cta m4Btn"} href={allMapsHref()} data-deletion-list="">{t(catalog, "v4.digApart.toList")}</Link>
          </>
        } />
    </div>
  );
}
