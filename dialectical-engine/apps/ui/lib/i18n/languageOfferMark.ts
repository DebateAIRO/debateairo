import { LANGUAGE_OFFER_DISMISSED_KEY } from "./localeChoice.js";
import type { LocaleCode } from "./locales.js";

/*
 * The debate page's offer to show the page in the debate's language is drawn by the server, so it does not arrive after
 * the page and push the answer down. A reader who said "No, thanks" to that language must not see it again, and that
 * choice lives only in the browser's session storage (localeChoice.ts: never a cookie, so the server cannot know it).
 * So the page sends one short line of script ahead of the offer: it runs before the offer is drawn and, for such a
 * reader, marks <html> with the language. The stylesheet keeps a marked page's offer unseen
 * (app/design/screens/15-classic.css) until the page's scripts take the offer away (components/QuestionLanguageOffer.tsx).
 * A plain module: the page's server file and the offer's browser file both read it.
 */

/** The attribute on <html> that says: this reader dismissed the offer for the language it names. */
export const LANGUAGE_OFFER_DISMISSED_ATTRIBUTE = "data-language-offer-dismissed";

/** The line of script that marks the page when `language` is among the dismissed ones. It can fail in no way that shows. */
export function dismissedOfferMarkScript(language: LocaleCode): string {
  return `try{if(JSON.parse(sessionStorage.getItem(${JSON.stringify(LANGUAGE_OFFER_DISMISSED_KEY)})||"[]").indexOf(${JSON.stringify(language)})>-1)`
    + `document.documentElement.setAttribute(${JSON.stringify(LANGUAGE_OFFER_DISMISSED_ATTRIBUTE)},${JSON.stringify(language)})}catch(e){}`;
}
