"use client";

import Link from "next/link";
import { Fragment, useEffect, useRef, type MouseEvent } from "react";
import { requestPreferences } from "../../lib/consent";
import { keepPress } from "../../lib/navigationPending";

export type LegalNavLink = Readonly<{ key: string; href: string; text: string; on: boolean }>;

/** The width below which the design folds the menu to the one page a reader is on (app.css, max-width:759px). */
const PHONE = "(max-width: 759px)";

/**
 * The menu of the seven legal pages beside the text (kit `legal` shell: `.legalNav`, `.menuLbl`, `.menu`). On a phone the
 * design draws it folded: only the page a reader is on, as a box with a chevron. A press on that box opens the other six
 * pages around it (and closes them again), so every legal page stays one press away on a phone too; on a wide screen the
 * item is an ordinary link to the page.
 *
 * The box is a <details> with nothing in it but its name, beside the link it stands for, and the style sheet draws one of
 * the two and opens the list from it (50-legal.css). So it opens before the page's script has loaded; as a link with a
 * click handler, a press that early followed the link and loaded the same page again.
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
  const fold = useRef<HTMLDetailsElement>(null);

  // A menu left open is folded again once the window is wide, so it is folded if the window turns narrow once more.
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return undefined;
    const query = window.matchMedia(PHONE);
    const update = (): void => {
      if (!query.matches && fold.current !== null) fold.current.open = false;
    };
    query.addEventListener?.("change", update);
    return () => query.removeEventListener?.("change", update);
  }, []);

  // "Cookies we store" is a real link to /cookies, the page that lists them, so it works before any script (owner,
  // 1 Dec 2026). Once the page is live a plain click opens the cookie card in place instead, the link lent as its opener
  // so focus comes back here; a click meant for a new tab or window still follows the link. Safari does not focus a link
  // that is pressed, so it is focused here: the card gives focus back to what had it. The press is kept, as the card is no
  // page on its way: the top bar's waiting sign turned for its whole limit, 20 s, over and after the card.
  const openCookieCard = (event: MouseEvent<HTMLAnchorElement>): void => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    keepPress(event.nativeEvent);
    event.currentTarget.focus({ preventScroll: true });
    requestPreferences(event.currentTarget);
  };

  return (
    <nav className="legalNav" aria-label={label}>
      <p className="menuLbl" aria-hidden="true">
        {head}
      </p>
      <div className="menu">
        {links.map(({ key, href, text, on }) => (
          <Fragment key={key}>
            {on ? (
              <details ref={fold}>
                <summary aria-current="page">{text}</summary>
              </details>
            ) : null}
            {/* The site's own move keeps the page's frame (bar, footer, notices) standing; the texts are long, so none is
                fetched ahead of a press. */}
            <Link href={href} prefetch={false} className={on ? "on" : undefined} aria-current={on ? "page" : undefined}>
              {text}
            </Link>
          </Fragment>
        ))}
        <a href="/cookies" data-cookie-preferences onClick={openCookieCard}>
          {cookies}
        </a>
      </div>
    </nav>
  );
}
