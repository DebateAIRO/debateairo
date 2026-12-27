"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ContractHttpError, type BillingCurrency, type ContractClient } from "@debateai/contract";
import { contractClient } from "@/lib/contractClient";
import { allowanceText, formatLongDate, formatMoney, planName } from "@/lib/billing/format";
import { CardGo, I, Note, Says, Spinner, Tile, cx, type IconName } from "@/components/ui/kit";
import type { PaidPlanId } from "@/lib/billing/plans";
import { catalogLocale, type LocaleCode } from "@/lib/i18n/locales";
import { COMPANY } from "@/lib/legal/pages";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { focusIsLost } from "@/lib/focusGuard";
import { readingInTime, useQuietReread, type QuietRereadState } from "@/lib/useQuietReread";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import billingEnglish from "@/messages/en/billing.json";
import { ChargeStatusPoller } from "./ChargeStatusPoller";

export type SubscriptionClient = Pick<ContractClient,
  | "getBillingSubscription" | "getBillingInvoices" | "quoteSubscriptionUpgrade" | "upgradeSubscription"
  | "downgradeSubscription" | "cancelSubscription" | "revokeSubscriptionCancel" | "withdrawSubscription"
  | "getBillingCharge" | "getBillingPlans" | "getBillingCardDetails" | "readAccountEmail"
>;
type Subscription = NonNullable<Awaited<ReturnType<ContractClient["getBillingSubscription"]>>["subscription"]>;
type Invoice = Awaited<ReturnType<ContractClient["getBillingInvoices"]>>["invoices"][number];
type UpgradeQuote = Awaited<ReturnType<ContractClient["quoteSubscriptionUpgrade"]>>;
type UpgradeTarget = "PRO" | "MAX";
type DowngradeTarget = "PLUS" | "PRO";

/** Plan order is price order (billingPlans row); an upgrade is a higher one, a downgrade a lower paid one. */
const PAID_ORDER: readonly PaidPlanId[] = Object.freeze(["PLUS", "PRO", "MAX"]);
const UPGRADE_TARGETS: readonly UpgradeTarget[] = Object.freeze(["PRO", "MAX"]);
const DOWNGRADE_TARGETS: readonly DowngradeTarget[] = Object.freeze(["PLUS", "PRO"]);
const LIVE_STATUSES: ReadonlySet<string> = new Set(["ACTIVE", "PAST_DUE", "SUSPENDED"]);
const rankOf = (planId: string): number => (PAID_ORDER as readonly string[]).indexOf(planId);

type FailureWords = Readonly<{ key: string; reload: boolean }>;
const ACTION_FAILED: FailureWords = Object.freeze({ key: "billing.subscription.actionFailed", reload: false });
const STILL_CONFIRMING: FailureWords = Object.freeze({ key: "billing.subscription.stillConfirming", reload: true });
/**
 * D6b (403 LEGAL_REACCEPTANCE_REQUIRED, on the upgrade quote, the upgrade, the downgrade and the undo of a cancel):
 * the updated Terms come first. The route refuses before any read or quote, so nothing moved: the checkout's sentence.
 */
const REACCEPT_REQUIRED: FailureWords = Object.freeze({ key: "billing.checkout.reacceptRequired", reload: false });
/** P15 (409 ACCOUNT_ERASURE_PENDING): an account deletion is pending; cancelling it in Settings comes first. */
const ERASURE_PENDING: FailureWords = Object.freeze({ key: "billing.checkout.erasurePending", reload: false });
/**
 * W10 (P2-M19, 429 ADMISSION_RATE_LIMITED): the upgrade quote, the downgrade, the undo of a cancel and the card change
 * share one hourly budget with the checkout's quote. The route refuses before anything is read, so nothing moved.
 */
const RATE_LIMITED: FailureWords = Object.freeze({ key: "billing.checkout.rateLimited", reload: false });

/**
 * P12c's and P15's refusals of an upgrade quote or an upgrade, each with its own sentence (P18). `reload`: read the
 * subscription again, because the plan may have changed elsewhere or an earlier payment is still open. Only
 * QUOTE_EXPIRED, refused before any charge, says "Nothing changed".
 */
const UPGRADE_REFUSALS: Readonly<Record<string, FailureWords>> = Object.freeze({
  QUOTE_EXPIRED: Object.freeze({ key: "billing.subscription.upgradeFailed", reload: false }),
  UPGRADE_NOT_HIGHER: Object.freeze({ key: "billing.subscription.upgradeNotHigher", reload: true }),
  UPGRADE_NOT_AVAILABLE_NOW: Object.freeze({ key: "billing.subscription.upgradeNotAvailableNow", reload: false }),
  UPGRADE_IN_PROGRESS: Object.freeze({ key: "billing.subscription.upgradeInProgress", reload: true }),
  ACCOUNT_ERASURE_PENDING: ERASURE_PENDING,
  LEGAL_REACCEPTANCE_REQUIRED: REACCEPT_REQUIRED,
  // F4 (finding ui-2): the agreement the page carries was superseded while it was open; only a page reload fixes it.
  LEGAL_DOCUMENT_STALE: Object.freeze({ key: "billing.checkout.pageOutdated", reload: false }),
  ADMISSION_RATE_LIMITED: RATE_LIMITED,
  UPGRADE_PENDING: Object.freeze({ key: "billing.subscription.upgradeInProgress", reload: true }),
  PAYMENT_PROVIDER_UNAVAILABLE: Object.freeze({ key: "billing.checkout.formUnavailable", reload: false }),
  // The stored billing address is in a region the Terms exclude (Tennessee, Mississippi): the quote refuses before any money moves.
  REGION_TERMS_EXCLUDED: Object.freeze({ key: "billing.checkout.regionTermsExcluded", reload: false }),
  // The preview's buyer rule (403): only invited accounts may buy for now; the upgrade wrote nothing, the order page's sentence.
  PREVIEW_TEAM_ONLY: Object.freeze({ key: "billing.checkout.invitedBuyersOnly", reload: false }),
  // The preview's buyer rule could not read the Owner's list of approved buyers (503): it refused before any charge or
  // payment page, so nothing is being confirmed; the order page's plain "try again", and the card is not read again.
  PREVIEW_BUYERS_UNAVAILABLE: Object.freeze({ key: "billing.checkout.genericError", reload: false })
});

/** A request that may have reached the payment side: a network failure, a 5xx, or anything that is not an answer. */
function outcomeUnknown(failure: unknown): boolean {
  return !(failure instanceof ContractHttpError) || failure.status === 0 || failure.status >= 500;
}

function refusalOf(failure: unknown): string | null {
  return failure instanceof ContractHttpError ? failure.serverCode : null;
}

function upgradeFailureWords(failure: unknown): FailureWords {
  const code = refusalOf(failure);
  const known = code === null ? undefined : UPGRADE_REFUSALS[code];
  if (known !== undefined) return known;
  return outcomeUnknown(failure) ? STILL_CONFIRMING : ACTION_FAILED;
}

/** A quote moves no money: a known refusal gets its sentence, anything else the plain "try again". */
function quoteFailureWords(failure: unknown): FailureWords {
  const code = refusalOf(failure);
  return (code === null ? undefined : UPGRADE_REFUSALS[code]) ?? ACTION_FAILED;
}

/**
 * P12's DOWNGRADE_NOT_LOWER: the plan changed elsewhere, so say so and show the plan the server has now.
 * DOWNGRADE_NOT_AVAILABLE_NOW: the renewal charge is already written at the current plan, so nothing was scheduled;
 * the plan is unchanged, so the card is not read again.
 * DOWNGRADE_PRICE_CHANGED: the lower plan no longer costs what the confirmation showed, so nothing was scheduled; the
 * card is read again, and choosing the plan again shows its price now.
 */
function downgradeFailureWords(failure: unknown): FailureWords {
  const code = refusalOf(failure);
  if (code === "LEGAL_REACCEPTANCE_REQUIRED") return REACCEPT_REQUIRED;
  if (code === "ADMISSION_RATE_LIMITED") return RATE_LIMITED;
  if (code === "DOWNGRADE_NOT_AVAILABLE_NOW") {
    return Object.freeze({ key: "billing.subscription.downgradeNotAvailableNow", reload: false });
  }
  if (code === "DOWNGRADE_PRICE_CHANGED") {
    return Object.freeze({ key: "billing.subscription.downgradePriceChanged", reload: true });
  }
  return code === "DOWNGRADE_NOT_LOWER"
    ? Object.freeze({ key: "billing.subscription.downgradeNotLower", reload: true })
    : ACTION_FAILED;
}

/**
 * P12b's undo of a cancel: gated on the Terms (D6b), and (W7, P2-I10) refused while an account deletion is pending,
 * whose renewal stop it would undo; any other refusal keeps the plain "try again".
 */
function revokeFailureWords(failure: unknown): FailureWords {
  const code = refusalOf(failure);
  if (code === "LEGAL_REACCEPTANCE_REQUIRED") return REACCEPT_REQUIRED;
  if (code === "ADMISSION_RATE_LIMITED") return RATE_LIMITED;
  return code === "ACCOUNT_ERASURE_PENDING" ? ERASURE_PENDING : ACTION_FAILED;
}

/** Ruling Q-7: the confirm needs the lower plan's price; without the plans list it offers no confirm at all. */
const PLANS_UNAVAILABLE: FailureWords = Object.freeze({ key: "billing.pricing.unavailable", reload: false });

/**
 * What the withdrawal statement shows the buyer to confirm (OUG 34/2014 art. 11^1(4)): the payer's name on the billing
 * details, and the account's address, where the acknowledgement goes. Each is null until read, and stays null when its
 * read fails: the statement then reads without the name, and says the confirmation goes to the account's address.
 */
type StatementFacts = Readonly<{ name: string | null; email: string | null }>;
const NO_FACTS: StatementFacts = Object.freeze({ name: null, email: null });

async function readStatementFacts(client: SubscriptionClient): Promise<StatementFacts> {
  // Each read is started inside its own promise, so a client that throws at once fails only its own fact.
  const [card, account] = await Promise.allSettled([
    Promise.resolve().then(() => client.getBillingCardDetails()),
    Promise.resolve().then(() => client.readAccountEmail())
  ]);
  const parts = card.status === "fulfilled" ? [card.value.first_name, card.value.last_name] : [];
  const name = parts.filter((part): part is string => part !== null && part.trim() !== "").join(" ").trim();
  return Object.freeze({
    name: name === "" ? null : name,
    email: account.status === "fulfilled" ? account.value.email : null
  });
}

class PlanPriceUnavailable extends Error {
  constructor() {
    super("DOWNGRADE_PRICE_UNAVAILABLE");
  }
}

/**
 * P12d's answer: a refund, nothing due back ("0.00"), or null when the owner settles what is still due; the refund is
 * in the answer's `currency`, the subscription's own (spec 2026-10-05 §2.16.5).
 */
function withdrawDoneText(catalog: MessageCatalog, locale: LocaleCode, refund: string | null, currency: BillingCurrency): Readonly<{ text: string; split: boolean }> {
  if (refund === null) return { text: t(catalog, "billing.subscription.withdrawOwnerReview"), split: true };
  if (/^0+\.00$/u.test(refund)) return { text: t(catalog, "billing.subscription.withdrawNothingDue"), split: false };
  return { text: t(catalog, "billing.subscription.withdrawDone", { amount: formatMoney(locale, refund, currency) }), split: true };
}

/**
 * A result whose first sentence says what happened ("We've received your withdrawal."): the design's statement card sets
 * that sentence as its title and the rest under it (40-settings SettingsInvoices). A Latin full stop counts only before a
 * space, so an amount ("121.00") never splits; a text with one sentence stays whole.
 */
function splitFirstSentence(text: string): readonly [string, string] {
  const found = /^(.+?(?:[.!?](?=\s)|[。！？।]))\s*(\S.*)$/su.exec(text);
  return found === null ? [text, ""] : [found[1]!, found[2]!];
}

function withdrawFailureWords(failure: unknown): FailureWords {
  const code = refusalOf(failure);
  if (code === "WITHDRAWAL_WINDOW_CLOSED") return Object.freeze({ key: "billing.subscription.withdrawWindowClosed", reload: true });
  // A timeout after P12d queued the refund: the refund may be under way, so say so and read the state again.
  if (outcomeUnknown(failure)) return STILL_CONFIRMING;
  // Any other answer (NOT_SUBSCRIBED: withdrawn or ended meanwhile): read the state again, blame nobody.
  return Object.freeze({ key: "billing.subscription.actionFailed", reload: true });
}

/** Stands for `{plan}` in "Plan: {plan}", so the design can set the plan's name apart from its label. */
const PLAN_MARK = "\u0001";
function splitAround(text: string): readonly [string, string] {
  const [before = "", after = ""] = text.split(PLAN_MARK);
  return [before, after];
}
/**
 * A confirmation that opens with its question ("Cancel your plan? You keep it until …"): the design sets the question
 * as the panel's title and the rest under it. Greek asks with ";". A sentence with no question stays whole.
 */
function splitQuestion(text: string, locale: string): readonly [string, string] {
  const found = (locale === "el" ? /^(.+?[;;?])\s*(.*)$/su : /^(.+?[?？؟])\s*(.*)$/su).exec(text);
  return found === null ? [text, ""] : [found[1]!, found[2]!];
}

/**
 * Where the plan's line stands, while the plan is read again after a change: loading; lost touch, once a reading has
 * failed; or signed out, with the way to log in, when no reading can come before that.
 */
function PlanOnItsWay({ state }: Readonly<{ state: QuietRereadState }>) {
  const { catalog } = useChromeI18n();
  return (
    <p className="row g8 t2" role="status" data-plan-on-its-way={state}>
      {state === "SIGNED_OUT" ? <>
        <span>{t(catalog, "v4.signInAgain.text")}</span>
        <a className="link" href={`/login?next=${encodeURIComponent("/settings")}`}>{t(catalog, "chrome.logIn")}</a>
      </> : <><Spinner /><span>{state === "TRYING" ? t(catalog, "v4.debate.reconnecting") : t(catalog, "v4.common.loading")}</span></>}
    </p>
  );
}

/**
 * The plan card's outline while it is read: grey bars where its head, the plan's name, what it includes and its button
 * will be (the design's `.sk`, standing still), and one "Loading…" a screen reader hears.
 */
function SubscriptionOutline() {
  const { catalog } = useChromeI18n();
  return (
    <section className="st-sec st-says" data-subscription-outline="">
      <p className="sr" role="status">{t(catalog, "v4.common.loading")}</p>
      <div className="tray" aria-hidden="true">
        <div className="trayTop st-head">
          <div className="sk" style={{ height: 32, width: 32 }} />
          <div className="sk" style={{ height: 22, width: 180 }} />
        </div>
        <div className="panel lg stack g24 st-planP">
          <div className="stack g8">
            <div className="sk" style={{ height: 28, width: 220 }} />
            <div className="sk" style={{ height: 16, width: "min(460px,90%)" }} />
          </div>
          <div className="sk" style={{ height: 44, width: 180, borderRadius: 999 }} />
        </div>
      </div>
    </section>
  );
}

export function SubscriptionControls({
  catalog = billingEnglish,
  locale = "en",
  client = contractClient,
  now = () => new Date(),
  renewalConsent = null,
  testMode = false,
  goToPayment = (url: string): void => { window.location.assign(url); },
  usage = null,
  allowances = null,
  onPlan
}: Readonly<{
  catalog?: MessageCatalog;
  locale?: LocaleCode;
  client?: SubscriptionClient;
  now?: () => Date;
  /** Spec §2.18: the card-saving sentence's manifest pair in this locale; null: the upgrade offers no payment. */
  renewalConsent?: Readonly<{ version: string; sha256: string }> | null;
  /** Card payments run on the payment sandbox: the upgrade shows the test-mode note before the payment page, as the checkout does. */
  testMode?: boolean;
  /** Spec §2.10: NETOPIA's page for the upgrade is reached by a top-level navigation. */
  goToPayment?: (url: string) => void;
  /** The plan's usage (UsageBars, embedded): the design draws it inside the plan it measures. */
  usage?: ReactNode;
  /** Each paid plan's quota as a multiple of Plus (the plans read's `allowance_vs_plus`), for the plan's one line. */
  allowances?: Readonly<Record<string, string>> | null;
  /**
   * What the page around needs to know once the subscription is read: whether billing exists here (else the page draws
   * no Subscription), and whether a live plan's card can change (the side list's "Update your card").
   */
  onPlan?: (state: Readonly<{ billing: boolean; card: boolean }>) => void;
}>) {
  const [loaded, setLoaded] = useState<"LOADING" | "ABSENT" | "READY">("LOADING");
  // A first read that failed leaves nothing on the page, as before: the outline is only for a read still on its way.
  const [readFailed, setReadFailed] = useState(false);
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  // null = not read yet: the invoices block shows only once a list has come back (never "No invoices yet." on a failure).
  const [invoices, setInvoices] = useState<readonly Invoice[] | null>(null);
  const [panel, setPanel] = useState<"NONE" | "CHANGE" | "CANCEL" | "WITHDRAW">("NONE");
  const [upgrade, setUpgrade] = useState<Readonly<{ planId: UpgradeTarget; quote: UpgradeQuote }> | null>(null);
  const [upgradeCharge, setUpgradeCharge] = useState<Readonly<{ planId: UpgradeTarget; chargeRef: string }> | null>(null);
  const [upgradeAgreed, setUpgradeAgreed] = useState(false);
  // The lower plan's price in the subscription's own currency (spec 2026-10-05 §2.16.3), never the visitor's.
  const [downgrade, setDowngrade] = useState<Readonly<{
    planId: DowngradeTarget; netPrice: string; currency: BillingCurrency;
  }> | null>(null);
  const [busy, setBusy] = useState(false);
  // The plan was changed and has not been read since: what the card knew of it no longer holds, so its old line is not
  // shown and nothing can be pressed until the reading comes.
  const [planChanged, setPlanChanged] = useState(false);
  const wait = busy || planChanged;
  const cancelButton = useRef<HTMLButtonElement>(null);
  const [focusCancel, setFocusCancel] = useState(false);
  useEffect(() => {
    if (!focusCancel || wait) return;
    // The reading may have come late: focus is given only where the pressed button took it away.
    if (focusIsLost()) cancelButton.current?.focus();
    setFocusCancel(false);
  }, [focusCancel, wait, subscription]);
  const [statementFacts, setStatementFacts] = useState<StatementFacts>(NO_FACTS);
  // `linksHome`: W10 (P2-M20) the updated-Terms sentence is a plain link to the signed-in home page, whose accept
  // screen L4 shows (a full page load, never a client-side move). Every other sentence is plain text.
  // `success`: a result that only says something was done (a move scheduled, a withdrawal received): the design's
  // statement card. Every other sentence is a refusal or a "try again", on the red tint.
  // `split`: a result whose first sentence the statement card sets as its title (splitFirstSentence).
  const [message, setMessageState] = useState<Readonly<{ text: string; linksHome: boolean; success: boolean; split: boolean }> | null>(null);
  const setMessage = useCallback((text: string | null, linksHome = false, success = false, split = false): void => {
    setMessageState(text === null ? null : { text, linksHome, success, split });
  }, []);

  // Readings are numbered as they leave. One is believed unless a later one has answered, or it left before a change.
  const lastReading = useRef(0);
  const believedAfter = useRef(0);
  /** The subscription as the server has it now; "ABSENT" where there is no billing. Throws when it cannot be read. */
  const readPlan = useCallback(async (): Promise<Subscription | null | "ABSENT"> => {
    const reading = ++lastReading.current;
    let current: Subscription | null | "ABSENT";
    try {
      current = (await client.getBillingSubscription()).subscription;
    } catch (failure) {
      if (!(failure instanceof ContractHttpError && failure.status === 404)) throw failure;
      current = "ABSENT";
    }
    if (reading <= believedAfter.current) return current;
    believedAfter.current = reading;
    setPlanChanged(false);
    if (current === "ABSENT") {
      setLoaded("ABSENT");
      return current;
    }
    setSubscription(current);
    setLoaded("READY");
    return current;
  }, [client]);
  const readInvoices = useCallback(async (): Promise<void> => {
    setInvoices((await client.getBillingInvoices()).invoices);
  }, [client]);

  /**
   * Reads the subscription, then the invoices. One after the other on purpose: with billing off (local mode, or
   * hosted before the switch) the first answer is a 404 and the invoices are never asked for. Returns the fresh
   * subscription, so an action can word its result from what the server now says.
   *
   * A plan is never worded from a failed read. A failed subscription read (a 401, a 429, a 5xx, a network failure, an
   * invalid answer) only says "try again" and keeps what the card showed: on the first load that is nothing at all
   * (in local mode a dead session's 401 comes before billing-off's 404, so no billing heading may appear on it), and
   * later it is the last plan the server named. A failed invoices read keeps the plan just read and the last list.
   */
  const reload = useCallback(async (): Promise<Subscription | null> => {
    let current: Subscription | null | "ABSENT";
    try {
      current = await readPlan();
    } catch {
      setReadFailed(true);
      setMessage(t(catalog, "billing.subscription.actionFailed"));
      return null;
    }
    if (current === "ABSENT") return null;
    try {
      await readInvoices();
    } catch {
      setMessage(t(catalog, "billing.subscription.actionFailed"));
    }
    return current;
  }, [catalog, readPlan, readInvoices, setMessage]);

  useEffect(() => { void reload(); }, [reload]);

  /**
   * The reading after a change of the plan that the server has accepted. The change is done, so a reading that fails is
   * never told as its failure: the reading is repeated by itself until it comes (`useQuietReread`), and the change is not
   * sent again. The invoices are read beside it, and the last list stays where they cannot be. Answers the plan as the
   * server has it now, or null when the first reading did not come.
   */
  const readChangedPlan = useCallback(async (): Promise<Subscription | null> => {
    const current = await readPlan();
    if (current === "ABSENT") return null;
    void readInvoices().catch(() => { /* The last list stays. */ });
    return current;
  }, [readPlan, readInvoices]);
  const { again: readPlanQuietly, state: rereading } = useQuietReread(useCallback(async () => { await readChangedPlan(); }, [readChangedPlan]));
  async function planWasChanged(): Promise<Subscription | null> {
    believedAfter.current = lastReading.current;
    setPlanChanged(true);
    try { return await readingInTime(readChangedPlan()); } catch { readPlanQuietly(); return null; }
  }
  // Pass a stable callback: it is told again only when the read changes.
  useEffect(() => {
    if (loaded === "LOADING") return;
    const current = subscription !== null && LIVE_STATUSES.has(subscription.status) ? subscription : null;
    onPlan?.({ billing: loaded === "READY", card: current !== null && current.can_change_card });
  }, [loaded, subscription, onPlan]);


  async function run(
    action: () => Promise<void>,
    words: (failure: unknown) => FailureWords = () => ACTION_FAILED
  ): Promise<void> {
    if (wait) return;
    setBusy(true);
    setMessage(null);
    try {
      await action();
    } catch (failure) {
      const chosen = words(failure);
      if (chosen.reload) await reload();
      setMessage(t(catalog, chosen.key), chosen === REACCEPT_REQUIRED);
    } finally {
      setBusy(false);
    }
  }

  // While the plan is read, a still outline of the card holds its place; nothing at all once the server says there is no
  // billing (local mode and billing-off Settings stay exactly as today).
  if (loaded === "LOADING" && !readFailed) return <SubscriptionOutline />;
  if (loaded !== "READY") return null;
  const live = subscription !== null && LIVE_STATUSES.has(subscription.status) ? subscription : null;
  const date = (iso: string | null): string => (iso === null ? "" : formatLongDate(locale, iso));
  // The button follows the closing instant; the sentence names the last day in the person's calendar. A plan paused by
  // a payment dispute keeps the link for the whole window: its panel gives the e-mail route, because the server
  // records a withdrawal only for an ACTIVE plan.
  const withdrawOpen = live !== null && (live.status === "ACTIVE" || live.status === "SUSPENDED")
    && live.withdrawal_open_until !== null && live.withdrawal_last_day !== null
    && new Date(live.withdrawal_open_until).getTime() > now().getTime();
  const currentRank = live === null ? -1 : rankOf(live.plan_id);
  const nextRenewal = live === null ? null : live.renews_on ?? live.current_period_end;
  const nowMs = now().getTime();
  const today = formatLongDate(locale, now().toISOString());
  // The server's own rule (P12's requestCancelLocked accessEndsAt, revokeCancelForOwner's refusal): once the paid
  // period's end has passed there is nothing left to promise, a cancel ends the plan today, and it cannot be undone.
  const periodOver = live !== null && live.current_period_end !== null && Date.parse(live.current_period_end) <= nowMs;
  // A plan paused by a card dispute (spec §1.3): its paid features are off until the dispute is decided.
  const paused = live !== null && live.status === "SUSPENDED";
  // Ruling Q-1: an outage at renewal keeps the plan ACTIVE while the renewal is retried for up to 72 h, so renews_on
  // is already past. A price-notice postponement (RENEWAL_POSTPONED) keeps renews_on in the future and shows it.
  const renewalOverdue = live !== null && live.renews_on !== null && Date.parse(live.renews_on) <= nowMs;
  // The day a change "at renewal" takes effect, as a sentence may name it: never a day already past.
  const nextRenewalText = nextRenewal === null ? "" : Date.parse(nextRenewal) <= nowMs ? today : date(nextRenewal);

  /**
   * OUG 34/2014 art. 11^1 (Directive 2023/2673 art. 11a, recital 37): the button opens the statement and "Confirmați
   * retragerea" sends it. A signed-in person, social sign-in included, is not asked to identify again: no password and
   * no authenticator code.
   */
  function openWithdrawal(): void {
    setPanel("WITHDRAW");
    // A paused plan's panel gives the e-mail route and sends no statement, so it reads nothing.
    if (paused) return;
    // The statement's facts are read when it opens; the Confirm button never waits for them.
    setStatementFacts(NO_FACTS);
    void readStatementFacts(client).then(setStatementFacts);
  }

  function withdraw(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void run(async () => {
      const withdrawn = await client.withdrawSubscription();
      setPanel("NONE");
      const done = withdrawDoneText(catalog, locale, withdrawn.refund, withdrawn.currency);
      setMessage(done.text, false, true, done.split);
      await planWasChanged();
    }, withdrawFailureWords);
  }

  /**
   * Ruling Q-7: read the lower plan's public net price first; nothing moves until the person confirms. The price is
   * the one in the subscription's currency (spec 2026-10-05 §2.16.3): a plan change never crosses currencies, whatever
   * currency the visitor's connection would pay in.
   */
  function askDowngrade(planId: DowngradeTarget, currency: BillingCurrency): void {
    void run(async () => {
      let netPrice: string | null = null;
      try {
        netPrice = (await client.getBillingPlans()).plans.find((plan) => plan.plan_id === planId)?.net_prices[currency] ?? null;
      } catch {
        netPrice = null;
      }
      if (netPrice === null) throw new PlanPriceUnavailable();
      setUpgrade(null);
      setDowngrade({ planId, netPrice, currency });
    }, (failure) => (failure instanceof PlanPriceUnavailable ? PLANS_UNAVAILABLE : ACTION_FAILED));
  }

  /** Sends the price the confirmation showed with the choice: the server schedules the downgrade only at that price. */
  function confirmDowngrade(shown: Readonly<{ planId: DowngradeTarget; netPrice: string; currency: BillingCurrency }>): void {
    const { planId } = shown;
    setDowngrade(null);
    void run(async () => {
      await client.downgradeSubscription(planId, { netPrice: shown.netPrice, currency: shown.currency });
      setPanel("NONE");
      // A7: the lower plan's total is now the announced one (renewal_total), so the sentence names it.
      const fresh = await planWasChanged();
      const total = fresh?.renewal_total ?? null;
      setMessage(fresh === null || total === null
        ? t(catalog, "billing.subscription.downgradedNoTotal", { plan: planName(catalog, planId), date: nextRenewalText })
        : t(catalog, "billing.subscription.downgraded", {
          plan: planName(catalog, planId), date: nextRenewalText, total: formatMoney(locale, total, fresh.currency)
        }), false, true);
    }, downgradeFailureWords);
  }

  // The design's Subscription (40-settings `subscription`): the one section in a tray. The plan is the page's lit
  // surface, with its usage inside it; where a panel asks something (upgrade, move down, cancel, withdraw), the light
  // moves to that panel; a result that only says one thing is a statement card above the tray, and has the light.
  const asking = upgrade !== null || downgrade !== null || (live !== null && (panel === "CANCEL" || panel === "WITHDRAW"));
  const lit = !asking && !(message?.success ?? false);
  const planWords = live === null ? null : splitAround(t(catalog, "billing.subscription.plan", { plan: PLAN_MARK }));
  const includes = live === null
    ? t(catalog, "billing.subscription.includesFree", {
      quota: t(catalog, "billing.pricing.allowanceFree"), features: t(catalog, "billing.pricing.freeFeatures")
    })
    : live.plan_id === "PLUS" || allowances?.[live.plan_id] !== undefined
      ? t(catalog, "billing.subscription.includesPaid", {
        quota: allowanceText(catalog, locale, live.plan_id as PaidPlanId, live.plan_id === "PLUS" ? "1" : allowances![live.plan_id]!),
        features: t(catalog, "billing.pricing.paidFeatures")
      })
      : null;
  const askPanel = (icon: IconName, title: string, sub: string, inner: ReactNode, attrs: Record<string, string> = {}): ReactNode => (
    <div className="panel lg stack crest lit" {...attrs}>
      <div className={sub ? "st-head top" : "st-head"}>
        <Tile icon={icon} kind="ask" />
        <div className="stack g4"><h3 className="h-sec">{title}</h3>{sub ? <p className="t2 read">{sub}</p> : null}</div>
      </div>
      {inner}
    </div>
  );
  // While the plan's choices are open they take the withdrawal's place at the foot of the plan (the design's one
  // `more` slot); closing Change plan brings the withdrawal back.
  const withdrawBlock = live !== null && panel !== "CHANGE" && (withdrawOpen || panel === "WITHDRAW") ? (
    <>
      <hr className="hr" />
      <div className="stack g4" data-subscription-withdraw>
        {withdrawOpen ? (
          <button type="button" className="link st-lb" disabled={wait} onClick={openWithdrawal}>
            {t(catalog, "billing.subscription.withdraw")}
          </button>
        ) : null}
        <p className="sm t2 read">{t(catalog, "billing.subscription.withdrawHint", { date: date(live.withdrawal_last_day) })}</p>
      </div>
    </>
  ) : null;
  const statusLine = live === null ? null : planChanged ? <PlanOnItsWay state={rereading} /> : live.cancel_requested && paused
    // P2-W10: the paid features are paused, so no "ends on {date}" promise; only that it won't renew.
    ? <p className="say tell b">{t(catalog, "billing.subscription.wontRenew")}</p>
    : live.cancel_requested && live.current_period_end !== null
      ? <p className="say tell b">{t(catalog, "billing.subscription.endsOn", { date: periodOver ? today : date(live.current_period_end) })}</p>
      : renewalOverdue && live.status === "ACTIVE"
        // Ruling Q-1: no past date is promised while the renewal is retried; nothing has failed.
        ? <p className="b">{t(catalog, "billing.subscription.renewalProcessing")}</p>
        : live.renews_on !== null && live.renewal_total !== null
          ? <p className="b">{t(catalog, "billing.subscription.renews", { date: date(live.renews_on), total: formatMoney(locale, live.renewal_total, live.currency) })}</p>
          : null;
  const cancelWords = live === null ? null : splitQuestion(live.status === "PAST_DUE"
    ? t(catalog, "billing.subscription.cancelConfirmPastDue")
    : paused
      // P2-W10: no "you keep it until": its paid features stay paused while the dispute is open.
      ? t(catalog, "billing.subscription.cancelConfirmSuspended")
      : t(catalog, "billing.subscription.cancelConfirm", { date: periodOver ? today : date(nextRenewal) }), locale);
  const downgradeWords = live === null || downgrade === null ? null : splitQuestion(t(catalog, "billing.subscription.downgradeConfirm", {
    plan: planName(catalog, downgrade.planId), price: formatMoney(locale, downgrade.netPrice, downgrade.currency), date: nextRenewalText
  }), locale);
  // A plan whose cancel is pending can still be upgraded (paying undoes the cancel), but not moved down: a lower plan
  // starts at a renewal that will not happen. So its Change plan shows only where the server offers the upgrade, and,
  // as for the undo, never once the paid month is over by the page's own clock. A plan of another payment system
  // (`can_buy_new` on a live plan) can be neither renewed nor changed here: a new plan replaces it instead.
  const replaceable = live !== null && live.can_buy_new;
  const canChangePlan = live !== null && live.status === "ACTIVE" && !replaceable
    && (!live.cancel_requested || (live.can_upgrade && !periodOver));

  return (
    <section className="st-sec st-says" id="subscription" aria-labelledby="subscription-heading">
      {message !== null ? (
        message.success
          ? <div role="status">{(() => {
            const [title, rest] = message.split ? splitFirstSentence(message.text) : [message.text, ""];
            return <Says icon="tick" kind="done" title={title} text={rest === "" ? undefined : rest} h="h-sec" tag="p" cls="st-one" />;
          })()}</div>
          : (
            <div className="note bad" role="status">
              <I.warn />
              <div><p className="t2">{message.linksHome ? <a className="link" href="/">{message.text}</a> : message.text}</p></div>
            </div>
          )
      ) : null}
      <div className="tray rise">
        <div className="trayTop st-head"><Tile icon="card" /><h2 className="h-sec" id="subscription-heading">{t(catalog, "billing.subscription.title")}</h2></div>
        {live === null ? (
          <div className={cx("panel lg live stack g24 st-planP", lit && "crest lit")}>
            <div className="stack g8">
              <p className="st-plan">{t(catalog, "billing.subscription.free")}</p>
              <p className="t2 read">{includes}</p>
            </div>
            {usage}
            <div className="stack g12">
              <div className="row g12"><a className="btn cta" href="/pricing">{t(catalog, "billing.subscription.choosePlan")}</a></div>
            </div>
          </div>
        ) : (
          <div className={cx("panel lg live stack g24 st-planP", lit && "crest lit")}>
            <div className="stack g8">
              <p className="st-plan big"><span className="mut">{planWords![0]}</span>{planName(catalog, live.plan_id)}{planWords![1]}</p>
              {includes !== null ? <p className="t2 read">{includes}</p> : null}
            </div>
            {usage}
            <div className="stack g12">
              {live.status === "PAST_DUE" && !planChanged ? <Note kind="bad">{t(catalog, "billing.subscription.pastDue")}</Note> : null}
              {live.status === "SUSPENDED" ? <Note kind="tell">{t(catalog, "billing.subscription.suspended")}</Note> : null}
              {statusLine}
              {replaceable ? (
                <p className="read" data-subscription-buy-new="">
                  {t(catalog, "billing.subscription.replaceWithNewPlan")}{" "}
                  <a className="link" href="/pricing">{t(catalog, "billing.subscription.choosePlan")}</a>
                </p>
              ) : null}
              {!planChanged && !replaceable && live.scheduled_downgrade_plan_id !== null && nextRenewal !== null ? (
                <p className="b">{t(catalog, "billing.subscription.downgradeScheduled", {
                  plan: planName(catalog, live.scheduled_downgrade_plan_id), date: nextRenewalText
                })}</p>
              ) : null}
              {upgradeCharge !== null ? (
                <ChargeStatusPoller
                  chargeRef={upgradeCharge.chargeRef}
                  catalog={catalog}
                  client={client}
                  successText={t(catalog, "billing.subscription.upgraded", { plan: planName(catalog, upgradeCharge.planId) })}
                  failureText={t(catalog, "billing.subscription.upgradeFailed")}
                  onSettled={(state) => { if (state === "SUCCEEDED") void planWasChanged(); }}
                  render={(status) => (
                    <p className={status.state === "PENDING" ? "row g8 t2" : "b"} role="status" data-charge-state={status.state}>
                      {status.state === "PENDING" ? <Spinner /> : null}<span>{status.text}</span>
                    </p>
                  )}
                />
              ) : null}
              <div className="row g12">
                {/* Undo only where the server says the revoke route would accept it (`can_revoke_cancel`): never for a
                    plan of another payment system, whose cancel stands. After the period end the server refuses the undo
                    and the sweep ends the plan: offer neither (the page's own clock hides it too, for a view read just
                    before the end). While SUSPENDED it refuses the undo too, whatever wrote the cancel; a won dispute
                    resumes the plan, and the undo comes back until the period end. A plan paused by a dispute can be
                    cancelled; nothing ends at once. Undo comes first, before Change plan: it is the plain way back. */}
                {live.cancel_requested ? (!live.can_revoke_cancel || periodOver ? null : (
                  <button type="button" className="btn" disabled={wait}
                    onClick={(event) => {
                      // The design keeps Undo first and Cancel last: once undone, focus that was on Undo goes on to
                      // Cancel, the button that now stands for the same choice.
                      const fromHere = document.activeElement === event.currentTarget;
                      void run(async () => {
                        await client.revokeSubscriptionCancel();
                        if (fromHere) setFocusCancel(true);
                        await planWasChanged();
                      }, revokeFailureWords);
                    }}>
                    {t(catalog, "billing.subscription.revoke")}
                  </button>
                )) : null}
                {canChangePlan ? (
                  <button type="button" className="btn" disabled={wait} aria-expanded={panel === "CHANGE"}
                    onClick={() => setPanel(panel === "CHANGE" ? "NONE" : "CHANGE")}>
                    {t(catalog, "billing.subscription.changePlan")}
                  </button>
                ) : null}
                {live.can_change_card
                  ? <a className="btn out" href="/settings/card">{t(catalog, "billing.subscription.updateCard")}</a>
                  : null}
                {live.cancel_requested ? null : (
                  <button ref={cancelButton} type="button" className="btn out" disabled={wait} onClick={() => setPanel("CANCEL")}>
                    {t(catalog, "billing.subscription.cancel")}
                  </button>
                )}
              </div>
            </div>
            {panel === "CHANGE" ? (
              <>
                <hr className="hr" />
                <div className="row g12">
                  {live.can_upgrade ? UPGRADE_TARGETS.filter((planId) => rankOf(planId) > currentRank).map((planId) => (
                    <button key={planId} type="button" className="btn cta sm" disabled={wait} aria-pressed={upgrade?.planId === planId}
                      onClick={() => { void run(async () => {
                        setDowngrade(null);
                        const quote = await client.quoteSubscriptionUpgrade(planId);
                        setUpgradeAgreed(false);
                        setUpgrade({ planId, quote });
                      }, quoteFailureWords); }}>
                      {t(catalog, "billing.subscription.upgradeTo", { plan: planName(catalog, planId) })}
                    </button>
                  )) : null}
                  {live.cancel_requested ? null : DOWNGRADE_TARGETS.filter((planId) => rankOf(planId) < currentRank).map((planId) => (
                    <button key={planId} type="button" className="btn out sm" disabled={wait} aria-pressed={downgrade?.planId === planId}
                      onClick={() => askDowngrade(planId, live.currency)}>
                      {t(catalog, "billing.subscription.downgradeTo", { plan: planName(catalog, planId) })}
                    </button>
                  ))}
                </div>
              </>
            ) : null}
            {withdrawBlock}
          </div>
        )}
        {live !== null && downgrade !== null && downgradeWords !== null ? askPanel("help", downgradeWords[0], downgradeWords[1], (
          /* Ruling Q-7: the lower plan's price from GET /v1/billing/plans, from the renewal date. That answer prices tax
             only for the visitor's connection, not for the subscription's billing address, so the sentence calls this
             figure the price before tax; the total with tax (renewal_total) shows once it is scheduled. */
          <div className="row g12">
            <button type="button" className="btn" disabled={wait} onClick={() => confirmDowngrade(downgrade)}>
              {t(catalog, "billing.subscription.downgradeYes", { plan: planName(catalog, downgrade.planId) })}
            </button>
            <button type="button" className="btn out" onClick={() => { setDowngrade(null); setPanel("NONE"); }}>
              {t(catalog, "billing.subscription.keep")}
            </button>
          </div>
        )) : null}
        {live !== null && upgrade !== null ? askPanel("card", t(catalog, "billing.subscription.upgradeTo", { plan: planName(catalog, upgrade.planId) }), "", (
          <>
            <p className="read">{t(catalog, "billing.subscription.upgradeQuote", {
              total: formatMoney(locale, upgrade.quote.total, upgrade.quote.currency), date: date(upgrade.quote.renews_on),
              plan: planName(catalog, upgrade.planId),
              // A7: this is the price the next renewal charges without an M3 notice, so it is seen before paying.
              recurringTotal: formatMoney(locale, upgrade.quote.recurring_total, upgrade.quote.currency)
            })}</p>
            {/* The quote was made while a cancel was pending: paying also undoes it, and the person is told before
                paying. The monthly total is in the sentence above, so this one names no figure. */}
            {upgrade.quote.undoes_cancel
              ? <p className="read" data-upgrade-undoes-cancel="">{t(catalog, "billing.subscription.upgradeUndoesCancel")}</p>
              : null}
            {/* Spec §2.18: the card-saving agreement with the new plan's monthly total, before NETOPIA's page. The
                sentence being agreed to sits on the orange tint; the box in it is a real box. */}
            <div className="say st-agree">
              <label className={upgradeAgreed ? "chk on" : "chk"}>
                <input id="upgrade-agreement" type="checkbox" checked={upgradeAgreed}
                  onChange={(event) => setUpgradeAgreed(event.target.checked)} />
                <span className="chkBox" aria-hidden="true"><I.tick /></span>
                <span>{t(catalog, "billing.consent.renewal", { total: formatMoney(locale, upgrade.quote.recurring_total, upgrade.quote.currency) })}</span>
              </label>
            </div>
            {testMode ? <Note kind="tell" role="note">{t(catalog, "billing.testMode.notice")}</Note> : null}
            <button type="button" className="btn cta" disabled={wait || !upgradeAgreed || renewalConsent === null}
              onClick={() => { void run(async () => {
                if (renewalConsent === null) return;
                let started: Awaited<ReturnType<SubscriptionClient["upgradeSubscription"]>>;
                try {
                  started = await client.upgradeSubscription(upgrade.planId, upgrade.quote.quote_ref, {
                    locale: catalogLocale(locale), renewal_terms: renewalConsent
                  });
                } catch (failure) {
                  // N19b (A3 (a)): a failed start holds this quote's one use, so it is never sent again; choosing
                  // the upgrade again asks for a fresh quote. `run` words the failure as for every other action.
                  setUpgrade(null);
                  throw failure;
                }
                // N12's 409 UPGRADE_PENDING read as data: wait on that charge instead of paying twice.
                if ("state" in started) {
                  setUpgradeCharge({ planId: upgrade.planId, chargeRef: started.charge_ref });
                  setUpgrade(null);
                  setPanel("NONE");
                  return;
                }
                goToPayment(started.redirect_url);
              }, upgradeFailureWords); }}>
              {t(catalog, "billing.subscription.upgradePay", { amount: formatMoney(locale, upgrade.quote.total, upgrade.quote.currency) })}
            </button>
          </>
        )) : null}
        {/* PAST_DUE: P12 ends access at once and the retries stop; there is no paid-through date to promise. Once the
            period end has passed (ruling Q-1's grace, or a postponed renewal), P12 ends an ACTIVE plan today too, as M7
            says; before that, it runs to the next renewal. */}
        {live !== null && panel === "CANCEL" && cancelWords !== null ? askPanel("help", cancelWords[0], cancelWords[1], (
          <div className="row g12">
            <button type="button" className="btn" disabled={wait}
              onClick={() => { void run(async () => { await client.cancelSubscription(); setPanel("NONE"); await planWasChanged(); }); }}>
              {t(catalog, "billing.subscription.cancelYes")}
            </button>
            <button type="button" className="btn out" onClick={() => setPanel("NONE")}>
              {t(catalog, "billing.subscription.keep")}
            </button>
          </div>
        )) : null}
        {/* OUG 34/2014 art. 11^1: the statement the person confirms, on the orange tint, with no password and no code.
            A plan paused by a dispute gets the e-mail route instead. */}
        {live !== null && panel === "WITHDRAW" && paused ? askPanel("doc", t(catalog, "billing.subscription.withdrawStatementTitle"), "", (
          <>
            <p className="read">{t(catalog, "billing.subscription.withdrawWhilePaused", { email: COMPANY.emails.general })}</p>
            {/* The model form the sentence names is printed on /withdraw. */}
            <a className="link st-lb" href="/withdraw">{t(catalog, "billing.checkout.withdrawalLink")}</a>
          </>
        ), { "data-withdraw-while-paused": "" }) : null}
        {live !== null && panel === "WITHDRAW" && !paused ? askPanel("doc", t(catalog, "billing.subscription.withdrawStatementTitle"), "", (
          <>
            <div className="say stack g8">
              <p className="q">{t(catalog, "billing.subscription.withdrawStatementText")}</p>
              {statementFacts.name !== null
                ? <p>{t(catalog, "billing.subscription.withdrawStatementName", { name: statementFacts.name })}</p>
                : null}
              <p>{live.started_on === null
                ? t(catalog, "billing.subscription.plan", { plan: planName(catalog, live.plan_id) })
                : t(catalog, "billing.subscription.withdrawStatementContract", {
                  plan: planName(catalog, live.plan_id), date: date(live.started_on)
                })}</p>
              <p>{statementFacts.email !== null
                ? t(catalog, "billing.subscription.withdrawStatementEmail", { email: statementFacts.email })
                : t(catalog, "billing.subscription.withdrawStatementEmailAccount")}</p>
            </div>
            <p className="sm t2">{t(catalog, "billing.subscription.withdrawStatementChangeEmail")}</p>
            <form onSubmit={withdraw}>
              <button type="submit" className="btn" disabled={wait}>{t(catalog, "billing.subscription.withdrawConfirm")}</button>
            </form>
          </>
        ), { "data-withdraw-statement": "" }) : null}
        {invoices !== null ? (
          <div className="panel stack g8">
            <div className="st-head"><Tile icon="doc" size="sm" /><h3 className="b">{t(catalog, "billing.subscription.invoices")}</h3></div>
            {invoices.length === 0 ? <p className="t2">{t(catalog, "billing.subscription.noInvoices")}</p> : (
              <ul className="rows">
                {invoices.map((invoice) => {
                  // The design's invoice row: the number, the date and the total as three cells, never one line with dots.
                  const cells = (
                    <>
                      <span className="b num st-invNo">{invoice.number}</span>
                      <span className="t2 st-invDate">{formatLongDate(locale, invoice.issued_on)}</span>
                      <span className="num st-invTot">
                        <span>{formatMoney(locale, invoice.total, invoice.currency)}</span>
                        {invoice.kind === "CREDIT_NOTE" ? <span className="tag">{t(catalog, "billing.subscription.creditNote")}</span> : null}
                      </span>
                    </>
                  );
                  return (
                    <li key={`${invoice.kind}:${invoice.number}`}>
                      {invoice.url !== null ? (
                        <a className="rowLink st-inv" href={invoice.url} rel="noopener noreferrer" target="_blank">
                          {cells}<span className="cardMore sm b">{t(catalog, "billing.subscription.openInvoice")}</span><CardGo />
                        </a>
                      ) : <div className="st-inv st-invFlat">{cells}</div>}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ) : null}
      </div>
    </section>
  );
}
