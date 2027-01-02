"use client";

import { useEffect, useId, useMemo, useRef, useState, type RefObject } from "react";
import type { ContractClient } from "@debateai/contract";
import { useHoldCodesCard } from "@/components/auth/useHoldCodesCard";
import { contractClient } from "@/lib/contractClient";
import { askSignInAgain } from "@/lib/signInAgain";
import { useSignInTrip } from "@/lib/useSignInTrip";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { confirmationRanOut } from "@/lib/signInEnded";
import { deletePrivateCopy, type CopyDeleted } from "@/lib/v4/privateCopy";
import type { ConfirmedSecurityAction } from "@/lib/securityConfirmation";
import { useSelectedAuthCatalog } from "@/components/AuthShell";
import type { SecurityConfirmationClient } from "@/components/auth/SecurityConfirmation";
import { SignedInSecurityConfirmation } from "@/components/auth/SignedInSecurityConfirmation";
import { useHideOutside } from "@/components/dialogSurface";
import { useModalSurface } from "@/components/consent/modalSemantics";
import { AgreeBox } from "@/components/PublicationReviewPanel";
import { Note, State, Tile } from "@/components/ui/kit";

/*
 * The one Delete of a person's private copy of a public debate: the whole copy with every dig on it and each dig's own debate, never one dig
 * alone. It is the same kind of confirmation as deleting a private debate: a warning with its acknowledgement, then the security check for
 * DELETE_PRIVATE_DEBATE, given for the debate the server names (`deleteTarget`), then the delete itself. While a dig on the copy is known to
 * be running the dialog says to wait and offers no Delete; the server also refuses while one runs or is just starting (WAIT_RUNNING), and
 * while the public debate is under a team review (WAIT_REVIEW, for a page read just before the review began), and nothing is deleted then. DELETED and DELETING are handed to the page; every other answer is said in the dialog in a plain sentence.
 * A sign-in that ended is asked for over the page (lib/signInAgain.ts), and the security check is then asked once more, as it is when the
 * confirmation's five minutes ran out.
 */

type Client = Pick<ContractClient, "deletePrivateCopy"> & SecurityConfirmationClient;

/** The answers said in the dialog. */
type Refused = Exclude<CopyDeleted, "DELETED" | "DELETING" | "SIGNED_OUT">;

type Phase =
  | Readonly<{ kind: "IDLE" }>
  | Readonly<{ kind: "WARN" }>
  /** `ranOut`: asked once more, because the confirmation given before was over its five minutes. */
  | Readonly<{ kind: "CONFIRM"; ranOut?: boolean }>
  /** The delete is being sent: the confirm step stays drawn, locked, as it was (`ranOut` with it). */
  | Readonly<{ kind: "WORKING"; ranOut?: boolean }>
  | Readonly<{ kind: "REFUSED"; answer: Refused }>;

const REFUSED_KEY: Readonly<Record<Refused, string>> = {
  WAIT_RUNNING: "v4.privateCopy.delete.WAIT_RUNNING",
  WAIT_REVIEW: "v4.privateCopy.delete.WAIT_REVIEW",
  NOT_CONFIRMED: "v4.privateCopy.delete.NOT_CONFIRMED",
  NOT_FOUND: "v4.privateCopy.delete.NOT_FOUND",
  UNCONFIRMED: "v4.privateCopy.delete.UNCONFIRMED",
  NOT_ACCEPTED: "v4.privateCopy.delete.NOT_ACCEPTED"
};

export function V4PrivateCopyDelete({ publicRef, deleteTarget, digRunning, catalog, client = contractClient, onDeleted, onRefused }: Readonly<{
  publicRef: string;
  /** The debate the server names for the confirmation (`PrivateCopyPage.delete_target`); null: nothing to delete, so nothing is drawn. */
  deleteTarget: string | null;
  /** A dig on the copy is known to be running or just starting: the dialog says to wait and offers no Delete. */
  digRunning: boolean;
  catalog: MessageCatalog;
  client?: Client;
  onDeleted: (state: "DELETED" | "DELETING") => void;
  /** Any other answer, after the dialog says it (the page may read the copy again). */
  onRefused?: (answer: Refused) => void;
}>) {
  const [phase, setPhase] = useState<Phase>({ kind: "IDLE" });
  const [acknowledged, setAcknowledged] = useState(false);
  const opener = useRef<HTMLButtonElement | null>(null);
  const place = useRef<HTMLDivElement | null>(null);
  const returnTo = useMemo<RefObject<HTMLElement | null>>(() => ({
    get current(): HTMLElement | null { return opener.current?.isConnected === true ? opener.current : place.current; }
  }), []);
  // One more each time the confirmation is asked for again, so that it starts afresh, with nothing of the one that was used.
  const [asked, setAsked] = useState(0);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  useHoldCodesCard(phase.kind !== "IDLE");
  useSignInTrip(`delete-copy:${publicRef}`, {
    carry: () => (phase.kind === "IDLE" || phase.kind === "REFUSED" ? null : { for: "CONFIRM", data: null }),
    ready: deleteTarget !== null && phase.kind === "IDLE",
    putBack: (_data, goes) => {
      if (!goes) return;
      setAcknowledged(false);
      setPhase({ kind: "WARN" });
    }
  });
  if (deleteTarget === null) return null;

  const confirmed = async (result: ConfirmedSecurityAction): Promise<void> => {
    setPhase((was) => ({ kind: "WORKING", ...(was.kind === "CONFIRM" && was.ranOut === true ? { ranOut: true } : {}) }));
    const confirmedAt = Date.now();
    const answer = await deletePrivateCopy(publicRef, result.step_up_grant.token, client);
    if (!live.current) return;
    if (answer === "DELETED" || answer === "DELETING") {
      onDeleted(answer);
      return;
    }
    if (answer === "SIGNED_OUT") {
      const how = await askSignInAgain({ pressedAtMs: confirmedAt, purpose: "CONFIRM", returnFocus: returnTo });
      if (!live.current) return;
      if (how === "CANNOT_ASK") {
        setPhase({ kind: "REFUSED", answer: "NOT_ACCEPTED" });
        return;
      }
      if (how !== "GO_ON") setAcknowledged(false);
      setAsked((times) => times + 1);
      setPhase({ kind: how === "GO_ON" ? "CONFIRM" : "IDLE" });
      return;
    }
    if (answer === "NOT_CONFIRMED" && confirmationRanOut(confirmedAt)) {
      setAsked((times) => times + 1);
      setPhase({ kind: "CONFIRM", ranOut: true });
      return;
    }
    setPhase({ kind: "REFUSED", answer });
    onRefused?.(answer);
  };
  const close = (): void => {
    if (phase.kind === "WORKING") return;
    setAcknowledged(false);
    setPhase({ kind: "IDLE" });
  };
  return (
    <div ref={place} tabIndex={-1} data-private-copy-delete="">
      <button ref={opener} type="button" className="link mp-sLinkBtn sm" data-private-copy-delete-open=""
        onClick={() => { if (phase.kind === "IDLE") { setAcknowledged(false); setPhase({ kind: "WARN" }); } }}>
        {t(catalog, "v4.privateCopy.delete.open")}
      </button>
      {phase.kind === "IDLE" ? null : (
        <DeleteDialog phase={phase} asked={asked} target={deleteTarget} digRunning={digRunning} acknowledged={acknowledged} onAcknowledge={setAcknowledged}
          client={client} catalog={catalog} returnFocusRef={returnTo} onClose={close} onPress={() => setPhase({ kind: "CONFIRM" })}
          onConfirmed={confirmed} />
      )}
    </div>
  );
}

function DeleteDialog({ phase, asked, target, digRunning, acknowledged, onAcknowledge, client, catalog, returnFocusRef, onClose, onPress, onConfirmed }: Readonly<{
  phase: Exclude<Phase, { kind: "IDLE" }>; asked: number; target: string; digRunning: boolean; acknowledged: boolean; onAcknowledge: (value: boolean) => void;
  client: Client; catalog: MessageCatalog; returnFocusRef: RefObject<HTMLElement | null>;
  onClose: () => void; onPress: () => void;
  /** Awaited by the security check, which stays locked until the delete has answered. */
  onConfirmed: (result: ConfirmedSecurityAction) => Promise<void>;
}>) {
  const { locale } = useChromeI18n();
  const authCatalog = useSelectedAuthCatalog(locale);
  const titleId = useId();
  const dialog = useRef<HTMLDivElement | null>(null);
  const cancel = useRef<HTMLButtonElement | null>(null);
  const title = useRef<HTMLHeadingElement | null>(null);
  // While the delete is sent the confirm step stays as it was, locked, and the line that says so stands where the check's title stood:
  // the dialog keeps its size until the page says the copy is deleted (flicker check, 1 Jan 2027: it fell to one small line first).
  const working = phase.kind === "WORKING";
  const warning = phase.kind === "WARN" || phase.kind === "CONFIRM" || working;
  useHideOutside(dialog);
  useModalSurface(true, { containerRef: dialog, initialFocusRef: phase.kind === "WARN" ? cancel : title, onClose, returnFocusRef });
  // A step that replaces the one before inside the open dialog takes focus the same way.
  const shown = useRef(phase.kind);
  useEffect(() => {
    if (shown.current === phase.kind) return;
    shown.current = phase.kind;
    if (phase.kind === "CONFIRM") dialog.current?.querySelector<HTMLElement>("[data-private-copy-delete-confirm]")?.focus();
    else if (phase.kind !== "WARN") title.current?.focus();
  }, [phase.kind]);
  const heading = phase.kind === "REFUSED" ? t(catalog, phase.answer === "UNCONFIRMED" ? "v4.privateCopy.delete.unconfirmedTitle" : "v4.privateCopy.delete.notDeletedTitle")
    : t(catalog, "v4.privateCopy.delete.heading");
  return (
    <div className="scrim pd-scrim" data-private-copy-delete-scrim="">
      <div ref={dialog} tabIndex={-1} className="dlg stack g16" role="dialog" aria-modal="true" aria-labelledby={titleId}
        data-private-copy-delete-dialog="" data-private-copy-delete-step={phase.kind}>
        <div className="row g12 v4MakePublicHead">
          <Tile icon="trash" kind="bad" />
          <h2 ref={title} tabIndex={-1} className="h-sec grow v4MakePublicTitle" id={titleId}>{heading}</h2>
        </div>
        {warning ? <p className="sm t2" data-private-copy-delete-warning="">{t(catalog, "v4.privateCopy.delete.explanation")}</p> : null}
        {warning && digRunning ? <div data-private-copy-delete-running=""><Note kind="ask">{t(catalog, "v4.privateCopy.delete.digRunning")}</Note></div> : null}
        {warning && !digRunning ? (
          <AgreeBox checked={acknowledged} input={
            <input className="sr" type="checkbox" checked={acknowledged} disabled={phase.kind === "CONFIRM" || working}
              onChange={(event) => onAcknowledge(event.target.checked)} data-private-copy-delete-ack="" />
          }>{t(catalog, "v4.privateCopy.delete.acknowledgement")}</AgreeBox>
        ) : null}
        {phase.kind === "WARN" || (phase.kind === "CONFIRM" && digRunning) ? (
          <div className="row end g8">
            <button ref={cancel} type="button" className="btn out" onClick={onClose} data-private-copy-delete-cancel="">
              {t(catalog, "v4.privateCopy.delete.cancel")}</button>
            {digRunning ? null : (
              <button type="button" className="btn danger" disabled={!acknowledged} onClick={onPress} data-private-copy-delete-press="">
                {t(catalog, "v4.privateCopy.delete.press")}</button>
            )}
          </div>
        ) : null}
        {(phase.kind === "CONFIRM" || working) && !digRunning ? (
          <div className="stack g12" tabIndex={-1} data-private-copy-delete-confirm="" aria-label={t(authCatalog, "auth.security.title")}>
            {working
              ? <p className="b row g8" data-private-copy-delete-working=""><State kind="run">{t(catalog, "v4.privateCopy.delete.deleting")}</State></p>
              : <p className="b">{t(authCatalog, "auth.security.title")}</p>}
            {/* The security check says its own errors and is tried again in place; only Cancel or a confirmation ends this step. */}
            {/* The check's own Cancel stays pressable while it works, and would open the form for a second confirmation: all of it is off. */}
            <fieldset disabled={working} style={{ display: "contents" }}>
              <SignedInSecurityConfirmation key={asked} purpose="CONFIRM" ranOut={(phase.kind === "CONFIRM" || working) && phase.ranOut === true} v4Catalog={catalog} destructive catalog={authCatalog} client={client}
                authorization={{ action: "DELETE_PRIVATE_DEBATE", target_run_id: target }} disabled={!acknowledged}
                onConfirmed={onConfirmed} onCancel={onClose} />
            </fieldset>
          </div>
        ) : null}
        {phase.kind === "REFUSED" ? (
          <>
            <div data-private-copy-delete-refused={phase.answer}><Note kind="bad">{t(catalog, REFUSED_KEY[phase.answer])}</Note></div>
            <div className="row end g8">
              <button type="button" className="btn out" onClick={onClose} data-private-copy-delete-close="">{t(catalog, "v4.privateCopy.delete.close")}</button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
