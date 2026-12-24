"use client";

import Link from "next/link";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { Facts, Spot, type FactItem } from "@/components/ui/kit";
import type { RunProjection } from "@debateai/contract";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { runFailureMessage } from "@/lib/v3/runFailure";
import { ownWords } from "@/lib/v4/askText";
import type { DigRetry } from "@/lib/v4/digRetry";
import { continueCounts, continuingReason, digFailureMessage, failedQuotaKey, keepsFailingReason, ownFailureSentence, quotaSomeUsed, quotaUntouched, stoppedKeptKey, takenBackKey } from "@/lib/v4/failedRun";
import { partSettledKey } from "@/lib/v4/oneCompany";
import { takenBack } from "@/lib/v4/takenBack";
import type { V4Path } from "@/lib/v4/types";
import { AiNotice } from "@/components/AiNotice";
import { textLangOf } from "@/components/debateTextLang";
import { V4PathDecides, V4PathSettledList } from "./V4EndGame";
import { V4FinishedMailTick } from "./V4FinishedMailTick";
import { branchIsTheirs, pathTitle, TitleText } from "./V4MapTree";

/*
 * Owner review 3 Nov 2026 (wait-f11, map-f30): the page of a debate that did not finish. Its plain reason sentence (one of
 * the fixed sentences, lib/v3/runFailure.ts), what the AIs found before an update stopped it (decision 12), then the way
 * on. The main button is "Ask this again": it opens the ask step with the same question filled in, read back from the
 * server by the debate's id (only the id travels in the address, never the words), and nothing starts by itself. A grey
 * line under it says what is kept and that the paths list is made again like any new question. "Ask a new question" is a
 * small link under it. "Nothing was taken for the failed try." shows only when the server confirms it (lib/v4/failedRun.ts).
 *
 * A dig's own page (the dig did not finish) does not offer "Ask this again" (its question is the site's text for the AIs):
 * it leads back to the map it was dug from, where its panel offers "Try this dig again".
 *
 * The owner's answers of 5 Nov 2026: a dig's own page says its reason about the dig (question 3 A, the same line as its
 * panel), never the question's sentence. Under the reason, one quota line at most (question 20 A): a question says
 * "Nothing was taken for the failed try." when the server confirms nothing was used, and "This debate used some of your
 * quota." when it says some was; a dig says "Nothing was taken from your quota for this." only when nothing was used.
 * The wave-4 browser check (5 Nov): a dig's own page names the dig, not a question: "Your dig" above it and "This dig didn't
 * finish" as its heading (so its tab says it too; a drafted line). It draws no classic-view link: "Open in the classic view"
 * is in the account menu only (question 12 B, the owner's answers of 5 Nov).
 * The owner's third round (5 Nov afternoon): a dig that keeps failing because the AIs were unavailable drops "You can try
 * it again in a while." here too, as in its panel. The page says what the parent map offers (`digRetry`, worked out by the
 * page from the map's digs: the start-step session's wiring): "You can try this dig again from the map." only when the map
 * offers that try; absent, the page is as it was.
 * V4 start step, Task 57g (the owner's 7 Nov answers; agreed with the review session, which owns this screen's words): two optional props.
 * Given `onContinue` (the page gives it only when the run read says `continuable`), a question's page draws the primary button "Continue
 * where it stopped" and "Ask this again" says "Change the question" (the same link, the plain button beside it). The line under the button
 * ("What already ran is kept. Continuing pays only for what has not run yet.") shows only when the server says some quota was used; with
 * none, the screen keeps only "Nothing was taken for the failed try." (never both lines). Without `onContinue` the screen is as before.
 * Owner 7 Nov, question 41 A ("say both ways"; OPEN-OWNER-QUESTIONS-2026-11-04.md, sixth round): with `onContinue`, the grey line under
 * "Change the question" says what each way does (v4.failed.changeQuestionNote, or …NotePicks with the picks kept): changed, it is a new
 * question; left as it is, this debate continues where it stopped. Without `onContinue` the grey line is the one above, as before.
 * Owner 7 Nov, questions 42 A and 43 A (relayed by the review session): with `onContinue`, a question's reason drops its "ask again" ending
 * (lib/v4/failedRun.ts continuingReason; a reason without one keeps the shared sentence), and the three quota lines are the owner's, as built.
 * V4 start step, Task 57m (owner 8 Nov: "We should stop after 2 continues that fail, and say that we're investigating this and a future fix
 * will solve this"; "Yes, same rule" and "Use these drafts"): a question whose read says `keeps_failing` gets no Continue; under its reason
 * (cut of its "ask again" ending, as with Continue: the way on is "Change the question") it says "This keeps failing. We're looking into it,
 * and a future fix will solve it."; "Change the question" is the primary link, with the grey line from before Continue.
 * Task 57n (owner 8 Nov: "Drop it, like digs" and "Yes, same line"): that question's reason promises no other try (AIs unavailable drops
 * "Please try again in a while.", lib/v4/failedRun.ts keepsFailingReason). A dig's own page whose read says `keeps_failing` says its
 * reason in the dig's keeps-failing form, then the panel's line ("…You can still write your report…"), and drops the try-again note.
 * Migration 0257: that line says the team is working on it, that the debate (or dig) then continues from where it stopped by itself, and
 * that what it took is given back if what was found cannot be used again (so no other quota line stands beside it); a question also says "What already ran is kept. Continuing pays only for
 * what has not run yet."; and, given the page's `runId`, both offer the one tick "Email me when it has finished" (V4FinishedMailTick).
 * Migration 0261: once the team ended it (the read's `ended`; it can never go on), the owner's own sentence stands alone under the title, in
 * place of the reason and the team line: it cannot continue because of a problem on our side, we are working on it, and nothing was taken
 * from the quota (a dig's adds that the report can still be written). No tick, no line about what continuing pays, and no quota line (the
 * sentence says it); a question's way on is "Ask this again" again, as on a plain failed page.
 * Given `deleteDebate`, every question that stopped or was taken back can be deleted here, whether it may go on or not; a dig belongs to its debate.
 */

/**
 * The end game (design 2026-12-22): the answer could not be written, but the paths were argued. They stay readable under the way on:
 * each with what it decides, what it settled, its answer and its trust word.
 */
function V4FailedPaths(props: Readonly<{ paths: readonly V4Path[]; catalog: MessageCatalog }>) {
  const { catalog } = props;
  const id = useId();
  return (
    <section className="stack g12 m4FailedPaths" data-failed-paths="" aria-labelledby={id}>
      <h2 className="h-sec" id={id}>{t(catalog, "v4.paths.yourPaths")}</h2>
      <ul className="stack g12">
        {props.paths.map((path) => {
          const branch = path.branch;
          const decides = branch?.decides;
          const lang = decides?.lang;
          const line = path.line.trim();
          return (
            <li key={path.id} className="card tight stack g8">
              <TitleText className="q" title={pathTitle(path, catalog)} catalog={catalog} lang={lang} />
              {branch === undefined || decides === undefined ? null
                : <V4PathDecides decides={decides} theirs={branchIsTheirs(branch)} catalog={catalog} />}
              {decides === undefined || decides.settled.length === 0 ? null : (
                <div className="sm stack g4 m4PathSettled">
                  <p className="b">{t(catalog, partSettledKey(path))}</p>
                  <V4PathSettledList decides={decides} />
                </div>
              )}
              {branch?.state === "FAILED" ? <p className="sm t2">{t(catalog, "v4.paths.failed")}</p>
                : line.length > 0 && line !== branch?.title ? <p className="sm t2" data-ai-generated="true" {...textLangOf(lang)}>{line}</p> : null}
              {path.trust === undefined || path.trust === null ? null
                : <p className="sm t2">{t(catalog, "v4.paths.trustWord", { word: t(catalog, `v4.trust.${path.trust}`) })}</p>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function V4FailedScreen({
  run, runId, askAgainHref, askHref, dig, takenBackHere, picksKept = false, digRetry, onContinue, continueNote, deleteDebate, paths, catalog, homeCatalog
}: Readonly<{
  run: RunProjection;
  /** This debate's or dig's own id: where it keeps failing, the page offers "Email me when it has finished" for it. Absent: no tick. */
  runId?: string;
  /**
   * The ask step, filled from this debate (lib/v4/failedRun.ts askAgainHref). Task 75d: its words and its reading level are read
   * back from the server there, so the address names only the debate.
   */
  askAgainHref: string;
  /** The empty ask step. */
  askHref: string;
  /** This debate is a dig: the map it was dug from (null: not known), else null for a first debate. */
  dig: Readonly<{ backHref: string | null }> | null;
  /** Its person took it back on this page just now, and whether its question is kept (the server's answer); absent: not on this visit. */
  takenBackHere?: Readonly<{ questionKept: boolean }>;
  /**
   * The person's picks come back with the question (the start-step's paths ticked again, and the place, time and purpose
   * once the server sends them back): the grey line then says the picks are kept too. Until then it says the question is.
   */
  picksKept?: boolean;
  /**
   * A dig only: what the parent map's panel offers for this dig (lib/v4/digRetry.ts DigRetry's kind). "OFFER": the map
   * offers "Try this dig again", so the page says so. "KEEPS_FAILING": the same dig failed again, so the page promises no
   * try (no note, and an AIs-unavailable reason without "You can try it again in a while."). "RETRIED" or "NONE": a later
   * try already runs, or the map cannot offer one, so no note. Absent: not known, the page as it was (the note shows).
   * Ignored for a first question.
   */
  digRetry?: DigRetry["kind"];
  /**
   * "Continue where it stopped", pressed (the page's Undo window comes first, then POST /v1/runs/{id}/continue). Absent:
   * no button, no line, and "Ask this again" as before. Ignored for a dig.
   */
  onContinue?: () => void;
  /** Task 57g: what a press of it shows right under the button (the shared Undo note, then its outcome). Only with `onContinue`. */
  continueNote?: ReactNode;
  /** "Delete this debate" (the page's V4DeletePrivate), under a question's ways on. Never for a dig. */
  deleteDebate?: ReactNode;
  /** The debate's paths, when only the writing of its answer failed (lib/v4/mapModel.ts v4FailedWritingPaths). Absent or null: none. */
  paths?: readonly V4Path[] | null;
  catalog: MessageCatalog;
  homeCatalog: MessageCatalog;
}>) {
  if (takenBack(run.terminal_reason)) {
    return <TakenBack run={run} askAgainHref={askAgainHref} askHref={askHref} dig={dig} here={takenBackHere ?? null} deleteDebate={deleteDebate} catalog={catalog} />;
  }
  const continuing = onContinue !== undefined;
  // Task 57m: a question whose two continues failed again (the read's `keeps_failing`): no Continue, its own line, "Change the question".
  const questionKeepsFailing = dig === null && !continuing && run.keeps_failing === true;
  // Task 57n (owner 8 Nov, "Yes, same line"): a dig's own page whose read says `keeps_failing` says the panel's line and offers no try.
  const digKeepsFailing = dig !== null && run.keeps_failing === true;
  // 0261: the team ended it: the owner's sentence in place of the team line, and nothing more is promised.
  const questionEnded = dig === null && !continuing && run.ended === true;
  const digEnded = dig !== null && run.ended === true;
  const keepsFailing = digRetry === "KEEPS_FAILING" || digKeepsFailing || digEnded;
  const mapOffersTry = !digKeepsFailing && !digEnded && (digRetry === undefined || digRetry === "OFFER");
  // Stopped partway and still to be continued (a dig: from its map): what was found is kept, in place of "used some of your quota".
  const canGoOn = dig === null ? continuing : run.continuable === true && dig.backHref !== null && mapOffersTry;
  // The team's line promises back what was taken; where the server says that nothing was, that is said instead of the promise.
  const untouched = quotaUntouched(run);
  const quotaKey = (questionKeepsFailing || digKeepsFailing) && !untouched ? null
    : stoppedKeptKey(run.terminal_reason, quotaSomeUsed(run), canGoOn, dig !== null) ?? failedQuotaKey(run, dig !== null);
  const foundId = useId();
  // A debate stopped at its first pickup because only one company's AIs could be reached: its own sentence, whatever else the read says.
  const ownSentence = dig === null ? ownFailureSentence(run.terminal_reason, catalog) : null;
  const reason = dig !== null
    ? digFailureMessage(run.terminal_reason, catalog, keepsFailing, dig.backHref !== null)
    : ownSentence ?? (questionKeepsFailing || questionEnded
      ? keepsFailingReason(run.terminal_reason, catalog)
      : continuing ? continuingReason(run.terminal_reason, catalog) : null)
      ?? runFailureMessage(run.terminal_reason, homeCatalog);
  const countsThen = continueCounts(run.terminal_reason, canGoOn, catalog);
  // MapFailed: what the person keeps and what was used, as short facts (k.facts) under the reason, the way on under them.
  const facts: FactItem[] = [];
  if (quotaKey !== null && !questionEnded && !digEnded) facts.push({ key: "quota", icon: "tick", text: t(catalog, quotaKey) });
  if (dig === null) {
    // 0257: a question that waits for our team says what already ran is kept and what continuing pays, always.
    if ((continuing && quotaSomeUsed(run)) || questionKeepsFailing) {
      facts.push({ key: "continue", icon: "refresh", text: <span className="m4DebFailedNote">{t(catalog, "v4.failed.continueLine")}</span> });
    }
    facts.push({
      key: "again",
      icon: "refresh",
      text: (
        <span className="m4DebFailedNote">
          {t(catalog, continuing
            ? (picksKept ? "v4.failed.changeQuestionNotePicks" : "v4.failed.changeQuestionNote")
            : (picksKept ? "v4.debate.askAgainNote" : "v4.debate.askAgainNoteQuestion"))}
        </span>
      )
    });
  } else if (dig.backHref !== null && mapOffersTry) {
    facts.push({ key: "back", icon: "refresh", text: <span className="m4DebFailedNote">{t(catalog, "v4.debate.digFailedBackNote")}</span> });
  }
  const askNewIsMain = dig !== null && dig.backHref === null;
  return (
    // The wrapper adds no box (the page's one-thing column lays the two parts out); it keeps the failed page's hook around both.
    <div className="mp-sFailed m4DebFailed">
      <div className="stack g8 mp-sFailedQ">
        <p className="sm mut m4Eyebrow">{t(catalog, dig === null ? "v4.debate.yourQuestion" : "v4.seed.yourDig")}</p>
        <p className="q m4Serif m4DebStatusQuestion">{ownWords(run.question_line)}</p>
      </div>
      <section className="says panel lg lit crest m4Card m4DebStatus">
        <Spot icon="warn" kind="bad" />
        <div className="saysT">
          <h1 className="h-page m4DebStatusTitle">{t(catalog, dig === null ? "v4.debate.failedTitle" : "v4.debate.digFailedTitle")}</h1>
          {questionEnded || digEnded ? null : <p className="t2">{countsThen === null ? reason : `${reason} ${countsThen}`}</p>}
          {questionKeepsFailing ? <p className="t2">{t(catalog, untouched ? "v4.failed.keepsFailingUntouched" : "v4.failed.keepsFailing")}</p> : null}
          {digKeepsFailing ? <p className="t2">{t(catalog, untouched ? "v4.digFailed.keepsFailingUntouched" : "v4.digFailed.keepsFailingContinues")}</p> : null}
          {questionEnded ? <p className="t2" data-run-ended="">{t(catalog, "v4.failed.ended")}</p> : null}
          {digEnded ? <p className="t2" data-run-ended="">{t(catalog, "v4.digFailed.ended")}</p> : null}
          {(questionKeepsFailing || digKeepsFailing) && runId !== undefined
            ? <V4FinishedMailTick runId={runId} initial={run.finished_mail === true} catalog={catalog} /> : null}
          {facts.length === 0 ? null : <Facts items={facts} />}
          {/* Decision 12: what the AIs found before an update stopped this debate stays readable here. */}
          {run.found === undefined || run.found.length === 0 ? null : (
            <section className="stack g12 mp-sFound" aria-labelledby={foundId}>
              <h2 className="h-sec" id={foundId}>{t(catalog, "v4.debate.foundTitle")}</h2>
              <ul className="stack g12">
                {run.found.map((page) => (
                  <li key={page.url} className="stack g4">
                    <a className="link m4Link" href={page.url} rel="noopener noreferrer" target="_blank">{page.title}</a>
                    {page.note === null ? null : <p className="sm t2" data-ai-generated="true">{page.note}</p>}
                    {page.quotes.map((quote) => <blockquote key={quote} className="sm t2 mp-sQuote">{quote}</blockquote>)}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {/* The way on, and (Task 57g) the press's Undo note and its outcome right under it, in one part: when the note and
              the button go, focus is held here, right before "Ask this again". */}
          <div className="stack g12 mp-sAgain m4DebFailedAgain">
            <div className="saysA">
              {dig === null ? (
                <>
                  {continuing ? (
                    <button type="button" className="btn cta m4Btn m4BtnPrimary m4DebFailedContinue" onClick={onContinue}>{t(catalog, "v4.failed.continue")}</button>
                  ) : null}
                  <Link className={continuing ? "btn out m4Btn" : "btn cta m4Btn m4BtnPrimary"} href={askAgainHref}>
                    {t(catalog, continuing || questionKeepsFailing ? "v4.failed.changeQuestion" : "v4.debate.askAgain")}
                  </Link>
                </>
              ) : dig.backHref !== null ? (
                <Link className="btn m4Btn m4BtnPrimary" href={dig.backHref}>{t(catalog, "v4.report.backToMap")}</Link>
              ) : null}
              <span className="m4DebStatusActions m4DebFailedLinks">
                <Link className={askNewIsMain ? "btn cta m4Btn m4BtnPrimary" : "link sm m4Link m4DebFailedNew"} href={askHref}>
                  {t(catalog, "v4.debate.askNew")}
                </Link>
              </span>
            </div>
            {continuing ? continueNote : null}
            {dig === null && deleteDebate !== undefined ? deleteDebate : null}
          </div>
        </div>
      </section>
      {paths === undefined || paths === null || paths.length === 0 ? null : (
        <>
          {/* The AIs wrote what follows: the site's AI line stands over it, as on the debate's page. */}
          <AiNotice catalog={homeCatalog} />
          <V4FailedPaths paths={paths} catalog={catalog} />
        </>
      )}
    </div>
  );
}

/**
 * A debate or a dig its person took back while it waited: their own act, so no failure, no reason and no line about the quota. A question
 * that is kept waits under "Not started yet" on the ask page; "Ask this again" would read it a second time, so it is not offered then.
 * The debate still holds a copy of its own of the question, the answers and the paths, so it can be deleted here; the kept question stays.
 */
function TakenBack({ run, askAgainHref, askHref, dig, here, deleteDebate, catalog }: Readonly<{
  run: RunProjection; askAgainHref: string; askHref: string; dig: Readonly<{ backHref: string | null }> | null;
  here: Readonly<{ questionKept: boolean }> | null; deleteDebate: ReactNode; catalog: MessageCatalog;
}>) {
  const title = useRef<HTMLHeadingElement | null>(null);
  const pressedHere = here !== null;
  // The pressed Cancel went with the waiting card: what became of it takes the focus, so it is read out and Tab goes on from here.
  useEffect(() => {
    if (pressedHere) title.current?.focus();
  }, [pressedHere]);
  return (
    <div className="mp-sFailed m4DebFailed" data-taken-back="">
      <div className="stack g8 mp-sFailedQ">
        <p className="sm mut m4Eyebrow">{t(catalog, dig === null ? "v4.debate.yourQuestion" : "v4.seed.yourDig")}</p>
        <p className="q m4Serif m4DebStatusQuestion">{ownWords(run.question_line)}</p>
      </div>
      <section className="says panel lg m4Card m4DebStatus">
        <Spot icon="info" kind="tell" />
        <div className="saysT">
          <h1 ref={title} tabIndex={-1} className="h-page m4DebStatusTitle">{t(catalog, takenBackKey(dig !== null, here?.questionKept === true))}</h1>
          <div className="saysA">
            {dig !== null && dig.backHref !== null
              ? <Link className="btn m4Btn m4BtnPrimary" href={dig.backHref}>{t(catalog, "v4.report.backToMap")}</Link> : null}
            {dig === null && here?.questionKept !== true
              ? <Link className="btn out m4Btn" href={askAgainHref}>{t(catalog, "v4.debate.askAgain")}</Link> : null}
            <Link className="link sm m4Link m4DebFailedNew" href={askHref}>{t(catalog, "v4.debate.askNew")}</Link>
          </div>
          {dig === null ? deleteDebate : null}
        </div>
      </section>
    </div>
  );
}
