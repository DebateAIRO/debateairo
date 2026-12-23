"use client";

import { I } from "@/components/ui/kit";
import { useEffect, useSyncExternalStore } from "react";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { t } from "@/lib/i18n/translate";
import { watchForNewVersion } from "@/lib/v3/newVersionLoad";
import { newerVersionReason, subscribeNewerVersion } from "@/lib/v3/releaseWatch";

/** The server never knows of a newer version: the first paint is always empty, so hydration matches. */
const nothingOnTheServer = () => null;

/**
 * On every page of the site: once another version of it serves, the page loads that version by itself, at a moment that loses nothing
 * (lib/v3/newVersionLoad.ts), and says nothing about it. One line is left, for something a newer version made while this same
 * version serves (after a way back): a load cannot bring that until the newer version is back. Words from the layout's shared
 * catalogue (`chrome`).
 */
export function NewVersionNote() {
  const { catalog } = useChromeI18n();
  const reason = useSyncExternalStore(subscribeNewerVersion, newerVersionReason, nothingOnTheServer);
  useEffect(() => watchForNewVersion(), []);
  if (reason !== "MADE_BY_NEWER") return null;
  return (
    // One quiet line under the bar, as the design's blue notice: we are telling you something.
    <div className="note tell newVersionNote" role="status">
      <I.info />
      <span className="t2">
        {t(catalog, "chrome.release.madeByNewer")}
      </span>
      <button type="button" className="btn sm newVersionNoteReload" onClick={() => window.location.reload()}>
        {t(catalog, "chrome.release.reload")}
      </button>
    </div>
  );
}
