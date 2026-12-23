"use client";

import { usePathname } from "next/navigation";
import { I } from "@/components/ui/kit";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { t } from "@/lib/i18n/translate";
import { updateSaid, updateUnsaid, watchForNewVersion } from "@/lib/v3/newVersionLoad";
import { madeByNewerUnsaidAt, subscribeNewerVersion } from "@/lib/v3/releaseWatch";

/** The server never knows of a newer version: the first paint is always empty, so hydration matches. */
const nothingOnTheServer = () => null;

/** A screen reader reads a status that changes, not one that is there from the start: the line comes after the page, and goes once read. */
const SPOKEN_AFTER_MS = 1_000;
const SPOKEN_FOR_MS = 10_000;

/**
 * On every page of the site: once another version of it serves, the page loads that version by itself, at a moment that loses nothing
 * (lib/v3/newVersionLoad.ts), and shows nothing about it; who hears the page start again is told why, in one line that is read aloud
 * and not shown. One line is left to be seen, for something a newer version made while this same
 * version serves (after a way back): a load cannot bring that until the newer version is back. The page looks for that by itself, so the
 * line asks for nothing; it stays with the page it speaks of. Words from the layout's shared catalogue (`chrome`).
 */
export function NewVersionNote() {
  const { catalog } = useChromeI18n();
  const madeByNewerAt = useSyncExternalStore(subscribeNewerVersion, madeByNewerUnsaidAt, nothingOnTheServer);
  const pathname = usePathname();
  const [here, setHere] = useState<string | null>(null);
  // The address itself, once the page is there: while a page is drawn the browser may still name the one before.
  useEffect(() => setHere(window.location.pathname), [pathname]);
  const [spoken, setSpoken] = useState<"NOT" | "SOON" | "NOW">("NOT");
  useEffect(() => watchForNewVersion(), []);
  useEffect(() => {
    if (!updateUnsaid()) return undefined;
    setSpoken("SOON");
    const say = setTimeout(() => { updateSaid(); setSpoken("NOW"); }, SPOKEN_AFTER_MS);
    const over = setTimeout(() => setSpoken("NOT"), SPOKEN_AFTER_MS + SPOKEN_FOR_MS);
    return () => { clearTimeout(say); clearTimeout(over); };
  }, []);
  return (
    <>
      {spoken === "NOT" ? null : <p className="sr" role="status" data-site-updated="">{spoken === "NOW" ? t(catalog, "chrome.release.updated") : ""}</p>}
      {madeByNewerAt !== null && madeByNewerAt === here ? <MadeByNewerNote /> : null}
    </>
  );
}

function MadeByNewerNote() {
  const { catalog } = useChromeI18n();
  return (
    // One quiet line under the bar, as the design's blue notice: we are telling you something.
    <div className="note tell newVersionNote" role="status">
      <I.info />
      <span className="t2">
        {t(catalog, "chrome.release.madeByNewer")}
      </span>
    </div>
  );
}
