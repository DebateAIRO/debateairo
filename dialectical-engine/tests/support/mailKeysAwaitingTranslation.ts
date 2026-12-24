/**
 * Mail copy that is written in English first and translated before a release. A key whose name starts with one of
 * these prefixes holds the English sentence in every language's catalogue until then. The mail-language tests leave
 * such keys out of their "no English value is shipped" walk and check instead that every catalogue has them, with the
 * English placeholders. Translating a group means removing its prefix here, which puts its keys back under that walk.
 */
export const MAIL_KEY_PREFIXES_AWAITING_TRANSLATION: readonly string[] = Object.freeze([]);

/**
 * Single keys that wait, named whole. A whole name is used here, not a prefix, when a group holds one rewritten
 * sentence beside translated ones that did not change.
 */
// The report mail's two lines on a debate one company's AIs wrote, nobody else's checking it and another company's joining in: English in every
// language but Romanian until the release's translation.
export const MAIL_KEYS_AWAITING_TRANSLATION: ReadonlySet<string> = new Set<string>(["mail.reportReady.oneCompany", "mail.reportReady.otherCompanyChecked"]);

/**
 * Awaiting sentences that one language already has, because a rule needs it there before the release pass: a key
 * listed above, with the languages that hold their own sentence for it.
 */
export const MAIL_KEYS_TRANSLATED_AHEAD: Readonly<Record<string, readonly string[]>> = Object.freeze({
  // The owner approved the Romanian sentence on 24 December 2026.
  "mail.reportReady.oneCompany": ["ro"],
  "mail.reportReady.otherCompanyChecked": Object.freeze(["ro"])
});

export const awaitsTranslation = (key: string): boolean =>
  MAIL_KEYS_AWAITING_TRANSLATION.has(key) || MAIL_KEY_PREFIXES_AWAITING_TRANSLATION.some((prefix) => key.startsWith(prefix));
