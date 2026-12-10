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
 * "Delete this debate" on the owner's own private debate page, a quiet line under the Private mark. It is offered only when the
 * visibility read (an owner-only read) says the debate is private and not on its way to public: a public debate, one that will be public
 * when it finishes, one being checked or waiting for its checks, and anyone else's debate show nothing.
 *
 * Everything happens in one dialog over the page: the older page's warning and its acknowledgement, then the security check for
 * DELETE_PRIVATE_DEBATE, then the delete itself (DELETE /v1/debates/{id}, the route the older page uses), then either the page hands
 * the person to their list or the dialog says, in a plain sentence, why nothing was deleted.
 *
 * The route answers 202 PENDING both when the deletion was started and is being finished in the background, and when it could not start
 * just then (something else held the debate); the same confirmation may be sent again in both cases, so the page asks again a few times.
 * After every answer that is not a deletion, the visibility is read again before anything is said: a debate that can no longer be read
 * is gone (deleted in another tab, or finished in the background), a debate that is public now cannot be deleted, and "nothing was
 * deleted" is said only when the read says the debate is still private.
 */

type Client = Pick<ContractClient, "readRunVisibility" | "deletePrivateDebate"> & SecurityConfirmationClient;

/** Why nothing was deleted, as the dialog says it. */
type Refusal = "MUST_BE_PRIVATE" | "LEGACY" | "NOT_ACCEPTED" | "UNAVAILABLE" | "UNKNOWN";

type Phase =
  | Readonly<{ kind: "IDLE" }>
  | Readonly<{ kind: "WARN" }>
  | Readonly<{ kind: "CONFIRM" }>
  | Readonly<{ kind: "WORKING" }>
  | Readonly<{ kind: "REFUSED"; refusal: Refusal }>;

/** How many times one confirmation is sent while the route answers PENDING, and how long the page waits between them. */
const ATTEMPTS = 3;
const RETRY_MS = 1500;

/** What the visibility read says now: private, public, gone (it can no longer be read), or not known. */
type Standing = "PRIVATE" | "PUBLISHED" | "GONE" | "UNKNOWN";

/** Whether the read offers Delete: a private debate that is not on its way to public. */
function offeredBy(read: RunVisibility): boolean {
  return read.state === "PRIVATE" && read.public_stage !== "WILL_BE_PUBLIC" && read.public_stage !== "BEING_CHECKED"
    && read.publish_wait?.state !== "WAITING";
}

const REFUSAL_KEY: Readonly<Record<Exclude<Refusal, "MUST_BE_PRIVATE">, string>> = {
  LEGACY: "v4.deletePrivate.legacy",
  NOT_ACCEPTED: "v4.deletePrivate.notAccepted",
  UNAVAILABLE: "v4.deletePrivate.unavailable",
  UNKNOWN: "v4.deletePrivate.unknown"
};

function refusalLine(refusal: Refusal, catalog: MessageCatalog, publicCatalog: MessageCatalog): string {
  return refusal === "MUST_BE_PRIVATE" ? t(publicCatalog, "public.publication.mustBePrivate") : t(catalog, REFUSAL_KEY[refusal]);
}

/**
 * The quiet "Delete this debate" line and its dialog. `onDeleted` hands the page what to tell the person on their list (deleted, or
 * still being deleted); the page then leaves the debate. `digWorking`: a dig of this debate is still at work, so the dialog says to
 * wait for it and offers no Delete. Until the visibility read answers, the line's room is held; where it is not offered, nothing is drawn.
 */
export function V4DeletePrivate({ runId, catalog, publicCatalog = publicEnglish, client = contractClient, digWorking = false, onDeleted,
  retryMs = RETRY_MS }: Readonly<{
  runId: string; catalog: MessageCatalog;
  /** The `public` catalogue: the older page's warning and acknowledgement, which this page reuses word for word. */
  publicCatalog?: MessageCatalog;
  client?: Client;
  digWorking?: boolean;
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

  const readNow = async (): Promise<Standing> => {
    try {
      const read = await Promise.resolve().then(() => client.readRunVisibility(runId));
      return read.state === "PUBLISHED" ? "PUBLISHED" : "PRIVATE";
    } catch (failure) {
      return failure instanceof ContractHttpError && failure.status === 404 ? "GONE" : "UNKNOWN";
    }
  };

  useEffect(() => {
    let active = true;
    setOffered(null);
    void Promise.resolve().then(() => client.readRunVisibility(runId)).then(
      (read) => { if (active) setOffered(offeredBy(read)); },
      () => { if (active) setOffered(false); });
    return () => { active = false; };
  }, [client, runId]);

  /** Why a send that was not a deletion deleted nothing, once the read says where the debate stands; null: it is gone after all. */
  const refusalOf = async (failure: unknown): Promise<Refusal | null> => {
    const code = failure instanceof ContractHttpError ? failure.serverCode : undefined;
    if (code === "DEBATE_MUST_BE_PRIVATE") return "MUST_BE_PRIVATE";
    if (code === "LEGACY_CONTENT_RETAINED") return "LEGACY";
    const standing = await readNow();
    if (standing === "GONE") return null;
    if (standing === "PUBLISHED") return "MUST_BE_PRIVATE";
    if (standing === "UNKNOWN") return "UNKNOWN";
    if (failure instanceof ContractHttpError && failure.status >= 400 && failure.status < 500) return "NOT_ACCEPTED";
    return "UNAVAILABLE";
  };

  const confirmed = async (result: ConfirmedSecurityAction): Promise<void> => {
    setPhase({ kind: "WORKING" });
    setSaid(t(catalog, "v4.deletePrivate.deleting"));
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
        // After a PENDING, a refused resend usually means the background finished it and spent the confirmation: the read decides.
        if (pendingSeen && failure instanceof ContractHttpError && failure.status === 404) break;
        const refusal = await refusalOf(failure);
        if (!live.current) return;
        if (refusal === null) {
          onDeleted("DONE");
          return;
        }
        if (refusal === "MUST_BE_PRIVATE") setOffered(false);
        setSaid("");
        setPhase({ kind: "REFUSED", refusal });
        return;
      }
    }
    // Still being deleted: gone by now is deleted; otherwise the list says it is being deleted and what to do if it stays.
    const standing = await readNow();
    if (!live.current) return;
    onDeleted(standing === "GONE" ? "DONE" : "PENDING");
  };

  const close = (): void => {
    if (phase.kind === "WORKING") return;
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
          <button ref={opener} type="button" className="link mp-sLinkBtn" data-delete-private-open=""
            onClick={() => { setAcknowledged(false); setSaid(""); setPhase({ kind: "WARN" }); }}>{t(catalog, "v4.deletePrivate.open")}</button>
        </p>
      ) : null}
      <span className="sr" role="status" data-delete-private-said="">{said}</span>
      {phase.kind === "IDLE" ? null : (
        <DeleteDialog runId={runId} phase={phase} acknowledged={acknowledged} onAcknowledge={setAcknowledged} digWorking={digWorking}
          client={client} catalog={catalog} publicCatalog={publicCatalog} returnFocusRef={returnTo} onClose={close}
          onPress={() => setPhase({ kind: "CONFIRM" })} onConfirmed={(result) => void confirmed(result)} />
      )}
    </div>
  );
}

/** The one dialog of the Delete: the warning with its acknowledgement, the security check, the wait, and a refusal with Close. */
function DeleteDialog({ runId, phase, acknowledged, onAcknowledge, digWorking, client, catalog, publicCatalog, returnFocusRef, onClose,
  onPress, onConfirmed }: Readonly<{
  runId: string; phase: Exclude<Phase, { kind: "IDLE" }>; acknowledged: boolean; onAcknowledge: (value: boolean) => void;
  digWorking: boolean; client: Client; catalog: MessageCatalog; publicCatalog: MessageCatalog;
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
  const heading = phase.kind === "REFUSED" ? t(catalog, "v4.deletePrivate.notDeletedTitle") : t(publicCatalog, "public.publication.deleteHeading");
  return (
    <div className="scrim pd-scrim" data-delete-private-scrim="">
      <div ref={dialog} tabIndex={-1} className="dlg stack g16" role="dialog" aria-modal="true" aria-labelledby={titleId}
        data-delete-private-dialog="" data-delete-private-step={phase.kind}>
        <div className="row g12 v4MakePublicHead">
          <Tile icon="trash" kind="bad" />
          <h2 ref={title} tabIndex={-1} className="h-sec grow v4MakePublicTitle" id={titleId}>{heading}</h2>
        </div>
        {warning ? <p className="sm t2" data-delete-private-warning="">{t(publicCatalog, "public.publication.deleteExplanation")}</p> : null}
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
        {phase.kind === "CONFIRM" ? (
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
