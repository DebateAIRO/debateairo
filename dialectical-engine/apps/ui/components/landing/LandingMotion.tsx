"use client";

import { useEffect, type JSX } from "react";
import { setSprings, startClosing, startCtas, startHero, startNav, startPlanButtons, startPlanSizes, startReveals, startSmooth } from "./motion.mjs";

/*
 * The landing's motion (build/landing/hero.js and page.js, ported in ./motion.mjs), started once the page is in the
 * browser: one effect a part, each stopped again when the page goes away. It draws nothing itself: the server's markup
 * holds every part. A browser that cannot run a part (no canvas, an error) shows the page as the markup drew it.
 */
const PARTS = [setSprings, startNav, startHero, startClosing, startCtas, startPlanSizes, startPlanButtons, startReveals, startSmooth] as const;

function usePart(start: (root: HTMLElement) => () => void): void {
  useEffect(() => {
    const root = document.querySelector<HTMLElement>("[data-de-root]");
    if (root === null) return;
    let stop: () => void = () => {};
    try {
      stop = start(root);
    } catch {
      // the part stays as the markup drew it; release the headline as well
      root.classList.remove("boot");
    }
    return () => stop();
  }, [start]);
}

export function LandingMotion(): JSX.Element | null {
  usePart(PARTS[0]);
  usePart(PARTS[1]);
  usePart(PARTS[2]);
  usePart(PARTS[3]);
  usePart(PARTS[4]);
  usePart(PARTS[5]);
  usePart(PARTS[6]);
  usePart(PARTS[7]);
  usePart(PARTS[8]);
  return null;
}
