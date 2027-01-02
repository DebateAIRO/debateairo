"use client";

import { useEffect } from "react";
import { setSprings, startPlanButtons, startPlanSizes, startSmooth } from "./motion.mjs";

/*
 * The plans' motion where the landing's whole motion does not run (the pricing page's PlansPanel): the page's roll
 * spring, the size pick (the thumb, the ring, Max's celebration) and the two buttons' press, as the landing plays them
 * (./motion.mjs). It draws
 * nothing itself; without scripts the plans stay as the markup drew them, with the middle size picked.
 */
export function PlansMotion(): null {
  useEffect(() => {
    const root = document.querySelector<HTMLElement>("[data-plans-root]");
    if (root === null) return;
    let stops: Array<() => void> = [];
    try {
      setSprings(root);
      stops = [startPlanSizes(root), startPlanButtons(root), startSmooth(root)];
    } catch {
      // the sizes stay as the markup drew them
    }
    return () => stops.forEach((stop) => stop());
  }, []);
  return null;
}
