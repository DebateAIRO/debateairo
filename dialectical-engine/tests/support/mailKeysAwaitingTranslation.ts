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
  "mail.statement.readButton",
  // The account mails and the password-reset and recovery mails, rewritten for the same frame.
  "auth.acc.consumer-recovery-v1.action", "auth.acc.consumer-recovery-v1.aside",
  "auth.acc.consumer-recovery-v1.body", "auth.acc.consumer-recovery-v1.headline",
  "auth.acc.consumer-recovery-v1.noCode", "auth.acc.consumer-recovery-v1.preheader",
  "auth.acc.consumer-recovery-v1.subject", "auth.acc.consumer-recovery-v1.validity",
  "auth.acc.email-change-confirm-v1.aside", "auth.acc.email-change-confirm-v1.body",
  "auth.acc.email-change-confirm-v1.headline", "auth.acc.email-change-confirm-v1.preheader",
  "auth.acc.email-change-confirm-v1.subject", "auth.acc.email-change-confirm-v1.validity",
  "auth.acc.email-change-notice-v1.action", "auth.acc.email-change-notice-v1.aside",
  "auth.acc.email-change-notice-v1.body", "auth.acc.email-change-notice-v1.preheader",
  "auth.acc.email-change-notice-v1.stays", "auth.acc.email-change-notice-v1.subject",
  "auth.acc.email-change-unavailable-v1.aside", "auth.acc.email-change-unavailable-v1.body",
  "auth.acc.email-change-unavailable-v1.headline", "auth.acc.email-change-unavailable-v1.nothing",
  "auth.acc.email-change-unavailable-v1.preheader", "auth.acc.email-change-unavailable-v1.signIn",
  "auth.acc.email-change-unavailable-v1.subject", "auth.acc.recovery-v1.action", "auth.acc.recovery-v1.aside",
  "auth.acc.recovery-v1.body", "auth.acc.recovery-v1.preheader", "auth.acc.recovery-v1.subject",
  "auth.acc.recovery-v1.validity", "auth.acc.security-cancelled-v1.aside", "auth.acc.security-cancelled-v1.body",
  "auth.acc.security-cancelled-v1.preheader", "auth.acc.security-cancelled-v1.subject",
  "auth.acc.security-codes-regenerated-v1.aside", "auth.acc.security-codes-regenerated-v1.body",
  "auth.acc.security-codes-regenerated-v1.headline", "auth.acc.security-codes-regenerated-v1.never",
  "auth.acc.security-codes-regenerated-v1.preheader", "auth.acc.security-codes-regenerated-v1.subject",
  "auth.acc.security-completion-v1.aside", "auth.acc.security-completion-v1.body",
  "auth.acc.security-completion-v1.preheader", "auth.acc.security-completion-v1.subject",
  "auth.acc.security-completion-v1.thanks", "auth.acc.security-method-changed-v1.aside",
  "auth.acc.security-method-changed-v1.body", "auth.acc.security-method-changed-v1.fine",
  "auth.acc.security-method-changed-v1.preheader", "auth.acc.security-method-changed-v1.subject",
  "auth.acc.security-new-sign-in-v1.aside", "auth.acc.security-new-sign-in-v1.body",
  "auth.acc.security-new-sign-in-v1.fine", "auth.acc.security-new-sign-in-v1.headline",
  "auth.acc.security-new-sign-in-v1.preheader", "auth.acc.security-new-sign-in-v1.subject",
  "auth.acc.security-recovery-code-used-v1.aside", "auth.acc.security-recovery-code-used-v1.body",
  "auth.acc.security-recovery-code-used-v1.preheader", "auth.acc.security-recovery-code-used-v1.subject",
  "auth.acc.security-recovery-completed-v1.aside", "auth.acc.security-recovery-completed-v1.body",
  "auth.acc.security-recovery-completed-v1.old", "auth.acc.security-recovery-completed-v1.preheader",
  "auth.acc.security-recovery-completed-v1.subject", "auth.acc.security-recovery-proved-v1.aside",
  "auth.acc.security-recovery-proved-v1.body", "auth.acc.security-recovery-proved-v1.preheader",
  "auth.acc.security-recovery-proved-v1.signedOut", "auth.acc.security-recovery-proved-v1.subject",
  "auth.acc.security-scheduled-v1.aside", "auth.acc.security-scheduled-v1.body",
  "auth.acc.security-scheduled-v1.cancel", "auth.acc.security-scheduled-v1.preheader",
  "auth.acc.security-scheduled-v1.subject", "auth.acc.verification-v1.action", "auth.acc.verification-v1.aside",
  "auth.acc.verification-v1.asideTitle", "auth.acc.verification-v1.body", "auth.acc.verification-v1.headline",
  "auth.acc.verification-v1.preheader", "auth.acc.verification-v1.subject", "auth.acc.verification-v1.validity",
  "auth.common.writeNow", "auth.emr.backup.proof.action", "auth.emr.backup.proof.aside",
  "auth.emr.backup.proof.body", "auth.emr.backup.proof.headline", "auth.emr.backup.proof.preheader",
  "auth.emr.backup.proof.subject", "auth.emr.backup.proof.validity", "auth.emr.backup.verified.body",
  "auth.emr.backup.verified.preheader", "auth.emr.backup.verified.subject", "auth.emr.mfa.cancelled.body",
  "auth.emr.mfa.cancelled.headline", "auth.emr.mfa.cancelled.paused", "auth.emr.mfa.cancelled.preheader",
  "auth.emr.mfa.cancelled.subject", "auth.emr.mfa.completed.body", "auth.emr.mfa.completed.headline",
  "auth.emr.mfa.completed.next", "auth.emr.mfa.completed.preheader", "auth.emr.mfa.completed.subject",
  "auth.emr.mfa.finish.action", "auth.emr.mfa.finish.aside", "auth.emr.mfa.finish.body",
  "auth.emr.mfa.finish.headline", "auth.emr.mfa.finish.preheader", "auth.emr.mfa.finish.subject",
  "auth.emr.mfa.finish.validity", "auth.emr.mfa.proof.action", "auth.emr.mfa.proof.aside", "auth.emr.mfa.proof.body",
  "auth.emr.mfa.proof.cancel", "auth.emr.mfa.proof.preheader", "auth.emr.mfa.proof.subject",
  "auth.emr.mfa.proof.validity", "auth.emr.mfa.refused.body", "auth.emr.mfa.refused.headline",
  "auth.emr.mfa.refused.preheader", "auth.emr.mfa.refused.subject", "auth.emr.mfa.started.aside",
  "auth.emr.mfa.started.body", "auth.emr.mfa.started.preheader", "auth.emr.mfa.started.subject",
  "auth.emr.mfa.waiting.action", "auth.emr.mfa.waiting.aside", "auth.emr.mfa.waiting.asideNoLink",
  "auth.emr.mfa.waiting.body", "auth.emr.mfa.waiting.headline", "auth.emr.mfa.waiting.preheader",
  "auth.emr.mfa.waiting.safe", "auth.emr.mfa.waiting.subject", "auth.emr.permit.cancelled.body",
  "auth.emr.permit.cancelled.headline", "auth.emr.permit.cancelled.preheader", "auth.emr.permit.cancelled.subject",
  "auth.emr.permit.finish.action", "auth.emr.permit.finish.aside", "auth.emr.permit.finish.body",
  "auth.emr.permit.finish.headline", "auth.emr.permit.finish.preheader", "auth.emr.permit.finish.subject",
  "auth.emr.permit.finish.validity", "auth.emr.permit.proof.action", "auth.emr.permit.proof.aside",
  "auth.emr.permit.proof.body", "auth.emr.permit.proof.cancel", "auth.emr.permit.proof.headline",
  "auth.emr.permit.proof.preheader", "auth.emr.permit.proof.subject", "auth.emr.permit.proof.validity",
  "auth.emr.permit.proof.yes", "auth.emr.permit.refused.again", "auth.emr.permit.refused.body",
  "auth.emr.permit.refused.headline", "auth.emr.permit.refused.preheader", "auth.emr.permit.refused.subject",
  "auth.emr.permit.waiting.action", "auth.emr.permit.waiting.after", "auth.emr.permit.waiting.aside",
  "auth.emr.permit.waiting.asideNoLink", "auth.emr.permit.waiting.body", "auth.emr.permit.waiting.headline",
  "auth.emr.permit.waiting.preheader", "auth.emr.permit.waiting.safe", "auth.emr.permit.waiting.subject",
  "auth.pwr.cancelled.body", "auth.pwr.cancelled.headline", "auth.pwr.cancelled.preheader",
  "auth.pwr.cancelled.subject", "auth.pwr.completed.body", "auth.pwr.completed.next", "auth.pwr.completed.preheader",
  "auth.pwr.completed.subject", "auth.pwr.proof.action", "auth.pwr.proof.aside", "auth.pwr.proof.body",
  "auth.pwr.proof.cancel", "auth.pwr.proof.headline", "auth.pwr.proof.preheader", "auth.pwr.proof.subject",
  "auth.pwr.proof.validity", "auth.pwr.refused.body", "auth.pwr.refused.next", "auth.pwr.refused.preheader",
  "auth.pwr.refused.subject"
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
