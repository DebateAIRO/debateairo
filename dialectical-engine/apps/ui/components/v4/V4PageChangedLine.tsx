"use client";

import { useEffect, useRef, useState } from "react";
import { t, type MessageCatalog } from "@/lib/i18n/translate";

/**
 * A new version of the page waits behind something the person is writing: one quiet line at the window's foot, which takes no focus and moves
 * nothing, and the way to see it at once. It goes by itself when the version is drawn.
 */
export function V4PageChangedLine({ showNow, catalog }: Readonly<{ showNow: () => void; catalog: MessageCatalog }>) {
  const words = t(catalog, "v4.page.changed");
  // Set once the region is there, so that it is read out.
  const [spoken, setSpoken] = useState("");
  useEffect(() => setSpoken(words), [words]);
  /** Where the person was writing: focus goes back there, as the button goes with the line. */
  const from = useRef<HTMLElement | null>(null);
  return (
    <div className="toast mp-undo mp-sToast" data-page-changed="">
      <span className="sr" role="status">{spoken}</span>
      <span className="row between g16 nowrap">
        <span className="mp-sToastText">{words}</span>
        <button type="button" onFocus={(event) => { from.current = event.relatedTarget instanceof HTMLElement ? event.relatedTarget : null; }}
          onClick={() => {
            const back = from.current;
            showNow();
            if (back?.isConnected === true) back.focus({ preventScroll: true });
          }} data-page-show-now="">
          {t(catalog, "v4.page.showNow")}
        </button>
      </span>
    </div>
  );
}
