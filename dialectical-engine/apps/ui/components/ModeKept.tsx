"use client";

import { useLayoutEffect } from "react";

/**
 * The chosen theme is on `<html>` as `data-mode`, put there by the layout's inline script before the first paint; React
 * does not know the attribute. When hydration fails, React draws the whole document again in the browser and gives
 * `<html>` only the attributes it knows (lang, dir, class): the chosen theme was dropped, the page turned to the system's
 * theme and stayed there, though the choice was still stored. This puts it back from the same stored choice in the layout
 * phase of that redraw's own commit, so no frame is painted in the other theme. On an ordinary load the attribute is
 * already there and nothing is written.
 */
export function ModeKept(): null {
  useLayoutEffect(() => {
    try {
      const mode = localStorage.getItem("debateai.mode");
      if ((mode === "chamber" || mode === "terracotta") && document.documentElement.dataset.mode !== mode) document.documentElement.dataset.mode = mode;
    } catch {
      // Storage can be unavailable: the page follows the system's theme, as the inline script leaves it.
    }
  }, []);
  return null;
}
