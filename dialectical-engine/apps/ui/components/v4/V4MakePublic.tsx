"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import type { ContractClient, PublicationPartKind, PublicationRefusalStatement, PublicationReviewState, PublishWait, RunVisibility } from "@debateai/contract";
import { useHoldCodesCard } from "@/components/auth/useHoldCodesCard";
import { contractClient } from "@/lib/contractClient";
import { askSignInAgain, throughSignIn } from "@/lib/signInAgain";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { publishDebate, type PublishFailure, type PublishVisibility } from "@/lib/publication/publishDebate";
import { confirmationRanOut, signInHasEnded } from "@/lib/signInEnded";
import { PUBLIC_STAGE_REREAD_MS } from "@/lib/v4/publicState";
import type { ConfirmedSecurityAction } from "@/lib/securityConfirmation";
import { useSelectedAuthCatalog } from "@/components/AuthShell";
import type { SecurityConfirmationClient } from "@/components/auth/SecurityConfirmation";
import { SignedInSecurityConfirmation } from "@/components/auth/SignedInSecurityConfirmation";
import { useHideOutside } from "@/components/dialogSurface";
import { useModalSurface } from "@/components/consent/modalSemantics";
import { PublicationReviewPanel } from "@/components/PublicationReviewPanel";
import { Facts, Note, State, Tile } from "@/components/ui/kit";
import publicEnglish from "@/messages/en/public.json";

/*
 * "Make public" on the owner's own debate page, beside the quiet "Private" mark in the head: the place the "Public" mark takes once the
 * debate is public. The server says where it is offered (the visibility read's `may_publish`: the owner's own finished private debate that
 * is not a dig and did not run on Free); the page guesses nothing. The press is the publish route as it is (lib/publication/publishDebate.ts,
 * shared with the older debate page), and everything after it happens in one dialog over the page, so the head never grows: first the
 * warning (Cancel holds focus, Escape closes it, nothing is sent before its own "Make public"), then the security check, then the check's
 * wait, then the answer with Close.
 *
 * What is said about the debate afterwards is only what is known. The route answers 404 alike for a grant it did not accept and a debate
 * that is already public, and an answer that never arrives may still have published it; so before the warning opens, and after every
 * answer that is not a publish, the visibility is read again: a debate that is public by then is shown public, and "still private" is
 * said only when that read says so.
 *
 * When a check could not run, the press is kept as a wait (migration 0237): the mark says publishing is waiting for its checks and goes
 * public by itself when they pass, with "Stop waiting" beside it, and the page reads where it stands every PUBLIC_STAGE_REREAD_MS. How a
 * wait ended without publishing is said under the mark (the visibility read's `publish_wait`), with the check's reasons behind "Why it was
 * not published" when it refused, and "Make public" is offered again.
 *
 * A sign-in that ended is asked for over the page (lib/signInAgain.ts) and the press goes on after it. A confirmation belongs to
 * the sign-in it was given in and is good for five minutes, so after a new sign-in, or once it ran out, only the security check is asked again.
 */

type Client = Pick<ContractClient, "publishRun" | "readRunVisibility" | "readPublicationReview" | "requestPublicationReview" | "readAccountEmail"
  | "cancelPublishWait"> & SecurityConfirmationClient;

/** Why the page now shows the debate as public: this press published it, or it already was when the warning was asked for. */
export type MadePublicBecause = "PUBLISHED" | "ALREADY";

type Answer =
  | Readonly<{ kind: "REFUSED"; statement: PublicationRefusalStatement }>
  | Readonly<{ kind: "APPROVAL" }>
  | Readonly<{ kind: "FAILURE"; failure: Exclude<PublishFailure, Readonly<{ kind: "REFUSED" | "APPROVAL_REQUIRED" | "REMOVED" | "SIGNED_OUT" }>> }>;
/** An answer that is not a publish, with what a read made after it says: still private (true), or not known (null). */
type Result = Readonly<{ answer: Answer; privateNow: boolean | null }>;

type Phase =
  | Readonly<{ kind: "IDLE" }>
  | Readonly<{ kind: "OPENING" }>
  | Readonly<{ kind: "WARN" }>
  /** `ranOut`: asked once more, because the confirmation given before was over its five minutes. */
  | Readonly<{ kind: "CONFIRM"; ranOut?: boolean }>
  | Readonly<{ kind: "CHECKING" }>
  /** `fromWait`: the answer of a wait that ended without publishing, opened from its line; closing it goes back to the mark as it was. */
  | Readonly<{ kind: "RESULT"; result: Result; fromWait?: boolean }>
  /** The answer's dialog was closed: what it said still decides whether "Make public" is offered again. */
  | Readonly<{ kind: "DONE"; result: Result }>;

const PARTS: readonly PublicationPartKind[] = ["QUESTION", "SUMMARY", "ARGUMENTS", "REVIEWS", "STORY"];

function partNames(parts: readonly PublicationPartKind[], catalog: MessageCatalog): string {
  return PARTS.filter((part) => parts.includes(part)).map((part) => t(catalog, `v4.makePublic.part.${part}`)).join("; ");
}

/** The line a read made after the answer allows: still private, or that it could not be checked. */
function PrivateNow({ privateNow, catalog }: Readonly<{ privateNow: boolean | null; catalog: MessageCatalog }>) {
  return (
    <p className="sm t2" data-private-now={privateNow === true ? "PRIVATE" : "UNKNOWN"}>
      {t(catalog, privateNow === true ? "v4.makePublic.stillPrivate" : "v4.makePublic.readFailed")}
    </p>
  );
}

const line = (key: string, text: string): ReactNode => <span data-refusal-line={key}>{text}</span>;

/**
 * What the publication check decided (its statement of reasons), claiming no more than the statement holds. The statement has one outcome
 * for all its answers (a refusal outweighs a doubt), the parts any answer refused or doubted, and the parts the personal-details rule
 * refused or doubted; the ground is the personal-data one only when no other part was refused or doubted. So: one sentence for the
 * outcome; the personal-details parts; the parts that can only have been refused or doubted under the content rules (and, when every
 * such part was also a personal-details part, that some of them were); the grounds; that it was automated and shown only now; the appeal.
 * When the outcome is a doubt, nothing was refused, and each sentence says "could not confirm" alone.
 */
export function V4PublishRefusal({ statement, privateNow, catalog, kept = false }: Readonly<{
  statement: PublicationRefusalStatement; privateNow: boolean | null; catalog: MessageCatalog;
  /** The refusal of a Publish that waited for its checks: the site keeps it to show, so the "shown only now" line is not said. */
  kept?: boolean;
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
      {kept ? null : <p className="sm t2">{line("onlyNow", t(catalog, "v4.makePublic.refused.onlyNow"))}</p>}
      <p className="sm t2">{line("appeal", t(catalog, "v4.makePublic.refused.appeal"))}</p>
    </div>
  );
}

/** The words of an answer that is neither a publish, a refusal, approval nor removal; each one says nothing was published only when it is certain. */
function failureLine(failure: Extract<Answer, { kind: "FAILURE" }>["failure"], catalog: MessageCatalog): string {
  const key = failure.kind === "CHECK_UNAVAILABLE" ? "unavailable"
    : failure.kind === "PUBLISHING_UNAVAILABLE" ? "publishingUnavailable"
      : failure.kind === "LIMIT" ? "limit"
        : failure.kind === "DIG" ? "dig"
          : failure.kind === "UNAUTHORIZED" ? "notAccepted"
            : "unknown";
  return t(catalog, `v4.makePublic.${key}`);
}

/** An answer after which "Make public" is not offered again in this visit: the check decided, the team must approve, a dig, or no answer yet. */
function final(answer: Answer): boolean {
  return (answer.kind === "REFUSED" && answer.statement.outcome === "BLOCK") || answer.kind === "APPROVAL"
    || (answer.kind === "FAILURE" && (answer.failure.kind === "DIG" || answer.failure.kind === "UNKNOWN"));
}

/** A debate the team must approve first: the older page's panel to ask for approval, read when it is needed. */
function ApprovalRequired({ runId, client, catalog, publicCatalog }: Readonly<{
  runId: string; client: Client; catalog: MessageCatalog;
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
          onAsked={() => setReview((current) => current === null || current === undefined ? current
            : { ...current, state: "UNDER_REVIEW", may_ask: false, asks_used: current.asks_used === 0 ? 1 : 2 })} />
      ) : null}
    </div>
  );
}

function ResultBody({ result, runId, client, catalog, publicCatalog, kept }: Readonly<{
  result: Result; runId: string; client: Client; catalog: MessageCatalog; publicCatalog: MessageCatalog; kept: boolean;
}>) {
  const { answer, privateNow } = result;
  if (answer.kind === "REFUSED") return <V4PublishRefusal statement={answer.statement} privateNow={privateNow} catalog={catalog} kept={kept} />;
  if (answer.kind === "APPROVAL") {
    return (
      <div className="stack g12">
        <ApprovalRequired runId={runId} client={client} catalog={catalog} publicCatalog={publicCatalog} />
        <PrivateNow privateNow={privateNow} catalog={catalog} />
      </div>
    );
  }
  return (
    <div className="stack g12" data-publish-failure={answer.failure.kind}>
      <Note kind="bad">{failureLine(answer.failure, catalog)}</Note>
      {/* With no answer the check may still publish it: no line about where it stands now. */}
      {answer.failure.kind === "UNKNOWN" ? null : <PrivateNow privateNow={privateNow} catalog={catalog} />}
    </div>
  );
}

/** The one dialog of the press: the warning, the security check, the wait, the answer. */
function MakePublicDialog({ runId, phase, penName, client, catalog, publicCatalog, onPress, onClose, onConfirmed, returnFocusRef }: Readonly<{
  runId: string; phase: Phase; penName: string | null; client: Client; catalog: MessageCatalog; publicCatalog: MessageCatalog;
  onPress: () => void;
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
    if (phase.kind === "CONFIRM") dialog.current?.querySelector<HTMLElement>("[data-make-public-confirm]")?.focus();
    else if (phase.kind !== "WARN") title.current?.focus();
  }, [phase.kind]);
  const heading = warning ? t(catalog, "v4.makePublic.title")
    : phase.kind === "CHECKING" ? t(catalog, "v4.makePublic.checkingTitle")
      : phase.kind === "RESULT" && phase.result.answer.kind === "FAILURE" && phase.result.answer.failure.kind === "UNKNOWN"
        ? t(catalog, "v4.makePublic.noAnswerTitle") : t(catalog, "v4.makePublic.notPublishedTitle");
  return (
    <div className="scrim pd-scrim" data-make-public-scrim="">
      <div ref={dialog} tabIndex={-1} className="dlg stack g16" role="dialog" aria-modal="true" aria-labelledby={titleId} data-make-public-dialog=""
        data-make-public-step={phase.kind}>
        <div className="row g12 v4MakePublicHead">
          <Tile icon={warning || phase.kind === "CHECKING" ? "globe" : "lock"} kind={warning ? "ask" : phase.kind === "CHECKING" ? "pair" : "bad"} />
          <h2 ref={title} tabIndex={-1} className="h-sec grow v4MakePublicTitle" id={titleId}>{heading}</h2>
        </div>
        {warning ? (
          <Facts items={[
            { key: "anyone", icon: "globe", text: t(catalog, "v4.makePublic.anyone") },
            { key: "penName", icon: "user", text: <span data-make-public-pen-name="">{penName === null
              ? t(catalog, "v4.makePublic.penNameUnnamed") : t(catalog, "v4.makePublic.penName", { name: penName })}</span> },
            { key: "forGood", icon: "warn", kind: "bad", text: <span className="b">{t(catalog, "v4.makePublic.forGood")}</span> },
            { key: "ownWords", icon: "user", text: t(catalog, "v4.makePublic.ownWords") },
            { key: "check", icon: "search", text: t(catalog, "v4.makePublic.check") },
            { key: "others", icon: "users", text: t(catalog, "v4.makePublic.others") }
          ]} />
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
            <p className="sm t2">{t(catalog, "v4.makePublic.checkingNote")}</p>
          </div>
        ) : null}
        {phase.kind === "RESULT" ? <ResultBody result={phase.result} runId={runId} client={client} catalog={catalog} publicCatalog={publicCatalog}
          kept={phase.fromWait === true} /> : null}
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
 * is held when `holdRoom` (nothing under the head moves then); when it is not offered, nothing is drawn.
 */
export function V4MakePublic({ runId, catalog, publicCatalog = publicEnglish, client = contractClient, onPublished, onRemoved, placeRef, holdRoom = true, round = 0 }: Readonly<{
  runId: string; catalog: MessageCatalog; client?: Client;
  /** The `public` catalogue: the words of the older page's approval panel, which this page reuses. */
  publicCatalog?: MessageCatalog;
  onPublished: (visibility: PublishVisibility, because: MadePublicBecause) => void;
  onRemoved: () => void;
  placeRef: RefObject<HTMLDivElement | null>;
  holdRoom?: boolean;
  /** Another number each time something of the debate changed elsewhere: where it stands is read once more. */
  round?: number;
}>) {
  const [offered, setOffered] = useState<boolean | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "IDLE" });
  /** The debate's publishing wait as the server last said it: WAITING, or how the latest one ended (null: none to tell). */
  const [wait, setWait] = useState<PublishWait | null>(null);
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
  useHoldCodesCard(phase.kind !== "IDLE");
  /** The person closed the sign-in dialog, or signed in too long after the press: nothing was sent, and the mark is as it was. */
  const notSent = (): void => {
    setPhase({ kind: "IDLE" });
    setSaid(t(catalog, "v4.makePublic.cancelled"));
  };
  const isPublic = (read: RunVisibility | null): read is RunVisibility & { public_ref: string } => read?.state === "PUBLISHED" && read.public_ref !== null;

  useEffect(() => {
    let active = true;
    setOffered(null);
    // A debate public already is the page's own stage read's to show: nothing is said or moved here as the page opens.
    void readNow().then((read) => {
      if (!active) return;
      setOffered(read !== null && read.state === "PRIVATE" && read.may_publish === true);
      setWait(read?.publish_wait ?? null);
    });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once per debate.
  }, [client, runId]);

  // While publishing waits for its checks, where it stands is read again now and then: public, still waiting, or how the wait ended.
  const waiting = wait?.state === "WAITING";
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => {
      void readNow().then((read) => {
        if (!live.current || read === null) return;
        if (isPublic(read)) {
          onPublished({ state: "PUBLISHED", public_ref: read.public_ref }, "PUBLISHED");
          return;
        }
        setWait(read.publish_wait ?? null);
      });
    }, PUBLIC_STAGE_REREAD_MS);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read again only while it waits.
  }, [client, runId, waiting]);

  // The press, its dialog and its answer are this tab's: nothing changes under them, and each reads for itself.
  const newest = useRef({ round, idle: true });
  useEffect(() => {
    const before = newest.current.round;
    newest.current = { round, idle: phase.kind === "IDLE" };
    if (before === round) return;
    void readNow().then((read) => {
      // Public meanwhile: the page's own read of the stage shows it.
      if (!live.current || !newest.current.idle || read === null || isPublic(read)) return;
      setOffered(read.state === "PRIVATE" && read.may_publish === true);
      setWait(read.publish_wait ?? null);
    });
  });

  /** The warning opens on a fresh read: a debate made public meanwhile (another tab, an earlier press) is shown public instead. */
  const open = async (): Promise<void> => {
    setPhase({ kind: "OPENING" });
    backToOpener.current = true;
    setSaid("");
    const [read, account] = await Promise.all([
      throughSignIn(() => client.readRunVisibility(runId), { purpose: "CONFIRM", returnFocus: returnTo }).catch((failure: unknown) => (signInHasEnded(failure) ? "SIGNED_OUT" as const : null)),
      throughSignIn(() => client.readAccountEmail(), { purpose: "CONFIRM", returnFocus: returnTo }).catch(() => null)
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
      setOffered(false);
      return;
    }
    // A press made meanwhile (another tab) already waits for its checks: the mark says so instead of a second warning.
    if (read?.publish_wait?.state === "WAITING") {
      setWait(read.publish_wait);
      setPhase({ kind: "IDLE" });
      return;
    }
    setPenName(account?.pseudonym ?? null);
    setPhase({ kind: "WARN" });
  };

  /** "Stop waiting": the wait ends and nothing goes public; what the server says afterwards is what the mark shows. */
  const stop = async (): Promise<void> => {
    setStopping(true);
    setSaid("");
    const stopped = await throughSignIn(async () => client.cancelPublishWait(runId)).catch(() => null);
    const read = await readNow();
    if (!live.current) return;
    setStopping(false);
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

  const confirmed = async (result: ConfirmedSecurityAction): Promise<void> => {
    setPhase({ kind: "CHECKING" });
    backToOpener.current = false;
    setWaitHidden(false);
    // This press is the debate's latest: how an earlier wait ended is no longer what the mark says.
    setWait(null);
    setSaid(t(catalog, "v4.publicMark.BEING_CHECKED"));
    const confirmedAt = Date.now();
    const outcome = await publishDebate(client, runId, result.step_up_grant.token);
    if (!live.current) return;
    if (outcome.kind === "SIGNED_OUT") {
      setSaid("");
      setWaitHidden(false);
      const how = await askSignInAgain({ pressedAtMs: confirmedAt, purpose: "CONFIRM", returnFocus: returnTo });
      if (!live.current) return;
      backToOpener.current = true;
      if (how === "GO_ON") setPhase({ kind: "CONFIRM" });
      else if (how === "CANNOT_ASK") setPhase({ kind: "RESULT", result: { answer: { kind: "FAILURE", failure: { kind: "UNAUTHORIZED" } }, privateNow: true } });
      else notSent();
      return;
    }
    if (outcome.kind === "PUBLISHED") {
      onPublished(outcome.visibility, "PUBLISHED");
      return;
    }
    if (outcome.kind === "WAITING") {
      // A check could not run: nothing is public yet; the mark says it waits and goes public by itself when its checks pass.
      setWait({ state: "WAITING" });
      setWaitHidden(false);
      setPhase({ kind: "IDLE" });
      setSaid(t(catalog, "v4.makePublic.waiting"));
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
      onPublished({ state: "PUBLISHED", public_ref: read.public_ref }, "PUBLISHED");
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
    if (phase.kind === "WARN") setPhase({ kind: "IDLE" });
    else if (phase.kind === "CONFIRM") {
      setPhase({ kind: "IDLE" });
      setSaid(t(catalog, "v4.makePublic.cancelled"));
    } else if (phase.kind === "CHECKING") setWaitHidden(true);
    else if (phase.kind === "RESULT") setPhase(phase.fromWait === true ? { kind: "IDLE" } : { kind: "DONE", result: phase.result });
  };

  if (offered === false) return null;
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
  const waitingNow = waiting && !checking;
  const last = phase.kind === "DONE" ? phase.result : null;
  const pressable = phase.kind === "IDLE" || phase.kind === "OPENING" || (last !== null && !final(last.answer));
  const dialogShown = phase.kind === "WARN" || phase.kind === "CONFIRM" || phase.kind === "RESULT" || (checking && !waitHidden);
  // How the latest wait ended without publishing, while no newer press says more; its reasons open as a press's answer would.
  const ended = wait !== null && wait.state !== "WAITING" && !checking && last === null ? wait : null;
  const endedAnswer: Answer | null = ended?.state === "REFUSED" ? { kind: "REFUSED", statement: ended.statement }
    : ended?.state === "APPROVAL_REQUIRED" ? { kind: "APPROVAL" } : null;
  return (
    <div ref={placeRef} tabIndex={-1} className="v4MarkPlace" data-mark-place="" data-make-public="">
      <div className="pd-by mp-sNoPrint v4PublicMark" data-public-stage={checking ? "BEING_CHECKED" : waitingNow ? "WAITING_FOR_CHECKS" : "PRIVATE"}>
        <div className="pd-byW">
          <Tile icon={checking || waitingNow ? "globe" : "lock"} kind="pair" size="sm" />
          {checking ? (
            <p className="sm t2 row g8"><State kind="run">{t(catalog, "v4.publicMark.BEING_CHECKED")}</State></p>
          ) : waitingNow ? (
            <p className="sm t2 row g8" data-make-public-waiting="">
              <State kind="run">{t(catalog, "v4.makePublic.waiting")}</State>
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
              {last?.answer.kind === "REFUSED" ? (
                <button type="button" className="link mp-sLinkBtn" data-make-public-why=""
                  onClick={() => { backToOpener.current = false; setPhase({ kind: "RESULT", result: last }); }}>{t(catalog, "v4.makePublic.why")}</button>
              ) : null}
              {endedAnswer !== null ? (
                <button type="button" className="link mp-sLinkBtn" data-make-public-why=""
                  onClick={() => { backToOpener.current = false; setPhase({ kind: "RESULT", result: { answer: endedAnswer, privateNow: true }, fromWait: true }); }}>
                  {t(catalog, "v4.makePublic.why")}</button>
              ) : null}
            </p>
          )}
        </div>
        {ended === null ? null : <p className="sm t2" data-make-public-wait-ended={ended.state}>{t(catalog, `v4.makePublic.waitEnded.${ended.state}`)}</p>}
      </div>
      <span className="sr" role="status" data-make-public-said="">{said}</span>
      {dialogShown ? (
        <MakePublicDialog runId={runId} phase={phase} penName={penName} client={client} catalog={catalog} publicCatalog={publicCatalog}
          onPress={() => setPhase({ kind: "CONFIRM" })} onClose={close} onConfirmed={(result) => void confirmed(result)} returnFocusRef={returnTo} />
      ) : null}
    </div>
  );
}
