"use client";

import * as React from "react";
import { ContractHttpError, CRISIS_SUPPORT_OFFERED } from "@debateai/contract";
import { CrisisSupportDialog } from "@/components/CrisisHelp";
import { QuestionCheckDownDialog } from "@/components/QuestionRefusal";
import type { CrisisAnswer } from "@/lib/crisisAnswer";
import { crisisCheckNow, fetchCrisisCheckAfterLoad, loadCrisisCheck, type CrisisCheck } from "@/lib/crisisCheck";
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
 * The check's script is fetched after the page (phone loading, 7 Dec 2026; lib/crisisCheck.ts), so a press can come
 * before it. The rule above does not bend to that: `offerIfCrisis` answers once the check has read the words, never
 * before. Its answer is a `CrisisAnswer` (lib/crisisAnswer.ts):
 *   - a plain `true` or `false`, within the press, when the script is here. That is every press but the rare early one,
 *     and it is exactly what a press did before the script was fetched late: what a caller does next still happens
 *     within the same press (its "one press at a time" marks are set before a second press can arrive);
 *   - a promise of it when the script is still on its way. The press waits, and nothing else is shown or sent
 *     meanwhile; a second press while it waits does nothing more (it answers `true`, the answer every caller starts
 *     nothing on). A script that cannot be fetched stops the press the same way and opens the "We couldn't check your
 *     question" screen (the question check's own, QuestionRefusal.tsx), from which the help numbers are one press
 *     away; the next press fetches again.
 * A caller reads it as `answer === true || (answer !== false && await answer)`: it waits only when there is a wait.
 *
 * `readsAsCrisisNow(question)` is for a press that must be answered within the press itself (a link that is about to
 * leave the page): the check's answer if its script is here, `null` if it is not, and it never waits.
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
  offerIfCrisis: (question: string) => CrisisAnswer;
  flags: (question: string) => boolean;
  readsAsCrisisNow: (question: string) => boolean | null;
  offer: () => void;
  dialog: React.ReactElement | null;
}> {
  const [open, setOpen] = React.useState(false);
  // The check could not be made: its script could not be fetched. Said on the question check's "not available" screen.
  const [down, setDown] = React.useState(false);
  // A press is waiting for the script.
  const waiting = React.useRef(false);
  React.useEffect(() => fetchCrisisCheckAfterLoad(), []);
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

  const answerWith = (check: CrisisCheck, question: string): boolean => {
    if (!check.readsAsCrisis(question)) return false;
    setDown(false);
    setOpen(true);
    return true;
  };
  const offerIfCrisis = (question: string): CrisisAnswer => {
    const check = crisisCheckNow();
    // The script is here: the answer is given within the press.
    if (check !== null) return answerWith(check, question);
    // One press waits at a time: another made meanwhile starts nothing and fetches nothing.
    if (waiting.current) return true;
    waiting.current = true;
    return loadCrisisCheck().then((arrived) => answerWith(arrived, question), () => {
      // Nothing is started past a check that could not be made.
      setOpen(false);
      setDown(true);
      return true;
    }).finally(() => { waiting.current = false; });
  };

  const dialog = open ? (
    <CrisisSupportDialog
      catalog={catalog}
      locale={locale}
      countryHint={countryHint}
      onBack={() => setOpen(false)}
      returnFocusRef={returnFocusRef}
    />
  ) : down ? (
    <QuestionCheckDownDialog
      catalog={catalog}
      locale={locale}
      countryHint={countryHint}
      onBack={() => setDown(false)}
      onHelpNumbers={() => { setDown(false); setOpen(true); }}
      returnFocusRef={returnFocusRef}
    />
  ) : null;
  const flags = (question: string): boolean => {
    if (question.trim().length === 0) return false;
    const check = crisisCheckNow();
    if (check === null || (!warm && !check.warm(() => false))) {
      questionSeen.current = true;
      return false;
    }
    return check.readsAsCrisis(question);
  };
  const readsAsCrisisNow = (question: string): boolean | null => crisisCheckNow()?.readsAsCrisis(question) ?? null;

  return { offerIfCrisis, flags, readsAsCrisisNow, offer: () => { setDown(false); setOpen(true); }, dialog };
}
