"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type RefObject } from "react";
import { SAVED_QUESTION_LIMITS, type AnswerContribution, type SavedQuestionSummary } from "@debateai/contract";
import { AuthGate } from "@/components/AuthGate";
import { Beam, CardGo, Mix, Note, Says, State, Tile, cx } from "@/components/ui/kit";
import { BusyMark, PendingMark } from "@/components/ui/PendingMark";
import { shelfStateText, useMapShelf, type ShelfLoad } from "@/components/v4/V4MapShelf";
import { V4SavedDeleteNotes } from "@/components/v4/V4NotStarted";
import { V4OwnPageSession } from "@/components/v4/V4OwnPageSession";
import { V4TitleFade } from "@/components/v4/V4TitleFade";
import { howSureSentence } from "@/components/v4/V4TrustBar";
import { V4Totals } from "@/components/v4/V4Totals";
import { contractClient, heldSessionCookie } from "@/lib/contractClient";
import { focusIsLost } from "@/lib/focusGuard";
import { useGo } from "@/lib/navigationPending";
import { formatDate, t, type MessageCatalog } from "@/lib/i18n/translate";
import { ALL_MAPS_STEP, DELETED_NEWS_KEY, type AllMapsFirstScreen, type DeletedNews } from "@/lib/v4/allMaps";
import { homeSessionMark } from "@/lib/v4/homeList";
import { isKeptOff, mayBeKeptOff, type KeptOff } from "@/lib/v4/keptOffDigs";
import { shelfCardHref, shelfDigHref, type ShelfDig, type ShelfMap, type ShelfPause, type ShelfState } from "@/lib/v4/mapShelf";
import { drawnBefore, rememberDrawn } from "@/lib/v4/pageKept";
import { pickUpHref } from "@/lib/v4/savedQuestion";
import { refusalWhyKey } from "@/lib/v4/refusalWords";
import { whenText } from "@/lib/v4/stateWords";
import type { ReadingLevel, TrustCounts } from "@/lib/v4/types";
import { useBrowserLayoutEffect } from "@/lib/v4/useBrowserLayoutEffect";
import { useOwnSavedList } from "@/lib/v4/useOwnSavedList";
import { useSavedDeletes } from "@/lib/v4/useSavedQuestion";
import { calendarDay, privateCopyHref, usePrivateCopyList } from "@/lib/v4/privateCopy";
import type { PrivateCopyListEntry } from "@debateai/contract";

/*
 * "My questions" (owner pick ask-d5 B, 3 Nov 2026, then named "All my maps"): the person's maps further back than the
 * ask page's shelf, 20 more with each "Show more". It is a view of the ask page's address (`/debates?maps=all`), so the
 * site's list of pages stays as it is; the account menu's "My questions" links here. Signed-in only, as every V4 page
 * but the ask page.
 * The owner's third round (5 Nov afternoon): the page is called "My questions" too (its heading, so its tab title), and
 * the first screen's link to it reads "All my questions".
 * The reading-level ruling (owner, 5 Nov): no level menu here, the account's level is not read, and no link carries one.
 * Design Document v2 (18b): "Not started yet" closes the page, after the list and its "Show more": the questions the
 * account keeps (read once as the page opens; a failed read shows nothing), each with Pick up and Delete. Pick up goes to
 * the ask page, which opens the question (`/debates?pickup=<id>`); Delete is the ask page's own (useSavedDeletes: the shared
 * Undo note, then one DELETE), its note right after the block, as there.
 *
 * The redesign (build/app/screens/20-lists-report.js, MyQuestions and MyQuestionsEmpty; 28 Nov 2026): every question is a
 * living card (the question, its four-shade bar once known, its state, the round mark that says it opens, its digs hanging
 * from it on one thread), the first card leads, a question being looked into has a thread travelling its edge, and the
 * questions not started yet sit in a tray of their own beside the list, under an orange tile. An empty list is a
 * statement with the round mark and "Ask a question". The top bar's "Ask a question" is the way to a new question (the
 * design has no "New" beside the title).
 * Every dig opens where it belongs (lib/v4/mapShelf.ts): a dig hanging from a question opens that question's map with the dig
 * open; a dig made on someone else's public page is a card of its own, marked with that page's question, and opens that page at
 * the dig. Such a dig that its check or a review kept private is shown apart, after the list, with why; it opens its own short page
 * (V4DigApart).
 *
 * The flicker check (1 Jan 2027): the page's server reads the gates' checks and the lists with the session cookie
 * (lib/v4/allMapsFirstScreen.ts), so the list is the page's first look, with no "One moment…" and no "Loading…" before it. The
 * browser's own reads still run and take over as they answer. A drawing the router kept (Back, Forward) is not shown again
 * until it has been read again (lib/v4/pageKept.ts, as the home page's list): the page then waits as the outline of its cards,
 * as tall as the list was, so the browser finds the place the person had scrolled to, and the list comes back as far as the
 * person had opened it. The same outline stands wherever the browser still has to ask (no server read, a failed one), from the
 * session check to the list, and keeps the footer below the window.
 */
/** Digs shown under each card here (the newest); the rest are on the map itself. */
const ALL_MAPS_DIGS_MAX = 5;

/** The first look of a page the server draws, and of the browser's first drawing of it, says false; every later one true. */
const neverChanges = (): (() => void) => () => undefined;
function useOwnZoneKnown(): boolean {
  return useSyncExternalStore(neverChanges, () => true, () => false);
}

const UNSEEN: CSSProperties = { visibility: "hidden" };

/**
 * Words with a clock time or a day in them. Only the browser knows the person's time zone, so in the page the server sends
 * they keep their room and are not seen (the server's clock would say another hour), and the browser writes its own as it
 * takes the page over: nothing moves, and no wrong hour is shown. A page drawn in the browser shows them at once.
 */
function InOwnZone({ children }: Readonly<{ children: string }>) {
  const known = useOwnZoneKnown();
  // Keyed, so the browser's words replace the server's; React leaves words alone that only differ from the server's.
  return <span key={known ? "own" : "server"} style={known ? undefined : UNSEEN} suppressHydrationWarning>{children}</span>;
}

/** The state line's look (kit.state): working, waiting or paused, ready, didn't finish. */
const STATE_KIND: Readonly<Record<ShelfState, "run" | "wait" | "done" | "bad">> = {
  WORKING: "run", WAITING: "wait", PAUSED: "wait", READY: "done", FAILED: "bad"
};

/**
 * The one state word (lib/v4/stateWords.ts, as the shelf says it) and, while it is looked into, "Started 14:00" as the
 * state line's quiet second part (the shelf's one line is split where the design shows two parts).
 */
function StateLine({ state, startedAt, pause, catalog, locale }: Readonly<{
  state: ShelfState; startedAt: string | null; pause: ShelfPause | null; catalog: MessageCatalog; locale: string;
}>) {
  const since = state === "WORKING" && startedAt !== null ? whenText(startedAt, locale) ?? "" : "";
  const word = shelfStateText(state, null, catalog, locale, pause);
  // "Paused until 1 December" names a day, "Started 14:00" an hour: both are the browser's to write (InOwnZone).
  const dated = state === "PAUSED" && pause !== null && !pause.canContinue;
  return (
    <State kind={STATE_KIND[state]} data-state={state}
      extra={since === "" ? undefined : <InOwnZone>{t(catalog, "v4.wait.started", { time: since })}</InOwnZone>}>
      {dated ? <InOwnZone>{word}</InOwnZone> : word}
    </State>
  );
}

/** A dig under its question: it opens its question's map with the dig open, and a screen reader hears the question with it. */
function DigLine({ dig, questionRunId, questionId, catalog, locale }: Readonly<{
  dig: ShelfDig; questionRunId: string; questionId: string; catalog: MessageCatalog; locale: string;
}>) {
  return (
    <li>
      <Link className="mq-dig" href={shelfDigHref(questionRunId, dig.openAt)} aria-describedby={questionId}>
        <span className="mq-digT" dir="auto" data-ai-generated="true">
          {t(catalog, dig.more ? "v4.maps.digMore" : "v4.maps.dig", { pick: dig.pick })}
          <PendingMark />
        </span>
        <StateLine state={dig.state} startedAt={null} pause={dig.pause} catalog={catalog} locale={locale} />
      </Link>
    </li>
  );
}

/** The bar's words for a screen reader (the bar itself is drawn, never counted). */
function barWords(bar: TrustCounts, catalog: MessageCatalog): string {
  return t(catalog, "v4.bar.label", { counts: howSureSentence(bar, catalog) });
}

/** Why a kept-off dig stayed private, in the words its card on the public page uses. */
function keptOffLine(kept: KeptOff, catalog: MessageCatalog): string {
  if (kept.state === "KEPT_PRIVATE_BY_REVIEW") return t(catalog, "v4.public.digCard.keptByReview");
  return kept.refusal === undefined ? t(catalog, "v4.public.digCard.keptPrivate")
    : t(catalog, "v4.public.digCard.keptPrivateWhy", { why: t(catalog, refusalWhyKey(kept.refusal)) });
}

/** What is still to be decided about a dig made on a public page: it may yet be kept off it. */
const STILL_OPEN: ReadonlySet<AnswerContribution["state"]> = new Set(["CHECKING", "DELAYED", "OFF_THE_PAGE_FOR_REVIEW"]);

/** How many answers "My questions" reads at once to find the digs kept off a public page. */
const KEPT_OFF_AT_ONCE = 3;

/**
 * The digs made on someone else's public debate that their check (or a review) kept private, so they are shown apart, each with why. Only
 * the cards shown are asked about, and only those that may be such a dig (mayBeKeptOff): each one's own answer is read once per visit, as
 * its page reads it, KEPT_OFF_AT_ONCE at a time. The list is drawn at once and never waits for them: a card stays where it is until its
 * answer says it was kept off its page, then moves to the part after the list (so no card above it moves); a read that fails leaves it.
 * The answer list's row does not say what became of such a dig, so its own answer is the one read that does. Leaving the page stops the
 * queue: no read starts after it. `listReadAt`: when the list was last read; a dig whose end was not known then, or could not be read, is
 * asked about again each time the list is. `served`: the digs the page's server already found kept off (lib/v4/allMapsFirstScreen.ts), so
 * their cards stand after the list from the first look and none leaves the list under a reader; they are asked about here all the same.
 * `found`: those this page had found when the person left it, for the way back to it, for the same reason; an answer that no longer says so
 * puts the card back.
 */
function useKeptOff(maps: readonly ShelfMap[], listReadAt: number, served: Readonly<Record<string, KeptOff>> | null = null,
  found: ReadonlyMap<string, KeptOff> | null = null): ReadonlyMap<string, KeptOff> {
  const [kept, setKept] = useState<ReadonlyMap<string, KeptOff>>(() => found ?? new Map(Object.entries(served ?? {})));
  const asked = useRef<Set<string>>(new Set());
  const queue = useRef<string[]>([]);
  const running = useRef(0);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  const open = useRef<Set<string>>(new Set());
  useEffect(() => {
    for (const runId of open.current) asked.current.delete(runId);
    open.current.clear();
    const fresh = maps.filter((map) => mayBeKeptOff(map) && !asked.current.has(map.runId)).map((map) => map.runId);
    for (const runId of fresh) asked.current.add(runId);
    queue.current.push(...fresh);
    const pump = (): void => {
      // Once the page is left, no further read starts.
      while (live.current && running.current < KEPT_OFF_AT_ONCE && queue.current.length > 0) {
        const runId = queue.current.shift()!;
        running.current += 1;
        void Promise.resolve().then(() => contractClient.readRunAnswer(runId)).then((answer) => {
          const contribution = answer.contribution;
          if (contribution !== undefined && STILL_OPEN.has(contribution.state)) open.current.add(runId);
          if (!live.current) return;
          if (isKeptOff(contribution)) setKept((now) => new Map([...now, [runId, contribution]]));
          else setKept((now) => (now.has(runId) ? new Map([...now].filter(([id]) => id !== runId)) : now));
        }, () => { open.current.add(runId); }).finally(() => {
          running.current -= 1;
          pump();
        });
      }
    };
    pump();
  }, [maps, listReadAt]);
  return kept;
}

function QuestionCard({ map, lead, catalog, locale, kept = null, added = false }: Readonly<{
  map: ShelfMap; lead: boolean; catalog: MessageCatalog; locale: string;
  /** A card "Show more" brought: it rises at once (20-lists-report.css), where the first screen's later cards wait their turn. */
  added?: boolean;
  /** A public dig its check or a review kept private: said under the debate it was made on. */
  kept?: KeptOff | null;
}>) {
  const working = map.state === "WORKING";
  const questionId = useId();
  const digOn = map.kind === "PUBLIC_DIG" && map.mainQuestion !== null ? t(catalog, "v4.maps.digOn", { question: map.mainQuestion }) : null;
  return (
    <li className={cx("card", lead && "lead", "mq-card")} {...(map.kind === "PUBLIC_DIG" ? { "data-shelf-public-dig": "" } : {})}
      {...(added ? { "data-maps-added": "" } : {})}>
      {working ? <Beam /> : null}
      <div className="mq-head">
        {/* Art. 50(2), the owner's "Never mark the question": the person's own question is never marked as AI text. A public dig's
            card ("Dig: {its pick}") keeps its mark, as a dig's line under a card does (who wrote the pick is not known here). */}
        <h2 className="q" dir="auto">
          <Link className="cardLink" href={shelfCardHref(map)} id={questionId} data-ai-generated={map.kind === "PUBLIC_DIG" ? "true" : undefined}>
            <V4TitleFade text={map.question} lines={2}><PendingMark /></V4TitleFade>
          </Link>
        </h2>
        {map.changed ? <span className="tag ink mq-new">{t(catalog, "v4.maps.new")}</span> : null}
        <CardGo />
      </div>
      {/* A public dig's card is marked with the question of the public debate it was made on (that page's author's own words). */}
      {digOn === null ? null : <p className="sm t2 mq-on" dir="auto" data-shelf-dig-on=""><V4TitleFade text={digOn} lines={2} plain /></p>}
      {kept === null ? null : (
        <p className="sm t2" data-shelf-kept-off={kept.state} data-refusal-why={kept.state === "KEPT_PRIVATE" ? refusalWhyKey(kept.refusal) : undefined}>
          {keptOffLine(kept, catalog)}
        </p>
      )}
      {/* A question's totals line, its digs counted in, as its page says it (a public dig's card has none). */}
      {map.kind === "QUESTION" ? <V4Totals totals={map.totals} catalog={catalog} locale={locale} className="mq-totals" /> : null}
      {map.bar === null ? null : <><Mix sure={map.bar.SURE} cased={map.bar.SURE_FOR_CASE} argued={map.bar.STILL_ARGUED} fell={map.bar.DIDNT_HOLD} /><span className="sr">{barWords(map.bar, catalog)}</span></>}
      {working ? <p className="sm t2">{t(catalog, "v4.wait.leave")}</p> : null}
      <div className="mq-end">
        <StateLine state={map.state} startedAt={map.startedAt} pause={map.pause} catalog={catalog} locale={locale} />
        <span className="mq-when"><span className="cardMore sm b">{t(catalog, "v4.phone.openMap")}</span></span>
      </div>
      {map.digs.length === 0 ? null : (
        <ul className="mq-digs">
          {map.digs.slice(0, ALL_MAPS_DIGS_MAX).map((dig) => <DigLine key={dig.runId} dig={dig} questionRunId={map.runId} questionId={questionId} catalog={catalog} locale={locale} />)}
        </ul>
      )}
    </li>
  );
}

/**
 * One public debate the person keeps a private copy of, drawn as a question's card: the public debate's question as its title (a plain
 * title when the list could not say it: the debate under review, taken down, or not read in time), the copy's one mark, what state it is in
 * when it is not open, the working mark while a dig of it runs, and it opens the copy's page. A dig is never a card of its own.
 */
function PrivateCopyCard({ entry, catalog, locale }: Readonly<{ entry: PrivateCopyListEntry; catalog: MessageCatalog; locale: string }>) {
  const working = entry.running || entry.waiting;
  // One state line at most, closed for good first: with the day the site deletes the copy when the list names it; then a review under way,
  // nothing of the copy left, and last a review that changed the public debate after the person's digs were made.
  const closedOn = entry.page_state === "TAKEN_DOWN" ? entry.delete_on : undefined;
  const state = entry.page_state === "TAKEN_DOWN" ? (closedOn === undefined ? "v4.privateCopy.listClosed" : "v4.privateCopy.listClosedDeleteOn")
    : entry.page_state === "UNDER_REVIEW" ? "v4.privateCopy.underReview"
      : entry.copy === "GONE" ? "v4.privateCopy.listGone"
        : entry.changed_by_review === true ? "v4.privateCopy.listChangedByReview" : null;
  return (
    <li className="card mq-card" data-private-copy-card={entry.public_ref}>
      {working ? <Beam /> : null}
      <div className="mq-head">
        {/* The public debate's question is its author's own words, never marked as AI text. */}
        <h2 className="q" dir="auto">
          <Link className="cardLink" href={privateCopyHref(entry.public_ref)} data-private-copy-card-link="">
            <V4TitleFade text={entry.question ?? t(catalog, "v4.privateCopy.listTitle")} lines={2}><PendingMark /></V4TitleFade>
          </Link>
        </h2>
        <CardGo />
      </div>
      <p className="row g8 sm b" data-private-copy-mark=""><Tile icon="lock" size="sm" /><span>{t(catalog, "v4.privateCopy.mark")}</span></p>
      {state === null ? null : (
        <p className="sm t2" data-private-copy-card-state="">{t(catalog, state, closedOn === undefined ? {} : { date: calendarDay(locale, closedOn) })}</p>
      )}
      <div className="mq-end">
        {working ? <StateLine state="WORKING" startedAt={null} pause={null} catalog={catalog} locale={locale} /> : <span />}
        <span className="mq-when"><span className="cardMore sm b">{t(catalog, "v4.phone.openMap")}</span></span>
      </div>
    </li>
  );
}

/**
 * The person's private copies, in one small group at the top of the list (the list of questions is read page by page, newest first, so
 * the copies are not mixed into it): one card each, a quiet line when there are older ones, and when the list could not be read, one
 * quiet line with Try again (the questions show as always). Nothing while the website does not offer private copies, and nothing once the
 * session has ended (as the copy's own page hides). The list is read once by the view that stays on screen and handed here.
 */
function PrivateCopies({ copies, catalog, locale }: Readonly<{ copies: ReturnType<typeof usePrivateCopyList>; catalog: MessageCatalog; locale: string }>) {
  const { read, retry } = copies;
  if (read === null || read.kind === "ABSENT") return null;
  if (read.kind === "FAILED") {
    return (
      <p className="t2" role="status" data-private-copies-failed="">
        {t(catalog, "v4.privateCopy.listFailed")}{" "}
        <button type="button" className="link" onClick={retry}>{t(catalog, "v4.common.retry")}</button>
      </p>
    );
  }
  if (read.list.copies.length === 0) return null;
  return (
    <div className="stack g8" data-private-copies="">
      <ul className="cards rise" aria-label={t(catalog, "v4.privateCopy.mark")}>
        {read.list.copies.map((entry) => <PrivateCopyCard key={entry.public_ref} entry={entry} catalog={catalog} locale={locale} />)}
      </ul>
      {read.list.more ? <p className="sm t2" data-private-copies-more="">{t(catalog, "v4.privateCopy.listMore")}</p> : null}
    </div>
  );
}

/**
 * The day a question was last saved, in the page's language ("22 Oct"); nothing for a date the page cannot read (as the ask
 * page's "Not started yet" writes it).
 */
function dayOf(iso: string, locale: string): string {
  const when = new Date(iso);
  if (Number.isNaN(when.valueOf())) return "";
  return formatDate(locale, when, { day: "numeric", month: "short" });
}

/**
 * "Not started yet" (V4 start step, Task 76f; Design Document v2, 18b), in the design's tray: each kept question with the day
 * it was last saved, Pick up and Delete; the newest 5, then "Show all (n)" shows the rest in the same place (focus goes to the
 * first question it showed). Pick up and Delete stay buttons: Pick up goes to the ask page, Delete waits out its Undo note.
 */
function NotStarted({ items, locale, catalog, onPickUp, pickingUp, onDelete }: Readonly<{
  items: readonly SavedQuestionSummary[];
  locale: string;
  catalog: MessageCatalog;
  onPickUp(id: string): void;
  /** The question whose Pick up is opening the ask page (its button shows the spinner); null: none. */
  pickingUp: string | null;
  onDelete(item: SavedQuestionSummary): void;
}>) {
  const ids = useId();
  const [all, setAll] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const showedAll = useRef(false);
  useEffect(() => {
    if (!all || !showedAll.current) return;
    showedAll.current = false;
    list.current?.querySelectorAll<HTMLElement>("[data-saved-pick-up]")[SAVED_QUESTION_LIMITS.shown]?.focus();
  }, [all]);
  if (items.length === 0) return null;
  const shown = all ? items : items.slice(0, SAVED_QUESTION_LIMITS.shown);
  return (
    <aside className="mq-side tray" aria-labelledby={`${ids}-title`} data-not-started="">
      <div className="trayTop">
        <h2 className="h-sec row nowrap" id={`${ids}-title`}><Tile icon="pencil" kind="ask" size="sm" /><span>{t(catalog, "v4.saved.title")}</span></h2>
      </div>
      <ul ref={list} className="cards mq-drafts">
        {shown.map((item, at) => (
          <li key={item.id} className="card tight mq-draft" data-saved-line="" data-saved-id={item.id}>
            <h3 className="q" id={`${ids}-q${at}`} dir="auto" title={item.question}><V4TitleFade text={item.question} lines={2} /></h3>
            <div className="mq-acts">
              <span className="sm mut"><InOwnZone>{dayOf(item.saved_at, locale)}</InOwnZone></span>
              <span className="row g8 nowrap">
                <button type="button" className="btn out sm" data-saved-pick-up="" aria-describedby={`${ids}-q${at}`} aria-busy={pickingUp === item.id ? "true" : undefined} onClick={() => onPickUp(item.id)}>
                  {t(catalog, "v4.saved.pickUp")}<BusyMark on={pickingUp === item.id} />
                </button>
                <button type="button" className="btn quiet sm" data-saved-delete="" aria-describedby={`${ids}-q${at}`} onClick={() => onDelete(item)}>
                  {t(catalog, "v4.saved.delete")}
                </button>
              </span>
            </div>
          </li>
        ))}
      </ul>
      {all || items.length <= SAVED_QUESTION_LIMITS.shown ? null : (
        <button type="button" className="btn quiet sm mq-all" onClick={() => {
          showedAll.current = true;
          setAll(true);
        }}>
          {t(catalog, "v4.saved.showAll", { count: items.length })}
        </button>
      )}
    </aside>
  );
}

/**
 * The one sentence after a private debate was deleted from its page, from the address's `deleted` part (lib/v4/allMaps.ts). The page
 * leaves the address as it is (it writes nothing to the browser), so a reload says it again, which stays true.
 */
function DeletedLine({ news, catalog }: Readonly<{ news: DeletedNews; catalog: MessageCatalog }>) {
  return (
    <div data-maps-deleted={news}>
      <Note kind="tell" role="status">{t(catalog, DELETED_NEWS_KEY[news])}</Note>
    </div>
  );
}

/** The widths of a waiting card's lines, as the library's outline of a list on its way draws them (components/LibraryLists.tsx). */
const WAITING_LINES: readonly (readonly [height: number, width: string])[] = [[18, "82%"], [18, "54%"], [12, "64%"], [12, "30%"]];
/** The outline's cards: enough to fill a phone's window and a desk's. */
const WAITING_CARDS = 5;
/** One of them with the gap under it, and what a page has above and below its list (px; 20-lists-report.css `.lb-wait`, app.css `.cards`, `.main`). */
const WAITING_CARD_ROOM = 160;
const AROUND_THE_LIST = 190;

/** How many cards the outline has: on the way back to a list, as many as fill its height, so the place scrolled to is never an empty page. */
function waitingCards(height: number | null): number {
  return height === null ? WAITING_CARDS : Math.max(WAITING_CARDS, Math.floor((height - AROUND_THE_LIST) / WAITING_CARD_ROOM));
}

/**
 * The list before it is known: the outline of its cards, standing still (the library's own outline, `.lb-wait`), in the list's
 * column, so a card that arrives is as wide as its outline was. A screen reader hears `says` once, the words the plain
 * waiting line said. `height`: how tall the page is held, on the way back to a list.
 */
function ListOutline({ says, height }: Readonly<{ says: string; height: number | null }>) {
  return (
    <div className="split mq-split">
      <div className="lb-wait" data-maps-waiting="">
        <p className="sr" role="status">{says}</p>
        <ul className="cards" aria-hidden="true">
          {Array.from({ length: waitingCards(height) }, (_, card) => (
            <li key={card} className="card lb-card">
              {WAITING_LINES.map(([height, width], line) => <span key={line} className="sk" style={{ height, width }} />)}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** How tall each drawing of the page was when it was last seen, by the name its server gave it. Numbers alone: nothing of a list is held. */
const heights = new Map<string, number>();

/**
 * How far each drawing's list was opened when the person left it ("Show more"), and which of its digs had been found kept off their public
 * page, by the same name, so that the way back to it is the list they left: as long, and with no card leaving it a moment later. In this tab's
 * memory alone, as the heights are, and only ever used for the session it was found in: another session's are dropped as the next list is kept.
 */
type LeftList = Readonly<{ session: string; want: number; keptOff: ReadonlyMap<string, KeptOff> }>;
const leftLists = new Map<string, LeftList>();

/** The session this browser holds, as a mark; null on the server, and when there is none to read: then nothing is kept. */
function sessionHeld(): string | null {
  return typeof document === "undefined" ? null : homeSessionMark(heldSessionCookie());
}

function leftListOf(drawing: string | null, session: string | null): LeftList | null {
  const left = drawing === null ? undefined : leftLists.get(drawing);
  return left !== undefined && left.session === session ? left : null;
}

function keepList(drawing: string, list: LeftList): void {
  for (const [name, other] of leftLists) if (other.session !== list.session) leftLists.delete(name);
  leftLists.set(drawing, list);
}

/** As tall as the list was before the person left it, while a drawing the router kept is read again; nothing otherwise. */
function heldOpen(minHeight: number | null): CSSProperties | undefined {
  return minHeight === null ? undefined : { minHeight: `${minHeight}px` };
}

/**
 * The whole page while its gates still check in the browser (AuthGate's `checkingView`): the title, the sentence about a debate
 * just deleted, and the list's outline, exactly as the page itself waits for its list, so the three waits are one look.
 */
function AllMapsWaiting({ catalog, says, deleted, minHeight }: Readonly<{
  catalog: MessageCatalog; says: string; deleted: DeletedNews | null; minHeight: number | null;
}>) {
  return (
    <div className="main mq-page mq-wait" data-rl-page="" aria-busy="true" style={heldOpen(minHeight)}>
      <div className="pageHead"><h1 className="h-page">{t(catalog, "v4.maps.title")}</h1></div>
      {deleted === null ? null : <DeletedLine news={deleted} catalog={catalog} />}
      <ListOutline says={says} height={minHeight} />
    </div>
  );
}

/** How long the list waits for the private copies' read once its own is in (ms): they stand above it, and would push it down. */
const COPIES_WAIT_MS = 600;

type FirstLists = Pick<AllMapsFirstScreen, "shelf" | "keptOff" | "saved" | "copies">;

function AllMapsView({ catalog, locale, deleted, privateCopyOn, first, drawing, kept: keptDrawing }: Readonly<{ catalog: MessageCatalog; locale: string;
  deleted: DeletedNews | null; privateCopyOn: boolean;
  /** The lists as the page's server read them, for this view's first life only: it takes them and empties the holder as it goes. */
  first: RefObject<FirstLists | null>;
  /** The name of the drawing on the page, under which its height is kept for a way back; null: none. */
  drawing: string | null;
  /** The router kept this drawing (Back, Forward) and the list was as tall as this: it waits that tall, and comes back with no entrance. */
  kept: Readonly<{ height: number | null }> | null;
}>) {
  const [served] = useState(() => first.current);
  useEffect(() => () => { first.current = null; }, [first]);
  // Whose list this is, for as long as the view stands, and how that person left it if they come back to it.
  const [session] = useState(sessionHeld);
  const [left] = useState(() => leftListOf(drawing, session));
  const [want, setWant] = useState(left?.want ?? ALL_MAPS_STEP);
  const shelf = useMapShelf({ enabled: true, want, catalog });
  // The server's read stands for the list until the read made here is in, and never after it.
  const [servedShelf, setServedShelf] = useState(served?.shelf ?? null);
  const ownShelfIn = shelf.load.status === "READ";
  useEffect(() => {
    if (ownShelfIn) setServedShelf(null);
  }, [ownShelfIn]);
  const standsIn = servedShelf !== null && !ownShelfIn;
  const load: ShelfLoad = useMemo(
    () => (servedShelf !== null && !ownShelfIn ? { status: "READ", read: servedShelf } : shelf.load), [servedShelf, ownShelfIn, shelf.load]
  );
  // The read that only confirms the server's list does not put "Show more" off; one the person asked for does.
  const busy = shelf.busy && !(standsIn && want === ALL_MAPS_STEP);
  const { retry, readAt } = shelf;
  const go = useGo();
  const keptOffId = useId();
  const [picked, setPicked] = useState<string | null>(null);
  const main = useRef<HTMLDivElement>(null);
  const cardLinks = (): HTMLElement[] => [...(main.current?.querySelectorAll<HTMLElement>("[data-maps-list] .mq-card .cardLink") ?? [])];
  const maps = load.status === "READ" ? load.read.maps : [];
  // A dig on a public debate that was kept private is shown apart, after the list, with why.
  const kept = useKeptOff(maps, readAt, served?.keptOff ?? null, left?.keptOff ?? null);
  useEffect(() => {
    if (drawing !== null && session !== null) keepList(drawing, { session, want, keptOff: kept });
  }, [drawing, session, want, kept]);
  const listed = useMemo(() => maps.filter((map) => !kept.has(map.runId) || !mayBeKeptOff(map)), [maps, kept]);
  const keptOff = useMemo(() => maps.filter((map) => kept.has(map.runId) && mayBeKeptOff(map)), [maps, kept]);
  // Keyboard audit 2026-11-12 (V4A-12): "Show more" is off while it reads (and goes when nothing more is left); once the
  // cards come, focus goes to the first new one, the thing asked for, unless the person has moved on meanwhile.
  const moreFrom = useRef<number | null>(null);
  // Where the cards "Show more" brought begin in the list (as many as stood there at the first press): they rise at once.
  const [addedFrom, setAddedFrom] = useState<number | null>(null);
  const shownCount = listed.length;
  // Before the browser paints them: a first new card that is outside the window is brought in with the cards, not a frame later.
  useBrowserLayoutEffect(() => {
    const from = moreFrom.current;
    if (from === null || shownCount <= from) return;
    moreFrom.current = null;
    if (focusIsLost()) cardLinks()[from]?.focus();
  }, [shownCount]);
  const { list: saved, gone: savedGone, back: savedBack, answered: savedAnswered } = useOwnSavedList(true, served?.saved ?? null);
  const { waiting, deleteSaved, undoDelete, holdDelete } = useSavedDeletes({
    client: contractClient,
    onGone: savedGone,
    onBack: savedBack,
    lines: main,
    // The last kept question went with focus on its note: the control just before where the block was ("Show more", else
    // the last map), or the page's own content on a page with no map.
    whenEmpty: () => main.current?.querySelector<HTMLElement>("[data-maps-more]:not(:disabled)") ?? cardLinks().at(-1) ?? main.current
  });
  // A question waiting out its Delete is not listed (Undo brings it back).
  const notStarted = useMemo(() => saved.filter((one) => !waiting.some((held) => held.item.id === one.id)), [saved, waiting]);
  const tray = (
    <NotStarted items={notStarted} locale={locale} catalog={catalog} onPickUp={(id) => {
      if (go.pending) return;
      setPicked(id);
      go.push(pickUpHref(id));
    }} pickingUp={go.pending ? picked : null} onDelete={deleteSaved} />
  );
  // Read once here, in the view that stays mounted whether or not the list sits beside the tray, so the cards never blink or read twice.
  const ownCopies = usePrivateCopyList(privateCopyOn);
  // As the list: the server's read of the copies stands until the read made here is in.
  const [servedCopies, setServedCopies] = useState(privateCopyOn ? served?.copies ?? null : null);
  const ownCopiesIn = ownCopies.read !== null;
  useEffect(() => {
    if (ownCopiesIn) setServedCopies(null);
  }, [ownCopiesIn]);
  const copies = useMemo(() => ({ read: ownCopies.read ?? servedCopies, retry: ownCopies.retry }), [ownCopies.read, ownCopies.retry, servedCopies]);
  // A person whose runs read so far are only digs of their private copies has copies, not nothing, even when the copies' own list is not here.
  const hasCopies = (copies.read?.kind === "READ" && copies.read.list.copies.length > 0) || (load.status === "READ" && load.read.copyDigs === true);
  // While the copies' read has not answered, the empty statement waits: a person with copies is never told, even briefly, they have nothing.
  const copiesAnswered = !privateCopyOn || copies.read !== null;
  // The page's first wait, when the browser reads the list itself: the outline stands until the list is in, and a little longer for the
  // private copies, which stand above it. So the tray of questions not started yet, one quick read, never paints under the title
  // and is then thrown down by the list, and the copies never push a list that was already read. Only the first wait: a later
  // "Try again" keeps the page and says "Loading…" in the list's place, as before.
  const [copiesLate, setCopiesLate] = useState(false);
  const listIn = load.status !== "LOADING";
  useEffect(() => {
    if (!listIn || copiesAnswered) return undefined;
    const timer = setTimeout(() => setCopiesLate(true), COPIES_WAIT_MS);
    return () => clearTimeout(timer);
  }, [listIn, copiesAnswered]);
  const ready = listIn && (copiesAnswered || copiesLate);
  // With the server's list the page never waits: it opens on the list.
  const [begun, setBegun] = useState(() => served !== null && served.shelf !== null);
  useEffect(() => {
    if (ready) setBegun(true);
  }, [ready]);
  const outlined = !begun && !ready;
  // On the way back the page keeps the height it had until the questions not started yet are read too: on a phone they stand under the list,
  // and a page shorter without them for a moment took a person at its foot up with it.
  const held = outlined || (keptDrawing !== null && !savedAnswered);
  // How tall the page is with its list, kept by the drawing's name for the way back to it (Back restores the scroll into that room).
  useEffect(() => {
    const page = main.current;
    if (outlined || drawing === null || page === null || typeof ResizeObserver === "undefined") return undefined;
    const watch = new ResizeObserver(() => {
      // As the person leaves, the page is taken off before this watch is, and is told of once more, as no height at all: that one is not kept.
      if (page.offsetHeight > 0) heights.set(drawing, page.offsetHeight);
    });
    watch.observe(page);
    return () => watch.disconnect();
  }, [outlined, drawing]);
  const list = (
    <div className="stack g24">
      <PrivateCopies copies={copies} catalog={catalog} locale={locale} />
      {load.status === "LOADING" ? <p className="t2" role="status">{t(catalog, "v4.common.loading")}</p> : null}
      {load.status === "FAILED" ? (
        <p className="t2" role="status">
          {t(catalog, "v4.maps.failed")}{" "}
          <button type="button" className="link" onClick={retry}>{t(catalog, "v4.common.retry")}</button>
        </p>
      ) : null}
      {/* A person with private copies but no question of their own is not told they have nothing: only the way to ask. */}
      {load.status === "READ" && maps.length === 0 && hasCopies ? (
        <p data-maps-ask-only=""><Link className="btn cta" href="/debates">{t(catalog, "v4.maps.ask")}<PendingMark /></Link></p>
      ) : null}
      {load.status === "READ" && maps.length === 0 && !hasCopies && copiesAnswered ? (
        <div className="rise">
          <Says icon="chat" kind="ask" h="h-sec" title={t(catalog, "v4.maps.empty")}
            acts={<Link className="btn cta" href="/debates">{t(catalog, "v4.maps.ask")}<PendingMark /></Link>} />
        </div>
      ) : null}
      {listed.length > 0 ? (
        // A list that comes back after Back takes its outline's place as it is: the entrance is for a page that opens.
        <ul className={cx("cards", keptDrawing === null && "rise")} data-maps-list="">
          {listed.map((map, at) => (
            <QuestionCard key={map.runId} map={map} lead={at === 0} catalog={catalog} locale={locale} added={addedFrom !== null && at >= addedFrom} />
          ))}
        </ul>
      ) : null}
      {keptOff.length > 0 ? (
        <section className="stack g12" aria-labelledby={keptOffId} data-maps-kept-off="">
          <h2 className="h-sec" id={keptOffId}>{t(catalog, "v4.maps.keptOff")}</h2>
          <ul className="cards">
            {keptOff.map((map) => <QuestionCard key={map.runId} map={map} lead={false} catalog={catalog} locale={locale} kept={kept.get(map.runId) ?? null} />)}
          </ul>
        </section>
      ) : null}
      {load.status === "READ" && load.read.more ? (
        <button type="button" className="btn out" data-maps-more="" disabled={busy} aria-busy={busy} onClick={() => {
          moreFrom.current = shownCount;
          setAddedFrom((from) => from ?? shownCount);
          setWant((value) => value + ALL_MAPS_STEP);
        }}>
          {t(catalog, "v4.maps.more")}
        </button>
      ) : null}
    </div>
  );
  return (
    // UI-4: the site layout already holds the page's one <main>. Keyboard audit 2026-11-12 (CHR1-4): the skip link comes here.
    <div ref={main} className={cx("main mq-page", outlined && "mq-wait")} id="page-content" tabIndex={-1} data-rl-page=""
      aria-busy={outlined ? "true" : undefined} style={held ? heldOpen(keptDrawing?.height ?? null) : undefined}>
      <div className="pageHead"><h1 className="h-page">{t(catalog, "v4.maps.title")}</h1></div>
      {deleted === null ? null : <DeletedLine news={deleted} catalog={catalog} />}
      {/* 20-lists-report.js MyQuestions: the list keeps its column beside the tray's, also with no question waiting there; only
          a page with nothing at all (MyQuestionsEmpty) is one column. */}
      {outlined ? <ListOutline says={t(catalog, "v4.common.loading")} height={keptDrawing?.height ?? null} />
        : notStarted.length > 0 || maps.length > 0 ? <div className="split mq-split">{list}{tray}</div> : list}
      {/* Design Document v2 (18b): any Delete's shared Undo note (as on the ask page), after the block. */}
      <V4SavedDeleteNotes waiting={waiting} catalog={catalog} onUndo={undoDelete} onHold={holdDelete} />
    </div>
  );
}

/**
 * The server's first screen when this drawing may be shown: the gates' checks answered, drawn for the session this browser
 * holds, and never on this tab's screen before. A drawing the router kept is not shown again until it is read again
 * (lib/v4/pageKept.ts). On the server nothing of the browser is known, and the drawing is its own.
 */
function shownFirst(screen: AllMapsFirstScreen | null): AllMapsFirstScreen | null {
  if (screen === null || screen.checks === null) return null;
  const held = typeof document === "undefined" ? screen.session : homeSessionMark(heldSessionCookie());
  return held === screen.session && !drawnBefore(screen.name) ? screen : null;
}

export function V4AllMaps({ catalog, newDebateCatalog, locale, deleted = null, privateCopyOn = false, firstScreen = null }: Readonly<{
  catalog: MessageCatalog; newDebateCatalog: MessageCatalog; locale: string;
  /** A private debate the person just deleted from its page: the sentence that it is gone (or still being deleted). */
  deleted?: DeletedNews | null;
  /** Accepted and unused (the 5 Nov reading-level ruling). */
  initialLevel?: ReadingLevel | null;
  /** The website's own switch for private copies: on, the person's private copies are read and shown at the top. Absent: nothing. */
  privateCopyOn?: boolean;
  /** What the page's server read with the session cookie (lib/v4/allMapsFirstScreen.ts). Absent: everything is read in the browser. */
  firstScreen?: AllMapsFirstScreen | null;
}>) {
  // Decided once, as the page opens on this drawing: what the browser reads later is its own.
  const [shown] = useState(() => shownFirst(firstScreen));
  const [kept] = useState(() => (firstScreen !== null && drawnBefore(firstScreen.name) ? { height: heights.get(firstScreen.name) ?? null } : null));
  const first = useRef<FirstLists | null>(shown);
  const drawing = firstScreen?.name ?? null;
  useBrowserLayoutEffect(() => {
    if (drawing !== null) rememberDrawn(drawing);
  }, [drawing]);
  return (
    // The page's first element is this plain box, never the content's start itself. The router gives focus to the first element of a
    // page it has just opened, when that element can take focus, and the browser then scrolls it to the window's top: drawn by the
    // server, the content's start (which the skip link focuses) was that element, and a press on "My questions" scrolled the top bar away.
    <div data-maps-page="">
      <AuthGate catalog={newDebateCatalog} serverChecks={shown?.checks ?? undefined}
        // A person who came with a session waits in the list's own shape; a stranger gets the gate's plain line, then the way to sign in.
        checkingView={firstScreen?.cookie === true
          ? <AllMapsWaiting catalog={catalog} says={t(newDebateCatalog, "newDebate.checkingSession")} deleted={deleted} minHeight={kept?.height ?? null} />
          : undefined}>{() => (
        <V4OwnPageSession catalog={newDebateCatalog}>
          <AllMapsView catalog={catalog} locale={locale} deleted={deleted} privateCopyOn={privateCopyOn} first={first} drawing={drawing} kept={kept} />
        </V4OwnPageSession>
      )}</AuthGate>
    </div>
  );
}
