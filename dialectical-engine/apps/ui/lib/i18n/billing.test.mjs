import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import ts from "typescript";
import { LOCALES } from "./locales.ts";

import { assertLocalizedCatalog, assertTranslationSample } from "./catalogContractAssertions.mjs";

// The billing namespace (paid-plans spec §2.10; contract §10). B10c creates it
// with the usage bars; P18 adds its pages' keys and its files to `ownedFiles`.
const root = process.cwd();
const ownedFiles = [
  "components/billing/UsageBars.tsx", "components/billing/PricingCards.tsx", "components/billing/PricingPlaceForm.tsx",
  "components/billing/PlanComparison.tsx",
  "app/pricing/page.tsx", "lib/billing/format.ts",
  "components/billing/ChargeStatusPoller.tsx",
  "components/billing/CheckoutFlow.tsx", "app/checkout/page.tsx", "app/checkout/return/page.tsx",
  "components/billing/SubscriptionControls.tsx", "components/billing/CardChangeFlow.tsx", "app/settings/card/page.tsx",
  "components/billing/CancelFlow.tsx", "app/cancel/page.tsx", "app/withdraw/page.tsx",
  "components/billing/BillingDetailsFields.tsx"
];
const source = (path) => readFileSync(join(root, path), "utf8");
const englishPath = join(root, "messages/en/billing.json");
const visibleAttributes = new Set(["alt", "aria-label", "placeholder", "title"]);

function hardCodedVisibleEnglish(path, fileSource) {
  const failures = [];
  const parsed = ts.createSourceFile(path, fileSource, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX);
  const add = (text) => {
    const normalized = text.replace(/\s+/g, " ").trim();
    if (/[A-Za-z]{3,}/.test(normalized)) failures.push(normalized);
  };
  const inspect = (node) => {
    if (node.kind === ts.SyntaxKind.JsxText) add(node.getText(parsed));
    if (ts.isJsxAttribute(node) && visibleAttributes.has(node.name.getText(parsed))
      && node.initializer && ts.isStringLiteral(node.initializer)) add(node.initializer.text);
    if (ts.isJsxExpression(node) && node.expression
      && (ts.isStringLiteral(node.expression) || ts.isNoSubstitutionTemplateLiteral(node.expression))) add(node.expression.text);
    ts.forEachChild(node, inspect);
  };
  inspect(parsed);
  return failures;
}

test("every billing key the owned sources name exists in English", () => {
  assert.ok(existsSync(englishPath), "messages/en/billing.json must exist");
  const english = JSON.parse(readFileSync(englishPath, "utf8"));
  const used = new Set(ownedFiles.flatMap((path) =>
    [...source(path).matchAll(/"(billing\.[A-Za-z0-9.]+)"/g)].map((match) => match[1])));
  assert.ok(used.size > 0, "expected the billing sources to name billing keys");
  for (const key of used) assert.ok(Object.hasOwn(english, key), `${key} exists in English`);
});

test("all 35 locales expose the exact billing contract and a translated sample", () => {
  const english = JSON.parse(readFileSync(englishPath, "utf8"));
  const locales = readdirSync(join(root, "messages"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  assert.equal(locales.length, 35);
  const catalogs = new Map();
  for (const locale of locales) {
    const catalog = JSON.parse(source(`messages/${locale}/billing.json`));
    catalogs.set(locale, catalog);
    assertLocalizedCatalog({ english, localized: catalog, locale, namespace: "billing" });
    for (const [key, value] of Object.entries(catalog)) {
      assert.doesNotMatch(value, /\$|USD|€/u, `${locale}/billing:${key} shows no money`);
    }
  }
  assertTranslationSample({ catalogs, english, namespace: "billing" });
});

test("the billing sources carry no hard-coded visible English", () => {
  const failures = ownedFiles.flatMap((path) => hardCodedVisibleEnglish(path, source(path)).map((text) => `${path}: ${text}`));
  assert.deepEqual(failures, []);
});

test("the namespace is registered with the provider union and the server loader for every locale", () => {
  assert.match(source("lib/i18n/I18nProvider.tsx"), /\| "billing"/);
  const loaders = source("lib/i18n/server.ts");
  const locales = readdirSync(join(root, "messages"), { withFileTypes: true }).filter((entry) => entry.isDirectory());
  for (const { name } of locales) {
    assert.ok(loaders.includes(`billing: () => import("../../messages/${name}/billing.json")`), `${name} billing loader`);
  }
});

const catalogue = (locale) => JSON.parse(source(`messages/${locale}/billing.json`));

// Every key P18–P21 read, beside B10c's billing.usage.* keys (the parity test above covers all of them).
const REQUIRED = [
  "billing.plans.FREE.name", "billing.plans.PLUS.name", "billing.plans.PRO.name", "billing.plans.MAX.name",
  "billing.pricing.eyebrow", "billing.pricing.title", "billing.pricing.lede", "billing.pricing.perMonth",
  "billing.pricing.totalWithTax", "billing.pricing.noTaxAdded", "billing.pricing.chooseCountry", "billing.pricing.taxAtPayment",
  "billing.pricing.showPrices", "billing.pricing.currencyNote", "billing.pricing.allowanceFree", "billing.pricing.allowancePlus", "billing.pricing.allowance",
  "billing.pricing.freeFeatures", "billing.pricing.paidFeatures", "billing.pricing.startFree", "billing.pricing.choose",
  "billing.pricing.unavailable", "billing.pricing.faqTitle", "billing.pricing.faqLimitsQuestion",
  "billing.pricing.faqLimitsAnswer", "billing.pricing.faqCancelQuestion", "billing.pricing.faqCancelAnswer",
  "billing.pricing.faqWithdrawQuestion", "billing.pricing.faqWithdrawAnswer",
  "billing.checkout.withdrawalWhere", "billing.checkout.withdrawalLink",
  "billing.pricing.faqTaxQuestionIncluded", "billing.pricing.faqTaxAnswerIncluded", "billing.pricing.faqTaxAnswerNoTax", "billing.pricing.faqTaxAnswerAtPayment",
  "billing.pricing.faqTaxAnswerChoose", "billing.pricing.termsLink", "billing.pricing.privacyLink",
  "billing.checkout.eyebrow", "billing.checkout.title", "billing.checkout.country", "billing.checkout.region",
  "billing.checkout.postalCode", "billing.checkout.city", "billing.checkout.county",
  "billing.checkout.billingTitle", "billing.checkout.billingNote", "billing.checkout.firstName", "billing.checkout.lastName",
  "billing.checkout.phone", "billing.checkout.street", "billing.checkout.postalCodeOptional", "billing.checkout.postalCodeInvalid", "billing.checkout.phoneInvalid",
  "billing.checkout.detailsRequired", "billing.checkout.upgradeSucceeded", "billing.subscription.upgradePay",
  "billing.card.checkCard", "billing.card.taxPlaceNote",
  "billing.checkout.companyToggle", "billing.checkout.companyName",
  "billing.checkout.companyVatId", "billing.checkout.companyAddress", "billing.checkout.companyIncomplete",
  "billing.checkout.showPrice", "billing.checkout.quoting",
  "billing.checkout.countryUnavailable", "billing.checkout.regionUnavailable", "billing.checkout.regionTermsExcluded", "billing.checkout.confirmCountry", "billing.checkout.confirmCountryYes",
  "billing.checkout.confirmCountryRequired",
  "billing.checkout.taxLabel", "billing.checkout.taxReverseCharge", "billing.checkout.noTax", "billing.checkout.total",
  "billing.consent.renewal", "billing.consent.immediateStart", "billing.checkout.continueToCard",
  "billing.checkout.cardTitle", "billing.checkout.cardNote", "billing.checkout.subscribeAndPay",
  "billing.checkout.waitingForBank", "billing.checkout.willEmail", "billing.checkout.doNotPayAgain",
  "billing.checkout.cardCountryRefused",
  "billing.checkout.refunded", "billing.checkout.succeeded", "billing.checkout.failed", "billing.checkout.tryAgain",
  "billing.checkout.startDebate",
  "billing.checkout.goToSettings", "billing.checkout.taxIdInvalid", "billing.checkout.serviceUnavailable",
  "billing.checkout.alreadySubscribed", "billing.checkout.quoteExpired", "billing.checkout.reacceptRequired",
  "billing.checkout.pageOutdated", "billing.checkout.erasurePending", "billing.checkout.rateLimited",
  "billing.checkout.genericError", "billing.checkout.formUnavailable", "billing.checkout.unknownPlan",
  "billing.checkout.pricingLink", "billing.checkout.returnTitle", "billing.checkout.returnSucceeded",
  "billing.subscription.title", "billing.subscription.free", "billing.subscription.choosePlan",
  "billing.subscription.plan", "billing.subscription.renews", "billing.subscription.renewalProcessing",
  "billing.subscription.endsOn", "billing.subscription.pastDue",
  "billing.subscription.suspended", "billing.subscription.downgradeScheduled", "billing.subscription.changePlan",
  "billing.subscription.upgradeTo", "billing.subscription.downgradeTo", "billing.subscription.upgradeQuote",
  "billing.subscription.upgradeConfirm", "billing.subscription.upgraded", "billing.subscription.upgradeFailed",
  "billing.subscription.upgradeInProgress", "billing.subscription.upgradeNotAvailableNow",
  "billing.subscription.upgradeNotHigher", "billing.subscription.downgradeNotLower",
  "billing.subscription.downgradeNotAvailableNow", "billing.subscription.downgradeConfirm", "billing.subscription.downgradeYes",
  "billing.subscription.downgraded", "billing.subscription.downgradedNoTotal", "billing.subscription.updateCard",
  "billing.subscription.cancel", "billing.subscription.cancelConfirm", "billing.subscription.cancelConfirmPastDue",
  "billing.subscription.cancelConfirmSuspended", "billing.subscription.wontRenew",
  "billing.subscription.cancelYes", "billing.subscription.keep",
  "billing.subscription.revoke", "billing.subscription.withdraw", "billing.subscription.withdrawHint",
  "billing.subscription.withdrawStatementTitle", "billing.subscription.withdrawStatementText",
  "billing.subscription.withdrawStatementName", "billing.subscription.withdrawStatementContract",
  "billing.subscription.withdrawStatementEmail", "billing.subscription.withdrawStatementEmailAccount",
  "billing.subscription.withdrawStatementChangeEmail",
  "billing.subscription.stepUpExpired",
  "billing.subscription.withdrawConfirm", "billing.subscription.withdrawDone",
  "billing.subscription.withdrawNothingDue", "billing.subscription.withdrawOwnerReview",
  "billing.subscription.withdrawWindowClosed", "billing.subscription.withdrawWhilePaused", "billing.subscription.stillConfirming",
  "billing.subscription.actionFailed", "billing.subscription.invoices", "billing.subscription.noInvoices",
  "billing.subscription.invoiceRow", "billing.subscription.creditNote", "billing.subscription.openInvoice",
  "billing.card.title", "billing.card.intro", "billing.card.noHoldNote", "billing.card.save",
  "billing.card.saved", "billing.card.failed", "billing.card.countryRefused", "billing.card.tryAgainShortly",
  "billing.card.notSubscribed", "billing.card.back",
  "billing.cancelPage.title", "billing.cancelPage.lede", "billing.cancelPage.email", "billing.cancelPage.send",
  "billing.cancelPage.sent", "billing.cancelPage.confirmTitle", "billing.cancelPage.confirmLede", "billing.cancelPage.confirm",
  "billing.cancelPage.done", "billing.cancelPage.linkInvalid", "billing.cancelPage.signedInHint",
  "billing.cancelPage.nothingToCancel",
  "billing.withdrawPage.title", "billing.withdrawPage.who", "billing.withdrawPage.refund", "billing.withdrawPage.intro",
  "billing.withdrawPage.onlineTitle", "billing.withdrawPage.step1", "billing.withdrawPage.step2",
  "billing.withdrawPage.afterConfirm", "billing.withdrawPage.byEmailTitle", "billing.withdrawPage.byEmail",
  "billing.withdrawPage.inTime", "billing.withdrawPage.formTitle",
  ...["instruction", "to", "notice", "orderedOn", "name", "address", "signature", "date"]
    .map((line) => `billing.withdrawPage.form.${line}`),
  "billing.withdrawPage.signIn", "billing.withdrawPage.settings"
];

// R3-4: the colleague's legal pages and footer (PR #42) keep their own namespaces; P21 extends them there.
const NOT_BILLING = /^billing\.(?:legal|contact|legalVersions|footer)\./u;

test("the billing namespace carries every paid-plans sentence (P18–P21) in English, and none of the legal pages' or the footer's", () => {
  const english = catalogue("en");
  for (const key of REQUIRED) assert.ok(Object.hasOwn(english, key), `en/billing:${key}`);
  assert.deepEqual(Object.keys(english).filter((key) => NOT_BILLING.test(key)), []);
});

test("the spec's sentences G2, G3, B1–B5 read exactly as approved in English (§2.9)", () => {
  const english = catalogue("en");
  assert.equal(english["billing.checkout.countryUnavailable"], "Paid plans aren't available in your country yet. You can keep using the Free plan.");
  assert.equal(english["billing.checkout.confirmCountry"], "Your connection looks like it's from {ipCountry}. Do you live in {declaredCountry}?");
  assert.equal(english["billing.checkout.total"], "{plan} — {net} + {taxLabel} = {total} per month. Renews on the {day} of each month until you cancel.");
  // As NETOPIA confirmed in writing: the card is remembered for the renewals, and neither NETOPIA nor we store the full
  // card details.
  assert.equal(english["billing.consent.renewal"], "I agree that {total} is charged to this card every month until I cancel, and that the card is remembered for these payments. The card is handled by NETOPIA Payments; neither NETOPIA nor we store the full card details. I can cancel at any time in Settings or at dezbatere.ro/cancel.");
  // Owner's decision of 16 November 2026: a withdrawal is paid for by the plan credit used alone; days do not count.
  assert.equal(english["billing.consent.immediateStart"], "Start my plan now. I understand that if I withdraw within 14 days, I pay only for the share of the plan's credit I have used.");
  assert.equal(english["billing.checkout.subscribeAndPay"], "Subscribe and pay");
  assert.equal(english["billing.checkout.waitingForBank"], "Waiting for your bank to confirm…");
  assert.equal(english["billing.checkout.willEmail"], "We'll email you as soon as your bank confirms.");
});

test("the closed-region and postal-code refusals read exactly as the owner approved in English (2026-10-20)", () => {
  const english = catalogue("en");
  // REGION_PAYMENT_UNAVAILABLE (403): payment is closed in the billing address's region; sign-up never is.
  assert.equal(english["billing.checkout.regionUnavailable"], "Paid plans aren't available in your region yet. You can keep using the Free plan.");
  // BILLING_POSTCODE_INVALID (422): the postal code does not fit its country's format.
  assert.equal(english["billing.checkout.postalCodeInvalid"], "Please check your postal code.");
  // REGION_TERMS_EXCLUDED (403): the billing address is in a region the Terms exclude (the owner's choice of 3 Nov 2026).
  assert.equal(english["billing.checkout.regionTermsExcluded"], "We don't offer Dialectical Engine in Tennessee or Mississippi, so we can't take payment for this address.");
});

test("Romanian names the order button as Terms §12 requires", () => {
  // (DB-IP's verbatim credit is the footer's, in the chrome namespace since R3-4: P21 checks it in all 35 locales.)
  assert.equal(catalogue("ro")["billing.checkout.subscribeAndPay"], "Comandă cu obligație de plată");
  assert.equal(LOCALES.length, 35);
});

test("each sentence shown before a paid click names the money it moves (A7: the announced price, A12: the hold)", () => {
  const english = catalogue("en");
  // The upgrade's new monthly price is what the next renewal charges without a notice; it must be seen first.
  assert.match(english["billing.subscription.upgradeQuote"], /\{recurringTotal\}/);
  assert.match(english["billing.subscription.downgraded"], /\{total\}/);
  // Ruling Q-7: before a downgrade, the date it starts and the lower plan's net price from the plans list. Terms §12
  // says prices include tax, so the figure is named as the price before tax, never as "+ tax".
  assert.match(english["billing.subscription.downgradeConfirm"], /\{date\}.*\{price\} a month before tax\..*with tax, once the change is scheduled/u);
  assert.doesNotMatch(english["billing.subscription.downgradeConfirm"], /\+ tax/u);
  assert.match(catalogue("ro")["billing.subscription.downgradeConfirm"], /\{date\}.*\{price\} pe lună fără taxe\..*cu taxe, după ce schimbarea este programată/u);
  // Romanian is an offered language: the refusal of a downgrade whose price changed is said in Romanian, not in the
  // English that stands in for the languages still to be translated.
  assert.equal(catalogue("ro")["billing.subscription.downgradePriceChanged"], "Prețul acestui abonament s-a schimbat cât timp pagina era deschisă, așa că nu s-a programat nimic. Alegeți-l din nou pentru a vedea prețul actual.");
  // Spec §1.3: "$20.00 + $4.20 VAT (21%, Romania)" — the tax amount, not only its rate.
  assert.match(english["billing.checkout.taxLabel"], /\{tax\}/);
  assert.match(english["billing.consent.renewal"], /\{total\}/);
});

test("each refusal D6b's routes answer is worded as the server means it, in English exactly", () => {
  const english = catalogue("en");
  const expected = {
    // UPGRADE_IN_PROGRESS (409): an earlier upgrade's payment has no outcome yet.
    "billing.subscription.upgradeInProgress": "Your last upgrade payment is still being confirmed. Please wait a few minutes and try again.",
    // UPGRADE_NOT_AVAILABLE_NOW (409): inside the renewal's lead, or too little of the period is left to price.
    "billing.subscription.upgradeNotAvailableNow": "Your plan is about to renew, so an upgrade can't start right now. You can upgrade as soon as the renewal has gone through.",
    "billing.subscription.upgradeNotHigher": "That plan isn't higher than your current plan. To move to a lower plan, choose it for your next renewal.",
    "billing.subscription.downgradeNotLower": "That plan isn't lower than your current plan.",
    // DOWNGRADE_NOT_AVAILABLE_NOW (409): the renewal charge for the next period is already written at the current plan.
    "billing.subscription.downgradeNotAvailableNow": "Your plan is renewing right now, so a change can't be scheduled yet. You can change it as soon as the renewal has gone through.",
    // DOWNGRADE_PRICE_CHANGED (409): the lower plan no longer costs what the confirmation showed.
    "billing.subscription.downgradePriceChanged": "That plan's price changed while this page was open, so nothing was scheduled. Choose it again to see the current price.",
    // WITHDRAWAL_WINDOW_CLOSED (409): the 14 days are over. Everyone served has the right (owner's decision of
    // 16 November 2026), so the sentence no longer says it may not apply where the person lives.
    "billing.subscription.withdrawWindowClosed": "The 14-day withdrawal period has ended. You can still cancel at any time.",
    // STEP_UP_REQUIRED (403): the grant expired or was used; the password and code were right.
    "billing.subscription.stepUpExpired": "Please confirm it's you again: that confirmation expired or was already used.",
    "billing.checkout.erasurePending": "Your account is scheduled for deletion. Cancel the deletion in Settings to subscribe or change your plan.",
    // CARD_CHANGE_NOT_AVAILABLE_NOW (409) and FAILED(CARD_CHECK_DEFERRED): a payment on the plan is still open, so
    // the new card is not saved and the hold is released; never worded as success.
    "billing.card.tryAgainShortly": "We couldn't save your new card just now because a payment on your plan is still being confirmed. Your current card stays in use; please try again in an hour.",
    // LEGAL_REACCEPTANCE_REQUIRED (403) from the checkout, and from D6b's upgrade, downgrade, undo and card routes.
    "billing.checkout.reacceptRequired": "Please accept the updated Terms first, then come back to this page.",
    // W10 (P2-M19): 429 ADMISSION_RATE_LIMITED, the hourly budgets of quotes, checkouts, plan changes, card changes
    // and the cancel link.
    "billing.checkout.rateLimited": "Too many tries in the last hour. Please try again later.",
    // W10 (P2-M18): 409 NOTHING_TO_CANCEL from the emailed cancel link; nothing was cancelled.
    "billing.cancelPage.nothingToCancel": "This link didn't cancel anything. Check your plan in Settings."
  };
  for (const [key, value] of Object.entries(expected)) assert.equal(english[key], value, key);
  // None of them may blame the password: only a refused step-up asks to check it (billing.subscription.withdrawRefused).
  for (const key of Object.keys(expected)) assert.doesNotMatch(english[key], /password|code/iu, key);
});

test("the preview's buyer rule (403 PREVIEW_TEAM_ONLY) has its own sentence, in English exactly, on the order page and in Settings", () => {
  const english = catalogue("en");
  assert.equal(english["billing.checkout.invitedBuyersOnly"],
    "Buying a plan is open only to invited accounts for now. You can keep using the Free plan.");
  // The order page maps the code through checkoutFailure.ts; Settings' upgrade through its own refusal table.
  assert.match(source("lib/billing/checkoutFailure.ts"), /PREVIEW_TEAM_ONLY: "billing\.checkout\.invitedBuyersOnly"/u);
  assert.match(source("components/billing/SubscriptionControls.tsx"), /PREVIEW_TEAM_ONLY: Object\.freeze\(\{ key: "billing\.checkout\.invitedBuyersOnly", reload: false \}\)/u);
  // Nothing was charged: the sentence blames neither the card nor the person, and names no password.
  assert.doesNotMatch(english["billing.checkout.invitedBuyersOnly"], /card|password|refused|declined/iu);
});

test("the withdrawal sentences give everyone the 14 days and one refund rule, in English exactly (owner's decision of 16 November 2026)", () => {
  const english = catalogue("en");
  // Who: everyone the site serves, wherever they live. No country or region is named.
  assert.equal(english["billing.withdrawPage.who"],
    "Wherever you live, you can withdraw from a paid plan within 14 days of subscribing, without giving a reason.");
  // What comes back: the price times the share of the plan's credit not used. Days elapsed do not count.
  assert.equal(english["billing.withdrawPage.refund"],
    "You get back the price minus the share of the plan's credit you have used, however many days have passed. If you have used none, you get the full price back. The money goes back to your card, and the plan ends at once.");
  assert.equal(english["billing.subscription.withdrawHint"],
    "You can withdraw until {date}. You get back the price minus the share of the plan's credit you have used. If you have used none, you get the full price back.");
  // No English billing sentence keeps the earlier rule (the larger of the days share or the credit share), limits the
  // right to a region, or says it may not apply where the person lives. The other 34 locales are held to the same
  // keys and placeholders by the parity test above; their wording is not read here.
  for (const [key, value] of Object.entries(english)) {
    assert.doesNotMatch(value, /the larger of|days used|pro rata/iu, `${key} keeps the earlier refund rule`);
    assert.doesNotMatch(value, /\b(?:EU|EEA|UK)\b|European Union|European Economic Area|United Kingdom/u, `${key} names a region`);
    assert.doesNotMatch(value, /(?:doesn't|does not|may not) apply where you live/iu, `${key} says the right may not apply`);
  }
});

test("/withdraw carries the page's one name and names the Settings buttons by their own labels", () => {
  const english = catalogue("en");
  const romanian = catalogue("ro");
  assert.equal(english["billing.withdrawPage.title"], "Withdraw from contract");
  assert.equal(romanian["billing.withdrawPage.title"], "Retragere din contract");
  // The page reads the labels from the Settings buttons' keys, so each step keeps its placeholder in every locale.
  for (const { code } of LOCALES) {
    const billing = catalogue(code);
    assert.ok(billing["billing.withdrawPage.step1"].includes("{withdraw}"), `${code}: step1 names the withdraw button`);
    assert.ok(billing["billing.withdrawPage.step2"].includes("{confirm}"), `${code}: step2 names the confirm button`);
    assert.equal(Object.hasOwn(billing, "billing.withdrawPage.how"), false, `${code}: the one-line route is gone`);
  }
});

test("the plans page and the checkout name the withdrawal function by the Settings buttons' own labels", () => {
  // OUG 34/2014 art. 6(1)(h): before the contract, where the withdrawal function is. The sentences quote the buttons,
  // so they must quote them as the buttons read, in English and in Romanian.
  for (const code of ["en", "ro"]) {
    const billing = catalogue(code);
    const withdraw = billing["billing.subscription.withdraw"];
    const confirm = billing["billing.subscription.withdrawConfirm"];
    assert.ok(billing["billing.checkout.withdrawalWhere"].includes(withdraw), `${code}: the checkout names ${withdraw}`);
    assert.ok(billing["billing.checkout.withdrawalWhere"].includes(confirm), `${code}: the checkout names ${confirm}`);
    assert.ok(billing["billing.pricing.faqWithdrawAnswer"].includes(withdraw), `${code}: the plans page names ${withdraw}`);
    // The confirmation email (M1) says where the button is, by the same label.
    const mail = JSON.parse(readFileSync(join(root, "../../packages/mail-templates/messages", code, "mail.json"), "utf8"));
    assert.ok(mail["mail.M1.withdrawal"].includes(withdraw), `${code}: M1 names ${withdraw}`);
  }
  const english = catalogue("en");
  assert.equal(english["billing.checkout.withdrawalWhere"],
    "You can withdraw within {days} days of subscribing, without giving a reason: in Settings, under Subscription, press “Withdraw from contract here”, then “Confirm withdrawal”.");
  assert.equal(english["billing.pricing.faqWithdrawQuestion"], "Can I withdraw after I subscribe?");
});

test("/pricing and /cancel say the plans renew monthly until cancelled, and the refund of the unused part as Terms §12 does", () => {
  const english = catalogue("en");
  assert.equal(english["billing.pricing.lede"],
    "Paid plans are monthly subscriptions, paid in advance, that renew every month until you cancel. Every paid plan has the same features and differs only in AI credit each month, with a daily and a weekly share so it lasts all month.");
  const refund = "If you cancel during a month you have paid for, you can also ask at support@dezbatere.ro for a refund of the share of that month's price you have not used, measured by the plan's credit, however many days have passed; once we refund, the plan ends.";
  assert.equal(english["billing.pricing.faqCancelAnswer"],
    `Yes, at any time, in Settings or on the cancel page without logging in. You keep your plan until the month you paid for ends. ${refund}`);
  assert.equal(english["billing.cancelPage.lede"],
    `Cancelling stops the renewal: you keep your plan until the end of the month you paid for. ${refund} Enter the email address of your account. We'll send you a link that cancels your plan. You don't need to log in.`);
  // The same refund rule, in the same words, as the English Terms (section 12, "Statutory rights first.").
  const terms = readFileSync(join(root, "legal/en/terms-of-service.md"), "utf8");
  for (const words of ["measured by the plan's credit, however many days have passed", "Ask at support@dezbatere.ro; once we refund, the plan ends."]) {
    assert.ok(terms.includes(words), `Terms §12 says: ${words}`);
  }
  for (const key of ["billing.pricing.faqCancelAnswer", "billing.cancelPage.lede"]) {
    assert.ok(english[key].includes("once we refund, the plan ends"), key);
  }
  const romanian = catalogue("ro");
  for (const key of ["billing.pricing.faqCancelAnswer", "billing.cancelPage.lede"]) {
    assert.ok(romanian[key].includes("odată ce am rambursat, abonamentul încetează"), `ro ${key}`);
  }
  assert.ok(romanian["billing.pricing.lede"].startsWith("Abonamentele plătite sunt lunare, se plătesc în avans și se reînnoiesc în fiecare lună până când le anulați."));
});

test("a plan paused by a payment dispute is cancelled with true words, in English exactly (P2-W10)", () => {
  const english = catalogue("en");
  // Its paid features stay paused: no sentence may promise them until a date, or offer an undo the server refuses.
  assert.equal(english["billing.subscription.cancelConfirmSuspended"],
    "Cancel your plan? It won't renew. Its paid features stay paused while the payment dispute is open.");
  assert.equal(english["billing.subscription.wontRenew"], "Your plan won't renew. You won't be charged again.");
  for (const code of LOCALES.map(({ code: locale }) => locale)) {
    const billing = catalogue(code);
    for (const key of ["billing.subscription.cancelConfirmSuspended", "billing.subscription.wontRenew"]) {
      assert.doesNotMatch(billing[key], /\{date\}/u, `${code}: ${key} names no date`);
    }
  }
});

test("each plan carries one name in every locale: the billing pages', /new's and the emails' (P17 ruling (c)1)", () => {
  const mailRoot = join(root, "../../packages/mail-templates/messages");
  for (const { code } of LOCALES) {
    const billing = catalogue(code);
    const newDebate = JSON.parse(source(`messages/${code}/newDebate.json`));
    const mail = JSON.parse(readFileSync(join(mailRoot, code, "mail.json"), "utf8"));
    for (const plan of ["FREE", "PLUS", "PRO", "MAX"]) {
      const name = billing[`billing.plans.${plan}.name`];
      assert.equal(name, mail[`mail.plan.${plan}`], `${code}: billing.plans.${plan}.name = mail.plan.${plan}`);
      assert.ok(newDebate[`newDebate.plan.current.${plan}`].endsWith(name), `${code}: newDebate.plan.current.${plan} names ${name}`);
    }
  }
});

// Part 3b S4d (P3-M12 and P3-I2's text half; the owner's rulings of 3 October 2026): /pricing says what is true.
// A paid debate starts on Balanced (Balanced stays the paid default), so the paid line names the three strengths a
// paid person chooses from instead of promising "the best models"; Free runs on low-cost models chosen for the most
// value inside Free's own cost cap (S4b), not on "the cheapest models". The lines below are the retired wording of
// every locale, which no catalogue may show again.
const RETIRED_PLAN_LINES = {
  ar: ["مناظِران، أرخص النماذج، إعدادات ثابتة", "3 مناظرين، كل الإعدادات، أفضل النماذج"],
  bg: ["2 участници в дебата, най-евтините модели, фиксирани настройки", "3 участници в дебата, всички настройки, най-добрите модели"],
  cs: ["2 účastníci debaty, nejlevnější modely, pevné nastavení", "3 účastníci debaty, všechna nastavení, nejlepší modely"],
  da: ["2 debattører, de billigste modeller, faste indstillinger", "3 debattører, alle indstillinger, de bedste modeller"],
  de: ["2 Debattierende, die günstigsten Modelle, feste Einstellungen", "3 Debattierende, alle Einstellungen, die besten Modelle"],
  el: ["2 συμμετέχοντες στην αντιπαράθεση, τα φθηνότερα μοντέλα, σταθερές ρυθμίσεις", "3 συμμετέχοντες στην αντιπαράθεση, όλες οι ρυθμίσεις, τα καλύτερα μοντέλα"],
  en: ["2 debaters, the cheapest models, fixed settings", "3 debaters, all settings, the best models"],
  es: ["2 participantes en el debate, los modelos más económicos, ajustes fijos", "3 participantes en el debate, todos los ajustes, los mejores modelos"],
  et: ["2 väitlejat, kõige odavamad mudelid, fikseeritud seaded", "3 väitlejat, kõik seaded, parimad mudelid"],
  fi: ["2 väittelijää, edullisimmat mallit, kiinteät asetukset", "3 väittelijää, kaikki asetukset, parhaat mallit"],
  fr: ["2 débatteurs, les modèles les moins chers, des réglages fixes", "3 débatteurs, tous les réglages, les meilleurs modèles"],
  ga: ["2 dhíospóireoir, na samhlacha is saoire, socruithe seasta", "3 dhíospóireoir, gach socrú, na samhlacha is fearr"],
  he: ["2 משתתפים בדיון, המודלים הזולים ביותר, הגדרות קבועות", "3 משתתפים בדיון, כל ההגדרות, המודלים הטובים ביותר"],
  hi: ["2 वाद-विवादकर्ता, सबसे सस्ते मॉडल, तय सेटिंग्स", "3 वाद-विवादकर्ता, सभी सेटिंग्स, सबसे अच्छे मॉडल"],
  hr: ["2 sudionika rasprave, najjeftiniji modeli, fiksne postavke", "3 sudionika rasprave, sve postavke, najbolji modeli"],
  hu: ["2 vitázó, a legolcsóbb modellek, rögzített beállítások", "3 vitázó, minden beállítás, a legjobb modellek"],
  id: ["2 pendebat, model termurah, pengaturan tetap", "3 pendebat, semua pengaturan, model terbaik"],
  it: ["2 partecipanti al dibattito, i modelli più economici, impostazioni fisse", "3 partecipanti al dibattito, tutte le impostazioni, i modelli migliori"],
  ja: ["ディベーター 2 名、最も安価なモデル、固定設定", "ディベーター 3 名、すべての設定、最高のモデル"],
  ko: ["토론자 2명, 가장 저렴한 모델, 고정 설정", "토론자 3명, 모든 설정, 최고의 모델"],
  lt: ["2 debatų dalyviai, pigiausi modeliai, fiksuoti nustatymai", "3 debatų dalyviai, visi nustatymai, geriausi modeliai"],
  lv: ["2 debatētāji, lētākie modeļi, fiksēti iestatījumi", "3 debatētāji, visi iestatījumi, labākie modeļi"],
  mt: ["2 dibattenti, l-irħas mudelli, settings fissi", "3 dibattenti, is-settings kollha, l-aqwa mudelli"],
  nl: ["2 debaters, de goedkoopste modellen, vaste instellingen", "3 debaters, alle instellingen, de beste modellen"],
  pl: ["2 uczestników debaty, najtańsze modele, stałe ustawienia", "3 uczestników debaty, wszystkie ustawienia, najlepsze modele"],
  pt: ["2 debatedores, os modelos mais baratos, definições fixas", "3 debatedores, todas as definições, os melhores modelos"],
  ro: ["2 participanți la dezbatere, cele mai ieftine modele, setări fixe", "3 participanți la dezbatere, toate setările, cele mai bune modele"],
  ru: ["2 участника дебатов, самые дешёвые модели, фиксированные настройки", "3 участника дебатов, все настройки, лучшие модели"],
  sk: ["2 účastníci debaty, najlacnejšie modely, pevné nastavenia", "3 účastníci debaty, všetky nastavenia, najlepšie modely"],
  sl: ["2 udeleženca razprave, najcenejši modeli, fiksne nastavitve", "3 udeleženci razprave, vse nastavitve, najboljši modeli"],
  sv: ["2 debattörer, de billigaste modellerna, fasta inställningar", "3 debattörer, alla inställningar, de bästa modellerna"],
  tr: ["2 tartışmacı, en ucuz modeller, sabit ayarlar", "3 tartışmacı, tüm ayarlar, en iyi modeller"],
  uk: ["2 учасники дебатів, найдешевші моделі, фіксовані налаштування", "3 учасники дебатів, усі налаштування, найкращі моделі"],
  vi: ["2 người tranh luận, các mô hình rẻ nhất, cài đặt cố định", "3 người tranh luận, mọi cài đặt, các mô hình tốt nhất"],
  zh: ["2 位辩手，最经济的模型，固定设置", "3 位辩手，全部设置，最好的模型"],
};

// V4 asks send no model strength, so English and Romanian no longer offer a pick of Best, Balanced or Economy: the paid
// line names the choice V4 does give (Quick look or Thorough, the words of v4.digMode.*), and the Free line says Free
// questions are public. The other languages were translated again on 24 November 2026: their paid line names the same
// choice in the words of their own v4.digMode.*, and offers no model strength either.
const V4_PLAN_LINES = {
  en: ["3 AIs from 3 companies when they can be reached, carefully chosen low-cost models, no web search, fixed settings. Free questions and their debates are public.",
    "5+ AIs from different companies when they can be reached, web search with a link to every page quoted, 3, 5 or 7 paths, and a choice of Quick look or Thorough for each question",
    ["Quick look", "Thorough"]],
  // Older than the English: it does not yet say "when they can be reached". It is translated with the other languages
  // before a release, and then this pin follows it.
  ro: ["3 modele de IA de la 3 companii, alese cu grijă dintre cele cu cost redus, fără căutare pe web, setări fixe. Întrebările din planul Gratuit și dezbaterile lor sunt publice.",
    "5+ modele de IA de la companii diferite, căutare pe web cu link către fiecare pagină citată, 3, 5 sau 7 căi și, pentru fiecare întrebare, alegerea între „Privire rapidă” și „Analiză amănunțită”",
    ["Privire rapidă", "Analiză amănunțită"]],
};

test("/pricing's plan lines say what is true: Free's low-cost models, and the choice a paid plan gives", () => {
  const english = catalogue("en");
  assert.equal(english["billing.pricing.freeFeatures"], V4_PLAN_LINES.en[0]);
  assert.equal(english["billing.pricing.paidFeatures"], V4_PLAN_LINES.en[1]);
  assert.equal(JSON.parse(source("messages/en/v4.json"))["v4.digMode.quick"], "Quick look");
  assert.equal(JSON.parse(source("messages/en/v4.json"))["v4.digMode.thorough"], "Thorough");
  // Spec 2026-10-05 §2.16.5 (Part C): under the cards, which show the connection's currency; it names no currency.
  assert.equal(english["billing.pricing.currencyNote"],
    "You pay in the currency of your billing country. At checkout you see the exact amount, with tax, before you pay.");
  assert.deepEqual(Object.keys(RETIRED_PLAN_LINES).sort(), LOCALES.map(({ code }) => code).sort());
  for (const { code } of LOCALES) {
    const billing = catalogue(code);
    const newDebate = JSON.parse(source(`messages/${code}/newDebate.json`));
    const [retiredFree, retiredPaid] = RETIRED_PLAN_LINES[code];
    assert.notEqual(billing["billing.pricing.freeFeatures"], retiredFree, `${code}: Free's line no longer promises the cheapest models`);
    assert.notEqual(billing["billing.pricing.paidFeatures"], retiredPaid, `${code}: the paid line no longer promises the best models`);
    if (code in V4_PLAN_LINES) {
      const [free, paid, depthNames] = V4_PLAN_LINES[code];
      assert.equal(billing["billing.pricing.freeFeatures"], free, `${code}: Free's line`);
      assert.equal(billing["billing.pricing.paidFeatures"], paid, `${code}: the paid line`);
      for (const name of depthNames) assert.ok(paid.includes(name), `${code}: the paid line names ${name}`);
      for (const strength of ["Best", "Balanced", "Economy"]) {
        const label = newDebate[`newDebate.modelStrength${strength}`];
        assert.ok(!paid.includes(label), `${code}: the paid line offers no model strength (${label})`);
      }
      continue;
    }
    // The paid line names the choice V4 gives with the very labels of this language's Quick look / Thorough switch.
    const v4 = JSON.parse(source(`messages/${code}/v4.json`));
    for (const mode of ["quick", "thorough"]) {
      const label = v4[`v4.digMode.${mode}`];
      assert.ok(billing["billing.pricing.paidFeatures"].includes(label), `${code}: the paid line names ${mode} as the switch does (${label})`);
    }
    for (const strength of ["Best", "Balanced", "Economy"]) {
      const label = newDebate[`newDebate.modelStrength${strength}`];
      assert.ok(!billing["billing.pricing.paidFeatures"].includes(label), `${code}: the paid line offers no model strength (${label})`);
    }
  }
});

// N20 (spec 2026-10-05 §2.18, §2.22): the card processor is NETOPIA Payments in every locale, and the card-saving
// agreement names it with the monthly total; nothing a customer reads names the previous card processor or a hold.
const PREVIOUS_PROCESSOR = new RegExp(["x", "money"].join(""), "iu");
test("every locale names NETOPIA Payments where it names the card processor, and never the previous one", () => {
  const english = catalogue("en");
  assert.equal(english["billing.checkout.cardNote"], "You pay on NETOPIA Payments' secure page. Your card number never reaches our servers.");
  assert.equal(english["billing.checkout.continueToCard"], "Subscribe and pay");
  assert.equal(english["billing.checkout.formUnavailable"], "The payment page could not be opened. Please try again in a minute.");
  assert.equal(catalogue("ro")["billing.checkout.continueToCard"], "Abonați-vă și plătiți");
  assert.equal(english["billing.card.countryRefused"], "We can't accept cards issued in that card's country. Nothing was charged, and your plan keeps the card it had.");
  assert.equal(JSON.parse(source("messages/en/legal.json"))["legal.notice.s04.payments"],
    "We accept Visa and Mastercard; we do not accept American Express. Card payments are processed by NETOPIA Payments. We never see or store your full card number.");
  assert.equal(JSON.parse(source("messages/ro/legal.json"))["legal.notice.s04.payments"],
    "Acceptăm Visa și Mastercard; nu acceptăm American Express. Plățile cu cardul sunt procesate de NETOPIA Payments. Nu vedem și nu păstrăm niciodată numărul complet al cardului dumneavoastră.");
  assert.equal(catalogue("ro")["billing.card.countryRefused"], "Nu putem accepta carduri emise în țara acestui card. Nu s-a încasat nimic, iar abonamentul dvs. păstrează cardul pe care îl avea.");
  for (const { code } of LOCALES) {
    const billing = catalogue(code);
    const legal = JSON.parse(source(`messages/${code}/legal.json`));
    for (const key of ["billing.checkout.cardNote", "billing.consent.renewal"]) {
      assert.ok(billing[key].includes("NETOPIA Payments"), `${code}: ${key} names NETOPIA Payments`);
    }
    assert.ok(legal["legal.notice.s04.payments"].includes("NETOPIA Payments"), `${code}: legal.notice.s04.payments`);
    // NETOPIA eligibility (2026-10-22): the accepted cards are named, in Latin script, with American Express refused.
    for (const brand of ["Visa", "Mastercard", "American Express"]) {
      assert.ok(legal["legal.notice.s04.payments"].includes(brand), `${code}: legal.notice.s04.payments names ${brand}`);
    }
    assert.ok(billing["billing.consent.renewal"].includes("dezbatere.ro/cancel"), `${code}: the cancel address`);
    assert.equal(Object.hasOwn(billing, "billing.card.holdNote"), false, `${code}: no hold sentence`);
    for (const [key, value] of [...Object.entries(billing), ...Object.entries(legal)]) {
      assert.doesNotMatch(value, PREVIOUS_PROCESSOR, `${code}: ${key}`);
    }
  }
});

test("the parts the redesign shows apart are the approved sentences, word for word, in every language (45-plans.js)", () => {
  // The design sets some sentences as a title and a line, or as separate facts; each part is its own key, and together
  // they are the whole approved sentence, so the legal wording cannot drift between the two.
  const PARTS = {
    "billing.cancelPage.lede": ["billing.cancelPage.ledeKeep", "billing.cancelPage.ledeRefund", "billing.cancelPage.ledeAsk"],
    "billing.cancelPage.sent": ["billing.cancelPage.sentTitle", "billing.cancelPage.sentText"],
    "billing.cancelPage.done": ["billing.cancelPage.doneTitle", "billing.cancelPage.doneText"],
    "billing.withdrawPage.refund": ["billing.withdrawPage.refundShare", "billing.withdrawPage.refundFull", "billing.withdrawPage.refundCard"],
    "billing.checkout.cardNote": ["billing.checkout.cardNoteSecure", "billing.checkout.cardNoteNever"],
    "billing.checkout.priceCleared": ["billing.checkout.priceClearedTitle", "billing.checkout.priceClearedText"],
    "billing.checkout.formUnavailable": ["billing.checkout.formUnavailableTitle", "billing.checkout.formUnavailableText"],
    "billing.checkout.failed": ["billing.checkout.failedTitle", "billing.checkout.failedText"],
    "billing.checkout.refundPending": ["billing.checkout.refundPendingTitle", "billing.checkout.refundPendingText"]
  };
  const squeeze = (text) => text.replace(/\s+/gu, "");
  for (const { code } of LOCALES) {
    const billing = catalogue(code);
    for (const [whole, parts] of Object.entries(PARTS)) {
      assert.equal(squeeze(parts.map((key) => billing[key]).join("")), squeeze(billing[whole]), `${code}: ${whole}`);
    }
    // The order's lines are the total sentence's own words: its words a month and its renewal sentence.
    const total = billing["billing.checkout.total"];
    assert.ok(total.includes(billing["billing.checkout.renews"]), `${code}: renews`);
    assert.ok(squeeze(total).includes(squeeze(billing["billing.checkout.totalPerMonth"])), `${code}: total a month`);
    assert.ok(billing["billing.checkout.taxLabel"].endsWith(billing["billing.checkout.taxRow"]), `${code}: tax row`);
  }
});

test("a paid size's tax after our price reads \"(+21 VAT)\", in the reader's numbers and with the tax's own name", async () => {
  const { formatTaxAdded } = await import("../billing/format.ts");
  assert.equal(formatTaxAdded("en", "21.00", "VAT"), "(+21 VAT)");
  assert.equal(formatTaxAdded("de", "3.80", "MwSt."), "(+3,80 MwSt.)");
  assert.equal(formatTaxAdded("en", "210.00", "Sales tax"), "(+210 Sales tax)");
  assert.equal(formatTaxAdded("en", "21", "VAT"), null);
  assert.equal(formatTaxAdded("en", "21.00", "  "), null);
});
