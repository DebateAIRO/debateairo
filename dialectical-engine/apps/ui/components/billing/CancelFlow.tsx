"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ContractHttpError, type ContractClient } from "@debateai/contract";
import { Note, Says, Tile } from "@/components/ui/kit";
import { contractClient } from "@/lib/contractClient";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import billingEnglish from "@/messages/en/billing.json";

export type CancelClient = Pick<ContractClient, "requestCancelLink" | "cancelByToken">;

const TOKEN_FRAGMENT = /^#token=([A-Za-z0-9_-]{43})$/;

/** W10 (P2-M19, 429): both public routes share A25's hourly per-network budget; anything else is "try again". */
function failureKey(failure: unknown): string {
  return failure instanceof ContractHttpError && failure.serverCode === "ADMISSION_RATE_LIMITED"
    ? "billing.checkout.rateLimited" : "billing.checkout.genericError";
}

/** Reads the one-time token from the fragment (never the query) and takes it out of the address bar at once. */
export function readCancelToken(
  location: Pick<Location, "hash" | "pathname" | "search">,
  history: Pick<History, "replaceState">
): string | null {
  const match = TOKEN_FRAGMENT.exec(location.hash);
  if (match === null) return null;
  history.replaceState(null, "", `${location.pathname}${location.search}`);
  return match[1]!;
}

export function CancelFlow({
  catalog = billingEnglish,
  client = contractClient
}: Readonly<{ catalog?: MessageCatalog; client?: CancelClient }>) {
  const [stage, setStage] = useState<"EMAIL" | "CONFIRM" | "SENT" | "DONE">("EMAIL");
  const [token, setToken] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [messageKey, setMessageKey] = useState<string | null>(null);

  useEffect(() => {
    const found = readCancelToken(window.location, window.history);
    if (found !== null) {
      setToken(found);
      setStage("CONFIRM");
    }
  }, []);

  async function send(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setMessageKey(null);
    try {
      await client.requestCancelLink(email.trim());
      setStage("SENT");
    } catch (failure) {
      setMessageKey(failureKey(failure));
    } finally {
      setBusy(false);
    }
  }

  async function confirm(): Promise<void> {
    if (token === null) return;
    setBusy(true);
    setMessageKey(null);
    try {
      await client.cancelByToken(token);
      setToken(null);
      setStage("DONE");
    } catch (failure) {
      if (failure instanceof ContractHttpError && failure.serverCode === "CANCEL_LINK_INVALID") {
        // P13: unknown, used or expired. The page offers a new link at once.
        setToken(null);
        setStage("EMAIL");
        setMessageKey("billing.cancelPage.linkInvalid");
      } else if (failure instanceof ContractHttpError && failure.serverCode === "NOTHING_TO_CANCEL") {
        // W10 (P2-M18): the token is spent, but its plan was already cancelled, ended, paused by a dispute or
        // replaced by a newer one; nothing changed. The page never says "your plan is cancelled" nor that the account
        // has no plan: it says only what this link did and keeps the email form with its Settings link.
        setToken(null);
        setStage("EMAIL");
        setMessageKey("billing.cancelPage.nothingToCancel");
      } else {
        // A network or server failure, or the hourly limit, spends nothing: the same button may be pressed again.
        setMessageKey(failureKey(failure));
      }
    } finally {
      setBusy(false);
    }
  }

  const label = t(catalog, "billing.cancelPage.title");
  const alert = messageKey === null ? null : <Note kind="bad" role="alert">{t(catalog, messageKey)}</Note>;
  // The design (45-plans.js Cancel, CancelSent, CancelConfirm, CancelDone): asking for the link is a lit form under the
  // title, with the refund rule as a note under it; every other step is one statement card. Cancelling is something a
  // person is asked to decide, so its marks are orange; nothing here is red, because the plan is kept until the end of
  // the month that was paid for. The heading names the step.
  return (
    <section aria-labelledby="cancel-title">
      {stage === "CONFIRM" ? (
        <>
          <Says icon="help" kind="ask" tag="h1" id="cancel-title" title={t(catalog, "billing.cancelPage.confirmTitle")}
            text={t(catalog, "billing.cancelPage.confirmLede")}
            acts={(
              <button type="button" className="btn pcn-flat" disabled={busy} onClick={() => { void confirm(); }}>
                {t(catalog, "billing.cancelPage.confirm")}
              </button>
            )} />
          {alert === null ? null : <div className="pcn-col pcn-after">{alert}</div>}
        </>
      ) : null}
      {stage === "DONE" ? (
        <div role="status" aria-live="polite">
          <Says icon="tick" kind="done" label={label} tag="h1" id="cancel-title"
            title={t(catalog, "billing.cancelPage.doneTitle")} text={t(catalog, "billing.cancelPage.doneText")} />
        </div>
      ) : null}
      {stage === "SENT" ? (
        <div role="status" aria-live="polite">
          <Says icon="mail" kind="tell" label={label} tag="h1" id="cancel-title"
            title={t(catalog, "billing.cancelPage.sentTitle")} text={t(catalog, "billing.cancelPage.sentText")} />
        </div>
      ) : null}
      {stage === "EMAIL" ? (
        <>
          <div className="pageHead">
            <h1 id="cancel-title" className="h-page">{label}</h1>
            <p className="lead pcn-text">{t(catalog, "billing.cancelPage.ledeKeep")}</p>
          </div>
          <div className="pcn-col">
            {alert}
            <form className="panel lg lit crest pcn-form" method="post" action="/cancel" onSubmit={(event) => { void send(event); }}>
              <div className="pcn-ask">
                <Tile icon="mail" kind="ask" />
                <p>{t(catalog, "billing.cancelPage.ledeAsk")}</p>
              </div>
              <div className="field">
                <label className="label" htmlFor="cancel-email">{t(catalog, "billing.cancelPage.email")}</label>
                <input className="input" id="cancel-email" type="email" autoComplete="email" value={email}
                  onChange={(event) => setEmail(event.target.value)} required aria-invalid="false" />
              </div>
              <button type="submit" className="btn pcn-flat" disabled={busy}>{t(catalog, "billing.cancelPage.send")}</button>
              <p className="sm"><a className="link" href="/settings">{t(catalog, "billing.cancelPage.signedInHint")}</a></p>
            </form>
            <Note kind="tell">{t(catalog, "billing.cancelPage.ledeRefund")}</Note>
          </div>
        </>
      ) : null}
    </section>
  );
}
