"use client";

import { useEffect, useId, useMemo, useRef, useState, type RefObject } from "react";
import { ContractHttpError, type ContractClient, type RunVisibility } from "@debateai/contract";
import { useHoldCodesCard } from "@/components/auth/useHoldCodesCard";
import { contractClient } from "@/lib/contractClient";
import { askSignInAgain } from "@/lib/signInAgain";
import { useSignInTrip } from "@/lib/useSignInTrip";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { confirmationRanOut, signInHasEnded } from "@/lib/signInEnded";
import type { DeletedNews } from "@/lib/v4/allMaps";
import type { ConfirmedSecurityAction } from "@/lib/securityConfirmation";
import { useSelectedAuthCatalog } from "@/components/AuthShell";
import type { SecurityConfirmationClient } from "@/components/auth/SecurityConfirmation";
import { SignedInSecurityConfirmation } from "@/components/auth/SignedInSecurityConfirmation";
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
 * A dig that keeps a page of its own (lib/v4/digApart.ts: a dig on a public debate that the check refused, with no dig made from it)
 * is offered the same Delete with `dig`: the read must say it is a private dig (never published, no Make public waiting), and the page's
 * own `stillApart` must still say it may be deleted, both when the dialog opens and again just before the delete is sent. Its words say
 * "dig", not "debate". The server deletes the dig alone through the same route (it is a private run of the person's own).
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
 *
 * A sign-in that ended is asked for over the page (lib/signInAgain.ts) and the delete goes on after it. A confirmation belongs
 * to the sign-in it was given in and is good for five minutes, so after a new sign-in, or once it ran out, only the security check is
 * asked again.
 */

type Client = Pick<ContractClient, "readRunVisibility" | "deletePrivateDebate"> & SecurityConfirmationClient;

/** What the dialog says when the page is not handed on: the server's own refusals, a stop before sending, or an unconfirmed send. */
type Refusal = "MUST_BE_PRIVATE" | "LEGACY" | "NOT_ACCEPTED" | "UNAVAILABLE" | "PUBLISH_WAITING" | "NOT_OFFERED" | "DIG_STARTED" | "READ_FAILED"
  | "UNCONFIRMED";

type Phase =
  | Readonly<{ kind: "IDLE" }>
  | Readonly<{ kind: "OPENING" }>
  | Readonly<{ kind: "WARN" }>
  /** `ranOut`: asked once more, because the confirmation given before was over its five minutes. */
  | Readonly<{ kind: "CONFIRM"; ranOut?: boolean }>
  | Readonly<{ kind: "WORKING" }>
  | Readonly<{ kind: "REFUSED"; refusal: Refusal }>;

/** How many times one confirmation is sent while the route answers PENDING, and how long the page waits between them. */
const ATTEMPTS = 3;
const RETRY_MS = 1500;

/** Whether the read offers Delete: private now, not a dig, and no Make public waiting for its checks. */
export function offeredBy(read: RunVisibility): boolean {
  return read.state === "PRIVATE" && read.dig !== true && read.publish_wait?.state !== "WAITING";
}

/** Whether the read allows Delete on a dig that keeps a page of its own: private now, a dig, and no Make public waiting. */
export function digOfferedBy(read: RunVisibility): boolean {
  return read.state === "PRIVATE" && read.dig === true && read.publish_wait?.state !== "WAITING";
}

/** A dig that keeps a page of its own: whether the page still says it may be deleted (null: that could not be read just now). */
export type DigDelete = Readonly<{ stillApart: () => Promise<boolean | null> }>;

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
  // The same rule could not be checked just now: nothing was deleted, try again.
  if (code === "DELETE_NOT_CHECKED") return "READ_FAILED";
  if (code === "ACCOUNT_ERASURE_UNAVAILABLE") return "UNAVAILABLE";
  // A session or permission refusal is said by the route's policy before its handler runs: nothing was marked. A 404 may follow a marked
  // deletion that could not be verified, so it is not one (see the head of this file).
  if ((failure.status === 401 || failure.status === 403) && typeof code === "string" && code !== "") return "NOT_ACCEPTED";
  return "UNCONFIRMED";
}

/** Refusals only prepare gives, which runs only when nothing is marked under the confirmation (resume runs first). */
const NOTHING_MARKED: ReadonlySet<string> = new Set(["DEBATE_MUST_BE_PRIVATE", "DIG_NOT_DELETABLE", "DELETE_NOT_CHECKED"]);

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

/** A dig's own words, where the debate's name the debate. A dig is never published, so a refusal about publishing is "cannot be deleted here". */
const DIG_REFUSAL_KEY: Readonly<Partial<Record<Refusal, string>>> = {
  MUST_BE_PRIVATE: "v4.deleteDig.notOffered",
  PUBLISH_WAITING: "v4.deleteDig.notOffered",
  NOT_OFFERED: "v4.deleteDig.notOffered",
  LEGACY: "v4.deleteDig.legacy",
  READ_FAILED: "v4.deleteDig.readFailed",
  UNCONFIRMED: "v4.deleteDig.unconfirmed"
};

function refusalLine(refusal: Refusal, catalog: MessageCatalog, publicCatalog: MessageCatalog, dig: boolean): string {
  const digKey = dig ? DIG_REFUSAL_KEY[refusal] : undefined;
  if (digKey !== undefined) return t(catalog, digKey);
  return refusal === "MUST_BE_PRIVATE" ? t(publicCatalog, "public.publication.mustBePrivate") : t(catalog, REFUSAL_KEY[refusal]);
}

/**
 * The quiet "Delete this debate" line and its dialog. `onDeleted` hands the page what to tell the person on their list (deleted, or
 * still being deleted); the page then leaves the debate. `digWorking`: a dig of this debate is at work, so the dialog says to wait for it
 * and offers no Delete, in every step. Until the visibility read answers, the line's room is held; where it is not offered, nothing is drawn.
 */
export function V4DeletePrivate({ runId, catalog, publicCatalog = publicEnglish, client = contractClient, digWorking = false,
  withDigs = false, dig, onDeleted, retryMs = RETRY_MS }: Readonly<{
  runId: string; catalog: MessageCatalog;
  /** The `public` catalogue: the older page's warning and acknowledgement, which this page reuses word for word. */
  publicCatalog?: MessageCatalog;
  client?: Client;
  digWorking?: boolean;
  /** The page knows digs made from this debate: the warning then says they are deleted with it (the server deletes them in the same act). */
  withDigs?: boolean;
  /** A dig that keeps a page of its own (see the head of this file): its rule and its words. Absent: a debate, as before. */
  dig?: DigDelete;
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

  useHoldCodesCard(phase.kind !== "IDLE");
  /** The visibility as the server says it now; SIGNED_OUT when the sign-in ended, null when it cannot be read. */
  const readNow = (): Promise<RunVisibility | "SIGNED_OUT" | null> => Promise.resolve().then(() => client.readRunVisibility(runId))
    .catch((failure: unknown) => (signInHasEnded(failure) ? "SIGNED_OUT" : null));
  const isDig = dig !== undefined;
  const digRule = useRef(dig);
  digRule.current = dig;
  /**
   * Whether Delete is offered now, by the read's word and, for a dig, by the page's own as well: null when it is, else why not
   * (READ_FAILED when either could not be read, SIGNED_OUT when the sign-in ended).
   */
  const offerNow = async (): Promise<Refusal | "SIGNED_OUT" | null> => {
    const read = await readNow();
    if (read === "SIGNED_OUT") return "SIGNED_OUT";
    if (read === null) return "READ_FAILED";
    const rule = digRule.current;
    if (rule === undefined) return offeredBy(read) ? null : notOfferedRefusal(read);
    if (!digOfferedBy(read)) return "NOT_OFFERED";
    const apart = await Promise.resolve().then(() => rule.stillApart()).catch(() => null);
    return apart === null ? "READ_FAILED" : apart ? null : "NOT_OFFERED";
  };

  useEffect(() => {
    let active = true;
    setOffered(null);
    void offerNow().then((refusal) => { if (active) setOffered(refusal === null); });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once per debate.
  }, [client, runId, isDig]);

  const refuse = (refusal: Refusal): void => {
    if (refusal === "MUST_BE_PRIVATE" || refusal === "PUBLISH_WAITING" || refusal === "NOT_OFFERED") setOffered(false);
    setSaid("");
    setPhase({ kind: "REFUSED", refusal });
  };

  /** The person closed the sign-in dialog, or signed in too long after the press: nothing was deleted, and the line is as it was. */
  const notDeleted = (): void => {
    setSaid(t(catalog, "v4.deletePrivate.cancelled"));
    setAcknowledged(false);
    setPhase({ kind: "IDLE" });
  };
  /** The sign-in ended before anything was deleted: the sign-in dialog, then the security check once more (the grant belonged to that sign-in). */
  const signInThenConfirm = async (pressedAtMs: number): Promise<void> => {
    setSaid("");
    const how = await askSignInAgain({ pressedAtMs, purpose: "CONFIRM", returnFocus: returnTo });
    if (!live.current) return;
    if (how === "GO_ON") setPhase({ kind: "CONFIRM" });
    else if (how === "CANNOT_ASK") refuse("NOT_ACCEPTED");
    else notDeleted();
  };

  /** The warning opens on a fresh read: a debate no longer offered (public now, or its Make public waiting) is said so instead. */
  const open = async (): Promise<void> => {
    const pressedAtMs = Date.now();
    setAcknowledged(false);
    setSaid("");
    setPhase({ kind: "OPENING" });
    let refusal = await offerNow();
    if (refusal === "SIGNED_OUT") {
      const how = await askSignInAgain({ pressedAtMs, purpose: "CONFIRM", returnFocus: returnTo });
      if (!live.current) return;
      if (how !== "GO_ON") {
        if (how === "CANNOT_ASK") refuse("READ_FAILED");
        else notDeleted();
        return;
      }
      refusal = await offerNow();
    }
    if (!live.current) return;
    if (refusal !== null) refuse(refusal === "SIGNED_OUT" ? "READ_FAILED" : refusal);
    else setPhase({ kind: "WARN" });
  };

  useSignInTrip(`delete:${runId}`, {
    carry: () => (phase.kind === "IDLE" || phase.kind === "REFUSED" ? null : { for: "CONFIRM", data: null }),
    ready: offered === true && phase.kind === "IDLE",
    putBack: (_data, goes) => { if (goes) void open(); }
  });

  const confirmed = async (result: ConfirmedSecurityAction): Promise<void> => {
    setPhase({ kind: "WORKING" });
    setSaid(t(catalog, "v4.deletePrivate.deleting"));
    const confirmedAt = Date.now();
    // Nothing is sent while a dig works, or once the debate is no longer offered: the confirmation stays unused.
    if (digNow.current) {
      refuse("DIG_STARTED");
      return;
    }
    const refusal = await offerNow();
    if (!live.current) return;
    if (refusal === "SIGNED_OUT") {
      await signInThenConfirm(confirmedAt);
      return;
    }
    if (refusal !== null) {
      refuse(refusal);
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
        if (signInHasEnded(failure)) {
          await signInThenConfirm(confirmedAt);
          return;
        }
        if (failure instanceof ContractHttpError && failure.status === 404 && confirmationRanOut(confirmedAt)) {
          const offeredStill = await offerNow() === null;
          if (!live.current) return;
          if (offeredStill) {
            setSaid("");
            setPhase({ kind: "CONFIRM", ranOut: true });
            return;
          }
        }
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
  const openWords = t(catalog, isDig ? "v4.deleteDig.open" : "v4.deletePrivate.open");
  if (offered === null) {
    // The line's room, held (hidden, and out of the accessibility tree) until the read answers.
    return (
      <div ref={place} className="v4HeadHeld" aria-hidden="true" data-delete-private-hold="">
        <p className="sm t2"><span className="link">{openWords}</span></p>
      </div>
    );
  }
  return (
    <div ref={place} tabIndex={-1} data-delete-private="" {...(isDig ? { "data-delete-dig": "" } : {})}>
      {offered ? (
        <p className="sm t2">
          <button ref={opener} type="button" className="link mp-sLinkBtn" data-delete-private-open="" aria-busy={phase.kind === "OPENING" || undefined}
            onClick={() => { if (phase.kind === "IDLE") void open(); }}>{openWords}</button>
        </p>
      ) : null}
      <span className="sr" role="status" data-delete-private-said="">{said}</span>
      {phase.kind === "IDLE" || phase.kind === "OPENING" ? null : (
        <DeleteDialog runId={runId} phase={phase} acknowledged={acknowledged} onAcknowledge={setAcknowledged}
          digWorking={isDig ? false : digWorking} withDigs={isDig ? false : withDigs} isDig={isDig} client={client} catalog={catalog} publicCatalog={publicCatalog} returnFocusRef={returnTo} onClose={close}
          onPress={() => setPhase({ kind: "CONFIRM" })} onConfirmed={(result) => void confirmed(result)} />
      )}
    </div>
  );
}

/** The one dialog of the Delete: the warning with its acknowledgement, the security check, the wait, and a refusal with Close. */
function DeleteDialog({ runId, phase, acknowledged, onAcknowledge, digWorking, withDigs, isDig, client, catalog, publicCatalog,
  returnFocusRef, onClose, onPress, onConfirmed }: Readonly<{
  runId: string; phase: Exclude<Phase, { kind: "IDLE" | "OPENING" }>; acknowledged: boolean; onAcknowledge: (value: boolean) => void;
  digWorking: boolean; withDigs: boolean; isDig: boolean; client: Client; catalog: MessageCatalog; publicCatalog: MessageCatalog;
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
  // A dig's dialog says "dig" in its own words; a debate's keeps the older page's words, word for word.
  const words = isDig
    ? { heading: t(catalog, "v4.deleteDig.heading"), explanation: t(catalog, "v4.deleteDig.explanation"),
      acknowledgement: t(catalog, "v4.deleteDig.acknowledgement"), press: t(catalog, "v4.deleteDig.press"),
      notDeleted: t(catalog, "v4.deleteDig.notDeletedTitle") }
    : { heading: t(publicCatalog, "public.publication.deleteHeading"), explanation: t(publicCatalog, "public.publication.deleteExplanation"),
      acknowledgement: t(publicCatalog, "public.publication.deleteAcknowledgement"), press: t(publicCatalog, "public.publication.permanentlyDelete"),
      notDeleted: t(catalog, "v4.deletePrivate.notDeletedTitle") };
  const heading = phase.kind !== "REFUSED" ? words.heading
    : phase.refusal === "UNCONFIRMED" ? t(catalog, "v4.deletePrivate.unconfirmedTitle") : words.notDeleted;
  return (
    <div className="scrim pd-scrim" data-delete-private-scrim="">
      <div ref={dialog} tabIndex={-1} className="dlg stack g16" role="dialog" aria-modal="true" aria-labelledby={titleId}
        data-delete-private-dialog="" data-delete-private-step={phase.kind}>
        <div className="row g12 v4MakePublicHead">
          <Tile icon="trash" kind="bad" />
          <h2 ref={title} tabIndex={-1} className="h-sec grow v4MakePublicTitle" id={titleId}>{heading}</h2>
        </div>
        {warning ? <p className="sm t2" data-delete-private-warning="">{words.explanation}</p> : null}
        {warning && withDigs ? <p className="sm t2" data-delete-private-digs="">{t(catalog, "v4.deletePrivate.digsToo")}</p> : null}
        {warning && digWorking ? <div data-delete-private-dig-working=""><Note kind="ask">{t(catalog, "v4.deletePrivate.digWorking")}</Note></div> : null}
        {warning && !digWorking ? (
          <AgreeBox checked={acknowledged} input={
            <input className="sr" type="checkbox" checked={acknowledged} disabled={phase.kind === "CONFIRM"}
              onChange={(event) => onAcknowledge(event.target.checked)} data-delete-private-ack="" />
          }>{words.acknowledgement}</AgreeBox>
        ) : null}
        {phase.kind === "WARN" ? (
          <div className="row end g8">
            <button ref={cancel} type="button" className="btn out" onClick={onClose} data-delete-private-cancel="">
              {t(publicCatalog, "public.publication.cancel")}</button>
            {digWorking ? null : (
              <button type="button" className="btn danger" disabled={!acknowledged} onClick={onPress} data-delete-private-press="">
                {words.press}</button>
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
            {/* The security check says its own errors (a wrong code, too many tries) and is tried again in place, a sign-in that ended is
                asked for over it; only Cancel or a confirmation ends this step. */}
            <SignedInSecurityConfirmation purpose="CONFIRM" ranOut={phase.ranOut === true} v4Catalog={catalog} destructive catalog={authCatalog} client={client}
              authorization={{ action: "DELETE_PRIVATE_DEBATE", target_run_id: runId }} disabled={!acknowledged}
              onConfirmed={onConfirmed} onCancel={onClose} />
          </div>
        ) : null}
        {phase.kind === "WORKING" ? (
          <p className="sm t2 row g8" data-delete-private-working=""><State kind="run">{t(catalog, "v4.deletePrivate.deleting")}</State></p>
        ) : null}
        {phase.kind === "REFUSED" ? (
          <>
            <div data-delete-private-refused={phase.refusal}><Note kind="bad">{refusalLine(phase.refusal, catalog, publicCatalog, isDig)}</Note></div>
            <div className="row end g8">
              <button type="button" className="btn out" onClick={onClose} data-delete-private-close="">{t(catalog, "v4.deletePrivate.close")}</button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
