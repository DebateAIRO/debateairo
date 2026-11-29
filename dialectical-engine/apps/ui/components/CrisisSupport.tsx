"use client";

import * as React from "react";
import { ContractHttpError, CRISIS_SUPPORT_OFFERED, detectCrisis, warmCrisisCheck } from "@debateai/contract";
import { useModalSurface } from "@/components/consent/modalSemantics";
import { useHideOutside } from "@/components/dialogSurface";
import {
  CRISIS_LINES,
  FIND_A_HELPLINE_URL,
  crisisCountryOptions,
  formatCrisisHours,
  resolveCrisisCountry,
  type CrisisHours,
  type CrisisLine
} from "@/lib/crisisLines";
import { I, Note, Tile } from "@/components/ui/kit";
import { t, type MessageCatalog } from "@/lib/i18n/translate";

/** True when the API refused a debate because the question reads as a person in crisis. */
export function isCrisisSupportRefusal(failure: unknown): boolean {
  return failure instanceof ContractHttpError && failure.status === 422
    && failure.serverCode === CRISIS_SUPPORT_OFFERED;
}

/**
 * Crisis check (V, 2026-09-30): "help numbers instead of debates for people who seem to be in a
 * crisis". `offerIfCrisis(question)` runs the same phrase check the API runs, before any other
 * step — before the consent screen, before the session is even checked — and, when it trips,
 * opens the help screen and answers `true`: the caller starts nothing. `offer()` opens it when
 * the API refused (`isCrisisSupportRefusal`). `dialog` is rendered by the caller.
 *
 * `flags(question)` lets a caller enable its Start control for a question too short to be a
 * debate that still trips the check ("我想死", "死にたい", "kys"), so pressing Start opens
 * the help screen instead of doing nothing. It answers `false` until the patterns are warm, so
 * a keystroke never waits for the first compile; the caller's Start runs `offerIfCrisis`
 * first either way.
 *
 * `returnFocusRef` names where keyboard focus goes when the screen closes and the control that
 * opened it could not keep focus: after the API refused an ask, Start was disabled while the
 * request ran, so the browser had already dropped focus to the page. Callers pass their question
 * field — "Back to my question" means exactly that. When Start still holds focus (the pre-check),
 * closing returns to Start as before.
 */
export function useCrisisSupport({
  catalog,
  locale,
  countryHint = null,
  returnFocusRef
}: Readonly<{
  catalog: MessageCatalog;
  locale: string;
  countryHint?: string | null;
  returnFocusRef?: React.RefObject<HTMLElement | null>;
}>): Readonly<{
  offerIfCrisis: (question: string) => boolean;
  flags: (question: string) => boolean;
  offer: () => void;
  dialog: React.ReactElement | null;
}> {
  const [open, setOpen] = React.useState(false);
  // The first check compiles every pattern (close to a second). Do it in idle slices after the
  // composer appears, so the press of "Start" never waits for it.
  // `warm` re-renders the caller once every pattern is compiled, so a question that was already
  // in the field (a /new?topic= link) gets its Start control enabled by `flags`.
  const [warm, setWarm] = React.useState(false);
  React.useEffect(() => warmInIdleSlices(() => setWarm(true)), []);

  const offerIfCrisis = (question: string): boolean => {
    if (!detectCrisis(question).crisis) return false;
    setOpen(true);
    return true;
  };

  const dialog = open ? (
    <CrisisSupportDialog
      catalog={catalog}
      locale={locale}
      countryHint={countryHint}
      onBack={() => setOpen(false)}
      returnFocusRef={returnFocusRef}
    />
  ) : null;
  const flags = (question: string): boolean =>
    question.trim().length > 0 && (warm || warmCrisisCheck(() => false)) && detectCrisis(question).crisis;

  return { offerIfCrisis, flags, offer: () => setOpen(true), dialog };
}

function warmInIdleSlices(onWarm: () => void): () => void {
  let cancelled = false;
  let handle: ReturnType<typeof setTimeout> | undefined;
  const step = (): void => {
    if (cancelled) return;
    const until = performance.now() + 8;
    if (warmCrisisCheck(() => performance.now() < until)) onWarm();
    else handle = setTimeout(step, 16);
  };
  handle = setTimeout(step, 200);
  return () => {
    cancelled = true;
    if (handle !== undefined) clearTimeout(handle);
  };
}

/**
 * A phone number kept left to right inside right-to-left text (Arabic, Hebrew): without the
 * isolate, "800 725462" reads back as "725462 800".
 */
function isolate(number: string): string {
  return `\u2066${number}\u2069`;
}

/** The message with its `{number}` as a call link, for the emergency line. */
function withCallLink(message: string, number: string, className?: string): React.ReactNode {
  const [before, after] = message.split("{number}", 2);
  if (after === undefined) return message;
  return (
    <>
      {before}
      <a className={className} href={`tel:${number}`}>{isolate(number)}</a>
      {after}
    </>
  );
}

export function browserLanguages(): readonly string[] {
  if (typeof navigator === "undefined") return [];
  return navigator.languages?.length ? navigator.languages : [navigator.language].filter(Boolean);
}

/** A heart in the icon family (16 grid, 1.5 stroke), for the crisis dialog's tile: the kit has only the footer's filled one. */
function HeartLine(): React.ReactElement {
  return (
    <svg className="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M8 13.4 2.7 8.2a3.2 3.2 0 0 1 4.5-4.5l.8.8.8-.8a3.2 3.2 0 0 1 4.5 4.5L8 13.4z" />
    </svg>
  );
}

/**
 * The emergency line: the one dark slab of a help screen, there from the first frame (design 25-gates). Shared with the
 * refusal screen's help line (HarmHelpLine).
 */
export function EmergencyLine({ children }: Readonly<{ children: React.ReactNode }>): React.ReactElement {
  return (
    <div className="slab gt-em" role="note" data-part="emergency">
      <Tile icon="phone" />
      <p>{children}</p>
    </div>
  );
}

/** A link that leads to help, with its mark (the design's .gt-find). */
export function HelpFind({ icon, children }: Readonly<{ icon: "globe" | "phone"; children: React.ReactNode }>): React.ReactElement {
  return <p className="gt-find"><Tile icon={icon} size="sm" />{children}</p>;
}

export function CrisisHelpNumbers({ catalog, locale, countryHint }: Readonly<{
  catalog: MessageCatalog;
  locale: string;
  countryHint: string | null;
}>): React.ReactElement {
  const [country, setCountry] = React.useState<string>(() =>
    resolveCrisisCountry({ hint: countryHint, locale }) ?? "");
  const visitorChoseCountry = React.useRef(false);
  const selectId = React.useId();
  React.useEffect(() => {
    if (!visitorChoseCountry.current)
      setCountry(resolveCrisisCountry({ hint: countryHint, browserLanguages: browserLanguages(), locale }) ?? "");
  }, [countryHint, locale]);
  const options = crisisCountryOptions(locale);
  const entry = country === "" ? undefined : CRISIS_LINES[country];
  return <>
    {/* Design Document v2 (20b): the emergency line comes first, above the country and its helplines. */}
    <EmergencyLine>
      {entry === undefined
        ? t(catalog, "home.crisisSupport.emergencyAnywhere")
        : withCallLink(t(catalog, "home.crisisSupport.emergency"), entry.emergency)}
    </EmergencyLine>
    <div className="field" data-part="country">
      <label className="label" htmlFor={selectId}>{t(catalog, "home.crisisSupport.countryLabel")}</label>
      <span className="selWrap">
        <select className="select" id={selectId} value={country}
          onChange={(event) => { visitorChoseCountry.current = true; setCountry(event.target.value); }}>
          {country === "" ? <option value="" /> : null}
          {options.map((option) => (
            <option key={option.code} value={option.code}>{option.name}</option>
          ))}
        </select>
        <I.chev />
      </span>
    </div>

    {entry === undefined ? (
      <Note kind="tell" role="note"><p data-part="note">{t(catalog, "home.crisisSupport.chooseCountry")}</p></Note>
    ) : entry.lines.length === 0 ? (
      <Note kind="tell" role="note">
        <p data-part="note">{withCallLink(t(catalog, "home.crisisSupport.noVerifiedLine"), entry.emergency, "link")}</p>
      </Note>
    ) : (
      <ul className="gt-lines" data-part="lines">
        {entry.lines.map((line) => (
          <CrisisLineCard
            key={`${line.name}-${line.phone ?? line.website}`}
            catalog={catalog}
            locale={locale}
            line={line}
          />
        ))}
      </ul>
    )}

    <HelpFind icon="globe">
      <a className="link" href={FIND_A_HELPLINE_URL} target="_blank" rel="noopener noreferrer" data-part="elsewhere">
        {t(catalog, "home.crisisSupport.elsewhere")}
      </a>
    </HelpFind>
  </>;
}

export function CrisisSupportDialog({
  catalog,
  locale,
  countryHint,
  onBack,
  returnFocusRef
}: Readonly<{
  catalog: MessageCatalog;
  locale: string;
  countryHint: string | null;
  onBack: () => void;
  /** Where focus goes on close when the opener can no longer hold it (see the hook above). */
  returnFocusRef?: React.RefObject<HTMLElement | null>;
}>): React.ReactElement {
  const dialogRef = React.useRef<HTMLElement | null>(null);
  const titleRef = React.useRef<HTMLElement | null>(null);
  // Esc and "Back to my question" close it. The backdrop does not: a stray click must not take
  // the numbers away from someone who needs them.
  useHideOutside(dialogRef);
  useModalSurface(true, { containerRef: dialogRef, initialFocusRef: titleRef, onClose: onBack, returnFocusRef });

  // The design's CrisisHelp (25-gates): one calm blue light and no threads, because the debate is put aside; nothing moves,
  // not even its arrival, so the emergency line can be read from the first frame.
  return (
    <div className="scrim gt-scrim">
      <div
        className="dlg gt-dlg gt-calm"
        role="dialog"
        aria-modal="true"
        aria-labelledby="crisis-support-title"
        aria-describedby="crisis-support-lede"
        data-dialog="crisis-support"
        ref={(node) => { dialogRef.current = node; }}
      >
        <div className="gt-head">
          <span className="tile tell lg" aria-hidden="true"><HeartLine /></span>
          <div className="stack g4">
            <p className="sm mut" data-part="eyebrow">{t(catalog, "home.crisisSupport.eyebrow")}</p>
            <h2
              id="crisis-support-title"
              className="h-sec"
              tabIndex={-1}
              ref={(node) => { titleRef.current = node; }}
            >
              {t(catalog, "home.crisisSupport.title")}
            </h2>
          </div>
        </div>
        <p id="crisis-support-lede" className="t2">{t(catalog, "home.crisisSupport.lede")}</p>
        <CrisisHelpNumbers catalog={catalog} locale={locale} countryHint={countryHint} />
        <p className="sm t2" data-part="fine">
          {t(catalog, "home.crisisSupport.notSaved")} {t(catalog, "home.crisisSupport.misread")}
        </p>
        <div className="gt-acts">
          <button type="button" className="btn out" data-part="back" onClick={onBack}>
            {t(catalog, "home.crisisSupport.back")}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * A helpline's name as the directory writes it, "depreHUB – Helpline Anti Anxietate": the design shows its two parts as a
 * name and a line under it (no long dash in the words).
 */
function lineNameParts(name: string): readonly [string, string | null] {
  const at = name.search(/\s[\u2013\u2014]\s/u);
  return at < 0 ? [name, null] : [name.slice(0, at).trim(), name.slice(at + 3).trim()];
}

/** The opening hours as tags, one range a tag: "Fri, Sat, Sun 19:00 to 07:00" (the words "to" from the catalogue). */
function hoursTags(catalog: MessageCatalog, hours: readonly CrisisHours[], locale: string): readonly string[] {
  return hours.map((range) => {
    const whole = formatCrisisHours([range], locale);
    const times = `${range.from}\u2013${range.to}`;
    const days = whole.endsWith(times) ? whole.slice(0, whole.length - times.length) : "";
    return `${days}${t(catalog, "home.crisisSupport.hoursRange", { from: range.from, to: range.to })}`;
  });
}

function CrisisLineCard({
  catalog,
  locale,
  line
}: Readonly<{ catalog: MessageCatalog; locale: string; line: CrisisLine }>): React.ReactElement {
  const [name, sub] = lineNameParts(line.name);
  const tags = [
    ...(line.open247 ? [t(catalog, "home.crisisSupport.open247")] : []),
    ...(!line.open247 && line.hours !== null ? hoursTags(catalog, line.hours, locale) : []),
    ...(line.free === true ? [t(catalog, "home.crisisSupport.free")] : [])
  ];
  return (
    <li className="gt-line">
      <div className="stack g4">
        <p className="b" data-part="name">{name}</p>
        {sub === null ? null : <p className="sm t2">{sub}</p>}
      </div>
      {tags.length === 0 ? null : (
        <div className="row g8">{tags.map((tag) => <span key={tag} className="tag tell">{tag}</span>)}</div>
      )}
      <div className="row g8">
        {line.phone !== null && line.tel !== null ? (
          <a className="btn sm" href={`tel:${line.tel}`} data-part="call">
            <I.phone />{t(catalog, "home.crisisSupport.call", { number: isolate(line.phone) })}
          </a>
        ) : null}
        {line.sms !== null ? (
          <a className="btn out sm" href={`sms:${line.sms.replace(/[^\d+]/g, "")}`} data-part="text">
            {t(catalog, "home.crisisSupport.text", { number: isolate(line.sms) })}
          </a>
        ) : null}
        {line.chatUrl !== null ? (
          <a className="btn out sm" href={line.chatUrl} target="_blank" rel="noopener noreferrer" data-part="chat">
            {t(catalog, "home.crisisSupport.chat")}
          </a>
        ) : null}
        <a className="btn out sm" href={line.website} target="_blank" rel="noopener noreferrer" data-part="website">
          {t(catalog, "home.crisisSupport.website")}
        </a>
      </div>
    </li>
  );
}
