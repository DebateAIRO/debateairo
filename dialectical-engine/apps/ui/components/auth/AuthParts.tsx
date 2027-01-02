"use client";

/*
 * The parts the sign-in and recovery screens are put together from (build/app/screens/30-auth.js): the statement card a
 * wait or a done state is, the choice card, the living route rows, the ways on under a form, the large date a wait ends
 * on, the recovery codes in columns, a real checkbox drawn as the design's box, and the shell for a screen whose one
 * heading is its statement card. Words are never written here: every part takes them from the caller.
 */
import { createContext, Fragment, useContext, useEffect, useLayoutEffect, useRef, type JSX, type MouseEvent, type ReactNode, type Ref } from "react";
import Link from "next/link";
import { BrandMark } from "@/components/TopBar";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { ModeToggle } from "@/components/ModeToggle";
import { ReportProblemLink } from "@/components/BetaNotice";
import { CardGo, I, Icon, Tile, cx, type IconName, type TileKind } from "@/components/ui/kit";
import { ThreadsHost } from "@/components/ui/ThreadsCanvas";
import { linkShown } from "./linkArrival";
import { useArrivedMark, useSteadyCentre } from "./screenSteady";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { t } from "@/lib/i18n/translate";
import { COMPANY } from "@/lib/legal/pages";

/** The id of the screen's one headline: AuthShell's, or the statement card's (timedStep's useStepFocus lands there). */
export const AUTH_TITLE_ID = "auth-title";

/** Whether the screen's headline takes focus (it then carries tabIndex -1, as AuthShell's does). */
const TitleFocus = createContext(false);

/**
 * The sign-in shell for a flow that has statement steps (k.shells.auth): the same markup as AuthShell, but the head is
 * optional. Without `head`, the statement card in `children` draws the screen's one h1 (#auth-title). AuthShell always
 * draws a head, so a flow that moves between a form and a statement uses this one, and its threads never restart.
 */
export function AuthScreen({ head, lang, say, focusTitle = false, arriving = false, step, children }: Readonly<{
  head?: Readonly<{ title: string; lede?: ReactNode; icon?: IconName }> | null;
  lang?: string;
  /** The large sentence on the threads' side. */
  say: string;
  /** Moves focus to the headline when it turns on (the screen replaced a control that had focus). */
  focusTitle?: boolean;
  /** The flow is still choosing its first step from an emailed link's address (linkArrival.tsx). */
  arriving?: boolean;
  /**
   * Names the step where the headline cannot: a card whose words change (a check and its result) keeps its top, and steps
   * of different heights under one headline are each centred for themselves.
   */
  step?: string;
  children: ReactNode;
}>): JSX.Element {
  const { catalog } = useChromeI18n();
  const section = useRef<HTMLElement>(null);
  const flow = useRef<HTMLDivElement>(null);
  // The step is known by what its headline says (the head's, or the statement card's in `children`) and by whether the
  // screen has a head at all: read from the page, since the statement is not this component's to know.
  useLayoutEffect(() => { if (!arriving) linkShown(); }, [arriving]);
  useSteadyCentre(section, () => step !== undefined ? `${arriving ? "arriving" : ""}|step|${step}` : `${arriving ? "arriving" : ""}|${head ? "head" : "statement"}|${section.current?.querySelector(`#${AUTH_TITLE_ID}`)?.textContent ?? ""}`);
  useArrivedMark(flow);
  useEffect(() => {
    if (focusTitle) section.current?.querySelector<HTMLElement>(`#${AUTH_TITLE_ID}`)?.focus();
  }, [focusTitle]);
  return (
    <div className="auth" data-own-chrome="">
      <div className="authMain">
        <div className="authTop">
          <BrandMark href="/" />
          <span className="row g8"><LanguageSwitcher /><ModeToggle /></span>
        </div>
        <section ref={section} lang={lang} className="authBody" aria-labelledby={AUTH_TITLE_ID}>
          <TitleFocus.Provider value={focusTitle}>
            <div ref={flow} className="au-flow rise">
              {head ? <AuthHead title={head.title} lede={head.lede} icon={head.icon} /> : null}
              {children}
            </div>
          </TitleFocus.Provider>
        </section>
        <div className="authFoot">
          <span>{`© ${new Date().getFullYear()} ${COMPANY.legalName}`}</span>
          <a href="/contact">{t(catalog, "chrome.footer.contact")}</a>
          <a href="/legal">{t(catalog, "chrome.legalPages")}</a>
          <ReportProblemLink />
        </div>
      </div>
      <ThreadsHost as="aside" className="authSide" density={0.5} aria-hidden="true">
        <p className="h-big authSay" data-quiet="" data-flow-focus="">{say}</p>
      </ThreadsHost>
    </div>
  );
}

/** A form's head (30-auth.js head): a tile of both colours, the title, one line. */
function AuthHead({ title, lede, icon }: Readonly<{ title: string; lede?: ReactNode; icon?: IconName }>): JSX.Element {
  const focusable = useContext(TitleFocus);
  return (
    <div className="stack g12 au-head">
      {icon === undefined ? null : <Tile icon={icon} kind="pair" size="lg" />}
      <h1 className="h-page" id={AUTH_TITLE_ID} tabIndex={focusable ? -1 : undefined}>{title}</h1>
      {lede ? <p className="lead">{lede}</p> : null}
    </div>
  );
}

/**
 * A wait or a done state (30-auth.js stated): the shared statement card set in one column. kind "tell" while we tell,
 * "ask" where it asks, "done" once it is settled, "pair" with run while a machine is really checking. Its title is the
 * screen's h1.
 */
export function Statement({ icon, kind = "tell", run = false, title, text, more, acts, textRef, textProps }: Readonly<{
  icon: IconName;
  kind?: TileKind;
  run?: boolean;
  title: ReactNode;
  text?: ReactNode;
  /** What follows the sentence (fact cards, the large date, a status line). */
  more?: ReactNode;
  /** The way on. */
  acts?: ReactNode;
  textRef?: Ref<HTMLParagraphElement>;
  textProps?: Readonly<{ role?: "status" | "alert"; "aria-live"?: "polite" | "assertive"; tabIndex?: number; id?: string }>;
}>): JSX.Element {
  const focusable = useContext(TitleFocus);
  return (
    <section className="says panel lg lit crest au-st">
      <span className={cx("spot", run && "run")} aria-hidden="true"><Tile icon={icon} kind={kind} size="lg" /></span>
      <div className="saysT">
        <h1 className="h-page" id={AUTH_TITLE_ID} tabIndex={focusable ? -1 : undefined}>{title}</h1>
        {text ? <p className="t2" ref={textRef} {...textProps}>{text}</p> : null}
        {more ? <div className="au-more">{more}</div> : null}
        {acts ? <div className="saysA">{acts}</div> : null}
      </div>
    </section>
  );
}

/** A refusal or a failure at the top of a form (30-auth.js alert). */
export function AuthAlert({ children, id, alertRef, tabIndex, round }: Readonly<{ children: ReactNode; id?: string; alertRef?: Ref<HTMLDivElement>; tabIndex?: number;
  /** Changes when the same sentence is said again (useHeldError.ts), so its line is new to a screen reader. */
  round?: number }>): JSX.Element {
  // `authAlert` styles nothing: it is the hook tests and the focus guard know the screen's one alert by.
  return <div className="note bad authAlert" role="alert" id={id} ref={alertRef} tabIndex={tabIndex}><I.warn /><p key={round}>{children}</p></div>;
}

/**
 * A choice a person picks between (30-auth.js choice): a living card with its mark, its words, the sentence that says
 * what it means, and the round mark that says it opens. It opens where it stands, so its title is a button stretched
 * over the card. `brand` is the name of a mark we do not own, set in its labelled stand-in. `main` is the choice we
 * recommend: the card that leads, its two threads drawn at rest, its tile blue.
 */
export function Choice({ icon = "key", brand, text, say, sayId, main = false, onClick, disabled, buttonRef, describedBy, className }: Readonly<{
  icon?: IconName;
  brand?: string;
  text: ReactNode;
  say?: ReactNode;
  sayId?: string;
  main?: boolean;
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
  disabled?: boolean;
  buttonRef?: Ref<HTMLButtonElement>;
  describedBy?: string;
  className?: string;
}>): JSX.Element {
  return (
    <div className={cx("card tight au-choice", say ? "tall" : null, main && "lead", className)}>
      {brand !== undefined
        ? <span className="ph au-ico" aria-hidden="true">{brand}</span>
        : <span className={cx("tile", main && "tell", "au-ico")} aria-hidden="true"><Icon name={icon} /></span>}
      <div className="grow stack g4">
        <p className="b"><button type="button" className="cardLink" ref={buttonRef} disabled={disabled} aria-describedby={describedBy} onClick={onClick}>{text}</button></p>
        {say ? <p className="sm t2" id={sayId}>{say}</p> : null}
      </div>
      <CardGo />
    </div>
  );
}

/**
 * A route back in (30-auth.js route): a living row that is one link, or, where it first has to close what is open, one
 * button, with the sentence that says what it needs.
 */
export function RouteRow({ text, hint, href, onClick, disabled, className }: Readonly<{
  text: ReactNode;
  hint?: ReactNode;
  href?: string;
  onClick?: (event: MouseEvent<HTMLElement>) => void;
  disabled?: boolean;
  className?: string;
}>): JSX.Element {
  const inner = <><span className="grow stack g4"><span className="b">{text}</span>{hint ? <span className="sm t2">{hint}</span> : null}</span><CardGo /></>;
  return href !== undefined
    ? <Link className={cx("rowLink", className)} href={href} onClick={onClick}>{inner}</Link>
    : <button type="button" className={cx("rowLink", className)} disabled={disabled} onClick={onClick}>{inner}</button>;
}

/**
 * The ways on, under a form (30-auth.js ways): the plain link back, then the other routes as living rows. `note` is a
 * line said in place of a route that cannot be taken from this step.
 */
export function Ways({ back, note, children }: Readonly<{ back?: ReactNode; note?: ReactNode; children?: ReactNode }>): JSX.Element {
  const routes = (Array.isArray(children) ? children : [children]).some(child => child !== null && child !== undefined && child !== false);
  return (
    <div className="stack g16 au-ways">
      <hr className="hr" />
      {back ? <p>{back}</p> : null}
      {note ? <p className="sm t2">{note}</p> : null}
      {routes ? <div className="au-routes">{children}</div> : null}
    </div>
  );
}

/**
 * A date with its time as the wait boxes set them (30-auth.js when: "30 November 2026," and "14:20" each unbroken), so a
 * line that cannot hold both breaks between them, never inside the date. `time` is the time as `text` ends with it;
 * when it is not there, or nothing parts it from the date, the text stays as it is.
 */
export function DateThenTime({ text, time }: Readonly<{ text: string; time: string }>): JSX.Element {
  const at = time ? text.lastIndexOf(time) : -1;
  const date = at > 0 ? text.slice(0, at).trimEnd() : "";
  const gap = at > 0 ? text.slice(date.length, at) : "";
  if (!date || !gap) return <>{text}</>;
  return <><span className="nowrap">{date}</span>{gap}<span className="nowrap">{text.slice(at)}</span></>;
}

/** The date a wait ends, set large on the blue tint (30-auth.js when): the one thing a person takes away from the screen. */
export function WaitDate({ before, date, after, role }: Readonly<{ before: ReactNode; date: ReactNode; after?: ReactNode; role?: "status" }>): JSX.Element {
  // The spaces a line's end swallows keep the text one sentence for anything that reads it as a string.
  return <div className="say tell au-when" role={role}>{before ? <p>{before}{" "}</p> : null}<p className="au-date">{date}{after ? " " : null}</p>{after ? <p>{after}</p> : null}</div>;
}

/**
 * Recovery codes, shown once (30-auth.js codes): each keeps its hyphens and sits in columns, so it can be read aloud
 * group by group.
 */
export function CodeColumns({ codes, label }: Readonly<{ codes: readonly string[]; label?: string }>): JSX.Element {
  return (
    <ol className="panel tight au-codes" aria-label={label}>
      {codes.map((code, index) => (
        <li key={`${index}-${code}`}>{code.split("-").map((group, at) => <Fragment key={at}>{at > 0 ? <i>-</i> : null}<span>{group}</span></Fragment>)}</li>
      ))}
    </ol>
  );
}

/** Copy or Download (30-auth.js act): the icon steps under the pointer and becomes a tick once pressed. */
export function PressAct({ icon, text, down = false, done, onClick, disabled }: Readonly<{
  icon: IconName; text: ReactNode; down?: boolean; done: boolean; onClick: () => void; disabled?: boolean;
}>): JSX.Element {
  return (
    <button type="button" className={cx("btn out au-act", down && "dn")} aria-pressed={done} disabled={disabled} onClick={onClick}>
      <span className="au-swap" aria-hidden="true"><span><Icon name={icon} /></span><span><I.tick /></span></span>{text}
    </button>
  );
}

/**
 * A real checkbox drawn as the design's box (k.chk): the input stays for the behaviour, visually hidden, and the drawn
 * box shows its state.
 */
export function Check({ checked, onChange, children, inputRef, name, disabled, required, invalid, describedBy, id, className }: Readonly<{
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
  inputRef?: Ref<HTMLInputElement>;
  name?: string;
  disabled?: boolean;
  required?: boolean;
  invalid?: boolean;
  describedBy?: string;
  id?: string;
  className?: string;
}>): JSX.Element {
  return (
    <label className={cx("chk", checked && "on", className)}>
      <input ref={inputRef} className="sr" type="checkbox" id={id} name={name} checked={checked} disabled={disabled} required={required}
        aria-invalid={invalid || undefined} aria-describedby={describedBy} onChange={event => onChange(event.target.checked)} />
      <span className="chkBox" aria-hidden="true"><I.tick /></span><span>{children}</span>
    </label>
  );
}

/* ---------- words: the design splits a few catalogue sentences into its parts ---------- */

/**
 * The sentences of a catalogue string, in its own language (a fact card each, or a lede and a notice). Each keeps the
 * space that follows it, which a line's end swallows on screen, so the page's text still reads as the one sentence
 * string it came from.
 */
export function sentences(text: string, locale?: string): string[] {
  try {
    const parts = [...new Intl.Segmenter(locale, { granularity: "sentence" }).segment(text)].map(part => part.segment.trimStart()).filter(part => part.trim() !== "");
    if (!parts.length) return [text];
    parts[parts.length - 1] = parts[parts.length - 1]!.trimEnd();
    return parts;
  } catch {
    return [text];
  }
}

/** The first sentence, and the rest as one string (empty when there is one sentence). */
export function firstSentence(text: string, locale?: string): readonly [string, string] {
  const [first = text, ...rest] = sentences(text, locale);
  return [rest.length ? first : first.trimEnd(), rest.join("")];
}

/**
 * A question and the action that answers it, from one catalogue string ("Didn't get the verification email? Send it
 * again"): the design writes the question as text and the action as a link. One part only: all of it is the action.
 */
export function questionAndAction(text: string, locale?: string): readonly [string, string] {
  const parts = sentences(text, locale);
  if (parts.length < 2) return ["", text];
  return [parts.slice(0, -1).join("").trimEnd(), parts[parts.length - 1]!];
}

/** A catalogue line without the tick or cross it starts with: the design draws that mark as an icon. */
export function withoutMark(text: string): string {
  return text.replace(/^[✗✓✔✘]\s*/u, "");
}

/** A catalogue line without the "‹ " it starts with: the design draws the arrow as an icon. */
export function withoutArrow(text: string): string {
  return text.replace(/^[‹<]\s*/u, "");
}

/** The words before and after `{name}` in a template, for a value the design sets apart (the large date). */
export function aroundPlaceholder(template: string, name: string): readonly [string, string] {
  const at = template.indexOf(`{${name}}`);
  if (at < 0) return [template, ""];
  return [template.slice(0, at).trim(), template.slice(at + name.length + 2)];
}

/** `text` with `part` set in bold where it occurs (the design's bold phrase); unchanged when it does not. */
export function emphasise(text: string, part: string | undefined): ReactNode {
  if (!part) return text;
  const at = text.indexOf(part);
  if (at < 0) return text;
  return <>{text.slice(0, at)}<span className="b">{part}</span>{text.slice(at + part.length)}</>;
}
