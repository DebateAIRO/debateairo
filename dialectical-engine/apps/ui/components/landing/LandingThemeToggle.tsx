"use client";

import { useEffect, useRef, useState, type JSX } from "react";
import { currentMode, switchMode, type Mode } from "@/components/ModeToggle";
import { I } from "@/components/ui/kit";

/*
 * The landing's theme switch (build/landing/page.js, Kokonut Switch): a small outlined button that names the theme it
 * switches to, "Dark" or "Light"; the new theme grows as a circle from the button (the app's own switch, switchMode).
 * It follows the theme wherever it changes (the footer's switch, the system), and the two words cross-fade.
 */
const EASE = "cubic-bezier(.23,1,.32,1)";

export function LandingThemeToggle({ className, dark, light, toDark, toLight }: Readonly<{
  className?: string;
  /** "Dark" and "Light": the button's words. */
  dark: string; light: string;
  /** The button's spoken name while the page is light, and while it is dark. */
  toDark: string; toLight: string;
}>): JSX.Element {
  const [mode, setMode] = useState<Mode>("terracotta");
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

  // The word that leaves blurs out as the other blurs in (not on the first paint, and not for people who asked for less motion).
  useEffect(() => {
    const before = shown.current;
    shown.current = mode;
    if (before === null || before === mode || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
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
      <span ref={toDarkRef} className={`tl${chamber ? "" : " on"}`} aria-hidden="true">{dark}</span>
      <span ref={toLightRef} className={`tl${chamber ? " on" : ""}`} aria-hidden="true">{light}</span>
      {/* Owner, 28 Nov 2026: on a phone the switch sits in the top bar as its moon alone (landing.css .tglMark). */}
      <span className="tglMark" aria-hidden="true"><I.moon /></span>
    </button>
  );
}
