"use client";

import { useEffect, useId, useRef } from "react";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { pathPlanRows, type PlanPath } from "@/lib/v4/pathPlan";
import { picksMax, suggestionKindKey } from "@/lib/v4/suggestions";
import type { V4OpenQuestion, V4Path } from "@/lib/v4/types";
import type { DigCards } from "@/lib/v4/useDigCards";
import { refusalLine, SuggestionWording, TypedPickNote, type V4DigChoice } from "./V4DigSuggest";
import { V4PathPicker } from "./V4PathPicker";
import { CardHeld } from "./V4SeveralCards";
import type { RowExtras } from "./V4PathRow";
import { V4TickedPaths } from "./V4TickedPaths";

/*
 * A place's cards on the person's own map, as the ticked list a new question has (V4PathPicker): tick, link, write the joined path.
 * Above each card's words is what it is; under them, what its place always offered there: the wording of a suggestion, a way to the
 * open question itself, and the note of a refused dig. Under the list: Undo, and what the dig button beside it will do. The picks, the
 * calls and what is sent are the page's (lib/v4/useDigCards.ts).
 */

const inTextBox = (target: EventTarget | null): boolean => target instanceof HTMLElement
  && (target.isContentEditable || target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && target.type !== "checkbox"));

/** The list of this place, when the page has one for it and it holds a card. */
export function cardsOfPlace(choice: V4DigChoice | undefined, group: string | null): DigCards | null {
  const cards = choice?.cards;
  return cards === undefined || cards.plan === null || cards.group !== group || choice?.canDig !== true || pathPlanRows(cards.plan).length === 0 ? null : cards;
}

export function V4DigCards(props: Readonly<{
  cards: DigCards;
  /** The path they are under; null: the main question, whose button digs nothing until a card is ticked. */
  path: V4Path | null;
  choice: V4DigChoice;
  onOpen: (question: V4OpenQuestion) => void;
  catalog: MessageCatalog;
  locale: string;
}>) {
  const { cards, path, choice, catalog, locale } = props;
  const { plan, dispatch } = cards;
  const root = useRef<HTMLDivElement | null>(null);
  const ids = useId();
  const canUndo = plan !== null && plan.undo.length > 0;
  // Ctrl/Cmd+Z takes back the last change of the list, from the panel it is in; in a text box it is the text's own.
  useEffect(() => {
    if (!canUndo) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.altKey || event.shiftKey || !(event.ctrlKey || event.metaKey)) return;
      if (event.key.toLowerCase() !== "z" || inTextBox(event.target)) return;
      const scope = root.current?.closest(".m4DebPanelCol") ?? root.current;
      const target = event.target;
      if (scope === null || !(target instanceof Node) || (!scope.contains(target) && !target.contains(scope))) return;
      event.preventDefault();
      dispatch({ type: "UNDO" });
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [canUndo, dispatch]);
  if (plan === null) return null;

  const offered = new Map(cards.cards.map((pick) => [pick.key, pick] as const));
  const ticked = new Set(choice.draft.picks.map((pick) => pick.key));
  /** In place of the tick box of a card under the main question of a public debate that no dig can take now: why. */
  const heldNow = (key: string): RowExtras => {
    const how = cards.takenAs(key);
    return how === null ? {} : { held: how === "DUG" ? <p className="sm t2" data-card-dug={key}>{t(catalog, "v4.public.card.dug")}</p> : <CardHeld catalog={catalog} /> };
  };
  const extras = (card: PlanPath): RowExtras => ({ ...extrasOf(card), ...heldNow(card.key) });
  const extrasOf = (card: PlanPath): RowExtras => {
    const pick = offered.get(card.key) ?? choice.draft.picks.find((one) => one.key === card.key);
    const note = ticked.has(card.key) ? <TypedPickNote pickKey={card.key} choice={choice} catalog={catalog} /> : null;
    if (pick === undefined || pick.kind === "OWN_VIEW") return { above: t(catalog, "v4.suggest.ownViewTag"), below: note };
    if (pick.kind === "MORE") {
      return { above: <><b data-ai-generated="true">{pick.more.title}</b>{pick.more.isNew ? <> <span className="tag m4MoreNew">{t(catalog, "v4.paths.moreNew")}</span></> : null}</> };
    }
    if (pick.kind === "OPEN") {
      const id = `${ids}${card.key}`;
      return {
        above: <>{pick.question.star ? <b className="m4MapStarWords"><span className="mp-star m4MapStar" aria-hidden="true">★</span> {t(catalog, "v4.map.starHint")} </b> : null}{t(catalog, "v4.suggest.openTag")}</>,
        below: (
          <button type="button" id={id} className="link sm mp-pLinkBtn m4Link" data-card-open={pick.question.id} aria-label={`${t(catalog, "v4.dig.seeIt")}: ${card.title}`}
            onClick={() => props.onOpen(pick.question)}>{t(catalog, "v4.dig.seeIt")}</button>
        )
      };
    }
    return {
      above: <>{t(catalog, suggestionKindKey(pick.suggestion))}{card.wording === "PERSON" ? <> <span className="tag m4SugTag">{t(catalog, "v4.suggest.edited")}</span></> : null}</>,
      below: (
        <>
          {note}
          <SuggestionWording suggestion={pick.suggestion} text={card.viewpoints[0]?.question ?? card.question} ticked={ticked.has(card.key)}
            refused={!ticked.has(card.key) && choice.refusalFor(path?.id ?? null, true) !== null}
            onTick={(on) => { dispatch(on ? { type: "TICK", key: card.key, max: cards.max } : { type: "UNTICK", key: card.key }); }}
            choice={choice} catalog={catalog} />
        </>
      )
    };
  };
  return (
    <div ref={root} className="m4DigCards" data-dig-cards={path?.id ?? ""}>
      <V4PathPicker
        plan={plan} catalog={catalog} locale={locale} max={cards.max} place="DIG" dispatch={dispatch} linking={cards.linking} onLinking={cards.setLinking}
        empty={cards.empty} asked={cards.asked} canLink={cards.canLink} extras={extras}
        cardsFull={choice.planTier === "free" ? t(catalog, "v4.suggest.freeCap", { count: picksMax("free") }) : refusalLine("FULL", choice.planTier, catalog)}
      />
      {canUndo ? (
        <button type="button" className="btn out sm m4Btn m4DigCardsUndo" data-dig-cards-undo="" onClick={() => {
          dispatch({ type: "UNDO" });
          // The last step taken back takes the button away: the focus stays in the list.
          if (plan.undo.length === 1) root.current?.querySelector<HTMLElement>("[data-pick-box]")?.focus({ preventScroll: true });
        }}>{t(catalog, "v4.start.undo")}</button>
      ) : null}
      <V4TickedPaths plan={plan} max={cards.max} asked={cards.asked} catalog={catalog} locale={locale} dig={{ wholePath: path !== null }} />
    </div>
  );
}
