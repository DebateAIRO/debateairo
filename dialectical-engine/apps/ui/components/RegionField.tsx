"use client";

import { useEffect, useMemo, useRef, useState, type JSX, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { SERVED_REGION_COUNTRY_CODES, SERVED_US_STATES, regionContinentOf, regionCountryName, regionFlag, type RegionContinent } from "@debateai/kernel";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { regionSearchEntries, searchRegionCountries } from "@/lib/regionSearch";
import { I } from "@/components/ui/kit";

export type RegionPick = Readonly<{ country: string | null; usState: string }>;
export const EMPTY_REGION_PICK: RegionPick = { country: null, usState: "" };

/**
 * The pick a sign-up form starts with (owner's goal, 10 December 2026): the country the server read from the visitor's
 * address, when it is one the picker offers; otherwise nothing is picked. A US state is never guessed.
 */
export function suggestedRegionPick(country: string | null | undefined): RegionPick {
  return typeof country === "string" && SERVED_REGION_COUNTRY_CODES.includes(country) ? { country, usState: "" } : EMPTY_REGION_PICK;
}

function continentName(catalog: MessageCatalog, continent: RegionContinent): string {
  switch (continent) {
    case "Africa": return t(catalog, "auth.region.continent.africa");
    case "Asia": return t(catalog, "auth.region.continent.asia");
    case "Europe": return t(catalog, "auth.region.continent.europe");
    case "Middle East": return t(catalog, "auth.region.continent.middleEast");
    case "North America": return t(catalog, "auth.region.continent.northAmerica");
    case "South America": return t(catalog, "auth.region.continent.southAmerica");
    case "Oceania": return t(catalog, "auth.region.continent.oceania");
  }
}

export function RegionField({
  catalog, locale, value, onChange, disabled, errorId, idPrefix = "signup-region", label, placeholder, askUsState = true, hint
}: Readonly<{
  catalog: MessageCatalog;
  locale: string;
  value: RegionPick;
  onChange: (next: RegionPick) => void;
  disabled: boolean;
  /** The id of the error shown under the picker, while one is shown. */
  errorId?: string;
  /** The ids' prefix, so a page other than sign-up (the pricing page) can hold its own picker. */
  idPrefix?: string;
  /** The visible label and the empty trigger's text; sign-up's "Country" and "Select your country" by default. */
  label?: string;
  placeholder?: string;
  /** Sign-up asks a US resident's state; the pricing page asks the postal code instead, as the checkout does. */
  askUsState?: boolean;
  /** A sentence under the picker: sign-up says the country came from the connection, while that is still so. */
  hint?: string;
}>): JSX.Element {
  const triggerId = `${idPrefix}-trigger`;
  const popoverId = `${idPrefix}-popover`;
  const searchId = `${idPrefix}-search`;
  const listId = `${idPrefix}-list`;
  const valueId = `${idPrefix}-value`;
  const stateId = `${idPrefix}-state`;
  const hintId = `${idPrefix}-hint`;
  const optionId = (code: string) => `${idPrefix}-option-${code}`;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  /* The option the arrows last moved to; null follows the list (the picked country, else the first match). */
  const [activeCode, setActiveCode] = useState<string | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const pickedContinent = value.country === null ? null : regionContinentOf(value.country);

  const entries = useMemo(() => regionSearchEntries(locale), [locale]);
  const names = useMemo(() => new Map(entries.map(({ code, name }) => [code, name])), [entries]);
  const matches = useMemo(() => searchRegionCountries(query, entries, locale), [query, entries, locale]);
  const active = activeCode !== null && matches.includes(activeCode) ? activeCode
    : query.trim() === "" && value.country !== null && matches.includes(value.country) ? value.country
    : matches[0] ?? null;

  useEffect(() => {
    if (!open) return undefined;
    const onOutsidePress = (event: MouseEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onDocumentKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpen(false);
      queueMicrotask(() => triggerRef.current?.focus());
    };
    // The press, not its mousedown: an iPhone sends no mousedown for a tap on plain text or empty page.
    document.addEventListener("pointerdown", onOutsidePress);
    document.addEventListener("keydown", onDocumentKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onOutsidePress);
      document.removeEventListener("keydown", onDocumentKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  /* Opening puts the caret in the search, so a person types the country straight away. */
  useEffect(() => {
    if (open) searchRef.current?.focus();
  }, [open]);

  /* The active option stays in view while the arrows move through a long list. */
  useEffect(() => {
    if (!open || active === null) return;
    const option = listRef.current?.querySelector<HTMLElement>(`.regionCountry[data-code="${active}"]`);
    if (typeof option?.scrollIntoView === "function") option.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  function openWith(seed: string): void {
    if (disabled) return;
    setQuery(seed);
    setActiveCode(null);
    setOpen(true);
  }

  function toggle(): void {
    if (disabled) return;
    if (open) {
      setOpen(false);
      return;
    }
    openWith("");
  }

  function pickCountry(code: string): void {
    if (disabled) return;
    onChange({ country: code, usState: code === "US" ? value.usState : "" });
    setOpen(false);
    queueMicrotask(() => triggerRef.current?.focus());
  }

  /* On the closed trigger a letter opens the list already searching for it; the arrows open it too. */
  function onTriggerKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>): void {
    if (open || disabled || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      openWith("");
    } else if (event.key.length === 1 && event.key.trim() !== "") {
      event.preventDefault();
      openWith(event.key);
    }
  }

  function onSearchKeyDown(event: ReactKeyboardEvent<HTMLInputElement>): void {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const at = active === null ? -1 : matches.indexOf(active);
    let next: number | null = null;
    switch (event.key) {
      case "ArrowDown": next = Math.min(at + 1, matches.length - 1); break;
      case "ArrowUp": next = Math.max(at - 1, 0); break;
      case "PageDown": next = Math.min(at + 8, matches.length - 1); break;
      case "PageUp": next = Math.max(at - 8, 0); break;
      case "Enter":
        /* Enter picks the active country and never submits the form around the picker. */
        event.preventDefault();
        if (active !== null) pickCountry(active);
        return;
      default: return;
    }
    event.preventDefault();
    if (next >= 0 && matches[next] !== undefined) setActiveCode(matches[next]!);
  }

  /* The design's select (30-auth.js region): the label, then a button drawn as a select with the flag, the country and
     its continent, and the chevron. It opens the design's popover (.pop): a search the caret starts in, then one list
     of every country, narrowed as the person types (a combobox: the caret stays in the search, the arrows move the
     active country, Enter picks it). */
  return (
    <div className="field authField regionField" ref={wrapperRef} onKeyDown={(event) => {
      if (!open || event.key !== "Tab") return;
      /* The search is the popover's one stop, so Tab or Shift+Tab from it leaves and closes the list. */
      if (event.target === searchRef.current || (event.shiftKey && event.target === triggerRef.current)) setOpen(false);
    }}>
      <label className="label" htmlFor={triggerId}>{label ?? t(catalog, "auth.region.label")}</label>
      <span className="selWrap regionPicker">
      <button
        type="button"
        id={triggerId}
        className="select au-sel regionTrigger"
        ref={triggerRef}
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        // The label names the button "Country"; the chosen country (or the placeholder) and any error
        // are its description, so a screen reader says what is picked.
        aria-describedby={[valueId, ...(hint ? [hintId] : []), ...(errorId ? [errorId] : [])].join(" ")}
        disabled={disabled}
        onClick={toggle}
        onKeyDown={onTriggerKeyDown}
      >
        {value.country === null ? null : <span className="au-flagE regionFlag" aria-hidden="true">{regionFlag(value.country)}</span>}
        <span className={value.country === null ? "t2 regionName" : "regionName"} id={valueId}>{value.country === null ? placeholder ?? t(catalog, "auth.region.placeholder") : regionCountryName(value.country, locale)}</span>
        {value.country === null || pickedContinent === null ? null : <span className="sm mut regionPath">{`${continentName(catalog, pickedContinent)}, ${value.country}`}</span>}
      </button>
      <I.chev />
      {open ? (
        <div className="pop au-regionPop regionPopover" id={popoverId}>
          <div className="au-regionSearch regionSearch">
            <I.search className="ic au-regionSearchIcon" />
            <input
              ref={searchRef}
              id={searchId}
              type="text"
              className="input au-regionQuery regionQuery"
              role="combobox"
              aria-expanded="true"
              aria-autocomplete="list"
              aria-controls={listId}
              aria-activedescendant={active === null ? undefined : optionId(active)}
              aria-label={t(catalog, "auth.region.searchLabel")}
              placeholder={t(catalog, "auth.region.searchPlaceholder")}
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="done"
              value={query}
              disabled={disabled}
              onChange={(event) => { setQuery(event.target.value); setActiveCode(null); }}
              onKeyDown={onSearchKeyDown}
            />
          </div>
          {matches.length === 0
            ? <p className="sm mut au-regionEmpty regionEmpty" role="status">{t(catalog, "auth.region.noMatch")}</p>
            : null}
          <div className="au-regionList regionList" id={listId} ref={listRef} role="listbox" aria-label={label ?? t(catalog, "auth.region.label")} hidden={matches.length === 0}>
            {matches.map((code) => (
              <button type="button" role="option" aria-selected={code === value.country} className="regionCountry" id={optionId(code)} data-code={code}
                data-active={String(code === active)} data-picked={String(code === value.country)} key={code} disabled={disabled} tabIndex={-1}
                /* A press keeps the caret in the search, so the list never closes under the pointer. */
                onMouseDown={(event) => event.preventDefault()} onClick={() => pickCountry(code)}>
                <span className="au-flagE regionCellFlag" aria-hidden="true">{regionFlag(code)}</span>
                <span className="grow regionCellName">{names.get(code) ?? code}</span>
                <span className="sm mut num regionCellCode">{code}</span>
                <span className="au-regionTick regionDiamond" aria-hidden="true">{code === value.country ? <I.tick className="ic" /> : null}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}
      </span>
      {hint ? <p className="help regionHint" id={hintId}>{hint}</p> : null}
      {askUsState && value.country === "US" ? (
        <div className={value.usState === "" ? "field bad au-state regionState" : "field au-state regionState"}>
          <label className="label" htmlFor={stateId}>{t(catalog, "auth.region.stateLabel")}</label>
          <span className="selWrap">
            <select id={stateId} name="us-state" className="select regionStateSelect" data-state={value.usState === "" ? "bad" : "ok"} value={value.usState} disabled={disabled} onChange={(event) => onChange({ country: "US", usState: event.target.value })}>
              <option value="">{t(catalog, "auth.region.statePlaceholder")}</option>
              {SERVED_US_STATES.map(({ code, name }) => <option value={code} key={code}>{name}</option>)}
            </select>
            <I.chev />
          </span>
          {value.usState === ""
            ? <p className="err authValidity" data-state="bad"><I.warn /><span>{t(catalog, "auth.region.stateMissing").replace(/^[✗✘]\s*/u, "")}</span></p>
            : <p className="help au-ok authValidity" data-state="ok"><I.tick /><span>{t(catalog, "auth.region.complete").replace(/^[✓✔]\s*/u, "")}</span></p>}
        </div>
      ) : null}
    </div>
  );
}
