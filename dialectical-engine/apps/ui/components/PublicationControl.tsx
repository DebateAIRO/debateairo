"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type FormEvent, type JSX, type ReactNode } from "react";
import { contractClient } from "@/lib/contractClient";
import { ContractHttpError } from "@debateai/contract";
import type { ContractClient, PublicationPartKind, PublicationRefusalStatement, PublicationReviewState } from "@debateai/contract";
import {SecurityConfirmation,type SecurityConfirmationClient} from '@/components/auth/SecurityConfirmation';
import {useSelectedAuthCatalog} from '@/components/AuthShell';
import {useChromeI18n} from '@/lib/i18n/I18nProvider';
import type {ConfirmedSecurityAction} from '@/lib/securityConfirmation';
import publicEnglish from "@/messages/en/public.json";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { AgreeBox, PublicationReviewPanel, TwoStep, splitAtDash, splitFirstSentence, warningParts } from "@/components/PublicationReviewPanel";
import { useDialogSurface } from "@/components/dialogSurface";
import { publishDebate } from "@/lib/publication/publishDebate";
import { Facts, Note, State, Tile, cx, type IconName, type TileKind } from "@/components/ui/kit";

type Visibility = Readonly<{
  state: "PRIVATE" | "PUBLISHED";
  public_ref: string | null;
  /** Security review F2: a dig, which is never published (the owner's decision); absent from an API before it. */
  dig?: boolean | undefined;
}>;

export type PrivateDeletionStatus="PENDING"|"CLEANED";
type PublicationControlClient=Pick<ContractClient,
  "readRunVisibility"|"readPublicationReview"|"requestPublicationReview"|"publishRun"|"deletePrivateDebate"
> & SecurityConfirmationClient;

/** "Private — only your account can read this debate." as the design draws it: a bold "Private:" and the rest. */
function StatusLine({ text }: { text: string }): JSX.Element {
  const parts = splitAtDash(text);
  return parts === null ? <p>{text}</p> : <p><span className="b">{parts[0]}:</span> {parts[1]}</p>;
}

/** The delete form as the design's dialog (ClassicDelete): calm, with a red mark, over a dim. Escape is its Cancel, and
 *  focus goes back to "Delete private debate…" when it closes. */
function DeleteDialog({ titleId, onClose, children }: { titleId: string; onClose: () => void; children: ReactNode }): JSX.Element {
  const dialog = useDialogSurface<HTMLDivElement>(onClose);
  return (
    <div className="scrim cl-delScrim">
      <div ref={dialog} tabIndex={-1} className="dlg cl-delDlg" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        {children}
      </div>
    </div>
  );
}

/**
 * The Visibility card (design build/app/screens/15-classic.js, `vis`): publishing on the left, deleting apart on the
 * right. At rest it is a plain panel; while a publishing matter is open (the form, the ask for approval, the review, a
 * refusal) it is what the person is dealing with, so it takes the crest and the two lights. It closes the page as a
 * normal section: it is no longer pinned to the window's foot.
 */
/**
 * The Delete's plain endings for a refusal the server states before anything is deleted (migration 0248): a dig that cannot be
 * deleted here, and a check of that rule that could not be read just now. Sentences in the reader's language, from the page's server.
 */
export type DeleteEndings = Readonly<{ notDeletable: string; notChecked: string }>;

export function PublicationControl({ runId,onPrivateDeletion,onRemovedByCheck,client=contractClient,catalog=publicEnglish,freePlanNotice=null,deleteEndings }: {
  readonly runId:string;
  readonly onPrivateDeletion?:(status:PrivateDeletionStatus)=>void;
  readonly onRemovedByCheck?:()=>void;
  readonly client?:PublicationControlClient;
  readonly catalog?:MessageCatalog;
  /**
   * The Free-plan line ("On the Free plan your question and its debate are public. Don't include personal details.",
   * `newDebate.freePublicNotice` in the reader's language), for a page that knows the owner is on the Free plan. A
   * published debate shows it under "Open the public version" (design ClassicVisPublic); null shows nothing.
   */
  readonly freePlanNotice?:string|null;
  /** The Delete's plain endings for the server's two refusals of migration 0248; absent: the older sentence, as before. */
  readonly deleteEndings?:DeleteEndings|undefined;
}) {
  const [visibility, setVisibility] = useState<Visibility | null>(null);
  const [review, setReview] = useState<PublicationReviewState | null | undefined>(undefined);
  const [action, setAction] = useState<"PUBLISH" | null>(null);
  const {locale}=useChromeI18n(),authCatalog=useSelectedAuthCatalog(locale),[confirming,setConfirming]=useState<"publication"|"delete"|null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  // The card's one-line answer and what it is: an error is red, a request to act orange, the rest blue.
  const [message, setMessage] = useState<Readonly<{ kind: "bad" | "ask" | "tell"; text: string }> | null>(null);
  const [statement, setStatement] = useState<PublicationRefusalStatement | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const [deleteAcknowledged, setDeleteAcknowledged] = useState(false);
  const [deletePending, setDeletePending] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const cardRef = useRef<HTMLElement>(null);
  // Every control here swaps itself out (Publish… → its form → the public status, Delete… → its dialog, the security
  // check's Cancel): after the swap, focus moves to what `focusNext` names, else to the card's heading (the dialog's
  // title while the delete dialog is open) — never to <body>.
  const heading = useRef<HTMLHeadingElement>(null);
  const dialogHeading = useRef<HTMLHeadingElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const acknowledge = useRef<HTMLInputElement>(null);
  const deleteToggle = useRef<HTMLButtonElement>(null);
  const deleteAcknowledge = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const focusNext = useRef<(() => HTMLElement | null) | null>(null);
  const dialogTitleId = useId();
  // The heading turns into a focus target (tabIndex -1) only once focus has to land on it, as AuthShell's
  // focusTitle does, so the card's first render stays as it was.
  const [headingFocus, setHeadingFocus] = useState(0);
  useEffect(() => {
    const pick = focusNext.current;
    if (!pick || busy) return;
    focusNext.current = null;
    const target = pick();
    if (target && target !== document.body && target.isConnected && !target.matches(":disabled")) target.focus();
    else setHeadingFocus((count) => count + 1);
  });
  useEffect(() => {
    if (headingFocus) (deleteOpen ? dialogHeading : heading).current?.focus();
  // Only a new request for the heading moves focus; the dialog opening or closing does not.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [headingFocus]);
  function say(text: string, kind: "bad" | "ask" | "tell"): void {
    setMessage({ kind, text });
  }
  function rememberOpener(): void {
    const focused = document.activeElement;
    opener.current = focused instanceof HTMLElement ? focused : null;
  }
  // Keyboard audit 2026-11-12: the security check opens under the form, past its buttons. Focus goes to the check
  // itself (a named region) when it opens, so it is read out and in view, and the next Tab is its first method.
  const securityCheck = (): HTMLElement | null => cardRef.current?.querySelector<HTMLElement>(".authSecurityConfirmation") ?? null;

  useEffect(() => {
    let active = true;
    void client.readRunVisibility(runId)
      .then((next) => { if (active) setVisibility(next); })
      .catch(() => { if (active) setMessage({ kind: "bad", text: t(catalog, "public.publication.statusUnavailable") }); });
    return () => { active = false; };
  }, [catalog,client,runId]);

  useEffect(() => {
    let active = true;
    setReview(undefined);
    void client.readPublicationReview(runId)
      .then((next) => { if (active) setReview(next); })
      .catch(() => { if (active) setReview(null); });
    return () => { active = false; };
  }, [client, runId]);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (action === null || !acknowledged || busy) return;
    rememberOpener();
    setConfirming('publication');
    focusNext.current = securityCheck;
  }
  async function publishConfirmed(result:ConfirmedSecurityAction):Promise<void> {
    if(action===null||!acknowledged)return;
    setBusy(true);setMessage(null);setStatement(null);
    try {
      // The press itself and what its answer means are shared with the owner's own debate page (lib/publication/publishDebate.ts).
      const outcome = await publishDebate(client, runId, result.step_up_grant.token);
      if (outcome.kind === "PUBLISHED") {
        setVisibility(outcome.visibility);
        setAction(null);
        setConfirming(null);
        setAcknowledged(false);
        focusNext.current = () => toggle.current;
        say(t(catalog, "public.publication.publishedSuccess"), "tell");
        return;
      }
      if (outcome.kind === "WAITING") {
        // A check could not run: nothing is public yet, and the debate goes public by itself when its checks pass.
        setAction(null);
        setConfirming(null);
        setAcknowledged(false);
        focusNext.current = () => null;
        say(t(catalog, "public.publication.waiting"), "tell");
        return;
      }
      // Keyboard audit 2026-11-12: the refusal shows at the top of the card, while the check below has emptied itself:
      // focus goes to the card's heading, the answer just under it (the removed-by-check notice takes focus itself).
      if (outcome.kind !== "REMOVED") focusNext.current = () => null;
      if (outcome.kind === "REMOVED") {
        onRemovedByCheck?.();
      } else if (outcome.kind === "APPROVAL_REQUIRED") {
        say(t(catalog, "public.publication.approvalRequired"), "ask");
      } else if (outcome.kind === "REFUSED") {
        setStatement(outcome.statement);
      } else if (outcome.kind === "ALREADY_PUBLIC") {
        setVisibility(await client.readRunVisibility(runId));
        setAction(null);
        setConfirming(null);
        setAcknowledged(false);
      } else if (outcome.kind === "CHECK_UNAVAILABLE") {
        say(t(catalog, "public.publication.contentCheck.unavailable"), "bad");
      } else if (outcome.kind === "UNKNOWN" || outcome.kind === "PUBLISHING_UNAVAILABLE") {
        // A 5xx, no answer, an unreadable answer or a step-up without a grant: the server did not refuse the
        // credentials, and whether the change happened is unknown — never the wrong-password sentence (sd-N4).
        say(t(catalog, "public.publication.statusUnavailable"), "bad");
      } else {
        say(t(catalog, "public.publication.changeUnauthorized"), "bad");
      }
    } finally {
      setBusy(false);
    }
  }

  async function deletePrivate(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!deleteAcknowledged || busy || visibility?.state !== "PRIVATE") return;
    rememberOpener();
    setConfirming('delete');
    focusNext.current = securityCheck;
  }
  async function deleteConfirmed(result:ConfirmedSecurityAction):Promise<void> {
    if(!deleteAcknowledged||visibility?.state!=='PRIVATE')return;
    setBusy(true);setMessage(null);setStatement(null);
    try {
      const grant=result.step_up_grant;
      const { status } = await client.deletePrivateDebate(runId, grant.token);
      setConfirming(null);
      setDeleteAcknowledged(false);
      setDeleteOpen(false);
      // Deleted: the tombstone's heading; pending: the disabled "Deletion pending" falls back to the card's heading.
      focusNext.current = () => deleteToggle.current;
      setDeleted(status === "CLEANED");
      setDeletePending(status === "PENDING");
      onPrivateDeletion?.(status);
      say(status === "CLEANED"
        ? t(catalog, "public.publication.deletedCleaned")
        : t(catalog, "public.publication.deletionPending"), "tell");
    } catch (failure) {
      focusNext.current = () => null; // the dialog's title, its refusal line just under it
      if (failure instanceof ContractHttpError && failure.serverCode === "DEBATE_MUST_BE_PRIVATE") {
        say(t(catalog, "public.publication.mustBePrivate"), "tell");
      } else if (failure instanceof ContractHttpError && failure.serverCode === "LEGACY_CONTENT_RETAINED") {
        say(t(catalog, "public.publication.legacyRetained"), "bad");
      } else if (failure instanceof ContractHttpError && failure.serverCode === "DIG_NOT_DELETABLE" && deleteEndings !== undefined) {
        // A dig goes with its debate; the server refused it before anything was deleted.
        say(deleteEndings.notDeletable, "bad");
      } else if (failure instanceof ContractHttpError && failure.serverCode === "DELETE_NOT_CHECKED" && deleteEndings !== undefined) {
        say(deleteEndings.notChecked, "bad");
      } else {
        say(t(catalog, "public.publication.deletionUnauthorized"), "bad");
      }
    } finally {
      setBusy(false);
    }
  }

  function proofFailure(failure:unknown) {
    if(confirming==='delete')say(t(catalog, "public.publication.deletionUnauthorized"), "bad");
    else if(failure instanceof ContractHttpError&&failure.status>=400&&failure.status<500)say(t(catalog, "public.publication.changeUnauthorized"), "bad");
    else say(t(catalog, "public.publication.statusUnavailable"), "bad");
  }
  function closeDelete(): void {
    if (busy) return;
    setDeleteOpen(false);
    setConfirming(null);
    setMessage(null);
    focusNext.current = () => deleteToggle.current;
  }
  const pendingReview = review?.flagged === true && review.state !== "APPROVED" ? review : null;
  // Security review F2: a dig is never published, so it is offered neither Publish… nor the review a flagged debate asks for before it; the
  // server refuses one anyway (409 DIG_NOT_PUBLISHABLE). A dig is part of its debate, so this page offers no Delete for it either: it goes
  // with its debate. The server deletes a dig alone only when the check kept it private or its debate is certainly gone, and nothing was
  // dug from it (migration 0248); such a dig is deleted from its own page, and every other dig is refused (409 DIG_NOT_DELETABLE).
  const publishable = visibility !== null && visibility.dig !== true;
  // A publishing matter is open: the card is what the screen is about, so it takes the crest and the two lights.
  const live = publishable && visibility.state === "PRIVATE" && (action !== null || statement !== null || pendingReview !== null);

  if (deleted) {
    return (
      <section className="panel lg cl-vis" aria-label={t(catalog, "public.publication.deletedAria")}>
        <div className="row g16 nowrap top">
          <Tile icon="trash" kind="done" />
          <div className="stack g4 grow">
            <h2 className="h-sec" ref={heading} tabIndex={headingFocus ? -1 : undefined}>{t(catalog, "public.publication.privateDeletedHeading")}</h2>
            <p className="t2" role="status">{t(catalog, "public.publication.tombstone")}</p>
          </div>
        </div>
      </section>
    );
  }

  // The card's answer to the last action. It is the card's first content after its head, before every control; while
  // the delete dialog is open it is the dialog's, as everything outside the dialog is hidden then.
  const answer = statement !== null
    ? <PublicationStatement statement={statement} catalog={catalog}/>
    : message !== null && visibility !== null
      ? <Note kind={message.kind} role="status">{message.text}</Note>
      : null;

  const head: Readonly<{ icon: IconName; kind: TileKind; line: ReactNode }> = visibility === null
    ? { icon: "eye", kind: "", line: message !== null
      ? <p className="t2" role="status">{message.text}</p>
      : <State kind="run">{t(catalog, "public.publication.checking")}</State> }
    : visibility.state === "PRIVATE"
      ? { icon: "lock", kind: "tell", line: <StatusLine text={t(catalog, "public.publication.privateStatus")} /> }
      : { icon: "globe", kind: "done", line: <StatusLine text={t(catalog, "public.publication.publishedStatus")} /> };

  const warning = t(catalog, "public.publication.publishWarning");
  const warningFacts = warningParts(warning);
  const freePlan = freePlanNotice === null ? null : splitFirstSentence(freePlanNotice);

  const publishForm = (
    <form className="stack g16" noValidate onSubmit={(event) => void submit(event)}>
      {/* The warning, a sentence a fact: who can read it (blue), that it is for good (red, it cannot be undone), what
          erasing the account does (blue). The source keeps t(catalog, "public.publication.publishWarning"). */}
      <Facts items={warningFacts === null
        ? [{ icon: "warn", kind: "bad", text: <span className="b">{warning}</span> }]
        : [
          { icon: "globe", text: warningFacts[0] },
          { icon: "warn", kind: "bad", text: <span className="b">{warningFacts[1]}</span> },
          { icon: "user", text: warningFacts[2] }
        ]} />
      <AgreeBox checked={acknowledged} input={
        <input
          ref={acknowledge}
          className="sr"
          type="checkbox"
          checked={acknowledged}
          onChange={(event) => setAcknowledged(event.target.checked)}
          required aria-invalid="false"
        />
      }>{t(catalog, "public.publication.acknowledgePublish")}</AgreeBox>
      {/* While the security check is open its own buttons act; these stay in place, out of sight, for when it closes. */}
      <div className={cx("row g8", confirming === "publication" && "gone")}>
        <button className="btn" disabled={!acknowledged || busy}>
          {busy
            ? t(catalog, "public.publication.checkingDebate")
            : t(catalog, "public.publication.publishPublicly")}
        </button>
        <button type="button" className="btn out" disabled={busy} onClick={() => { setStatement(null); setAction(null); setConfirming(null); focusNext.current = () => toggle.current; }}>{t(catalog, "public.publication.cancel")}</button>
      </div>
      {busy && confirming === "publication" ? <State kind="run">{t(catalog, "public.publication.checkingDebate")}</State> : null}
    </form>
  );

  const main = !publishable ? null : visibility.state === "PUBLISHED" ? (
    <>
      {visibility.public_ref !== null ? (
        <Link className="btn out" href={`/public/debate/${visibility.public_ref}`}>{t(catalog, "public.publication.openPublicVersion")}</Link>
      ) : null}
      {freePlan !== null ? <Note kind="tell" title={freePlan[0]}>{freePlan[2] === "" ? undefined : freePlan[2]}</Note> : null}
    </>
  ) : pendingReview !== null ? (
    <PublicationReviewPanel runId={runId} state={pendingReview} client={client} catalog={catalog} onAsked={() => setReview((current) => current === null || current === undefined ? current : { ...current, state: "UNDER_REVIEW", may_ask: false, asks_used: current.asks_used === 0 ? 1 : 2 })} />
  ) : review === undefined ? null : action === null ? (
    <>
      <p className="t2 read">{warning}</p>
      <button
        ref={toggle}
        type="button"
        className="btn"
        onClick={() => {
          setStatement(null);
          setDeleteOpen(false);
          setConfirming(null);
          setAction("PUBLISH");
          focusNext.current = () => acknowledge.current;
        }}
      >
        {t(catalog, "public.publication.publishEllipsis")}
      </button>
    </>
  ) : (
    <>
      {publishForm}
      {confirming==='publication'&&action?<><hr className="hr" /><TwoStep title={t(authCatalog, "auth.security.title")}><SecurityConfirmation catalog={authCatalog} client={client} authorization={{action,target_run_id:runId}} disabled={!acknowledged} onError={proofFailure} onConfirmed={publishConfirmed} onCancel={()=>{focusNext.current=()=>opener.current;setConfirming(null);}}/></TwoStep></>:null}
    </>
  );

  const deleteDialog = deleteOpen ? (
    <DeleteDialog titleId={dialogTitleId} onClose={closeDelete}>
      <div className="stack g16">
        <div className="row g16 nowrap">
          <Tile icon="trash" kind="bad" size="lg" />
          <h2 className="h-sec grow" id={dialogTitleId} ref={dialogHeading} tabIndex={-1}>{t(catalog, "public.publication.deleteHeading")}</h2>
        </div>
        {answer}
        <p className="sm t2">{t(catalog, "public.publication.deleteExplanation")}</p>
        <form className="stack g16" noValidate onSubmit={(event) => void deletePrivate(event)}>
          <AgreeBox checked={deleteAcknowledged} input={
            <input
              ref={deleteAcknowledge}
              className="sr"
              type="checkbox"
              checked={deleteAcknowledged}
              onChange={(event) => setDeleteAcknowledged(event.target.checked)}
              required aria-invalid="false"
            />
          }>{t(catalog, "public.publication.deleteAcknowledgement")}</AgreeBox>
          <div className={cx("row end g8", confirming === "delete" && "gone")}>
            <button type="button" className="btn out" disabled={busy} onClick={closeDelete}>
              {t(catalog, "public.publication.cancel")}
            </button>
            <button className="btn danger" disabled={busy || !deleteAcknowledged}>
              {busy
                ? t(catalog, "public.publication.authorizing")
                : t(catalog, "public.publication.permanentlyDelete")}
            </button>
          </div>
          {busy && confirming === "delete" ? <State kind="run">{t(catalog, "public.publication.authorizing")}</State> : null}
        </form>
        {confirming==='delete'?<><hr className="hr" /><TwoStep title={t(authCatalog, "auth.security.title")}><SecurityConfirmation look="radios" destructive catalog={authCatalog} client={client} authorization={{action:'DELETE_PRIVATE_DEBATE',target_run_id:runId}} disabled={!deleteAcknowledged} onError={proofFailure} onConfirmed={deleteConfirmed} onCancel={()=>{focusNext.current=()=>opener.current;setConfirming(null);}}/></TwoStep></>:null}
      </div>
    </DeleteDialog>
  ) : null;

  const aside = visibility?.state === "PRIVATE" && visibility.dig !== true ? (
    <div className="cl-del stack g12">
      <div className="row g12 nowrap"><Tile icon="trash" kind="bad" size="sm" /><h3 className="b">{t(catalog, "public.publication.deleteHeading")}</h3></div>
      <p className="sm t2">{t(catalog, "public.publication.deleteExplanation")}</p>
      <button
        ref={deleteToggle}
        type="button"
        className="btn danger sm"
        disabled={busy || deletePending}
        onClick={() => { setStatement(null); setMessage(null); setAction(null); setConfirming(null); setDeleteOpen(true); focusNext.current = () => deleteAcknowledge.current; }}
      >
        {deletePending
          ? t(catalog, "public.publication.deletionPendingShort")
          : t(catalog, "public.publication.deletePrivateEllipsis")}
      </button>
      {deleteDialog}
    </div>
  ) : visibility?.state === "PUBLISHED" ? (
    <div className="cl-del">
      <ul className="facts">
        <li className="fact"><Tile icon="trash" size="sm" /><div><p className="sm">{t(catalog, "public.publication.mustBePrivate")}</p></div></li>
      </ul>
    </div>
  ) : null;

  return (
    <section ref={cardRef} className={cx("panel lg cl-vis publicationControl", live && "lit crest")} data-support-primary-control aria-label={t(catalog, "public.publication.controlsAria")}>
      <div className="stack g16">
        <div className="row g16 nowrap">
          <Tile icon={head.icon} kind={head.kind} />
          <div className="stack g4 grow">
            <h2 className="h-sec" ref={heading} tabIndex={headingFocus ? -1 : undefined}>{t(catalog, "public.publication.visibility")}</h2>
            {head.line}
          </div>
        </div>
        {deleteOpen ? null : answer}
        {main}
      </div>
      {aside}
    </section>
  );
}

/** Shared server refusal statement for ordinary and provider-resumed publication. Every sentence stays, in its order:
 *  what was decided (a fact), where and on what ground (the record, ruled off), who decided and what stays unchanged
 *  (facts), and how to challenge it (plain text). */
export function PublicationStatement({statement,catalog}:{statement:PublicationRefusalStatement;catalog:MessageCatalog}) {
  const partLabels: Record<PublicationPartKind, string> = {
    QUESTION: t(catalog, "public.publication.contentCheck.part.question"),
    SUMMARY: t(catalog, "public.publication.contentCheck.part.summary"),
    ARGUMENTS: t(catalog, "public.publication.contentCheck.part.arguments"),
    REVIEWS: t(catalog, "public.publication.contentCheck.part.reviews"),
    STORY: t(catalog, "public.publication.contentCheck.part.story")
  };
  // The Terms line names section 7's rule on violence and hatred; a refusal on the personal-data ground was not made under it, so
  // that line is left out there, and the statement keeps the lines that are true for every refusal.
  const contentRuleGround = statement.ground !== "PERSONAL_DATA";
  // A statement without personal details keeps its one list of parts. With them, the parts the personal-details rule refused or
  // doubted are named apart, with that rule, and the other parts under the content rules. The record says only where the
  // personal-details rule applied, not whether the content rules applied to the same parts too, so when no other part is left
  // (and the ground is not the personal-data one) the content rules' line says "some of the parts above". A BLOCK can hold a
  // doubt, so a BLOCK's lines say "refused, or could not confirm"; an UNSURE's lines say "could not confirm" alone.
  const personal = statement.personal_details?.parts ?? [];
  const otherParts = statement.parts.filter((part) => !personal.includes(part));
  /** Whether the other parts are named under the content rules (the personal-data ground leaves none, as the contract has it). */
  const apart = personal.length > 0 && contentRuleGround;
  const block = statement.outcome === "BLOCK";

  return (
        <div className="stack g16" role="status">
          <div className="stack g12">
            <h3 className="b">{t(catalog, "public.publication.contentCheck.refusedHeading")}</h3>
            <Facts items={[{ icon: "search", text: block
              ? t(catalog, "public.publication.contentCheck.refusedWhatBlock")
              : t(catalog, "public.publication.contentCheck.refusedWhatUnsure") }]} />
          </div>
          <div className="cl-rec stack g8">
            {personal.length === 0 ? null : (
              <>
                <p className="t2" data-publication-personal={statement.outcome}>{block
                  ? t(catalog, "public.publication.contentCheck.personalPartsBlock")
                  : t(catalog, "public.publication.contentCheck.personalPartsUnsure")}</p>
                <ul className="cl-parts" data-publication-parts="personal">{personal.map((part) => <li key={part}>{partLabels[part]}</li>)}</ul>
              </>
            )}
            {otherParts.length > 0 ? (
              <>
                <p className="t2" data-publication-content={apart ? statement.outcome : ""}>{!apart
                  ? t(catalog, "public.publication.contentCheck.partsIntro")
                  : block
                    ? t(catalog, "public.publication.contentCheck.contentPartsBlock")
                    : t(catalog, "public.publication.contentCheck.contentPartsUnsure")}</p>
                <ul className="cl-parts" data-publication-parts="other">{otherParts.map((part) => <li key={part}>{partLabels[part]}</li>)}</ul>
              </>
            ) : contentRuleGround ? (
              <p data-publication-content-some={statement.outcome}>{block
                ? t(catalog, "public.publication.contentCheck.contentSomeBlock")
                : t(catalog, "public.publication.contentCheck.contentSomeUnsure")}</p>
            ) : null}
            {contentRuleGround ? <p>{t(catalog, "public.publication.contentCheck.groundTerms")}</p> : null}
            {statement.ground === "TERMS_AND_POSSIBLY_ILLEGAL"
              ? <p>{t(catalog, "public.publication.contentCheck.groundIllegal")}</p> : null}
            {personal.length === 0 ? null : <p data-publication-ground-personal="">{t(catalog, "public.publication.contentCheck.groundPersonal")}</p>}
          </div>
          <Facts items={[
            { icon: "user", text: t(catalog, "public.publication.contentCheck.automated") },
            { icon: "lock", text: t(catalog, "public.publication.contentCheck.stillPrivate") }
          ]} />
          <p className="t2 read">{t(catalog, "public.publication.contentCheck.appeal")}</p>
        </div>
  );
}
