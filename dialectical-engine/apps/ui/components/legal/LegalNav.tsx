"use client";

import { useEffect, useState, type MouseEvent } from "react";

export type LegalNavLink = Readonly<{ key: string; href: string; text: string; on: boolean }>;

/** The width below which the design folds the menu to the one page a reader is on (app.css, max-width:759px). */
const PHONE = "(max-width: 759px)";

/**
 * The menu of the seven legal pages beside the text (kit `legal` shell: `.legalNav`, `.menuLbl`, `.menu`). On a phone the
 * design draws it folded: only the page a reader is on, as a box with a chevron. A press on that box opens the other six
 * pages under it (and closes them again), so every legal page stays one press away on a phone too; on a wide screen the
 * item is an ordinary link to the page.
 */
export function LegalNav({ label, head, links }: { label: string; head: string; links: readonly LegalNavLink[] }) {
  const [phone, setPhone] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return undefined;
    const query = window.matchMedia(PHONE);
    const update = (): void => {
      setPhone(query.matches);
      if (!query.matches) setOpen(false);
    };
    update();
    query.addEventListener?.("change", update);
    return () => query.removeEventListener?.("change", update);
  }, []);

  const toggle = (event: MouseEvent<HTMLAnchorElement>): void => {
    if (!phone) return;
    event.preventDefault();
    setOpen((was) => !was);
  };

  return (
    <nav className="legalNav" aria-label={label}>
      <p className="menuLbl" aria-hidden="true">
        {head}
      </p>
      <div className="menu" data-open={open ? "" : undefined}>
        {links.map(({ key, href, text, on }) => (
          <a
            key={key}
            href={href}
            className={on ? "on" : undefined}
            aria-current={on ? "page" : undefined}
            aria-expanded={on && phone ? open : undefined}
            onClick={on ? toggle : undefined}
          >
            {text}
          </a>
        ))}
      </div>
    </nav>
  );
}
