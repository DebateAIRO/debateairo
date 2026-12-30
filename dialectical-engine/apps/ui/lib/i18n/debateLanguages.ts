import { LOCALES } from "./locales.js";

/**
 * The Debates library's languages (V's design of 11 Dec 2026, draft B, the chip rail): each reader sees the public debates in their
 * own site language (the `debateai.locale` cookie) and in the languages they add. The added ones are kept in this cookie, written by
 * the browser and read by the server when it draws the library: their codes, each a language's first part (`de`, `fil`) or `und`,
 * joined with dots (`de.fr`). Each language has its own debates: a debate is never shown as a translation of another.
 *
 * V, 30 Dec 2026: the reader's own language is on at first and can be taken off like any other, so a reader can look at one
 * language that is not theirs, or take every language off and start again. The cookie then begins with that language after a
 * hyphen (`-en.de`, or `-en` alone). The mark counts only while that language is the reader's site language: a reader who changes
 * their site language starts with the new one on.
 */
export const DEBATE_LANGUAGES_COOKIE = "debateai.debateLanguages";

/** How many languages the list may be asked for at once, the reader's own included (the contract's PublicDebateLanguagesSchema). */
const DEBATE_LANGUAGES_MAX = 12;

/** A language as the public list names it: two or three lowercase letters, or `und` (its language could not be told). */
export const UNKNOWN_DEBATE_LANGUAGE = "und";
const CODE = /^[a-z]{2,3}$/u;
/** The reader's own language, taken off: its code after a hyphen. */
const TAKEN_OFF = /^-([a-z]{2,3})$/u;

/** The added languages a cookie holds, in the order they were added, each once; anything else in it is left out. */
export function parseDebateLanguages(value: string | undefined | null): readonly string[] {
  if (typeof value !== "string" || value.length === 0 || value.length > 64) return Object.freeze([]);
  return Object.freeze([...new Set(value.split(".").filter((code) => CODE.test(code)))].slice(0, DEBATE_LANGUAGES_MAX - 1));
}

/** The site language a cookie says the reader took off the list (`-en`), or null. Whose language it is now is the caller's to compare. */
export function parseDebateLanguageTakenOff(value: string | undefined | null): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 64) return null;
  for (const part of value.split(".")) {
    const code = TAKEN_OFF.exec(part)?.[1];
    if (code !== undefined) return code;
  }
  return null;
}

/**
 * The languages the list is asked for: the reader's own first unless they took it off, then the ones they added (never their own
 * twice). None at all when the reader took their own off and added no other.
 */
export function readerDebateLanguages(own: string, added: readonly string[], ownOn = true): readonly string[] {
  return Object.freeze([...(ownOn ? [own] : []), ...added.filter((code) => code !== own)].slice(0, DEBATE_LANGUAGES_MAX));
}

/** Whether one more language may be added to the reader's own (on or off, its place is kept) and the ones already added. */
export function mayAddDebateLanguage(added: readonly string[]): boolean {
  return added.length + 1 < DEBATE_LANGUAGES_MAX;
}

/**
 * Keeps the reader's choice for a year: the added languages and, when they took their own language off, that language (`takenOff`).
 * Their own language on and none added is how the list starts, so the cookie is then taken away.
 */
export function writeDebateLanguagesCookie(added: readonly string[], takenOff: string | null = null): void {
  const codes = added.filter((code) => CODE.test(code)).slice(0, DEBATE_LANGUAGES_MAX - 1);
  const value = [...(takenOff !== null && CODE.test(takenOff) ? [`-${takenOff}`] : []), ...codes].join(".");
  document.cookie = value === ""
    ? `${DEBATE_LANGUAGES_COOKIE}=; Path=/; SameSite=Lax; Max-Age=0`
    : `${DEBATE_LANGUAGES_COOKIE}=${value}; Path=/; SameSite=Lax; Max-Age=31536000`;
}

const SITE_NAMES: ReadonlyMap<string, string> = new Map(LOCALES.map(({ code, nativeName }) => [code, nativeName]));

/**
 * A language's name in its own language, as the language menu names the site's languages (no flags). A language the site is not
 * written in is named by the browser's or server's own language names; `und` is the reader's words for "not recognised".
 */
export function debateLanguageName(code: string, unknownName: string): string {
  if (code === UNKNOWN_DEBATE_LANGUAGE) return unknownName;
  const site = SITE_NAMES.get(code);
  if (site !== undefined) return site;
  try {
    const named = new Intl.DisplayNames([code], { type: "language" }).of(code);
    if (named !== undefined && named !== code) return named.charAt(0).toLocaleUpperCase(code) + named.slice(1);
  } catch {
    // An engine without names for it: its code.
  }
  return code.toUpperCase();
}

/** The direction a language is written in, for its name and its debates' questions. */
export function debateLanguageDirection(code: string): "ltr" | "rtl" {
  return ["ar", "he", "fa", "ur", "yi", "ps", "sd", "ug", "dv", "ckb", "prs"].includes(code) ? "rtl" : "ltr";
}

export type DebateLanguageChoice = Readonly<{ code: string; name: string; total: number }>;

/**
 * What the reader can add: every language with public debates that is not on yet, most debates first, then every other site
 * language with none yet, by name. `und` only when such debates exist.
 */
export function debateLanguageChoices(
  on: readonly string[], counts: readonly Readonly<{ code: string; total: number }>[], unknownName: string, collator: Intl.Collator
): Readonly<{ withDebates: readonly DebateLanguageChoice[]; withoutDebates: readonly DebateLanguageChoice[] }> {
  const shown = new Set(on);
  const withDebates = counts.filter(({ code, total }) => total > 0 && !shown.has(code))
    .map(({ code, total }) => Object.freeze({ code, name: debateLanguageName(code, unknownName), total }));
  const counted = new Set(counts.map(({ code }) => code));
  const withoutDebates = LOCALES.filter(({ code }) => !shown.has(code) && !counted.has(code))
    .map(({ code, nativeName }) => Object.freeze({ code, name: nativeName, total: 0 }))
    .sort((a, b) => collator.compare(a.name, b.name));
  return Object.freeze({ withDebates: Object.freeze(withDebates), withoutDebates: Object.freeze(withoutDebates) });
}
