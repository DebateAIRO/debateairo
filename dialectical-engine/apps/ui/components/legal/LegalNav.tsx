"use client";

import { useEffect, useState, type MouseEvent } from "react";
import { requestPreferences } from "../../lib/consent";

export type LegalNavLink = Readonly<{ key: string; href: string; text: string; on: boolean }>;

/** The width below which the design folds the menu to the one page a reader is on (app.css, max-width:759px). */
const PHONE = "(max-width: 759px)";

/**
 * The menu of the seven legal pages beside the text (kit `legal` shell: `.legalNav`, `.menuLbl`, `.menu`). On a phone the
 * design draws it folded: only the page a reader is on, as a box with a chevron. A press on that box opens the other six
 * pages under it (and closes them again), so every legal page stays one press away on a phone too; on a wide screen the
 * item is an ordinary link to the page.
 */
export function LegalNav({
  label,
  head,
  links,
  cookies
}: {
  label: string;
  head: string;
  links: readonly LegalNavLink[];
  /** The text of the menu's last item, "Cookies we store" (owner, 2 Dec 2026: it left the footers for this menu). */
  cookies: string;
}) {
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

  // "Cookies we store" is a real link to /cookies, the page that lists them, so it works before any script (owner,
  // 1 Dec 2026). Once the page is live a plain click opens the cookie card in place instead, the link lent as its opener
  // so focus comes back here; a click meant for a new tab or window still follows the link.
  const openCookieCard = (event: MouseEvent<HTMLAnchorElement>): void => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    requestPreferences(event.currentTarget);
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
        <a href="/cookies" data-cookie-preferences onClick={openCookieCard}>
          {cookies}
        </a>
      </div>
    </nav>
  );
}
