/**
 * R-8's sixteen ids, ruling Q-5's owner template O2 (a refund that could not be completed), W9's (P2-I11)
 * M8_RECEIVED (a withdrawal's acknowledgement of receipt) and O2_WITHDRAWAL (a withdrawal the owner settles by hand),
 * W12's (P2-I16) O3 (a legal document or an email that was never sent), and N9's O4 (NETOPIA's message about an open
 * charge could not be verified), and N14's O2_REFUND_DUE and O2_REFUND_REMINDER (a NETOPIA refund for the owner to make
 * in NETOPIA's admin, and the daily list of the open ones), and N17's M12 (a card is needed before a renewal), and
 * M10_ENDED (the owner's decision of 24 October 2026: a lost charge-back ended the plan), and 0156's three MODERATION_ notices
 * (the owner's request of 5 November 2026: a person whose content a review took off the public page is told), and 0157's seven
 * MODERATION_STATEMENT_ kinds (the DSA statements of reasons, the owner's D1 of 6 November 2026), and 0172's MODERATION_MAIL_FAILED (M5, owner, 10 Nov
 * 2026: a moderation mail could not be created or sent; the staff alert beside PUBLIC_FLAG_WAITING), and 0176's four ends of a re-publish for a person
 * whose content left with other content (owner, 11 Nov 2026).
 */
export const MAIL_TEMPLATE_IDS = Object.freeze([
  "M1", "M2_INVOICE_LINK", "M2_INVOICE_ATTACHED", "M3", "M4", "M5A", "M5B", "M5C",
  "M6", "M7", "M8", "M8_RECEIVED", "M9", "M10", "M10_ENDED", "M11", "M11_DUPLICATE", "M12", "O1", "O2", "O2_WITHDRAWAL",
  "O2_REFUND_DUE", "O2_REFUND_REMINDER", "O3", "O4",
  "DATA_EXPORT", "TEAM_LIMIT_CHANGED", "TEAM_LIMIT_PARTNER_CHANGED", "TEAM_ALLOWANCE_CHANGED", "TEAM_ALLOWANCE_YOURS", "TEAM_INVITATION", "PUBLIC_REVIEW_CHANGED", "PUBLIC_FLAG_HIDDEN", "PUBLIC_FLAG_WAITING",
  "MODERATION_MAIL_FAILED",
  "LATE_WORK_STUCK",
  "AI_LINE_NOTICE",
  "MODERATION_DEBATE_HIDDEN", "MODERATION_CONTRIBUTION_REMOVED", "MODERATION_REPORT_REMOVED",
  "MODERATION_STATEMENT_DEBATE_HIDDEN", "MODERATION_STATEMENT_DEBATE_DECIDED", "MODERATION_STATEMENT_CONTRIBUTION_REMOVED", "MODERATION_STATEMENT_REPORT_REMOVED",
  "MODERATION_STATEMENT_CORRECTED", "MODERATION_STATEMENT_CONTRIBUTION_AFFECTED", "MODERATION_STATEMENT_REPORT_AFFECTED",
  "MODERATION_STATEMENT_CONTRIBUTION_DECIDED", "MODERATION_STATEMENT_REPORT_DECIDED",
  "MODERATION_STATEMENT_CONTRIBUTION_KEPT_OFF", "MODERATION_STATEMENT_REPORT_KEPT_OFF", "MODERATION_STATEMENT_CONTRIBUTION_BACK", "MODERATION_STATEMENT_REPORT_BACK",
  "PUBLIC_FLAG_ANSWER_RECEIPT", "PUBLIC_FLAG_ANSWER_AUTO_HIDDEN", "PUBLIC_FLAG_ANSWER_AUTO_NOT_FOUND", "PUBLIC_FLAG_ANSWER_NO_BREACH", "PUBLIC_FLAG_ANSWER_ACTED",
  "OUTBOUND_MAIL_SHARE", "OUTBOUND_MAIL_SIGN_UP_STOPPED", "OUTBOUND_MAIL_ALL_STOPPED",
  "REPORT_READY",
  "RUN_FAILURE_NOTICE",
  "RUN_FINISHED",
  "RUN_ENDED",
  "RUN_NOT_STARTED",
  "COPY_CLOSED", "COPY_PART_CHANGED", "COPY_OPEN_AGAIN",
  "SIGN_IN_CODE",
  "CONFIRM_CODE"
] as const);

export type MailTemplateId = (typeof MAIL_TEMPLATE_IDS)[number];

/**
 * How a param is checked and shown. plan: a plan id shown by its catalogue name. amount: a decimal
 * "24.20" shown in the email's currency (`params.currency`: USD, EUR or RON; USD when absent) in the locale. date: an ISO date or instant shown as a long date (UTC).
 * datetime: the same date plus 24-hour time, in UTC; or, when the email names a zone (`params.timeZone`, an IANA zone),
 * in that zone with its offset in brackets, "20 November 2026, 00:30 (GMT+2)". url: https
 * only, rendered as a link. count: a small whole number. text: one short line. block: the owner summary's
 * preformatted lines. flag: "true" or "false"; it only chooses a sentence and is never printed. notice: the blocks of a mail
 * made from the counts of the moment, one line of JSON (notice.ts).
 */
export type MailParamKind = "plan" | "amount" | "date" | "datetime" | "url" | "count" | "text" | "block" | "flag" | "notice";

/**
 * What a param-dependent paragraph tests. present: an optional param was given. true: a flag is "true".
 * nonzero: an amount is not 0.00.
 */
export type MailParamTest = "present" | "true" | "nonzero";

/**
 * What a sentence may depend on: an attachment the message REALLY carries (A26(b)). The sender derives the facts
 * from the attachments it was handed (`mailAttachmentFactsOf`); a resolver that found nothing adds none.
 */
export const MAIL_ATTACHMENT_FACTS = Object.freeze(["TERMS_TEXT", "INVOICE_PDF", "REPORT_PDF"] as const);
export type MailAttachmentFact = (typeof MAIL_ATTACHMENT_FACTS)[number];

/** The file names apps/api/src/mail-attachments.ts gives the two text attachments; the facts are read from them. */
export const TERMS_ATTACHMENT_FILENAME = "terms-of-service.txt";
export const WITHDRAWAL_FORM_ATTACHMENT_FILENAME = "withdrawal-form.txt";
/** A report's PDF is named as its download is, `debate-<slug>-<yyyy-mm-dd>.pdf` (apps/ui/lib/report/reportFilename.ts). */
const REPORT_PDF_FILENAME = /^debate-[a-z0-9-]+-\d{4}-\d{2}-\d{2}\.pdf$/;

export function mailAttachmentFactsOf(
  attachments: ReadonlyArray<Readonly<{ filename: string; contentType: string }>>
): ReadonlySet<MailAttachmentFact> {
  const facts = new Set<MailAttachmentFact>();
  for (const attachment of attachments) {
    if (attachment.filename === TERMS_ATTACHMENT_FILENAME && attachment.contentType.startsWith("text/plain")) {
      facts.add("TERMS_TEXT");
    }
    if (attachment.contentType === "application/pdf") facts.add("INVOICE_PDF");
    if (attachment.contentType === "application/pdf" && REPORT_PDF_FILENAME.test(attachment.filename)) facts.add("REPORT_PDF");
  }
  return facts;
}

/**
 * A sentence that depends on a param: `then` when the test holds, `otherwise` when not (`null` shows nothing). Either
 * side may itself be a condition, so one paragraph chooses among several sentences on two params.
 */
export type MailParamCondition = Readonly<{
  ifParam: string; test: MailParamTest; then: string | MailParamCondition; otherwise: string | MailParamCondition | null;
}>;

/**
 * One sentence of a mail: a catalogue key, a sentence that depends on an attachment (`attached` when the message
 * carries it, `missing` otherwise; both use the same params), or a sentence that depends on a param. A condition may
 * choose no sentence at all, and whatever holds it is then left out of the mail.
 */
export type MailSentence =
  | string
  | Readonly<{ ifAttached: MailAttachmentFact; attached: string | null; missing: string | MailParamCondition | null }>
  | MailParamCondition;

/**
 * One block of a mail, top to bottom. A bare sentence is a paragraph. The others name what the frame draws:
 * `block` the owner summary's preformatted lines (a block param); `button` the mail's one action, on a url param,
 * with its label's key; `link` a quieter second action; `code` a code the person types (a text param), shown large;
 * `small` small print; `sign` the closing line; `aside` the grey "wasn't you?" box, its title's key and its body;
 * `facts` rows of a label's key and a value; `notice` the blocks a notice param holds. A button or link on an optional url param that was left out is not shown.
 * A button also prints its full link in small type below it, for a mail program where buttons fail; `bare` leaves that
 * line out, for a mail whose sentence above the button already prints the link.
 */
export type MailParagraph =
  | MailSentence
  | Readonly<{ block: string }>
  | Readonly<{ notice: string }>
  | Readonly<{ button: string; label: string | MailParamCondition; bare?: true }>
  | Readonly<{ link: string; label: string }>
  | Readonly<{ code: string }>
  | Readonly<{ small: MailSentence }>
  | Readonly<{ sign: MailSentence }>
  | Readonly<{ aside: string; body: MailSentence }>
  | Readonly<{ facts: ReadonlyArray<Readonly<{ label: string; value: MailSentence }>> }>;

export type MailTemplateDefinition = Readonly<{
  catalogue: "mail" | "owner";
  /** The subject's key; a condition when the news differs by case, and it must then always choose one. */
  subject: string | MailParamCondition;
  /** The line at the top of the mail, when it is not the subject itself. */
  headline?: MailSentence;
  /** The line an inbox shows after the subject. */
  preheader?: MailSentence;
  paragraphs: ReadonlyArray<MailParagraph>;
  params: Readonly<Record<string, MailParamKind>>;
  /** 0157 (D6): a reply goes to the complaints route, SELLER_COMPANY.emails.authorities (office@), not to the noreply@ sender. */
  replyTo?: "authorities";
  /** Params a caller may leave out. Only the `then` sentence of a `present` test on that param reads one. */
  optional?: Readonly<Record<string, MailParamKind>>;
}>;

/** Filled from SELLER_COMPANY (P6a's mirror of COMPANY, R3-4) by the renderer; a caller passing one is refused. */
export const RESERVED_MAIL_PARAMS = Object.freeze(["merchantName", "merchantAddress", "merchantEmail", "merchantOfficeEmail", "brandName"] as const);

const define = (template: MailTemplateDefinition): MailTemplateDefinition => Object.freeze(template);
/**
 * W10 (P2-I21): `bankDeclined` is "true" only for a charge the bank declined (PAYMENT_DECLINED); every other failed
 * attempt (an outage past Q-1's 72 hours, our refused key, an unknown outcome, NETOPIA's own refusal, a tax service
 * that stayed down, a retry whose total changed) asked no bank, so its email never says one refused.
 * N11 (spec §2.9.2): the optional flag `confirmCard` is "true" for AUTHENTICATION_REQUIRED (the bank asked for its
 * security check on a renewal nobody was present to finish): its sentence replaces the bank's refusal. An M5 queued
 * without it reads as before.
 * B2 (NETOPIA answers 2026-10-21, Q15): the optional `endDate` (the dunning's last retry day) is given when the card
 * will not be tried again by itself (a refusal other than code 20): the first sentence says so, and the last one asks
 * for a card by then in place of the retry date. An M5 queued without it reads as before.
 * B1 (final review): the optional flag `bankAsked` is "true" for AUTHENTICATION_REQUIRED when the card is NOT tried
 * again by itself: only the first sentence of `confirmCard` (`mail.M5.bankAskedToConfirm`), never its promise to try
 * again after "we won't try this card again". `confirmCard` wins over it; it wins over the bank's refusal.
 */
const retry = Object.freeze({ plan: "plan", retryDate: "date", cardPageUrl: "url", bankDeclined: "flag" } as const);
/** A sentence shown only when its flag is "true", else `otherwise` (which may be another condition, or nothing). */
const when = (ifParam: string, then: string | MailParamCondition, otherwise: string | MailParamCondition | null = null): MailParamCondition => Object.freeze({ ifParam, test: "true", then, otherwise });
/**
 * 0157's statement of reasons (DSA Art 17(3)): what was done, where and for how long (the kind's own sentence, with the item's link); where the facts came
 * from; how automated means were used; the ground, one flag a rule; the link to the full statement; and the routes, office@ within six months among them.
 * Every fact is a flag or a link, so nothing the person did not see on the page is ever in the mail. The ground lines are each shown alone when true.
 * Final review (0172): `noFacts` is "true" for the kinds whose full statement carries no facts (CONTRIBUTION_AFFECTED, REPORT_AFFECTED,
 * CONTRIBUTION_DECIDED, REPORT_DECIDED: only the debate owner's statement does), so their link never promises "the facts we relied on".
 * 0176 (what was left of M3, owner, 11 Nov 2026): `other` is for the kinds told because their content left with someone else's (AFFECTED, DECIDED,
 * KEPT_OFF): the rule named is the other content's, so its intro says so ("for other content, not for yours") and never reads as a finding on theirs.
 */
const STATEMENT_GROUNDS = Object.freeze([["groundHold", "Hold"], ["groundUnlawful", "Unlawful"], ["groundHate", "Hate"], ["groundWeapons", "Weapons"], ["groundSuicide", "Suicide"],
  ["groundReligious", "Religious"], ["groundPersonal", "Personal"], ["groundIllegal", "Illegal"]] as const);
const statementParams = Object.freeze({ happened: "date", itemUrl: "url", statementUrl: "url", sourceReport: "flag", sourceEmail: "flag", sourceAuthority: "flag", sourceOwn: "flag",
  automatedDecision: "flag", automatedDetection: "flag", groundNone: "flag", noFacts: "flag", ...Object.fromEntries(STATEMENT_GROUNDS.map(([name]) => [name, "flag"])) } as Record<string, MailParamKind>);
/** The sentence above this button prints the statement's link, so the button repeats none. */
const STATEMENT_BUTTON = Object.freeze({ button: "statementUrl", label: "mail.statement.readButton", bare: true } as const);
const statement = (kind: string, other = false): MailTemplateDefinition => define({
  catalogue: "mail", subject: `mail.statement.${kind}Subject`,
  paragraphs: [
    `mail.statement.${kind}`,
    // Three of the statement's sentences answer how it started, who decided and under which rule, so they stand as
    // labelled rows. The rule's label is the lead-in sentence itself, so its words (and "not for yours") are kept.
    { facts: [
      { label: "mail.statement.labelSource",
        value: when("sourceReport", "mail.statement.sourceReport", when("sourceEmail", "mail.statement.sourceEmail", when("sourceAuthority", "mail.statement.sourceAuthority", when("sourceOwn", "mail.statement.sourceOwn")))) },
      { label: "mail.statement.labelDecided",
        value: when("automatedDecision", "mail.statement.automatedDecision", when("automatedDetection", "mail.statement.automatedDetection", "mail.statement.noAutomation")) },
      { label: other ? "mail.statement.groundIntroOther" : "mail.statement.groundIntro", value: when("groundNone", "mail.statement.groundNone") },
      ...STATEMENT_GROUNDS.map(([name, key]) => ({ label: other ? "mail.statement.groundIntroOther" : "mail.statement.groundIntro", value: when(name, `mail.statement.ground${key}`) }))
    ] },
    when("noFacts", "mail.statement.readFullNoFacts", "mail.statement.readFull"),
    STATEMENT_BUTTON,
    { small: "mail.statement.routes" }
  ],
  params: statementParams,
  replyTo: "authorities"
});
/**
 * 0176: the content is back on the page, so nothing is restricted and there is nothing to give reasons for or to challenge: what happened, and the
 * link to the notice in the account: its date and its two links, and no flag (the sender gives these kinds those three alone).
 */
const statementBack = (kind: string): MailTemplateDefinition => define({
  catalogue: "mail", subject: `mail.statement.${kind}Subject`,
  paragraphs: [`mail.statement.${kind}`, "mail.statement.readFullNoFacts", STATEMENT_BUTTON],
  params: { happened: "date", itemUrl: "url", statementUrl: "url" },
  replyTo: "authorities"
});
/**
 * M1 (owner, 10 Nov 2026): the reporter's mails say when an AI read the report first. `aiReadFirst` is optional (a mail queued before it reads as it did)
 * and is a flag: the receipt adds its own sentence, and NO_BREACH and ACTED (`aiFirst`) add the statements' "An AI read the report first. A person made
 * this decision." before the routes. The two automatic answers (AUTO_HIDDEN, AUTO_NOT_FOUND) already say an automatic check read it and take no flag.
 */
const flagAnswer = (kind: string, aiFirst = false): MailTemplateDefinition => define({
  catalogue: "mail", subject: `mail.flagAnswer.${kind}Subject`,
  paragraphs: aiFirst ? [`mail.flagAnswer.${kind}`, when("aiReadFirst", "mail.statement.automatedDetection"), { small: "mail.flagAnswer.routes" }] : [`mail.flagAnswer.${kind}`, { small: "mail.flagAnswer.routes" }],
  params: { happened: "date", itemUrl: "url" }, ...(aiFirst ? { optional: { aiReadFirst: "flag" } } : {}), replyTo: "authorities"
});
const retryOptional = Object.freeze({ confirmCard: "flag", bankAsked: "flag", endDate: "date", totalAmount: "amount" } as const);
/**
 * The first sentence of a failed-payment mail is true in every case: what could not be taken, with the amount when
 * the sender knows it, and that this card is not tried again when there is no retry. Then the bank's check or its
 * refusal, only when a bank really answered.
 */
const notTaken: ReadonlyArray<MailParagraph> = Object.freeze([
  {
    ifParam: "endDate", test: "present",
    then: { ifParam: "totalAmount", test: "present", then: "mail.M5.notTakenNoRetryAmount", otherwise: "mail.M5.notTakenNoRetry" },
    otherwise: { ifParam: "totalAmount", test: "present", then: "mail.M5.notTakenAmount", otherwise: "mail.M5.notTaken" }
  },
  {
    ifParam: "confirmCard", test: "true", then: "mail.M5.confirmCard",
    otherwise: {
      ifParam: "bankAsked", test: "true", then: "mail.M5.bankAskedToConfirm",
      otherwise: { ifParam: "bankDeclined", test: "true", then: "mail.M5.bankRefused", otherwise: null }
    }
  }
]);
/**
 * The end of a failed-payment mail: the card request by `endDate` when the card is not tried again, else the retry
 * date; then the one button, named for the case.
 */
const lastM5 = (noRetry: string, retried: string): ReadonlyArray<MailParagraph> => Object.freeze<MailParagraph[]>([
  { ifParam: "endDate", test: "present", then: noRetry, otherwise: retried },
  { button: "cardPageUrl", label: { ifParam: "endDate", test: "present", then: "mail.M5.addCardButton", otherwise: "mail.M5.otherCardButton" } }
]);
/** Each of the three mails has its own subject, so the last one never reads as a repeat of the first. */
const failedPayment = (subject: string, noRetry: string, retried: string): MailTemplateDefinition => define({
  catalogue: "mail", subject, headline: "mail.M5.subject", preheader: "mail.M5.preheader",
  paragraphs: [...notTaken, ...lastM5(noRetry, retried)],
  params: retry, optional: retryOptional
});
const charged = Object.freeze({ plan: "plan", totalAmount: "amount", chargeDate: "date" } as const);

export const MAIL_TEMPLATES: Readonly<Record<MailTemplateId, MailTemplateDefinition>> = Object.freeze({
  M1: define({
    catalogue: "mail", subject: "mail.M1.subject", headline: "mail.M1.headline", preheader: "mail.M1.preheader",
    paragraphs: [
      { facts: [
        { label: "mail.facts.plan", value: "mail.facts.planValue" },
        { label: "mail.facts.price", value: "mail.M1.factPrice" },
        { label: "mail.facts.renews", value: "mail.M1.factRenews" }
      ] },
      // Back to what the person paid for. Shown when the sender gives the site's address.
      { button: "startUrl", label: "mail.M1.start" },
      "mail.M1.cancel",
      // The sender gives withdrawalDays, and attaches the model form, when the buyer's tax country is on the
      // withdrawal list. The list, not this template, decides, so the three withdrawal sentences are optional.
      { ifParam: "withdrawalDays", test: "present", then: "mail.M1.withdrawal", otherwise: null },
      { ifParam: "withdrawalDays", test: "present", then: "mail.M1.withdrawalCost", otherwise: null },
      { small: { ifParam: "withdrawalDays", test: "present", then: "mail.M1.formAttached", otherwise: null } },
      // The accepted version's text is attached when its bytes still match; otherwise the mail says only where the
      // current Terms are, never that the current page is the version accepted.
      { small: { ifAttached: "TERMS_TEXT", attached: "mail.M1.termsAttached", missing: "mail.M1.termsCurrent" } }
    ],
    params: { plan: "plan", totalAmount: "amount", renewDate: "date", cancelPageUrl: "url", termsUrl: "url" },
    optional: { withdrawalDays: "count", startUrl: "url" }
  }),
  // A receipt is looked up again later, so it reads as rows. An invoice that lives online gets a button; one that
  // comes as a PDF is named as attached, or, when the PDF could not be had in time, as listed in Settings.
  M2_INVOICE_LINK: define({
    catalogue: "mail", subject: "mail.M2.subject", headline: "mail.M2.headline", preheader: "mail.M2.preheader",
    paragraphs: [
      { facts: [
        { label: "mail.facts.plan", value: "mail.facts.planValue" },
        { label: "mail.facts.paid", value: "mail.M2.factPaid" },
        { label: "mail.facts.date", value: "mail.M2.factDate" }
      ] },
      { button: "invoiceUrl", label: "mail.M2.viewInvoice" },
      { sign: "mail.common.closing" }
    ],
    params: { ...charged, invoiceUrl: "url" }
  }),
  M2_INVOICE_ATTACHED: define({
    catalogue: "mail", subject: "mail.M2.subject", headline: "mail.M2.headline", preheader: "mail.M2.preheader",
    paragraphs: [
      { facts: [
        { label: "mail.facts.plan", value: "mail.facts.planValue" },
        { label: "mail.facts.paid", value: "mail.M2.factPaid" },
        { label: "mail.facts.date", value: "mail.M2.factDate" },
        { label: "mail.facts.invoice", value: { ifAttached: "INVOICE_PDF", attached: "mail.M2.invoiceAttached", missing: "mail.M2.invoiceInSettings" } }
      ] },
      { sign: "mail.common.closing" }
    ],
    params: { ...charged, invoiceNumber: "text" }
  }),
  M3: define({
    catalogue: "mail", subject: "mail.M3.subject", preheader: "mail.M3.preheader",
    paragraphs: ["mail.M3.change", "mail.M3.cancel"],
    params: { plan: "plan", totalAmount: "amount", chargeDate: "date", cancelPageUrl: "url" }
  }),
  M4: define({
    catalogue: "mail", subject: "mail.M4.subject", headline: "mail.M4.headline", preheader: "mail.M4.preheader",
    paragraphs: ["mail.M4.reminder", "mail.M4.cancel"],
    params: { plan: "plan", totalAmount: "amount", renewDate: "date", cancelPageUrl: "url" }
  }),
  M5A: failedPayment("mail.M5.subject", "mail.M5.addCard", "mail.M5.retry"),
  M5B: failedPayment("mail.M5.subjectSecond", "mail.M5.addCard", "mail.M5.secondTry"),
  M5C: failedPayment("mail.M5.subjectLast", "mail.M5.addCardLast", "mail.M5.lastTry"),
  M6: define({
    catalogue: "mail", subject: "mail.M6.subject", preheader: "mail.M6.preheader",
    paragraphs: ["mail.M6.moved", "mail.M6.again", { button: "pricingUrl", label: "mail.M6.seePlans" }],
    params: { plan: "plan", pricingUrl: "url" }
  }),
  M7: define({
    catalogue: "mail", subject: "mail.M7.subject", preheader: when("canUndo", "mail.M7.preheader", "mail.M7.preheaderEnded"),
    paragraphs: [
      // A cancel that ends the plan at once (a payment was failing, the paid month was over, or the renewal was
      // minutes away) has no "until" to promise and no undo to offer: the sender says so with canUndo "false", and
      // "ended on" names no reason. A plan paused by a card dispute can be cancelled too (`paused` "true", with
      // canUndo "false"): it won't renew, its features stay paused while the dispute is open, and a dispute won
      // gives them back until {accessEndDate}.
      { ifParam: "paused", test: "true", then: "mail.M7.paused",
        otherwise: { ifParam: "canUndo", test: "true", then: "mail.M7.until", otherwise: "mail.M7.endedNow" } },
      { ifParam: "canUndo", test: "true", then: "mail.M7.undo", otherwise: "mail.M7.again" },
      { button: "settingsUrl", label: "mail.M7.openSettings" },
      { sign: "mail.common.closing" }
    ],
    params: { plan: "plan", accessEndDate: "date", settingsUrl: "url", canUndo: "flag" },
    optional: { paused: "flag" }
  }),
  M8: define({
    // The subject carries the news the person waits for: money on its way, or, when none is due, that it is done.
    catalogue: "mail",
    subject: { ifParam: "refundAmount", test: "nonzero", then: "mail.M8.subjectRefund", otherwise: "mail.M8.subject" },
    headline: "mail.M8.subject",
    preheader: { ifParam: "refundAmount", test: "nonzero", then: "mail.M8.preheader", otherwise: null },
    // A withdrawal whose used part covers the whole price refunds 0.00, and the mail then says nothing was due back.
    // One the owner settles at 0.00 (`ownerSettled` "true") usually had its money back already, so it says only that
    // nothing more is due.
    paragraphs: [{ ifParam: "refundAmount", test: "nonzero", then: "mail.M8.refunded",
      otherwise: { ifParam: "ownerSettled", test: "true", then: "mail.M8.nothingMoreDue", otherwise: "mail.M8.nothingDue" } }],
    params: { plan: "plan", refundAmount: "amount" },
    optional: { ownerSettled: "flag" }
  }),
  // The acknowledgement of a withdrawal on a durable medium (OUG 34/2014 art. 11^1(7); Directive 2011/83/EU art.
  // 11(3)), queued in the withdrawal's own transaction for every withdrawal, Settings and the owner's command alike. It
  // repeats the statement: the date and time it was made ({withdrawalDate}, printed in the buyer's zone, which the
  // sender names in `timeZone`), the plan and the day it started ({startDate}), and the buyer's name ({buyerName},
  // looked up when the email is sent, never kept in the queue). Then what happens to the money: the refund on its way
  // (a nonzero refundAmount; M8 says "refunded" once the money moved), nothing due back (0.00: this is then the only
  // email), or, without an amount, the owner's check (a refund was already made). startDate and buyerName are optional,
  // so a job queued without them, or a profile with no name, still reads whole.
  M8_RECEIVED: define({
    catalogue: "mail", subject: "mail.M8_RECEIVED.subject", preheader: "mail.M8_RECEIVED.preheader",
    paragraphs: [
      "mail.M8_RECEIVED.received",
      { facts: [
        { label: "mail.M8_RECEIVED.statementLabel", value: { ifParam: "startDate", test: "present", then: "mail.M8_RECEIVED.statementValue", otherwise: null } },
        { label: "mail.M8_RECEIVED.nameLabel", value: { ifParam: "buyerName", test: "present", then: "mail.M8_RECEIVED.nameValue", otherwise: null } }
      ] },
      {
        ifParam: "refundAmount", test: "nonzero", then: "mail.M8_RECEIVED.refunding",
        otherwise: { ifParam: "refundAmount", test: "present", then: "mail.M8_RECEIVED.nothingDue", otherwise: "mail.M8_RECEIVED.ownerReview" }
      }
    ],
    params: { plan: "plan", withdrawalDate: "datetime" },
    optional: { startDate: "date", buyerName: "text", refundAmount: "amount" }
  }),
  M9: define({
    catalogue: "mail", subject: "mail.M9.subject", preheader: "mail.M9.validity",
    paragraphs: [
      "mail.M9.press",
      { button: "cancelLinkUrl", label: "mail.M9.button" },
      { small: "mail.M9.validity" },
      { aside: "mail.common.notAsked", body: "mail.M9.ignore" }
    ],
    params: { cancelLinkUrl: "url" }
  }),
  M10: define({
    catalogue: "mail", subject: "mail.M10.subject",
    paragraphs: ["mail.M10.paused", "mail.M10.contact"],
    params: { plan: "plan" }
  }),
  // The owner's decision of 24 October 2026: NETOPIA reports a lost charge-back (status 10), and VERIFY_PAYMENT ends
  // the plan by itself, as `pnpm billing:dispute --outcome lost` does. M10 stays the email of a pause (status 9 or 16).
  M10_ENDED: define({
    catalogue: "mail", subject: "mail.M10_ENDED.subject",
    paragraphs: ["mail.M10_ENDED.ended", "mail.M10.contact"],
    params: { plan: "plan" }
  }),
  // M11 follows a payment refused for the card's country. A refused card change (P12e, CARD_CHECK_REFUSED) sends no
  // email, but the wording still names no plan and says "taken or held", so it would stay true there too. W10
  // (P2-M9): a refused renewal or upgrade ends the plan at once (VERIFY_PAYMENT's endRefusedPayment), and RefundDesk
  // then names it (`endedPlan`); a checkout's payment, whose plan never started, and an M11 queued before W10 carry
  // none, so they read as before.
  M11: define({
    catalogue: "mail", subject: "mail.M11.subject",
    paragraphs: ["mail.M11.refunded", { ifParam: "endedPlan", test: "present", then: "mail.M11.planEnded", otherwise: null }],
    params: { refundAmount: "amount" },
    optional: { endedPlan: "plan" }
  }),
  M11_DUPLICATE: define({
    catalogue: "mail", subject: "mail.M11_DUPLICATE.subject",
    paragraphs: ["mail.M11.duplicate"],
    params: { refundAmount: "amount" }
  }),
  // N17 (spec §2.15.3): ten days before a renewal of a plan with no usable card. `cardExpiring` "true": a card is held
  // but expires before the renewal; otherwise the last payment's card could not be kept (no token, or it was revoked).
  M12: define({
    catalogue: "mail", subject: "mail.M12.subject", headline: "mail.M12.headline", preheader: "mail.M12.preheader",
    paragraphs: [
      { ifParam: "cardExpiring", test: "true", then: "mail.M12.expiring", otherwise: "mail.M12.missing" },
      "mail.M12.action",
      { button: "cardPageUrl", label: "mail.M12.button" }
    ],
    params: { plan: "plan", renewDate: "date", cardPageUrl: "url", cardExpiring: "flag" }
  }),
  O1: define({
    catalogue: "owner", subject: "owner.O1.subject",
    paragraphs: ["owner.O1.intro", { block: "summaryText" }],
    params: { quarter: "text", summaryText: "block" }
  }),
  // Ruling Q-5: RefundDesk's dead-letter path (P9b) sends this to the owner at once. Our charge id, the amount and
  // the dead job's code; never a customer's name, email or card. P2-I5: a job the charge records no request for
  // (REFUND_NOT_REQUESTED, notRequested "true") moved no money and is no refund to make, so it says that instead:
  // nothing went to NETOPIA, the amount is only the job's, and whoever runs the server checks the charge's requests.
  // W9 (P2-M8): a real refund's O2 also names what the refund was for (`refundReason`, the intent's reason) and, for a
  // withdrawal's, its legal deadline and how to refund by hand so that M8 still follows (`refundDeadline`). Both are
  // optional, so an O2 queued before them renders as it did; RefundDesk sends neither for REFUND_NOT_REQUESTED.
  // P2-W4: REFUND_CHARGE_MISSING also takes the not-requested sentences (notRequested "true"). A job of another
  // payment system (OTHER_PAYMENT_SYSTEM, the optional flag `otherSystem` "true") says nothing was sent and nothing is
  // owed on this server, with no deadline; notRequested wins if both were ever set. Left out, it changes nothing.
  O2: define({
    catalogue: "owner", subject: "owner.O2.subject",
    paragraphs: [
      { ifParam: "notRequested", test: "true", then: "owner.O2.notRequestedIntro",
        otherwise: { ifParam: "otherSystem", test: "true", then: "owner.O2.otherSystemIntro", otherwise: "owner.O2.intro" } },
      "owner.O2.charge",
      { ifParam: "notRequested", test: "true", then: "owner.O2.notRequestedAmount", otherwise: "owner.O2.amount" },
      "owner.O2.reason",
      { ifParam: "refundReason", test: "present", then: "owner.O2.refundReason", otherwise: null },
      { ifParam: "refundDeadline", test: "present", then: "owner.O2.withdrawalDeadline", otherwise: null },
      { ifParam: "notRequested", test: "true", then: "owner.O2.notRequestedNext",
        otherwise: { ifParam: "otherSystem", test: "true", then: "owner.O2.otherSystemNext", otherwise: "owner.O2.next" } }
    ],
    params: { chargeRef: "text", refundAmount: "amount", reasonCode: "text", notRequested: "flag" },
    optional: { refundReason: "text", refundDeadline: "date", otherSystem: "flag" }
  }),
  // W9 (P2-I11): the O2 variant for a withdrawal handed to the owner (`refund_by_owner`: a dashboard refund or an
  // earlier request touched a payment), sent at once from the withdrawal's own transaction, so the 14-day refund
  // deadline never waits for the quarterly O1. The owner reference (an opaque id, what `pnpm billing:withdraw --owner`
  // takes), the summary's code WITHDRAWAL_BY_OWNER and two dates; never a customer's name, email or card. The settling
  // command is README §14.8's host form (a bare `pnpm billing:withdraw` has no settings in a root shell), a paragraph of
  // its own; it reads only ownerRef, so an O2_WITHDRAWAL queued before it renders it too.
  O2_WITHDRAWAL: define({
    catalogue: "owner", subject: "owner.O2_WITHDRAWAL.subject",
    paragraphs: [
      "owner.O2_WITHDRAWAL.intro", "owner.O2_WITHDRAWAL.owner", "owner.O2.reason", "owner.O2_WITHDRAWAL.deadline",
      "owner.O2_WITHDRAWAL.next", "owner.O2_WITHDRAWAL.command"
    ],
    params: { ownerRef: "text", reasonCode: "text", withdrawalDate: "date", refundDeadline: "date" }
  }),
  // N14 (spec §2.12.2, ruling C-3): a NETOPIA refund RefundDesk hands to the owner: one the site could not send to
  // NETOPIA itself after every try (`reasonCode`, the last failure's code), or any refund of a port with no refund
  // call. It carries our charge id, NETOPIA's payment number, the exact amount and currency, whether it is the whole
  // payment, the reason, a withdrawal's legal deadline, and the exact command that records it. Never a customer's name,
  // email or card. F6a (final review ops-3, ops-4): the steps say to look at the payment in NETOPIA's admin first, and the
  // command is the host's own form (`hostCommand`), longer than a text param's 200 characters, so it is a block: a
  // paragraph of its own, copied whole.
  O2_REFUND_DUE: define({
    catalogue: "owner", subject: "owner.O2_REFUND_DUE.subject",
    paragraphs: [
      { ifParam: "reasonCode", test: "present", then: "owner.O2_REFUND_DUE.introNotSent", otherwise: "owner.O2_REFUND_DUE.intro" },
      "owner.O2.charge", "owner.O2_REFUND_DUE.payment", "owner.O2_REFUND_DUE.amount",
      { ifParam: "whole", test: "true", then: "owner.O2_REFUND_DUE.whole", otherwise: "owner.O2_REFUND_DUE.part" },
      "owner.O2.refundReason",
      { ifParam: "refundDeadline", test: "present", then: "owner.O2_REFUND_DUE.deadline", otherwise: null },
      "owner.O2_REFUND_DUE.next",
      { ifParam: "whole", test: "true", then: "owner.O2_REFUND_DUE.recordedBySite", otherwise: "owner.O2_REFUND_DUE.command" },
      { block: "doneCommand" },
      "owner.O2_REFUND_DUE.reminded"
    ],
    params: {
      chargeRef: "text", paymentRef: "text", refundAmount: "amount", currency: "text", refundReason: "text", whole: "flag",
      doneCommand: "block"
    },
    optional: { refundDeadline: "date", reasonCode: "text" }
  }),
  // N14 (spec §2.12.2 item 3): the daily list of the open owner refunds, each with its exact command (`refundList`,
  // preformatted English lines built by RefundDesk). Our ids only.
  O2_REFUND_REMINDER: define({
    catalogue: "owner", subject: "owner.O2_REFUND_REMINDER.subject",
    paragraphs: ["owner.O2_REFUND_REMINDER.intro", { block: "refundList" }, "owner.O2_REFUND_REMINDER.seen"],
    params: { refundCount: "count", refundList: "block" }
  }),
  // W12 (P2-I16, the controller's ruling): the outbox worker's dead-letter hook sends this to the owner at once when an
  // invoice or credit-note job, or an email, dies (never for a dead O3 itself). The job kind, our own reference (a
  // charge id, or the email job's ref of template and ids), the dead job's code, and the steps (`nextSteps`, the same
  // wording the owner summary prints, with the `pnpm billing:invoice` command to copy); never a customer's name, email
  // or card.
  // N10/N11 (spec §2.8, §2.9, ruling C-8): the same O3 also carries a payment that needs the owner (an amount or customer
  // NETOPIA reports that our charge does not hold, a status whose meaning NETOPIA has not confirmed, a renewal NETOPIA
  // refused for our own settings or key, a renewal whose outcome stays open). Those set the optional flag `paymentAlert`
  // "true": the intro and the closing line then speak of the payment, never of a dead job. The reference is our own
  // charge id; never a customer's name, email or card.
  O3: define({
    catalogue: "owner", subject: "owner.O3.subject",
    paragraphs: [
      { ifParam: "paymentAlert", test: "true", then: "owner.O3.paymentIntro", otherwise: "owner.O3.intro" },
      "owner.O3.job", "owner.O3.reference", "owner.O2.reason", { block: "nextSteps" },
      { ifParam: "paymentAlert", test: "true", then: "owner.O3.paymentListed", otherwise: "owner.O3.listed" }
    ],
    params: { jobKind: "text", reference: "text", reasonCode: "text", nextSteps: "block" },
    optional: { paymentAlert: "flag" }
  }),
  // N9 (spec 2026-10-05 §2.7.4 step 3): NETOPIA's message about one of our open charges failed verification. Sent at
  // once, at most one an hour (the intake's dedupe ref is the UTC hour). Our charge id, the time and the reason code;
  // never the message, its token or anything of the customer.
  O4: define({
    catalogue: "owner", subject: "owner.O4.subject",
    paragraphs: ["owner.O4.intro", "owner.O2.charge", "owner.O4.received", "owner.O2.reason", "owner.O4.next", "owner.O4.listed"],
    params: { chargeRef: "text", receivedAt: "text", reasonCode: "text" }
  }),
  // The report by email: the person asked for it when they pressed "Write it". It says the PDF is attached when the
  // message carries it, else why only the link is there; then the button to the report's page; and, in small print,
  // the site's own words that an AI wrote it and it may be inaccurate. No words of the debate are in the mail. `oneCompany` "true":
  // only AIs from one company took part in the debate, said in small print before those words; `otherCompanyChecked` "true" beside it:
  // one company's AIs wrote it and AIs of another joined in to check it, said in its place. Both left out, the mail is as before.
  REPORT_READY: define({
    catalogue: "mail", subject: "mail.reportReady.subject",
    preheader: { ifAttached: "REPORT_PDF", attached: "mail.reportReady.preheader", missing: "mail.reportReady.preheaderLink" },
    paragraphs: [
      { ifAttached: "REPORT_PDF", attached: "mail.reportReady.readyAttached", missing: "mail.reportReady.ready" },
      { ifAttached: "REPORT_PDF", attached: null,
        missing: when("pdfLanguage", "mail.reportReady.noPdfLanguage", when("pdfTooLarge", "mail.reportReady.noPdfSize", "mail.reportReady.noPdf")) },
      { button: "reportUrl", label: "mail.reportReady.read" },
      { small: when("otherCompanyChecked", "mail.reportReady.otherCompanyChecked", when("oneCompany", "mail.reportReady.oneCompany")) },
      { small: "mail.reportReady.aiWritten" },
      { small: "mail.reportReady.notAdvice" },
      { small: "mail.reportReady.why" }
    ],
    params: { reportUrl: "url", pdfLanguage: "flag", pdfTooLarge: "flag" },
    optional: { oneCompany: "flag", otherCompanyChecked: "flag" }
  }),
  // 0257: the person ticked "Email me when it has finished" on a debate or dig that no longer offered Continue; once it has finished,
  // one mail to the account's sign-in address, with the button to the debate's page (a dig's leads to its debate). No words of the debate.
  RUN_FINISHED: define({
    catalogue: "mail", subject: when("dig", "mail.runFinished.subjectDig", "mail.runFinished.subject"),
    paragraphs: [
      when("dig", "mail.runFinished.digDone", "mail.runFinished.done"),
      { button: "debateUrl", label: "mail.runFinished.read" },
      { small: "mail.runFinished.why" }
    ],
    params: { debateUrl: "url", dig: "flag" }
  }),
  // 0261: the person ticked "Email me when it has finished", and the team ended the debate or dig (or it ended by itself): one mail that it
  // cannot be continued, with the same button and the same small print. No words of the debate.
  RUN_ENDED: define({
    catalogue: "mail", subject: when("dig", "mail.runEnded.subjectDig", "mail.runEnded.subject"),
    paragraphs: [
      when("dig", "mail.runEnded.digDone", "mail.runEnded.done"),
      { button: "debateUrl", label: "mail.runEnded.read" },
      { small: "mail.runFinished.why" }
    ],
    params: { debateUrl: "url", dig: "flag" }
  }),
  // 0300: the person ticked the same box while the debate or dig waited for AIs, and it was closed before it could start: one mail that says why,
  // one flag a reason and a problem on our side when none is true. No words of the debate.
  RUN_NOT_STARTED: define({
    catalogue: "mail", subject: when("dig", "mail.runNotStarted.subjectDig", "mail.runNotStarted.subject"),
    paragraphs: [
      when("dig", "mail.runNotStarted.digDone", "mail.runNotStarted.done"),
      when("planEnded", "mail.runNotStarted.planEnded",
        when("choiceGone", when("dig", "mail.runNotStarted.choiceGoneDig", "mail.runNotStarted.choiceGone"),
          when("fundingEnded", "mail.runNotStarted.fundingEnded",
            when("underReview", "mail.runNotStarted.underReview",
              when("notPublic", "mail.runNotStarted.notPublic",
                when("digGone", "mail.runNotStarted.digGone", when("dig", "mail.runNotStarted.ourSideDig", "mail.runNotStarted.ourSide"))))))),
      { button: "debateUrl", label: "mail.runFinished.read" },
      { small: "mail.runFinished.why" }
    ],
    params: { debateUrl: "url", dig: "flag", planEnded: "flag", choiceGone: "flag", fundingEnded: "flag", underReview: "flag", notPublic: "flag", digGone: "flag" }
  }),
  // 0269: what a team review did to a person's private copy of a public debate. What happened to the copy, the date where there is one, and
  // links to the copy's page and to the Terms. The closed notice gives only the general reason (content the Terms don't allow, the catalogue's
  // fixed words); never which rule or what the content was, never who reported or decided, never a word of the debate (not its question either).
  COPY_CLOSED: define({
    catalogue: "mail", subject: "mail.copyNotice.closedSubject",
    paragraphs: ["mail.copyNotice.closed", { button: "copyUrl", label: "mail.copyNotice.closedButton" }, { small: "mail.M1.termsCurrent" }],
    params: { deleteOn: "date", copyUrl: "url", termsUrl: "url" }
  }),
  COPY_PART_CHANGED: define({
    catalogue: "mail", subject: "mail.copyNotice.changedSubject",
    paragraphs: ["mail.copyNotice.changed", { ifParam: "hiddenCount", test: "present", then: "mail.copyNotice.hidden", otherwise: null },
      { button: "copyUrl", label: "mail.copyNotice.openButton" }, { small: "mail.M1.termsCurrent" }],
    params: { copyUrl: "url", termsUrl: "url" }, optional: { hiddenCount: "count" }
  }),
  COPY_OPEN_AGAIN: define({
    catalogue: "mail", subject: "mail.copyNotice.openAgainSubject",
    paragraphs: ["mail.copyNotice.openAgain", { button: "copyUrl", label: "mail.copyNotice.openButton" }, { small: "mail.M1.termsCurrent" }],
    params: { copyUrl: "url", termsUrl: "url" }
  }),
  // Sign in with an emailed code: the six digits, to the account's sign-in address only. The code is never in the
  // subject (mail servers log subjects); it is in the preview line, so a phone's notification is enough to read it.
  // No date: the mail names the 10 minutes, and the person's time zone is not known here.
  SIGN_IN_CODE: define({
    catalogue: "mail", subject: "mail.signInCode.subject", headline: "mail.signInCode.headline", preheader: "mail.signInCode.preheader",
    paragraphs: [
      { code: "code" },
      "mail.signInCode.type",
      { small: "mail.signInCode.validity" },
      { aside: "mail.common.notYou", body: "mail.signInCode.notYou" }
    ],
    params: { code: "text" }
  }),
  // An emailed code that confirms an everyday action: the six digits, to the sign-in address only, never in the
  // subject. It says "confirm", never "sign in": the person is already signed in.
  CONFIRM_CODE: define({
    catalogue: "mail", subject: "mail.confirmCode.subject", headline: "mail.confirmCode.headline", preheader: "mail.confirmCode.preheader",
    paragraphs: [
      { code: "code" },
      "mail.confirmCode.type",
      { small: "mail.confirmCode.validity" },
      { aside: "mail.common.notYou", body: "mail.confirmCode.notYou" }
    ],
    params: { code: "text" }
  }),
  DATA_EXPORT: define({
    catalogue: "mail", subject: "mail.export.subject", headline: "mail.export.headline", preheader: "mail.export.preheader",
    paragraphs: [
      "mail.export.requested",
      { button: "downloadUrl", label: "mail.export.download" },
      { small: "mail.export.validity" },
      { aside: "mail.common.notAsked", body: "mail.export.notYou" }
    ],
    params: { requested: "date", expires: "datetime", downloadUrl: "url" }
  }),
  // 0156: what left the public page and when, and where the Terms are; no reason, no staff name, no text of the debate (decision 33).
  MODERATION_DEBATE_HIDDEN: define({
    catalogue: "mail", subject: "mail.moderation.debateSubject",
    paragraphs: ["mail.moderation.debateHidden", "mail.moderation.kept", "mail.M1.termsCurrent", "mail.moderation.mistake"],
    params: { happened: "date", termsUrl: "url" }
  }),
  MODERATION_CONTRIBUTION_REMOVED: define({
    catalogue: "mail", subject: "mail.moderation.contributionSubject",
    paragraphs: ["mail.moderation.contributionRemoved", "mail.moderation.kept", "mail.M1.termsCurrent", "mail.moderation.mistake"],
    params: { happened: "date", termsUrl: "url" }
  }),
  // A report is its writer's request on someone else's debate, so nothing says it stays theirs.
  MODERATION_REPORT_REMOVED: define({
    catalogue: "mail", subject: "mail.moderation.reportSubject",
    paragraphs: ["mail.moderation.reportRemoved", "mail.M1.termsCurrent", "mail.moderation.mistake"],
    params: { happened: "date", termsUrl: "url" }
  }),
  // 0157 (the owner's D1 of 6 November 2026): the statement of reasons, one template a kind, each the same parts (above). Its Reply-To is office@ (D6).
  MODERATION_STATEMENT_DEBATE_HIDDEN: statement("debateHidden"),
  MODERATION_STATEMENT_DEBATE_DECIDED: statement("debateDecided"),
  MODERATION_STATEMENT_CONTRIBUTION_REMOVED: statement("contributionRemoved"),
  MODERATION_STATEMENT_REPORT_REMOVED: statement("reportRemoved"),
  MODERATION_STATEMENT_CORRECTED: statement("corrected"),
  MODERATION_STATEMENT_CONTRIBUTION_AFFECTED: statement("contributionAffected", true),
  MODERATION_STATEMENT_REPORT_AFFECTED: statement("reportAffected", true),
  // 0172 (M3; the owner's decision D): the final decision, to each person whose dig or report left with the debate at its hide. One mail a person and kind.
  MODERATION_STATEMENT_CONTRIBUTION_DECIDED: statement("contributionDecided", true),
  MODERATION_STATEMENT_REPORT_DECIDED: statement("reportDecided", true),
  // 0176 (what was left of M3): the end of a review that put the debate back, to each person whose dig or report left with other content at its hide or
  // at a dig taken out: what stays off (a statement of reasons, the other content's ground), or that it is back. One mail a person and kind.
  MODERATION_STATEMENT_CONTRIBUTION_KEPT_OFF: statement("contributionKeptOff", true),
  MODERATION_STATEMENT_REPORT_KEPT_OFF: statement("reportKeptOff", true),
  MODERATION_STATEMENT_CONTRIBUTION_BACK: statementBack("contributionBack"),
  MODERATION_STATEMENT_REPORT_BACK: statementBack("reportBack"),
  // 0157 (DSA Art 16(4)-(6); the owner's D4): the answers to the person who reported. The date and the debate's link only: no words of the report
  // or the debate, no staff id. The receipt names no decision; each decision says how automated means were used and gives office@ and the routes.
  PUBLIC_FLAG_ANSWER_RECEIPT: define({ catalogue: "mail", subject: "mail.flagAnswer.receiptSubject", paragraphs: ["mail.flagAnswer.receipt", when("aiReadFirst", "mail.flagAnswer.aiReadFirst")], params: { happened: "date", itemUrl: "url" }, optional: { aiReadFirst: "flag" } }),
  PUBLIC_FLAG_ANSWER_AUTO_HIDDEN: flagAnswer("autoHidden"),
  PUBLIC_FLAG_ANSWER_AUTO_NOT_FOUND: flagAnswer("autoNotFound"),
  PUBLIC_FLAG_ANSWER_NO_BREACH: flagAnswer("noBreach", true),
  PUBLIC_FLAG_ANSWER_ACTED: flagAnswer("acted", true),
  // Decision 24: mail is not a private channel, so neither names an amount or a person.
  TEAM_LIMIT_CHANGED: define({
    catalogue: "owner", subject: "owner.teamLimit.changedSubject",
    paragraphs: ["owner.teamLimit.changed", "owner.teamLimit.open"], params: {}
  }),
  TEAM_LIMIT_PARTNER_CHANGED: define({
    catalogue: "owner", subject: "owner.teamLimit.partnerSubject",
    paragraphs: ["owner.teamLimit.partner", "owner.teamLimit.open"], params: {}
  }),
  // Decision 32, under the same rule: the Owner's notice and the member's.
  TEAM_ALLOWANCE_CHANGED: define({
    catalogue: "owner", subject: "owner.teamAllowance.changedSubject",
    paragraphs: ["owner.teamAllowance.changed", "owner.teamLimit.open"], params: {}
  }),
  // Decision 33, under the same rule: no debate, no text, no name.
  PUBLIC_REVIEW_CHANGED: define({
    catalogue: "owner", subject: "owner.publicReview.subject",
    paragraphs: ["owner.publicReview.changed", "owner.teamLimit.open"], params: {}
  }),
  // Decision 35, under the same rule.
  PUBLIC_FLAG_HIDDEN: define({
    catalogue: "owner", subject: "owner.publicFlag.hiddenSubject",
    paragraphs: ["owner.publicFlag.hidden", "owner.teamLimit.open"], params: {}
  }),
  PUBLIC_FLAG_WAITING: define({
    catalogue: "owner", subject: "owner.publicFlag.waitingSubject",
    paragraphs: ["owner.publicFlag.waiting", "owner.teamLimit.open"], params: {}
  }),
  // 0172, M5 (owner, 10 Nov 2026), under the same rule: no id, no debate, no person. Final review: no link to the team page, which shows no
  // moderation mail; the alert says only that it is retried and that the database operator can see which one.
  MODERATION_MAIL_FAILED: define({
    catalogue: "owner", subject: "owner.moderationMail.failedSubject",
    paragraphs: ["owner.moderationMail.failed"], params: {}
  }),
  // 0242: a story or a report whose automatic tries stopped (a day of them, the same failure twice at the same step, or a money stop),
  // once per round, to the team's support address. Ids, the step, the round, the tries and the last failure's code and step, and the
  // team page's link: never a word of the debate or a reply, never the person.
  LATE_WORK_STUCK: define({
    catalogue: "owner", subject: "owner.lateWork.subject",
    paragraphs: [when("dayOver", "owner.lateWork.stuck"), when("sameTwice", "owner.lateWork.repeated"), when("moneyStop", "owner.lateWork.final"),
      when("story", "owner.lateWork.press"), when("report", "owner.lateWork.report"), "owner.lateWork.ids", "owner.lateWork.open"],
    params: { step: "text", itemId: "text", runId: "text", round: "count", tries: "count", failureCode: "text", failureStep: "text", teamUrl: "url" },
    optional: { story: "flag", report: "flag", dayOver: "flag", sameTwice: "flag", moneyStop: "flag" }
  }),
  // The alarm emails about debates that wait for AIs, and the early one about a company's daily limit, to the team's support address.
  // Their blocks are composed from the counts of the minute (apps/api/src/right-now-mail.ts): company names, counts and times, never a
  // question or a person.
  AI_LINE_NOTICE: define({
    catalogue: "owner", subject: "owner.aiLine.subject", headline: "owner.aiLine.headline",
    paragraphs: [{ notice: "body" }, { small: "owner.aiLine.sentBy" }],
    params: { subject: "text", headline: "text", body: "notice" }
  }),
  // 0257: one failure of a debate's or dig's work on our side, to the team's support address, once per failure row: the first one
  // (parked for its automatic retry) says it is being tried again; a FAILED one whether its person can still press Continue, and until
  // when its texts are kept. Ids, codes, the place in our program and the team page's link: never a word of the debate, never the person.
  RUN_FAILURE_NOTICE: define({
    catalogue: "owner", subject: "owner.runFailure.subject",
    // The ids and codes are the failure's own; the other lines say where the debate or dig stands when the email is written.
    paragraphs: [when("failedNow", "owner.runFailure.failed", "owner.runFailure.stopped"), when("retrying", "owner.runFailure.retrying"),
      when("runningAgain", "owner.runFailure.runningAgain"), when("sinceFinished", "owner.runFailure.sinceFinished"),
      when("sinceDeleted", "owner.runFailure.sinceDeleted"),
      when("canContinue", "owner.runFailure.canContinue"), when("waitsForReopen", "owner.runFailure.reopen"),
      // 0267: a debate whose set-up failed, before any AI was asked, can be neither continued nor reopened.
      when("notStarted", "owner.runFailure.notStarted"), "owner.runFailure.ids",
      { ifParam: "keptUntil", test: "present", then: "owner.runFailure.kept", otherwise: null }, "owner.runFailure.open"],
    params: { kind: "text", code: "text", runId: "text", workItemId: "text", failureNo: "text", step: "text", path: "text", callSite: "text",
      firstFrame: "text", used: "count", teamUrl: "url", failedNow: "flag", retrying: "flag", runningAgain: "flag", sinceFinished: "flag",
      sinceDeleted: "flag", canContinue: "flag", waitsForReopen: "flag" },
    optional: { keptUntil: "date", notStarted: "flag" }
  }),
  TEAM_ALLOWANCE_YOURS: define({
    catalogue: "owner", subject: "owner.teamAllowance.yoursSubject",
    paragraphs: ["owner.teamAllowance.yours", "owner.teamAllowance.yoursNext"], params: {}
  }),
  // The invitation to join the team, to the invited account's own verified address. Its link carries the invitation's secret, which works
  // only for that account and with its security key. It names neither who invited nor which permissions: mail is not a private channel.
  TEAM_INVITATION: define({
    catalogue: "owner", subject: "owner.teamInvitation.subject", headline: "owner.teamInvitation.headline",
    paragraphs: [
      "owner.teamInvitation.invited",
      { button: "invitationUrl", label: "owner.teamInvitation.open" },
      "owner.teamInvitation.noKey",
      // The lifetime is a constant, not a setting: the database default of staff.invitation.expires_at.
      "owner.teamInvitation.validity",
      { small: "owner.teamInvitation.notExpected" }
    ],
    params: { invitationUrl: "url" }
  }),
  // The daily outbound mail limit (owner's rulings of 2026-11-01): counts and the UTC day only, never an address.
  OUTBOUND_MAIL_SHARE: define({
    catalogue: "owner", subject: "owner.outboundMail.share.subject",
    paragraphs: ["owner.outboundMail.share.body", "owner.outboundMail.count"],
    params: { day: "text", total: "text", limit: "text" }
  }),
  OUTBOUND_MAIL_SIGN_UP_STOPPED: define({
    catalogue: "owner", subject: "owner.outboundMail.signUpStopped.subject",
    paragraphs: ["owner.outboundMail.signUpStopped.body", "owner.outboundMail.count", "owner.outboundMail.resets"],
    params: { day: "text", total: "text", limit: "text" }
  }),
  OUTBOUND_MAIL_ALL_STOPPED: define({
    catalogue: "owner", subject: "owner.outboundMail.allStopped.subject",
    paragraphs: ["owner.outboundMail.allStopped.body", "owner.outboundMail.count", "owner.outboundMail.resets"],
    params: { day: "text", total: "text", limit: "text" }
  })
});
