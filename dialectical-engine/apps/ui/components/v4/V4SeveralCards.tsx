"use client";

import { createContext, useContext, useId, useRef, useState, type ReactNode } from "react";
import { cx, I } from "@/components/ui/kit";
import { Fold } from "@/components/ui/live";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { undoDig, useDigUndo } from "@/lib/v4/digUndo";
import { digsHere, usePublicDigsOnPage, usePublicDigsTakenBack, waitingPublicDig } from "@/lib/v4/publicDig";
import { publicCardView, type PublicPathView } from "@/lib/v4/publicPage";
import { severalFit } from "@/lib/v4/severalDigs";
import { levelHref } from "@/lib/v4/storage";
import type { DigMode, V4OpenQuestion } from "@/lib/v4/types";
import { useRunningNow, type CardTicks } from "@/lib/v4/useCardTicks";
import { useFocusHandOff } from "@/lib/v4/useFocusHandOff";
import { V4DigStartingLine } from "./V4DigUndo";
import { openKindWords, shortText, viaKeyboard } from "./V4MapTree";
import { PublicDigCard, PublicDigModes } from "./V4PublicDig";
import { useLaneActions, type LaneActions } from "./V4PublicLane";

/*
 * The cards under the main question of a public debate, for a signed-in reader: each has a tick box, and the button beside it opens the
 * card. A tick means "dig into this", and every ticked card is a dig of its own that adds a path of its own; they go with one press, one
 * consent and one Undo. One card alone is dug from its own box, where its brief is. The list wears the look of the list paths are ticked
 * on (V4PathPicker), without its linking: it is drawn only where the page's read does not let cards be linked (else V4LinkedCards.tsx), and
 * the line above Start says so.
 */

/**
 * Whether a card can be ticked now, and what is drawn under it. The one place that decides it: the reader's own digs of this visit, each
 * shown under its first card and named under the others it was linked with; or anyone's, as the page's read says (`HeldCardsContext`). A dig
 * they took back while it waited holds nothing: its cards can be ticked again, with the line that says so under its first card until another
 * dig goes on it.
 */
export type Held = Readonly<{ held: boolean; note: ReactNode }>;
export function useHeldBy(actions: LaneActions | null, catalog: MessageCatalog, locale: string): (card: PublicPathView) => Held {
  const started = usePublicDigsOnPage(actions?.publicRef ?? "");
  const back = usePublicDigsTakenBack();
  const heldCards = useContext(HeldCardsContext);
  return (card) => {
    const own = started.filter((dig) => digsHere(dig, card));
    const holding = own.filter((dig) => !back.has(dig.childRunId));
    if (holding.length === 0 && heldCards.has(card.ref)) return { held: true, note: <CardHeld catalog={catalog} /> };
    const shown = holding.length > 0 ? holding : own.filter((dig) => dig.pathRef === card.ref);
    return { held: holding.length > 0, note: shown.length === 0 ? null : shown.map((dig) => dig.pathRef !== card.ref ? (
      <p key={dig.childRunId} className="sm t2" data-public-dig-with={dig.pathRef}>
        {t(catalog, "v4.seed.yourDig")}{": "}<span className="b" dir="auto" data-ai-generated={dig.firstIsAi ? "true" : undefined}>{dig.first}</span>
      </p>
    ) : (
      <PublicDigCard key={dig.childRunId} dig={dig} catalog={catalog} locale={locale}
        openHref={levelHref(`/debates/${encodeURIComponent(dig.childRunId)}`, actions?.level ?? null)} />
    )) };
  };
}

/** The places of the cards somebody is digging now, as the page's read has them. */
export const HeldCardsContext = createContext<ReadonlySet<string>>(new Set());

/** Under a card somebody is digging: why it cannot be dug, and what can be dug once they are done. */
export function CardHeld({ catalog }: Readonly<{ catalog: MessageCatalog }>) {
  return <p className="sm t2" data-card-held="">{t(catalog, "v4.cards.held")}</p>;
}

type RowProps = Readonly<{
  question: V4OpenQuestion;
  /** It cannot be ticked now. */
  held: boolean;
  /** What is drawn under it: the reader's own dig on it. */
  note: ReactNode;
  /** Its place among the ticked ones; null: not ticked. */
  n: number | null;
  locked: boolean;
  onToggle: (on: boolean) => void;
  onOpen: (keyboard: boolean) => void;
  catalog: MessageCatalog; storyLocale: string;
}>;

function CardRow({ question, held, note, n, locked, onToggle, onOpen, catalog, storyLocale }: RowProps) {
  const id = useId();
  const words = (
    <span className="pk-tx">
      <span id={`${id}k`} className="pk-de">{openKindWords(question, catalog)}</span>
      <span id={`${id}t`} className="pk-ti" data-ai-generated="true" lang={storyLocale} dir="auto">{shortText(question.text, 140)}</span>
    </span>
  );
  return (
    <li className={cx("pk-row", n !== null && "pk-row--on")} data-several-card={question.id}>
      <div className="pk-gut" aria-hidden="true">{n === null ? null : <span key={n} className="pk-num">{n}</span>}</div>
      <div className="stack g8">
        <div className="pk-card">
          {!held ? (
            <label className="pk-pick">
              <input type="checkbox" checked={n !== null} disabled={locked} aria-labelledby={`${id}t`} aria-describedby={`${id}k`}
                onChange={(event) => onToggle(event.target.checked)} data-several-box={question.id} />
              <span className="pk-box" aria-hidden="true"><I.tick /></span>
              {words}
            </label>
          ) : <div className="pk-pick"><I.clock />{words}</div>}
          <button type="button" className="pk-lk pk-lk--plain" aria-labelledby={`${id}t`} aria-describedby={`${id}k`}
            onClick={(event) => onOpen(viaKeyboard(event))} data-public-open={question.id}>
            <span aria-hidden="true"><I.right /></span>
          </button>
        </div>
        {note}
      </div>
    </li>
  );
}

/** The open questions that are cards a dig can name, in the order given. */
export function severalCardsOf(questions: readonly V4OpenQuestion[]): readonly Readonly<{ question: V4OpenQuestion; card: PublicPathView }>[] {
  return questions.flatMap((question) => {
    const card = publicCardView(question);
    return card === null ? [] : [{ question, card }];
  });
}

export function V4SeveralCards({ questions, ticks, onOpen, onDigOne, catalog, locale, storyLocale }: Readonly<{
  questions: readonly V4OpenQuestion[];
  ticks: CardTicks;
  /** Opens a card in the panel. */
  onOpen: (card: string, keyboard: boolean) => void;
  /** Opens a card with its dig box open: where one card alone is dug. */
  onDigOne: (card: string) => void;
  catalog: MessageCatalog; locale: string; storyLocale: string;
}>) {
  const actions = useLaneActions();
  const entries = useDigUndo();
  const ids = useId();
  const list = useRef<HTMLUListElement>(null);
  const [mode, setMode] = useState<DigMode>("quick");
  // The press's own checks (the one-time consent) are open.
  const [checking, setChecking] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const heldBy = useHeldBy(actions, catalog, locale);
  const cards = severalCardsOf(questions).map((one) => ({ ...one, ...heldBy(one.card) }));
  const { ticked } = ticks;
  const publicRef = actions?.publicRef ?? "";
  const waiting = cards.map(({ card }) => waitingPublicDig(entries, publicRef, card)).find((entry) => entry !== null) ?? null;
  const many = ticked.length > 1;
  // Read again at each tick, and once the digs of a press have their answers: more of them are running then.
  const running = useRunningNow(ticked.length, `${publicRef}#${waiting === null ? "" : String(waiting.id)}#${ticked.join(",")}`);
  // The button goes with the ticks once the digs have started: focus that was on it stays with the list.
  const startFocus = useFocusHandOff(many, () => list.current?.focus({ preventScroll: true }));
  const start = actions?.startSeveral;
  if (actions === null || start === undefined) return null;
  const locked = waiting !== null || checking;
  const fits = severalFit(running, ticked.length);
  const blocked = locked || !fits || actions.busy;
  const press = (): void => {
    if (blocked) return;
    setRefusal(null);
    setChecking(true);
    void start(cards.filter(({ question }) => ticked.includes(question.id)).map(({ card }) => ({ card })), mode)
      .catch(() => ({ message: t(catalog, "v4.dig.failed") }))
      .then((refused) => {
        setChecking(false);
        if (refused !== null) setRefusal(refused.message);
      });
  };
  const share = many ? actions.severalShare?.(ticked.length, mode) ?? null : null;
  return (
    <div className="pk stack g12" role="group" aria-label={t(catalog, "v4.pick.a11y.cards")} data-several-cards=""
      {...(ticked.length === 0 ? {} : { "data-several-ticked": "" })}>
      <p className="pk-intro">{t(catalog, "v4.cards.each")}</p>
      <ul className="pk-list" ref={list} tabIndex={-1} aria-label={t(catalog, "v4.pick.a11y.cards")}>
        {cards.map(({ question, held, note }) => {
          const at = ticked.indexOf(question.id);
          return (
            <CardRow key={question.id} question={question} held={held} note={note} n={at < 0 ? null : at + 1} locked={locked}
              onToggle={(on) => { setRefusal(null); ticks.toggle(question.id, on); }} onOpen={(keyboard) => onOpen(question.id, keyboard)}
              catalog={catalog} storyLocale={storyLocale} />
          );
        })}
      </ul>
      {many ? (
        <div className="stack g12" data-several-bar="">
          <p className="sm t2" data-several-no-link="">{t(catalog, "v4.cards.noLink")}</p>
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
      <div role="status" className="sm" id={`${ids}says`}>
        {ticked.length === 0 ? cards.every(({ held }) => held) ? null : <p className="t2" data-several-none="">{t(catalog, "v4.cards.none")}</p>
          : !many ? null
          : !fits ? <p data-several-full="">{t(catalog, "v4.cards.full", { count: running ?? 0 })}</p>
          : share === null ? null : <p className="t2" data-several-share="">{share}</p>}
      </div>
      {/* Two buttons with keys of their own: one never turns into the other under the hand that is on it. */}
      {ticked.length === 0 ? null : (
        <p className="row g8" {...startFocus}>
          {many ? (
            <button key="start" type="button" className="btn cta m4Btn m4Cta" aria-disabled={blocked ? "true" : undefined} aria-busy={checking ? "true" : undefined}
              aria-describedby={`${ids}says`} onClick={press} data-several-start="">
              {t(catalog, "v4.cards.start", { count: ticked.length })}
            </button>
          ) : (
            <button key="one" type="button" className="btn" disabled={locked} onClick={() => onDigOne(ticked[0]!)} data-several-one="">
              <I.search />{t(catalog, "v4.public.dig.open")}
            </button>
          )}
          <button type="button" className="btn quiet" disabled={locked} onClick={() => {
            ticks.clear();
            list.current?.focus({ preventScroll: true });
          }} data-several-clear="">{t(catalog, "v4.pick.clear")}</button>
        </p>
      )}
      {waiting === null ? null : <V4DigStartingLine entry={waiting} onUndo={(id) => void undoDig(id)} catalog={catalog} />}
      {refusal === null ? null : <p className="err" role="alert"><I.warn /><span>{refusal}</span></p>}
    </div>
  );
}
