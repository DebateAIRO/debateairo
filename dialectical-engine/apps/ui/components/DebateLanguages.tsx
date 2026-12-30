"use client";

import { useRouter } from "next/navigation";
import { useContext, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { I } from "@/components/ui/kit";
import { LibraryWait } from "@/components/LibraryLists";
import {
  debateLanguageChoices, debateLanguageDirection, debateLanguageName, mayAddDebateLanguage, writeDebateLanguagesCookie,
  type DebateLanguageChoice
} from "@/lib/i18n/debateLanguages";
import { t, tPlural, type MessageCatalog } from "@/lib/i18n/translate";

/** How many languages with debates, not on yet, the rail offers as chips of their own; the rest are under "More languages". */
const SUGGESTED = 3;

/**
 * The Debates library's languages (V's design of 11 Dec 2026: draft B, the chip rail). Over the public debates, a row of pill
 * chips, each a language with how many public debates it has:
 *   - the reader's site language, first: on at the start and drawn in ink; a press takes it off (V, 30 Dec 2026: a reader may
 *     want only a language that is not theirs), and it stays in its place, outlined, so one more press puts it back;
 *   - each language the reader added, in ink: a press takes it off;
 *   - up to three more languages that have debates, outlined: a press adds it;
 *   - "More languages", a searchable list of every other language, those with debates first.
 * The reader's choice is kept in its own cookie (lib/i18n/debateLanguages.ts), then the page is drawn again by the server, which
 * lists only the debates in the languages on; with every language off it lists none and asks the reader to choose one. Under the row, one line says what V asked to be plain: each language has its own
 * debates, not translations of one another.
 */
export function DebateLanguages({ own, ownOn, added, counts, catalog, locale }: Readonly<{
  /** The reader's site language: a language's first part (`en`, `ro`). */
  own: string;
  /** Whether the reader's site language is on: it is until they take it off. */
  ownOn: boolean;
  /** The languages the reader added, in the order they were added. */
  added: readonly string[];
  /** Every language with public debates now, and how many (the list's `languages`). */
  counts: readonly Readonly<{ code: string; total: number }>[];
  catalog: MessageCatalog;
  locale: string;
}>) {
  const router = useRouter();
  const wait = useContext(LibraryWait);
  const unknownName = t(catalog, "home.languages.unknown");
  const [on, setOn] = useState<readonly string[]>(added);
  const sentAdded = added.join(".");
  // The server's word wins once the page is drawn again (another tab may have changed the cookie meanwhile).
  useEffect(() => { setOn(sentAdded === "" ? [] : sentAdded.split(".")); }, [sentAdded]);
  const [ownShown, setOwnShown] = useState(ownOn);
  useEffect(() => { setOwnShown(ownOn); }, [ownOn]);

  const totalOf = (code: string): number => counts.find((entry) => entry.code === code)?.total ?? 0;
  const collator = useMemo(() => new Intl.Collator(locale), [locale]);
  const choices = useMemo(() => debateLanguageChoices([own, ...on], counts, unknownName, collator), [own, on, counts, unknownName, collator]);
  const suggested = choices.withDebates.slice(0, SUGGESTED);
  const full = !mayAddDebateLanguage(on);

  const moreRef = useRef<HTMLButtonElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  function change(next: readonly string[], nextOwn: boolean): void {
    setOn(next);
    setOwnShown(nextOwn);
    writeDebateLanguagesCookie(next, nextOwn ? null : own);
    const refresh = () => router.refresh();
    if (wait === null) refresh(); else wait(refresh);
    // A chip that was pressed may have left the row: the keyboard stays in the row, on "More languages".
    requestAnimationFrame(() => {
      if (document.activeElement === null || document.activeElement === document.body) moreRef.current?.focus();
    });
  }
  const add = (code: string) => { if (!full && code !== own && !on.includes(code)) change([...on, code], ownShown); };
  const remove = (code: string) => change(on.filter((one) => one !== code), ownShown);

  const debates = (code: string) => tPlural(catalog, "home.languages.debates", totalOf(code), locale);
  const nameOf = (code: string) => debateLanguageName(code, unknownName);
  const ownName = nameOf(own);
  const ownPress = t(catalog, ownShown ? "home.languages.remove" : "home.languages.add", { language: ownName });

  return (
    <div className="lfWrap" data-debate-languages="">
      <div className="lfRail" ref={railRef} role="group" aria-label={t(catalog, "home.languages.label")}>
        <span className="lfRailLead" aria-hidden="true"><I.globe /><span>{t(catalog, "home.languages.label")}</span></span>
        <ul className="lfChips">
          <li>
            <button type="button" className="lfChip" data-on={ownShown ? "" : undefined} data-own="" aria-pressed={ownShown} data-language={own}
              aria-label={`${ownName}, ${debates(own)}. ${ownPress}`} title={ownPress} onClick={() => change(on, !ownShown)}>
              <bdi lang={own} dir={debateLanguageDirection(own)}>{ownName}</bdi>
              <span className="lfN" aria-hidden="true">{totalOf(own)}</span>
              {ownShown ? <I.x className="ic lfX" /> : null}
            </button>
          </li>
          {on.map((code) => (
            <li key={code}>
              <button type="button" className="lfChip lfIn" data-on="" aria-pressed="true" data-language={code}
                aria-label={`${nameOf(code)}, ${debates(code)}. ${t(catalog, "home.languages.remove", { language: nameOf(code) })}`}
                title={t(catalog, "home.languages.remove", { language: nameOf(code) })} onClick={() => remove(code)}>
                <bdi lang={code === "und" ? undefined : code} dir={debateLanguageDirection(code)}>{nameOf(code)}</bdi>
                <span className="lfN" aria-hidden="true">{totalOf(code)}</span>
                <I.x className="ic lfX" />
              </button>
            </li>
          ))}
          {full ? null : suggested.map((choice) => (
            <li key={choice.code}>
              <button type="button" className="lfChip lfIn" aria-pressed="false" data-language={choice.code}
                aria-label={`${choice.name}, ${debates(choice.code)}. ${t(catalog, "home.languages.add", { language: choice.name })}`}
                title={t(catalog, "home.languages.add", { language: choice.name })} onClick={() => add(choice.code)}>
                <bdi lang={choice.code === "und" ? undefined : choice.code} dir={debateLanguageDirection(choice.code)}>{choice.name}</bdi>
                <span className="lfN" aria-hidden="true">{choice.total}</span>
              </button>
            </li>
          ))}
        </ul>
        {full ? null : (
          <MoreLanguages buttonRef={moreRef} open={open} setOpen={setOpen} choices={choices} catalog={catalog} locale={locale}
            onPick={(code) => { setOpen(false); add(code); moreRef.current?.focus(); }} />
        )}
      </div>
      <p className="lfNote sm mut" data-debate-languages-note="">
        <I.info />
        <span>{t(catalog, "home.languages.separate")}</span>
      </p>
    </div>
  );
}

/** "More languages": a searchable list of every language not on yet; those with public debates first, with how many. */
function MoreLanguages({ buttonRef, open, setOpen, choices, catalog, locale, onPick }: Readonly<{
  buttonRef: RefObject<HTMLButtonElement | null>;
  open: boolean;
  setOpen: (open: boolean) => void;
  choices: Readonly<{ withDebates: readonly DebateLanguageChoice[]; withoutDebates: readonly DebateLanguageChoice[] }>;
  catalog: MessageCatalog;
  locale: string;
  onPick: (code: string) => void;
}>) {
  const panelId = useId();
  const anchorRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const close = (returnFocus: boolean) => {
    setOpen(false);
    setQuery("");
    if (returnFocus) queueMicrotask(() => buttonRef.current?.focus());
  };

  useEffect(() => {
    if (!open) return;
    searchRef.current?.focus();
    const onPointerDown = (event: PointerEvent) => {
      if (anchorRef.current?.contains(event.target as Node)) return;
      setOpen(false);
      setQuery("");
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open, setOpen]);

  // A language is found by its own name, its English name or its code, case and accents aside.
  const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase(locale);
  const english = useMemo(() => {
    try { return new Intl.DisplayNames(["en"], { type: "language" }); } catch { return null; }
  }, []);
  const matches = (choice: DebateLanguageChoice) => {
    const asked = fold(query.trim());
    if (asked === "") return true;
    return [choice.name, choice.code, choice.code === "und" ? "" : english?.of(choice.code) ?? ""].some((name) => fold(name).includes(asked));
  };
  const withDebates = choices.withDebates.filter(matches);
  const withoutDebates = choices.withoutDebates.filter(matches);

  const rows = () => [...(listRef.current?.querySelectorAll<HTMLButtonElement>("button[data-language]") ?? [])];
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === "Escape") {
      event.preventDefault();
      close(true);
      return;
    }
    if (event.key === "Tab") {
      close(false);
      return;
    }
    const all = rows();
    if (all.length === 0) return;
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const inSearch = document.activeElement === searchRef.current;
    let next: number | null = null;
    if (event.key === "ArrowDown") next = inSearch ? 0 : Math.min(all.length - 1, at + 1);
    else if (event.key === "ArrowUp") next = at <= 0 ? -1 : at - 1;
    else if (!inSearch && event.key === "Home") next = 0;
    else if (!inSearch && event.key === "End") next = all.length - 1;
    else if (inSearch && event.key === "Enter") next = 0;
    if (next === null) return;
    event.preventDefault();
    if (next === -1) {
      searchRef.current?.focus();
      return;
    }
    if (inSearch && event.key === "Enter") {
      all[0]!.click();
      return;
    }
    all[next]!.focus();
  }

  const row = (choice: DebateLanguageChoice) => (
    <button key={choice.code} type="button" className="lfRow" data-language={choice.code} tabIndex={-1} onClick={() => onPick(choice.code)}>
      <bdi lang={choice.code === "und" ? undefined : choice.code} dir={debateLanguageDirection(choice.code)} className="lfName">{choice.name}</bdi>
      {choice.total > 0
        ? <span className="lfN">{choice.total}<span className="sr">{` ${tPlural(catalog, "home.languages.debates", choice.total, locale)}`}</span></span>
        : null}
      <I.plus className="ic lfPlus" />
    </button>
  );

  return (
    <div className="lfAnchor" ref={anchorRef} onKeyDown={open ? onKeyDown : undefined}>
      <button ref={buttonRef} type="button" className="btn out sm lfMore" aria-haspopup="dialog" aria-expanded={open}
        aria-controls={open ? panelId : undefined} onClick={() => (open ? close(false) : setOpen(true))}>
        <I.plus />
        <span className="lfMoreWords">{t(catalog, "home.languages.more")}</span>
      </button>
      {open ? (
        <div className="pop lfPanel" id={panelId} role="dialog" aria-label={t(catalog, "home.languages.more")}>
          <div className="languageSwitcherSearch">
            <I.search />
            <input ref={searchRef} type="search" value={query} autoComplete="off" spellCheck={false}
              aria-label={t(catalog, "home.languages.search")} placeholder={t(catalog, "home.languages.search")}
              onChange={(event) => setQuery(event.target.value)} />
          </div>
          <div className="lfList" ref={listRef}>
            {withDebates.length > 0 ? (
              <section aria-label={t(catalog, "home.languages.withDebates")}>
                <p className="lfSec" aria-hidden="true">{t(catalog, "home.languages.withDebates")}</p>
                {withDebates.map(row)}
              </section>
            ) : null}
            {withoutDebates.length > 0 ? (
              <section aria-label={t(catalog, "home.languages.withoutDebates")}>
                <p className="lfSec" aria-hidden="true">{t(catalog, "home.languages.withoutDebates")}</p>
                {withoutDebates.map(row)}
              </section>
            ) : null}
            {withDebates.length + withoutDebates.length === 0
              ? <p className="lfNoMatch sm mut" role="status">{t(catalog, "home.languages.noMatch", { query: query.trim() })}</p> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
