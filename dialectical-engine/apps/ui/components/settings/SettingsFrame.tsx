"use client";

/*
 * The frame every account page of the redesign is drawn in (build/app/screens/40-settings.js): the title, a short list at
 * the side that stays in view, and the sections in one reading column. Each section is a surface whose head carries a
 * tile that says what kind of thing it is (grey for a plain setting, blue where we tell, orange where we ask, red for
 * Delete account). A sensitive action opens the identity check as a dialog of the consent dialog's family: the crest,
 * the two lights, an orange tile beside what is asked.
 *
 * Words are never written here: every part takes its words from the caller, who reads them from the catalogue.
 */
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState, type HTMLAttributes, type JSX, type MouseEvent, type ReactNode, type RefObject } from "react";
import { I, cx, type IconName, type TileKind } from "@/components/ui/kit";
import { PendingMark } from "@/components/ui/PendingMark";
import { useDialogSurface } from "@/components/dialogSurface";
import { focusIsLost } from "@/lib/focusGuard";

/* ---------- icons the kit does not have (the kit's family: a 16 grid, a 1.5 stroke) ---------- */
/** A screen on its foot, for the sessions. */
export function ScreenIcon(): JSX.Element {
  return (
    <svg className="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <rect x="2" y="3" width="12" height="8.5" rx="1.5" /><path d="M5.5 14h5M8 11.5V14" />
    </svg>
  );
}
/** A pin, for a place. */
export function PinIcon(): JSX.Element {
  return (
    <svg className="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M8 14s4.5-4.3 4.5-7.6a4.5 4.5 0 0 0-9 0C3.5 9.7 8 14 8 14z" /><circle cx="8" cy="6.4" r="1.6" />
    </svg>
  );
}
export type StIcon = IconName | "screen" | "pin";
function Glyph({ icon }: { icon: StIcon }): JSX.Element {
  if (icon === "screen") return <ScreenIcon />;
  if (icon === "pin") return <PinIcon />;
  const Drawn = I[icon];
  return <Drawn />;
}
/** kit.tile, with the two icons of this module too. */
export function StTile({ icon, kind = "", size = "" }: { icon: StIcon; kind?: TileKind; size?: "" | "sm" | "lg" }): JSX.Element {
  return <span className={cx("tile", kind, size)} aria-hidden="true"><Glyph icon={icon} /></span>;
}

/* ---------- small parts ---------- */
/** A small blue label with a tick: "Verified", "Confirmed" (the design's `ok`). */
export function OkTag({ children }: { children: ReactNode }): JSX.Element {
  return <span className="tag tell st-ok"><I.tick />{children}</span>;
}
/** A catalogue label that starts with a drawn mark ("✓ Verified", "‹ Settings"): the design draws the mark itself. */
export function bareWords(text: string): string {
  return text.replace(/^[\s✓✗‹›←→]+/u, "").replace(/[\s‹›←→]+$/u, "");
}
/** A catalogue string with " · " between its parts: the design shows the parts with a comma (no middle dots in words). */
export function commaParts(text: string): string {
  return text.split(/\s+·\s+/u).join(", ");
}

/* ---------- the page: title, the list at the side, the reading column ---------- */
export type SettingsPageId = "settings" | "security" | "card" | "notices";
export type SettingsNavLabels = Readonly<{
  /** The nav's own name (the account menu's "Settings"). */
  label: string;
  settings: string;
  security: string;
  card: string;
  notices: string;
  /** One line under a page's name that says what is on that page. A page with no line shows its name alone. */
  lines?: Readonly<Partial<Record<SettingsPageId, string>>> | undefined;
}>;
const PAGE_ICON: Readonly<Record<SettingsPageId, IconName>> = { settings: "gear", security: "shield", card: "card", notices: "doc" };
const PAGES: ReadonlyArray<readonly [SettingsPageId, string]> = [
  ["settings", "/settings"], ["security", "/settings/security"], ["card", "/settings/card"], ["notices", "/settings/notices"]
];

/** Which of the page's sections the reader is in: the last whose top has passed the top of the window. */
function useReaderAt(ids: readonly string[]): string {
  const [at, setAt] = useState(ids[0] ?? "");
  const key = ids.join(" ");
  useEffect(() => {
    if (ids.length === 0) return undefined;
    let frame = 0;
    const read = (): void => {
      frame = 0;
      let current = ids[0]!;
      for (const id of ids) {
        const element = document.getElementById(id);
        if (element !== null && element.getBoundingClientRect().top <= 140) current = id;
      }
      // At the very end of the page the last section is where the reader is, even when it is short.
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) {
        const last = [...ids].reverse().find((id) => document.getElementById(id) !== null);
        if (last !== undefined && window.scrollY > 0) current = last;
      }
      setAt(current);
    };
    const schedule = (): void => { if (frame === 0) frame = window.requestAnimationFrame(read); };
    read();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      if (frame !== 0) window.cancelAnimationFrame(frame);
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return at;
}

/** The account's pages in their one order; Update your card only where there is a plan whose card can change. */
function accountPages(card: boolean): ReadonlyArray<readonly [SettingsPageId, string]> {
  return PAGES.filter(([id]) => id !== "card" || card);
}

/**
 * A door to another page of the account: a blue tile, the page's name, one line that says what is behind it, and an ink
 * arrow (the spinner takes the arrow's place while the page is on its way). The page the reader is on is drawn already
 * pushed in: its name alone, no line, no arrow, nothing to press for.
 */
function Door({ id, href, labels, here = false }: { id: SettingsPageId; href: string; labels: SettingsNavLabels; here?: boolean }): JSX.Element {
  if (here) {
    // A press on it does nothing. Left to the browser, a plain link to the address the reader is at loaded the whole
    // page again. A press that asks for a new tab or window is the browser's.
    const stay = (event: MouseEvent<HTMLAnchorElement>): void => {
      if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) event.preventDefault();
    };
    return <a className="st-door here" href={href} aria-current="page" onClick={stay}><StTile icon={PAGE_ICON[id]} kind="done" /><span className="st-doorN">{labels[id]}</span></a>;
  }
  const line = labels.lines?.[id];
  return (
    <Link className="st-door" href={href}>
      <StTile icon={PAGE_ICON[id]} kind="tell" />
      <span className="st-doorN">{labels[id]}</span>
      {line ? <span className="st-doorL">{line}</span> : null}
      <span className="st-doorGo" aria-hidden="true"><PendingMark idle={<I.right />} /></span>
    </Link>
  );
}

/**
 * The list at the side (the design's `nav`): the account's other pages as doors, then this page's sections, a thread
 * with a knot where the reader is. Settings lists the other pages only; every other page lists them all, its own drawn
 * pushed in, so the doors keep their places from page to page. Update your card is left out where there is no plan
 * whose card can change. On a phone the other pages do not show this list: they have the way back above the title and
 * the doors after the last section (SettingsPage).
 */
export function SettingsNav({ page, secs = [], labels, card }: {
  page: SettingsPageId;
  secs?: ReadonlyArray<readonly [string, string]>;
  labels: SettingsNavLabels;
  /** Whether "Update your card" is offered (a live paid plan whose card can change). */
  card: boolean;
}): JSX.Element {
  const at = useReaderAt(secs.map(([id]) => id));
  const doors = accountPages(card).filter(([id]) => !(page === "settings" && id === page));
  return (
    <nav className={cx("st-nav", page !== "settings" && "sub")} aria-label={labels.label}>
      <div className="st-doors">
        {doors.map(([id, href]) => <Door key={id} id={id} href={href} labels={labels} here={id === page} />)}
      </div>
      {secs.length > 0 ? (
        <div className="menu st-toc">
          {secs.map(([id, text]) => (
            <a key={id} href={`#${id}`} className={id === at ? "on" : undefined} aria-current={id === at ? "true" : undefined}>{text}</a>
          ))}
        </div>
      ) : null}
    </nav>
  );
}

/** How long the page keeps a linked section in place while the sections above it fill in. */
const LINK_HOLD_MS = 10_000;
/** What a person does to take the page into their own hands. */
const OWN_MOVES = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

/** The id a link to this page names (`/settings#<id>`), or "" when it names none. */
function linkedId(): string {
  try {
    return decodeURIComponent(window.location.hash.slice(1));
  } catch {
    return "";
  }
}

/**
 * A link to one section of the page (`/settings#consent-privacy-heading`, from the help panel). The page is drawn only
 * after the sign-in check, so the browser arrives before the section exists and has nothing to scroll to: the page goes
 * there itself once the section is drawn. The sections above it fill in a moment later and push it down, so the page
 * keeps it in place for a few seconds, and lets go as soon as the person scrolls or presses something. The named part
 * (a section's heading) also takes focus, unless focus is somewhere real: a first Tab from the top of the page would
 * otherwise carry a keyboard reader away from the section the link brought them to.
 */
function useLinkedSection(column: RefObject<HTMLElement | null>, on: boolean): void {
  useEffect(() => {
    if (!on) return undefined;
    const id = linkedId();
    if (id === "") return undefined;
    let held = true;
    let met = false;
    const land = (): void => {
      if (!held) return;
      const named = document.getElementById(id);
      if (named === null || column.current?.contains(named) !== true) return;
      if (!met) {
        met = true;
        if (focusIsLost()) {
          // A heading that takes no focus of its own takes it for this visit only.
          if (!named.hasAttribute("tabindex")) {
            named.setAttribute("tabindex", "-1");
            named.addEventListener("blur", () => named.removeAttribute("tabindex"), { once: true });
          }
          named.focus({ preventScroll: true });
        }
      }
      // The whole section, so its top edge shows (its own scroll margin keeps it clear of the bar).
      (named.closest(".st-sec") ?? named).scrollIntoView?.({ block: "start" });
    };
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(land);
    const letGo = (): void => {
      if (!held) return;
      held = false;
      watch?.disconnect();
      window.clearTimeout(timer);
      for (const move of OWN_MOVES) window.removeEventListener(move, letGo, true);
    };
    const timer = window.setTimeout(letGo, LINK_HOLD_MS);
    for (const move of OWN_MOVES) window.addEventListener(move, letGo, { capture: true, passive: true });
    land();
    if (column.current !== null) watch?.observe(column.current);
    return letGo;
  }, [column, on]);
  // The same link pressed on this page: the browser goes to the heading by itself, which cuts the section's top edge.
  useEffect(() => {
    if (!on) return undefined;
    const again = (): void => {
      const named = document.getElementById(linkedId());
      if (named === null || column.current?.contains(named) !== true) return;
      (named.closest(".st-sec") ?? named).scrollIntoView?.({ block: "start" });
    };
    window.addEventListener("hashchange", again);
    return () => window.removeEventListener("hashchange", again);
  }, [column, on]);
}

/**
 * Keeps the section a person pressed in where it is on the screen. An account page says what a press did in a line at the
 * top of its column, and takes the line away at the next press; each time, everything under the line moved, the pressed
 * button with it, out from under the hand. The page now scrolls by as much as the section moved, in the same frame, so
 * the section stands still and the line comes and goes above it. The person's own scrolling, and a new window size, are
 * followed and never undone. A press inside a dialog keeps the section of the button that opened it.
 */
export function usePressedPlaceHeld(): void {
  const held = useRef<{ part: Element; top: number } | null>(null);
  useEffect(() => {
    const press = (event: Event): void => {
      const target = event.target instanceof Element ? event.target : null;
      if (target === null || target.closest(".st-scrim") !== null) return;
      const part = target.closest(".st-col .st-sec");
      held.current = part === null ? null : { part, top: part.getBoundingClientRect().top };
    };
    const follow = (): void => {
      const now = held.current;
      if (now !== null && now.part.isConnected) now.top = now.part.getBoundingClientRect().top;
    };
    document.addEventListener("click", press, true);
    window.addEventListener("scroll", follow, { passive: true });
    window.addEventListener("resize", follow);
    return () => {
      document.removeEventListener("click", press, true);
      window.removeEventListener("scroll", follow);
      window.removeEventListener("resize", follow);
    };
  }, []);
  // After each draw of the page, before the browser paints it.
  useLayoutEffect(() => {
    const now = held.current;
    if (now === null) return;
    if (!now.part.isConnected) { held.current = null; return; }
    const moved = now.part.getBoundingClientRect().top - now.top;
    if (Math.abs(moved) < 1) return;
    window.scrollBy({ top: moved, behavior: "instant" });
    now.top = now.part.getBoundingClientRect().top;
  });
}

/**
 * The page (the design's `page`): its title (and lead), then the list at the side and the reading column. `pages` says
 * which account page this is. With it, a phone gets the doors to the other pages again after the last section, where a
 * reader who scrolled down still finds them, and every page but Settings gets the way back to Settings above its title.
 */
export function SettingsPage({ title, lead, nav, pages, children, titleRef, titleFocusable = false, className, landOnLink = false }: {
  title: ReactNode;
  lead?: ReactNode;
  nav: ReactNode;
  pages?: Readonly<{ page: SettingsPageId; labels: SettingsNavLabels; card: boolean }>;
  children: ReactNode;
  titleRef?: RefObject<HTMLHeadingElement | null>;
  titleFocusable?: boolean;
  className?: string;
  /** Go to the section the address names (`#<id>`) once it is drawn. Off where a page handles its own links. */
  landOnLink?: boolean;
}): JSX.Element {
  const column = useRef<HTMLDivElement>(null);
  useLinkedSection(column, landOnLink);
  return (
    <div className={cx("main", className)}>
      <div className="pageHead">
        {pages !== undefined && pages.page !== "settings"
          ? <Link className="st-back" href="/settings"><PendingMark idle={<I.left />} /><span>{pages.labels.settings}</span></Link>
          : null}
        <h1 className="h-page" ref={titleRef} tabIndex={titleFocusable ? -1 : undefined}>{title}</h1>
        {lead ? <p className="lead read">{lead}</p> : null}
      </div>
      <div className="side st-side">
        {nav}
        <div className="st-col" ref={column}>{children}</div>
      </div>
      {pages !== undefined ? (
        <nav className="st-foot" aria-label={pages.labels.label}>
          <div className="st-doors">
            {accountPages(pages.card).filter(([id]) => id !== pages.page).map(([id, href]) => <Door key={id} id={id} href={href} labels={pages.labels} />)}
          </div>
        </nav>
      ) : null}
    </div>
  );
}

/**
 * A section (the design's `sec`): a surface whose head carries a tile. kind "" grey (a plain setting), "tell" blue,
 * "ask" orange, "bad" red. `pre` is what sits on the surface itself (the beam of something running).
 */
export function Sec({ id, title, icon = "gear", kind = "", tag, cls, pre, headingId, headingRef, headingFocusable = false, sectionRef, children, ...rest }: {
  id: string;
  title: ReactNode;
  icon?: StIcon;
  kind?: TileKind;
  tag?: ReactNode;
  cls?: string;
  pre?: ReactNode;
  /** The heading's id; tests and focus moves use the app's own ids. Default `h-<id>`. */
  headingId?: string;
  headingRef?: RefObject<HTMLHeadingElement | null>;
  headingFocusable?: boolean;
  sectionRef?: RefObject<HTMLElement | null>;
  children?: ReactNode;
} & Omit<HTMLAttributes<HTMLElement>, "title" | "id">): JSX.Element {
  const hid = headingId ?? `h-${id}`;
  return (
    <section className={cx("panel lg st-sec", cls)} id={id} aria-labelledby={hid} ref={sectionRef} {...rest}>
      {pre}
      <div className="st-head">
        <StTile icon={icon} kind={kind} />
        <h2 className="h-sec" id={hid} ref={headingRef} tabIndex={headingFocusable ? -1 : undefined}>{title}</h2>
        {tag}
      </div>
      {children}
    </section>
  );
}

/**
 * A dialog of the consent dialog's family (the design's `dlg`): the crest and the two lights, and an orange tile beside
 * what is asked. It sits over the page; Tab stays inside, Escape closes it, and closing returns focus to the control
 * that opened it (or to `returnFocusRef` when that control is gone).
 *
 * It opens in the middle of the window, and its top edge then stays where it opened (`--st-dlg-top`, 40-settings.css):
 * when a way to confirm opens its fields, or a refusal is added, the dialog grows downward only. Kept in the middle at
 * every size, each change of height moved its top edge, and the button just pressed left from under the hand. Only when
 * it no longer fits under that edge does it move up, as far as it must. A new window size puts it in the middle again.
 */
export function StDialog({ title, sub, icon = "lock", titleId, onClose, returnFocusRef, children, className }: {
  title: ReactNode;
  sub?: ReactNode;
  icon?: StIcon;
  titleId: string;
  onClose: () => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
  children: ReactNode;
  className?: string;
}): JSX.Element {
  const surface = useDialogSurface<HTMLDivElement>(onClose, returnFocusRef);
  const scrim = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const host = scrim.current;
    const box = host?.querySelector<HTMLElement>(":scope > .dlg") ?? null;
    if (host === null || box === null) return undefined;
    const pin = (): void => {
      const style = window.getComputedStyle(host);
      const room = host.clientHeight - parseFloat(style.paddingTop || "0") - parseFloat(style.paddingBottom || "0");
      host.style.setProperty("--st-dlg-top", `${Math.max(0, Math.round((room - box.offsetHeight) / 2))}px`);
      host.setAttribute("data-pinned", "");
    };
    pin();
    window.addEventListener("resize", pin);
    return () => window.removeEventListener("resize", pin);
  }, []);
  return (
    <div className="scrim st-scrim" ref={scrim}>
      <div className={cx("dlg stack crest lit", className)} role="dialog" aria-modal="true" aria-labelledby={titleId} ref={surface} tabIndex={-1}>
        <div className="st-head">
          <StTile icon={icon} kind="ask" size="lg" />
          <div className="stack g4">
            <h2 className="h-sec" id={titleId}>{title}</h2>
            {sub ? <p className="t2">{sub}</p> : null}
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}
