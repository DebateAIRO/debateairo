"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { CleanedVersionShown, ContractClient, PublicationPartKind, PublicationRefusalStatement, PublicationReviewState, PublishRequestState, PublishWait, RunVisibility } from "@debateai/contract";
import { useHoldCodesCard } from "@/components/auth/useHoldCodesCard";
import { contractClient } from "@/lib/contractClient";
import { askSignInAgain, throughSignIn } from "@/lib/signInAgain";
import { useSignInTrip } from "@/lib/useSignInTrip";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { formatDate, t, type MessageCatalog } from "@/lib/i18n/translate";
import type { PublishFailure, PublishVisibility } from "@/lib/publication/publishDebate";
import {
  endedBesideTheVersion, endedRequestWords, isOpenRequest, openRequestWords, pressMakePublic, readRequest, useRequestLooks
} from "@/lib/publication/publishRequest";
import { safeReturnPath } from "@/lib/returnPath";
import { confirmationRanOut, signInHasEnded } from "@/lib/signInEnded";
import type { ConfirmedSecurityAction } from "@/lib/securityConfirmation";
import { useSelectedAuthCatalog } from "@/components/AuthShell";
import type { SecurityConfirmationClient } from "@/components/auth/SecurityConfirmation";
import { SignedInSecurityConfirmation } from "@/components/auth/SignedInSecurityConfirmation";
import { readyVersionOf, V4CleanedVersion, type ReadyVersion } from "@/components/v4/V4CleanedVersion";
import { V4TeamApproval } from "@/components/v4/V4TeamApproval";
import { readTillAnswered } from "@/lib/v4/readTillAnswered";
import { useHideOutside } from "@/components/dialogSurface";
import { useModalSurface } from "@/components/consent/modalSemantics";
import { PublicationReviewPanel } from "@/components/PublicationReviewPanel";
import { Facts, Note, State, Tile } from "@/components/ui/kit";
import publicEnglish from "@/messages/en/public.json";

/*
 * "Make public" on the owner's own debate page, beside the quiet "Private" mark under the answer: the place the "Public" mark takes once the
 * debate is public. The server says where it is offered (the visibility read's `may_publish`: the owner's own finished private debate that
 * is not a dig and did not run on Free); the page guesses nothing. The press is the publish route as it is (lib/publication/publishDebate.ts,
 * shared with the older debate page), and everything after it happens in one dialog over the page, so the page never grows: first the
 * warning (Cancel holds focus, Escape closes it, nothing is sent before its own "Make public"), then the security check, then the press.
 *
 * The site keeps the press and finishes it by itself (migration 0296): the dialog closes, and the mark says where it stands, whenever the
 * page is opened, with "Stop waiting" while it is open (lib/publication/publishRequest.ts). How it ended without publishing is said under
 * the mark, with the check's reasons behind "Why it was not published", and "Make public" is offered again. Nobody is asked to reload: an
 * answer that never came is looked into, and the press sent again when the site has none. A wait kept by the release before (0237, the
 * visibility read's `publish_wait`) is shown in its own words until it is over.
 *
 * When the check refuses the debate's own copy, the site has a version prepared without what it refused (migration 0301): the mark says that it
 * is being prepared, then that it waits for the person's answer, and the version opens in the same dialog. "Publish this version" is their
 * yes to it, and goes on to the same warning and security check as any other press; "Keep it private" ends it. While there is one, "Make
 * public" is not offered beside it, so nobody presses for the copy that was refused. For as long as there is one, or one is prepared, the
 * mark with all of that stands at the top of the page, under the byline (`versionPlace`), and so does the line that none could be made;
 * the mark with "Make public" stands under the answer.
 *
 * What is said about the debate is only what is known: before the warning opens, and after an answer that kept nothing, the visibility is
 * read again; a debate that is public by then is shown public, and "still private" is said only when that read says so.
 *
 * A private debate that has no press of its own (one that ran on Free, which goes public by itself) shows in this place only what stopped
 * it: the end-of-debate check's mark, with "Ask for approval" (V4TeamApproval).
 *
 * A sign-in that ended is asked for over the page (lib/signInAgain.ts) and the press goes on after it. A confirmation belongs to
 * the sign-in it was given in and is good for five minutes, so after a new sign-in, or once it ran out, only the security check is asked again.
 */

type Client = Pick<ContractClient, "publishRun" | "readRunVisibility" | "readPublicationReview" | "requestPublicationReview" | "readAccountEmail"
  | "cancelPublishWait" | "readPublishRequest" | "readCleanedVersion" | "answerCleanedVersion"> & SecurityConfirmationClient;

/** Why the page now shows the debate as public: this press published it, or it already was when the warning was asked for. */
export type MadePublicBecause = "PUBLISHED" | "ALREADY";

type Answer =
  | Readonly<{ kind: "REFUSED"; statement: PublicationRefusalStatement }>
  | Readonly<{ kind: "APPROVAL" }>
  | Readonly<{ kind: "FAILURE"; failure: Exclude<PublishFailure, Readonly<{ kind: "REFUSED" | "APPROVAL_REQUIRED" | "REMOVED" | "CONFIRMATION_EXPIRED" | "PUBLISHING_UNAVAILABLE" | "VERSION_CHANGED" }>> }>;
/** An answer that is not a publish, with what a read made after it says: still private (true), or not known (null). */
type Result = Readonly<{ answer: Answer; privateNow: boolean | null }>;

type Phase =
  | Readonly<{ kind: "IDLE" }>
  | Readonly<{ kind: "OPENING" }>
  /** The version that can go public, for the person's answer. */
  | Readonly<{ kind: "VERSION"; sending?: boolean; failed?: boolean }>
  | Readonly<{ kind: "WARN" }>
  /** `ranOut`: asked once more, because the confirmation given before was over its five minutes. */
  | Readonly<{ kind: "CONFIRM"; ranOut?: boolean }>
  | Readonly<{ kind: "CHECKING" }>
  /** `fromWait`: the answer of a kept press, opened from its line; closing it goes back to the mark as it was. */
  | Readonly<{ kind: "RESULT"; result: Result; fromWait?: boolean }>
  /** The answer's dialog was closed: what it said still decides whether "Make public" is offered again. */
  | Readonly<{ kind: "DONE"; result: Result }>;

const PARTS: readonly PublicationPartKind[] = ["QUESTION", "SUMMARY", "ARGUMENTS", "REVIEWS", "STORY"];

function partNames(parts: readonly PublicationPartKind[], catalog: MessageCatalog): string {
  return PARTS.filter((part) => parts.includes(part)).map((part) => t(catalog, `v4.makePublic.part.${part}`)).join("; ");
}

/** The line a read made after the answer allows: still private, or nothing. */
function PrivateNow({ privateNow, catalog }: Readonly<{ privateNow: boolean | null; catalog: MessageCatalog }>) {
  return privateNow === true ? <p className="sm t2" data-private-now="PRIVATE">{t(catalog, "v4.makePublic.stillPrivate")}</p> : null;
}

const line = (key: string, text: string): ReactNode => <span data-refusal-line={key}>{text}</span>;

/**
 * What the publication check decided (its statement of reasons), claiming no more than the statement holds. The statement has one outcome
 * for all its answers (a refusal outweighs a doubt), the parts any answer refused or doubted, and the parts the personal-details rule
 * refused or doubted; the ground is the personal-data one only when no other part was refused or doubted. So: one sentence for the
 * outcome; the personal-details parts; the parts that can only have been refused or doubted under the content rules (and, when every
 * such part was also a personal-details part, that some of them were); the grounds; that it was automated; the appeal.
 * When the outcome is a doubt, nothing was refused, and each sentence says "could not confirm" alone.
 */
export function V4PublishRefusal({ statement, privateNow, catalog }: Readonly<{
  statement: PublicationRefusalStatement; privateNow: boolean | null; catalog: MessageCatalog;
}>) {
  const outcome = statement.outcome;
  const personal = statement.personal_details?.parts ?? [];
  const content = statement.ground === "PERSONAL_DATA" ? null : statement.parts.filter((part) => !personal.includes(part));
  const facts: { key: string; icon: "search" | "user" | "doc"; text: ReactNode }[] = [
    { key: "outcome", icon: "search", text: line("outcome", t(catalog, `v4.makePublic.refused.outcome.${outcome}`)) }
  ];
  if (personal.length > 0) {
    facts.push({ key: "personal", icon: "user", text: line("personal", t(catalog, `v4.makePublic.refused.personal.${outcome}`, { parts: partNames(personal, catalog) })) });
  }
  if (content !== null && content.length > 0) {
    facts.push({ key: "content", icon: "doc", text: line("content", t(catalog, `v4.makePublic.refused.content.${outcome}`, { parts: partNames(content, catalog) })) });
  } else if (content !== null) {
    facts.push({ key: "contentSome", icon: "doc", text: line("contentSome", t(catalog, `v4.makePublic.refused.contentSome.${outcome}`)) });
  }
  return (
    <div className="stack g12" data-publish-refused={outcome} data-publish-ground={statement.ground}>
      <Facts items={facts.map((fact) => ({ ...fact, kind: "bad" as const }))} />
      <div className="stack g4 sm t2">
        {content === null ? null : <p>{line("groundTerms", t(catalog, "v4.makePublic.refused.groundTerms"))}</p>}
        {statement.ground === "TERMS_AND_POSSIBLY_ILLEGAL" ? <p>{line("groundIllegal", t(catalog, "v4.makePublic.refused.groundIllegal"))}</p> : null}
        {personal.length === 0 ? null : <p>{line("groundPersonal", t(catalog, "v4.makePublic.refused.groundPersonal"))}</p>}
      </div>
      <Facts items={[{ key: "automated", icon: "user", text: line("automated", t(catalog, "v4.makePublic.refused.automated")) }]} />
      <PrivateNow privateNow={privateNow} catalog={catalog} />
      <p className="sm t2">{line("appeal", t(catalog, "v4.makePublic.refused.appeal"))}</p>
    </div>
  );
}

/** The words of an answer that is neither a publish, a refusal, approval nor removal; `lost`: the site cannot be reached, so nothing is known. */
function failureLine(failure: Extract<Answer, { kind: "FAILURE" }>["failure"], lost: boolean, catalog: MessageCatalog, locale: string): string {
  if (failure.kind === "CHECK_UNAVAILABLE") return t(catalog, "v4.makePublic.unavailable");
  if (failure.kind === "DIG") return t(catalog, "v4.makePublic.dig");
  if (failure.kind === "DELETED") return t(catalog, "v4.makePublic.deleted");
  if (failure.kind === "SIGNED_OUT") return t(catalog, "v4.publishRequest.signedOut");
  if (failure.kind === "LIMIT") {
    return failure.retryAfterMs === null ? t(catalog, "v4.makePublic.limit")
      : t(catalog, "v4.publishRequest.limit", { time: formatDate(locale, new Date(Date.now() + failure.retryAfterMs).toISOString(), { dateStyle: "medium", timeStyle: "short" }) });
  }
  return t(catalog, lost ? "v4.publishRequest.lost" : "v4.publishRequest.notAccepted");
}

/** An answer after which "Make public" is not offered again in this visit: the check decided, the team must approve, or a dig. */
function final(answer: Answer): boolean {
  return (answer.kind === "REFUSED" && answer.statement.outcome === "BLOCK") || answer.kind === "APPROVAL"
    || (answer.kind === "FAILURE" && (answer.failure.kind === "DIG" || answer.failure.kind === "DELETED"));
}

/** A debate the team must approve first: the panel to ask for approval, read when it is needed. */
function ApprovalRequired({ runId, client, catalog, publicCatalog, onAsked }: Readonly<{
  runId: string; client: Client; catalog: MessageCatalog; onAsked: () => void;
  /** The panel is the older page's, in its `public` words. */
  publicCatalog: MessageCatalog;
}>) {
  const [review, setReview] = useState<PublicationReviewState | null | undefined>(undefined);
  useEffect(() => {
    let active = true;
    void client.readPublicationReview(runId).then((state) => { if (active) setReview(state); }, () => { if (active) setReview(null); });
    return () => { active = false; };
  }, [client, runId]);
  const flagged = review !== null && review !== undefined && review.flagged;
  return (
    <div className="stack g12" data-publish-approval="">
      {/* The panel opens with the same news in its own heading; this line says it while the panel is read, or when it cannot be. */}
      {flagged ? null : <Note kind="ask">{t(catalog, "v4.makePublic.approval")}</Note>}
      {flagged ? (
        <PublicationReviewPanel runId={runId} state={review} client={client} catalog={publicCatalog}
          onAsked={() => {
            setReview((current) => current === null || current === undefined ? current
              : { ...current, state: "UNDER_REVIEW", may_ask: false, asks_used: current.asks_used === 0 ? 1 : 2 });
            onAsked();
          }} />
      ) : null}
    </div>
  );
}

function ResultBody({ result, lost, runId, client, catalog, publicCatalog, onAsked }: Readonly<{
  result: Result; lost: boolean; runId: string; client: Client; catalog: MessageCatalog; publicCatalog: MessageCatalog; onAsked: () => void;
}>) {
  const { locale } = useChromeI18n();
  const { answer, privateNow } = result;
  if (answer.kind === "REFUSED") return <V4PublishRefusal statement={answer.statement} privateNow={privateNow} catalog={catalog} />;
  if (answer.kind === "APPROVAL") {
    return (
      <div className="stack g12">
        <ApprovalRequired runId={runId} client={client} catalog={catalog} publicCatalog={publicCatalog} onAsked={onAsked} />
        <PrivateNow privateNow={privateNow} catalog={catalog} />
      </div>
    );
  }
  return (
    <div className="stack g12" data-publish-failure={answer.failure.kind}>
      <Note kind="bad">{failureLine(answer.failure, lost, catalog, locale)}{answer.failure.kind === "SIGNED_OUT" ? <>
        {" "}<a className="link" href={`/login?next=${encodeURIComponent(safeReturnPath(window.location.pathname))}`}>{t(catalog, "v4.debate.signIn")}</a></> : null}</Note>
      {/* A deleted debate stands nowhere, so no line says that it is still private. */}
      {answer.failure.kind === "DELETED" ? null : <PrivateNow privateNow={privateNow} catalog={catalog} />}
    </div>
  );
}

/** The one dialog of the press: the warning, the security check, the press on its way, the answer. */
function MakePublicDialog({ runId, phase, lost, undecided, cleans, version, penName, client, catalog, publicCatalog, onPress, onVersion, onClose, onConfirmed, onAsked, returnFocusRef }: Readonly<{
  runId: string; phase: Phase; penName: string | null; client: Client; catalog: MessageCatalog; publicCatalog: MessageCatalog;
  /** The site cannot be reached just now. */
  lost: boolean;
  /** The kept press is still open: its debate was not "not published". */
  undecided: boolean;
  /** This site prepares a version of a debate that it refuses. */
  cleans: boolean;
  /** The version the press is for; null: the debate's own copy. */
  version: ReadyVersion | null;
  onVersion: (answer: "PUBLISH_THIS_VERSION" | "KEEP_IT_PRIVATE") => void;
  onPress: () => void;
  /** The team was asked to read the debate. */
  onAsked: () => void;
  /** Cancel, Close or Escape: what that means depends on the step. */
  onClose: () => void;
  onConfirmed: (result: ConfirmedSecurityAction) => void;
  /** Where focus goes when the dialog closes and the control that opened it is gone (the mark's place). */
  returnFocusRef: RefObject<HTMLElement | null>;
}>) {
  const { locale } = useChromeI18n();
  const authCatalog = useSelectedAuthCatalog(locale);
  const titleId = useId();
  const dialog = useRef<HTMLDivElement | null>(null);
  const cancel = useRef<HTMLButtonElement | null>(null);
  const title = useRef<HTMLHeadingElement | null>(null);
  const warning = phase.kind === "WARN" || phase.kind === "CONFIRM";
  // The warning starts on Cancel; the wait and the answer start on their heading, so it is read out.
  const first = phase.kind === "WARN" ? cancel : title;
  useHideOutside(dialog);
  useModalSurface(true, { containerRef: dialog, initialFocusRef: first, onClose, returnFocusRef });
  // A step that replaces the one before inside the open dialog takes focus the same way.
  const shown = useRef(phase.kind);
  useEffect(() => {
    if (shown.current === phase.kind) return;
    shown.current = phase.kind;
    if (phase.kind === "WARN") cancel.current?.focus();
    else if (phase.kind === "CONFIRM") dialog.current?.querySelector<HTMLElement>("[data-make-public-confirm]")?.focus();
    else title.current?.focus();
  }, [phase.kind]);
  const heading = phase.kind === "VERSION" ? t(catalog, "v4.cleaned.title") : warning ? t(catalog, "v4.makePublic.title")
    : phase.kind === "CHECKING" ? t(catalog, "v4.makePublic.checkingTitle")
      : undecided ? t(catalog, "v4.publishRequest.waiting") : t(catalog, "v4.makePublic.notPublishedTitle");
  return (
    <div className="scrim pd-scrim" data-make-public-scrim="">
      <div ref={dialog} tabIndex={-1} className={`dlg${phase.kind === "VERSION" ? " wide" : ""} stack g16`} role="dialog" aria-modal="true" aria-labelledby={titleId} data-make-public-dialog=""
        data-make-public-step={phase.kind}>
        <div className="row g12 v4MakePublicHead">
          <Tile icon={warning || phase.kind === "CHECKING" || phase.kind === "VERSION" ? "globe" : "lock"} kind={warning || phase.kind === "VERSION" ? "ask" : phase.kind === "CHECKING" ? "pair" : "bad"} />
          <h2 ref={title} tabIndex={-1} className="h-sec grow v4MakePublicTitle" id={titleId}>{heading}</h2>
        </div>
        {warning ? (
          <Facts items={[
            { key: "anyone", icon: "globe", text: t(catalog, "v4.makePublic.anyone") },
            { key: "penName", icon: "user", text: <span data-make-public-pen-name="">{penName === null
              ? t(catalog, "v4.makePublic.penNameUnnamed") : t(catalog, "v4.makePublic.penName", { name: penName })}</span> },
            { key: "forGood", icon: "warn", kind: "bad", text: <span className="b">{t(catalog, "v4.makePublic.forGood")}</span> },
            // Not of a version whose words were changed: the person has just read which.
            ...(version === null ? [{ key: "ownWords", icon: "user" as const, text: t(catalog, "v4.makePublic.ownWords") }] : []),
            { key: "check", icon: "search", text: t(catalog, "v4.makePublic.check") },
            ...(cleans ? [{ key: "cleaned", icon: "search" as const, text: <span data-make-public-cleans="">{t(catalog, "v4.cleaned.beforePress")}</span> }] : []),
            { key: "others", icon: "users", text: t(catalog, "v4.makePublic.others") }
          ]} />
        ) : null}
        {phase.kind === "VERSION" && version !== null ? (
          <V4CleanedVersion version={version} sending={phase.sending === true} lost={phase.failed === true} catalog={catalog}
            onPublish={() => onVersion("PUBLISH_THIS_VERSION")} onKeepPrivate={() => onVersion("KEEP_IT_PRIVATE")} />
        ) : null}
        {phase.kind === "CONFIRM" ? (
          <div className="stack g12" tabIndex={-1} data-make-public-confirm="" aria-label={t(authCatalog, "auth.security.title")}>
            <p className="b">{t(authCatalog, "auth.security.title")}</p>
            {/* The security check says its own errors (a wrong code, too many tries, a passkey left unfinished) and is tried again in
                place, a sign-in that ended is asked for over it; only Cancel or a confirmation ends this step. */}
            <SignedInSecurityConfirmation purpose="CONFIRM" ranOut={phase.ranOut === true} v4Catalog={catalog} catalog={authCatalog} client={client}
              authorization={{ action: "PUBLISH", target_run_id: runId }}
              onConfirmed={onConfirmed} onCancel={onClose} />
          </div>
        ) : null}
        {phase.kind === "WARN" ? (
          <div className="row end g8">
            <button ref={cancel} type="button" className="btn out" onClick={onClose} data-make-public-cancel="">{t(catalog, "v4.makePublic.cancel")}</button>
            <button type="button" className="btn" onClick={onPress} data-make-public-press="">{t(catalog, "v4.makePublic.confirm")}</button>
          </div>
        ) : null}
        {phase.kind === "CHECKING" ? (
          <div className="stack g12" data-make-public-checking="">
            <p className="sm t2 row g8"><State kind="run">{t(catalog, "v4.publicMark.BEING_CHECKED")}</State></p>
            <p className="sm t2">{t(catalog, lost ? "v4.publishRequest.lost" : "v4.publishRequest.checking")}</p>
          </div>
        ) : null}
        {phase.kind === "RESULT" ? <ResultBody result={phase.result} lost={lost} runId={runId} client={client} catalog={catalog} publicCatalog={publicCatalog}
          onAsked={onAsked} /> : null}
        {phase.kind === "CHECKING" || phase.kind === "RESULT" ? (
          <div className="row end g8">
            <button type="button" className="btn out" onClick={onClose} data-make-public-close="">{t(catalog, "v4.makePublic.close")}</button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * The quiet "Private" mark with "Make public", in the mark's place (`placeRef`). `onPublished` hands the page the new visibility, and why
 * (the page then draws the Public mark there, says so and moves focus to it); `onRemoved` hands it a debate the end-of-debate check
 * removed during the press (the page shows the removal notice instead of the debate). Until the visibility read answers, the mark's room
 * is held when `holdRoom` (nothing under the head moves then); when it is not offered, nothing is drawn, except the mark of a debate that
 * needs the team's approval.
 */
export function V4MakePublic({ runId, catalog, publicCatalog = publicEnglish, client = contractClient, onPublished, onRemoved, placeRef, versionPlace = null, holdRoom = true, round = 0 }: Readonly<{
  runId: string; catalog: MessageCatalog; client?: Client;
  /** The `public` catalogue: the words of the older page's approval panel, which this page reuses. */
  publicCatalog?: MessageCatalog;
  onPublished: (visibility: PublishVisibility, because: MadePublicBecause) => void;
  onRemoved: () => void;
  placeRef: RefObject<HTMLDivElement | null>;
  /** The element at the top of the page for a version that can go public; null: there is none, and everything stays in the mark's place. */
  versionPlace?: HTMLElement | null;
  holdRoom?: boolean;
  /** Another number each time something of the debate changed elsewhere: where it stands is read once more. */
  round?: number;
}>) {
  const [offered, setOffered] = useState<boolean | null>(null);
  /** A private debate of the owner's, not a dig, with no press of its own. */
  const [pressless, setPressless] = useState(false);
  const [phase, setPhase] = useState<Phase>({ kind: "IDLE" });
  /** A wait of the release before as the server last said it: WAITING, or how the latest one ended (null: none to tell). */
  const [wait, setWait] = useState<PublishWait | null>(null);
  /** The latest kept press as the server last said it (null: none, or a server that keeps none). It is newer than any wait. */
  const [asked, setAsked] = useState<PublishRequestState | null>(null);
  /** The version prepared of a debate that was refused, as the server last said it (null: this site prepares none, or could not be read). */
  const [cleaned, setCleaned] = useState<CleanedVersionShown | null>(null);
  /** What the person said of a version that is no longer the one they were shown. */
  const [outOfDate, setOutOfDate] = useState(false);
  /** When this page's last press was kept: its first looks come sooner. */
  const [pressedAt, setPressedAt] = useState(0);
  const [lost, setLost] = useState(false);
  /** Publishing is switched off on the server: the button comes back when the visibility read offers it again. */
  const [off, setOff] = useState(false);
  const [stopping, setStopping] = useState(false);
  /** The wait's dialog was closed (Escape or Close): the check goes on, and its answer opens the dialog again. */
  const [waitHidden, setWaitHidden] = useState(false);
  const [penName, setPenName] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  // Where focus goes when the dialog closes: back to "Make public" from the warning and the security check (a press in Safari focuses
  // nothing, so the dialog cannot always find it itself); to the mark's place from the wait and the answer.
  const opener = useRef<HTMLButtonElement | null>(null);
  const backToOpener = useRef(true);
  const returnTo = useMemo<RefObject<HTMLElement | null>>(() => ({
    get current(): HTMLElement | null { return backToOpener.current && opener.current?.isConnected === true ? opener.current : placeRef.current; }
  }), [placeRef]);
  const live = useRef(true);
  // Set again on every mount: React mounts twice in development (and may again after a hidden part comes back), and an answer that lands
  // while the control is mounted must be shown.
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);

  /** The visibility as the server says it now; null when it cannot be read. */
  const readNow = (): Promise<RunVisibility | null> => Promise.resolve().then(() => client.readRunVisibility(runId)).catch(() => null);
  const readCleaned = (): Promise<CleanedVersionShown | null> => Promise.resolve().then(() => client.readCleanedVersion(runId)).catch(() => null);
  useHoldCodesCard(phase.kind !== "IDLE");
  /** The person closed the sign-in dialog, or signed in too long after the press: nothing was sent, and the mark is as it was. */
  const notSent = (): void => {
    setPhase({ kind: "IDLE" });
    setSaid(t(catalog, "v4.makePublic.cancelled"));
  };
  /** The visibility was read since the debate on screen changed. */
  const offerRead = useRef(false);
  /** Takes from a visibility read whether "Make public" is offered; a read that failed offers nothing. */
  const takeOffer = (read: RunVisibility | null): void => {
    if (read !== null) offerRead.current = true;
    const isPrivate = read !== null && read.state === "PRIVATE";
    setOffered(isPrivate && read.may_publish === true);
    setPressless(isPrivate && read.may_publish !== true && read.dig !== true);
  };
  const isPublic = (read: RunVisibility | null): read is RunVisibility & { public_ref: string } => read?.state === "PUBLISHED" && read.public_ref !== null;

  useEffect(() => {
    offerRead.current = false;
    setOffered(null);
    setAsked(null);
    setCleaned(null);
    setOutOfDate(false);
    // A debate public already is the page's own stage read's to show: nothing is said or moved here as the page opens.
    // Without the visibility nothing stands in this place, so it is read again until it answers.
    return readTillAnswered(() => Promise.all([readNow(), readRequest(client, runId), readCleaned()]), ([read, request, version]) => {
      // Read meanwhile because something of the debate changed: that answer is the newer one.
      if (offerRead.current) return true;
      setCleaned(version);
      takeOffer(read);
      setWait(read?.publish_wait ?? null);
      setAsked(request.asked);
      return read !== null;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once per debate.
  }, [client, runId]);

  const none = asked === null || asked.state === "NONE";
  const isOpen = isOpenRequest(asked);
  /** A wait of the release before, with no press open since. */
  const waiting = !isOpen && wait?.state === "WAITING";
  /** While a press is open, the version is what that press is for, or an older one's. */
  const preparing = !isOpen && !waiting && cleaned?.state === "PREPARING";
  const version = readyVersionOf(cleaned);

  /** Shows where a kept press stands; an end that takes the debate elsewhere is handed to the page. */
  const show = (now: PublishRequestState): void => {
    setLost(false);
    setAsked(now);
    if (now.state === "PUBLIC") onPublished({ state: "PUBLISHED", public_ref: now.public_ref }, "PUBLISHED");
    else if (now.state === "ENDED" && now.reason === "REMOVED") onRemoved();
    else if (now.state !== asked?.state) setSaid(openRequestWords(now, catalog, Date.now())?.line ?? endedRequestWords(now, catalog, penName) ?? "");
  };
  // The press, its dialog and its answer are this tab's: what changes elsewhere changes nothing under them, and each reads for itself.
  const newest = useRef({ round, idle: true });
  /** Reads where the debate, a kept press and a version stand. `fromPage`: because something of the debate changed elsewhere, not to follow a press. */
  const look = async (fromPage = false): Promise<void> => {
    const [read, request, version] = await Promise.all([isOpen ? null : readNow(), readRequest(client, runId), readCleaned()]);
    if (!live.current || (fromPage && !newest.current.idle)) return;
    // A version is told once, when it is ready; a read that failed says nothing of it.
    if (version !== null) {
      if (preparing && readyVersionOf(version) !== null) setSaid(t(catalog, "v4.cleaned.waiting"));
      setCleaned(version);
    }
    const now = request.asked;
    if (now !== null && now.state !== "NONE") {
      // A press whose answer never came was kept after all: its answer's dialog has nothing left to say.
      if (JSON.stringify(now) !== JSON.stringify(asked)) setPhase((was) => (was.kind === "RESULT" || was.kind === "DONE") && was.result.answer.kind === "FAILURE" ? { kind: "IDLE" } : was);
      if (isOpenRequest(now) || isOpen || lost) show(now);
      else if (fromPage) setAsked(now);
    } else if (now !== null) setAsked(now);
    // Nothing is said of a look nobody waits for that did not get through.
    if (!fromPage || request.reached) setLost(!request.reached && (isOpen || read === null));
    if (read === null) return;
    if (isPublic(read)) {
      // Public meanwhile: the page's own read of the stage shows it.
      if (!fromPage) onPublished({ state: "PUBLISHED", public_ref: read.public_ref }, "PUBLISHED");
      return;
    }
    if (fromPage) takeOffer(read);
    setWait(read.publish_wait ?? null);
    if (off && read.may_publish === true) setOff(false);
  };
  useRequestLooks({ runId, active: phase.kind !== "CHECKING" && (isOpen || waiting || preparing || lost || off), since: pressedAt, look });

  // The one ending that names the pen name needs it.
  const wantsName = asked?.state === "ENDED" && asked.reason === "PEN_NAME_CHANGED" && penName === null;
  useEffect(() => {
    if (!wantsName) return;
    void Promise.resolve().then(() => client.readAccountEmail()).then((account) => { if (live.current) setPenName(account.pseudonym ?? null); }, () => undefined);
  }, [client, wantsName]);

  useEffect(() => {
    const before = newest.current.round;
    newest.current = { round, idle: phase.kind === "IDLE" };
    if (before !== round) void look(true);
  });

  /** The warning opens on a fresh read: a debate made public meanwhile (another tab, an earlier press) is shown public instead. */
  const open = async (): Promise<void> => {
    setPhase({ kind: "OPENING" });
    backToOpener.current = true;
    setSaid("");
    const again = { purpose: "CONFIRM", returnFocus: returnTo } as const;
    const [read, account, request] = await Promise.all([
      throughSignIn(() => client.readRunVisibility(runId), again).catch((failure: unknown) => (signInHasEnded(failure) ? "SIGNED_OUT" as const : null)),
      throughSignIn(() => client.readAccountEmail(), again).catch(() => null),
      throughSignIn(() => client.readPublishRequest(runId), again).catch(() => null)
    ]);
    if (!live.current) return;
    if (read === "SIGNED_OUT") {
      notSent();
      return;
    }
    if (isPublic(read)) {
      onPublished({ state: "PUBLISHED", public_ref: read.public_ref }, "ALREADY");
      return;
    }
    if (read !== null && read.may_publish !== true) {
      takeOffer(read);
      return;
    }
    // A press made meanwhile (another tab) is kept already: the mark says where it stands instead of a second warning.
    if (request !== null) setAsked(request);
    if (isOpenRequest(request)) {
      setPhase({ kind: "IDLE" });
      return;
    }
    if (read?.publish_wait?.state === "WAITING") {
      setWait(read.publish_wait);
      setPhase({ kind: "IDLE" });
      return;
    }
    setPenName(account?.pseudonym ?? null);
    setPhase({ kind: "WARN" });
  };

  // What goes along is only that a press was open, and whether it was about a version: never the version's words, nor the answer to it. The
  // version is read anew after the way back and shown with its two buttons, so a yes is always to the words on screen; one that is gone by
  // then is not replaced by a press for the debate as it is.
  useSignInTrip(`make-public:${runId}`, {
    carry: () => (phase.kind === "IDLE" || phase.kind === "RESULT" || phase.kind === "DONE" ? null : { for: "CONFIRM", data: version === null ? null : "VERSION" }),
    ready: offered === true && phase.kind === "IDLE",
    putBack: (about, goes) => {
      if (!goes) return;
      backToOpener.current = true;
      if (version !== null) setPhase({ kind: "VERSION" });
      else if (about === null && !preparing) void open();
    }
  });

  /** "Stop waiting": the wait ends and nothing goes public; what the server says afterwards is what the mark shows. */
  const stop = async (): Promise<void> => {
    setStopping(true);
    setSaid("");
    const stopped = await throughSignIn(async () => client.cancelPublishWait(runId), { again: { call: "cancelPublishWait", args: [runId] } }).catch(() => null);
    const [read, request, version] = await Promise.all([readNow(), readRequest(client, runId), readCleaned()]);
    if (!live.current) return;
    setStopping(false);
    if (version !== null) setCleaned(version);
    if (request.asked !== null) setAsked(request.asked);
    else if (stopped !== null) setAsked(null);
    if (isPublic(read)) {
      onPublished({ state: "PUBLISHED", public_ref: read.public_ref }, "PUBLISHED");
      return;
    }
    if (stopped === null) {
      setSaid(t(catalog, "v4.makePublic.stopFailed"));
      if (read !== null) setWait(read.publish_wait ?? null);
      return;
    }
    if (read !== null) setWait(read.publish_wait ?? null);
    else if (stopped.state === "CANCELLED") setWait(null);
    if (stopped.state === "CANCELLED") setSaid(t(catalog, "v4.makePublic.stopped"));
  };

  /** Their answer to the version. A yes goes on to the warning; nothing is public before the press that follows it. */
  const answerVersion = async (answer: "PUBLISH_THIS_VERSION" | "KEEP_IT_PRIVATE"): Promise<void> => {
    if (version === null) return;
    setPhase({ kind: "VERSION", sending: true });
    const again = { purpose: "CONFIRM", returnFocus: returnTo } as const;
    const [said, account] = await Promise.all([
      throughSignIn(() => client.answerCleanedVersion(runId, { proposal_id: version.proposal_id, answer }), again)
        .catch((failure: unknown) => (signInHasEnded(failure) ? "SIGNED_OUT" as const : null)),
      answer === "PUBLISH_THIS_VERSION" ? throughSignIn(() => client.readAccountEmail(), again).catch(() => null) : null
    ]);
    if (!live.current) return;
    if (said === "SIGNED_OUT") {
      notSent();
      return;
    }
    if (said === null) {
      setPhase({ kind: "VERSION", failed: true });
      return;
    }
    if (said.state === "SAID" && answer === "PUBLISH_THIS_VERSION") {
      setCleaned({ ...version, state: "ACCEPTED" });
      setPenName(account?.pseudonym ?? null);
      backToOpener.current = true;
      setPhase({ kind: "WARN" });
      return;
    }
    // Kept private, or it is no longer the version they were shown: what there is now is read again.
    const [now, request] = await Promise.all([readCleaned(), readRequest(client, runId)]);
    if (!live.current) return;
    setCleaned(now ?? { state: "NONE" });
    if (request.asked !== null) setAsked(request.asked);
    setOutOfDate(said.state === "OUT_OF_DATE");
    backToOpener.current = false;
    setPhase({ kind: "IDLE" });
    setSaid(t(catalog, said.state === "OUT_OF_DATE" ? "v4.publishRequest.ended.ANSWER_CHANGED" : "v4.makePublic.stillPrivate"));
  };

  const confirmed = async (result: ConfirmedSecurityAction): Promise<void> => {
    setPhase({ kind: "CHECKING" });
    backToOpener.current = false;
    setWaitHidden(false);
    // This press is the debate's latest: how an earlier one ended is no longer what the mark says.
    setWait(null);
    setAsked(null);
    setLost(false);
    setOutOfDate(false);
    setSaid(t(catalog, "v4.publicMark.BEING_CHECKED"));
    const confirmedAt = Date.now();
    const outcome = await pressMakePublic({ client, runId, grantToken: result.step_up_grant.token, before: asked,
      cleanedVersion: cleaned === null ? undefined : version?.proposal_id ?? null, onSilence: () => { if (live.current) setLost(true); },
      current: () => live.current });
    if (!live.current) return;
    if (outcome.kind !== "UNKNOWN") setLost(false);
    if (outcome.kind === "SIGNED_OUT") {
      setSaid("");
      setWaitHidden(false);
      const how = await askSignInAgain({ pressedAtMs: confirmedAt, purpose: "CONFIRM", returnFocus: returnTo });
      if (!live.current) return;
      backToOpener.current = true;
      if (how === "GO_ON") setPhase({ kind: "CONFIRM" });
      else if (how === "CANNOT_ASK") setPhase({ kind: "RESULT", result: { answer: { kind: "FAILURE", failure: outcome }, privateNow: true } });
      else notSent();
      return;
    }
    if (outcome.kind === "PUBLISHED") {
      onPublished(outcome.visibility, "PUBLISHED");
      return;
    }
    if (outcome.kind === "WAITING" || outcome.kind === "KEPT") {
      // The site has it: the mark says where it stands from here on. A server that keeps waits alone (the release before) says no more.
      const now = outcome.kind === "KEPT" ? outcome.asked : (await readRequest(client, runId)).asked;
      if (!live.current) return;
      setWaitHidden(false);
      setPhase({ kind: "IDLE" });
      setPressedAt(Date.now());
      if (now !== null && now.state !== "NONE") show(now);
      else {
        setWait({ state: "WAITING" });
        setSaid(t(catalog, "v4.makePublic.waiting"));
      }
      return;
    }
    if (outcome.kind === "CONFIRMATION_EXPIRED") {
      setSaid("");
      setWaitHidden(false);
      backToOpener.current = true;
      setPhase({ kind: "CONFIRM", ranOut: true });
      return;
    }
    if (outcome.kind === "VERSION_CHANGED") {
      setCleaned(await readCleaned() ?? { state: "NONE" });
      if (!live.current) return;
      setOutOfDate(true);
      setPhase({ kind: "IDLE" });
      setSaid(t(catalog, "v4.publishRequest.ended.ANSWER_CHANGED"));
      return;
    }
    if (outcome.kind === "PUBLISHING_UNAVAILABLE") {
      setWaitHidden(false);
      setPhase({ kind: "IDLE" });
      setOff(true);
      setSaid(t(catalog, "v4.publishRequest.switchedOff"));
      return;
    }
    if (outcome.kind === "REMOVED") {
      onRemoved();
      return;
    }
    // Whatever the answer, the debate's state is read again before anything is said about it.
    const read = await readNow();
    if (!live.current) return;
    if (isPublic(read)) {
      onPublished({ state: "PUBLISHED", public_ref: read.public_ref }, outcome.kind === "ALREADY_PUBLIC" ? "ALREADY" : "PUBLISHED");
      return;
    }
    if (outcome.kind === "UNAUTHORIZED" && read?.may_publish === true && confirmationRanOut(confirmedAt)) {
      setSaid("");
      setWaitHidden(false);
      backToOpener.current = true;
      setPhase({ kind: "CONFIRM", ranOut: true });
      return;
    }
    const answer: Answer = outcome.kind === "REFUSED" ? { kind: "REFUSED", statement: outcome.statement }
      : outcome.kind === "APPROVAL_REQUIRED" ? { kind: "APPROVAL" } : { kind: "FAILURE", failure: outcome };
    setSaid("");
    setWaitHidden(false);
    setPhase({ kind: "RESULT", result: { answer, privateNow: read === null ? null : read.state === "PRIVATE" } });
  };

  const close = (): void => {
    if (phase.kind === "WARN" || phase.kind === "VERSION") setPhase({ kind: "IDLE" });
    else if (phase.kind === "CONFIRM") {
      setPhase({ kind: "IDLE" });
      setSaid(t(catalog, "v4.makePublic.cancelled"));
    } else if (phase.kind === "CHECKING") setWaitHidden(true);
    else if (phase.kind === "RESULT") setPhase(phase.fromWait === true ? { kind: "IDLE" } : { kind: "DONE", result: phase.result });
  };

  if (offered === false) {
    return pressless ? <V4TeamApproval runId={runId} client={client} catalog={catalog} publicCatalog={publicCatalog} placeRef={placeRef} round={round} /> : null;
  }
  if (offered === null) {
    if (!holdRoom) return null;
    // The mark's room, held (hidden, and out of the accessibility tree) until the read answers: the quiet mark's own line, unseen.
    return (
      <div ref={placeRef} className="v4MarkPlace v4HeadHeld" aria-hidden="true" data-mark-place="" data-make-public-hold="">
        <div className="pd-by v4PublicMark"><div className="pd-byW"><Tile icon="lock" kind="pair" size="sm" /><p className="sm t2"><span className="b v4PublicMarkWord">{t(catalog, "v4.makePublic.private")}</span></p></div></div>
      </div>
    );
  }
  const checking = phase.kind === "CHECKING";
  const waitingNow = (waiting || isOpen) && !checking;
  const ready = waitingNow || checking ? null : version;
  const words = isOpen && asked !== null ? openRequestWords(asked, catalog, Date.now()) : null;
  const last = phase.kind === "DONE" ? phase.result : null;
  const pressable = !off && ready === null && !preparing && (phase.kind === "IDLE" || phase.kind === "OPENING" || (last !== null && !final(last.answer)));
  const dialogShown = phase.kind === "WARN" || phase.kind === "CONFIRM" || phase.kind === "RESULT" || (checking && !waitHidden)
    || (phase.kind === "VERSION" && version !== null);
  // How the latest press ended without publishing, while no newer one says more; its reasons open as a press's answer would.
  const quiet = !checking && last === null;
  const ended = none && wait !== null && wait.state !== "WAITING" && quiet ? wait : null;
  const endedRequest = asked?.state === "ENDED" && quiet && !waiting ? asked : null;
  const refusedWith = ended?.state === "REFUSED" ? ended.statement : endedRequest?.statement;
  const endedAnswer: Answer | null = refusedWith !== undefined ? { kind: "REFUSED", statement: refusedWith }
    : ended?.state === "APPROVAL_REQUIRED" || endedRequest?.reason === "TEAM_REFUSED" ? { kind: "APPROVAL" } : null;
  // The team's no is said in its own sentence, and the button to its reasons stands under that sentence.
  const teamSaidNo = endedRequest?.reason === "TEAM_REFUSED";
  const whyEnded = endedAnswer === null ? null : (
    <button type="button" className="link mp-sLinkBtn" data-make-public-why=""
      onClick={() => { backToOpener.current = false; setPhase({ kind: "RESULT", result: { answer: endedAnswer, privateNow: true }, fromWait: true }); }}>
      {t(catalog, "v4.makePublic.why")}</button>
  );
  const noneMade = !checking && !waitingNow && !outOfDate && cleaned?.state === "NOT_POSSIBLE";
  // The line under the mark: that the site cannot be reached, where the kept press stands, or how it ended.
  const under = lost ? t(catalog, "v4.publishRequest.lost") : checking ? null : off ? t(catalog, "v4.publishRequest.switchedOff")
    : words !== null ? words.line : preparing ? t(catalog, "v4.cleaned.preparing")
      : ready !== null ? (endedBesideTheVersion(endedRequest) ? endedRequestWords(endedRequest, catalog, penName) : null)
      : outOfDate ? t(catalog, "v4.publishRequest.ended.ANSWER_CHANGED") : noneMade ? null : endedRequestWords(endedRequest, catalog, penName);
  const atTop = (shown: ReactNode): ReactNode => versionPlace === null ? shown : createPortal(shown, versionPlace);
  const mark = (
    <div ref={placeRef} tabIndex={-1} className="v4MarkPlace" data-mark-place="" data-make-public="">
      <div className="pd-by mp-sNoPrint v4PublicMark" data-public-stage={checking ? "BEING_CHECKED" : waitingNow ? "WAITING_FOR_CHECKS" : "PRIVATE"}
        data-cleaned={cleaned?.state} data-publish-request={asked?.state === "ENDED" ? asked.reason : asked?.state}>
        <div className="pd-byW">
          <Tile icon={checking || waitingNow ? "globe" : "lock"} kind="pair" size="sm" />
          {checking ? (
            <p className="sm t2 row g8"><State kind="run">{t(catalog, "v4.publicMark.BEING_CHECKED")}</State></p>
          ) : waitingNow ? (
            <p className="sm t2 row g8" data-make-public-waiting="">
              <State kind="run">{words?.mark ?? t(catalog, "v4.makePublic.waiting")}</State>
              {asked?.state === "NEEDS_TEAM" ? (
                <button type="button" className="link mp-sLinkBtn" data-make-public-ask=""
                  onClick={() => { backToOpener.current = false; setPhase({ kind: "RESULT", result: { answer: { kind: "APPROVAL" }, privateNow: true }, fromWait: true }); }}>
                  {t(publicCatalog, "public.publicationReview.askButton")}</button>
              ) : null}
              <button type="button" className="link mp-sLinkBtn" data-make-public-stop="" aria-busy={stopping || undefined}
                onClick={() => { if (!stopping) void stop(); }}>{t(catalog, "v4.makePublic.stopWaiting")}</button>
            </p>
          ) : (
            <p className="sm t2 row g8">
              <span className="b v4PublicMarkWord">{t(catalog, "v4.makePublic.private")}</span>
              {pressable ? (
                <button ref={opener} type="button" className="link mp-sLinkBtn" data-make-public-open="" aria-busy={phase.kind === "OPENING" || undefined}
                  onClick={() => { if (phase.kind !== "OPENING") void open(); }}>{t(catalog, "v4.makePublic.open")}</button>
              ) : null}
              {ready === null ? null : (
                <>
                  <State kind="wait">{t(catalog, "v4.cleaned.waiting")}</State>
                  {off ? null : <button ref={opener} type="button" className="link mp-sLinkBtn" data-cleaned-open=""
                    onClick={() => { backToOpener.current = true; setSaid(""); setPhase({ kind: "VERSION" }); }}>{t(catalog, "v4.cleaned.title")}</button>}
                </>
              )}
              {last?.answer.kind === "REFUSED" ? (
                <button type="button" className="link mp-sLinkBtn" data-make-public-why=""
                  onClick={() => { backToOpener.current = false; setPhase({ kind: "RESULT", result: last }); }}>{t(catalog, "v4.makePublic.why")}</button>
              ) : null}
              {teamSaidNo ? null : whyEnded}
            </p>
          )}
        </div>
        {under === null ? null : <p className="sm t2" data-make-public-where="">{under}</p>}
        {teamSaidNo ? <p className="sm t2">{whyEnded}</p> : null}
        {ended === null || preparing || ready !== null ? null : <p className="sm t2" data-make-public-wait-ended={ended.state}>{t(catalog, `v4.makePublic.waitEnded.${ended.state}`)}</p>}
      </div>
    </div>
  );
  // What is said and the dialog stay where they are while the mark goes from one place to the other: a region read out, and an answer being
  // given, outlive the move.
  return (
    <>
      {preparing || version !== null ? atTop(mark) : mark}
      {noneMade ? atTop(<p className="sm t2 mp-sNoPrint" data-cleaned-none="">{t(catalog, "v4.cleaned.notPossible")}</p>) : null}
      <span className="sr" role="status" data-make-public-said="">{said}</span>
      {dialogShown ? (
        <MakePublicDialog runId={runId} phase={phase} lost={lost} undecided={isOpen} cleans={cleaned !== null} version={version}
          onVersion={(answer) => void answerVersion(answer)} onAsked={() => void look()} penName={penName} client={client} catalog={catalog} publicCatalog={publicCatalog}
          onPress={() => setPhase({ kind: "CONFIRM" })} onClose={close} onConfirmed={(result) => void confirmed(result)} returnFocusRef={returnTo} />
      ) : null}
    </>
  );
}
