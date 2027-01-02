"use client";

import type { JSX } from "react";
import { useEffect, useState, type MouseEvent } from "react";
import { transitionDocumentMode, type Mode } from "./modeTransition";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { t } from "@/lib/i18n/translate";
import { I } from "@/components/ui/kit";

export type { Mode } from "./modeTransition";

/** The mode the page shows now. */
export function currentMode(): Mode {
  const chosen = document.documentElement.dataset.mode;
  if (chosen === "chamber" || chosen === "terracotta") return chosen;
  // No choice kept: the page follows the system's theme (app/design/tokens.css).
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: dark)").matches ? "chamber" : "terracotta";
}

/**
 * Switches the site between light and dark and keeps the choice in the site's existing mode preference. Owner, 10 Dec
 * 2026: every switch brings the new theme in as a slow veil (components/modeTransition.ts), the app header's "Light or
 * dark" too, which changed at once before (ask-d6 A, 3 Nov 2026); `instant` stays for a caller that needs it.
 */
export function switchMode(source: Element, options: Readonly<{ instant?: boolean; onSwitched?: (next: Mode) => void }> = {}): void {
  const next: Mode = currentMode() === "chamber" ? "terracotta" : "chamber";
  const keep = (): void => {
    try {
      localStorage.setItem("debateai.mode", next);
    } catch {
      // Storage can be unavailable; the live document mode still changes.
    }
    options.onSwitched?.(next);
  };
  if (options.instant === true) {
    document.documentElement.dataset.mode = next;
    keep();
    return;
  }
  transitionDocumentMode(document, source, next, keep);
}

export function ModeToggle({ compact = false }: { compact?: boolean } = {}): JSX.Element {
  const { catalog } = useChromeI18n();
  const [mode, setMode] = useState<Mode>("terracotta");

  // It follows the theme wherever it changes (another switch on the page, the system), so its mark stays true.
  useEffect(() => {
    const sync = (): void => setMode(currentMode());
    sync();
    const Observer = window.MutationObserver;
    const observer = typeof Observer === "function" ? new Observer(sync) : null;
    observer?.observe(document.documentElement, { attributes: true, attributeFilter: ["data-mode"] });
    const scheme = window.matchMedia?.("(prefers-color-scheme: dark)");
    scheme?.addEventListener?.("change", sync);
    return () => { observer?.disconnect(); scheme?.removeEventListener?.("change", sync); };
  }, []);

  const chamber = mode === "chamber";

  function toggleMode(event: MouseEvent<HTMLButtonElement>): void {
    switchMode(event.currentTarget, { onSwitched: setMode });
  }

  return (
    <button
      type="button"
      className={`ibtn modeToggle${compact ? " compact" : ""}`}
      data-mode-toggle
      aria-pressed={chamber}
      aria-label={t(catalog, chamber ? "chrome.switchToLight" : "chrome.switchToDark")}
      onClick={toggleMode}
    >
      {/* Owner, 9 Dec 2026: the moon while the page is light, the sun while it is dark; its name says what a press does.
          Both are in the button and the stylesheet shows the one for the page's theme (shell.css .modeSun, .modeMoon),
          which it knows before this component's scripts run: the first paint already shows the right mark. */}
      <I.sun className="ic modeSun" /><I.moon className="ic modeMoon" />
    </button>
  );
}
