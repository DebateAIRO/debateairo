"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { CardGo, Mix, State, Tile } from "@/components/ui/kit";
import { howSureSentence } from "@/components/v4/V4TrustBar";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { readMapShelf, shelfCardHref, shelfDigHref, type DigLinkCache, type ShelfDig, type ShelfMap, type ShelfPause, type ShelfRead, type ShelfState } from "@/lib/v4/mapShelf";
import { stateWordText, whenText } from "@/lib/v4/stateWords";
import type { ReadingLevel } from "@/lib/v4/types";

/*
 * "Your maps" (owner pick ask-d5 B, 3 Nov 2026; lib/v4/mapShelf.ts reads it). On the ask page: the heading, the person's
 * newest questions as small cards — the question cut cleanly after two lines, one state word, the four-shade bar and a
 * "New" dot when the server gives them — each dig under its question in the person's own words, and "All my maps". The
 * "All my maps" view lists them further back, with "Show more". No counts anywhere. Nothing moves except the one slow
 * pulse of a map being looked into (none with reduced motion).
 * The owner's third round (5 Nov afternoon): the list and the page behind it are called "My questions" (the account
 * menu's word), and the link to that page reads "All my questions" (v4.maps.title, v4.maps.all).
 * The reading-level ruling (owner, 5 Nov): a debate keeps the level it was asked at, so no link here carries a level; the
 * level props are accepted and unused. Until the run read names the debate's own level (the server field), the map still
 * shows and digs at the account's level, which it reads itself: the same level these links carried before (the ask page
 * and All my maps held only the account's level). A debate's own links (its map and report, its digs) keep `?level=` until
 * that field lands (the report page's rule on its sibling branch), so a round trip never leans on the account.
 * The owner's answer to question 33 (5 Nov, A) and the fifth round (7 Nov): a dig the person made on someone else's public
 * page is a card of its own among the questions, "Dig: {its pick}" ("Dig: a closer look at a path" for a whole path),
 * opening the dig's own map (lib/v4/mapShelf.ts publicDigCardText).
 */

/** The ask page's shelf: this many questions. */
export const SHELF_MAX = 5;
/** Digs shown under a card (the newest); the rest are on the map itself. */
const SHELF_DIGS_MAX = 2;

/**
 * The address of "All my maps": a view of the ask page (`?maps=all`), so no new page route is needed. A level handed in is
 * accepted and unused (the 5 Nov reading-level ruling).
 */
export const ALL_MAPS_PARAM = "maps";
export function allMapsHref(_level?: ReadingLevel | null): string {
  return `/v4?${ALL_MAPS_PARAM}=all`;
}

export type ShelfLoad =
  | Readonly<{ status: "LOADING" }>
  | Readonly<{ status: "READ"; read: ShelfRead }>
  | Readonly<{ status: "FAILED" }>;

/**
 * The shelf for `want` questions, read once `enabled` (a signed-in person). A larger `want` reads further back and keeps
 * the cards shown meanwhile; the dig links already read are kept for the page's life (in memory only). `retry` reads again.
 */
export function useMapShelf(input: Readonly<{ enabled: boolean; want: number; catalog: MessageCatalog }>): Readonly<{
  load: ShelfLoad; busy: boolean; retry: () => void;
}> {
  const { enabled, want, catalog } = input;
  const [load, setLoad] = useState<ShelfLoad>({ status: "LOADING" });
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const cache = useRef<DigLinkCache>(new Map());
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setBusy(true);
    readMapShelf(want, catalog, { cache: cache.current }).then(
      (read) => { if (active) setLoad({ status: "READ", read }); },
      () => { if (active) setLoad((known) => (known.status === "READ" ? known : { status: "FAILED" })); }
    ).finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [enabled, want, catalog, attempt]);
  const retry = useCallback(() => {
    setLoad({ status: "LOADING" });
    setAttempt((value) => value + 1);
  }, []);
  return { load, busy, retry };
}

/** A clock time ("14:00"), with the day in front when it is not today: the one V4 clock form (lib/v4/stateWords.ts). */
function startedText(iso: string, locale: string): string {
  return whenText(iso, locale) ?? "";
}

/**
 * The one state word (wait-f13, map-f34, journey-f22): "Looking into it · Started 14:00", "Waiting", "Paused until
 * 1 December" (the month wall; "Ready to continue" once the new month has started), "Ready", "Didn't finish". WHOLE-12
 * (the wave-2 checks, 4 Nov): from the shared list itself (lib/v4/stateWords.ts) and the waiting card's "Started 14:00"
 * (journey-f16), so the shelf keeps no words of its own.
 */
export function shelfStateText(
  state: ShelfState, startedAt: string | null, catalog: MessageCatalog, locale: string, pause: ShelfPause | null = null
): string {
  switch (state) {
    case "PAUSED":
      return pause === null
        ? t(catalog, "v4.state.PAUSED.noDate")
        : stateWordText({ kind: "PAUSED", until: pause.until, canContinue: pause.canContinue }, catalog, locale);
    case "WORKING": {
      const word = stateWordText({ kind: "LOOKING" }, catalog, locale);
      const since = startedAt === null ? "" : startedText(startedAt, locale);
      return since === "" ? word : `${word} · ${t(catalog, "v4.wait.started", { time: since })}`;
    }
    case "WAITING":
      return stateWordText({ kind: "WAITING", startsAfter: null }, catalog, locale);
    case "READY":
      return stateWordText({ kind: "READY" }, catalog, locale);
    case "FAILED":
      return stateWordText({ kind: "DIDNT_FINISH" }, catalog, locale);
  }
}

/** The design's state line (kit.state) for a shelf state: its kind, its word, and the start time as its quiet extra. */
const STATE_KIND: Readonly<Record<ShelfState, "run" | "wait" | "done" | "bad">> = Object.freeze({
  WORKING: "run", WAITING: "wait", PAUSED: "wait", READY: "done", FAILED: "bad"
});
function ShelfStateLine({ state, startedAt, pause, catalog, locale }: Readonly<{
  state: ShelfState; startedAt: string | null; pause: ShelfPause | null; catalog: MessageCatalog; locale: string;
}>) {
  if (state === "WORKING") {
    const since = startedAt === null ? "" : startedText(startedAt, locale);
    // The leading space keeps "Started 14:00" a word of its own for a screen reader; the state's row draws nothing for it.
    return (
      <State kind="run" className="state run a4ShelfState" data-state={state} extra={since === "" ? undefined : ` ${t(catalog, "v4.wait.started", { time: since })}`}>
        {stateWordText({ kind: "LOOKING" }, catalog, locale)}
      </State>
    );
  }
  return <State kind={STATE_KIND[state]} className={`state ${STATE_KIND[state]} a4ShelfState`} data-state={state}>{shelfStateText(state, startedAt, catalog, locale, pause)}</State>;
}

/**
 * A dig under its question: a small fact with the blue tile (we are telling you), a link of its own to its question's map with the dig
 * open (lib/v4/mapShelf.ts shelfDigHref); a screen reader hears the question it belongs to with it.
 */
function DigLine({ dig, questionRunId, questionId, catalog, locale }: Readonly<{
  dig: ShelfDig; questionRunId: string; questionId: string; catalog: MessageCatalog; locale: string;
}>) {
  return (
    <li>
      <Link className="fact ak-dig a4ShelfDig" href={shelfDigHref(questionRunId, dig.openAt)} aria-describedby={questionId}>
        <Tile icon="search" kind="tell" size="sm" />
        <span className="stack g4">
          <span className="sm t2 a4ShelfDigText" dir="auto" data-ai-generated="true">
            {t(catalog, dig.more ? "v4.maps.digMore" : "v4.maps.dig", { pick: dig.pick })}
          </span>
          <ShelfStateLine state={dig.state} startedAt={null} pause={dig.pause} catalog={catalog} locale={locale} />
        </span>
      </Link>
    </li>
  );
}

/**
 * A question on the shelf is a living card (the redesign, 10-ask.js): the question with its open mark, the four-shade bar
 * when known, its state line with "Open the map" said under the hand, then its digs. The question is the card's stretched
 * link; each dig is a link of its own above it. The a4Shelf* classes are hooks, styled by nothing.
 */
function MapCard({ map, catalog, locale, digsMax }: Readonly<{
  map: ShelfMap; catalog: MessageCatalog; locale: string; digsMax: number;
}>) {
  const bar = map.bar;
  const questionId = useId();
  return (
    <li className="card tight a4ShelfItem">
      <span className="row between top nowrap g16">
        {/* Art. 50(2), the owner's "Never mark the question": the person's own question is never marked as AI text. A public dig's
            card ("Dig: {its pick}") keeps its mark, as a dig's line under a card does (who wrote the pick is not known here). */}
        <Link className="q grow ak-q2 cardLink a4ShelfCard a4ShelfQuestion" href={shelfCardHref(map)} dir="auto" id={questionId}
          data-ai-generated={map.kind === "PUBLIC_DIG" ? "true" : undefined} {...(map.kind === "PUBLIC_DIG" ? { "data-shelf-public-dig": "" } : {})}>
          {map.question}
        </Link>
        <CardGo />
      </span>
      {/* A public dig's card is marked with the question of the public debate it was made on (that page's author's own words). */}
      {map.kind !== "PUBLIC_DIG" || map.mainQuestion === null ? null : (
        <span className="sm t2 a4ShelfOn" dir="auto" data-shelf-dig-on="">{t(catalog, "v4.maps.digOn", { question: map.mainQuestion })}</span>
      )}
      {bar === null ? null : (
        <span className="a4ShelfBar" role="img" aria-label={t(catalog, "v4.bar.label", { counts: howSureSentence(bar, catalog) })}>
          <Mix sure={bar.SURE} cased={bar.SURE_FOR_CASE} argued={bar.STILL_ARGUED} fell={bar.DIDNT_HOLD} />
        </span>
      )}
      <span className="row between g8 a4ShelfMeta">
        <span className="row g8">
          <ShelfStateLine state={map.state} startedAt={map.startedAt} pause={map.pause} catalog={catalog} locale={locale} />
          {map.changed ? <span className="tag tell a4ShelfNew">{t(catalog, "v4.maps.new")}</span> : null}
        </span>
        <span className="cardMore sm b" aria-hidden="true">{t(catalog, "v4.phone.openMap")}</span>
      </span>
      {map.digs.length === 0 ? null : (
        <ul className="ak-digs a4ShelfDigs">
          {map.digs.slice(0, digsMax).map((dig) => <DigLine key={dig.runId} dig={dig} questionRunId={map.runId} questionId={questionId} catalog={catalog} locale={locale} />)}
        </ul>
      )}
    </li>
  );
}

export function MapList({ maps, catalog, locale, digsMax }: Readonly<{
  maps: readonly ShelfMap[]; catalog: MessageCatalog; locale: string;
  /** Accepted and unused (the 5 Nov reading-level ruling). */
  level?: ReadingLevel | null;
  digsMax: number;
}>) {
  return (
    <ul className="cards a4ShelfList">
      {maps.map((map) => <MapCard key={map.runId} map={map} catalog={catalog} locale={locale} digsMax={digsMax} />)}
    </ul>
  );
}

/** The ask page's "My questions": shown once read with at least one map; quiet when there is none or the read failed. */
export function V4MapShelf({ load, catalog, locale }: Readonly<{
  load: ShelfLoad; catalog: MessageCatalog; locale: string;
  /** Accepted and unused (the 5 Nov reading-level ruling: no link carries a level). */
  level?: ReadingLevel | null;
}>) {
  const headingId = useId();
  if (load.status !== "READ" || load.read.maps.length === 0) return null;
  return (
    <section className="stack g12 a4Shelf" aria-labelledby={headingId}>
      <div className="row between">
        <h2 id={headingId} className="h-sec ak-head a4ShelfTitle"><Tile icon="map" kind="pair" size="sm" />{t(catalog, "v4.maps.title")}</h2>
        <Link className="link sm a4ShelfAll" href={allMapsHref()}>{t(catalog, "v4.maps.all")}</Link>
      </div>
      <MapList maps={load.read.maps} catalog={catalog} locale={locale} digsMax={SHELF_DIGS_MAX} />
    </section>
  );
}
