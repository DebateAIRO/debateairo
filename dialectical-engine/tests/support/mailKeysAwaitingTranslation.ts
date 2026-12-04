/**
 * Mail copy that is written in English first and translated before a release. A key whose name starts with one of
 * these prefixes holds the English sentence in every language's catalogue until then. The mail-language tests leave
 * such keys out of their "no English value is shipped" walk and check instead that every catalogue has them, with the
 * English placeholders. Translating a group means removing its prefix here, which puts its keys back under that walk.
 */
export const MAIL_KEY_PREFIXES_AWAITING_TRANSLATION: readonly string[] = Object.freeze([]);

/**
 * Single keys that wait, named whole: the sentences of the plan, code, report and data-export mails that were
 * rewritten for the shared mail frame, and the frame's own words. A whole name is used here, not a prefix, because
 * a group often holds one rewritten sentence beside translated ones that did not change.
 */
export const MAIL_KEYS_AWAITING_TRANSLATION: ReadonlySet<string> = new Set([
  "mail.M1.cancel", "mail.M1.factPrice", "mail.M1.factRenews", "mail.M1.formAttached", "mail.M1.headline",
  "mail.M1.preheader", "mail.M1.start", "mail.M1.subject", "mail.M1.termsAttached", "mail.M1.withdrawal",
  "mail.M1.withdrawalCost", "mail.M12.action", "mail.M12.button", "mail.M12.expiring", "mail.M12.headline",
  "mail.M12.missing", "mail.M12.preheader", "mail.M12.subject", "mail.M2.factDate", "mail.M2.factPaid",
  "mail.M2.headline", "mail.M2.invoiceAttached", "mail.M2.invoiceInSettings", "mail.M2.preheader", "mail.M2.subject",
  "mail.M2.viewInvoice", "mail.M3.cancel", "mail.M3.preheader", "mail.M4.cancel", "mail.M4.headline",
  "mail.M4.preheader", "mail.M5.addCard", "mail.M5.addCardButton", "mail.M5.addCardLast", "mail.M5.lastTry",
  "mail.M5.notTaken", "mail.M5.notTakenAmount", "mail.M5.notTakenNoRetry", "mail.M5.notTakenNoRetryAmount",
  "mail.M5.otherCardButton", "mail.M5.preheader", "mail.M5.retry", "mail.M5.secondTry", "mail.M5.subject",
  "mail.M5.subjectLast", "mail.M5.subjectSecond", "mail.M6.again", "mail.M6.moved", "mail.M6.preheader",
  "mail.M6.seePlans", "mail.M7.again", "mail.M7.openSettings", "mail.M7.preheader", "mail.M7.preheaderEnded",
  "mail.M7.undo", "mail.M7.until", "mail.M8.preheader", "mail.M8.subject", "mail.M8.subjectRefund",
  "mail.M8_RECEIVED.nameLabel", "mail.M8_RECEIVED.nameValue", "mail.M8_RECEIVED.preheader",
  "mail.M8_RECEIVED.statementLabel", "mail.M8_RECEIVED.statementValue", "mail.M9.button", "mail.M9.ignore",
  "mail.M9.press", "mail.M9.subject", "mail.M9.validity", "mail.common.buttonFallback", "mail.common.closing",
  "mail.common.footerCompany", "mail.common.footerDecision", "mail.common.footerHelp", "mail.common.notAsked",
  "mail.common.notYou", "mail.confirmCode.headline", "mail.confirmCode.notYou", "mail.confirmCode.preheader",
  "mail.confirmCode.subject", "mail.confirmCode.type", "mail.confirmCode.validity", "mail.export.download",
  "mail.export.headline", "mail.export.notYou", "mail.export.preheader", "mail.export.requested",
  "mail.export.validity", "mail.facts.date", "mail.facts.invoice", "mail.facts.paid", "mail.facts.plan",
  "mail.facts.planValue", "mail.facts.price", "mail.facts.renews", "mail.reportReady.preheader",
  "mail.reportReady.preheaderLink", "mail.reportReady.read", "mail.reportReady.readyAttached",
  "mail.signInCode.headline", "mail.signInCode.notYou", "mail.signInCode.preheader", "mail.signInCode.subject",
  "mail.signInCode.type", "mail.signInCode.validity", "mail.statement.labelDecided", "mail.statement.labelSource",
  "mail.statement.readButton"
]);

/**
 * Awaiting sentences that one language already has, because a rule needs it there before the release pass. The plan
 * email quotes the Settings button that starts a withdrawal, and Romanian law asks that the buyer be told where that
 * function is: the Romanian mail must quote the button as the Romanian page reads.
 */
export const MAIL_KEYS_TRANSLATED_AHEAD: Readonly<Record<string, readonly string[]>> = Object.freeze({
  "mail.M1.withdrawal": Object.freeze(["ro"])
});

export const awaitsTranslation = (key: string): boolean =>
  MAIL_KEYS_AWAITING_TRANSLATION.has(key) || MAIL_KEY_PREFIXES_AWAITING_TRANSLATION.some((prefix) => key.startsWith(prefix));
