"use client";

import { useEffect, useRef, useState, type JSX } from "react";
import { currentMode, switchMode, type Mode } from "@/components/ModeToggle";
import { I } from "@/components/ui/kit";

/*
 * The landing's theme switch (build/landing/page.js, Kokonut Switch): a small outlined button that shows the theme it
 * switches to as its mark, the moon while the page is light and the sun while it is dark (owner, 9 Dec 2026: marks, never
 * the words "Dark" and "Light"); the new theme comes in as a slow veil (the app's own switch, switchMode).
 * It follows the theme wherever it changes (the footer's switch, the system), and the two marks cross-fade. Which of the two shows is
 * the stylesheet's to say (landing.css, from the page's theme): it knows it before this part's script runs, where the button, reading it
 * only then, showed the moon on a dark page first and changed it to the sun. `mode` is null until it is read.
 */
const EASE = "cubic-bezier(.23,1,.32,1)";

export function LandingThemeToggle({ className, toDark, toLight }: Readonly<{
  className?: string;
  /** The button's spoken name while the page is light, and while it is dark. */
  toDark: string; toLight: string;
}>): JSX.Element {
  const [mode, setMode] = useState<Mode | null>(null);
  const shown = useRef<Mode | null>(null);
  const toDarkRef = useRef<HTMLSpanElement>(null);
  const toLightRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const sync = (): void => setMode(currentMode());
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-mode"] });
    const scheme = window.matchMedia?.("(prefers-color-scheme: dark)");
    scheme?.addEventListener?.("change", sync);
    return () => { observer.disconnect(); scheme?.removeEventListener?.("change", sync); };
  }, []);

  // The mark that leaves blurs out as the other blurs in (not on the first paint, and not for people who asked for less motion).
  useEffect(() => {
    const before = shown.current;
    shown.current = mode;
    if (before === null || mode === null || before === mode || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const showEl = mode === "chamber" ? toLightRef.current : toDarkRef.current;
    const hideEl = mode === "chamber" ? toDarkRef.current : toLightRef.current;
    if (typeof showEl?.animate !== "function" || typeof hideEl?.animate !== "function") return;
    showEl.animate([{ opacity: 0, filter: "blur(3px)" }, { opacity: 1, filter: "blur(0px)" }], { duration: 240, easing: EASE });
    hideEl.animate([{ opacity: 1, filter: "blur(0px)" }, { opacity: 0, filter: "blur(3px)" }], { duration: 240, easing: EASE });
  }, [mode]);

  const chamber = mode === "chamber";
  return (
    <button
      type="button"
      className={`tgl${className ? ` ${className}` : ""}`}
      data-mode-toggle
      aria-pressed={chamber}
      aria-label={chamber ? toLight : toDark}
      onClick={(event) => switchMode(event.currentTarget, { onSwitched: setMode })}
    >
      <span ref={toDarkRef} className="tl tlMoon" aria-hidden="true"><I.moon /></span>
      <span ref={toLightRef} className="tl tlSun" aria-hidden="true"><I.sun /></span>
    </button>
  );
}
