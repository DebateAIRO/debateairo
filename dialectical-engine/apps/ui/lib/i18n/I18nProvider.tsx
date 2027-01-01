"use client";

import { createContext, useContext, type ReactNode } from "react";
import { keepLanguageBook, type LanguageBook } from "./languageBook";
import type { LocaleCode } from "./locales";
import type { MessageCatalog } from "./translate";

export type I18nNamespace =
  | "chrome"
  | "home"
  | "newDebate"
  | "time"
  | "auth"
  | "public"
  | "debateViews"
  | "debateDrawers"
  | "debateChrome"
  | "settings"
  | "consent"
  | "support"
  | "compose"
  | "misc"
  | "legal"
  | "billing"
  | "password-reset"
  | "mfa-recovery"
  | "v4";

type I18nContextValue = Readonly<{
  locale: LocaleCode;
  catalog: MessageCatalog;
}>;

const I18nContext = createContext<I18nContextValue | null>(null);

/**
 * The root layout's provider. It also keeps the page's language book (languageBook.ts) before anything under it is drawn, on the server and
 * in the browser alike, so every date and list on the page is written from the same words in both.
 */
export function I18nProvider({
  locale,
  catalog,
  book,
  children
}: I18nContextValue & { book?: LanguageBook; children: ReactNode }) {
  if (book !== undefined) keepLanguageBook(book);
  return <I18nContext.Provider value={{ locale, catalog }}>{children}</I18nContext.Provider>;
}

export function useChromeI18n(): Readonly<{
  locale: LocaleCode;
  catalog: MessageCatalog;
}> {
  const context = useContext(I18nContext);
  if (context === null) throw new Error("useChromeI18n must be used within I18nProvider");
  return context;
}
