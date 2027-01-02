"use client";

import { lazy, Suspense, type ComponentProps } from "react";
import type { LibraryComposer as Composer } from "@/components/LibraryComposer";
import { Tile } from "@/components/ui/kit";
import { growField } from "@/lib/growField";
import { t, type MessageCatalog } from "@/lib/i18n/translate";

/*
 * Phone loading (6 Dec 2026). The home address is two pages: the landing page for a visitor and the library for a person
 * who is signed in. Only the library has the question box, and the question box's script is the largest on the site
 * (about 700 kB before compression: the self-harm check and its lists in 35 languages). Imported plainly by the page it
 * was sent to every visitor of the landing page, who has no box to use it in.
 *
 * Here the box's script is fetched only by a page that draws the box. The server still draws the box into the page it
 * sends, so the library looks the same from its first paint; the box answers once its script has arrived.
 *
 * React's own `lazy`, not next/dynamic: next/dynamic asks the browser to fetch the script ahead with a <link> that carries
 * no nonce, and the site's content security policy refuses such a link (an error in the console on every visit, and
 * nothing fetched ahead anyway).
 *
 * The tests are handed LibraryComposer.tsx in this file's place (vitest.config.ts): a test that draws a page in one pass
 * cannot wait for a script, where the site's server does. This file's own drawing is checked in
 * tests/render/lazy-parts.test.tsx.
 */
const Loaded = lazy(() => import("@/components/LibraryComposer").then((part) => ({ default: part.LibraryComposer })));

/**
 * The box as it looks before anything is typed, switched off. On a hard load the server sends the box itself drawn. Coming to the page
 * by a link inside the site, the browser draws it, and its script may not be there yet: with nothing in its place the page opened
 * without the box, which then came in and pushed what is under it down. It is no control yet: nothing in it takes a press or the
 * focus, and a screen reader passes over it.
 */
function StandIn({ catalog }: Readonly<{ catalog: MessageCatalog }>) {
  return (
    <div className="lb-comp lit crest" aria-hidden="true" inert data-library-standin="">
      <textarea className="lb-ta q" ref={growField} rows={1} readOnly tabIndex={-1} placeholder={t(catalog, "home.claimPlaceholder")} />
      <div className="lb-foot">
        <span className="lb-hint"><Tile icon="map" kind="tell" size="sm" /><span className="sm t2">{t(catalog, "home.composerHint")}</span></span>
        <button type="button" className="btn off" disabled>{t(catalog, "home.startDebate")}</button>
      </div>
    </div>
  );
}

export function LibraryComposer(props: ComponentProps<typeof Composer>) {
  return <Suspense fallback={<StandIn catalog={props.catalog} />}><Loaded {...props} /></Suspense>;
}
