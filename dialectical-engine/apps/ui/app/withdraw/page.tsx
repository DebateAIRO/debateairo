import type { ReactNode } from "react";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { SiteFooter } from "@/components/SiteFooter";
import { billingPageFooter } from "@/lib/billing/footerBilling";
import { billingIsOn } from "@/lib/billing/serverBilling";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n/locales";
import { loadNamespace } from "@/lib/i18n/server";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { COMPANY } from "@/lib/legal/pages";
import { readSessionCookie } from "@/lib/serverApi";
import { Facts, Tile } from "@/components/ui/kit";

/** The model withdrawal form's lines, in order: the same lines the confirmation email attaches. */
const FORM_LINES = ["instruction", "to", "notice", "orderedOn", "name", "address", "signature", "date"] as const;

/** The quote marks a translation sets around a button's label, opening and closing ("“", "„", "«", "« ", "「"). */
const OPENING_QUOTE = /[“„«»”「‘"]\u00A0?\s?$/u;
const CLOSING_QUOTE = /^\u00A0?\s?[”“»«」’"]/u;

/**
 * A step's sentence with the button's label set apart as a label, not a control: the label is the very text the
 * Settings button carries, read from the same key, so the page and the button never disagree. As the design sets it
 * (45-plans.js Withdraw), the label and its quote marks are in the bold face.
 */
function stepWithLabel(catalog: MessageCatalog, key: string, placeholder: string, label: string): ReactNode {
  const [before = "", ...after] = t(catalog, key).split(`{${placeholder}}`);
  if (after.length === 0) return before;
  const rest = after.join(label);
  const open = OPENING_QUOTE.exec(before)?.[0] ?? "";
  const close = CLOSING_QUOTE.exec(rest)?.[0] ?? "";
  return (
    <>
      {before.slice(0, before.length - open.length)}
      <span className="b withdrawLabel">{open}{label}{close}</span>
      {rest.slice(close.length)}
    </>
  );
}

/**
 * /withdraw tells anyone, signed in or not, how to withdraw: the two steps in Settings with the buttons' own labels,
 * the email route and the model withdrawal form. It takes no withdrawal itself. Not found while billing is off, like
 * /pricing.
 *
 * The design (45-plans.js Withdraw): the right in a sentence, what comes back as three facts (blue: we are telling
 * you), the two ways as two real surfaces in one well (orange: this is where you act), and the model form as a sheet of
 * paper. Every word is the legal text's own; only the surfaces changed.
 */
export default async function WithdrawPage() {
  if (!(await billingIsOn())) notFound();
  const cookieStore = await cookies();
  const requestedLocale = cookieStore.get(LOCALE_COOKIE)?.value;
  const locale = isLocale(requestedLocale) ? requestedLocale : "en";
  const billingCatalog = await loadNamespace(locale, "billing");
  const signIn = `/login?next=${encodeURIComponent("/settings")}`;
  // Settings opened with no session only finds that out in the browser, two passing screens later, and then asks for the
  // sign-in: a person who is signed out goes straight there, and on to Settings from it.
  const settings = readSessionCookie(cookieStore) === null ? signIn : "/settings";
  const company = { merchantName: COMPANY.legalName, merchantAddress: COMPANY.registeredOffice, merchantEmail: COMPANY.emails.general };
  return (
    <>
      <div className="main narrow">
        <div className="wd-doc">
          <div className="wd-head">
            <h1 className="h-page">{t(billingCatalog, "billing.withdrawPage.title")}</h1>
            <p className="lead" data-withdraw-who>{t(billingCatalog, "billing.withdrawPage.who")}</p>
          </div>
          <Facts className="wd-refund" items={[
            { icon: "card", text: t(billingCatalog, "billing.withdrawPage.refundShare") },
            { icon: "tick", text: t(billingCatalog, "billing.withdrawPage.refundFull") },
            { icon: "refresh", text: t(billingCatalog, "billing.withdrawPage.refundCard") }
          ]} />
          <div className="tray wd-ways">
            <p className="trayTop" data-withdraw-intro>{t(billingCatalog, "billing.withdrawPage.intro")}</p>
            <section className="panel lit crest wd-way" aria-labelledby="withdraw-online">
              <div className="wd-wayH">
                <Tile icon="user" kind="ask" />
                <h2 className="h-sec" id="withdraw-online">{t(billingCatalog, "billing.withdrawPage.onlineTitle")}</h2>
              </div>
              <ol className="wd-steps" data-withdraw-steps>
                <li><span>{stepWithLabel(billingCatalog, "billing.withdrawPage.step1", "withdraw", t(billingCatalog, "billing.subscription.withdraw"))}</span></li>
                <li><span>{stepWithLabel(billingCatalog, "billing.withdrawPage.step2", "confirm", t(billingCatalog, "billing.subscription.withdrawConfirm"))}</span></li>
              </ol>
              <p className="t2" data-withdraw-after-confirm>{t(billingCatalog, "billing.withdrawPage.afterConfirm")}</p>
              <div className="row g12">
                <a className="btn" href={signIn}>{t(billingCatalog, "billing.withdrawPage.signIn")}</a>
                <a className="btn out" href={settings}>{t(billingCatalog, "billing.withdrawPage.settings")}</a>
              </div>
            </section>
            <section className="panel wd-way" aria-labelledby="withdraw-by-email">
              <div className="wd-wayH">
                <Tile icon="mail" kind="ask" />
                <h2 className="h-sec" id="withdraw-by-email">{t(billingCatalog, "billing.withdrawPage.byEmailTitle")}</h2>
              </div>
              <p className="t2" data-withdraw-by-email>{t(billingCatalog, "billing.withdrawPage.byEmail", { email: COMPANY.emails.general })}</p>
              <p className="t2" data-withdraw-in-time>{t(billingCatalog, "billing.withdrawPage.inTime")}</p>
            </section>
          </div>
          <section className="wd-model" aria-labelledby="withdraw-model">
            <div className="wd-wayH">
              <Tile icon="doc" />
              <h2 className="h-sec" id="withdraw-model">{t(billingCatalog, "billing.withdrawPage.formTitle")}</h2>
            </div>
            <div className="wd-paper" data-withdraw-form>
              {FORM_LINES.map((line) => (
                <p key={line} className={line === "instruction" ? "wd-how" : undefined}>
                  {t(billingCatalog, `billing.withdrawPage.form.${line}`, company)}
                </p>
              ))}
            </div>
          </section>
        </div>
      </div>
      <SiteFooter variant="full" billing={billingPageFooter()} />
    </>
  );
}
