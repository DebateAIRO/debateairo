/**
 * Page sentences whose English changed after they were translated: until a language is translated again, its readers meet the old
 * sentence. Per key and language, the words of the old sentence that are no longer true, as that catalogue writes them. While a
 * catalogue still holds them, that translation is owed, and the release guide names the key (deploy/preview-release/v1/README.md,
 * "Before the first upload with results", point (f)). When no language of a key is owed any more, take the key off here and off the guide.
 *
 * Mail sentences have their own list (mailKeysAwaitingTranslation.ts); a page line that is still in English everywhere needs none: the
 * guide's test finds it by itself.
 */
export const PAGE_SENTENCES_OLDER_THAN_THEIR_ENGLISH: Readonly<Record<string, Readonly<Record<string, string>>>> = Object.freeze({});

/** The languages of one listed key whose catalogue still holds the old words. */
export const languagesOwed = (key: string, valueOf: (language: string) => string | undefined): string[] =>
  Object.entries(PAGE_SENTENCES_OLDER_THAN_THEIR_ENGLISH[key] ?? {}).filter(([language, words]) => valueOf(language)?.includes(words) === true).map(([language]) => language);
