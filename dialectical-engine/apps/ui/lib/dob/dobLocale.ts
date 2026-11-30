import { dobOrderForLocale, type DobErrorCode, type DobOrder } from "@debateai/kernel";
import { getLocale } from "../i18n/locales.js";
import { t, type MessageCatalog } from "../i18n/translate.js";

/** How the date-of-birth widget reads the UI locale: field order, script direction and Intl tag. */
export type DobLocale = Readonly<{ tag: string; order: DobOrder; dir: "ltr" | "rtl" }>;

/**
 * Explicit US/UK preferences determine formatting: a reader who chose English (US) gets MDY. Plain `en` (no region
 * chosen, the default) follows the design (30-auth.js SignUp: Day, Month, Year) whatever the browser's region, so it
 * reads DMY. The redesign's round two (30 Nov 2026) ended `en`'s Accept-Language rule; the parameter stays for callers.
 */
export function resolveDobLocale(uiLocale: string, _acceptLanguage: string | null = null): DobLocale {
  const definition = getLocale(uiLocale);
  const tag: string = definition.code === "en" ? "en-GB" : definition.code;
  return { tag, order: dobOrderForLocale(tag), dir: definition.dir };
}

/** The validity line for a failed check, in the widget's field order. */
export function dobErrorMessage(catalog: MessageCatalog, code: DobErrorCode, order: DobOrder): string {
  const monthFirst = order[0] === "m";
  switch (code) {
    case "incomplete":
      return monthFirst ? t(catalog, "auth.dob.incompleteMonthFirst") : t(catalog, "auth.dob.incomplete");
    case "impossible":
      return monthFirst ? t(catalog, "auth.dob.impossibleMonthFirst") : t(catalog, "auth.dob.impossible");
    case "before":
      return t(catalog, "auth.dob.beforeMinYear");
    case "future":
      return t(catalog, "auth.dob.future");
  }
}
