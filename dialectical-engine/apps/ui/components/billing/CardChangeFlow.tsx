"use client";

import { useCaretAtEnd } from "./useCaretAtEnd";
import { useEffect, useRef, useState, type JSX } from "react";
import { ContractHttpError, postcodeOptional, type BillingCardDetailsResponse, type BillingChargeStatusResponse, type ContractClient } from "@debateai/contract";
import { contractClient } from "@/lib/contractClient";
import { focusIsLost } from "@/lib/focusGuard";
import { phoneTyped } from "@/lib/billing/callingCodes";
import { cardPageFacts, type CardPageFacts } from "@/lib/billing/cardPage";
import { catalogLocale, type LocaleCode } from "@/lib/i18n/locales";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import billingEnglish from "@/messages/en/billing.json";
import type { BillingDetails } from "./BillingDetailsFields";
import { I, Note, Says, Tile, type IconName, type TileKind } from "@/components/ui/kit";
import { StTile } from "@/components/settings/SettingsFrame";
import { useOutcomeArrival } from "./ChargeOutcome";
import { ChargeStatusPoller, type ChargeStatus } from "./ChargeStatusPoller";
import type { ConsentPair } from "./CheckoutFlow";

export type CardChangeClient = Pick<ContractClient, "getBillingCardDetails" | "getBillingSubscription" | "startCardChange" | "getBillingCharge">;

const leaveFor = (href: string): void => { window.location.replace(href); };
/** Spec §2.11: NETOPIA's check for 0 is reached by a top-level navigation, as the checkout's page is. */
const leaveForPayment = (url: string): void => { window.location.assign(url); };
const sessionEnded = (failure: unknown): boolean => failure instanceof ContractHttpError && failure.status === 401;
type CardField = keyof BillingDetails | "city";
// Page order (the design puts the city beside the postal code, after the street): a press goes to the first that is wrong.
const FIELD_ORDER: readonly CardField[] = ["firstName", "lastName", "phone", "street", "city", "postalCode"];
const FIELD_REQUIRED = "billing.card.fieldRequired";

/** The stored payer as the form's fields start with it; the city is a field of its own. */
const fieldsOf = (stored: BillingCardDetailsResponse): BillingDetails => ({
  firstName: stored.first_name ?? "", lastName: stored.last_name ?? "", phone: stored.phone ?? "",
  street: stored.street ?? "", postalCode: stored.postal_code ?? ""
});

/** Back from the bank: the statement card for what the card check says (40-settings.js UpdateCardWaiting). */
function CardCheckOutcome({ status, back }: Readonly<{ status: ChargeStatus; back: JSX.Element }>): JSX.Element {
  const arrival = useOutcomeArrival(status.state);
  // The mark says what the sentence says: the ring turns only while the bank is really being asked; ink once the
  // card is saved; blue for a wait that is over without an answer, or a check to try again later; red otherwise.
  const look: { icon: IconName; kind: TileKind; run: boolean } = status.state === "PENDING"
    ? { icon: "card", kind: "tell", run: true }
    : status.state === "SUCCEEDED" ? { icon: "tick", kind: "done", run: false }
      : status.state === "TIMED_OUT" || status.failureKey === "billing.card.tryAgainShortly"
        ? { icon: "clock", kind: "tell", run: false }
        : { icon: "warn", kind: "bad", run: false };
  return (
    <div className={arrival}>
      <div role="status" data-charge-state={status.state}>
        <Says icon={look.icon} kind={look.kind} run={look.run} title={status.text} acts={back} h="h-sec" tag="p" cls="st-one" />
      </div>
    </div>
  );
}

/** Spec 2026-10-05 §2.11 (C-2): corrected details (country and region fixed, §2.5.3), the agreement, NETOPIA's 0 check. */
export function CardChangeFlow({
  catalog = billingEnglish,
  locale,
  renewalConsent,
  returnedChargeRef = null,
  initialCharge = null,
  initial = null,
  client = contractClient,
  navigate = leaveFor,
  goToPayment = leaveForPayment,
  testMode = false
}: Readonly<{
  catalog?: MessageCatalog;
  locale: LocaleCode;
  /** The renewal sentence's manifest pair in this locale; null: the page offers no check (the server would refuse it). */
  renewalConsent: ConsentPair | null;
  returnedChargeRef?: string | null;
  /** That charge as the server read it with the page; null when it could not. */
  initialCharge?: BillingChargeStatusResponse | null;
  /**
   * The form's facts as the server read them with the page, so the form is in the first paint, or that the account has
   * no plan; null when the server could not say: the browser then makes the reads.
   */
  initial?: CardPageFacts | "NOT_SUBSCRIBED" | null;
  client?: CardChangeClient;
  navigate?: (href: string) => void;
  goToPayment?: (url: string) => void;
  /** True while the server's card payments run on NETOPIA's sandbox (the page reads it from the plans list); none by default. */
  testMode?: boolean;
}>) {
  const read = initial === "NOT_SUBSCRIBED" ? null : initial;
  const [facts, setFacts] = useState<CardPageFacts | null>(read);
  const [details, setDetails] = useState<BillingDetails | null>(() => read === null ? null : fieldsOf(read.stored));
  const [city, setCity] = useState(read?.stored.city ?? "");
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [messageKey, setMessageKey] = useState<string | null>(initial === "NOT_SUBSCRIBED" ? "billing.card.notSubscribed" : null);
  /** Counts the refusals: each one is a new alert, so a second refusal in the same words is read out again. */
  const [refusals, setRefusals] = useState(0);
  /** Set by a press on "Check my new card" while something is missing; each field then says what is wrong with it. */
  const [showErrors, setShowErrors] = useState(false);
  const form = useRef<HTMLDivElement>(null);
  useCaretAtEnd(form);

  useEffect(() => {
    if (returnedChargeRef !== null || initial !== null) return;
    let active = true;
    void (async () => {
      try {
        const [stored, subscribed] = await Promise.all([client.getBillingCardDetails(), client.getBillingSubscription()]);
        if (!active) return;
        setFacts(cardPageFacts(locale, stored, subscribed.subscription));
        setDetails(fieldsOf(stored));
        setCity(stored.city ?? "");
      } catch (failure) {
        if (!active) return;
        if (sessionEnded(failure)) { navigate(`/login?next=${encodeURIComponent("/settings/card")}`); return; }
        setMessageKey(failure instanceof ContractHttpError && failure.serverCode === "NOT_SUBSCRIBED"
          ? "billing.card.notSubscribed" : "billing.checkout.genericError");
      }
    })();
    return () => { active = false; };
  }, [client, initial, locale, navigate, returnedChargeRef]);

  async function start(): Promise<void> {
    if (facts === null || details === null || renewalConsent === null) return;
    // A refusal stays under the button until the next answer: taken away at the press, it came back with a second refusal.
    setBusy(true);
    try {
      const started = await client.startCardChange({
        locale: catalogLocale(locale), renewal_terms: renewalConsent, first_name: details.firstName.trim(), last_name: details.lastName.trim(),
        phone: details.phone.trim(), street: details.street.trim(), city: city.trim(),
        ...(details.postalCode.trim() === "" ? {} : { postal_code: details.postalCode.trim() })
      });
      setMessageKey(null);
      goToPayment(started.redirect_url);
    } catch (failure) {
      setBusy(false);
      if (sessionEnded(failure)) {
        navigate(`/login?next=${encodeURIComponent("/settings/card")}`);
        return;
      }
      const code = failure instanceof ContractHttpError ? failure.serverCode : null;
      setRefusals((count) => count + 1);
      setMessageKey(code === "NOT_SUBSCRIBED" ? "billing.card.notSubscribed"
        : code === "ACCOUNT_ERASURE_PENDING" ? "billing.checkout.erasurePending"
        : code === "CARD_CHANGE_NOT_AVAILABLE_NOW" ? "billing.card.tryAgainShortly"
        : code === "LEGAL_REACCEPTANCE_REQUIRED" ? "billing.checkout.reacceptRequired"
        // F4 (finding ui-2): the agreement this page carries was superseded while it was open; a retry resends it.
        : code === "LEGAL_DOCUMENT_STALE" ? "billing.checkout.pageOutdated"
        : code === "ADMISSION_RATE_LIMITED" ? "billing.checkout.rateLimited"
        : code === "BILLING_PHONE_INVALID" ? "billing.checkout.phoneInvalid"
        : code === "BILLING_ADDRESS_REQUIRED" ? "billing.checkout.detailsRequired"
        : code === "PAYMENT_PROVIDER_UNAVAILABLE" ? "billing.checkout.formUnavailable"
        : "billing.checkout.genericError");
      // Keyboard audit 2026-11-12: a refused phone is fixed in its field, above the button: focus goes there.
      if (code === "BILLING_PHONE_INVALID" && (focusIsLost() || document.activeElement?.matches(":disabled")))
        document.getElementById("card-phone")?.focus();
    }
  }

  const postalOptional = facts !== null && postcodeOptional(facts.stored.country);
  // The checkout's rules, field by field (keyboard audit 2026-11-12, SET-10): a phone still at its calling code is not typed.
  const missing: Partial<Record<CardField, string>> = {};
  if (details !== null) {
    if (details.firstName.trim() === "") missing.firstName = FIELD_REQUIRED;
    if (details.lastName.trim() === "") missing.lastName = FIELD_REQUIRED;
    if (!phoneTyped(details.phone)) missing.phone = "billing.checkout.phoneInvalid";
    if (details.street.trim() === "") missing.street = FIELD_REQUIRED;
    if (!postalOptional && details.postalCode.trim() === "") missing.postalCode = FIELD_REQUIRED;
    if (city.trim() === "") missing.city = FIELD_REQUIRED;
  }
  const fieldError = (field: CardField): string | undefined => {
    const key = missing[field];
    return showErrors && key !== undefined ? t(catalog, key) : undefined;
  };
  const firstMissing = FIELD_ORDER.find((field) => missing[field] !== undefined);
  const complete = details !== null && firstMissing === undefined;
  const canStart = !busy && complete && agreed && renewalConsent !== null && facts !== null && facts.total !== null;
  // As on the checkout, the button stays focusable while it is locked: this says why (as its description and when
  // pressed), and a press marks every missing field and moves focus to the first, or to the agreement.
  const blocker: { key: string; target: string } | null = busy ? null
    : firstMissing !== undefined ? { key: "billing.card.detailsRequired", target: `card-${firstMissing}` }
    : !agreed ? { key: "billing.card.agreementRequired", target: "card-agreement" }
    : null;
  function pressLocked(): void {
    if (blocker === null) return;
    if (firstMissing !== undefined) setShowErrors(true);
    document.getElementById(blocker.target)?.focus();
  }

  // One field as the design draws it (k.field): the label above, the field, the error last with its mark.
  const field = (name: CardField, labelKey: string, value: string, onValue: (value: string) => void, autoComplete: string,
    type = "text", required = true) => {
    const error = fieldError(name);
    const errorId = `card-${name}-error`;
    return (
      <div className={error ? "field bad" : "field"}>
        <label className="label" htmlFor={`card-${name}`}>{t(catalog, labelKey)}</label>
        <input className="input" id={`card-${name}`} type={type} value={value} autoComplete={autoComplete} required={required}
          aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined}
          onChange={(event) => onValue(event.target.value)} />
        {error ? <p id={errorId} className="err"><I.warn /><span>{error}</span></p> : null}
      </div>
    );
  };
  const detail = (name: keyof BillingDetails) => (value: string) => { if (details !== null) setDetails({ ...details, [name]: value }); };
  const back = <a className="link" href="/settings">{t(catalog, "billing.card.back")}</a>;
  const refusal = messageKey === null ? null : (
    <div className="note bad" role="alert" key={refusals}>
      <I.warn />
      <div><p className="t2">{messageKey === "billing.checkout.reacceptRequired"
        ? <a className="link" href="/">{t(catalog, messageKey)}</a> : t(catalog, messageKey)}</p></div>
    </div>
  );

  // The design's Update your card (40-settings.js UpdateCard, UpdateCardWaiting): the title and its one sentence, then
  // the form on one surface (where you live heads it, as two facts), or, back from the bank, the statement card.
  return (
    <section aria-labelledby="card-change-title">
      <div className="pageHead">
        <h1 id="card-change-title" className="h-page">{t(catalog, "billing.card.title")}</h1>
        <p className="lead">{t(catalog, "billing.card.intro")}</p>
      </div>
      {returnedChargeRef !== null ? (
        <ChargeStatusPoller
          chargeRef={returnedChargeRef}
          initial={initialCharge}
          catalog={catalog}
          client={client}
          successText={t(catalog, "billing.card.saved")}
          failureText={t(catalog, "billing.card.failed")}
          // No email follows a card check, so the wait promises none.
          timedOutText={t(catalog, "billing.subscription.stillConfirming")}
          render={(status) => <CardCheckOutcome status={status} back={back} />}
        />
      ) : facts !== null && details !== null ? (
        <div ref={form} className="panel lg crest st-form">
          <div className="stack g8">
            {/* The country and the region are fixed (they decide the tax on the invoices): shown, never a field. */}
            <dl className="facts two">
              <div className="fact">
                <Tile icon="globe" size="sm" />
                <div><dt>{t(catalog, "billing.checkout.country")}</dt><dd id="card-country">{facts.country}</dd></div>
              </div>
              {facts.stored.region !== null ? (
                <div className="fact">
                  <StTile icon="pin" size="sm" />
                  <div><dt>{t(catalog, facts.stored.country === "RO" ? "billing.checkout.county" : "billing.checkout.region")}</dt><dd id="card-region">{facts.stored.region}</dd></div>
                </div>
              ) : null}
            </dl>
            <p className="sm t2">{t(catalog, "billing.card.taxPlaceNote")}</p>
          </div>
          <div className="stack">
            <div className="grid2">
              {field("firstName", "billing.checkout.firstName", details.firstName, detail("firstName"), "given-name")}
              {field("lastName", "billing.checkout.lastName", details.lastName, detail("lastName"), "family-name")}
            </div>
            {field("phone", "billing.checkout.phone", details.phone, detail("phone"), "tel", "tel")}
            {field("street", "billing.checkout.street", details.street, detail("street"), "address-line1")}
            <div className="grid2">
              {field("city", "billing.checkout.city", city, setCity, "address-level2")}
              {field("postalCode", postalOptional ? "billing.checkout.postalCodeOptional" : "billing.checkout.postalCode",
                details.postalCode, detail("postalCode"), "postal-code", "text", !postalOptional)}
            </div>
          </div>
          <Note kind="tell" icon="card">{t(catalog, "billing.card.noHoldNote")}</Note>
          {/* The check also leaves for NETOPIA's page, so the same note stands before it. */}
          {testMode ? <Note kind="tell" role="note">{t(catalog, "billing.testMode.notice")}</Note> : null}
          {facts.total !== null ? (
            <>
              {/* The sentence being agreed to sits on the orange tint; the box in it is a real box, drawn by .chkBox. */}
              <div className="say st-agree">
                <label className={agreed ? "chk on" : "chk"}>
                  <input className="sr" id="card-agreement" type="checkbox" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} />
                  <span className="chkBox" aria-hidden="true"><I.tick /></span>
                  <span>{t(catalog, "billing.consent.renewal", { total: facts.total })}</span>
                </label>
              </div>
              <div className="row g24">
                <button
                  type="button"
                  className="btn"
                  // Only a lock with a reason stays focusable; with no renewal terms loaded there is nothing to do or say.
                  disabled={busy || (!canStart && blocker === null)}
                  aria-disabled={blocker !== null || undefined}
                  aria-describedby={blocker !== null ? "card-check-hint" : undefined}
                  onClick={() => { if (canStart) void start(); else pressLocked(); }}
                >
                  {t(catalog, "billing.card.checkCard")}
                </button>
                {blocker !== null ? <span id="card-check-hint" className="sr">{t(catalog, blocker.key)}</span> : null}
                {back}
              </div>
            </>
          ) : (
            // No total, no agreement to give and no check to start: say why instead of a button that never enables.
            <>
              {facts.cancelRequested
                ? <Note kind="tell" role="status">{t(catalog, "billing.subscription.wontRenew")}</Note>
                : <Note kind="bad" role="alert">{t(catalog, "billing.checkout.genericError")}</Note>}
              <div className="row g24">{back}</div>
            </>
          )}
          {refusal}
        </div>
      ) : (
        // No form to show: the account has no plan, or the server's read failed and the browser is asking (only the way
        // back stands then); a failed read says why above it.
        <div className="stack">
          {refusal}
          <p>{back}</p>
        </div>
      )}
    </section>
  );
}
