"use client";

import { useEffect, useId, useRef, useState } from "react";
import { I } from "@/components/ui/kit";
import { Fold } from "@/components/ui/live";
import { t, tPlural, type MessageCatalog } from "@/lib/i18n/translate";
import { undoDig, useDigUndo } from "@/lib/v4/digUndo";
import { linkedCardTakenWords } from "@/lib/v4/publicPage";
import { waitingPublicDig } from "@/lib/v4/publicDig";
import { severalFit } from "@/lib/v4/severalDigs";
import { picksMax } from "@/lib/v4/suggestions";
import type { DigMode, V4OpenQuestion } from "@/lib/v4/types";
import { useRunningNow } from "@/lib/v4/useCardTicks";
import { useFocusHandOff } from "@/lib/v4/useFocusHandOff";
import type { LinkedCards } from "@/lib/v4/useLinkedCards";
import { V4DigStartingLine } from "./V4DigUndo";
import { openKindWords, viaKeyboard } from "./V4MapTree";
import { V4PathPicker } from "./V4PathPicker";
import type { RowExtras } from "./V4PathRow";
import { PublicDigModes } from "./V4PublicDig";
import { useLaneActions } from "./V4PublicLane";
import { severalCardsOf, useHeldBy, type Held } from "./V4SeveralCards";
import { V4TickedPaths } from "./V4TickedPaths";

/*
 * The cards under the main question of a public debate, where the page's read lets them be linked: the ticked list a new question has. Every
 * ticked card is a dig that adds a path of its own; linked cards are one dig that adds one path. All of them go with one press, one consent
 * and one Undo, said with what they take before it. One card alone is dug from its own box, where its brief is. The list, the calls for the
 * joined words and what is sent are the panel's (lib/v4/useLinkedCards.ts).
 */

/** The list has no limit of its own on how many are ticked: how many digs fit beside those running is said above the button. */
const NO_LIMIT = Number.MAX_SAFE_INTEGER;

export function V4LinkedCards({ questions, list, onOpen, onDigOne, catalog, locale, storyLocale }: Readonly<{
  questions: readonly V4OpenQuestion[];
  list: LinkedCards;
  /** Opens a card in the panel. */
  onOpen: (card: string, keyboard: boolean) => void;
  /** Opens a card with its dig box open: where one card alone is dug. */
  onDigOne: (card: string) => void;
  catalog: MessageCatalog; locale: string; storyLocale: string;
}>) {
  const actions = useLaneActions();
  const entries = useDigUndo();
  const ids = useId();
  const root = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<DigMode>("quick");
  // The press's own checks (the one-time consent) are open.
  const [checking, setChecking] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const cards = severalCardsOf(questions);
  const heldBy = useHeldBy(actions, catalog, locale);
  const { plan, toWrite } = list;
  const count = plan.paths.length;
  // One card alone has its own box; anything else is sent from here.
  const alone = count === 1 && plan.paths[0]!.linked === undefined ? plan.paths[0]! : null;
  const here = count > 0 && alone === null;
  const publicRef = actions?.publicRef ?? "";
  const waiting = cards.map(({ card }) => waitingPublicDig(entries, publicRef, card)).find((entry) => entry !== null) ?? null;
  // While its own dig is on its way, a card is no reason to stop.
  const stopped = waiting === null ? list.stopped : null;
  // Read again at each change, and once the digs of a press have their answers: more of them are running then.
  const running = useRunningNow(count, `${publicRef}#${waiting === null ? "" : String(waiting.id)}#${plan.paths.map((path) => path.key).join(",")}`);
  // The button goes with the ticks once the digs have started: focus that was on it stays with the list.
  const startFocus = useFocusHandOff(here, () => root.current?.focus({ preventScroll: true }));
  // A reason said of a list that has changed since is no longer about what the person sees.
  useEffect(() => setRefusal(null), [plan]);
  const start = actions?.startSeveral;
  if (actions === null || start === undefined) return null;
  const locked = waiting !== null || checking;
  const fits = severalFit(running, count);
  const blocked = locked || !fits || stopped !== null || actions.busy;
  const press = (): void => {
    if (blocked) return;
    const digs = list.digs();
    if (digs === null) return;
    list.setLinking(null);
    setRefusal(null);
    setChecking(true);
    void start(digs, mode).catch(() => ({ message: t(catalog, "v4.dig.failed") })).then((refused) => {
      setChecking(false);
      if (refused !== null) setRefusal(refused.message);
    });
  };
  const share = here ? actions.severalShare?.(count, mode) ?? null : null;
  const byPlace = new Map(cards.map((one) => [one.card.ref, one] as const));
  const heldNow = (place: string): Held => {
    const one = byPlace.get(place);
    if (list.taken.get(place) === "DUG") return { held: true, note: <p className="sm t2" data-card-dug={place}>{t(catalog, "v4.public.card.dug")}</p> };
    return one === undefined ? { held: false, note: null } : heldBy(one.card);
  };
  const extras = ({ key, title }: Readonly<{ key: string; title: string }>): RowExtras => {
    const question = byPlace.get(key)?.question;
    const { held, note } = heldNow(key);
    return {
      lang: storyLocale, ...(held ? { held: note } : {}),
      ...(question === undefined ? {} : {
        above: openKindWords(question, catalog),
        below: (
          <>
          {/* A dig on it that the reader took back says so, and the card can be ticked. */}
          {held ? null : note}
          <button type="button" className="link sm mp-pLinkBtn m4Link" aria-label={`${t(catalog, "v4.dig.seeIt")}: ${title}`} data-public-open={key}
            onClick={(event) => onOpen(key, viaKeyboard(event))}>{t(catalog, "v4.dig.seeIt")}</button>
          </>
        )
      })
    };
  };
  const full = actions.planTier === "free" ? t(catalog, "v4.suggest.freeCap", { count: picksMax("free") }) : t(catalog, "v4.pick.ownFull");
  // While a press waits out its own Undo, that one is the only one on screen.
  const canUndo = plan.undo.length > 0 && !locked;
  const allHeld = cards.every(({ card }) => list.taken.has(card.ref));
  return (
    <div className="m4DigCards" role="group" aria-label={t(catalog, "v4.pick.a11y.cards")} data-several-cards="" ref={root} tabIndex={-1}
      {...(count === 0 ? {} : { "data-several-ticked": "" })}>
      <div className="m4DigCards" inert={locked}>
        <V4PathPicker plan={plan} catalog={catalog} locale={locale} max={NO_LIMIT} place="DIG" dispatch={list.dispatch} linking={list.linking} onLinking={list.setLinking}
          empty={list.empty} asked={list.asked} canLink={list.canLink} cardsFull={full} extras={extras} />
        {canUndo ? (
          <button type="button" className="btn out sm m4Btn m4DigCardsUndo" data-dig-cards-undo="" onClick={() => {
            list.dispatch({ type: "UNDO" });
            // The last step taken back takes the button away: the focus stays in the list.
            if (plan.undo.length === 1) root.current?.querySelector<HTMLElement>("[data-pick-box]")?.focus({ preventScroll: true });
          }}>{t(catalog, "v4.start.undo")}</button>
        ) : null}
      </div>
      {count === 0 && allHeld ? null : <V4TickedPaths plan={plan} max={NO_LIMIT} asked={list.asked} catalog={catalog} locale={locale} dig={{ wholePath: false }} />}
      {here ? (
        <div className="stack g12" data-several-bar="">
          <div>
            <p className="sm t2">{t(catalog, "v4.public.dig.terms")}</p>
            <Fold className="pd-mini pd-miniS pd-how" head={t(catalog, "v4.public.dig.howItWorks")}>
              <p className="sm t2">{t(catalog, "v4.public.dig.termsMore")}</p>
            </Fold>
          </div>
          {actions.planTier === "premium" ? <PublicDigModes mode={mode} onMode={(next) => { if (!locked) setMode(next); }} catalog={catalog} /> : null}
        </div>
      ) : null}
      {/* What the press takes, or why it cannot go: one place, read out when it changes. */}
      <div role="status" className="sm stack g4" id={`${ids}says`}>
        {stopped !== null ? <p data-several-stopped={stopped.how}>{linkedCardTakenWords(stopped.how, stopped.card, catalog)}</p>
          : here && !fits ? <p data-several-full="">{t(catalog, "v4.cards.full", { count: running ?? 0 })}</p> : null}
        {stopped !== null || toWrite === 0 ? null : <p className="t2" data-several-writes="">{tPlural(catalog, "v4.start.ticked.written", toWrite, locale)}</p>}
        {stopped !== null || !fits || share === null ? null : <p className="t2" data-several-share="">{share}</p>}
      </div>
      {/* Two buttons with keys of their own: one never turns into the other under the hand that is on it. */}
      {count === 0 ? null : (
        <p className="row g8" {...startFocus}>
          {alone === null ? (
            <button key="start" type="button" className="btn cta m4Btn m4Cta" aria-disabled={blocked ? "true" : undefined} aria-busy={checking ? "true" : undefined}
              aria-describedby={`${ids}says`} onClick={press} data-several-start="">
              {count === 1 ? t(catalog, "v4.digBrief.start") : t(catalog, "v4.cards.start", { count })}
            </button>
          ) : (
            <button key="one" type="button" className="btn" disabled={locked} onClick={() => onDigOne(alone.key)} data-several-one="">
              <I.search />{t(catalog, "v4.public.dig.open")}
            </button>
          )}
        </p>
      )}
      {waiting === null ? null : <V4DigStartingLine entry={waiting} onUndo={(id) => void undoDig(id)} catalog={catalog} />}
      {refusal === null ? null : <p className="err" role="alert"><I.warn /><span>{refusal}</span></p>}
    </div>
  );
}
