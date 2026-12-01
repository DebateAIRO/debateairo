/**
 * Mail copy that is written in English first and translated before a release. A key whose name starts with one of
 * these prefixes holds the English sentence in every language's catalogue until then. The mail-language tests leave
 * such keys out of their "no English value is shipped" walk and check instead that every catalogue has them, with the
 * English placeholders. Translating a group means removing its prefix here, which puts its keys back under that walk.
 */
// Sign in with an emailed code (0200): the code's mail and the "new sign-in" notice; and the code that confirms an everyday
// action (0201). English in every catalogue until a release.
export const MAIL_KEY_PREFIXES_AWAITING_TRANSLATION: readonly string[] = Object.freeze(["mail.signInCode.", "auth.acc.security-new-sign-in-v1.", "mail.confirmCode."]);

export const awaitsTranslation = (key: string): boolean => MAIL_KEY_PREFIXES_AWAITING_TRANSLATION.some((prefix) => key.startsWith(prefix));
