"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import type { ContractClient, PublicationReviewState } from "@debateai/contract";
import { PublicationReviewPanel } from "@/components/PublicationReviewPanel";
import type { SecurityConfirmationClient } from "@/components/auth/SecurityConfirmation";
import { Tile } from "@/components/ui/kit";
import { t, type MessageCatalog } from "@/lib/i18n/translate";

/*
 * "Ask for approval" on the owner's own debate page, in the public mark's place under the answer, for a debate that the end-of-debate check
 * marked and that has no "Make public" press of its own: a Free debate goes public by itself, so the mark that stops it would otherwise be
 * said nowhere. (Where there is a press, V4MakePublic shows the same panel as that press's answer.)
 *
 * The panel and its words are PublicationReviewPanel's: what the check found, the ask with its warning, tick and security check, the wait
 * while our team reads, and a refusal with its reason. The server says whether there is anything to show and answers the debate's owner
 * alone. Once the team approves, nothing is shown: the debate then goes public by itself, and the Public mark takes this place.
 */

type Client = Pick<ContractClient, "readPublicationReview" | "requestPublicationReview"> & SecurityConfirmationClient;

/** A read that failed is made again this often, and this many times, so a short outage does not hide the mark for the whole visit. */
const READ_AGAIN_MS = 10_000;
const READS_AGAIN = 3;

/** `turn` changes when a read says something new, so the panel starts afresh instead of keeping an earlier step's words beside it. */
type Shown = Readonly<{ state: PublicationReviewState; turn: number }>;

export function V4TeamApproval({ runId, client, catalog, publicCatalog, placeRef, round = 0 }: Readonly<{
  runId: string; client: Client; catalog: MessageCatalog; publicCatalog: MessageCatalog;
  /** The mark's place, which the page moves focus to when the mark changes. */
  placeRef: RefObject<HTMLDivElement | null>;
  /** Another number each time something of the debate changed elsewhere: the review is read once more. */
  round?: number;
}>) {
  const [shown, setShown] = useState<Shown | null>(null);
  const shownRun = useRef(runId);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (shownRun.current !== runId) {
      shownRun.current = runId;
      setShown(null);
    }
    const read = (left: number): void => {
      void Promise.resolve().then(() => client.readPublicationReview(runId)).then((state) => {
        if (!active) return;
        setShown((was) => (was !== null && JSON.stringify(was.state) === JSON.stringify(state) ? was : { state, turn: (was?.turn ?? 0) + 1 }));
      }, () => {
        if (active && left > 0) timer = setTimeout(() => read(left - 1), READ_AGAIN_MS);
      });
    };
    read(READS_AGAIN);
    return () => {
      active = false;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [client, runId, round]);

  if (shown === null || !shown.state.flagged || shown.state.state === "APPROVED") return null;
  return (
    <div ref={placeRef} tabIndex={-1} className="v4MarkPlace stack g12" data-mark-place="" data-team-approval={shown.state.state}>
      <div className="pd-by mp-sNoPrint v4PublicMark" data-public-stage="PRIVATE">
        <div className="pd-byW">
          <Tile icon="lock" kind="pair" size="sm" />
          <p className="sm t2"><span className="b v4PublicMarkWord">{t(catalog, "v4.makePublic.private")}</span></p>
        </div>
      </div>
      <div className="panel tight mp-sNoPrint">
        <PublicationReviewPanel key={shown.turn} runId={runId} state={shown.state} client={client} catalog={publicCatalog}
          onAsked={() => setShown((was) => was === null ? was
            : { ...was, state: { ...was.state, state: "UNDER_REVIEW", may_ask: false, asks_used: was.state.asks_used === 0 ? 1 : 2, refusal: null } })} />
      </div>
    </div>
  );
}
