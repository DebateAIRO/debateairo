"use client";

import { useContext, useEffect, useSyncExternalStore } from "react";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { legalLocale, type CatalogLocaleCode } from "@/lib/i18n/locales";
import type { LegalDocument, LegalDocumentKey } from "@/lib/legalDocument";
import { sameEdition, summarizeLegalDocument, type LegalDocumentSummary } from "@/lib/legal/summary";
import { LegalDocumentsContext } from "./LegalDocumentsProvider";

/*
 * The full texts are never part of the JavaScript every page loads. Each language's Privacy Policy and Terms is a
 * file of its own that the browser fetches the first time a person opens that document, and keeps afterwards (the
 * built files are named by their content). A page knows each document's edition from the summary the layout serves
 * (LegalDocumentsProvider), so what a person accepts can be named without fetching any text.
 */
function importText(locale: CatalogLocaleCode, key: LegalDocumentKey): Promise<LegalDocument> {
  if (locale === "en") {
    return key === "privacy"
      ? import("@/lib/privacyPolicy").then(({ PRIVACY_POLICY }) => PRIVACY_POLICY)
      : import("@/lib/termsOfService").then(({ TERMS_OF_SERVICE }) => TERMS_OF_SERVICE);
  }
  return key === "privacy"
    ? import(`../../lib/legal/${locale}/privacyPolicy.ts`).then(({ PRIVACY_POLICY }) => PRIVACY_POLICY as LegalDocument)
    : import(`../../lib/legal/${locale}/termsOfService.ts`).then(({ TERMS_OF_SERVICE }) => TERMS_OF_SERVICE as LegalDocument);
}

type Entry =
  | Readonly<{ state: "loading" }>
  | Readonly<{ state: "failed" }>
  | Readonly<{ state: "ready"; document: LegalDocument }>;

const LOADING: Entry = Object.freeze({ state: "loading" });
const FAILED: Entry = Object.freeze({ state: "failed" });

/** The texts this browser tab has fetched, by language and document, shared by every component that shows one. */
const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
const entryId = (locale: CatalogLocaleCode, key: LegalDocumentKey): string => `${locale}/${key}`;

function put(id: string, entry: Entry): void {
  entries.set(id, entry);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Fetches (once) the exact edition of one document in one language. There is no fallback to another language. */
export function loadClientLegalDocument(locale: CatalogLocaleCode, key: LegalDocumentKey): Promise<LegalDocument> {
  const id = entryId(locale, key);
  const held = entries.get(id);
  if (held?.state === "ready") return Promise.resolve(held.document);
  if (held?.state !== "loading") put(id, LOADING);
  return importText(locale, key).then(
    (document) => {
      put(id, Object.freeze({ state: "ready", document }));
      return document;
    },
    (failure: unknown) => {
      if (entries.get(id)?.state !== "ready") put(id, FAILED);
      throw failure;
    }
  );
}

/** Puts a text into the tab's store as if it had been fetched. Render tests use it to show a document of their own. */
export function rememberLegalDocument(locale: CatalogLocaleCode, document: LegalDocument): void {
  put(entryId(locale, document.key), Object.freeze({ state: "ready", document }));
}

/** Empties the tab's store, so the next opening fetches again. Render tests use it to start from a fresh page. */
export function forgetLegalDocuments(): void {
  entries.clear();
  for (const listener of listeners) listener();
}

function useEntry(locale: CatalogLocaleCode, key: LegalDocumentKey): Entry | undefined {
  const id = entryId(locale, key);
  return useSyncExternalStore(subscribe, () => entries.get(id), () => undefined);
}

/** `override` replaces the page language: sign-up in Canada shows both documents in French first (canadaLegalLanguage.ts). */
function useDocumentLocale(override: CatalogLocaleCode | undefined): CatalogLocaleCode {
  const { locale } = useChromeI18n();
  return override ?? legalLocale(locale);
}

function useServedSummary(key: LegalDocumentKey, locale: CatalogLocaleCode): LegalDocumentSummary | undefined {
  const provided = useContext(LegalDocumentsContext);
  return provided !== null && legalLocale(provided.locale) === locale ? provided[key] : undefined;
}

const loadedSummaries = new WeakMap<LegalDocument, LegalDocumentSummary>();
function summaryOf(document: LegalDocument): LegalDocumentSummary {
  let summary = loadedSummaries.get(document);
  if (summary === undefined) {
    summary = summarizeLegalDocument(document);
    loadedSummaries.set(document, summary);
  }
  return summary;
}

export type LegalDocumentFacts = Readonly<{
  /** The edition an acceptance names; null only while a language the page was not served is still being fetched. */
  summary: LegalDocumentSummary | null;
  /**
   * The text fetched for this language is not the edition the page was rendered with (a new release went out in
   * between). Whoever asks for an acceptance must then take its "documents were updated" path and send nothing.
   */
  stale: boolean;
}>;

/**
 * What a page needs to know about a document without showing it. For the page's language that is the summary the
 * layout served, and no text is fetched. For another language (Canada's French or English at sign-up) the page was
 * served no summary, so the text is fetched and the summary is cut from it.
 */
export function useLegalDocumentSummary(key: LegalDocumentKey, override?: CatalogLocaleCode): LegalDocumentFacts {
  const locale = useDocumentLocale(override);
  const served = useServedSummary(key, locale);
  const entry = useEntry(locale, key);
  const needsText = served === undefined && entry === undefined;
  useEffect(() => {
    if (needsText) void loadClientLegalDocument(locale, key).catch(() => undefined);
  }, [needsText, locale, key]);
  const loaded = entry?.state === "ready" ? entry.document : undefined;
  return {
    summary: served ?? (loaded === undefined ? null : summaryOf(loaded)),
    stale: served !== undefined && loaded !== undefined && !sameEdition(served, loaded)
  };
}

export type LegalDocumentText =
  | Readonly<{ state: "loading" }>
  | Readonly<{ state: "failed"; retry: () => void }>
  /** `stale`: the text is not the edition the page's summary names (see LegalDocumentFacts). */
  | Readonly<{ state: "ready"; document: LegalDocument; stale: boolean }>;

/** The full text of one document, fetched when the component that asks for it is mounted (a document being opened). */
export function useLegalDocumentText(key: LegalDocumentKey, override?: CatalogLocaleCode): LegalDocumentText {
  const locale = useDocumentLocale(override);
  const served = useServedSummary(key, locale);
  const entry = useEntry(locale, key);
  useEffect(() => {
    if (entry === undefined) void loadClientLegalDocument(locale, key).catch(() => undefined);
  }, [entry, locale, key]);
  if (entry?.state === "ready") {
    return { state: "ready", document: entry.document, stale: served !== undefined && !sameEdition(served, entry.document) };
  }
  if (entry?.state === "failed") {
    return { state: "failed", retry: () => void loadClientLegalDocument(locale, key).catch(() => undefined) };
  }
  return TEXT_LOADING;
}

const TEXT_LOADING: LegalDocumentText = Object.freeze({ state: "loading" });
