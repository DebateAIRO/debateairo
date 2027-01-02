"use client";

import { useState, useSyncExternalStore, type ReactNode } from "react";

const noChanges = (): (() => void) => () => undefined;
const inBrowser = (): boolean => false;
const onServer = (): boolean => true;

/**
 * A block that rises in (`.rise`) only with the page it was sent in. Where the browser puts it in the place of something
 * already on screen, as the 404 card after the outline of a debate that does not exist, it is drawn at once: the
 * entrance starts at nothing, which left an empty frame between the two.
 */
export function EntersWithPage({ className, children }: Readonly<{ className: string; children: ReactNode }>) {
  const sentWithPage = useSyncExternalStore(noChanges, inBrowser, onServer);
  // Only the first draw decides: the store turns to the browser's answer right after hydration, in mid-entrance.
  const [rises] = useState(sentWithPage);
  return <div className={rises ? `rise ${className}` : className}>{children}</div>;
}
