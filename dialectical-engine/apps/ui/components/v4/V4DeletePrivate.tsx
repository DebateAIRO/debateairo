"use client";

import { useEffect, useId, useMemo, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { ContractHttpError, type ContractClient, type RunVisibility } from "@debateai/contract";
import { useHoldCodesCard } from "@/components/auth/useHoldCodesCard";
import { contractClient } from "@/lib/contractClient";
import { askSignInAgain, pressNow, pressStillGoes, type Press } from "@/lib/signInAgain";
import { useSignInTrip } from "@/lib/useSignInTrip";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { signInHasEnded } from "@/lib/signInEnded";
import type { DeletedNews } from "@/lib/v4/allMaps";
import { deleteRun, readDeletionState, type DeleteRunClient, type DeleteTrouble } from "@/lib/v4/deleteRun";
import type { ConfirmedSecurityAction } from "@/lib/securityConfirmation";
import { useSelectedAuthCatalog } from "@/components/AuthShell";
import type { SecurityConfirmationClient } from "@/components/auth/SecurityConfirmation";
import { SignedInSecurityConfirmation } from "@/components/auth/SignedInSecurityConfirmation";
import { useHideOutside } from "@/components/dialogSurface";
import { useModalSurface } from "@/components/consent/modalSemantics";
import { AgreeBox } from "@/components/PublicationReviewPanel";
import { Note, State, Tile } from "@/components/ui/kit";
import { useOffTheButton } from "@/components/v4/useOffTheButton";
import publicEnglish from "@/messages/en/public.json";

/*
 * "Delete this debate" on the owner's own private debate, a quiet line under the Private mark, on every page the debate can be on: while it
 * waits, runs or is paused, after it failed, and once it is finished. The visibility read (an owner-only read: anyone else's debate
 * answers 404) says whether it is private right now; a debate still waiting for a check of its Make public is offered it too, and the
 * warning says that this stops as well. A read that fails takes nothing away: the server decides at the press.
 *
 * Everything happens in one dialog over the page: the older page's warning and its acknowledgement, then the security check for
 * DELETE_PRIVATE_DEBATE, then the delete itself (DELETE /v1/debates/{id}). The server keeps the request, stops whatever still works on the
 * debate and finishes by itself, so nobody is asked to wait, to reload or to press again: lib/v4/deleteRun.ts hands it over and asks what
 * became of it. Kept, the page takes over (`onDeleted("PENDING")`) and shows how far it is (V4DeletionState). While the server cannot be
 * reached the dialog says so and may be closed; the line then says it on the page, and the page goes on finding out behind it. "Deleting" is said only
 * once the site keeps the request. While the site itself says that it could not keep it yet, the dialog says that it has not started, and
 * the page goes on trying, also with the dialog closed, for as long as the confirmation is good.
 *
 * The server deletes every dig made from the debate in the same act (migration 0247), so when the page knows of digs of it the warning
 * says so; the page offers nothing else about them.
 *
 * A dig that keeps a page of its own (lib/v4/digApart.ts: a dig on a public debate that the check refused, with no dig made from it)
 * is offered the same Delete with `dig`: the read must say it is a private dig (never published, no Make public waiting), and the page's
 * own `stillApart` must still say it may be deleted when the dialog opens. Its words say "dig", not "debate". The server deletes the dig
 * alone through the same route (it is a private run of the person's own) and refuses a dig that may not be.
 *
 * A sign-in that ended is asked for over the page (lib/signInAgain.ts) and the delete goes on after it. A confirmation belongs to the
 * sign-in it was given in and is good for five minutes, so after a new sign-in, or once it ran out, only the security check is asked again.
 */

type Client = Pick<ContractClient, "readRunVisibility"> & DeleteRunClient & SecurityConfirmationClient;

/** What the dialog says when nothing was deleted, or when the page cannot say what happened. */
type Refusal = "MUST_BE_PRIVATE" | "WENT_PUBLIC" | "LEGACY" | "SWITCHED_OFF" | "NOT_OFFERED" | "UNCONFIRMED";

type Phase =
  | Readonly<{ kind: "IDLE" }>
  | Readonly<{ kind: "OPENING" }>
  | Readonly<{ kind: "WARN" }>
  /** `ranOut`: asked once more, because the confirmation given before was over its five minutes. */
  | Readonly<{ kind: "CONFIRM"; ranOut?: boolean }>
  /** `trouble`: why it takes longer; the dialog may then be closed. `behind`: it was, and the page goes on trying. */
  | Readonly<{ kind: "WORKING"; trouble: DeleteTrouble | null; behind: boolean }>
  | Readonly<{ kind: "REFUSED"; refusal: Refusal }>;

/** Whether the read offers Delete: private now, and not a dig. */
export function offeredBy(read: RunVisibility): boolean {
  return read.state === "PRIVATE" && read.dig !== true;
}

/** Whether the read allows Delete on a dig that keeps a page of its own: private now, a dig, and no Make public waiting. */
export function digOfferedBy(read: RunVisibility): boolean {
  return read.state === "PRIVATE" && read.dig === true && read.publish_wait?.state !== "WAITING";
}

/** A dig that keeps a page of its own: whether the page still says it may be deleted (null: that could not be read just now). */
export type DigDelete = Readonly<{ stillApart: () => Promise<boolean | null> }>;

const REFUSAL_KEY: Readonly<Record<Exclude<Refusal, "MUST_BE_PRIVATE">, string>> = {
  WENT_PUBLIC: "v4.deletePrivate.wentPublic",
  LEGACY: "v4.deletePrivate.legacy",
  SWITCHED_OFF: "v4.deletePrivate.switchedOff",
  NOT_OFFERED: "v4.deletePrivate.notOffered",
  UNCONFIRMED: "v4.deletePrivate.unconfirmed"
};

/** A dig's own words, where the debate's name the debate. A dig is never published, so a refusal about publishing is "cannot be deleted here". */
const DIG_REFUSAL_KEY: Readonly<Partial<Record<Refusal, string>>> = {
  MUST_BE_PRIVATE: "v4.deleteDig.notOffered",
  WENT_PUBLIC: "v4.deleteDig.notOffered",
  NOT_OFFERED: "v4.deleteDig.notOffered",
  LEGACY: "v4.deleteDig.legacy",
  UNCONFIRMED: "v4.deleteDig.unconfirmed"
};

function refusalLine(refusal: Refusal, catalog: MessageCatalog, publicCatalog: MessageCatalog, dig: boolean): string {
  const digKey = dig ? DIG_REFUSAL_KEY[refusal] : undefined;
  if (digKey !== undefined) return t(catalog, digKey);
  return refusal === "MUST_BE_PRIVATE" ? t(publicCatalog, "public.publication.mustBePrivate") : t(catalog, REFUSAL_KEY[refusal]);
}

/** What is said until the site has answered for it: a moment's wait, a lost answer the page is finding out about, or that it could not start yet. */
function workingLine(trouble: DeleteTrouble | null, catalog: MessageCatalog): string {
  return t(catalog, trouble === "LOST" ? "v4.deletePrivate.lost" : trouble === "NOT_KEPT" ? "v4.deletePrivate.notStartedYet" : "v4.public.oneMoment");
}

/**
 * The quiet "Delete this debate" line and its dialog. `onDeleted` hands the page what became of it (deleted, or kept and being
 * finished); the page then stops drawing the debate. `working`: the debate or a dig of it is being worked on, so the warning says that
 * this stops too. `onBusy` says when a step is open or a request is under way, so the page does not swap the screen under it. Until the
 * visibility read answers, the line's room is held; where it is not offered, nothing is drawn.
 */
export function V4DeletePrivate({ runId, catalog, publicCatalog = publicEnglish, client = contractClient, working = false,
  withDigs = false, dig, onDeleted, onBusy, waits }: Readonly<{
  runId: string; catalog: MessageCatalog;
  /** The `public` catalogue: the older page's warning and acknowledgement, which this page reuses word for word. */
  publicCatalog?: MessageCatalog;
  client?: Client;
  working?: boolean;
  /** The page knows digs made from this debate: the warning then says they are deleted with it (the server deletes them in the same act). */
  withDigs?: boolean;
  /** A dig that keeps a page of its own (see the head of this file): its rule and its words. Absent: a debate, as before. */
  dig?: DigDelete;
  onDeleted: (news: DeletedNews) => void;
  onBusy?: (busy: boolean) => void;
  /** The waits between two tries of one confirmation (tests make them short). */
  waits?: readonly number[];
}>) {
  const [offered, setOffered] = useState<boolean | null>(null);
  const [publishWaits, setPublishWaits] = useState(false);
  const [phase, setPhase] = useState<Phase>({ kind: "IDLE" });
  const [acknowledged, setAcknowledged] = useState(false);
  const [said, setSaid] = useState("");
  /** What became of a press whose dialog was closed meanwhile: said on the page, never by a dialog that opens by itself. */
  const [after, setAfter] = useState<string | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const place = useRef<HTMLDivElement | null>(null);
  const offTheButton = useOffTheButton(opener);
  const returnTo = useMemo<RefObject<HTMLElement | null>>(() => ({
    get current(): HTMLElement | null { return opener.current?.isConnected === true ? opener.current : place.current; }
  }), []);
  const live = useRef(true);
  // Set again on every mount: React mounts twice in development, and an answer that lands while the control is mounted must be shown.
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  /** A press went out whose answer never came, and the sign-in ended before the site could be asked: it may have been deleted. */
  const notKnown = useRef(false);
  /** Counts the openings, so that an answer to an older question is not said over a newer dialog. */
  const openings = useRef(0);
  /** How often in a row the server did not take a confirmation that was still in time. */
  const notTaken = useRef(0);
  const behind = useRef(false);
  behind.current = phase.kind === "WORKING" && phase.behind;
  const busy = phase.kind !== "IDLE";
  const tellBusy = useRef(onBusy);
  tellBusy.current = onBusy;
  useEffect(() => {
    tellBusy.current?.(busy);
    return () => { if (busy) tellBusy.current?.(false); };
  }, [busy]);

  useHoldCodesCard(phase.kind !== "IDLE");
  /** The visibility as the server says it now: NOT_THEIRS when it says there is none for this person, SIGNED_OUT when the sign-in ended, null when it cannot be read. */
  const readNow = (): Promise<RunVisibility | "NOT_THEIRS" | "SIGNED_OUT" | null> => Promise.resolve().then(() => client.readRunVisibility(runId))
    .catch((failure: unknown) => (signInHasEnded(failure) ? "SIGNED_OUT" : failure instanceof ContractHttpError && failure.status === 404 ? "NOT_THEIRS" : null));
  const isDig = dig !== undefined;
  const digRule = useRef(dig);
  digRule.current = dig;
  /**
   * Whether Delete is offered now, by the read's word and, for a dig, by the page's own as well: null when it is, else why not
   * (UNREAD when either could not be read, SIGNED_OUT when the sign-in ended).
   */
  const offerNow = async (): Promise<"MUST_BE_PRIVATE" | "NOT_OFFERED" | "NOT_THEIRS" | "SIGNED_OUT" | "UNREAD" | null> => {
    const read = await readNow();
    if (read === null) return "UNREAD";
    if (read === "NOT_THEIRS" || read === "SIGNED_OUT") return read;
    if (live.current) setPublishWaits(read.publish_wait?.state === "WAITING");
    const rule = digRule.current;
    if (rule === undefined) return offeredBy(read) ? null : read.state === "PUBLISHED" ? "MUST_BE_PRIVATE" : "NOT_OFFERED";
    if (!digOfferedBy(read)) return "NOT_OFFERED";
    const apart = await Promise.resolve().then(() => rule.stillApart()).catch(() => null);
    return apart === null ? "UNREAD" : apart ? null : "NOT_OFFERED";
  };

  useEffect(() => {
    let active = true;
    setOffered(null);
    void offerNow().then((answer) => { if (active) setOffered(answer === null || ((answer === "UNREAD" || answer === "SIGNED_OUT") && !isDig)); });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once per debate.
  }, [client, runId, isDig]);

  const refuse = (refusal: Refusal): void => {
    if (refusal === "MUST_BE_PRIVATE" || refusal === "WENT_PUBLIC" || refusal === "NOT_OFFERED") setOffered(false);
    setSaid("");
    if (behind.current) {
      setAfter(refusalLine(refusal, catalog, publicCatalog, isDig));
      setPhase({ kind: "IDLE" });
    } else setPhase({ kind: "REFUSED", refusal });
  };

  /** What became of a press whose answer never came, asked of the site: true once it took it, and the page then goes on as for any deleted debate. */
  const alreadyTaken = async (): Promise<boolean> => {
    if (!notKnown.current) return false;
    const state = await readDeletionState(client, runId);
    if (!live.current) return true;
    if (state === "NONE" || state === "WENT_PUBLIC") notKnown.current = false;
    if (state === "WENT_PUBLIC") {
      refuse("WENT_PUBLIC");
      return true;
    }
    if (state !== "DONE" && state !== "MARKING" && state !== "MARKED") return false;
    onDeleted(state === "DONE" ? "DONE" : "PENDING");
    return true;
  };

  /** The person left it there: "Nothing was deleted" only when nothing was sent or the site says that it holds nothing. */
  const sayWhatBecame = async (visibly: boolean): Promise<void> => {
    const nothing = t(catalog, "v4.deletePrivate.cancelled");
    if (!notKnown.current) {
      if (visibly) setAfter(nothing);
      else setSaid(nothing);
      return;
    }
    setSaid("");
    const opening = openings.current;
    const state = await readDeletionState(client, runId);
    if (!live.current) return;
    if (state === "DONE") { onDeleted("DONE"); return; }
    if (state === "MARKING" || state === "MARKED") { onDeleted("PENDING"); return; }
    if (state === "NONE" || state === "WENT_PUBLIC") notKnown.current = false;
    if (openings.current !== opening) return;
    if (state === "WENT_PUBLIC") setOffered(false);
    setAfter(state === "NONE" ? nothing : refusalLine(state === "WENT_PUBLIC" ? "WENT_PUBLIC" : "UNCONFIRMED", catalog, publicCatalog, isDig));
  };

  /** The security check once more: what was agreed to stays agreed to. A closed dialog does not open by itself. */
  const confirmAgain = (ranOut: boolean): void => {
    if (behind.current) {
      setAcknowledged(false);
      setPhase({ kind: "IDLE" });
      void sayWhatBecame(true);
      return;
    }
    setSaid("");
    setPhase({ kind: "CONFIRM", ranOut });
  };

  /** The person closed the sign-in dialog, or signed in too long after the press: the line is as it was. */
  const leaveIt = (): void => {
    setAcknowledged(false);
    setPhase({ kind: "IDLE" });
    void sayWhatBecame(false);
  };

  /**
   * Somebody else pressed, and the page's own person is here: nothing is said to them, and the keyboard is not left on the button. Only a
   * deletion that the site did take is theirs to know.
   */
  const notTheirs = (): void => {
    offTheButton();
    setAcknowledged(false);
    setPhase({ kind: "IDLE" });
    setSaid("");
    if (notKnown.current) void readDeletionState(client, runId).then((state) => {
      if (live.current && (state === "DONE" || state === "MARKING" || state === "MARKED")) onDeleted(state === "DONE" ? "DONE" : "PENDING");
    });
  };

  /**
   * The sign-in ended before the site said that it keeps the request: the sign-in dialog, then the security check once more (a confirmation belongs to the
   * sign-in it was given in). Where that dialog cannot be shown, the check says the ended sign-in itself. A closed dialog asks for nothing.
   */
  const signInThenConfirm = async (press: Press): Promise<void> => {
    setSaid("");
    const how = behind.current ? "CANNOT_ASK" : await askSignInAgain({ pressedAtMs: press.atMs, press, purpose: "CONFIRM", returnFocus: returnTo });
    if (!live.current) return;
    if (how === "NOT_THEIRS") {
      notTheirs();
      return;
    }
    if (how !== "GO_ON" && how !== "CANNOT_ASK") {
      leaveIt();
      return;
    }
    // Signed in again: the site can now be asked what became of a press whose answer was lost, before the person confirms once more.
    if (how === "GO_ON" && await alreadyTaken()) return;
    if (live.current) confirmAgain(false);
  };

  /** The warning opens on a fresh read: a debate that is public now is said so instead. A read that fails keeps nobody from deleting. */
  const open = async (): Promise<void> => {
    const press = pressNow();
    setAcknowledged(false);
    setSaid("");
    setAfter(null);
    notTaken.current = 0;
    openings.current += 1;
    setPhase({ kind: "OPENING" });
    let answer = await offerNow();
    if (!live.current) return;
    if (answer === "SIGNED_OUT") {
      const how = await askSignInAgain({ pressedAtMs: press.atMs, press, purpose: "CONFIRM", returnFocus: returnTo });
      if (!live.current) return;
      if (how === "GO_ON") answer = await offerNow();
      else if (how === "NOT_THEIRS") {
        notTheirs();
        return;
      } else if (how !== "CANNOT_ASK") {
        leaveIt();
        return;
      }
      if (!live.current) return;
    } else if (!pressStillGoes(press)) {
      // Somebody else pressed: whoever is here now is not asked to confirm it.
      notTheirs();
      return;
    }
    if (answer === "MUST_BE_PRIVATE" || answer === "NOT_OFFERED") refuse(answer);
    else setPhase({ kind: "WARN" });
  };

  useSignInTrip(`delete:${runId}`, {
    carry: () => (phase.kind === "IDLE" || phase.kind === "REFUSED" ? null : { for: "CONFIRM", data: null }),
    ready: offered === true && phase.kind === "IDLE",
    putBack: (_data, goes) => { if (goes) void open(); }
  });

  const confirmed = async (result: ConfirmedSecurityAction): Promise<void> => {
    const press = pressNow();
    const confirmedAt = press.atMs;
    setPhase({ kind: "WORKING", trouble: null, behind: false });
    setSaid(workingLine(null, catalog));
    const end = await deleteRun({
      client, runId, token: result.step_up_grant.token, confirmedAtMs: confirmedAt, wanted: () => live.current,
      onTrouble: (trouble) => {
        setSaid(workingLine(trouble, catalog));
        setPhase((now) => (now.kind === "WORKING" ? { ...now, trouble } : now));
      },
      ...(waits === undefined ? {} : { waits })
    });
    if (!live.current) return;
    // Every other end rests on the site's own answer; an ended sign-in leaves an earlier press as unknown as it was.
    if (end === "NOT_KNOWN") notKnown.current = true;
    else if (end !== "SIGNED_OUT") notKnown.current = false;
    switch (end) {
      case "STOPPED": return;
      case "DELETED": onDeleted("DONE"); return;
      case "KEPT": onDeleted("PENDING"); return;
      case "SIGNED_OUT": case "NOT_KNOWN": await signInThenConfirm(press); return;
      case "RAN_OUT": confirmAgain(true); return;
      case "CONFIRM_AGAIN":
        // Once more, never round and round: what is refused twice is not this person's to delete here.
        notTaken.current += 1;
        if (notTaken.current > 1) refuse("NOT_OFFERED");
        else confirmAgain(false);
        return;
      case "WENT_PUBLIC": case "LEGACY": case "NOT_OFFERED": case "SWITCHED_OFF": case "UNCONFIRMED": refuse(end); return;
    }
  };

  const close = (): void => {
    if (phase.kind === "OPENING" || (phase.kind === "WORKING" && phase.trouble === null)) return;
    if (phase.kind === "WORKING") {
      // The page goes on trying and finding out; what it finds is said on the line.
      setPhase({ ...phase, behind: true });
      return;
    }
    setAcknowledged(false);
    setPhase({ kind: "IDLE" });
    if (phase.kind === "CONFIRM") void sayWhatBecame(false);
  };

  if (offered === false && phase.kind === "IDLE" && after === null) return null;
  const isBehind = phase.kind === "WORKING" && phase.behind;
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
      {isBehind ? <p className="sm t2" data-delete-private-behind=""><State kind="run">{workingLine(phase.trouble, catalog)}</State></p> : null}
      {after === null ? null : <div data-delete-private-after=""><Note kind="tell">{after}</Note></div>}
      {offered && !isBehind ? (
        <p className="sm t2">
          <button ref={opener} type="button" className="link mp-sLinkBtn" data-delete-private-open="" aria-busy={phase.kind === "OPENING" || undefined}
            onClick={() => { if (phase.kind === "IDLE") void open(); }}>{openWords}</button>
        </p>
      ) : null}
      <span className="sr" role="status" data-delete-private-said="">{after ?? said}</span>
      {/* Over the whole page, its header included: a screen before the map stands in a layer of its own, under the header. */}
      {phase.kind === "IDLE" || phase.kind === "OPENING" || isBehind ? null : createPortal(
        <DeleteDialog runId={runId} phase={phase} acknowledged={acknowledged} onAcknowledge={setAcknowledged}
          working={isDig ? false : working} publishWaits={isDig ? false : publishWaits} withDigs={isDig ? false : withDigs} isDig={isDig} client={client}
          catalog={catalog} publicCatalog={publicCatalog} returnFocusRef={returnTo} onClose={close} onNotTheirs={notTheirs}
          onPress={() => setPhase({ kind: "CONFIRM" })} onConfirmed={(result) => void confirmed(result)} />,
        document.body
      )}
    </div>
  );
}

/** The one dialog of the Delete: the warning with its acknowledgement, the security check, the wait, and a refusal with Close. */
function DeleteDialog({ runId, phase, acknowledged, onAcknowledge, working, publishWaits, withDigs, isDig, client, catalog, publicCatalog,
  returnFocusRef, onClose, onNotTheirs, onPress, onConfirmed }: Readonly<{
  runId: string; phase: Exclude<Phase, { kind: "IDLE" | "OPENING" }>; acknowledged: boolean; onAcknowledge: (value: boolean) => void;
  working: boolean; publishWaits: boolean; withDigs: boolean; isDig: boolean; client: Client; catalog: MessageCatalog; publicCatalog: MessageCatalog;
  returnFocusRef: RefObject<HTMLElement | null>;
  onClose: () => void; onNotTheirs: () => void; onPress: () => void; onConfirmed: (result: ConfirmedSecurityAction) => void;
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
        {warning && working ? <div data-delete-private-still-worked=""><Note kind="ask">{t(catalog, "v4.deletePrivate.stillWorked")}</Note></div> : null}
        {warning && publishWaits ? <div data-delete-private-publish-waits=""><Note kind="ask">{t(catalog, "v4.deletePrivate.publishWaitsToo")}</Note></div> : null}
        {warning ? (
          <AgreeBox checked={acknowledged} input={
            <input className="sr" type="checkbox" checked={acknowledged} disabled={phase.kind === "CONFIRM"}
              onChange={(event) => onAcknowledge(event.target.checked)} data-delete-private-ack="" />
          }>{words.acknowledgement}</AgreeBox>
        ) : null}
        {phase.kind === "WARN" ? (
          <div className="row end g8">
            <button ref={cancel} type="button" className="btn out" onClick={onClose} data-delete-private-cancel="">
              {t(publicCatalog, "public.publication.cancel")}</button>
            <button type="button" className="btn danger" disabled={!acknowledged} onClick={onPress} data-delete-private-press="">
              {words.press}</button>
          </div>
        ) : null}
        {phase.kind === "CONFIRM" ? (
          <div className="stack g12" tabIndex={-1} data-delete-private-confirm="" aria-label={t(authCatalog, "auth.security.title")}>
            <p className="b">{t(authCatalog, "auth.security.title")}</p>
            {/* The security check says its own errors (a wrong code, too many tries) and is tried again in place, a sign-in that ended is
                asked for over it; only Cancel or a confirmation ends this step. */}
            <SignedInSecurityConfirmation purpose="CONFIRM" ranOut={phase.ranOut === true} v4Catalog={catalog} destructive catalog={authCatalog} client={client}
              authorization={{ action: "DELETE_PRIVATE_DEBATE", target_run_id: runId }} disabled={!acknowledged}
              onConfirmed={onConfirmed} onCancel={onClose} onNotTheirs={onNotTheirs} />
          </div>
        ) : null}
        {phase.kind === "WORKING" ? (
          <p className="sm t2 row g8" data-delete-private-working={phase.trouble ?? ""}><State kind="run">{workingLine(phase.trouble, catalog)}</State></p>
        ) : null}
        {phase.kind === "WORKING" && phase.trouble !== null ? (
          <div className="row end g8">
            <button type="button" className="btn out" onClick={onClose} data-delete-private-close="">{t(catalog, "v4.deletePrivate.close")}</button>
          </div>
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
