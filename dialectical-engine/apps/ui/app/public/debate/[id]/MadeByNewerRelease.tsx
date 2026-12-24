import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { MadeByNewerLook } from "./MadeByNewerLook";
import { PublicPageNote } from "./PublicPageNote";

/**
 * Side-by-side uploads spec 2026-10-21 §7 (plan C13): a public debate that a newer version of the site made, which
 * this older page cannot read, is told in one plain sentence instead of "not found", and appears by itself once it can be read. Its words from `chrome`;
 * public-f8: inside the normal header, with the ways on (V4's words).
 */
export function MadeByNewerRelease({ catalog, v4Catalog, signedIn }: Readonly<{
  catalog: MessageCatalog;
  v4Catalog: MessageCatalog;
  /** Whether the visitor holds a session: the note offers the public list to a signed-in visitor only (PublicPageNote). */
  signedIn: boolean;
}>) {
  return <PublicPageNote kind="newer-release" v4Catalog={v4Catalog} line={t(catalog, "chrome.release.madeByNewer")} signedIn={signedIn} after={<MadeByNewerLook />} />;
}
