"use client";

import { lazy, Suspense, type ComponentProps } from "react";
import type { OwnHomeCount as Count, OwnHomeList as List, OwnHomeSession as Session } from "@/components/OwnHomeLive";

/*
 * What keeps a signed-in person's home page up to date reads much of the map's code. A visitor of the same address gets the landing page and
 * never uses it, so it is fetched only by a page that draws it (React's own `lazy`, see LibraryComposerLazy.tsx for why). The server draws all
 * of it into the page it sends. The three come from one script, so they arrive together. The tests are handed OwnHomeLive.tsx in this file's
 * place (vitest.config.ts); this file's own drawing is checked in tests/render/lazy-parts.test.tsx.
 */
let asked: Promise<typeof import("@/components/OwnHomeLive")> | null = null;
/** Asked for once, by whichever of the three is drawn first. */
const part = () => (asked ??= import("@/components/OwnHomeLive"));
const LoadedSession = lazy(() => part().then((own) => ({ default: own.OwnHomeSession })));
const LoadedList = lazy(() => part().then((own) => ({ default: own.OwnHomeList })));
const LoadedCount = lazy(() => part().then((own) => ({ default: own.OwnHomeCount })));

/** Coming from another page of the site, the page is there while the script is on its way; its question box waits for a larger one. */
export function OwnHomeSession(props: ComponentProps<typeof Session>) {
  return <Suspense fallback={props.children}><LoadedSession {...props} /></Suspense>;
}

/** Until the script says whether these cards were on the screen before, none of them is shown. */
export function OwnHomeList(props: ComponentProps<typeof List>) {
  return <Suspense fallback={<p className="t2" role="status">{props.loadingText}</p>}><LoadedList {...props} /></Suspense>;
}

export function OwnHomeCount(props: ComponentProps<typeof Count>) {
  return <Suspense fallback={null}><LoadedCount {...props} /></Suspense>;
}
