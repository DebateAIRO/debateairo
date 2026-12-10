"use client";

import { useEffect, useId, useMemo, useRef, useState, type RefObject } from "react";
import { ContractHttpError, type ContractClient, type RunVisibility } from "@debateai/contract";
import { contractClient } from "@/lib/contractClient";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import type { DeletedNews } from "@/lib/v4/allMaps";
import type { ConfirmedSecurityAction } from "@/lib/securityConfirmation";
import { useSelectedAuthCatalog } from "@/components/AuthShell";
import { SecurityConfirmation, type SecurityConfirmationClient } from "@/components/auth/SecurityConfirmation";
import { useHideOutside } from "@/components/dialogSurface";
import { useModalSurface } from "@/components/consent/modalSemantics";
import { AgreeBox } from "@/components/PublicationReviewPanel";
import { Note, State, Tile } from "@/components/ui/kit";
import publicEnglish from "@/messages/en/public.json";

/*
 * "Delete this debate" on the owner's own private debate page, a quiet line under the Private mark. It is offered on every debate the
 * visibility read (an owner-only read: anyone else's debate answers 404) says is private right now, a Free debate still waiting for its
 * end check included, unless the read says it is a dig or a Make public the owner pressed is waiting for its checks (the owner can stop
 * that wait first, and the dialog says so). The page itself offers it only on a finished debate with no dig of it at work.
 *
 * Everything happens in one dialog over the page: the older page's warning and its acknowledgement, then the security check for
 * DELETE_PRIVATE_DEBATE, then the delete itself (DELETE /v1/debates/{id}, the route the older page uses); then the page hands the person
 * to their list, or the dialog says in a plain sentence what happened. The visibility is read again when the dialog opens and again
 * just before the delete is sent, and a debate that is public now or whose Make public waits, or a dig that started meanwhile, stops it before anything is sent.
 *
 * The server deletes every dig made from the debate in the same act (migration 0247), so when the page knows of digs of it the warning
 * says so; the page offers nothing else about them.
 *
 * What the route's answers mean (core.prepare_private_run_erasure, migration 0123): 200 CLEANED is deleted, also for a debate deleted
 * already (another tab). 202 PENDING is a deletion that was marked and is being finished in the background, or one that could not start
 * just then; the same confirmation may be sent again, so the page asks again a few times. Once any send said PENDING, every later
 * failure ends as "being deleted", never as "nothing was deleted", but for DEBATE_MUST_BE_PRIVATE and DIG_NOT_DELETABLE: those refusals
 * come only from prepare, which runs only when no deletion is marked under the confirmation (resume runs first and finishes a marked one),
 * so the debate stays. "Nothing was deleted" is said only for a refusal the server states before anything is marked: must be private, a
 * dig that cannot be deleted alone (migration 0248, said as "cannot be deleted here"), saved the older way, deleting switched off, or a
 * session or permission refusal (401/403, said by the route's policy before its handler runs).
 * A 404 is not one of them: the API answers 404 NOT_FOUND also for a deletion that was marked but could not be verified
 * (INVALID_EVIDENCE, apps/api/src/account-erasure.ts), so it says, like an answer that is lost or a failure with no refusal of the
 * server's (no connection, a 5xx, a proxy error), only that the delete could not be confirmed.
 */

type Client = Pick<ContractClient, "readRunVisibility" | "deletePrivateDebate"> & SecurityConfirmationClient;

/** What the dialog says when the page is not handed on: the server's own refusals, a stop before sending, or an unconfirmed send. */
type Refusal = "MUST_BE_PRIVATE" | "LEGACY" | "NOT_ACCEPTED" | "UNAVAILABLE" | "PUBLISH_WAITING" | "NOT_OFFERED" | "DIG_STARTED" | "READ_FAILED"
  | "UNCONFIRMED";

type Phase =
  | Readonly<{ kind: "IDLE" }>
  | Readonly<{ kind: "OPENING" }>
  | Readonly<{ kind: "WARN" }>
  | Readonly<{ kind: "CONFIRM" }>
  | Readonly<{ kind: "WORKING" }>
  | Readonly<{ kind: "REFUSED"; refusal: Refusal }>;

/** How many times one confirmation is sent while the route answers PENDING, and how long the page waits between them. */
const ATTEMPTS = 3;
const RETRY_MS = 1500;

/** Whether the read offers Delete: private now, not a dig, and no Make public waiting for its checks. */
export function offeredBy(read: RunVisibility): boolean {
  return read.state === "PRIVATE" && read.dig !== true && read.publish_wait?.state !== "WAITING";
}

/** Why a debate the read no longer offers cannot be deleted: it is public, its Make public waits for its checks, or (a dig) neither. */
function notOfferedRefusal(read: RunVisibility): Refusal {
  if (read.state === "PUBLISHED") return "MUST_BE_PRIVATE";
  return read.publish_wait?.state === "WAITING" ? "PUBLISH_WAITING" : "NOT_OFFERED";
}

/** A send that did not delete: a refusal the server states itself, or a send whose outcome is not known. */
function refusalOfSend(failure: unknown): Refusal {
  if (!(failure instanceof ContractHttpError)) return "UNCONFIRMED";
  const code = failure.serverCode;
  if (code === "DEBATE_MUST_BE_PRIVATE") return "MUST_BE_PRIVATE";
  if (code === "LEGACY_CONTENT_RETAINED") return "LEGACY";
  // A dig is part of its debate: the server refuses deleting one alone but in the few cases it allows (migration 0248).
  if (code === "DIG_NOT_DELETABLE") return "NOT_OFFERED";
  if (code === "ACCOUNT_ERASURE_UNAVAILABLE") return "UNAVAILABLE";
  // A session or permission refusal is said by the route's policy before its handler runs: nothing was marked. A 404 may follow a marked
  // deletion that could not be verified, so it is not one (see the head of this file).
  if ((failure.status === 401 || failure.status === 403) && typeof code === "string" && code !== "") return "NOT_ACCEPTED";
  return "UNCONFIRMED";
}

/** Refusals only prepare gives, which runs only when nothing is marked under the confirmation (resume runs first). */
const NOTHING_MARKED: ReadonlySet<string> = new Set(["DEBATE_MUST_BE_PRIVATE", "DIG_NOT_DELETABLE"]);

const REFUSAL_KEY: Readonly<Record<Exclude<Refusal, "MUST_BE_PRIVATE">, string>> = {
  LEGACY: "v4.deletePrivate.legacy",
  NOT_ACCEPTED: "v4.deletePrivate.notAccepted",
  UNAVAILABLE: "v4.deletePrivate.unavailable",
  PUBLISH_WAITING: "v4.deletePrivate.publishWaiting",
  NOT_OFFERED: "v4.deletePrivate.notOffered",
  DIG_STARTED: "v4.deletePrivate.digStarted",
  READ_FAILED: "v4.deletePrivate.readFailed",
  UNCONFIRMED: "v4.deletePrivate.unconfirmed"
};

function refusalLine(refusal: Refusal, catalog: MessageCatalog, publicCatalog: MessageCatalog): string {
  return refusal === "MUST_BE_PRIVATE" ? t(publicCatalog, "public.publication.mustBePrivate") : t(catalog, REFUSAL_KEY[refusal]);
}

/**
 * The quiet "Delete this debate" line and its dialog. `onDeleted` hands the page what to tell the person on their list (deleted, or
 * still being deleted); the page then leaves the debate. `digWorking`: a dig of this debate is at work, so the dialog says to wait for it
 * and offers no Delete, in every step. Until the visibility read answers, the line's room is held; where it is not offered, nothing is drawn.
 */
export function V4DeletePrivate({ runId, catalog, publicCatalog = publicEnglish, client = contractClient, digWorking = false,
  withDigs = false, onDeleted, retryMs = RETRY_MS }: Readonly<{
  runId: string; catalog: MessageCatalog;
  /** The `public` catalogue: the older page's warning and acknowledgement, which this page reuses word for word. */
  publicCatalog?: MessageCatalog;
  client?: Client;
  digWorking?: boolean;
  /** The page knows digs made from this debate: the warning then says they are deleted with it (the server deletes them in the same act). */
  withDigs?: boolean;
  onDeleted: (news: DeletedNews) => void;
  /** The wait between two sends of one confirmation (tests make it short). */
  retryMs?: number;
}>) {
  const [offered, setOffered] = useState<boolean | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "IDLE" });
  const [acknowledged, setAcknowledged] = useState(false);
  const [said, setSaid] = useState("");
  const opener = useRef<HTMLButtonElement | null>(null);
  const place = useRef<HTMLDivElement | null>(null);
  const returnTo = useMemo<RefObject<HTMLElement | null>>(() => ({
    get current(): HTMLElement | null { return opener.current?.isConnected === true ? opener.current : place.current; }
  }), []);
  const live = useRef(true);
  // Set again on every mount: React mounts twice in development, and an answer that lands while the control is mounted must be shown.
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  // What the page says now about a dig at work, read at the moment of sending.
  const digNow = useRef(digWorking);
  digNow.current = digWorking;

  /** The visibility as the server says it now; null when it cannot be read. */
  const readNow = (): Promise<RunVisibility | null> => Promise.resolve().then(() => client.readRunVisibility(runId)).catch(() => null);

  useEffect(() => {
    let active = true;
    setOffered(null);
    void readNow().then((read) => { if (active) setOffered(read !== null && offeredBy(read)); });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once per debate.
  }, [client, runId]);

  const refuse = (refusal: Refusal): void => {
    if (refusal === "MUST_BE_PRIVATE" || refusal === "PUBLISH_WAITING" || refusal === "NOT_OFFERED") setOffered(false);
    setSaid("");
    setPhase({ kind: "REFUSED", refusal });
  };

  /** The warning opens on a fresh read: a debate no longer offered (public now, or its Make public waiting) is said so instead. */
  const open = async (): Promise<void> => {
    setAcknowledged(false);
    setSaid("");
    setPhase({ kind: "OPENING" });
    const read = await readNow();
    if (!live.current) return;
    if (read === null) refuse("READ_FAILED");
    else if (!offeredBy(read)) refuse(notOfferedRefusal(read));
    else setPhase({ kind: "WARN" });
  };

  const confirmed = async (result: ConfirmedSecurityAction): Promise<void> => {
    setPhase({ kind: "WORKING" });
    setSaid(t(catalog, "v4.deletePrivate.deleting"));
    // Nothing is sent while a dig works, or once the debate is no longer offered: the confirmation stays unused.
    if (digNow.current) {
      refuse("DIG_STARTED");
      return;
    }
    const read = await readNow();
    if (!live.current) return;
    if (read === null) {
      refuse("READ_FAILED");
      return;
    }
    if (!offeredBy(read)) {
      refuse(notOfferedRefusal(read));
      return;
    }
    if (digNow.current) {
      refuse("DIG_STARTED");
      return;
    }
    const token = result.step_up_grant.token;
    let pendingSeen = false;
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, retryMs));
      try {
        const { status } = await client.deletePrivateDebate(runId, token);
        if (!live.current) return;
        if (status === "CLEANED") {
          onDeleted("DONE");
          return;
        }
        pendingSeen = true;
      } catch (failure) {
        if (!live.current) return;
        // Once a send said PENDING the deletion may be marked already, and the background finishes it: never "nothing was deleted",
        // but for the must-be-private and dig refusals, which the server gives only when nothing is marked (the head of this file).
        if (pendingSeen && !(failure instanceof ContractHttpError && NOTHING_MARKED.has(failure.serverCode ?? ""))) break;
        refuse(refusalOfSend(failure));
        return;
      }
    }
    onDeleted("PENDING");
  };

  const close = (): void => {
    if (phase.kind === "WORKING" || phase.kind === "OPENING") return;
    if (phase.kind === "CONFIRM") setSaid(t(catalog, "v4.deletePrivate.cancelled"));
    setAcknowledged(false);
    setPhase({ kind: "IDLE" });
  };

  if (offered === false && phase.kind === "IDLE") return null;
  if (offered === null) {
    // The line's room, held (hidden, and out of the accessibility tree) until the read answers.
    return (
      <div ref={place} className="v4HeadHeld" aria-hidden="true" data-delete-private-hold="">
        <p className="sm t2"><span className="link">{t(catalog, "v4.deletePrivate.open")}</span></p>
      </div>
    );
  }
  return (
    <div ref={place} tabIndex={-1} data-delete-private="">
      {offered ? (
        <p className="sm t2">
          <button ref={opener} type="button" className="link mp-sLinkBtn" data-delete-private-open="" aria-busy={phase.kind === "OPENING" || undefined}
            onClick={() => { if (phase.kind === "IDLE") void open(); }}>{t(catalog, "v4.deletePrivate.open")}</button>
        </p>
      ) : null}
      <span className="sr" role="status" data-delete-private-said="">{said}</span>
      {phase.kind === "IDLE" || phase.kind === "OPENING" ? null : (
        <DeleteDialog runId={runId} phase={phase} acknowledged={acknowledged} onAcknowledge={setAcknowledged} digWorking={digWorking}
          withDigs={withDigs} client={client} catalog={catalog} publicCatalog={publicCatalog} returnFocusRef={returnTo} onClose={close}
          onPress={() => setPhase({ kind: "CONFIRM" })} onConfirmed={(result) => void confirmed(result)} />
      )}
    </div>
  );
}

/** The one dialog of the Delete: the warning with its acknowledgement, the security check, the wait, and a refusal with Close. */
function DeleteDialog({ runId, phase, acknowledged, onAcknowledge, digWorking, withDigs, client, catalog, publicCatalog, returnFocusRef,
  onClose, onPress, onConfirmed }: Readonly<{
  runId: string; phase: Exclude<Phase, { kind: "IDLE" | "OPENING" }>; acknowledged: boolean; onAcknowledge: (value: boolean) => void;
  digWorking: boolean; withDigs: boolean; client: Client; catalog: MessageCatalog; publicCatalog: MessageCatalog;
  returnFocusRef: RefObject<HTMLElement | null>;
  onClose: () => void; onPress: () => void; onConfirmed: (result: ConfirmedSecurityAction) => void;
}>) {
  const { locale } = useChromeI18n();
  const authCatalog = useSelectedAuthCatalog(locale);
  const titleId = useId();
  const dialog = useRef<HTMLDivElement | null>(null);
  const cancel = useRef<HTMLButtonElement | null>(null);
  const title = useRef<HTMLHeadingElement | null>(null);
  const warning = phase.kind === "WARN" || phase.kind === "CONFIRM";
  useHideOutside(dialog);
  useModalSurface(true, { containerRef: dialog, initialFocusRef: phase.kind === "WARN" ? cancel : title, onClose, returnFocusRef });
  // A step that replaces the one before inside the open dialog takes focus the same way.
  const shown = useRef(phase.kind);
  useEffect(() => {
    if (shown.current === phase.kind) return;
    shown.current = phase.kind;
    if (phase.kind === "CONFIRM") dialog.current?.querySelector<HTMLElement>("[data-delete-private-confirm]")?.focus();
    else if (phase.kind !== "WARN") title.current?.focus();
  }, [phase.kind]);
  const heading = phase.kind !== "REFUSED" ? t(publicCatalog, "public.publication.deleteHeading")
    : t(catalog, phase.refusal === "UNCONFIRMED" ? "v4.deletePrivate.unconfirmedTitle" : "v4.deletePrivate.notDeletedTitle");
  return (
    <div className="scrim pd-scrim" data-delete-private-scrim="">
      <div ref={dialog} tabIndex={-1} className="dlg stack g16" role="dialog" aria-modal="true" aria-labelledby={titleId}
        data-delete-private-dialog="" data-delete-private-step={phase.kind}>
        <div className="row g12 v4MakePublicHead">
          <Tile icon="trash" kind="bad" />
          <h2 ref={title} tabIndex={-1} className="h-sec grow v4MakePublicTitle" id={titleId}>{heading}</h2>
        </div>
        {warning ? <p className="sm t2" data-delete-private-warning="">{t(publicCatalog, "public.publication.deleteExplanation")}</p> : null}
        {warning && withDigs ? <p className="sm t2" data-delete-private-digs="">{t(catalog, "v4.deletePrivate.digsToo")}</p> : null}
        {warning && digWorking ? <div data-delete-private-dig-working=""><Note kind="ask">{t(catalog, "v4.deletePrivate.digWorking")}</Note></div> : null}
        {warning && !digWorking ? (
          <AgreeBox checked={acknowledged} input={
            <input className="sr" type="checkbox" checked={acknowledged} disabled={phase.kind === "CONFIRM"}
              onChange={(event) => onAcknowledge(event.target.checked)} data-delete-private-ack="" />
          }>{t(publicCatalog, "public.publication.deleteAcknowledgement")}</AgreeBox>
        ) : null}
        {phase.kind === "WARN" ? (
          <div className="row end g8">
            <button ref={cancel} type="button" className="btn out" onClick={onClose} data-delete-private-cancel="">
              {t(publicCatalog, "public.publication.cancel")}</button>
            {digWorking ? null : (
              <button type="button" className="btn danger" disabled={!acknowledged} onClick={onPress} data-delete-private-press="">
                {t(publicCatalog, "public.publication.permanentlyDelete")}</button>
            )}
          </div>
        ) : null}
        {phase.kind === "CONFIRM" && digWorking ? (
          <div className="row end g8">
            <button type="button" className="btn out" onClick={onClose} data-delete-private-cancel="">
              {t(publicCatalog, "public.publication.cancel")}</button>
          </div>
        ) : null}
        {phase.kind === "CONFIRM" && !digWorking ? (
          <div className="stack g12" tabIndex={-1} data-delete-private-confirm="" aria-label={t(authCatalog, "auth.security.title")}>
            <p className="b">{t(authCatalog, "auth.security.title")}</p>
            {/* No onError: the security check says its own errors (a wrong code, too many tries, a session that ended) and is tried
                again in place; only Cancel or a confirmation ends this step. */}
            <SecurityConfirmation destructive catalog={authCatalog} client={client}
              authorization={{ action: "DELETE_PRIVATE_DEBATE", target_run_id: runId }} disabled={!acknowledged}
              onConfirmed={onConfirmed} onCancel={onClose} />
          </div>
        ) : null}
        {phase.kind === "WORKING" ? (
          <p className="sm t2 row g8" data-delete-private-working=""><State kind="run">{t(catalog, "v4.deletePrivate.deleting")}</State></p>
        ) : null}
        {phase.kind === "REFUSED" ? (
          <>
            <div data-delete-private-refused={phase.refusal}><Note kind="bad">{refusalLine(phase.refusal, catalog, publicCatalog)}</Note></div>
            <div className="row end g8">
              <button type="button" className="btn out" onClick={onClose} data-delete-private-close="">{t(catalog, "v4.deletePrivate.close")}</button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
