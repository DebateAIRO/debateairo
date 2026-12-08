"use client";

import { lazy, Suspense, useState, type ComponentProps } from "react";
import type { V4PendingMap as Part } from "@/components/v4/V4PendingMap";
import { afterPageLoad } from "@/lib/afterPageLoad";
import { t } from "@/lib/i18n/translate";

/*
 * Phone loading (7 Dec 2026). The ask page draws a debate's map only after a person has pressed Start (the Undo window
 * and the send). The map's drawing code is large, so the page a person types a question into no longer waits for it:
 * its script is fetched in idle time once the page has loaded, so it comes from the same release as the page and is
 * there long before a question is written.
 *
 * Start is never held back by it. What the page says under the question while it starts (the Undo note above all) is
 * handed in as `rootExtra` and is drawn in the map's frame at once; the map joins it when its script is there. If the
 * script cannot be fetched, the frame with those lines is what stays: the debate starts all the same, and the map page
 * that follows is a page of its own.
 *
 * React's own `lazy`, not next/dynamic (see LibraryComposerLazy.tsx for why). The tests are handed V4PendingMap.tsx in
 * this file's place (vitest.config.ts); this file's own drawing is checked in tests/render/lazy-parts.test.tsx.
 */
type Props = ComponentProps<typeof Part>;

/** The map's script, once it has arrived. */
let arrived: typeof Part | null = null;

function fetchPart(): Promise<typeof Part> {
  return import("@/components/v4/V4PendingMap").then((part) => {
    arrived = part.V4PendingMap;
    return part.V4PendingMap;
  });
}

/** The map's frame with what the page says under the question, and no map in it. */
function Frame(props: Props) {
  return (
    <section className="mp-map mp-run m4PendingMap" aria-label={t(props.catalog, "v4.debate.mapRegion")}>
      {props.rootExtra}
    </section>
  );
}

const Loaded = lazy(() => fetchPart().then((part) => ({ default: part }), () => ({ default: Frame })));

if (typeof window !== "undefined") afterPageLoad(() => { void fetchPart().catch(() => {}); });

export function V4PendingMap(props: Props) {
  // Decided once, when the map is first drawn: with its script already here (the usual case) it is drawn directly, so
  // nothing is drawn twice.
  const [Now] = useState(() => arrived);
  if (Now !== null) return <Now {...props} />;
  return <Suspense fallback={<Frame {...props} />}><Loaded {...props} /></Suspense>;
}
