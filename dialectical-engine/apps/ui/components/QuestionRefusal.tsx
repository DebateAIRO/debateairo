"use client";

import * as React from "react";
import { ContractHttpError, type QuestionNotStarted } from "@debateai/contract";
import { useModalSurface } from "@/components/consent/modalSemantics";
import { useHideOutside } from "@/components/dialogSurface";
import { CrisisSupportDialog, HelpFind } from "@/components/CrisisSupport";
import { HarmHelpLine } from "@/components/HarmHelpLine";
import { Tile, type IconName, type TileKind } from "@/components/ui/kit";
import { resolveCrisisCountry } from "@/lib/crisisLines";
import { t, type MessageCatalog } from "@/lib/i18n/translate";

/** V, 2026-10-28: a refusal carries its subject, its screen and whether to show the emergency number; nothing is kept. */
export type RefusalScreen = QuestionNotStarted | "UNAVAILABLE";

/** The question check's answer a failed ask carries: its subject's screen, "UNAVAILABLE" (503), or null when it is not the check's. */
export function questionRefusalOf(failure: unknown): RefusalScreen | null {
  if (!(failure instanceof ContractHttpError)) return null;
  if (failure.status === 422 && failure.questionNotStarted !== null) return failure.questionNotStarted;
  return failure.serverCode === "QUESTION_CHECK_UNAVAILABLE" ? "UNAVAILABLE" : null;
}

export function useQuestionRefusal({ catalog, locale, countryHint = null, backLabel, returnFocusRef, linesFor }: Readonly<{
  catalog: MessageCatalog;
  locale: string;
  countryHint?: string | null;
  /**
   * V4 start step, Task 76 (ask-f7): the way back's words when the screen opens before the question's page step is done
   * (V4's step 2: "Edit my question"); absent, today's label for every other caller.
   */
  backLabel?: string;
  /**
   * Where focus goes when the screen (or its help-numbers screen) closes and the control that opened it can no longer
   * hold focus: Start was disabled while the ask ran, so the browser had dropped focus to the page. Callers pass their
   * question field, as for `useCrisisSupport` (keyboard audit 2026-11-12).
   */
  returnFocusRef?: React.RefObject<HTMLElement | null>;
  /**
   * A refusal's own lines, said first (what was found, then what to do), for a subject whose reason is not the Terms rule alone
   * (personal details of a private person in a question that will be public); null or absent: the screen is as before.
   */
  linesFor?: (refusal: QuestionNotStarted) => readonly string[] | null;
}>): Readonly<{ offer(failure: unknown, about?: React.ReactNode): boolean; dialog: React.ReactNode }> {
  const [screen, setScreen] = React.useState<RefusalScreen | null>(null);
  const [about, setAbout] = React.useState<React.ReactNode>(null);
  const [helpOpen, setHelpOpen] = React.useState(false);
  // V4 screen review (dig-f9, 3 Nov): `about` names what the screen is about when it opens a while after the press that
  // led to it (a V4 dig is sent only once its Undo window is over). Absent: the screen is as before.
  const offer = (failure: unknown, aboutLine?: React.ReactNode): boolean => {
    const refusal = questionRefusalOf(failure);
    if (refusal === null) return false;
    setHelpOpen(false);
    setAbout(aboutLine ?? null);
    setScreen(refusal);
    return true;
  };
  const dialog = helpOpen ? <CrisisSupportDialog catalog={catalog} locale={locale} countryHint={countryHint} onBack={() => setHelpOpen(false)} returnFocusRef={returnFocusRef} />
    : screen !== null ? <QuestionRefusalDialog
      catalog={catalog} locale={locale} countryHint={countryHint} screen={screen} about={about} backLabel={backLabel}
      lines={screen === "UNAVAILABLE" ? null : linesFor?.(screen) ?? null}
      onBack={() => setScreen(null)} onHelpNumbers={() => { setScreen(null); setHelpOpen(true); }} returnFocusRef={returnFocusRef}
    /> : null;
  return { offer, dialog };
}

// The complaint route is the Terms paragraph headed **Complaining about a decision.**
const COMPLAINT_ADDRESS = "office@dezbatere.ro";

function browserLanguages(): readonly string[] {
  if (typeof navigator === "undefined") return [];
  return navigator.languages?.length ? navigator.languages : [navigator.language].filter(Boolean);
}

function QuestionRefusalDialog({ catalog, locale, countryHint, screen, about = null, backLabel, onBack, onHelpNumbers, returnFocusRef, lines = null }: Readonly<{
  catalog: MessageCatalog;
  locale: string;
  countryHint: string | null;
  screen: RefusalScreen;
  /** What the screen is about, said first (null: nothing, as before). */
  about?: React.ReactNode;
  /** The way back's words (absent: today's "Back to my question"). */
  backLabel?: string | undefined;
  onBack: () => void;
  onHelpNumbers: () => void;
  /** Where focus goes on close when the opener can no longer hold it (see the hook above). */
  returnFocusRef?: React.RefObject<HTMLElement | null> | undefined;
  /** The refusal's own lines, said first: what was found (a fact we tell), then what the person can do. Null: none. */
  lines?: readonly string[] | null;
}>): React.ReactElement {
  const dialogRef = React.useRef<HTMLElement | null>(null);
  const titleRef = React.useRef<HTMLElement | null>(null);
  useHideOutside(dialogRef);
  useModalSurface(true, { containerRef: dialogRef, initialFocusRef: titleRef, onClose: onBack, returnFocusRef });
  const unavailable = screen === "UNAVAILABLE";
  const title = t(catalog, unavailable ? "home.questionRefusal.unavailableTitle" : "home.questionRefusal.title");
  const complain = t(catalog, "home.questionRefusal.complain", { months: t(catalog, "home.questionRefusal.months") });
  const [beforeAddress, afterAddress] = complain.split("{address}", 2);
  const refusal = unavailable ? null : screen;
  const country = refusal?.emergencyNumber === true
    ? resolveCrisisCountry({ hint: countryHint, browserLanguages: browserLanguages(), locale }) : null;
  // The design's QuestionRefused and QuestionCheckDown (25-gates): red says it was refused or failed; the reasons are facts
  // we tell (blue), the one thing the person may do about it is orange; the help numbers are a link with its mark.
  const fact = (part: string, icon: IconName, text: React.ReactNode, kind: TileKind = "tell"): React.ReactElement => (
    <li className="fact" data-part={part}><Tile icon={icon} kind={kind} size="sm" /><div><p>{text}</p></div></li>
  );
  return <div className="scrim gt-scrim rise gt-in">
    <div className={unavailable ? "dlg gt-dlg crest lit" : "dlg gt-dlg gt-w crest lit"} role="dialog" aria-modal="true"
      aria-labelledby={about !== null ? "question-refusal-about question-refusal-title" : "question-refusal-title"} data-dialog="question-refusal"
      ref={(node) => { dialogRef.current = node; }}>
      <div className="gt-head" data-part="head">
        <Tile icon={unavailable ? "warn" : "shield"} kind="bad" size="lg" />
        <div className="stack g4">
          {about !== null ? <p id="question-refusal-about" className="sm mut" data-part="about">{about}</p> : null}
          <h2 id="question-refusal-title" className="h-sec" tabIndex={-1}
            ref={(node) => { titleRef.current = node; }}>{title}</h2>
        </div>
      </div>
      <p className="t2" data-part="not-started">{t(catalog, "home.questionRefusal.notStarted")}</p>
      <ul className="facts">
        {(lines ?? []).map((line, at, all) => <React.Fragment key={at}>{fact(at === all.length - 1 && all.length > 1 ? "what-to-do" : "found",
          at === all.length - 1 && all.length > 1 ? "user" : "eye", line, at === all.length - 1 && all.length > 1 ? "ask" : "tell")}</React.Fragment>)}
        {unavailable ? fact("try-again", "clock", t(catalog, "home.questionRefusal.unavailable"))
          : fact("automatic", "gear", t(catalog, "home.questionRefusal.automatic"))}
        {refusal !== null ? fact("rule", "doc", t(catalog, "home.questionRefusal.rule")) : null}
        {refusal !== null ? fact("complain", "mail",
          <>{beforeAddress}<a className="link" href={`mailto:${COMPLAINT_ADDRESS}`}>{COMPLAINT_ADDRESS}</a>{afterAddress}</>, "ask") : null}
      </ul>
      {refusal?.emergencyNumber === true ? <HarmHelpLine catalog={catalog} locale={locale} country={country} /> : null}
      {(unavailable || refusal?.screen === "SENSITIVE") ? (
        <HelpFind icon="phone">
          <a className="link" data-part="help-numbers" href="#"
            onClick={(event) => { event.preventDefault(); onHelpNumbers(); }}>
            {t(catalog, "home.questionRefusal.helpNumbers")}
          </a>
        </HelpFind>
      ) : null}
      <div className="gt-acts">
        <button className="btn" type="button" data-part="back" onClick={onBack}>
          {backLabel ?? t(catalog, "home.questionRefusal.back")}
        </button>
      </div>
    </div>
  </div>;
}
