"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { StartCard } from "@debateai/contract";
import { I, Tile } from "@/components/ui/kit";
import { t } from "@/lib/i18n/translate";
import type { PathPlan, PathPlanAction, PathPlanRefusal } from "@/lib/v4/pathPlan";
import { plusWords } from "./V4StartMore";
import type { StartPlanProps } from "./V4StartRow";

/*
 * V4 start step, Task 74 (read-d3, choose-d2, choose-f7; spec 2026-11-03 §2 item 4; row D §4): "Another way to see it", the
 * 2-3 cards between the questions and the paths, each a different way to read the question, picked in the merge (no AI call
 * of its own). A card says what kind of surprise it is and the AI's sentence, then:
 *  - [+ Look into this]: the card's path is a row of the ticked list, ticked while the person's plan has room; without room the
 *    row is there unticked, and the card says what to do. Once ticked, "Added as a path ✓", or "Added to path N ✓" when the
 *    person linked it to others (they link it themselves; nothing here joins it to a path);
 *  - [Make this my question] when the card has a question of its own: the card's question takes the place of the person's
 *    words in the box, their words are kept as the first path, and Undo puts them back; then "Your question is now this one.
 *    Your earlier question is kept as path N."
 * The cards sit side by side and snap as they scroll; on a phone each takes most of the row (the CSS).
 * Every change goes through `dispatch`; nothing here fetches, stores or keeps anything in the browser.
 */

export type V4StartWaysProps = Pick<StartPlanProps, "plan" | "catalog" | "narrow" | "dispatch" | "onRefusal"> & Readonly<{
  /** The most paths the person's plan allows. */
  max: number;
  /**
   * "Make this my question" (the card sends it with the line the check read, and the page then puts the card's question in
   * the box); its refusal, or null. Null: not offered.
   */
  onMakeMyQuestion: ((cardId: string) => PathPlanRefusal | null) | null;
}>;

/**
 * The AI's sentence under its kind: a sentence that starts by naming the kind ("A choice you may not have weighed: keep …")
 * shows without it, as the kind already stands above it ("Keep …").
 */
function startWaySentence(sentence: string, kind: string): string {
  if (sentence.slice(0, kind.length).toLocaleLowerCase() !== kind.toLocaleLowerCase()) return sentence;
  const rest = /^\s*:\s*/u.exec(sentence.slice(kind.length));
  if (rest === null) return sentence;
  const [first = "", ...others] = Array.from(sentence.slice(kind.length + rest[0].length));
  return first === "" ? sentence : `${first.toLocaleUpperCase()}${others.join("")}`;
}

/** Where the card's own viewpoint is on the list: the path holding it and its place; null when it is not on the list. */
function cardOnList(plan: PathPlan, cardId: string): Readonly<{ at: number; alone: boolean }> | null {
  const at = plan.paths.findIndex((path) => path.viewpoints.some((viewpoint) => viewpoint.key === cardId));
  return at < 0 ? null : { at, alone: plan.paths[at]!.viewpoints.length === 1 };
}

/** The place of the path that keeps the person's earlier question after "Make this my question"; null when none does now. */
function keptQuestionAt(plan: PathPlan): number | null {
  const swap = plan.questionSwap;
  if (swap === null) return null;
  const words = swap.original.trim();
  const at = plan.paths.findIndex((path) => path.viewpoints.some((viewpoint) => viewpoint.source.kind === "OWN" && viewpoint.question === words));
  return at < 0 ? null : at;
}

/** "Another way to see it"; null without cards. */
export function V4StartWays(props: V4StartWaysProps) {
  const { plan, catalog, max, dispatch, onRefusal } = props;
  const titleId = useId();
  /** The card whose path, or whose question, found no room. */
  const [full, setFull] = useState<Readonly<{ cardId: string; what: "PATH" | "QUESTION" }> | null>(null);
  const addedLines = useRef(new Map<string, HTMLElement>());
  const focusAdded = useRef<string | null>(null);
  /** Keyboard audit 2026-11-12 (V4A-7): the swapped lines, and the card to focus one of. */
  const swappedLines = useRef(new Map<string, HTMLElement>());
  const focusSwapped = useRef<string | null>(null);

  // Once a card is on the list, its pressed button is gone: focus goes to the line that says where it went. The same after
  // "Make this my question": the button goes, and focus goes to the line that says the question is now this one.
  useEffect(() => {
    const cardId = focusAdded.current;
    const swappedId = focusSwapped.current;
    focusAdded.current = null;
    focusSwapped.current = null;
    if (cardId !== null) addedLines.current.get(cardId)?.focus();
    else if (swappedId !== null) swappedLines.current.get(swappedId)?.focus();
  });

  if (plan.cards.length === 0) return null;

  const use = (card: StartCard): void => {
    const action: PathPlanAction = { type: "USE_CARD", cardId: card.card_id, intoPathKey: null, max };
    setFull(null);
    const refusal = dispatch(action);
    if (refusal === null) focusAdded.current = card.card_id;
    else if (refusal === "PATHS_FULL") setFull({ cardId: card.card_id, what: "PATH" });
    else onRefusal(refusal, action);
  };
  const makeMine = (card: StartCard): void => {
    if (props.onMakeMyQuestion === null) return;
    const refusal = props.onMakeMyQuestion(card.card_id);
    setFull(refusal === "PATHS_FULL" ? { cardId: card.card_id, what: "QUESTION" } : null);
    if (refusal === null) focusSwapped.current = card.card_id;
  };
  const listFull = plan.paths.length >= max;
  const keptAt = keptQuestionAt(plan);

  const way = (card: StartCard): ReactNode => {
    const kind = t(catalog, `v4.start.ways.kind.${card.kind}`);
    const listed = cardOnList(plan, card.card_id);
    const swapped = plan.questionSwap?.cardId === card.card_id;
    const offerMine = card.as_question !== null && !swapped && props.onMakeMyQuestion !== null;
    const buttons: ReactNode[] = [];
    if (listed === null) {
      buttons.push(<button key="look" type="button" className="btn out sm" onClick={() => use(card)}><I.plus />{plusWords(t(catalog, "v4.start.lookInto"))}</button>);
    }
    if (offerMine) {
      buttons.push(<button key="mine" type="button" className="btn out sm" onClick={() => makeMine(card)}>{t(catalog, "v4.start.ways.makeMine")}</button>);
    }
    return (
      <li key={card.card_id} className="fact ap-altC a4StartWay" data-card-id={card.card_id}>
        <Tile icon={card.kind === "OTHER_READING" ? "refresh" : "plus"} kind="tell" size="sm" />
        <div>
        <span className="sm mut a4StartWayKind">{kind}</span>
        <p className="a4StartWaySentence" dir="auto" data-ai-generated="true">{startWaySentence(card.sentence, kind)}</p>
        {listed === null ? null : (
          <p
            ref={(element) => { if (element === null) addedLines.current.delete(card.card_id); else addedLines.current.set(card.card_id, element); }}
            className="sm b a4StartWayAdded"
            tabIndex={-1}
          >
            {listed.alone ? t(catalog, "v4.start.added.asPath") : t(catalog, "v4.start.added.to", { n: listed.at + 1 })}
          </p>
        )}
        {swapped ? (
          <p
            ref={(element) => { if (element === null) swappedLines.current.delete(card.card_id); else swappedLines.current.set(card.card_id, element); }}
            className="sm b a4StartWaySwapped"
            tabIndex={-1}
          >
            {keptAt === null ? t(catalog, "v4.start.ways.swappedNow") : t(catalog, "v4.start.ways.swapped", { n: keptAt + 1 })}
          </p>
        ) : null}
        {buttons.length === 0 ? null : <div className="row g8 a4StartWayActions">{buttons}</div>}
        {listFull && full?.cardId === card.card_id && (full.what === "PATH" ? listed === null : !swapped) ? (
          <p className="sm t2 a4StartWayNoRoom" role="status">
            {full.what === "QUESTION" ? t(catalog, "v4.start.ways.noRoom")
              : t(catalog, "v4.pick.full", { max, ticked: plan.paths.length, title: card.new_path.title })}
          </p>
        ) : null}
        </div>
      </li>
    );
  };

  return (
    // The redesign (10-ask.js AskPaths): after a dashed hairline, "Another way to see it" and its cards side by side, each a
    // small fact with a blue tile, its kind, the AI's sentence and the one thing it offers.
    <section className="stack g12 a4StartWaysBlock" aria-labelledby={titleId}>
      <hr className="hr dash" />
      <h3 id={titleId} className="b a4StartWaysTitle">{t(catalog, "v4.start.ways.title")}</h3>
      {/* Keyboard audit 2026-11-12 (V4A-20): on a phone the cards always run past the screen (85% each), and a card already
          used may have no button; the row is then a Tab stop of its own, so the arrow keys scroll it. A computer's cards fit. */}
      <ul className="ap-alt a4StartWays" {...(props.narrow ? { tabIndex: 0, "aria-labelledby": titleId } : {})}>{plan.cards.map(way)}</ul>
    </section>
  );
}
