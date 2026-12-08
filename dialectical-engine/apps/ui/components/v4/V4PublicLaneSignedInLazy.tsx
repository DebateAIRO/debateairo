"use client";

import { lazy, Suspense, type ComponentProps } from "react";
import type { SignedInActions as Actions } from "@/components/v4/V4PublicLaneSignedIn";

/*
 * Phone loading (6 Dec 2026). A signed-in reader's presses on a public debate's page (V4PublicLaneSignedIn.tsx) bring the
 * ask hook and, with it, the self-harm check's lists: about 700 kB of script before compression. A reader who is not
 * signed in can start nothing and never needs them, so the script is fetched only when the lane draws this part, which
 * it does once the session read says a signed-in reader is on the page.
 *
 * In a file of its own, like LibraryComposerLazy.tsx, so the fetch has one place: the lane imports this file and nothing
 * else of the signed-in part. React's own `lazy`, not next/dynamic (see LibraryComposerLazy.tsx for why).
 *
 * The tests are handed V4PublicLaneSignedIn.tsx in this file's place (vitest.config.ts): a test that draws a page in one
 * pass cannot wait for a script. This file's own drawing is checked in tests/render/lazy-parts.test.tsx.
 */
const Loaded = lazy(() => import("@/components/v4/V4PublicLaneSignedIn").then((part) => ({ default: part.SignedInActions })));

export function SignedInActions(props: ComponentProps<typeof Actions>) {
  // Nothing shows in its place while it is on its way: the part draws only its dialogs, and the lane holds the places meanwhile.
  return <Suspense fallback={null}><Loaded {...props} /></Suspense>;
}
