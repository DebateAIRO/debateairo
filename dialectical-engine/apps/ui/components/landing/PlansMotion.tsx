"use client";

import { useEffect } from "react";
import { setSprings, startPlanSizes } from "./motion.mjs";

/*
 * The plans' motion where the landing's whole motion does not run (the pricing page's PlansPanel): the page's roll
 * spring and the size pick (the thumb, the ring, Max's celebration), as the landing plays them (./motion.mjs). It draws
 * nothing itself; without scripts the plans stay as the markup drew them, with the middle size picked.
 */
export function PlansMotion(): null {
  useEffect(() => {
    const root = document.querySelector<HTMLElement>("[data-plans-root]");
    if (root === null) return;
    let stop: () => void = () => {};
    try {
      setSprings(root);
      stop = startPlanSizes(root);
    } catch {
      // the sizes stay as the markup drew them
    }
    return () => stop();
  }, []);
  return null;
}
