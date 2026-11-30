"use client";

import { CardGo } from "@/components/ui/kit";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { quotedPassageLink } from "@/lib/v4/sourceCodes";

/**
 * A source: a small living card that is one link to the page (opens in a new tab, no referrer): the site, the page's title, reader 1's line about it
 * (AI text), the quote it was found to hold (at most 120 characters, cut at a word edge), the date of the page, and what we could not read of it.
 */
export function PublicSourceCard({ site, link, title, about, aboutLang, quote, date, flags, code, anchorId, catalog }: Readonly<{
  site: string; link: string | null; title: string | null; about: string | null; aboutLang?: string; quote: string; date: string | null;
  flags?: readonly string[];
  /** The code the AIs' text cites this source by ("S1-22"), shown first so it can be found from the text; absent where the text cites none. */
  code?: string;
  /** The card's id, when the text's codes link to it: focus can be moved to it. */
  anchorId?: string;
  catalog: MessageCatalog;
}>) {
  // The page opens at the quoted words where the browser can (a text fragment); the link text stays the site.
  const href = link === null ? null : quotedPassageLink(link, quote);
  return (
    <div className="card tight pd-srcC" {...(code === undefined ? {} : { "data-source-code": code })} {...(anchorId === undefined ? {} : { id: anchorId, tabIndex: -1 })}>
      <div className="pd-srcTop">
        <p className="sm">
          {code === undefined ? null : <><span className="mut" data-public-source-code>{code}</span>{" "}</>}
          {link === null ? <span className="b">{site}</span> : (
            <a className="cardLink b" href={href ?? link} target="_blank" rel="noopener noreferrer nofollow">
              {site}<span className="sr"> {t(catalog, "v4.common.newTab")}</span>
            </a>
          )}
        </p>
        {link === null ? null : <span className="row g8 nowrap" aria-hidden="true"><span className="cardMore sm b">{t(catalog, "v4.public.source.opens")}</span><CardGo /></span>}
      </div>
      {title === null || title.trim().length === 0 ? null : <p className="b">{title}</p>}
      {about === null ? null : <p className="sm t2" data-ai-generated="true" lang={aboutLang}>{about}</p>}
      <p className="sm t2"><q cite={link ?? undefined} dir="auto">{quote}</q></p>
      {date === null ? null : <p className="sm mut">{date}</p>}
      {(flags ?? []).map((flag) => <p key={flag} className="sm mut">{flag}</p>)}
    </div>
  );
}

