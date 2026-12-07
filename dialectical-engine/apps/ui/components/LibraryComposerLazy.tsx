"use client";

import { lazy, Suspense, type ComponentProps } from "react";
import type { LibraryComposer as Composer } from "@/components/LibraryComposer";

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

export function LibraryComposer(props: ComponentProps<typeof Composer>) {
  // No stand-in: the server waits for the box and sends it drawn; the browser keeps that until the script arrives.
  return <Suspense fallback={null}><Loaded {...props} /></Suspense>;
}
