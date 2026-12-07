"use client";

import { FormEvent, useEffect, useState } from "react";
import { ContractHttpError, type ContractClient } from "@debateai/contract";
import { AgeConfirmBox } from "@/components/auth/AgeConfirmBox";
import { I, Note } from "@/components/ui/kit";
import { contractClient } from "@/lib/contractClient";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { safeReturnPath } from "@/lib/returnPath";
import authEnglish from "@/messages/en/auth.json";

type AgeConfirmationClient = Pick<ContractClient, "confirmAge" | "readAgeConfirmation">;

function continueToDestination(): void {
  window.location.assign(safeReturnPath(new URLSearchParams(window.location.search).get("next")));
}

/**
 * The one-time age check for accounts created before sign-up asked about age: the same
 * required "I am 18 or over." box as sign-up, empty at first, and one Confirm button. Once it
 * is recorded the reader continues to where they were going.
 */
export function AgeConfirmationFlow({
  catalog = authEnglish,
  client = contractClient,
  onConfirmed = continueToDestination,
  onSignedOut = () => window.location.replace("/login")
}: Readonly<{
  catalog?: MessageCatalog;
  client?: AgeConfirmationClient;
  onConfirmed?: () => void;
  onSignedOut?: () => void;
}>) {
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [ageError, setAgeError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /* Arriving here without owing the check (already confirmed, or signed out) moves on. */
  useEffect(() => {
    let active = true;
    client.readAgeConfirmation().then(
      (status) => { if (active && status.status === "confirmed") onConfirmed(); },
      (failure: unknown) => {
        if (active && failure instanceof ContractHttpError && failure.status === 401) onSignedOut();
      }
    );
    return () => { active = false; };
  }, [client, onConfirmed, onSignedOut]);

  async function confirm(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!ageConfirmed) {
      setAgeError(t(catalog, "auth.age.required"));
      event.currentTarget.querySelector<HTMLElement>("[name=age-confirmed]")?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await client.confirmAge();
      onConfirmed();
    } catch (failure) {
      // A session that ended meanwhile signs in again; any other failure can be tried again.
      if (failure instanceof ContractHttpError && (failure.status === 401 || failure.status === 409)) {
        onSignedOut();
        return;
      }
      setError(t(catalog, "auth.ageCheck.failed"));
    } finally {
      setBusy(false);
    }
  }

  // The design's AgeCheck (25-gates): a page of the app (the bar and the one-line footer around it, no quota ring), the form
  // in the one lit panel, its head asking (orange), and what is kept as a blue notice under the box.
  return (
    <div className="main slim" data-no-quota="">
      <div className="pageHead"><h1 className="h-page">{t(catalog, "auth.ageCheck.title")}</h1></div>
      {/* The design shows no small label above the heading; "One-time check" names the form for screen readers instead. */}
      <form className="panel lg lit crest stack g24" data-form="age-confirmation" aria-label={t(catalog, "auth.ageCheck.eyebrow")}
        aria-busy={busy} noValidate onSubmit={confirm}>
        <div className="say au-agree consentGroup">
          <AgeConfirmBox
            idPrefix="age-check"
            catalog={catalog}
            checked={ageConfirmed}
            onChange={(next) => {
              setAgeConfirmed(next);
              setAgeError(null);
            }}
            disabled={busy}
            error={ageError}
          />
        </div>
        <Note kind="tell" icon="lock"><p>{t(catalog, "auth.ageCheck.description")}</p></Note>
        {error ? <p className="err" role="alert"><I.warn /><span>{error}</span></p> : null}
        <button className="btn" type="submit" disabled={busy}>
          {busy ? t(catalog, "auth.login.checking") : t(catalog, "auth.ageCheck.confirm")}
        </button>
      </form>
    </div>
  );
}
