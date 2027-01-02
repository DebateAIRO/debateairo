"use client";

import { Fragment, useLayoutEffect, useSyncExternalStore, type ReactNode } from "react";
import { LANGUAGE_OFFER_DISMISSED_ATTRIBUTE } from "@/lib/i18n/languageOfferMark";
import { dismissLanguageOffer, languageOfferDismissed, subscribeLanguageOffer, writeLocaleCookie } from "@/lib/i18n/localeChoice";
import type { LocaleCode, LocaleDefinition } from "@/lib/i18n/locales";
import { languageNameIn, languageOfferLocale } from "@/lib/i18n/questionLocale";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { I } from "@/components/ui/kit";

/**
 * A catalogue sentence with its placeholders filled as React nodes, so the
 * language's own name can be isolated as a run of its own (`<bdi>`, in that
 * language): an Arabic name inside an English sentence, or a Latin one inside a
 * Hebrew sentence, keeps its own direction.
 */
function fill(template: string, values: Readonly<Record<string, ReactNode>>): ReactNode {
  return template.split(/(\{[A-Za-z]+\})/u).map((part, index) => {
    const name = /^\{([A-Za-z]+)\}$/u.exec(part)?.[1];
    return <Fragment key={index}>{name !== undefined && name in values ? values[name] : part}</Fragment>;
  });
}

/**
 * The offer itself, for a language the reader has not dismissed. It names the
 * language in the INTERFACE's words with its own name in brackets ("This debate
 * is in Romanian (Română)"); where the interface cannot name it, it names it
 * once, in its own words. Exported for the owner's static preview, which shows
 * the strip as a first-time reader sees it.
 */
export function LanguageOfferStrip({
  target,
  interfaceLocale,
  catalog,
  displayNames = Intl.DisplayNames
}: {
  target: LocaleDefinition;
  interfaceLocale: LocaleCode;
  catalog: MessageCatalog;
  /** The browser's own language names; a test hands in one that cannot name the language. */
  displayNames?: typeof Intl.DisplayNames;
}) {
  const code = target.code as LocaleCode;
  const nativeName = <bdi lang={code}>{target.nativeName}</bdi>;
  const interfaceName = languageNameIn(code, interfaceLocale, displayNames);
  const language = interfaceName ?? nativeName;
  const text = interfaceName === null
    ? fill(t(catalog, "chrome.languageOffer.textNative"), { language })
    : fill(t(catalog, "chrome.languageOffer.text"), { language, nativeName });
  // Not drawn by the design: it takes the shared notice's look (a blue notice: we tell you) with the design's small
  // buttons, the switch as the main one and "No, thanks" quiet.
  // The language's name comes from the Intl data of whoever draws the strip. Where the server draws it first, the
  // browser's own data may word a name differently: the two lines that hold the name then keep the server's words
  // (suppressHydrationWarning) instead of the whole page being drawn again over a one-word difference.
  return (
    <section className="note tell gt-offer" data-part="language-offer" aria-label={t(catalog, "chrome.languageOffer.label")}>
      <I.globe />
      <div>
        <p data-part="offer-text" suppressHydrationWarning>{text}</p>
        <div className="gt-acts">
          <button
            type="button"
            className="btn sm"
            data-part="offer-switch"
            suppressHydrationWarning
            onClick={() => {
              writeLocaleCookie(code);
              window.location.reload();
            }}
          >
            {fill(t(catalog, "chrome.languageOffer.switch"), { language })}
          </button>
          <button type="button" className="btn quiet sm" data-part="offer-dismiss" onClick={(event) => {
            // Keyboard audit 2026-11-12: "No, thanks" takes the whole strip away, so focus goes on to what follows it on
            // the page (the story strip, the views); with nothing after it, the site's focus guard keeps the place.
            const next = nextFocusableAfter(event.currentTarget.closest("[data-part='language-offer']"));
            if (document.activeElement === event.currentTarget) next?.focus();
            dismissLanguageOffer(code);
          }}>
            {t(catalog, "chrome.languageOffer.dismiss")}
          </button>
        </div>
      </div>
    </section>
  );
}

/** What can take focus, in page order (the strip's own wrapper on the debate page holds the rest of the page). */
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

/** The first control after `strip` inside its wrapper, skipping what is inert or hidden; null when there is none. */
function nextFocusableAfter(strip: Element | null): HTMLElement | null {
  const wrapper = strip?.parentElement;
  if (!strip || !wrapper) return null;
  return [...wrapper.querySelectorAll<HTMLElement>(FOCUSABLE)].find((candidate) =>
    !strip.contains(candidate) && (strip.compareDocumentPosition(candidate) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
      && candidate.closest('[inert], [hidden], [aria-hidden="true"]') === null) ?? null;
}

type OfferState = "unchecked" | "offered" | "dismissed";

/**
 * The offer to show the debate page in the question's language (spec
 * 2026-09-26 §14.3). It shows only when the question's locale is one of the 35
 * and differs from the interface locale, and it is written in the INTERFACE
 * locale (`catalog` is the page's `chrome` catalogue). Switching writes dev's
 * locale cookie and reloads, exactly as the language switcher does. "No,
 * thanks" hides it for the rest of the browser session; the story panel and
 * the report then stay in the question's language, the rest of the page in
 * the reader's.
 *
 * The dismissal lives in the browser only. Where the page's server cannot answer for it, the server renders nothing
 * and the offer appears once the browser has checked it (fix round 1): a reader who said "No, thanks" never sees it
 * flash in and out on a reload. That late arrival pushed the answer down for every other reader, so the owner's debate
 * page passes `serverDrawn`: the server draws the offer, and the page's own line of script, sent ahead of it, keeps it
 * unseen for a reader who dismissed it (lib/i18n/languageOfferMark.ts). Only a page that sends that line may pass it.
 */
export function QuestionLanguageOffer({
  questionLocale,
  interfaceLocale,
  catalog,
  serverDrawn = false
}: {
  questionLocale: LocaleCode | null;
  interfaceLocale: LocaleCode;
  catalog: MessageCatalog;
  /** True where the page sends the dismissed-offer line ahead of this offer: the server then draws the offer itself. */
  serverDrawn?: boolean;
}) {
  const target = languageOfferLocale(questionLocale, interfaceLocale);
  const state = useSyncExternalStore<OfferState>(
    subscribeLanguageOffer,
    () => target === null || languageOfferDismissed(target.code as LocaleCode) ? "dismissed" : "offered",
    () => (serverDrawn && target !== null ? "offered" : "unchecked")
  );
  // The mark on <html> is made once, as the document is read, for the offer of that document. It stays while this
  // offer is the dismissed one (the strip the server drew is still there until the first render after hydration takes
  // it away); for any other offer, on a page the browser moved to without a new document, it is stale and would hide
  // an offer nobody dismissed: it goes before that offer is painted.
  const targetCode = target === null ? null : target.code as LocaleCode;
  useLayoutEffect(() => {
    const root = document.documentElement;
    const marked = root.getAttribute(LANGUAGE_OFFER_DISMISSED_ATTRIBUTE);
    if (marked !== null && (targetCode === null || marked !== targetCode || !languageOfferDismissed(targetCode))) {
      root.removeAttribute(LANGUAGE_OFFER_DISMISSED_ATTRIBUTE);
    }
  }, [targetCode]);
  if (target === null || state !== "offered") return null;
  return <LanguageOfferStrip target={target} interfaceLocale={interfaceLocale} catalog={catalog} />;
}
