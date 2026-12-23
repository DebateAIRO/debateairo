import Link from "next/link";
import type { ReactNode } from "react";
import { Says, type IconName, type TileKind } from "@/components/ui/kit";
import { t, type MessageCatalog } from "@/lib/i18n/translate";

/** Each note's round mark: what kind of message it is, before a word is read (18-public-help.js: blue where we tell, red where something is wrong). */
const MARKS: Readonly<Record<string, Readonly<{ icon: IconName; kind: TileKind }>>> = {
  "under-review": { icon: "shield", kind: "tell" },
  "newer-release": { icon: "refresh", kind: "tell" },
  "could-not-load": { icon: "warn", kind: "bad" }
};

/**
 * public-f7 and public-f8 (owner screen review, 3 Nov): a public debate that cannot be shown is never a bare line on an empty page. The site's top bar,
 * the one plain sentence, what the person can do here (`retry`, e.g. "Try again"), and, where asked, the ways on: other public debates (signed in) and
 * the ask page. Kept out of search engines, like the under-review answer. The redesign (18-public-help.js): the sentence is the shared statement card
 * (kit Says), the page's own title, its mark chosen by what it says; the ways on are its buttons.
 */
export function PublicPageNote({ kind, v4Catalog, line, signedIn, waysOn = true, retry, after, children }: Readonly<{
  /** Which note this is, for tests and the click-test: "under-review", "newer-release" or "could-not-load". */
  kind: string;
  v4Catalog: MessageCatalog;
  line: string;
  /**
   * Whether the visitor holds a session, as the home page decides it. The public list is on the signed-in home page only: a signed-out
   * visitor's "/" is the landing, which has no list, so they are not offered "See other public debates"; the ask page needs a sign-in first.
   */
  signedIn: boolean;
  waysOn?: boolean;
  /** What the person can do here (the couldn't-load note's "Try again"). */
  retry?: ReactNode;
  /** Shown under the note (the words the person had typed on the page it replaced). */
  after?: ReactNode;
  children?: ReactNode;
}>) {
  const mark = MARKS[kind] ?? { icon: "info", kind: "tell" };
  const acts = (
    <>
      {retry}
      {children}
      {waysOn ? (
        <>
          {signedIn ? <Link className="btn out" href="/?tab=public">{t(v4Catalog, "v4.public.otherDebates")}</Link> : null}
          <Link className="btn cta" href="/debates">{t(v4Catalog, "v4.public.askYourOwn")}</Link>
        </>
      ) : null}
    </>
  );
  return (
    // The layout already holds the page's one <main>.
    <div className="main narrow">
      <meta name="robots" content="noindex" />
      {/* Keyboard audit 2026-11-12 (CHR1-4): the skip link comes here. */}
      <div className="pd-msg" data-public-note={kind} id="page-content" tabIndex={-1}>
        {/* The sentence is told to a screen reader as it comes (a status), and nothing else of the card is. */}
        <Says icon={mark.icon} kind={mark.kind} tag="h1" title={<span role="status">{line}</span>} acts={acts} />
      </div>
      {after}
    </div>
  );
}
