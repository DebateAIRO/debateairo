"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { focusIsLost } from "@/lib/focusGuard";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { FIELDS } from "@/lib/v4/pageRedraw";

/** The text field the person was last in, wherever they have been since. */
export function useFieldWrittenIn(): RefObject<HTMLElement | null> {
  const field = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const moved = (event: FocusEvent): void => {
      if (event.target instanceof HTMLElement && event.target.matches(FIELDS)) field.current = event.target;
    };
    document.addEventListener("focusin", moved);
    return () => document.removeEventListener("focusin", moved);
  }, []);
  return field;
}

/**
 * A new version of the page waits behind something the person is writing: one quiet line at the window's foot, which takes no focus and moves
 * nothing, and the way to see it at once. It goes by itself when the version is drawn.
 */
export function V4PageChangedLine({ showNow, field, catalog }: Readonly<{ showNow: () => void;
  /** Where the cursor goes back to, as the button goes with the line, however the person came to it. */
  field: RefObject<HTMLElement | null>; catalog: MessageCatalog }>) {
  const words = t(catalog, "v4.page.changed");
  // Set once the region is there, so that it is read out.
  const [spoken, setSpoken] = useState("");
  useEffect(() => setSpoken(words), [words]);
  return (
    <div className="toast mp-undo mp-sToast" data-page-changed="">
      <span className="sr" role="status">{spoken}</span>
      <span className="row between g16 nowrap">
        <span className="mp-sToastText">{words}</span>
        <button type="button" onClick={() => {
          const back = field.current;
          showNow();
          if (back?.isConnected === true) back.focus({ preventScroll: true });
          // The field went with its place.
          else if (focusIsLost()) document.getElementById("page-content")?.focus({ preventScroll: true });
        }} data-page-show-now="">
          {t(catalog, "v4.page.showNow")}
        </button>
      </span>
    </div>
  );
}
