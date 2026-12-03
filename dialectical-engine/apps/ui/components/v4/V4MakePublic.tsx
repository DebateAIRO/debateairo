"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { ContractClient, PublicationPartKind, PublicationRefusalStatement, PublicationReviewState } from "@debateai/contract";
import { contractClient } from "@/lib/api";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { focusIsLost } from "@/lib/focusGuard";
import { publishDebate, rememberPublishReturn, type PublishFailure, type PublishVisibility } from "@/lib/publication/publishDebate";
import type { ConfirmedSecurityAction } from "@/lib/securityConfirmation";
import { useSelectedAuthCatalog } from "@/components/AuthShell";
import { SecurityConfirmation, type SecurityConfirmationClient } from "@/components/auth/SecurityConfirmation";
import { useHideOutside } from "@/components/dialogSurface";
import { useModalSurface } from "@/components/consent/modalSemantics";
import { PublicationReviewPanel } from "@/components/PublicationReviewPanel";
import { Facts, Note, State, Tile } from "@/components/ui/kit";
import publicEnglish from "@/messages/en/public.json";

/*
 * "Make public" on the owner's own debate page, beside the quiet "Private" mark in the head: the place the "Public" mark takes once the
 * debate is public, so nothing moves when it changes. The page draws it only for the owner's own finished, private debate that is not a dig
 * and did not run on Free (a Free debate goes public by itself). The press is the publish route as it is (lib/publication/publishDebate.ts,
 * shared with the older debate page): first a warning in the site's dialog, whose Cancel holds focus at first and which Escape closes;
 * nothing is sent before its "Make public" is pressed. Then the security check (a step-up grant), then the publish, which runs both checks
 * inside its one request. While it runs the mark says it is being checked; its answer is said here, in this page's words.
 */

type Client = Pick<ContractClient, "publishRun" | "readRunVisibility" | "readPublicationReview" | "requestPublicationReview"> & SecurityConfirmationClient;

type Phase =
  | Readonly<{ kind: "IDLE" }>
  | Readonly<{ kind: "WARN" }>
  | Readonly<{ kind: "CONFIRM" }>
  | Readonly<{ kind: "CHECKING" }>
  | Readonly<{ kind: "FAILED"; failure: PublishFailure }>
  | Readonly<{ kind: "CANCELLED" }>
  | Readonly<{ kind: "NOT_CONFIRMED" }>;

const PARTS: readonly PublicationPartKind[] = ["QUESTION", "SUMMARY", "ARGUMENTS", "REVIEWS", "STORY"];

function partNames(parts: readonly PublicationPartKind[], catalog: MessageCatalog): string {
  return PARTS.filter((part) => parts.includes(part)).map((part) => t(catalog, `v4.makePublic.part.${part}`)).join("; ");
}

/**
 * What the publication check decided, in this page's words: what it found (content that breaks the rules, personal details, or both; a
 * doubt is "could not confirm"), where, on what ground, that an automated check decided it, that the debate stays private and unchanged,
 * and how to ask a person to look at it.
 */
export function V4PublishRefusal({ statement, catalog }: Readonly<{ statement: PublicationRefusalStatement; catalog: MessageCatalog }>) {
  const personalOnly = statement.ground === "PERSONAL_DATA";
  const personal = statement.personal_details?.parts ?? null;
  const lines: { key: string; text: string; icon: "search" | "user" }[] = [];
  if (!personalOnly) {
    lines.push({ key: "rules", icon: "search", text: t(catalog, `v4.makePublic.refused.rules.${statement.outcome}`) });
  }
  if (personal !== null) {
    lines.push({ key: "personal", icon: "user", text: t(catalog, `v4.makePublic.refused.personal.${statement.outcome}`, { parts: partNames(personal, catalog) }) });
  }
  return (
    <div className="stack g12" role="status" data-publish-refused={statement.outcome} data-publish-ground={statement.ground}>
      <p className="b">{t(catalog, "v4.makePublic.refused.title")}</p>
      <Facts items={lines.map((line) => ({ key: line.key, icon: line.icon, kind: "bad", text: line.text }))} />
      {personalOnly ? null : (
        <div className="stack g4 sm" data-publish-refused-where="">
          <p>{t(catalog, "v4.makePublic.refused.where", { parts: partNames(statement.parts, catalog) })}</p>
          <p className="t2">{t(catalog, "v4.makePublic.refused.groundTerms")}</p>
          {statement.ground === "TERMS_AND_POSSIBLY_ILLEGAL" ? <p className="t2">{t(catalog, "v4.makePublic.refused.groundIllegal")}</p> : null}
        </div>
      )}
      {personal === null ? null : <p className="sm t2" data-publish-refused-personal-ground="">{t(catalog, "v4.makePublic.refused.groundPersonal")}</p>}
      <Facts items={[
        { key: "automated", icon: "user", text: t(catalog, "v4.makePublic.refused.automated") },
        { key: "private", icon: "lock", text: t(catalog, "v4.makePublic.refused.stillPrivate") }
      ]} />
      <p className="sm t2">{t(catalog, "v4.makePublic.refused.appeal")}</p>
    </div>
  );
}

/** The warning, then the security check, in one dialog over the page. Cancel holds focus at first; Escape and Cancel close it. */
function MakePublicDialog({ runId, confirming, client, catalog, onPress, onCancel, onConfirmed, onError, onBeforeProvider, returnFocusRef }: Readonly<{
  runId: string; confirming: boolean; client: Client; catalog: MessageCatalog;
  /** Where focus goes when the dialog closes, when the control that opened it did not keep focus (a press in Safari focuses nothing). */
  returnFocusRef: React.RefObject<HTMLElement | null>;
  onPress: () => void; onCancel: () => void; onConfirmed: (result: ConfirmedSecurityAction) => void; onError: () => void;
  onBeforeProvider: () => void;
}>) {
  const { locale } = useChromeI18n();
  const authCatalog = useSelectedAuthCatalog(locale);
  const titleId = useId();
  const dialog = useRef<HTMLDivElement | null>(null);
  const cancel = useRef<HTMLButtonElement | null>(null);
  useHideOutside(dialog);
  useModalSurface(true, { containerRef: dialog, initialFocusRef: cancel, onClose: onCancel, returnFocusRef });
  // The security check takes the dialog's place under the warning: focus goes to it, so it is read out and the next Tab is its first way.
  useEffect(() => {
    if (confirming) dialog.current?.querySelector<HTMLElement>("[data-make-public-confirm]")?.focus();
  }, [confirming]);
  return (
    <div className="scrim pd-scrim" data-make-public-scrim="">
      <div ref={dialog} tabIndex={-1} className="dlg stack g16" role="dialog" aria-modal="true" aria-labelledby={titleId} data-make-public-dialog="">
        <div className="row g12 v4MakePublicHead">
          <Tile icon="globe" kind="ask" />
          <h2 className="h-sec grow v4MakePublicTitle" id={titleId}>{t(catalog, "v4.makePublic.title")}</h2>
        </div>
        <Facts items={[
          { key: "anyone", icon: "globe", text: t(catalog, "v4.makePublic.anyone") },
          { key: "forGood", icon: "warn", kind: "bad", text: <span className="b">{t(catalog, "v4.makePublic.forGood")}</span> },
          { key: "ownWords", icon: "user", text: t(catalog, "v4.makePublic.ownWords") },
          { key: "check", icon: "search", text: t(catalog, "v4.makePublic.check") },
          { key: "others", icon: "users", text: t(catalog, "v4.makePublic.others") }
        ]} />
        {confirming ? (
          <div className="stack g12" tabIndex={-1} data-make-public-confirm="" aria-label={t(authCatalog, "auth.security.title")}>
            <p className="b">{t(authCatalog, "auth.security.title")}</p>
            <SecurityConfirmation catalog={authCatalog} client={client} authorization={{ action: "PUBLISH", target_run_id: runId }}
              onConfirmed={onConfirmed} onCancel={onCancel} onError={onError} onBeforeProviderRedirect={onBeforeProvider} />
          </div>
        ) : (
          <div className="row end g8">
            <button ref={cancel} type="button" className="btn out" onClick={onCancel} data-make-public-cancel="">{t(catalog, "v4.makePublic.cancel")}</button>
            <button type="button" className="btn" onClick={onPress} data-make-public-press="">{t(catalog, "v4.makePublic.confirm")}</button>
          </div>
        )}
      </div>
    </div>
  );
}

/** A refusal that leaves nothing to retry in this visit: the check decided, or the debate is gone or a dig. */
function final(failure: PublishFailure): boolean {
  return (failure.kind === "REFUSED" && failure.statement.outcome === "BLOCK") || failure.kind === "REMOVED" || failure.kind === "DIG"
    || failure.kind === "APPROVAL_REQUIRED";
}

function failureLine(failure: PublishFailure, catalog: MessageCatalog): string | null {
  switch (failure.kind) {
    case "CHECK_UNAVAILABLE": return t(catalog, "v4.makePublic.unavailable");
    case "LIMIT": return t(catalog, "v4.makePublic.limit");
    case "REMOVED": return t(catalog, "v4.makePublic.removed");
    case "UNAUTHORIZED": return t(catalog, "v4.makePublic.notConfirmed");
    case "DIG": case "UNKNOWN": return t(catalog, "v4.makePublic.unknown");
    default: return null;
  }
}

/** A debate the team must approve first: what the older page offers there, its panel to ask for approval, read when it is needed. */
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
  return (
    <div className="stack g12" data-publish-approval="">
      {/* The panel opens with the same news in its own heading; this line says it while the panel is read, or when it cannot be. */}
      {review !== null && review !== undefined && review.flagged ? null : <Note kind="ask" role="status">{t(catalog, "v4.makePublic.approval")}</Note>}
      {review !== null && review !== undefined && review.flagged ? (
        <PublicationReviewPanel runId={runId} state={review} client={client} catalog={publicCatalog}
          onAsked={() => setReview((current) => current === null || current === undefined ? current
            : { ...current, state: "UNDER_REVIEW", may_ask: false, asks_used: current.asks_used === 0 ? 1 : 2 })} />
      ) : null}
    </div>
  );
}

/**
 * The quiet "Private" mark with "Make public", and what the press led to. `onPublished` hands the page the new visibility (the mark then
 * becomes "Public", and the head gains the public debate's parts); focus stays in the mark's place (`placeRef`).
 */
export function V4MakePublic({ runId, catalog, publicCatalog = publicEnglish, client = contractClient, onPublished, placeRef }: Readonly<{
  runId: string; catalog: MessageCatalog; client?: Client;
  /** The `public` catalogue: the words of the older page's approval panel, which this page reuses. */
  publicCatalog?: MessageCatalog;
  onPublished: (visibility: PublishVisibility) => void;
  placeRef: React.RefObject<HTMLElement | null>;
}>) {
  const [phase, setPhase] = useState<Phase>({ kind: "IDLE" });
  // As the older page's card does, the control reads the debate's visibility itself and offers the press only on a private debate that is
  // not a dig and has no stage of its own; a read that fails offers nothing, and nothing is said about the debate's state.
  const [publishable, setPublishable] = useState<boolean | null>(null);
  useEffect(() => {
    let active = true;
    setPublishable(null);
    void Promise.resolve().then(() => client.readRunVisibility(runId)).then(
      (visibility) => { if (active) setPublishable(visibility.state === "PRIVATE" && visibility.dig !== true && visibility.public_stage === undefined); },
      () => { if (active) setPublishable(false); }
    );
    return () => { active = false; };
  }, [client, runId]);
  const opener = useRef<HTMLButtonElement | null>(null);
  const [said, setSaid] = useState("");
  /** Focus goes to the mark's place once the dialog has gone (the press) or the answer is drawn, if nothing holds it then. */
  const [refocus, setRefocus] = useState(0);
  useEffect(() => {
    if (refocus === 0 || !focusIsLost()) return;
    placeRef.current?.focus();
  }, [refocus, placeRef]);
  const close = (next: Phase): void => {
    setPhase(next);
    setRefocus((count) => count + 1);
  };
  const confirmed = async (result: ConfirmedSecurityAction): Promise<void> => {
    close({ kind: "CHECKING" });
    setSaid(t(catalog, "v4.publicMark.BEING_CHECKED"));
    const outcome = await publishDebate(client, runId, result.step_up_grant.token);
    if (outcome.kind === "PUBLISHED") {
      setSaid(t(catalog, "v4.makePublic.published"));
      setPhase({ kind: "IDLE" });
      onPublished(outcome.visibility);
      setRefocus((count) => count + 1);
      return;
    }
    setSaid("");
    close({ kind: "FAILED", failure: outcome });
  };
  const failure = phase.kind === "FAILED" ? phase.failure : null;
  const held = phase.kind === "CHECKING";
  const offered = !held && (failure === null || !final(failure));
  if (publishable !== true) return null;
  let answer: ReactNode = null;
  if (phase.kind === "CANCELLED") answer = <p className="sm t2" role="status">{t(catalog, "v4.makePublic.cancelled")}</p>;
  else if (phase.kind === "NOT_CONFIRMED") answer = <Note kind="bad" role="status">{t(catalog, "v4.makePublic.notConfirmed")}</Note>;
  else if (failure?.kind === "REFUSED") answer = <V4PublishRefusal statement={failure.statement} catalog={catalog} />;
  else if (failure?.kind === "APPROVAL_REQUIRED") answer = <ApprovalRequired runId={runId} client={client} catalog={catalog} publicCatalog={publicCatalog} />;
  else if (failure !== null) answer = <Note kind="bad" role="status">{failureLine(failure, catalog)}</Note>;
  return (
    <div className="stack g12" data-make-public="">
      <div className="pd-by mp-sNoPrint v4PublicMark" data-public-stage={held ? "BEING_CHECKED" : "PRIVATE"}>
        <div className="pd-byW">
          <Tile icon={held ? "globe" : "lock"} kind="pair" size="sm" />
          {held ? (
            <p className="sm t2 row g8">
              <State kind="run">{t(catalog, "v4.publicMark.BEING_CHECKED")}</State>
            </p>
          ) : (
            <p className="sm t2 row g8">
              <span className="b v4PublicMarkWord">{t(catalog, "v4.makePublic.private")}</span>
              {offered ? (
                <button ref={opener} type="button" className="link mp-sLinkBtn" data-make-public-open=""
                  onClick={() => setPhase({ kind: "WARN" })}>{t(catalog, "v4.makePublic.open")}</button>
              ) : null}
            </p>
          )}
        </div>
      </div>
      {held ? <p className="sm t2" data-make-public-checking="">{t(catalog, "v4.makePublic.checkingNote")}</p> : null}
      <span className="sr" role="status" data-make-public-said="">{said}</span>
      {answer}
      {phase.kind === "WARN" || phase.kind === "CONFIRM" ? (
        <MakePublicDialog
          runId={runId}
          confirming={phase.kind === "CONFIRM"}
          client={client}
          catalog={catalog}
          onPress={() => setPhase({ kind: "CONFIRM" })}
          // Escape or Cancel before the press sends nothing; a security check left unfinished sends nothing either. "Make public" is still
          // there then, and the dialog gives focus back to it.
          onCancel={() => setPhase(phase.kind === "CONFIRM" ? { kind: "CANCELLED" } : { kind: "IDLE" })}
          onConfirmed={(result) => void confirmed(result)}
          onError={() => setPhase({ kind: "NOT_CONFIRMED" })}
          onBeforeProvider={() => rememberPublishReturn(runId, `/v4/debate/${encodeURIComponent(runId)}`)}
          returnFocusRef={opener}
        />
      ) : null}
    </div>
  );
}
