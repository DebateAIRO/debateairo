"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { t, tPlural, type MessageCatalog } from "@/lib/i18n/translate";
import { digTargetQuestions } from "@/lib/v4/askText";
import { aisWaitKey } from "@/lib/v4/aisWait";
import { clock24 } from "@/lib/v4/clock";
import { dismissDig, holdDig, markDigFocused, sendHeldDig, undoDig, type DigUndoEntry } from "@/lib/v4/digUndo";
import { severalOutcome, severalPercent, severalPhase, type CardTaken, type SeveralOutcome } from "@/lib/v4/severalDigs";
import { DigFirstQuestion, digNoteLabel, shortDigWords, shorten } from "./V4DigUndo";
import { unDot, V4MapUndoNote } from "./V4MapUndoNote";
import { V4OneCompanyNotice } from "./V4OneCompanyNotice";

/*
 * The one note of several digs of one press (lib/v4/digUndo.ts addDigs): one Undo for all of them while they wait, then what became of
 * each: how many started, and, for each that did not, its card and its real reason. It says nothing until every one has its answer.
 */

/** Which cards a sentence is about, each by its own words on a line of its own, marked as AI text; bold in the note's own ink. */
function Cards({ entries }: Readonly<{ entries: readonly DigUndoEntry[] }>) {
  return <span className="stack g4">{entries.map((entry) => <b key={entry.id}><DigFirstQuestion target={entry.dig.target} /></b>)}</span>;
}

/** The same read out, each closed as a sentence of its own. */
function plainCards(entries: readonly DigUndoEntry[]): string {
  return entries.map((entry) => shortDigWords(entry.dig.target)).map((words) => (/[.!?…]$/u.test(words) ? words : `${words}.`)).join(" ");
}

/** Stands in for the card's words while the sentence around them is read from the catalogue (they are AI text). */
const CARD_MARK = "\u0000card\u0000";

/** The words of the card another dig had taken: of several linked ones, the very one. */
function takenWords(entry: DigUndoEntry): string {
  const card = entry.result?.kind === "REFUSED" ? entry.result.takenCard : undefined;
  return card === undefined ? shortDigWords(entry.dig.target) : shorten(card.words);
}
const TakenCard = ({ entry }: Readonly<{ entry: DigUndoEntry }>) => entry.result?.kind === "REFUSED" && entry.result.takenCard !== undefined
  ? <span data-ai-generated="true">{takenWords(entry)}</span> : <DigFirstQuestion target={entry.dig.target} />;

/** The sentence for a card another dig had taken; `card`: its words, or the mark they are put in at. */
function takenLine(outcome: SeveralOutcome, how: CardTaken, card: string, catalog: MessageCatalog, locale: string): string {
  return tPlural(catalog, how === "DUG" ? "v4.cards.dug" : "v4.cards.digging", outcome.started.length, locale, { total: outcome.total, card });
}

/**
 * The note's first line: "Started 14:31. You can leave this page." once all of them started, else how many of them did. Null when a
 * sentence about a taken card already says how many, and when none started and each is held or waits for its AIs: that alone is said.
 */
function startedLine(outcome: SeveralOutcome, catalog: MessageCatalog, locale: string): string | null {
  if (outcome.taken.length > 0 || outcome.held.length + outcome.waits.reduce((sum, group) => sum + group.entries.length, 0) === outcome.total) return null;
  const first = outcome.started[0]?.result;
  if (outcome.started.length < outcome.total || first?.kind !== "STARTED") {
    return tPlural(catalog, "v4.cards.started", outcome.started.length, locale, { total: outcome.total });
  }
  return unDot(t(catalog, "v4.dig.started", { time: clock24(first.startedAt, locale) ?? "" }));
}

/**
 * What became of the digs, in a part that scrolls inside the note where the note has reached its greatest height (.mp-sPress), so Close
 * stays in view. The keyboard can stand on it while there is something to scroll to.
 */
function Outcome({ children }: Readonly<{ children: ReactNode }>) {
  const id = useId();
  const part = useRef<HTMLSpanElement>(null);
  const [scrolls, setScrolls] = useState(false);
  useEffect(() => {
    const measure = (): void => setScrolls(part.current !== null && part.current.scrollHeight > part.current.clientHeight + 1);
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  });
  return (
    <span ref={part} className="stack g8 mp-sPressText" data-several-outcome="" id={id}
      {...(scrolls ? { tabIndex: 0, role: "group", "aria-labelledby": id } : {})}>
      {children}
    </span>
  );
}

export function V4DigsNote({ entries, folded, returnFocus, catalog, locale }: Readonly<{
  entries: readonly DigUndoEntry[]; folded: boolean; returnFocus?: () => HTMLElement | null; catalog: MessageCatalog; locale: string;
}>) {
  const first = entries[0]!;
  const phase = severalPhase(entries);
  const outcome = severalOutcome(entries);
  const held = outcome.held.map(({ entry }) => entry);
  const started = startedLine(outcome, catalog, locale);
  // Digs kept private while others of the press did not start: the page stayed, so the note offers the way to the copy they are on.
  const toCopy = outcome.started.flatMap(({ result }) => (result?.kind === "STARTED" && result.privateCopyHref !== undefined ? [result.privateCopyHref] : []))[0] ?? null;
  const focusBack = (): void => {
    if ((document.activeElement?.closest(".m4Undo") ?? null) !== null) returnFocus?.()?.focus();
  };
  const lines: ReactNode = (
    <Outcome>
      {started === null ? null : <span data-several-started="">{started}</span>}
      {outcome.taken.map(({ entry, how }) => {
        const [before = "", after = ""] = takenLine(outcome, how, CARD_MARK, catalog, locale).split(CARD_MARK);
        return <span key={entry.id} data-several-taken={how}>{before}<TakenCard entry={entry} />{after}</span>;
      })}
      {outcome.waits.map(({ entries: waiting, why }) => (
        <span key={why} data-several-waits={why}><Cards entries={waiting} />{t(catalog, aisWaitKey(why, waiting.length > 1 ? "digs" : "dig"))}</span>
      ))}
      {outcome.refused.map((group) => (
        <span key={group.entries[0]!.id} data-several-refused="">{outcome.named ? <Cards entries={group.entries} /> : null}{group.message}</span>
      ))}
      {toCopy === null ? null : <span><Link className="m4UndoLink" href={toCopy} data-private-copy-note-link="">{t(catalog, "v4.privateCopy.openCopy")}</Link></span>}
      {/* The notice holds for every dig of the press alike: said once, with the cards it holds under it, and answered once for all of them. */}
      {held.length === 0 ? null : (
        <span data-several-held="">
          <V4OneCompanyNotice kind="dig" several={held.length > 1} about={outcome.named ? <Cards entries={held} /> : null}
            onStart={() => { focusBack(); for (const entry of held) sendHeldDig(entry.id, "START"); }}
            onWait={() => { focusBack(); for (const entry of held) sendHeldDig(entry.id, "WAIT"); }} catalog={catalog} />
        </span>
      )}
    </Outcome>
  );
  const said = [
    ...(started === null ? [] : [started]),
    ...outcome.taken.map(({ entry, how }) => takenLine(outcome, how, takenWords(entry), catalog, locale)),
    ...outcome.waits.map(({ entries: waiting, why }) => `${plainCards(waiting)} ${t(catalog, aisWaitKey(why, waiting.length > 1 ? "digs" : "dig"))}`),
    ...outcome.refused.map((group) => `${outcome.named ? `${plainCards(group.entries)} ` : ""}${group.message}`),
    ...(held.length === 0 ? [] : [`${t(catalog, "v4.oneCompany.ask.title")}. ${t(catalog, held.length > 1 ? "v4.oneCompany.digs.body" : "v4.oneCompany.dig.body")}${outcome.named ? ` ${plainCards(held)}` : ""}`])
  ].join(" ");
  // Read out as it is seen: the cards beside the first, a link's other cards too.
  const more = entries.reduce((sum, entry) => sum + digTargetQuestions(entry.dig.target).length, 0) - 1;
  const label = digNoteLabel(first, catalog, locale, { more, percent: severalPercent(entries) });
  return (
    <V4MapUndoNote
      // Its debate gone, it is drawn afresh, without the cards it read out before.
      key={first.debateGone === true ? "gone" : "here"}
      {...(phase === "DONE" ? { className: "mp-sPress" } : {})}
      state={phase === "COUNTING" ? "counting" : phase === "SENDING" ? "sending" : phase === "CANCELLED" ? "cancelled" : "done"}
      label={label}
      sendsAt={first.dig.sendsAt}
      onUndo={() => void undoDig(first.id)}
      undoLabel={t(catalog, "v4.dig.undo")}
      stillLine={t(catalog, "v4.undo.still")}
      announce={`${t(catalog, "v4.dig.digging", { question: shortDigWords(first.dig.target) })} ${tPlural(catalog, "v4.dig.andMore", more, locale)}. ${t(catalog, "v4.undo.still")}`}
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
