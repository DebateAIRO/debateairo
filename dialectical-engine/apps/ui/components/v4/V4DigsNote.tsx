"use client";

import type { ReactNode } from "react";
import { t, tPlural, type MessageCatalog } from "@/lib/i18n/translate";
import { digTargetQuestions } from "@/lib/v4/askText";
import { clock24 } from "@/lib/v4/clock";
import { dismissDig, holdDig, markDigFocused, startDigWithOneCompany, undoDig, type DigUndoEntry } from "@/lib/v4/digUndo";
import { severalOutcome, severalPercent, severalPhase, type CardTaken, type SeveralOutcome } from "@/lib/v4/severalDigs";
import { DigFirstQuestion, digNoteLabel, shortDigWords } from "./V4DigUndo";
import { unDot, V4MapUndoNote } from "./V4MapUndoNote";
import { V4OneCompanyNotice } from "./V4OneCompanyNotice";

/*
 * The one note of several digs of one press (lib/v4/digUndo.ts addDigs): one Undo for all of them while they wait, then what became of
 * each: how many started, and, for each that did not, its card and its real reason. It says nothing until every one has its answer.
 */

/** Which cards a sentence is about, each by its own words, marked as AI text; bold in the note's own ink. */
function Cards({ entries }: Readonly<{ entries: readonly DigUndoEntry[] }>) {
  return <>{entries.map((entry, at) => <b key={entry.id}>{at === 0 ? null : ", "}<DigFirstQuestion target={entry.dig.target} /></b>)}</>;
}

/** The same read out, closed as a sentence of its own. */
function plainCards(entries: readonly DigUndoEntry[]): string {
  const words = entries.map((entry) => shortDigWords(entry.dig.target)).join(", ");
  return /[.!?…]$/u.test(words) ? words : `${words}.`;
}

/** Stands in for the card's words while the sentence around them is read from the catalogue (they are AI text). */
const CARD_MARK = "\u0000card\u0000";

/** The sentence for a card another dig had taken; `card`: its words, or the mark they are put in at. */
function takenLine(outcome: SeveralOutcome, how: CardTaken, card: string, catalog: MessageCatalog, locale: string): string {
  return tPlural(catalog, how === "DUG" ? "v4.cards.dug" : "v4.cards.digging", outcome.started.length, locale, { total: outcome.total, card });
}

/** "Started 14:31. You can leave this page.", when no sentence about a taken card already says how many started. */
function startedLine(outcome: SeveralOutcome, catalog: MessageCatalog, locale: string): string | null {
  const first = outcome.started[0]?.result;
  if (first?.kind !== "STARTED" || outcome.taken.length > 0) return null;
  return unDot(t(catalog, "v4.dig.started", { time: clock24(first.startedAt, locale) ?? "" }));
}

export function V4DigsNote({ entries, folded, returnFocus, catalog, locale }: Readonly<{
  entries: readonly DigUndoEntry[]; folded: boolean; returnFocus?: () => HTMLElement | null; catalog: MessageCatalog; locale: string;
}>) {
  const first = entries[0]!;
  const phase = severalPhase(entries);
  const outcome = severalOutcome(entries);
  const started = startedLine(outcome, catalog, locale);
  const focusBack = (): void => {
    if ((document.activeElement?.closest(".m4Undo") ?? null) !== null) returnFocus?.()?.focus();
  };
  const lines: ReactNode = (
    <span className="stack g8" data-several-outcome="">
      {started === null ? null : <span data-several-started="">{started}</span>}
      {outcome.taken.map(({ entry, how }) => {
        const [before = "", after = ""] = takenLine(outcome, how, CARD_MARK, catalog, locale).split(CARD_MARK);
        return <span key={entry.id} data-several-taken={how}>{before}<DigFirstQuestion target={entry.dig.target} />{after}</span>;
      })}
      {outcome.refused.map((group) => (
        <span key={group.entries[0]!.id} data-several-refused="">{outcome.named ? <><Cards entries={group.entries} /><br /></> : null}{group.message}</span>
      ))}
      {outcome.held.map(({ entry }) => (
        <span key={entry.id} data-several-held="">
          {outcome.named ? <Cards entries={[entry]} /> : null}
          <V4OneCompanyNotice kind="dig" onStart={() => { focusBack(); startDigWithOneCompany(entry.id); }}
            onLater={() => { focusBack(); dismissDig(entry.id); }} catalog={catalog} />
        </span>
      ))}
    </span>
  );
  const said = [
    ...(started === null ? [] : [started]),
    ...outcome.taken.map(({ entry, how }) => takenLine(outcome, how, shortDigWords(entry.dig.target), catalog, locale)),
    ...outcome.refused.map((group) => `${outcome.named ? `${plainCards(group.entries)} ` : ""}${group.message}`),
    ...outcome.held.map(({ entry }) => `${outcome.named ? `${plainCards([entry])} ` : ""}${t(catalog, "v4.oneCompany.ask.title")}. ${t(catalog, "v4.oneCompany.dig.body")}`)
  ].join(" ");
  const label = digNoteLabel(first, catalog, locale, { more: entries.reduce((sum, entry) => sum + digTargetQuestions(entry.dig.target).length, 0) - 1, percent: severalPercent(entries) });
  return (
    <V4MapUndoNote
      state={phase === "COUNTING" ? "counting" : phase === "SENDING" ? "sending" : phase === "CANCELLED" ? "cancelled" : "done"}
      label={label}
      sendsAt={first.dig.sendsAt}
      onUndo={() => void undoDig(first.id)}
      undoLabel={t(catalog, "v4.dig.undo")}
      stillLine={t(catalog, "v4.undo.still")}
      announce={`${t(catalog, "v4.dig.digging", { question: shortDigWords(first.dig.target) })} ${tPlural(catalog, "v4.dig.andMore", entries.length - 1, locale)}. ${t(catalog, "v4.undo.still")}`}
      sendingLine={t(catalog, "v4.ask.starting")}
      confirmedLine={t(catalog, "v4.makePublic.cancelled")}
      doneLine={lines}
      doneAnnounce={said}
      onClose={() => {
        focusBack();
        for (const entry of entries) dismissDig(entry.id);
      }}
      closeLabel={t(catalog, "v4.dig.close")}
      takeFocus={!entries.some((entry) => entry.focused)}
      onFocusTaken={() => { for (const entry of entries) markDigFocused(entry.id); }}
      onHold={(held) => { for (const entry of entries) holdDig(entry.id, held); }}
      {...(returnFocus === undefined ? {} : { returnFocus })}
      // Folded, a note that says which digs did not start would hide it, and its buttons would still be in the tab order.
      folded={phase === "DONE" && outcome.started.length < entries.length ? false : folded}
    />
  );
}
