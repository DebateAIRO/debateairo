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
import { useEffect, useState, type HTMLAttributes, type JSX, type ReactNode, type RefObject } from "react";
import { I, cx, type IconName, type TileKind } from "@/components/ui/kit";
import { PendingMark } from "@/components/ui/PendingMark";
import { useDialogSurface } from "@/components/dialogSurface";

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
}>;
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

/**
 * The list at the side (the design's `nav`): this page's sections, a thread with a knot where the reader is, then the
 * other pages of the account. The page the reader is on is left out when its sections are listed; Update your card is
 * left out where there is no plan whose card can change.
 */
export function SettingsNav({ page, secs = [], labels, card }: {
  page: SettingsPageId;
  secs?: ReadonlyArray<readonly [string, string]>;
  labels: SettingsNavLabels;
  /** Whether "Update your card" is offered (a live paid plan whose card can change). */
  card: boolean;
}): JSX.Element {
  const at = useReaderAt(secs.map(([id]) => id));
  const rest = PAGES.filter(([id]) => !(secs.length > 0 && id === page) && (id !== "card" || card));
  return (
    <nav className="st-nav" aria-label={labels.label}>
      {secs.length > 0 ? (
        <>
          <div className="menu st-toc hideS">
            {secs.map(([id, text]) => (
              <a key={id} href={`#${id}`} className={id === at ? "on" : undefined} aria-current={id === at ? "true" : undefined}>{text}</a>
            ))}
          </div>
          <hr className="hr hideS" />
        </>
      ) : null}
      <div className="menu st-more">
        {rest.map(([id, href]) => id === page
          ? <a key={id} className="on" href={href} aria-current="page"><span>{labels[id]}</span></a>
          : <Link key={id} href={href}><span>{labels[id]}</span><PendingMark idle={<I.right />} /></Link>)}
      </div>
    </nav>
  );
}

/** The page (the design's `page`): its title (and lead), then the list at the side and the reading column. */
export function SettingsPage({ title, lead, nav, children, titleRef, titleFocusable = false, className }: {
  title: ReactNode;
  lead?: ReactNode;
  nav: ReactNode;
  children: ReactNode;
  titleRef?: RefObject<HTMLHeadingElement | null>;
  titleFocusable?: boolean;
  className?: string;
}): JSX.Element {
  return (
    <div className={cx("main", className)}>
      <div className="pageHead">
        <h1 className="h-page" ref={titleRef} tabIndex={titleFocusable ? -1 : undefined}>{title}</h1>
        {lead ? <p className="lead read">{lead}</p> : null}
      </div>
      <div className="side">
        {nav}
        <div className="st-col">{children}</div>
      </div>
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
  return (
    <div className="scrim st-scrim">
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
