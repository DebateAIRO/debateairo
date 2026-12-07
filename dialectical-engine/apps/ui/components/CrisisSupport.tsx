"use client";

import * as React from "react";
import { ContractHttpError, CRISIS_SUPPORT_OFFERED, detectCrisis, warmCrisisCheck } from "@debateai/contract";
import { CrisisSupportDialog } from "@/components/CrisisHelp";
import { crisisWarmUp, type CrisisWarmUp } from "@/lib/crisisWarmUp";
import type { MessageCatalog } from "@/lib/i18n/translate";

// The help screen and its numbers are CrisisHelp.tsx's; they are named here too for the callers that read them from this file.
export { browserLanguages, CrisisHelpNumbers, CrisisSupportDialog, EmergencyLine, HelpFind } from "@/components/CrisisHelp";

/** True when the API refused a debate because the question reads as a person in crisis. */
export function isCrisisSupportRefusal(failure: unknown): boolean {
  return failure instanceof ContractHttpError && failure.status === 422
    && failure.serverCode === CRISIS_SUPPORT_OFFERED;
}

/**
 * Crisis check (V, 2026-09-30): "help numbers instead of debates for people who seem to be in a
 * crisis". `offerIfCrisis(question)` runs the same phrase check the API runs, before any other
 * step — before the consent screen, before the session is even checked — and, when it trips,
 * opens the help screen and answers `true`: the caller starts nothing. `offer()` opens it when
 * the API refused (`isCrisisSupportRefusal`). `dialog` is rendered by the caller.
 *
 * `flags(question)` lets a caller enable its Start control for a question too short to be a
 * debate that still trips the check ("我想死", "死にたい", "kys"), so pressing Start opens
 * the help screen instead of doing nothing. It answers `false` until the patterns are warm, so
 * a keystroke never waits for the first compile; the caller's Start runs `offerIfCrisis`
 * first either way.
 *
 * `returnFocusRef` names where keyboard focus goes when the screen closes and the control that
 * opened it could not keep focus: after the API refused an ask, Start was disabled while the
 * request ran, so the browser had already dropped focus to the page. Callers pass their question
 * field — "Back to my question" means exactly that. When Start still holds focus (the pre-check),
 * closing returns to Start as before.
 */
export function useCrisisSupport({
  catalog,
  locale,
  countryHint = null,
  returnFocusRef
}: Readonly<{
  catalog: MessageCatalog;
  locale: string;
  countryHint?: string | null;
  returnFocusRef?: React.RefObject<HTMLElement | null>;
}>): Readonly<{
  offerIfCrisis: (question: string) => boolean;
  flags: (question: string) => boolean;
  offer: () => void;
  dialog: React.ReactElement | null;
}> {
  const [open, setOpen] = React.useState(false);
  // The first check compiles every pattern (close to a second on a laptop, many on a phone). It is done ahead of
  // the press of "Start", in short slices, once the page has loaded and the person is about to write
  // (lib/crisisWarmUp.ts): never while the page is still loading, and not at all where nobody writes.
  // `warm` re-renders the caller once every pattern is compiled, so a question that was already
  // in the field (a /new?topic= link) gets its Start control enabled by `flags`.
  const [warm, setWarm] = React.useState(false);
  const warmUp = React.useRef<CrisisWarmUp | null>(null);
  // A question already on the page (asked of `flags` before any field was touched) is a sign too.
  const questionSeen = React.useRef(false);
  React.useEffect(() => {
    const started = crisisWarmUp(() => setWarm(true));
    warmUp.current = started;
    return () => { warmUp.current = null; started.cancel(); };
  }, []);
  React.useEffect(() => { if (questionSeen.current) warmUp.current?.want(); });

  const offerIfCrisis = (question: string): boolean => {
    if (!detectCrisis(question).crisis) return false;
    setOpen(true);
    return true;
  };

  const dialog = open ? (
    <CrisisSupportDialog
      catalog={catalog}
      locale={locale}
      countryHint={countryHint}
      onBack={() => setOpen(false)}
      returnFocusRef={returnFocusRef}
    />
  ) : null;
  const flags = (question: string): boolean => {
    if (question.trim().length === 0) return false;
    if (!warm && !warmCrisisCheck(() => false)) {
      questionSeen.current = true;
      return false;
    }
    return detectCrisis(question).crisis;
  };

  return { offerIfCrisis, flags, offer: () => setOpen(true), dialog };
}
