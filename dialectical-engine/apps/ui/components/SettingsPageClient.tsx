"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { getSettingsView } from "@/lib/api";
import { AuthGate } from "@/components/AuthGate";
import { AccountErasureControls } from "@/components/AccountErasureControls";
import { DataExportCard } from "@/components/DataExportCard";
import {
  ChangeEmailScreen,
  EmailChangeLinkScreen,
  EmailSettingsCard,
  takeEmailChangeLink,
  type EmailChangeLink
} from "@/components/EmailSettings";
import { EvaluatorDevMenu, type SettingsI18nProps } from "@/components/EvaluatorDevMenu";
import { SessionControls } from "@/components/SessionControls";
import { SubscriptionControls, planStateOf } from "@/components/billing/SubscriptionControls";
import { UsageBars } from "@/components/billing/UsageBars";
import { ConsentSettingsPanel } from "@/components/consent/ConsentSettingsPanel";
import { useConsentCatalog } from "@/components/consent/useConsentCatalog";
import { SettingsNav, SettingsPage, type SettingsNavLabels } from "@/components/settings/SettingsFrame";
import { IMPROVE_SECTION, ImproveSettingCard } from "@/components/settings/ImproveSettingCard";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { focusIsLost } from "@/lib/focusGuard";
import { modelDot } from "@/lib/models";
import type { SettingsFirstScreen } from "@/lib/accountFirstScreen";
import type { Seed } from "@/lib/firstScreenSeed";
import { tellRouterFragmentIsGone } from "@/lib/spentFragment";
import type { SettingsView } from "@/lib/v3/adapter";
import settingsEnglish from "@/messages/en/settings.json";
import newDebateEnglish from "@/messages/en/newDebate.json";
import billingEnglish from "@/messages/en/billing.json";

const EVALUATOR_DEV_MENU_ENABLED = process.env.NODE_ENV !== "production"
  && process.env.NEXT_PUBLIC_EVALUATOR_DEV_MENU_ENABLED === "true";

export function SettingsPageClient({
  catalog = settingsEnglish,
  locale = "en",
  newDebateCatalog = newDebateEnglish,
  billingCatalog = billingEnglish,
  renewalConsent = null,
  testMode = false,
  allowances = null,
  navLines,
  first = null
}: SettingsI18nProps & {
  /**
   * What the page's server already read with the session cookie (lib/accountFirstScreen.ts): the sign-in gate's checks
   * and the facts the top of the page shows. Null when it could not confirm the session: the gate then checks in the
   * browser and every part reads for itself, as before.
   */
  first?: SettingsFirstScreen | null;
  /** The line under each door to another account page, put together on the server (lib/settingsNav.ts). */
  navLines?: SettingsNavLabels["lines"];
  /** Each paid plan's quota as a multiple of Plus (the plans read), for the plan's one line in Subscription. */
  allowances?: Readonly<Record<string, string>> | null;

  /** The locale's `newDebate` catalogue: the session gate's copy (review F2). */
  newDebateCatalog?: MessageCatalog;
  /** The locale's `billing` catalogue: the usage bars (paid-plans spec §2.10). */
  billingCatalog?: MessageCatalog;
  /** Spec §2.18: the card-saving sentence's manifest pair for Settings' upgrade. */
  renewalConsent?: Readonly<{ version: string; sha256: string }> | null;
  /** Card payments run on the payment sandbox: the upgrade shows the test-mode note before the payment page. */
  testMode?: boolean;
}) {
  // Turn 14: a link mailed by the change-email flow opens Settings with its
  // bearer in the fragment. It is spent without a session (the bearer is the
  // proof), so its screen stands in for the sign-in gate.
  // Read before the browser paints the page it has just taken over: the server cannot see the fragment, so for a signed-in
  // person it drew Settings, and the link's screen takes its place at once.
  const [emailLink, setEmailLink] = useState<EmailChangeLink | null>(null);
  useLayoutEffect(() => {
    const carried = window.location.hash;
    const link = takeEmailChangeLink(window);
    if (link !== null) setEmailLink(link);
    // The bearer is out of the address and its history entry; the router, which begins to listen after this, is told too.
    return carried !== window.location.hash ? tellRouterFragmentIsGone() : undefined;
  }, []);
  // Its Go to Settings swaps the whole screen out from under the pressed button: Settings' title takes focus.
  const [linkDone, setLinkDone] = useState(false);
  if (emailLink !== null) {
    return <EmailChangeLinkScreen catalog={catalog} link={emailLink} onDone={() => { setLinkDone(true); setEmailLink(null); }} />;
  }
  return (
    <AuthGate catalog={newDebateCatalog} legalGate={false} serverChecks={first?.checks}>
      {() => (
        <AccountSettingsScreen catalog={catalog} locale={locale} billingCatalog={billingCatalog} renewalConsent={renewalConsent}
          testMode={testMode} allowances={allowances} focusTitle={linkDone} navLines={navLines} first={first} />
      )}
    </AuthGate>
  );
}

function AccountSettingsScreen({ catalog, locale, billingCatalog, renewalConsent, testMode, allowances, focusTitle, navLines, first }: Required<SettingsI18nProps> & {
  first: SettingsFirstScreen | null;
  navLines: SettingsNavLabels["lines"];
  billingCatalog: MessageCatalog;
  allowances: Readonly<Record<string, string>> | null;
  renewalConsent: Readonly<{ version: string; sha256: string }> | null;
  testMode: boolean;
  /** Settings replaced a screen whose focused control is gone (the mailed link's Go to Settings). */
  focusTitle: boolean;
}) {
  const consentCatalog = useConsentCatalog();
  // The server's reads say from the first look what each part otherwise tells the page once its own read answers: whether
  // there is a Subscription and a card to update, whether the plan is a paid one, whether "Help us improve" is shown. So
  // the list of pages and the list of sections are drawn whole at once, and no late entry pushes the ones under it.
  const seedOf = <T,>(value: T | undefined): Seed<T> | undefined => (first === null || value === undefined ? undefined : { value, stamp: first.stamp });
  const firstBilling = first?.billing;
  const firstPaid = first?.usage !== undefined && first.usage !== null && first.usage.plan_id !== "FREE";
  const [plan, setPlan] = useState<Readonly<{ billing: boolean; card: boolean }> | null>(
    () => (firstBilling === undefined ? null : planStateOf(firstBilling.billing, firstBilling.billing ? firstBilling.subscription : null))
  );
  const onPlan = useCallback((next: Readonly<{ billing: boolean; card: boolean }>) => {
    setPlan((shown) => (shown !== null && shown.billing === next.billing && shown.card === next.card ? shown : next));
  }, []);
  // "Help us improve" is in the page's list only while its card is shown. The plan's usage reading says whether the plan is a
  // paid one now, which shows the card too.
  const [improveShown, setImproveShown] = useState(() => first?.improve?.offered === true && (first.improve.shown || firstPaid));
  const onImproveShown = useCallback((shown: boolean) => { setImproveShown(shown); }, []);
  const [paidPlan, setPaidPlan] = useState(firstPaid);
  const onUsagePlan = useCallback((planId: string | null) => { setPaidPlan(planId !== null && planId !== "FREE"); }, []);
  const [changingFrom, setChangingFrom] = useState<string | null>(null);
  const [emailNotice, setEmailNotice] = useState<string | null>(null);
  // Back from the change form (or its request sent) unmounts the focused control: the Email card takes focus.
  const [returned, setReturned] = useState(false);
  // The title takes focus once, unless the person moved on while the session was checked.
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!focusTitle) return;
    if (focusIsLost()) title.current?.focus();
  }, [focusTitle]);

  if (changingFrom !== null) {
    return (
      <ChangeEmailScreen
        catalog={catalog}
        currentEmail={changingFrom}
        onBack={() => {
          setReturned(true);
          setChangingFrom(null);
        }}
        onRequested={() => {
          setEmailNotice(t(catalog, "settings.email.requested"));
          setReturned(true);
          setChangingFrom(null);
        }}
      />
    );
  }

  // The design's Settings (40-settings `settings`): the title, the list at the side (this page's sections, a thread with
  // a knot where the reader is, then the other account pages) and the sections in one reading column. Billing tells
  // the page, once read, whether there is a Subscription at all and whether the card can change.
  const nav: SettingsNavLabels = {
    label: t(catalog, "settings.operator.title"),
    settings: t(catalog, "settings.operator.title"),
    security: t(catalog, "settings.security.title"),
    card: t(catalog, "settings.nav.card"),
    notices: t(catalog, "settings.notices.title"),
    lines: navLines
  };
  const secs: Array<readonly [string, string]> = [
    ...(plan?.billing === false ? [] : [
      ["subscription", t(billingCatalog, "billing.subscription.title")] as const,
      ["usage", t(catalog, "settings.nav.usage")] as const
    ]),
    ["email", t(catalog, "settings.email.title")],
    ["sessions", t(catalog, "settings.sessions.title")],
    ["privacy", t(consentCatalog, "consent.settings.title")],
    ...(improveShown ? [[IMPROVE_SECTION, t(catalog, "settings.improve.title")] as const] : []),
    ["export", t(catalog, "settings.export.title")],
    ["delete", t(catalog, "settings.erasure.title")]
  ];
  return (
    <SettingsPage title={nav.settings} titleRef={title} titleFocusable={focusTitle} landOnLink
      nav={<SettingsNav page="settings" secs={secs} labels={nav} card={plan?.card ?? false} />}
      pages={{ page: "settings", labels: nav, card: plan?.card ?? false }}>
      <SubscriptionControls catalog={billingCatalog} locale={locale} renewalConsent={renewalConsent} testMode={testMode}
        allowances={allowances} onPlan={onPlan} seed={seedOf(firstBilling)} usage={<UsageBars catalog={billingCatalog} locale={locale} embedded onPlan={onUsagePlan} />} />
      {/* No billing here (local mode, or billing off): a usage reading, when there is one, stands on its own. */}
      {plan?.billing === false ? <UsageBars catalog={billingCatalog} locale={locale} onPlan={onUsagePlan} /> : null}
      <EmailSettingsCard
        catalog={catalog}
        notice={emailNotice}
        restoreFocus={returned}
        seed={seedOf(first?.email)}
        onChange={(currentEmail) => {
          setEmailNotice(null);
          setChangingFrom(currentEmail);
        }}
      />
      <SessionControls catalog={catalog} locale={locale} />
      <ConsentSettingsPanel />
      <ImproveSettingCard catalog={catalog} locale={locale} paidPlan={paidPlan} onShown={onImproveShown} seed={seedOf(first?.improve)} />
      <DataExportCard catalog={catalog} locale={locale} />
      <AccountErasureControls catalog={catalog} locale={locale} />
    </SettingsPage>
  );
}

/** Kept as the read-only operator projection used by an operator-capable host. */
function OperatorSettingsScreen({
  token,
  catalog = settingsEnglish,
  locale = "en"
}: Readonly<{ token: string }> & SettingsI18nProps) {
  const [view, setView] = useState<SettingsView | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    getSettingsView(token)
      .then((loaded) => {
        if (active) {
          setView(loaded);
          setError(null);
        }
      })
      .catch((failure) => {
        if (active) {
          setError(failure instanceof Error
            ? failure.message
            : t(catalog, "settings.operator.loadFailed"));
        }
      });
    return () => {
      active = false;
    };
  }, [catalog, token]);

  return (
    <div className="screen scroll">
      <div className="screenInner medium">
        <h1 className="display sm">{t(catalog, "settings.operator.title")}</h1>
        <p className="lede" style={{ marginTop: 6 }}>
          {t(catalog, "settings.operator.lede")}
        </p>

        {error ? <div className="error" style={{ marginTop: 24 }}>{error}</div> : null}

        <SessionControls catalog={catalog} locale={locale} />

        <div className="pill pillGen" style={{ marginTop: 24 }}>
          <span className="dot" />
          {t(catalog, "settings.operator.readOnly")}
        </div>
        <span className="optionHint" style={{ display: "block", marginTop: 8 }}>
          {t(catalog, "settings.operator.readOnlyReason")}
        </span>

        <div className="settingsLabel">{t(catalog, "settings.operator.modelsAndRoles")}</div>
        <div className="modelTable">
          {view === null && error === null ? (
            <div className="modelRow">
              <span className="muted">{t(catalog, "settings.operator.loading")}</span>
            </div>
          ) : null}
          {view !== null && view.models.length === 0 ? (
            <div className="modelRow">
              <span className="muted">{t(catalog, "settings.operator.noModels")}</span>
            </div>
          ) : null}
          {(view?.models ?? []).map((row) => {
            return (
              <div key={`${row.model_id} ${row.model_version} ${row.provider}`} className="modelRow">
                <span className="modelDot" style={{ ["--dot" as string]: modelDot(row.model_id) }} />
                <div className="modelName">
                  {row.model_id}
                  <div style={{ fontSize: 11, fontWeight: 400, color: "var(--muted)" }}>
                    {row.provider} · {row.model_version}
                  </div>
                </div>
                <div className="roleChips">
                  {row.task_classes.map((taskClass) => (
                    <span key={taskClass} className="roleChip">{taskClass}</span>
                  ))}
                </div>
                <span
                  className="modelSpend"
                  style={{ width: 90 }}
                  title={t(catalog, "settings.operator.moneyUnavailableReason")}
                >
                  {t(catalog, "settings.operator.noCapRecorded")}
                </span>
                <span
                  className="modelSpend"
                  title={t(catalog, "settings.operator.moneyUnavailableReason")}
                >
                  —
                </span>
                <button
                  type="button"
                  className="switch"
                  role="switch"
                  aria-checked
                  aria-disabled
                  disabled
                  aria-label={t(catalog, "settings.operator.modelRoutedLabel", { model: row.model_id })}
                  title={t(catalog, "settings.operator.modelRoutedHint")}
                >
                  <span className="knob" />
                </button>
              </div>
            );
          })}
        </div>

        <div className="cardRow">
          <div className="miniCard">
            <h3>{t(catalog, "settings.operator.spendCap")}</h3>
            <span className="optionHint">{t(catalog, "settings.operator.spendCapHint")}</span>
            <div className="big" title={t(catalog, "settings.operator.moneyUnavailableReason")}>
              — <small>{t(catalog, "settings.operator.notRecorded")}</small>
            </div>
          </div>
          <div className="miniCard">
            <h3>{t(catalog, "settings.operator.registerVersion")}</h3>
            <span className="optionHint">{t(catalog, "settings.operator.registerVersionHint")}</span>
            <div className="big">
              {view === null ? "—" : `v${view.register_version}`} {" "}
              <small>{t(catalog, "settings.operator.register")}</small>
            </div>
          </div>
          <div className="miniCard">
            <h3>{t(catalog, "settings.operator.roleRouting")}</h3>
            <span className="optionHint">{t(catalog, "settings.operator.roleRoutingHint")}</span>
            <button
              type="button"
              className="btn"
              style={{ marginTop: 4 }}
              onClick={() => setAdvancedOpen((value) => !value)}
            >
              {advancedOpen
                ? t(catalog, "settings.operator.hideRoutingJson")
                : t(catalog, "settings.operator.showRoutingJson")}
            </button>
          </div>
        </div>

        {advancedOpen ? (
          <div className="fieldGroup">
            <label htmlFor="routing">{t(catalog, "settings.operator.routingLabel")}</label>
            <textarea
              id="routing"
              value={view === null ? "" : JSON.stringify(view.routing, null, 2)}
              readOnly
              spellCheck={false}
              style={{ minHeight: 200 }}
            />
          </div>
        ) : null}

        {EVALUATOR_DEV_MENU_ENABLED
          ? <EvaluatorDevMenu token={token} catalog={catalog} locale={locale} />
          : null}

        <div className="formActions">
          <button
            type="button"
            className="startBtn"
            disabled
            aria-disabled="true"
            title={t(catalog, "settings.operator.writeUnavailable")}
          >
            {t(catalog, "settings.operator.saveChanges")}
          </button>
        </div>
      </div>
    </div>
  );
}
