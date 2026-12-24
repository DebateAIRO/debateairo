"use client";

import * as React from "react";
import { ContractHttpError, SENSITIVE_DATA_CONSENT_REQUIRED, type ContractClient } from "@debateai/contract";
import { backdropCloseHandler, useModalSurface } from "@/components/consent/modalSemantics";
import { useHideOutside } from "@/components/dialogSurface";
import { Facts, I, Tile } from "@/components/ui/kit";
import { contractClient } from "@/lib/contractClient";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { throughSignIn } from "@/lib/signInAgain";
import { signInHasEnded } from "@/lib/signInEnded";

type ConsentClient = Pick<ContractClient, "readSensitiveDataConsent" | "giveSensitiveDataConsent">;

/** True when a debate was refused because the account has not agreed yet. */
export function isSensitiveDataConsentRefusal(failure: unknown): boolean {
  return failure instanceof ContractHttpError && failure.status === 403
    && failure.serverCode === SENSITIVE_DATA_CONSENT_REQUIRED;
}

/**
 * Sensitive-data consent (V's ruling of 2026-09-29). Before the first debate a person starts,
 * they agree — once — that the sensitive information they choose to put in their own questions
 * may be processed to run their debates. Agree, and the debate starts. Decline, and it does not;
 * the screen comes back the next time they try. The API enforces the same rule on
 * `POST /v1/asks`, so this screen is the explanation, never the only lock.
 *
 * `ensureConsent()` resolves `true` when the account has agreed (now or before) and `false`
 * when the person declined or the answer could not be saved. With a sign-in that has ended it resolves `true` unasked: the debate's own
 * request asks for the sign-in, and the API refuses it for a missing consent (`known: "required"`), as it refuses every reading by an AI.
 * `dialog` is rendered by the caller.
 *
 * `returnFocusRef` names where keyboard focus goes when the screen closes and the control that
 * opened it can no longer hold focus: a press of Start disables Start for as long as the screen is
 * up, so the browser has already dropped focus to the page. Callers pass their question field, so
 * declining (or Escape) leaves the person where they can edit the question.
 */
export function useSensitiveDataConsent({
  catalog,
  locale,
  client = contractClient,
  returnFocusRef
}: Readonly<{
  catalog: MessageCatalog;
  locale: string;
  client?: ConsentClient;
  returnFocusRef?: React.RefObject<HTMLElement | null>;
}>): Readonly<{
  ensureConsent: (options?: Readonly<{ known?: "required" }>) => Promise<boolean>;
  declined: boolean;
  dialog: React.ReactElement | null;
}> {
  const given = React.useRef(false);
  const pending = React.useRef<((agreed: boolean) => void) | null>(null);
  const [open, setOpen] = React.useState(false);
  const [declined, setDeclined] = React.useState(false);

  const settle = (agreed: boolean): void => {
    setOpen(false);
    setDeclined(!agreed);
    const resolve = pending.current;
    pending.current = null;
    resolve?.(agreed);
  };

  const ensureConsent = async (options?: Readonly<{ known?: "required" }>): Promise<boolean> => {
    if (options?.known === "required") given.current = false;
    if (given.current) return true;
    if (options?.known !== "required") {
      try {
        if ((await client.readSensitiveDataConsent()).status === "given") {
          given.current = true;
          return true;
        }
      } catch (failure) {
        // The sign-in has ended, so the account cannot say. The debate goes on to the API, whose refusal asks for the sign-in and which then
        // says itself whether the consent is missing: one asking, and nobody agrees again to what they agreed to long ago.
        if (signInHasEnded(failure)) return true;
        // Unknown: show the screen. Agreeing again changes nothing on the server.
      }
    }
    setDeclined(false);
    setOpen(true);
    return new Promise<boolean>((resolve) => { pending.current = resolve; });
  };

  const agree = async (): Promise<void> => {
    await throughSignIn(() => client.giveSensitiveDataConsent(locale));
    given.current = true;
    settle(true);
  };

  const dialog = open ? (
    <SensitiveDataConsentDialog
      catalog={catalog}
      onAgree={agree}
      onDecline={() => settle(false)}
      returnFocusRef={returnFocusRef}
    />
  ) : null;
  return { ensureConsent, declined, dialog };
}

export function SensitiveDataConsentDialog({
  catalog,
  onAgree,
  onDecline,
  returnFocusRef
}: Readonly<{
  catalog: MessageCatalog;
  onAgree: () => Promise<void>;
  onDecline: () => void;
  /** Where focus goes on close when the opener can no longer hold it (see the hook above). */
  returnFocusRef?: React.RefObject<HTMLElement | null>;
}>): React.ReactElement {
  const scrimRef = React.useRef<HTMLDivElement | null>(null);
  const dialogRef = React.useRef<HTMLElement | null>(null);
  const agreeRef = React.useRef<HTMLElement | null>(null);
  const [busy, setBusy] = React.useState(false);
  const saving = React.useRef(false);
  const [failed, setFailed] = React.useState(false);
  // Esc, the backdrop and "I don't agree" all decline: no dismissal can agree on anyone's behalf. While "I agree" is
  // saving, Esc does nothing: the consent would be saved anyway (keyboard audit 2026-11-12).
  useHideOutside(dialogRef);
  useModalSurface(true, { containerRef: dialogRef, initialFocusRef: agreeRef, onClose: busy ? () => undefined : onDecline, returnFocusRef });

  async function agree(): Promise<void> {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setFailed(false);
    try {
      await onAgree();
    } catch {
      saving.current = false;
      setFailed(true);
      setBusy(false);
    }
  }

  // The design's ConsentSensitive (25-gates): the orange tile says "you are asked to decide", the four points are small fact
  // cards (blue: we tell you; orange: we ask you), and the sentence being agreed to sits on the orange tint.
  return (
    <div
      className="scrim gt-scrim rise gt-in"
      ref={scrimRef}
      // A click outside while "I agree" is saving declines nothing either, for the same reason as Esc above.
      onClick={(event) => { if (!busy) backdropCloseHandler(scrimRef.current, onDecline)(event); }}
    >
      <div
        className="dlg gt-dlg gt-wc crest lit"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sensitive-consent-title"
        aria-describedby="sensitive-consent-lede"
        data-dialog="sensitive-data-consent"
        ref={(node) => { dialogRef.current = node; }}
      >
        <div className="gt-head">
          <Tile icon="shield" kind="ask" size="lg" />
          <div className="stack g4">
            <p className="sm mut" data-part="eyebrow">{t(catalog, "home.sensitiveConsent.eyebrow")}</p>
            <h2 id="sensitive-consent-title" className="h-sec">{t(catalog, "home.sensitiveConsent.title")}</h2>
          </div>
        </div>
        <p id="sensitive-consent-lede" className="t2">{t(catalog, "home.sensitiveConsent.lede")}</p>
        <Facts cols="two" items={[
          { icon: "lock", text: t(catalog, "home.sensitiveConsent.pointPurpose") },
          { icon: "send", text: t(catalog, "home.sensitiveConsent.pointModels") },
          { icon: "users", kind: "ask", text: t(catalog, "home.sensitiveConsent.pointOthers") },
          { icon: "trash", text: t(catalog, "home.sensitiveConsent.pointDelete") }
        ]} />
        <p className="say q" data-part="statement">{t(catalog, "home.sensitiveConsent.statement")}</p>
        <p className="sm">
          <a className="link" href="/privacy" target="_blank" rel="noopener">{t(catalog, "home.sensitiveConsent.privacyLink")}</a>
        </p>
        {failed ? (
          <p className="err" role="alert"><I.warn /><span>{t(catalog, "home.sensitiveConsent.failed")}</span></p>
        ) : null}
        {/* Design Document v2 (20a): "I agree" leads, the outlined "I don't agree" follows, both at the start. */}
        <div className="gt-acts">
          <button
            type="button"
            className="btn"
            data-part="agree"
            onClick={() => { void agree(); }}
            // aria-disabled, not disabled: a disabled button drops focus out of the open modal, and a failed save
            // must leave the person on it, beside the alert (keyboard audit 2026-11-12).
            aria-disabled={busy ? "true" : undefined}
            ref={(node) => { agreeRef.current = node; }}
          >
            {t(catalog, "home.sensitiveConsent.agree")}
          </button>
          <button type="button" className="btn out" data-part="decline" onClick={onDecline} disabled={busy}>
            {t(catalog, "home.sensitiveConsent.decline")}
          </button>
        </div>
      </div>
    </div>
  );
}
