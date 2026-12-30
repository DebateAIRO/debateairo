import { cookies, headers } from "next/headers";
import type { LocaleCode } from "@/lib/i18n/locales";
import { loadNamespace } from "@/lib/i18n/server";
import { t } from "@/lib/i18n/translate";
import { billingState } from "@/lib/billing/serverBilling";
import { createServerContractClient, readSessionCookie, readTrustedClientIp } from "@/lib/serverApi";
import type { SettingsNavLabels } from "@/components/settings/SettingsFrame";

/** What stands between the parts of a short list of names: a comma, written as the language writes it. */
const LIST_COMMA: Readonly<Partial<Record<LocaleCode, string>>> = { ar: "، ", ja: "、", zh: "、" };

/**
 * The one line under each account page's name, which says what is on that page. Security and Settings name their main
 * sections by those sections' own titles, so the line always matches the page; Settings leaves Subscription out where
 * there is no billing. Update your card says what happens there, and Moderation notices when a person gets one.
 */
export async function settingsNavLines(locale: LocaleCode): Promise<NonNullable<SettingsNavLabels["lines"]>> {
  const [settingsCatalog, auth, billing, consent, state] = await Promise.all([
    loadNamespace(locale, "settings"), loadNamespace(locale, "auth"), loadNamespace(locale, "billing"),
    loadNamespace(locale, "consent"), billingState().catch(() => ({ on: false }))
  ]);
  const comma = LIST_COMMA[locale] ?? ", ";
  return Object.freeze({
    settings: [
      ...(state.on ? [t(billing, "billing.subscription.title")] : []),
      t(settingsCatalog, "settings.email.title"), t(consent, "consent.settings.title")
    ].join(comma),
    security: [t(auth, "auth.security.title"), t(auth, "auth.recovery.emailTitle")].join(comma),
    card: t(billing, "billing.card.intro"),
    notices: t(settingsCatalog, "settings.nav.noticesLine")
  });
}

/**
 * The words of the list at the side of the account pages (build/app/screens/40-settings.js `nav`), read on the server
 * so every account page names its neighbours the same way: the account menu's "Settings", "Security", "Update your
 * card" and "Moderation notices", each with the line that says what is on it.
 */
export async function settingsNavLabels(locale: LocaleCode): Promise<SettingsNavLabels> {
  const [chrome, settings, lines] = await Promise.all([
    loadNamespace(locale, "chrome"), loadNamespace(locale, "settings"), settingsNavLines(locale)
  ]);
  return Object.freeze({
    label: t(chrome, "chrome.settings"),
    settings: t(chrome, "chrome.settings"),
    security: t(settings, "settings.security.title"),
    card: t(settings, "settings.nav.card"),
    notices: t(settings, "settings.notices.title"),
    lines
  });
}

const LIVE = new Set(["ACTIVE", "PAST_DUE", "SUSPENDED"]);

/**
 * Whether the list offers "Update your card": only with billing on and a live paid plan whose card the server lets
 * change (the same rule as Settings' own "Update card"). Read with the person's own session; any failure offers none,
 * so a page never links to a card page that would refuse the visit.
 */
export async function settingsCardLinkShown(): Promise<boolean> {
  try {
    if (!(await billingState()).on) return false;
    const token = readSessionCookie(await cookies());
    if (token === null) return false;
    const headerStore = await headers();
    const answer = await createServerContractClient(
      fetch, token, headerStore.get("user-agent") ?? undefined, readTrustedClientIp(headerStore)
    ).getBillingSubscription();
    const live = answer.subscription;
    return live !== null && LIVE.has(live.status) && live.can_change_card;
  } catch {
    return false;
  }
}

/**
 * Settings' one read of the public plans (as billingState makes it): whether card payments are test-only, for the
 * upgrade's note, and each plan's quota as a multiple of Plus, for the plan's one line ("3× the Plus quota. …").
 * A failed read shows no note and no multiple.
 */
export async function settingsPlans(): Promise<Readonly<{ testMode: boolean; allowances: Readonly<Record<string, string>> }>> {
  try {
    const headerStore = await headers();
    const answer = await createServerContractClient(
      fetch, undefined, headerStore.get("user-agent") ?? undefined, readTrustedClientIp(headerStore)
    ).getBillingPlans();
    return {
      testMode: answer.environment === "sandbox",
      allowances: Object.freeze(Object.fromEntries(answer.plans.map((plan) => [plan.plan_id, plan.allowance_vs_plus])))
    };
  } catch {
    return { testMode: false, allowances: Object.freeze({}) };
  }
}
