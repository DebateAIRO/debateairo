"use client";

import { Fragment, useEffect, useId, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { openPointPathOf, type CarryOnPart, type RunPathPointState } from "@debateai/contract";
import { t, tPlural, type MessageCatalog } from "@/lib/i18n/translate";
import { ownWords, sameItemText } from "@/lib/v4/askText";
import { CARRY_ON_BUILT } from "@/lib/v4/carryOn";
import {
  cardLabel,
  digGround,
  digIsWorking,
  digOutcome,
  openLeftCount,
  pathHolds,
  pathOutcome,
  type DigOutcome,
  type DigResult
} from "@/lib/v4/mapLooks";
import { findOpenQuestion, isFinishedRewrite, openQuestionsOf, rewriteDelayed } from "@/lib/v4/mapModel";
import { digPauseCardLine, pauseOfDig } from "@/lib/v4/monthPause";
import { answerHoldsWithheld } from "@/lib/v4/sameCompanyDig";
import { useMapKeys } from "@/lib/v4/useMapKeys";
import type { DigView, TrustWord, V4Branch, V4Map, V4MoreItem, V4OpenQuestion, V4Path, V4Selection } from "@/lib/v4/types";
import type { PickRefusal } from "@/lib/v4/suggestions";
import {
  digsApart, pickName, DigHereTooLeaf, pickReasonPlaces, PickRoom, refusalLine, SuggestionLeaves, V4PickReason, type PickGroup, type PickReasonPlace, type V4DigChoice
} from "./V4DigSuggest";
import { useDigSeeds, V4DigSeedLeaves } from "./V4DigSeed";
import { V4RewriteCardNote } from "./V4PathRewrite";
import { DigResultWord } from "./V4DigGaveBack";
import { partSettledKey, SAME_COMPANY_MEANING_KEY } from "@/lib/v4/oneCompany";
import { digViewResult } from "@/lib/v4/digResult";
import { textLangOf } from "@/components/debateTextLang";
import { V4PathDecides, V4PathSettledList } from "./V4EndGame";
import { V4TrustBar } from "./V4TrustBar";
import { PathLineFoldHost, usePathLineFold } from "./V4PathLineFold";
import { CardGo, I, State, Tile, cx } from "@/components/ui/kit";
import { wordsOfMap } from "@/lib/v4/trust";

/*
 * V4 initial (2026-10-28): the map (row D, D3 prototype) as a left-to-right tree drawn with plain HTML and CSS
 * borders: the question, then one card per path, then each path's open questions and digs. Purely presentational:
 * the page owns the data, the selection, the picks and the digs. W4-6 (dig model revision, draft 5.5): a path a dig
 * rewrote shows its new text and one line about its rewrite (the panel shows the rest), a path higher up the mark "A dig
 * further down changed part of this.", and a dig's card says what became of it.
 * V4 screen review (owner picks of 3 Nov, OWNER-PICKS-2026-11-03.md):
 *   - journey-f2 / map-d5: one look per state (lib/v4/mapLooks.ts): open ground is hatched with the word "Open" and is the
 *     only place the star sits; a dig at work is hatched with a slow pulse ring, "Looking into it"; the paths a dig opened
 *     are dashed, "New · your dig opened this"; everything settled is a solid card with its four-shade bar.
 *   - r2-20 A / map-f25 / journey-f11: no outcome tags ("Held up", "Partly held", "Set aside"): each path shows its bar and
 *     its one trust word; a finished dig earns one of three result tags (Corrected, Added to, Confirmed), shown on the path
 *     it changed until it is opened, in place of the "New" dot; a confirmed path that holds gets a small "Holds" seal.
 *   - dig-d4 B: the first time a result is seen the card turns over once and its bar slides to the new shares.
 *   - map-f28: no counts on the cards (the one approved count lives in the rail); "+N more" behind folded leaves stays.
 *   - map-f29 / dig-f20: a dig is titled by its first pick's own words, marked as AI text only when an AI wrote them.
 *   - map-d3 / map-f22: `fold` (laptops, 1100-1439 px): only the opened path unfolds its leaves, the others show a small
 *     "Open ground" mark; on every width at most about 12 cards show, the star, picks and digs at work first, and nothing
 *     is hidden without a visible sign ("+N more", the mark, the hint that the map goes on to the right).
 *   - map-f10: the map is one keyboard stop, moved with the arrow keys (lib/v4/useMapKeys.ts); each card says its level.
 * V4 start step, Task 61 (spec 2026-11-03 §2 items 7 and 8):
 *   - r2-1 A: on the map it is a "path", as on the choosing step ("A path the AIs looked into", "No paths to show yet.");
 *     each path card still shows what it asks in one line, its title.
 *   - wait-d1, journey-f1, map-d2: a chosen path has one card (V4PathCard) for the wait and for the answer, on the tree, the
 *     outline and the phone's rows, so nothing changes look when its answer lands. Being looked into, it wears journey-f2's
 *     "being looked into" look (its ring pulses only while the AIs work), says "Looking into it" with its step line, and its
 *     quiet dots (V4PathDots) have their own button beside the card's; filled in, the settled look with its answer so far, its
 *     bar and its trust word; a path that could not finish says so, with no bar. Its tag says who made it, never "You picked".
 *   - map-f4: no made-up path: a map with no path draws no path column. "+ N more to explore" sits under the paths.
 *   - wait-f16: the carry-on line (V4CarryOnLine), shown only once the behaviour is built (lib/v4/carryOn.ts).
 * V4 start step, Task 62: the first card of a path debate shows its question as it was sent, the answers sentences in it
 * (r2-8, answer Q17); a selection that left the map opens the part right above it (resolveSelectionNear, map-f4).
 */

/** Titles on cards: AI text cut on a word boundary at about 70 characters; the panel shows the full text. */
export function shortText(text: string, max = 70): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  let cut = clean.slice(0, max);
  const space = cut.lastIndexOf(" ");
  if (space > max / 2) cut = cut.slice(0, space);
  return `${cut.replace(/[\s,;:.\-–—]+$/u, "")}…`;
}

/** What a selection points at. A selection that no longer exists falls back to the question itself. */
export type ResolvedSelection =
  | Readonly<{ kind: "root" }>
  | Readonly<{ kind: "path"; path: V4Path }>
  | Readonly<{ kind: "open"; question: V4OpenQuestion; path: V4Path | null }>
  | Readonly<{ kind: "dig"; dig: DigView; home: DigHome }>
  /** Task 61: "+ N more to explore", the menu paths the person left out before Start. */
  | Readonly<{ kind: "more"; items: readonly V4MoreItem[] }>;

/**
 * Where a dig hangs on the map: under the path its open questions belong to, else under the question. On the owner's map of a
 * public debate, a dig on a card under the main question whose path the page added hangs under that added path (the card itself
 * is gone from the map, V4Path.added).
 */
export type DigHome = Readonly<{ path: V4Path | null }>;

export function digHome(map: V4Map, dig: DigView): DigHome {
  for (const id of dig.link.openQuestionIds) {
    const question = findOpenQuestion(map, id);
    if (question !== null) {
      return { path: question.pathId === null ? null : map.paths.find((path) => path.id === question.pathId) ?? null };
    }
    const pathId = id.startsWith("path:") ? id.slice("path:".length) : id;
    // A dig of a narrower point a dig left open ("open:<path ref>") lands on that path.
    const openUnder = openPointPathOf(id);
    const path = map.paths.find((candidate) => candidate.id === pathId || candidate.added?.place === id
      || (openUnder !== null && (candidate.positionRef ?? candidate.id) === openUnder));
    if (path !== undefined) return { path };
  }
  return { path: null };
}

/** The dig that is looking (or looked) into this open question; a dig that did not finish no longer covers it. */
export function digFor(question: V4OpenQuestion, digs: readonly DigView[]): DigView | null {
  return digs.find((dig) => dig.state !== "FAILED" && dig.link.openQuestionIds.includes(question.id)) ?? null;
}

export function resolveSelection(map: V4Map, digs: readonly DigView[], selected: V4Selection): ResolvedSelection {
  if (selected.startsWith("path:")) {
    const id = selected.slice("path:".length);
    const path = map.paths.find((candidate) => candidate.id === id);
    if (path !== undefined) return { kind: "path", path };
  } else if (selected.startsWith("open:")) {
    const question = findOpenQuestion(map, selected.slice("open:".length));
    if (question !== null) {
      const path = question.pathId === null ? null : map.paths.find((candidate) => candidate.id === question.pathId) ?? null;
      return { kind: "open", question, path };
    }
  } else if (selected.startsWith("dig:")) {
    const childRunId = selected.slice("dig:".length);
    const dig = digs.find((candidate) => candidate.link.childRunId === childRunId);
    if (dig !== undefined) return { kind: "dig", dig, home: digHome(map, dig) };
  } else if (selected === "more") {
    const items = map.more ?? [];
    if (items.length > 0) return { kind: "more", items };
  }
  return { kind: "root" };
}

/** The path a resolved selection sits on: the path itself, the path its open question or dig hangs under, else none. */
export function pathIdOf(resolved: ResolvedSelection): string | null {
  if (resolved.kind === "path") return resolved.path.id;
  if (resolved.kind === "open") return resolved.path?.id ?? null;
  if (resolved.kind === "dig") return resolved.home.path?.id ?? null;
  return null;
}

/**
 * V4 start step, Task 62 (map-f4, "Kept where you were"): what a selection opens on the map as drawn now. A selection still
 * on the map opens itself. One that left it opens the part right above it: an open question or a dig that is gone opens the
 * path it was on (`lastPathId`, the path of the last selection that opened) while that path is still drawn, else the question;
 * anything else that is gone opens the question. `moved` says the selection gave way, so the page can say so once.
 */
export function resolveSelectionNear(map: V4Map, digs: readonly DigView[], selected: V4Selection, lastPathId: string | null):
  Readonly<{ resolved: ResolvedSelection; moved: boolean }> {
  const resolved = resolveSelection(map, digs, selected);
  if (resolved.kind !== "root" || selected === "root") return { resolved, moved: false };
  if ((selected.startsWith("open:") || selected.startsWith("dig:")) && lastPathId !== null) {
    const path = map.paths.find((candidate) => candidate.id === lastPathId);
    if (path !== undefined) return { resolved: { kind: "path", path }, moved: true };
  }
  return { resolved, moved: true };
}

/**
 * V4 start step, Task 62 (r2-8, owner answer Q17): the words of the map's first card. A path debate's question is shown as it
 * was sent, its answers sentences in it (never chips or pins): the whole line, its blank lines closed up. An R22 map keeps the
 * person's own words, cut at about 110 characters (a dig's line also names the debate it came from).
 */
export function firstCardQuestion(map: V4Map): string {
  if (map.phase === "RUN" || map.more !== undefined) return map.question.replace(/\s+/gu, " ").trim();
  return shortText(ownWords(map.question), 110);
}

/** The selection id a resolved selection stands for (so a stale id highlights the question card). */
export function selectionIdOf(resolved: ResolvedSelection): V4Selection {
  if (resolved.kind === "path") return `path:${resolved.path.id}`;
  if (resolved.kind === "open") return `open:${resolved.question.id}`;
  if (resolved.kind === "dig") return `dig:${resolved.dig.link.childRunId}`;
  if (resolved.kind === "more") return "more";
  return "root";
}

/** Open questions not yet covered by a dig, star first (the dig card stands in for a dug one). */
export function undugOpen(list: readonly V4OpenQuestion[], digs: readonly DigView[]): readonly V4OpenQuestion[] {
  const open = list.filter((question) => digFor(question, digs) === null);
  return [...open.filter((question) => question.star), ...open.filter((question) => !question.star)];
}

/**
 * What the main question's panel lists under "Where to dig from here": its own open questions, and the starred one when
 * it sits on a path (map-f14 / dig-f4: that panel's pinned button digs the picks only when it lists every one of them).
 */
export function rootPanelOpen(map: V4Map, digs: readonly DigView[]): readonly V4OpenQuestion[] {
  const star = openQuestionsOf(map).find((question) => question.star && question.pathId !== null);
  return undugOpen(star === undefined ? map.open : [...map.open, star], digs);
}

/**
 * The one approved count (row D): open questions that could still change the answer, each once (FIT-2). map-f26 (3 Nov):
 * a question leaves the count only when a dig comes back Confirmed or Corrected, never when a dig merely starts.
 */
export function openCount(map: V4Map, digs: readonly DigView[]): number {
  return openLeftCount(map, digs);
}

/** Does this dig come from the open questions of this group (a path, or the question's own list when null)? */
function digLivesIn(map: V4Map, dig: DigView, pathId: string | null): boolean {
  const list = pathId === null ? map.open : map.paths.find((path) => path.id === pathId)?.open ?? [];
  return dig.link.openQuestionIds.some((id) => (pathId !== null && id === `path:${pathId}`) || list.some((question) => question.id === id));
}

/**
 * The digs shown under one group. FIT-9: a dig shows under every group that holds one of its questions, so a point
 * argued under two paths keeps its dig card under both (its open card is hidden under both). A dig whose questions are
 * nowhere on the map any more hangs where digHome puts it.
 */
export function digsUnder(map: V4Map, digs: readonly DigView[], pathId: string | null): readonly DigView[] {
  return digs.filter((dig) => {
    if (digLivesIn(map, dig, pathId)) return true;
    const anywhere = digLivesIn(map, dig, null) || map.paths.some((path) => digLivesIn(map, dig, path.id));
    return !anywhere && (digHome(map, dig).path?.id ?? null) === pathId;
  });
}

/** A click that came from the keyboard (Enter or Space on a button) has no pointer detail. */
export function viaKeyboard(event: MouseEvent<HTMLElement>): boolean {
  return event.detail === 0;
}

export type MapPiecesProps = Readonly<{
  map: V4Map;
  digs: readonly DigView[];
  selected: V4Selection;
  changed: ReadonlySet<string>;
  picked: ReadonlySet<string>;
  onSelect: (selection: V4Selection, viaKeyboard: boolean) => void;
  onTogglePick: (openQuestionId: string) => void;
  catalog: MessageCatalog;
  /**
   * W3-4: choosing what to dig (V4DigSuggest.tsx): each path's suggestions, the one-path rule on every pick box, and
   * "Dig here too". Absent: the pieces draw as before W3-4.
   */
  choice?: V4DigChoice;
  /** W4-6: the page's language, for the dates on rewritten paths (absent: English). */
  locale?: string;
  /** dig-d4 B / map-d5: the cards whose one-time reveal plays now (lib/v4/useReveal.ts); absent: none. */
  reveal?: ReadonlySet<string>;
  /** map-d3 (laptops, 1100-1439 px): only the opened path unfolds its leaves; absent or false: every path shows them. */
  fold?: boolean;
  /**
   * public-d1 A (owner review, 3 Nov): the same map in read-only form, for a public debate's "Explore the map": no pick
   * boxes (nothing can be ticked or dug from the map itself); the cards still open. Absent or false: the own map.
   */
  readOnly?: boolean;
  /** V4 start step, Task 61: digging deeper into one chosen path (the path's one dig button, journey-f13's words). */
  onDigDeeper?: (pathId: string) => void;
  /** Task 61: digging into a "+ N more to explore" item, once the answer is ready. */
  onDigMore?: (item: V4MoreItem) => void;
  /**
   * Keyboard audit 2026-11-12 (V4B-M2): "Choose what to dig ›" was pressed under this path (it opens the path too); the page
   * brings the path's choices into view. Absent: it only opens the path.
   */
  onChooseWhat?: (pathId: string, viaKeyboard: boolean) => void;
  /** Task 61 (journey-d2): what the page draws right under the question's card, never inside it (the waiting card, the lines). */
  rootExtra?: ReactNode;
  /**
   * 12-map.js MapRunning: while the debate runs, the debate page's map has no question card: the question is the page's title
   * and the first column holds the waiting card alone (`rootExtra`). False there; absent or true: the card is drawn.
   */
  questionCard?: boolean;
  /**
   * Task 61: the AIs work now, so the paths being looked into pulse; false (or absent) while the run waits, holds or is paused,
   * and before the send: the rings stand still, the step lines and dots stay as they were.
   */
  running?: boolean;
  /**
   * A public page's map: what digs found under a path (their own paths), drawn as settled cards under it, after its open questions. Each
   * opens in the panel as `sub:<id>`. Absent: none (every own map).
   */
  subPaths?: (pathId: string) => readonly V4SubPath[];
  /** The question column's head: a public page names the question for every reader ("The question"). Absent: the owner's "Your question". */
  questionHead?: string;
  /**
   * The language the debate's own texts are in (a public page knows it): put on the question and on every AI text the map draws, so a
   * screen reader reads them in that language. Absent: none (the owner's map, read in the page's language).
   */
  textLang?: string;
}>;

export { textLangOf };

/** One path a dig found under a path, as a card under it: its id (`sub:<id>`), its line (AI text) and who dug it ("From …'s dig"). */
export type V4SubPath = Readonly<{ id: string; line: string; from: string }>;

/** The path a sub-path selection hangs under, when the page's map has it; null otherwise. */
export function subParentOf(pieces: Pick<MapPiecesProps, "map" | "subPaths" | "selected">): string | null {
  if (!pieces.selected.startsWith("sub:") || pieces.subPaths === undefined) return null;
  const id = pieces.selected.slice("sub:".length);
  return pieces.map.paths.find((path) => pieces.subPaths!(path.id).some((sub) => sub.id === id))?.id ?? null;
}

/**
 * A path a dig found under a path (a public page's map): a settled card with its short line and whose dig it came from, which opens it in
 * the panel. Its look is a dig's opened path (a sprout), plain.
 */
export function SubPathCard(props: Readonly<{ sub: V4SubPath; pieces: MapPiecesProps; selectedId: V4Selection; group: string; level: number; className?: string }>) {
  const { sub, pieces } = props;
  const id: V4Selection = `sub:${sub.id}`;
  const selected = props.selectedId === id;
  return (
    <button
      type="button"
      className={cx("card tight mp-sprout m4MapSprout m4MapSub", m4Ground("SETTLED"), selected && "on m4MapSelected", props.className)}
      data-rove=""
      data-row={`${id}@${props.group}`}
      data-parent={props.group}
      data-map-sub={sub.id}
      aria-current={selected ? "true" : undefined}
      onClick={(event) => pieces.onSelect(id, viaKeyboard(event))}
    >
      <span className="sm mut">{sub.from}</span>
      <span className="sm b m4MapSproutTitle" data-ai-generated="true" {...textLangOf(pieces.textLang)}>{shortText(cardLabel(sub.line), 70)}</span>
      <LevelWords level={props.level} catalog={pieces.catalog} />
    </button>
  );
}

/**
 * W3-4: whether an open question's pick box is closed: nothing can be dug from this map (the deepest level), or picks of
 * another path are waiting (owner Q-D1), or the plan's cap is reached. A picked box always stays open, to unpick it.
 */
export function pickClosed(question: V4OpenQuestion, picked: boolean, choice: V4DigChoice | undefined):
  Readonly<{ reason: PickRefusal | null }> | null {
  if (choice === undefined || picked) return null;
  if (!choice.canDig) return { reason: null };
  const reason = choice.refusalFor(question.pathId, true);
  return reason === null ? null : { reason };
}

/** The design's trust words (kit.tw): the class of each of the four words. */
export const TRUST_TW: Readonly<Record<TrustWord, string>> = Object.freeze({
  SURE: "t-sure", SURE_FOR_CASE: "t-case", STILL_ARGUED: "t-argued", DIDNT_HOLD: "t-failed"
});
/** The design's point dots (.mp-pts i): a ring while put forward, half closed while checked, ink once checked. */
const DOT_LOOK: Readonly<Record<RunPathPointState, string>> = Object.freeze({ PUT_FORWARD: "", BEING_CHECKED: "half ", CHECKED: "on " });
/** A sign no catalogue sentence holds, to cut a sentence around its slot. */
const SLOT = "\u2063\u2063";
/**
 * The design's visible "Pick to dig" beside a pick box: the words before the slot of the catalogue's "Pick to dig: {text}"
 * (in every language the slot comes last), without the colon.
 */
export function pickWord(catalog: MessageCatalog): string {
  const [before = ""] = t(catalog, "v4.suggest.pick", { text: SLOT }).split(SLOT);
  return before.replace(/[\s:\uFF1A]+$/u, "");
}
/** A catalogue line in parts where it has " · " (the design draws no middle dots: it shows the parts apart). */
export function lineParts(line: string): readonly string[] {
  return line.split(/\s+\u00B7\s+/u).map((part) => part.trim()).filter((part) => part.length > 0);
}

/** At most two open questions per card on the map; the selected and the picked ones are always shown. */
const SHOWN_OPEN = 2;
/** map-f22: at most about this many cards on screen at once (the owner's design limit, row D). */
export const MAP_CARD_LIMIT = 12;
/** On the tree and the outline a path shows at most this many of its suggestions (V4DigSuggest's own limit). */
const SUGGESTIONS_ON_MAP = 2;

export function NewDot(props: Readonly<{ catalog: MessageCatalog }>) {
  return <span className="tag tell m4MapNew">{t(props.catalog, "v4.map.new")}</span>;
}

/** map-f10: what a screen reader hears of a card's place in the tree ("level 2"). */
export function LevelWords(props: Readonly<{ level: number; catalog: MessageCatalog }>) {
  return <span className="sr">{t(props.catalog, "v4.map.level", { n: props.level })}</span>;
}

/** The outcomes said in a line of words, never as a tag. */
function hasTag(outcome: DigOutcome | null): outcome is DigResult {
  return outcome !== null && outcome !== "NOTHING_NEW" && outcome !== "UNCHANGED";
}

const RESULT_TAG_KEYS: Readonly<Record<DigResult, string>> = Object.freeze({
  CORRECTED: "v4.result.tag.CORRECTED",
  ADDED_TO: "v4.result.tag.ADDED_TO",
  CONFIRMED: "v4.result.tag.CONFIRMED"
});
const RESULT_CARD_KEYS: Readonly<Record<DigOutcome, string>> = Object.freeze({
  CORRECTED: "v4.result.card.CORRECTED",
  ADDED_TO: "v4.result.card.ADDED_TO",
  CONFIRMED: "v4.result.card.CONFIRMED",
  NOTHING_NEW: "v4.result.card.NOTHING_NEW",
  UNCHANGED: "v4.rewrite.state.NO_CHANGE"
});

/** journey-f11: one of the three result tags: the design's tag, its word never colour alone (dig-d4 A). */
export function ResultTag(props: Readonly<{ result: DigResult; catalog: MessageCatalog }>) {
  return <span className={`tag m4ResultTag m4ResultTag${props.result}`}>{t(props.catalog, RESULT_TAG_KEYS[props.result])}</span>;
}

/** r2-20 A: a path's one trust word, beside its bar. */
export function TrustWordTag(props: Readonly<{ path: V4Path; catalog: MessageCatalog }>) {
  const word = props.path.trust ?? null;
  if (word === null) return null;
  return <span className={`tw ${TRUST_TW[word]} m4MapTrust m4MapTrust${word}`}>{t(props.catalog, `v4.trust.${word}`)}</span>;
}

/** dig-d4 B: the small "Holds" seal on a path a dig confirmed, when the path holds. */
export function HoldsSeal(props: Readonly<{ catalog: MessageCatalog }>) {
  return <span className="tag line m4MapSeal"><I.tick />{t(props.catalog, "v4.result.holds")}</span>;
}

/**
 * What a path's card carries about its newest finished dig: the result tag while that news is unopened (in place of the
 * "New" dot), and the seal while a confirmed path holds.
 */
export function pathMarks(path: V4Path, digs: readonly DigView[], news: boolean): Readonly<{ tag: DigResult | null; seal: boolean }> {
  // A path whose dig gave back its result word carries that word instead (DigResultWord), never the older tags beside it.
  if (path.result !== undefined) return { tag: null, seal: false };
  const found = pathOutcome(path, digs);
  const outcome = found?.outcome ?? null;
  const tag = news && hasTag(outcome) ? outcome : null;
  return { tag, seal: outcome === "CONFIRMED" && pathHolds(path) };
}

export function PickBox(props: Readonly<{
  question: V4OpenQuestion;
  picked: boolean;
  onTogglePick: (openQuestionId: string) => void;
  catalog: MessageCatalog;
  className?: string;
  /** W3-4: the dig choice, so a box that cannot join the picks is closed and says why. */
  choice?: V4DigChoice;
}>) {
  const closed = pickClosed(props.question, props.picked, props.choice);
  const reason = closed === null || closed.reason === null || props.choice === undefined
    ? null
    : refusalLine(closed.reason, props.choice.planTier, props.catalog);
  // The design's pick box (kit.chk): the drawn box and "Pick to dig" in sight; the real checkbox, visually hidden, keeps the
  // whole sentence ("Pick to dig together: {question}") and the reason it is closed for screen readers.
  return (
    <label className={`chk${props.picked ? " on" : ""} ${props.className ?? "mp-cbPick m4MapPick"}`}>
      <input
        type="checkbox"
        className="sr"
        checked={props.picked}
        disabled={closed !== null}
        onChange={() => props.onTogglePick(props.question.id)}
      />
      <span className="chkBox" aria-hidden="true"><I.tick /></span>
      <span className="sm" aria-hidden="true">{pickWord(props.catalog)}</span>
      <span className="sr">
        {pickName(shortText(props.question.text), digsApart(props.choice, props.question.pathId), props.catalog)}
        {reason === null ? null : ` ${reason}`}
      </span>
    </label>
  );
}

/** What kind of open question it is, in words; a point a dig left open says it came from a dig. */
export function openKindWords(question: V4OpenQuestion, catalog: MessageCatalog): string {
  return question.stillOpen !== undefined ? t(catalog, "v4.digResult.openKind") : t(catalog, `v4.map.openKind.${question.kind}`);
}

/** The one-line note under an open question: picked to dig with others, else what kind of open question it is. */
export function openNote(question: V4OpenQuestion, picked: boolean, choice: V4DigChoice | undefined, catalog: MessageCatalog): string {
  if (picked && !digsApart(choice, question.pathId)) return t(catalog, "v4.map.picked");
  return openKindWords(question, catalog);
}

/** A dig's outcome as its card says it: the card's word for CONFIRMED is that the answer holds, so where nothing may say so, only that nothing changed. */
function saidOutcome(outcome: DigOutcome | null, map: Readonly<{ oneCompany: boolean; answerOneCompany?: boolean | undefined }>): DigOutcome | null {
  return outcome === "CONFIRMED" && answerHoldsWithheld(map) ? "UNCHANGED" : outcome;
}

/**
 * The dig card's line (draft 5.5): waiting, looking into it, didn't finish, or once done what it found (journey-f11: the
 * result line, "Confirmed: the answer holds", "Corrected", "Added to", or "Nothing new was found"); a dig whose result
 * the page cannot tell (a dig from before R22, read by its story) is "done". W4-6 (the money rule): a dig whose own run is
 * paused at the month wall says so.
 * Owner review 3 Nov (wait-f2): with the page's `locale`, a paused dig reads "Dig · paused until 1 Dec", then "Dig ·
 * ready to continue" once the server says its month has reset (without it, the older undated line).
 * `oneCompany`: one company wrote the debate the dig is of; `answerOneCompany`: a dig of one company rewrote its main answer that stands. A
 * dig that left its path as it was, and may not be called confirmed, says so; one of a card under the main question rewrites no path, so it
 * is only "done".
 */
export function digNote(dig: DigView, catalog: MessageCatalog, locale?: string, oneCompany = false, answerOneCompany = false): string {
  if (dig.state === "FAILED") return t(catalog, "v4.rewrite.digCard.FAILED");
  if (dig.state === "WAITING") return t(catalog, dig.waitsForAis === undefined ? "v4.rewrite.digCard.WAITING" : "v4.rewrite.digCard.waitingForAis");
  if (dig.state === "RUNNING") {
    const pause = pauseOfDig(dig);
    if (pause === null) return t(catalog, "v4.rewrite.digCard.RUNNING");
    return locale === undefined && !pause.canContinue ? t(catalog, "v4.rewrite.digCard.PAUSED") : digPauseCardLine(pause, catalog, locale ?? "en");
  }
  const rewrite = dig.rewrite ?? null;
  // 0197: a rewrite kept for a later try is late, not lost.
  if (rewriteDelayed(rewrite)) return t(catalog, "v4.rewrite.digCard.DELAYED");
  if (rewrite !== null && rewrite.state === "WRITING") return t(catalog, "v4.rewrite.digCard.REWRITING");
  if (rewrite !== null && rewrite.state === "FAILED") return t(catalog, "v4.rewrite.digCard.REWRITE_FAILED");
  const outcome = saidOutcome(digOutcome(dig, oneCompany), { oneCompany, answerOneCompany });
  return t(catalog, outcome === null || (outcome === "UNCHANGED" && rewrite === null) ? "v4.rewrite.digCard.DONE" : RESULT_CARD_KEYS[outcome]);
}

/** A dig still at work: waiting, running, or (W4-6) rewriting the path it came from. */
export function digWorking(dig: DigView): boolean {
  return digIsWorking(dig);
}

/** Owner review 3 Nov (public-f17): a dig paused at the month wall shows a still, hollow dot where a working dig pulses. */
export function DigPauseDot(props: Readonly<{ dig: DigView }>) {
  return pauseOfDig(props.dig) === null ? null : <span className="m4PauseDot" aria-hidden="true" />;
}

/**
 * A title made of AI text, or the site's own words when there is none. RULES-14: only `ai` text is marked
 * data-ai-generated; `more` (picked together) is the site's "and N more" tail, shown outside the AI mark.
 */
export type Title = Readonly<{ text: string; ai: boolean; more: number }>;

/** Every text the paths of this map have had (their lines now and before each rewrite): a dig never takes these as its title. */
function pathLinesOf(map: V4Map): readonly string[] {
  return map.paths.flatMap((path) => [
    path.line,
    path.rewrites?.original.line ?? "",
    ...(path.rewrites?.history ?? []).filter(isFinishedRewrite).map((rewrite) => rewrite.text.line)
  ]).filter((line) => line.trim().length > 0);
}

/**
 * What a dig looked into, as its title (several when picked together: the first, and how many more). map-f29 (3 Nov): its
 * first pick's own words, or the person's own wording; never the path it came from (a whole-path dig says so in the site's
 * words) and never empty. dig-f20: marked as AI text only when an AI wrote that first pick. `map` (the map the dig hangs
 * on) lets the title skip the path's own line; without it the dig's questions are taken as they are.
 */
export function digTitle(dig: DigView, catalog: MessageCatalog, max = 70, map?: V4Map): Title {
  const picks = (dig.picks ?? []).filter((pick) => pick.text.trim().length > 0);
  const first = picks[0];
  if (first !== undefined) return { text: shortText(first.text, max), ai: first.by === "AI_SUGGESTION", more: picks.length - 1 };
  const asked = dig.link.questions.filter((question) => question.trim().length > 0);
  const lines = map === undefined ? [] : pathLinesOf(map);
  const own = asked.filter((question) => !lines.some((line) => sameItemText(question, line)));
  const ai = dig.link.firstBy !== "PERSON";
  const [lead, ...rest] = own;
  if (lead !== undefined) return { text: shortText(lead, max), ai, more: rest.length };
  if (asked.length > 0) return { text: t(catalog, "v4.map.digWholePath"), ai: false, more: 0 };
  return { text: t(catalog, "v4.map.digUntitled"), ai: false, more: 0 };
}

/**
 * Task 61: a path the person added or rewrote is theirs whole (its title and its question), and so are the words they wrote
 * into any path: never marked as AI text (the API's rule, apps/api/src/start-paths-at-ask.ts storedPathOf).
 */
export function branchIsTheirs(branch: Pick<V4Branch, "author">): boolean {
  return branch.author === "PERSON_EDITED" || branch.author === "PERSON_OWN_VIEW";
}

/**
 * map-f25: a path's card title is its own short label, never the outcome words its line may carry ("…: held up."). Task 61: a
 * chosen path's title is the one it had before Start (marked as AI text only when an AI wrote it).
 */
export function pathTitle(path: V4Path, catalog: MessageCatalog, max = 70): Title {
  if (path.branch !== undefined) return { text: shortText(path.branch.title, max), ai: !branchIsTheirs(path.branch), more: 0 };
  if (path.title !== undefined) return { text: shortText(path.title.text, max), ai: !path.title.theirs, more: 0 };
  const label = cardLabel(path.line);
  return label.length > 0
    ? { text: shortText(label, max), ai: true, more: 0 }
    : { text: t(catalog, "v4.map.pathUntitled"), ai: false, more: 0 };
}

/**
 * A path card's title and the line under it, never the same sentence twice. A path the public page added (V4Path.added) is named by
 * its line, cut to a title's length, with the page's summary of it under it; with no summary of its own the whole line is the title
 * and nothing stands under it. Any other path is named by its label, with its whole line under it when the line says more than the
 * label.
 */
export function pathCardWords(path: V4Path, catalog: MessageCatalog, max = 70): Readonly<{ title: Title; body: string | null }> {
  const line = path.line.replace(/\s+/gu, " ").trim();
  if (path.added !== undefined && line.length > 0) {
    const summary = path.added.summary.replace(/\s+/gu, " ").trim();
    return summary.length > 0 && summary !== line
      ? { title: { text: shortText(line, max), ai: true, more: 0 }, body: summary }
      : { title: { text: line, ai: true, more: 0 }, body: null };
  }
  const title = pathTitle(path, catalog);
  return { title, body: line.length > 0 && line !== title.text ? line : null };
}

/** Renders a Title: the AI part marked, the site's words not (RULES-14). */
export function TitleText(props: Readonly<{ title: Title; catalog: MessageCatalog; className?: string; lang?: string | undefined }>) {
  const { title, catalog } = props;
  return (
    <span className={props.className}>
      <span data-ai-generated={title.ai ? "true" : undefined} {...textLangOf(props.lang)}>{title.text}</span>
      {title.more > 0 ? <> {t(catalog, "v4.map.digMoreTail", { count: title.more })}</> : null}
    </span>
  );
}

/** The word on open ground (journey-f2): "Open", with the star's own words when it carries the star. */
export function OpenWord(props: Readonly<{ catalog: MessageCatalog }>) {
  return <span className="m4GroundWord">{t(props.catalog, "v4.ground.open")}</span>;
}

/**
 * Task 61 (wait-d1 C): a path's quiet dots, one per point the AIs put forward on it, all alike, with no colour for or against
 * and no number: a dot being checked has a ring that slowly closes, a checked one turns to ink. The dots are one button of
 * their own, beside the card's (never inside it), that shows or hides what a dot is; focus stays on it. Nothing unchecked is
 * ever shown. While the run waits (`running` false) the ring stands still. Null with no dot yet.
 */
export function V4PathDots(props: Readonly<{ pathId: string; dots: readonly RunPathPointState[]; running: boolean; catalog: MessageCatalog;
  /** A one-company path: its points are never checked one by one, so the note says they can be read once the path is ready. */
  oneCompany?: boolean }>) {
  const [open, setOpen] = useState(false);
  const noteId = useId();
  if (props.dots.length === 0) return null;
  // The design's quiet dots (12-map.js runCard, .mp-pts): one ring a point, half closed while it is checked, ink once checked.
  return (
    <div className={`mp-cbSide mp-ptsSide m4PathDots${props.running ? "" : " m4PathDotsStill"}`}>
      <button
        type="button"
        className="mp-pts m4PathDotsBtn"
        // Keyboard audit round 4 (B3): a row of its own under its path's card, so when the dots go (the path is filled in)
        // with the keyboard on them, focus goes to that card (useMapKeys' nearest row), never to the question's card.
        data-row={`dots:${props.pathId}`}
        data-parent={`path:${props.pathId}`}
        aria-label={t(props.catalog, "v4.paths.dots")}
        aria-expanded={open}
        aria-controls={noteId}
        onClick={() => setOpen((was) => !was)}
      >
        {props.dots.map((dot, at) => (
          <i key={at} className={`${DOT_LOOK[dot]}m4PathDot m4PathDot${dot}${dot === "BEING_CHECKED" ? " m4PathDotRing" : ""}`} aria-hidden="true" />
        ))}
      </button>
      <p id={noteId} className="sm mp-ptsNote m4PathDotsNote" hidden={!open}>{t(props.catalog, props.oneCompany === true ? "v4.paths.dotsNoteOneCompany" : "v4.paths.dotsNote")}</p>
    </div>
  );
}

/**
 * Task 61 (wait-d1, journey-f1, journey-f2, map-d2): one card for a chosen path, on the tree (`compact` false) and on the
 * outline's and the phone's rows (`compact` true), the same during the wait and once the answer is served, so nothing changes
 * look when the answer lands and the card's button stays the same element (focus never moves by itself).
 *   - LOOKING: journey-f2's "being looked into" look (its ring pulses while `running`, else stands still), the title, the
 *     tag, "Looking into it", the step line once the path has one, then its dots; no bar, no star, no number.
 *   - ARGUED: the settled look, the title, the tag, its answer so far's line, its trust word and its bar with that word.
 *   - FAILED: the settled look (the other session's look for it is to come), "We couldn't finish looking into this. The rest
 *     of the debate went on." and no bar.
 * On the served map (`digs` given) it also carries what digs did to the path, as every path card does. Never "You picked"
 * (owner answer Q16: every path here is one the person picked).
 */
export function V4PathCard(props: Readonly<{
  path: V4Path;
  selected: boolean;
  changed: boolean;
  phase: "RUN" | "ANSWER";
  running: boolean;
  compact: boolean;
  onSelect(viaKeyboard: boolean): void;
  catalog: MessageCatalog;
  locale: string;
  /** The map's `answerOneCompany`: a dig of one company rewrote the main answer that stands, so no line says that it holds. */
  answerOneCompany?: boolean | undefined;
  /** The served map's digs: the path's result tag, its "Holds" seal and its rewrite line (absent: none). */
  digs?: readonly DigView[];
  /** dig-d4 B: the card's one-time reveal plays now. */
  reveal?: boolean;
  /** map-d3 / map-f10: whether the path's leaves show (the tree says so with aria-expanded, a row with data-expanded). */
  expanded?: boolean;
  /** map-d3: a folded path's "Open ground" mark (the tree on a laptop). */
  groundLeft?: boolean;
  /** The language of the path's words, where it is not the page's own (a public page). */
  textLang?: string | undefined;
}>) {
  const { path, catalog, compact } = props;
  const branch = path.branch ?? null;
  const state = branch?.state ?? "ARGUED";
  const looking = state === "LOOKING";
  const progress = looking ? branch?.progress ?? null : null;
  const step = progress?.step ?? null;
  const tag = branch?.tag ?? null;
  const pulse = looking && props.running;
  const id: V4Selection = `path:${path.id}`;
  const digs = props.phase === "ANSWER" ? props.digs ?? null : null;
  const marks = digs === null ? { tag: null, seal: false } : pathMarks(path, digs, props.changed);
  // A public page's path has no branch of its own: its title and line are worked out as the page's other cards' are.
  const words = branch === null ? pathCardWords(path, catalog) : null;
  const title = words?.title ?? pathTitle(path, catalog);
  const line = words === null ? path.line.replace(/\s+/gu, " ").trim() : words.body ?? "";
  const dots = progress === null ? null : <V4PathDots pathId={path.id} dots={progress.dots} running={props.running} catalog={catalog}
    {...(path.oneCompany === true ? { oneCompany: true } : {})} />;
  // V 2026-12-07: the line under the title stops after four lines; "Read it all" opens the rest (V4PathLineFold).
  const showLine = !looking && state !== "FAILED" && !compact && line.length > 0 && line !== branch?.title;
  const fold = usePathLineFold({ text: line, pathId: path.id, catalog, className: "sm t2 m4PathCardLine", narrow: props.expanded !== undefined,
    extra: { "data-ai-generated": "true", ...textLangOf(props.textLang) } });
  // The redesign (12-map.js pathCard / runCard, and the phone's .mp-phList card): one living card, the same element from the
  // wait to the answer, whose one button holds all its words; the path's dots are laid over its state line.
  const box = cx(
    "card tight mp-cb mp-path",
    compact ? "m4OutPath m4PathCardCompact" : "m4MapPath",
    "m4PathCard",
    m4Ground(looking ? "LOOKING" : "SETTLED"),
    state === "FAILED" && "m4PathFAILED",
    pulse && "m4PathPulse",
    props.selected && (compact ? "on m4OutSelected" : "on m4MapSelected"),
    props.reveal === true && "m4Reveal",
    dots !== null && "mp-runCard"
  );
  // The end game: what the path decides and what it settled. A compact row keeps to its title and its word; its panel says both.
  const own = compact ? null : branch?.decides ?? path.decides ?? null;
  const decides = own === null || props.textLang === undefined ? own : { ...own, lang: props.textLang };
  const top = compact ? null : (
    <span className="mp-cTop">
      {marks.tag !== null ? <ResultTag result={marks.tag} catalog={catalog} /> : null}
      {props.changed && marks.tag === null ? <NewDot catalog={catalog} /> : null}
      {tag === null ? null : <span className="sm mut m4PathTag">{t(catalog, `v4.paths.tag.${tag}`)}</span>}
    </span>
  );
  return (
    <div className={box} data-path-card={path.id} ref={(element) => { fold.hostRef.current = element; }}>
      <button
        type="button"
        className="mp-cbMain m4PathCardMain"
        data-rove=""
        data-row={id}
        data-parent="root"
        aria-current={props.selected ? "true" : undefined}
        aria-expanded={compact ? undefined : props.expanded}
        data-expanded={compact && props.expanded !== undefined ? String(props.expanded) : undefined}
        onClick={(event) => props.onSelect(viaKeyboard(event))}
      >
        {top}
        <TitleText className={compact ? "q m4OutTitle" : "q m4MapPathTitle"} title={title} catalog={catalog} lang={props.textLang} />
        {decides === null ? null : <V4PathDecides decides={decides} theirs={branch === null ? path.decides?.theirs === true : branchIsTheirs(branch)} catalog={catalog} />}
        {looking ? (
          <>
            <span className="row g12 nowrap mp-stateRow m4MapNote">
              <State kind={pulse ? "run" : "wait"}>{t(catalog, branch?.waits === true ? "v4.state.WAITING.noTime" : "v4.paths.looking")}</State>
              {dots === null ? null : <span className="mp-cbRoom mp-ptsRoom" aria-hidden="true" />}
            </span>
            <span className="mp-cFoot">
              {step === null ? <span /> : <span className="sm t2 mp-step m4PathStep" key={step}>{t(catalog, `v4.paths.step.${step}`)}</span>}
              <CardGo />
            </span>
          </>
        ) : state === "FAILED" ? (
          <span className="mp-cFoot">
            <span className="sm t2 m4PathCardLine">{t(catalog, "v4.paths.failed")}</span>
            <CardGo />
          </span>
        ) : (
          <>
            {showLine ? fold.line : null}
            <V4TrustBar counts={path.counts} unchecked={path.unchecked} sameCompanyAgreed={path.sameCompanyAgreed} catalog={catalog} word={path.trust ?? null}
              {...(path.oneCompany === true ? { oneCompany: true } : {})} />
            <span className="mp-cFoot">
              <span className={compact ? "mp-cWords m4OutMeta" : "mp-cWords m4MapPathMeta"}>
                {compact && marks.tag !== null ? <ResultTag result={marks.tag} catalog={catalog} /> : null}
                {path.result === undefined ? null : <DigResultWord view={path.result} catalog={catalog} />}
                <TrustWordTag path={path} catalog={catalog} />
                {marks.seal ? <HoldsSeal catalog={catalog} /> : null}
                {digs === null ? null : <V4RewriteCardNote path={path} catalog={catalog} locale={props.locale} digs={digs} answerOneCompany={props.answerOneCompany === true} />}
              </span>
              <CardGo />
            </span>
          </>
        )}
        {compact && props.selected ? <span className="sm b m4OutHere">{t(catalog, "v4.outline.here")}</span> : null}
        {props.groundLeft === true ? <GroundLeftMark catalog={catalog} /> : null}
        {compact && props.changed && marks.tag === null ? <NewDot catalog={catalog} /> : null}
        <LevelWords level={2} catalog={catalog} />
      </button>
      {/* A list cannot stand inside a button: what the path settled is the card's second part. */}
      {decides === null || decides.settled.length === 0 ? null : (
        <div className="sm m4PathSettled">
          <p className="b">{t(catalog, partSettledKey(path))}</p>
          <V4PathSettledList decides={decides} />
        </div>
      )}
      {showLine ? fold.toggle : null}
      {dots}
    </div>
  );
}

/** map-d3: a folded path's "Open ground" mark, with the legend's open-ground key. */
function GroundLeftMark(props: Readonly<{ catalog: MessageCatalog }>) {
  return (
    <span className="sm mut mp-groundLeft m4MapGroundMark">
      <i className="mp-kOpen m4MapGroundKey" aria-hidden="true" />
      {t(props.catalog, "v4.map.openGround")}
    </span>
  );
}

/** The ground a card stands on (lib/v4/mapLooks.ts Ground), as hooks only: the design draws the look. */
export function m4Ground(ground: string): string {
  return `m4Ground m4Ground${ground}`;
}

/** The separator between the parts of the carry-on line (no words: read the same in every language). */
const CARRY_ON_GAP = ", ";

/**
 * Task 61 (wait-f16): one calm line under the question, "Your answer · then a dig on each path · then your report", the part
 * the server says is running in ink (aria-current), the rest grey, and under it "Nothing to do: your report will be ready by
 * itself." Free gets one dig in all: "then one dig". Drawn only through V4MapCarryOnLine's rule (or where the page checked it).
 */
export function V4CarryOnLine(props: Readonly<{ part: CarryOnPart; free: boolean; catalog: MessageCatalog }>) {
  const { catalog } = props;
  const parts: ReadonlyArray<Readonly<{ part: CarryOnPart; key: string }>> = [
    { part: "ANSWER", key: "v4.paths.carryOn.ANSWER" },
    { part: "DIGS", key: props.free ? "v4.paths.carryOn.DIGS_FREE" : "v4.paths.carryOn.DIGS" },
    { part: "REPORT", key: "v4.paths.carryOn.REPORT" }
  ];
  // The design (12-map.js MapRunning): one line, the running part in ink, the rest muted, the parts after a comma.
  return (
    <div className="stack g8 m4CarryOn">
      <p className="sm m4CarryOnSteps">
        {parts.map((entry, at) => (
          <Fragment key={entry.part}>
            {at > 0 ? <span className={entry.part === props.part ? "b" : "mut"}>{CARRY_ON_GAP}</span> : null}
            <span className={entry.part === props.part ? "b" : "mut"} aria-current={entry.part === props.part ? "step" : undefined}>
              {t(catalog, entry.key)}
            </span>
          </Fragment>
        ))}
      </p>
      <p className="sm mut m4CarryOnNote">{t(catalog, "v4.paths.carryOn.nothingToDo")}</p>
    </div>
  );
}

/**
 * Task 61: the carry-on line where a map shows it: only once the behaviour is built (CARRY_ON_BUILT, Task 56), on a map whose
 * box "Let the AIs carry on to the report without asking me" was ticked, with the part the server says is running.
 */
export function V4MapCarryOnLine(props: Readonly<{ map: V4Map; part: CarryOnPart | null; free: boolean; catalog: MessageCatalog }>) {
  if (!CARRY_ON_BUILT || props.map.carryOnToReport !== true || props.part === null) return null;
  return <V4CarryOnLine part={props.part} free={props.free} catalog={props.catalog} />;
}

/** Task 61: "+ N more to explore" under the paths: it opens the list in the panel (the "more" selection). */
function MoreToExplore(props: Readonly<{ pieces: MapPiecesProps; selected: boolean; className: string }>) {
  const { pieces } = props;
  const items = pieces.map.more ?? [];
  if (items.length === 0) return null;
  // The design's "more" (10-ask: an outlined small button with the plus): the catalogue's leading "+" is the drawn plus.
  const words = tPlural(pieces.catalog, "v4.paths.more", items.length, pieces.locale ?? "en").replace(/^\+\s*/u, "");
  return (
    <button
      type="button"
      className={`btn out sm mp-more ${props.className}`}
      data-rove=""
      data-row="more"
      data-parent="root"
      aria-current={props.selected ? "true" : undefined}
      onClick={(event) => pieces.onSelect("more", viaKeyboard(event))}
    >
      <I.plus />{words}
    </button>
  );
}

/** Task 61: the outline's "+ N more to explore", under its paths. */
export function MoreToExploreRow(props: Readonly<{ pieces: MapPiecesProps; selected: boolean }>) {
  if ((props.pieces.map.more ?? []).length === 0) return null;
  return (
    <li className="mp-outMore m4OutRow m4OutMoreRow">
      <MoreToExplore pieces={props.pieces} selected={props.selected} className="m4MapMore m4MapExplore" />
    </li>
  );
}

function OpenCard(props: Readonly<{
  question: V4OpenQuestion;
  pieces: MapPiecesProps;
  selectedId: V4Selection;
  group: string;
  level: number;
}>) {
  const { question, pieces } = props;
  const id: V4Selection = `open:${question.id}`;
  const picked = pieces.picked.has(question.id);
  const selected = props.selectedId === id;
  // A point a dig left open is dug through its path (its panel offers that dig), so it has no pick box of its own.
  const pickable = pieces.readOnly !== true && question.stillOpen === undefined;
  // The design's open question (12-map.js openCard): open ground (a dashed card) that fills under the hand and is solid once
  // picked or open; its kind line, the star's line, the question, then "Open" with the pick box laid over that line.
  return (
    <div className={cx("card tight dash mp-open mp-cb m4MapOpen", m4Ground("OPEN"), (selected || picked) && "on", selected && "m4MapSelected", picked && "m4MapPicked")}
      {...(question.stillOpen === undefined ? {} : { "data-still-open": "" })}>
      <button
        type="button"
        className="mp-cbMain m4MapOpenMain"
        data-rove=""
        data-row={`${id}@${props.group}`}
        data-parent={props.group}
        aria-current={selected ? "true" : undefined}
        onClick={(event) => pieces.onSelect(id, viaKeyboard(event))}
      >
        <span className="sm mut m4MapOpenKind"><span data-pick-note="">{openNote(question, picked, pieces.choice, pieces.catalog)}</span></span>
        {question.star ? (
          <span className="sm b m4MapStarWords"><span className="mp-star m4MapStar" aria-hidden="true">★</span> {t(pieces.catalog, "v4.map.starHint")}</span>
        ) : null}
        <span className="mp-oq m4MapOpenTitle" data-ai-generated="true" {...textLangOf(pieces.textLang)}>{shortText(question.text)}</span>
        {/* "Open" and the pick box's room share the last line; when both do not fit (a narrow column, a long label) the
            room drops to a line of its own, so the box laid over it never covers the word. */}
        <span className="row between g8 mp-openFoot">
          <span className="row g8">
            <span className="sm b"><OpenWord catalog={pieces.catalog} /></span>
            {pieces.changed.has(id) ? <NewDot catalog={pieces.catalog} /> : null}
          </span>
          {pickable ? <PickRoom catalog={pieces.catalog} /> : null}
        </span>
        <LevelWords level={props.level} catalog={pieces.catalog} />
      </button>
      {!pickable ? null : (
        <PickBox
          question={question}
          picked={picked}
          onTogglePick={pieces.onTogglePick}
          catalog={pieces.catalog}
          {...(pieces.choice === undefined ? {} : { choice: pieces.choice })}
        />
      )}
    </div>
  );
}

/** dig-f27: the short label of each path a finished dig opened (its own paths, on each finished rewrite). */
export function digSprouts(dig: DigView): ReadonlyArray<Readonly<{ key: string; line: string }>> {
  const rewrite = dig.state === "DONE" ? dig.rewrite ?? null : null;
  if (rewrite === null || !isFinishedRewrite(rewrite)) return [];
  return rewrite.dig_paths
    .filter((path) => path.line.trim().length > 0)
    .map((path) => ({ key: path.position_ref, line: shortText(cardLabel(path.line), 60) }));
}

function DigCard(props: Readonly<{ dig: DigView; pieces: MapPiecesProps; selectedId: V4Selection; group: string; level: number }>) {
  const { dig, pieces } = props;
  const id: V4Selection = `dig:${dig.link.childRunId}`;
  const selected = props.selectedId === id;
  const ground = digGround(dig);
  const revealing = pieces.reveal?.has(id) === true;
  return (
    <button
      type="button"
      className={cx("card tight mp-dig m4MapDig", `m4MapDig${dig.state}`, m4Ground(ground), selected && "on m4MapSelected", revealing && "m4Reveal")}
      data-rove=""
      data-row={`${id}@${props.group}`}
      data-parent={props.group}
      aria-current={selected ? "true" : undefined}
      onClick={(event) => pieces.onSelect(id, viaKeyboard(event))}
    >
      <DigCardWords dig={dig} catalog={pieces.catalog} locale={pieces.locale} readOnly={pieces.readOnly === true} map={pieces.map} digs={pieces.digs} />
      {pieces.changed.has(id) ? <NewDot catalog={pieces.catalog} /> : null}
      <LevelWords level={props.level} catalog={pieces.catalog} />
    </button>
  );
}

/**
 * The design's dig card (12-map.js digCard): "Your dig", what it looked into, its state line (a result is a tag; working, waiting,
 * paused or failed is a state mark), what it found, its bar. The catalogue's "Dig · …" lines are drawn in the design's parts: the
 * card's label already says it is a dig, so the state says only the rest.
 */
export function DigCardWords(props: Readonly<{ dig: DigView; catalog: MessageCatalog; locale?: string | undefined; readOnly: boolean; map?: V4Map;
  /** The map's digs, so a card dug twice gives each dig its own result (lib/v4/digResult.ts cardResultOfDig). */
  digs?: readonly DigView[] }>) {
  const { dig, catalog } = props;
  const oneCompany = props.map?.oneCompany === true;
  const note = digNote(dig, catalog, props.locale, oneCompany, props.map?.answerOneCompany);
  const parts = lineParts(note);
  const label = props.readOnly ? parts.length > 1 ? parts[0]! : t(catalog, "v4.seed.yourDig") : t(catalog, "v4.seed.yourDig");
  const said = parts.length > 1 ? parts.slice(1).join(" ") : note;
  const rewrite = dig.rewrite ?? null;
  const rewriting = rewrite !== null && (rewrite.state === "WRITING" || rewrite.state === "FAILED");
  const outcome = dig.state === "DONE" && !rewriting ? saidOutcome(digOutcome(dig, oneCompany), { oneCompany, answerOneCompany: props.map?.answerOneCompany }) : null;
  // What the dig gave back, when it kept its result: its word stands where the older outcome line would.
  const gave = rewriting ? null : digViewResult(dig, props.map, props.digs ?? [dig]);
  const ground = digGround(dig);
  const paused = pauseOfDig(dig) !== null;
  const kind = dig.state === "FAILED" ? "bad" : paused || dig.state === "WAITING" ? "wait" : ground === "LOOKING" ? "run" : "done";
  // The hook the old pulse carried: a dig that waits its turn, runs or rewrites its path; never a paused or failed one, nor one that waits for its AIs.
  const pulse = !paused && dig.waitsForAis === undefined && (kind === "run" || (kind === "wait" && dig.state === "WAITING"));
  return (
    <>
      <span className="sm mut">{label}</span>
      <TitleText className="mp-digT m4MapDigTitle" title={digTitle(dig, catalog, 70, props.map)} catalog={catalog} />
      {gave !== null ? <span className="row g8 m4MapNote"><DigResultWord view={gave} catalog={catalog} /></span> : hasTag(outcome)
        ? <span className="row g8 m4MapNote"><span className="tag">{said}</span></span>
        : <span className="m4MapNote"><State kind={kind} className={cx("state", kind, pulse && "m4MapPulse", paused && "m4PauseDot")}>{said}</State></span>}
      {dig.state === "DONE" && dig.headline !== null && dig.headline.trim().length > 0
        ? <span className="sm t2 m4MapDigHeadline" data-ai-generated="true">{dig.headline}</span>
        : null}
      {/* A dig of one company (its own run read) says so in its bar's words, whatever the debate above it is. */}
      {dig.state === "DONE" && dig.counts !== null ? <V4TrustBar counts={dig.counts} sameCompanyAgreed={dig.sameCompanyAgreed} catalog={catalog} {...(dig.oneCompany === true ? { oneCompany: true } : {})} /> : null}
    </>
  );
}

/**
 * dig-f27: the paths a finished dig opened, under its card: dashed with "New · your dig opened this" while that news is
 * unopened (they fly in once), then plain. Each opens the dig in the panel, where its own map is one link away.
 */
function DigSproutList(props: Readonly<{ dig: DigView; pieces: MapPiecesProps; fresh: boolean; parentRow: string; level: number }>) {
  const { dig, pieces } = props;
  const sprouts = digSprouts(dig);
  if (sprouts.length === 0) return null;
  const id: V4Selection = `dig:${dig.link.childRunId}`;
  const [newWord, ...newRest] = lineParts(t(pieces.catalog, "v4.ground.new"));
  return (
    <ul className="mp-sprouts m4MapSprouts" data-group={props.parentRow}>
      {sprouts.map((sprout) => (
        <li key={sprout.key}>
          <button
            type="button"
            className={cx("card tight mp-sprout m4MapSprout", props.fresh && "dash", m4Ground(props.fresh ? "NEW" : "SETTLED"))}
            data-rove=""
            data-row={`sprout:${dig.link.childRunId}:${sprout.key}`}
            data-parent={props.parentRow}
            onClick={(event) => pieces.onSelect(id, viaKeyboard(event))}
          >
            {props.fresh ? (
              <span className="row g8 m4GroundNewTag">
                <span className="tag tell">{newWord}</span>
                {newRest.length > 0 ? <span className="sm mut">{newRest.join(" ")}</span> : null}
              </span>
            ) : null}
            <span className="sm b m4MapSproutTitle" data-ai-generated="true">{sprout.line}</span>
            <LevelWords level={props.level} catalog={pieces.catalog} />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** One leaf of a group: an open question or a dig, and whether it always shows (map-f22's first claims on the budget). */
type Leaf =
  | Readonly<{ kind: "open"; key: string; question: V4OpenQuestion; must: boolean }>
  | Readonly<{ kind: "dig"; key: string; dig: DigView; must: boolean; cards: number }>;

/** One group on the map (the question's own leaves, or a path's) and what of it shows now. */
type GroupPlan = Readonly<{
  key: string;
  row: string;
  leaves: readonly Leaf[];
  shown: ReadonlySet<string>;
  /** Cards behind "+N more" (or, folded, behind the "Open ground" mark). */
  hidden: number;
  extras: ReactNode;
  showExtras: boolean;
  folded: boolean;
  expanded: boolean;
}>;

/** The suggestions and "Dig here too" a path adds, as cards (V4DigSuggest shows at most two and a "more" link). */
function extraCards(path: V4Path | null, pieces: MapPiecesProps): number {
  const choice = pieces.choice;
  if (path === null || choice === undefined || !choice.canDig) return 0;
  const suggestions = (path.suggestions ?? []).length;
  return Math.min(SUGGESTIONS_ON_MAP, suggestions) + (suggestions > SUGGESTIONS_ON_MAP ? 1 : 0) + (choice.digHereToo(path.id) ? 1 : 0);
}

/**
 * `focusedRow` (keyboard audit 2026-11-12, V4B-F8): the row that holds keyboard focus (useMapKeys) always shows too, so a
 * poll re-planning the card limit never takes it away from under the keyboard.
 */
function leavesOf(open: readonly V4OpenQuestion[], digs: readonly DigView[], pieces: MapPiecesProps, selectedId: V4Selection,
  groupRow: string, focusedRow: string | null): Leaf[] {
  return [
    ...open.map((question): Leaf => ({
      kind: "open",
      key: question.id,
      question,
      must: question.star || pieces.picked.has(question.id) || selectedId === `open:${question.id}`
        || focusedRow === `open:${question.id}@${groupRow}`
    })),
    ...digs.map((dig): Leaf => {
      const id = `dig:${dig.link.childRunId}`;
      return {
        kind: "dig",
        key: id,
        dig,
        must: digGround(dig) === "LOOKING" || dig.waitsForAis !== undefined || selectedId === id || pieces.changed.has(id)
          || focusedRow === `${id}@${groupRow}` || (focusedRow?.startsWith(`sprout:${dig.link.childRunId}:`) ?? false),
        cards: 1 + (digSprouts(dig).length > 0 ? 1 : 0)
      };
    })
  ];
}

/** V4B-F8: the keyboard is on one of this path's suggestion rows (or its "more" or "Choose what to dig ›"). */
function extrasHoldFocus(groupRow: string, focusedRow: string | null): boolean {
  return focusedRow !== null && focusedRow.endsWith(`@${groupRow}`)
    && (focusedRow.startsWith("suggestion:") || focusedRow.startsWith("suggestions-more@") || focusedRow.startsWith("dig-here-too@"));
}

const cardsOf = (leaf: Leaf): number => (leaf.kind === "dig" ? leaf.cards : 1);

/**
 * map-f22 / map-d3: what each group shows. The star, the picks, the selected card and digs at work always show (the first
 * claims on the card limit), and so does the opened path's own group; then, round by round over the other groups, their
 * other digs, then their first two open questions, then a path's suggestions; whatever is left waits behind "+N more". A group
 * the person unfolded with "+N more" shows everything. Folded groups (laptops) show only what always shows, one line
 * each, and the "Open ground" mark.
 */
function planGroups(groups: ReadonlyArray<Readonly<{ key: string; row: string; path: V4Path | null; leaves: readonly Leaf[]; extras: ReactNode }>>,
  pieces: MapPiecesProps, expanded: ReadonlySet<string>, unfolded: (key: string) => boolean, fixedCards: number,
  focusKey: string | null, focusedRow: string | null = null): GroupPlan[] {
  let budget = MAP_CARD_LIMIT - fixedCards;
  const shown = new Map<string, Set<string>>(groups.map((group) => [group.key, new Set<string>()]));
  const extrasShown = new Set<string>();
  const live = groups.filter((group) => !expanded.has(group.key));
  for (const group of live) {
    for (const leaf of group.leaves) {
      if (!leaf.must) continue;
      shown.get(group.key)!.add(leaf.key);
      budget -= cardsOf(leaf);
    }
    // V4B-F8: the suggestions block the keyboard is in stays, as a must-show card does.
    const cards = extrasHoldFocus(group.row, focusedRow) ? extraCards(group.path, pieces) : 0;
    if (cards > 0) {
      extrasShown.add(group.key);
      budget -= cards;
    }
  }
  // A group's further leaves, in the order they claim what is left: the person's own digs first, then its first two open
  // questions (the star first, as today); the others wait behind "+N more".
  const optionalOf = (group: (typeof groups)[number]): Leaf[] => [
    ...group.leaves.filter((leaf) => leaf.kind === "dig" && !leaf.must),
    ...group.leaves.filter((leaf) => leaf.kind === "open").filter((leaf, index) => !leaf.must && index < SHOWN_OPEN)
  ];
  // The opened path's group first, in full (its two open questions, its digs, its suggestions): "about" 12 cards.
  const focus = live.find((group) => group.key === focusKey && unfolded(group.key));
  if (focus !== undefined) {
    for (const leaf of optionalOf(focus)) {
      shown.get(focus.key)!.add(leaf.key);
      budget -= cardsOf(leaf);
    }
    const cards = extrasShown.has(focus.key) ? 0 : extraCards(focus.path, pieces);
    if (cards > 0) {
      extrasShown.add(focus.key);
      budget -= cards;
    }
  }
  const open = live.filter((group) => unfolded(group.key) && group !== focus);
  // Round by round over the groups (digs, then open questions), then the suggestions blocks while room is left.
  const optional = new Map(open.map((group) => [group.key, optionalOf(group)]));
  for (let round = 0; budget > 0; round += 1) {
    let any = false;
    for (const group of open) {
      const leaf = optional.get(group.key)?.[round];
      if (leaf === undefined || cardsOf(leaf) > budget) continue;
      any = true;
      shown.get(group.key)!.add(leaf.key);
      budget -= cardsOf(leaf);
    }
    if (!any) break;
  }
  for (const group of open) {
    const cards = extrasShown.has(group.key) ? 0 : extraCards(group.path, pieces);
    if (cards === 0 || cards > budget) continue;
    extrasShown.add(group.key);
    budget -= cards;
  }
  return groups.map((group) => {
    const all = expanded.has(group.key);
    const folded = !all && !unfolded(group.key);
    const showing = all ? new Set(group.leaves.map((leaf) => leaf.key)) : shown.get(group.key)!;
    const showExtras = all || extrasShown.has(group.key);
    const hiddenLeaves = group.leaves.filter((leaf) => !showing.has(leaf.key)).reduce((sum, leaf) => sum + cardsOf(leaf), 0);
    const hidden = hiddenLeaves + (showExtras ? 0 : extraCards(group.path, pieces));
    return { key: group.key, row: group.row, leaves: group.leaves, shown: showing, hidden, extras: group.extras, showExtras, folded, expanded: all };
  });
}

/**
 * dig-f22: the visible reason line as one row of a leaves column, placed right above the first box it explains (a list
 * item of its own, with no card lines and no keyboard stop).
 */
export function PickReasonRow(props: Readonly<{ place: PickReasonPlace; pieces: MapPiecesProps; className: string }>) {
  const { pieces } = props;
  if (pieces.choice === undefined) return null;
  return (
    <li className={`mp-reason ${props.className}`}>
      <V4PickReason reason={props.place.reason} choice={pieces.choice} paths={pieces.map.paths} catalog={pieces.catalog} />
    </li>
  );
}

/** One column of open questions and digs, with "+N more" to show the rest and "Show fewer" to fold them again. */
function Leaves(props: Readonly<{
  plan: GroupPlan;
  pieces: MapPiecesProps;
  selectedId: V4Selection;
  level: number;
  onToggle: () => void;
  /** dig-f22: where this column's reason line goes (absent: it has none). */
  reason?: PickReasonPlace;
  /** A public page's map: the paths digs found under this path (absent or empty: none). */
  subs?: readonly V4SubPath[];
}>) {
  const { plan, pieces, selectedId } = props;
  const shown = plan.leaves.filter((leaf) => plan.shown.has(leaf.key));
  const extra = plan.showExtras ? plan.extras : null;
  const toggle = plan.expanded || (!plan.folded && plan.hidden > 0);
  // A folded path (laptops) shows only the one the panel has open.
  const subs = (props.subs ?? []).filter((sub) => !plan.folded || selectedId === `sub:${sub.id}`);
  // dig-d3 B: a whole-path dig on a path with nothing else under it still grows its seed here.
  const seeds = useDigSeeds(pieces.map.runId, plan.key);
  if (shown.length === 0 && extra === null && !toggle && seeds.length === 0 && subs.length === 0) return null;
  const reasonRow = (before: string): ReactNode => (props.reason?.before === before
    ? <PickReasonRow key={`reason/${plan.key}`} place={props.reason} pieces={pieces} className="m4MapLeafReason" />
    : null);
  return (
    <ul className={`mp-leaves m4MapLeaves${plan.folded ? " m4MapLeavesFolded" : ""}`} data-group={plan.row}>
      {shown.flatMap((leaf) => leaf.kind === "open"
        ? [
          reasonRow(leaf.question.id),
          <li key={`${plan.key}/${leaf.key}`} className="mp-leaf m4MapLeaf m4MapLeafOpen">
            <OpenCard question={leaf.question} pieces={pieces} selectedId={selectedId} group={plan.row} level={props.level} />
          </li>
        ]
        : [
          <li key={leaf.key} className="mp-leaf m4MapLeaf m4MapLeafDig">
            <DigCard dig={leaf.dig} pieces={pieces} selectedId={selectedId} group={plan.row} level={props.level} />
            <DigSproutList
              dig={leaf.dig}
              pieces={pieces}
              fresh={pieces.changed.has(leaf.key) || pieces.changed.has(plan.row)}
              parentRow={`${leaf.key}@${plan.row}`}
              level={props.level + 1}
            />
          </li>
        ])}
      {subs.map((sub) => (
        <li key={`sub/${sub.id}`} className="mp-leaf m4MapLeaf m4MapLeafSub">
          <SubPathCard sub={sub} pieces={pieces} selectedId={selectedId} group={plan.row} level={props.level} />
        </li>
      ))}
      {extra === null ? null : reasonRow("suggestions")}
      {extra}
      {/* A dig still in its Undo window grows a still "being looked into" card here, "Your dig · … · starting" (question 22 A;
          V4DigSeed.tsx). */}
      <V4DigSeedLeaves runId={pieces.map.runId} groupKey={plan.key} catalog={pieces.catalog} />
      {toggle ? (
        <li className="mp-leaf mp-leafMore m4MapLeaf m4MapLeafMore">
          <button
            type="button"
            className="btn out sm mp-more m4MapMore"
            data-rove=""
            data-row={`more:${plan.row}`}
            data-parent={plan.row}
            aria-expanded={plan.expanded}
            onClick={props.onToggle}
          >
            {plan.expanded ? t(pieces.catalog, "v4.map.showFewer") : t(pieces.catalog, "v4.map.moreOpen", { count: plan.hidden })}
          </button>
        </li>
      ) : null}
    </ul>
  );
}

/**
 * W3-4: what a path adds under its open questions and digs: its suggestions (with their pick boxes) and "Dig here too"
 * (a path that already has a dig, or any path of a dig's own map). Null when there is nothing to add.
 */
export function pathExtras(path: V4Path, pieces: MapPiecesProps, variant: "tree" | "outline"): ReactNode {
  const choice = pieces.choice;
  if (choice === undefined || !choice.canDig) return null;
  // Keyboard audit 2026-11-12 (V4B-M2): from the keyboard, focus moves on to the panel as every other row's press does.
  const onOpenPath = (event: MouseEvent<HTMLElement>): void => pieces.onSelect(`path:${path.id}`, viaKeyboard(event));
  // "Choose what to dig ›" also brings the path's choices into view, as its words promise.
  const onChooseWhat = (event: MouseEvent<HTMLElement>): void => {
    const keyboard = viaKeyboard(event);
    pieces.onSelect(`path:${path.id}`, keyboard);
    pieces.onChooseWhat?.(path.id, keyboard);
  };
  const suggestions = (path.suggestions ?? []).length > 0;
  const again = choice.digHereToo(path.id);
  if (!suggestions && !again) return null;
  return (
    <>
      <SuggestionLeaves path={path} choice={choice} onOpenPath={onOpenPath} variant={variant} catalog={pieces.catalog} />
      {again ? <DigHereTooLeaf onOpenPath={onChooseWhat} variant={variant} catalog={pieces.catalog} pathId={path.id} /> : null}
    </>
  );
}

/** The path a selection sits on (the path itself, or the path its open question or dig hangs under). */
function pathOfSelection(resolved: ResolvedSelection): string | null {
  return pathIdOf(resolved);
}

/**
 * map-f22: whether the drawn map is wider than its box (so a hint says it goes on to the right), and, keyboard audit round 4
 * (B6), whether more of it lies past the box's end side now: the end fade shows only then, so a focused card in the last
 * column, scrolled to the end, is wholly clear of it (a right-to-left box scrolls to negative offsets, the same rule holds).
 */
function useOverflows(box: HTMLElement | null): Readonly<{ overflows: boolean; moreAtEnd: boolean }> {
  const [state, setState] = useState({ overflows: false, moreAtEnd: false });
  useEffect(() => {
    if (box === null || typeof ResizeObserver === "undefined") return;
    const check = (): void => {
      const overflows = box.scrollWidth > box.clientWidth + 1;
      const moreAtEnd = overflows && Math.abs(box.scrollLeft) + box.clientWidth < box.scrollWidth - 1;
      setState((was) => (was.overflows === overflows && was.moreAtEnd === moreAtEnd ? was : { overflows, moreAtEnd }));
    };
    check();
    const observer = new ResizeObserver(check);
    observer.observe(box);
    if (box.firstElementChild !== null) observer.observe(box.firstElementChild);
    box.addEventListener("scroll", check, { passive: true });
    return () => {
      observer.disconnect();
      box.removeEventListener("scroll", check);
    };
  }, [box]);
  return state;
}

export function V4MapTree(props: MapPiecesProps) {
  const { map, digs, catalog } = props;
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  /** map-f10: branches unfolded with the Right arrow on a laptop (the opened path is always unfolded). */
  const [unfoldedByKey, setUnfoldedByKey] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = (key: string) => setExpanded((before) => {
    const next = new Set(before);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  });
  const resolved = resolveSelection(map, digs, props.selected);
  // A path a dig found (a public page's map) is not in the map's own model: it is selected by its own id, and its path counts as open.
  const subParent = subParentOf(props);
  const selectedId = subParent === null ? selectionIdOf(resolved) : props.selected;
  const rootSelected = selectedId === "root";
  const fold = props.fold === true;
  const openPathId = subParent ?? pathOfSelection(resolved);
  const unfolded = (key: string): boolean => !fold || key === "root" || key === openPathId || unfoldedByKey.has(key);
  const [scrollBox, setScrollBox] = useState<HTMLDivElement | null>(null);
  const { overflows, moreAtEnd } = useOverflows(scrollBox);
  const treeRef = useRef<HTMLDivElement | null>(null);
  const hintId = useId();
  const keys = useMapKeys(treeRef, {
    hint: hintId,
    onExpand: (row) => {
      if (!fold || !row.startsWith("path:")) return false;
      const id = row.slice("path:".length);
      setUnfoldedByKey((before) => new Set([...before, id]));
      return true;
    },
    onCollapse: (row) => {
      if (!fold || !row.startsWith("path:")) return false;
      const id = row.slice("path:".length);
      if (!unfoldedByKey.has(id)) return false;
      setUnfoldedByKey((before) => new Set([...before].filter((key) => key !== id)));
      return true;
    }
  });

  const groups = [
    {
      key: "root", row: "root", path: null,
      leaves: leavesOf(undugOpen(map.open, digs), digsUnder(map, digs, null), props, selectedId, "root", keys.focusedRow), extras: null
    },
    ...map.paths.map((path) => ({
      key: path.id,
      row: `path:${path.id}`,
      path,
      leaves: leavesOf(undugOpen(path.open, digs), digsUnder(map, digs, path.id), props, selectedId, `path:${path.id}`, keys.focusedRow),
      extras: pathExtras(path, props, "tree")
    }))
  ];
  const plans = planGroups(groups, props, expanded, unfolded, 1 + map.paths.length, openPathId, keys.focusedRow);
  const rootPlan = plans[0]!;
  // dig-f22: a visible line above the first box greyed for each reason (each box still says it to screen readers).
  const reasons = pickReasonPlaces(plans.map((plan, at): PickGroup => ({
    key: plan.key,
    path: groups[at]!.path,
    open: plan.leaves.flatMap((leaf) => (leaf.kind === "open" && plan.shown.has(leaf.key) ? [leaf.question] : [])),
    suggestions: plan.showExtras
  })), props.picked, props.choice);
  const reasonOf = (key: string) => {
    const place = reasons.get(key);
    return place === undefined ? {} : { reason: place };
  };
  // Task 61: while the debate runs (the run read's map) the question's bar waits for the main answer, the path column's head
  // says the AIs are at work, and nothing hangs under the paths yet. map-f4: with no path at all, no path column is drawn.
  const run = map.phase === "RUN";
  const hasPaths = map.paths.length > 0;
  // The redesign (12-map.js mapBody / runningBody): the column heads, then the tree (the question's column, and a branch per
  // path with its leaves beside it), then the legend "What the marks mean" with the keys line. The page wraps it in
  // `section.mp-map` with the rounds line on top.
  return (
    <div className={`mp-mapIn m4Map${fold ? " m4MapFold" : ""}`}>
      <div className={`mp-scroll m4MapScroll${moreAtEnd ? " m4MapScrollMore" : ""}`} ref={setScrollBox}>
        <div className="mp-canvas m4MapCanvas" ref={treeRef} onKeyDown={keys.onKeyDown} onFocus={keys.onFocus}>
          <div className="mp-heads m4MapHeads" aria-hidden="true">
            <span className="sm mut">{props.questionHead ?? t(catalog, "v4.map.colQuestion")}</span>
            {hasPaths ? <span className="sm mut">{t(catalog, map.paths.some((path) => path.branch?.waits === true) ? "v4.paths.yourPaths" : run ? "v4.paths.running" : "v4.map.colPaths")}</span> : null}
            {fold || run || !hasPaths ? null : <span className="sm mut">{t(catalog, "v4.map.colOpen")}</span>}
          </div>
          <div className="mp-tree m4MapBody">
            <div className="mp-qcol m4MapRootCol">
              {props.questionCard === false ? null : (
                <button
                  type="button"
                  className={cx("card tight mp-root m4MapRoot", rootSelected && "on m4MapSelected")}
                  data-rove=""
                  data-row="root"
                  data-parent=""
                  aria-current={rootSelected ? "true" : undefined}
                  onClick={(event) => props.onSelect("root", viaKeyboard(event))}
                >
                  <span className="q m4MapRootTitle" {...textLangOf(props.textLang)}>{firstCardQuestion(map)}</span>
                  {/* The question's bar says the answer's own word where it has one (a path debate's main trust), as the answer card does. */}
                  {run ? null : <V4TrustBar counts={map.counts} unchecked={map.unchecked} sameCompanyAgreed={map.sameCompanyAgreed} catalog={catalog} answerWord={map.mainTrust ?? null}
                    {...(map.oneCompany === true ? { oneCompany: true } : {})} {...(map.answerOneCompany === true ? { answerOneCompany: true } : {})} />}
                  {props.changed.has("root") ? <NewDot catalog={catalog} /> : null}
                  <LevelWords level={1} catalog={catalog} />
                </button>
              )}
              {/* V4B-M3: the waiting card's Try now, its back link and the pause's Continue keep their own Tab stops. */}
              {props.rootExtra === undefined ? null : <div className="mp-rootExtra m4MapRootExtra" data-rove-skip="">{props.rootExtra}</div>}
              <div className="mp-rootLeaves m4MapRootLeaves">
                <Leaves plan={rootPlan} pieces={props} selectedId={selectedId} level={2} onToggle={() => toggle("root")} {...reasonOf(rootPlan.key)} />
              </div>
            </div>
            {!hasPaths
              ? (run ? null : <p className="sm mut m4MapEmpty">{t(catalog, "v4.map.noPaths")}</p>)
              : (
                <ul className={`mp-paths m4MapBranches${run ? " rise" : ""}`} data-group="root">
                  {map.paths.map((path, at) => {
                    const id: V4Selection = `path:${path.id}`;
                    const selected = selectedId === id;
                    const plan = plans[at + 1]!;
                    const news = props.changed.has(id);
                    const marks = pathMarks(path, digs, news);
                    const groundLeft = plan.folded && plan.hidden > 0;
                    if (path.branch !== undefined || path.decides !== undefined) {
                      // Task 61: a chosen path's one card, the same during the wait and once the answer is served; and a public page's path
                      // that says what it decides.
                      return (
                        <li key={path.id} className={`mp-br m4MapBranch${plan.folded ? " m4MapBranchFolded" : ""}`}>
                          <V4PathCard
                            path={path}
                            selected={selected}
                            changed={news}
                            phase={run ? "RUN" : "ANSWER"}
                            running={props.running === true}
                            compact={false}
                            onSelect={(keyboard) => props.onSelect(id, keyboard)}
                            answerOneCompany={map.answerOneCompany}
                            catalog={catalog}
                            locale={props.locale ?? "en"}
                            digs={digs}
                            reveal={props.reveal?.has(id) === true}
                            {...(fold ? { expanded: !plan.folded } : {})}
                            groundLeft={groundLeft}
                            {...(path.branch === undefined ? { textLang: props.textLang } : {})}
                          />
                          <Leaves plan={plan} pieces={props} selectedId={selectedId} level={3} onToggle={() => toggle(path.id)} {...reasonOf(plan.key)}
                            subs={props.subPaths?.(path.id) ?? []} />
                        </li>
                      );
                    }
                    const { title, body } = pathCardWords(path, catalog);
                    // V 2026-12-07: the line under the title stops after four lines; "Read it all" opens the rest (V4PathLineFold).
                    const card = (lineNode: ReactNode) => (
                        <button
                          type="button"
                          className={cx("card tight mp-path m4MapPath", m4Ground("SETTLED"), selected && "on m4MapSelected", props.reveal?.has(id) === true && "m4Reveal")}
                          data-rove=""
                          data-row={id}
                          data-parent="root"
                          aria-current={selected ? "true" : undefined}
                          aria-expanded={fold ? !plan.folded : undefined}
                          onClick={(event) => props.onSelect(id, viaKeyboard(event))}
                        >
                          {marks.tag !== null || news ? (
                            <span className="mp-cTop">
                              {marks.tag !== null ? <ResultTag result={marks.tag} catalog={catalog} /> : null}
                              {news && marks.tag === null ? <NewDot catalog={catalog} /> : null}
                            </span>
                          ) : null}
                          <TitleText className="q m4MapPathTitle" title={title} catalog={catalog} lang={props.textLang} />
                          {lineNode}
                          <V4TrustBar counts={path.counts} unchecked={path.unchecked} sameCompanyAgreed={path.sameCompanyAgreed} catalog={catalog} {...(path.oneCompany === true ? { oneCompany: true } : {})} />
                          <span className="mp-cFoot">
                            <span className="mp-cWords m4MapPathMeta">
                              {path.result === undefined ? null : <DigResultWord view={path.result} catalog={catalog} />}
                              <TrustWordTag path={path} catalog={catalog} />
                              {marks.seal ? <HoldsSeal catalog={catalog} /> : null}
                              <V4RewriteCardNote path={path} catalog={catalog} locale={props.locale ?? "en"} digs={digs} answerOneCompany={map.answerOneCompany === true} />
                            </span>
                            <CardGo />
                          </span>
                          {groundLeft ? <GroundLeftMark catalog={catalog} /> : null}
                          <LevelWords level={2} catalog={catalog} />
                        </button>
                    );
                    return (
                      <li key={path.id} className={`mp-br m4MapBranch${plan.folded ? " m4MapBranchFolded" : ""}`}>
                        {body === null ? card(null) : (
                          <PathLineFoldHost text={body} pathId={path.id} catalog={catalog} className="sm t2 m4PathCardLine" narrow={fold}
                            extra={{ "data-ai-generated": "true", ...textLangOf(props.textLang) }}>
                            {(lineFold) => (
                              <div className="m4PathCardHost" ref={(element) => { lineFold.hostRef.current = element; }}>
                                {card(lineFold.line)}
                                {lineFold.toggle}
                              </div>
                            )}
                          </PathLineFoldHost>
                        )}
                        <Leaves plan={plan} pieces={props} selectedId={selectedId} level={3} onToggle={() => toggle(path.id)} {...reasonOf(plan.key)}
                          subs={props.subPaths?.(path.id) ?? []} />
                      </li>
                    );
                  })}
                  {(map.more ?? []).length > 0 ? (
                    <li className="mp-moreRow m4MapMoreRow">
                      <MoreToExplore pieces={props} selected={selectedId === "more"} className="m4MapMore m4MapExplore" />
                    </li>
                  ) : null}
                </ul>
              )}
          </div>
        </div>
      </div>
      {overflows ? <p className="sm mut m4MapScrollHint">{t(catalog, "v4.map.scrollHint")}</p> : null}
      {run ? (
        // The design's running map (12-map.js MapRunning) draws no legend: only the keys' line stays, for screen readers,
        // as the description the rows point to.
        <p id={hintId} className="sr m4MapKeysHint">{t(catalog, props.readOnly === true ? "v4.map.keysHintReadOnly" : "v4.map.keysHint")}</p>
      ) : (
      <div className="mp-legend m4MapLegendBox">
        <div className="mp-tHead"><Tile icon="info" size="sm" /><p className="sm b">{t(catalog, "v4.map.legendLabel")}</p></div>
        <ul className="key mp-keyList m4MapLegend" aria-label={t(catalog, "v4.map.legendLabel")}>
          <MapLegendItems catalog={catalog} grey={map.sameCompanyAgreed} {...(map.oneCompany === true ? { only: wordsOfMap(map) } : {})} />
        </ul>
        {/* V4B-M1 (keyboard audit 2026-11-12): the map's keys. A read-only map (the hand-off map, a public debate) has no pick
            boxes: its line names only the keys that move. */}
        <p id={hintId} className="sm mut m4MapKeysHint">{t(catalog, props.readOnly === true ? "v4.map.keysHintReadOnly" : "v4.map.keysHint")}</p>
      </div>
      )}
    </div>
  );
}

/**
 * The marks the map uses, in words (the tree's legend, and the outline's folded "What the shades mean"). Design Document
 * v2: the marks of the ground first (open, the star, a dig at work, new), then the four trust shades on a line of their
 * own (the empty item between them only breaks the line; it is not read out).
 */
export function MapLegendItems(props: Readonly<{ catalog: MessageCatalog;
  /** A one-company debate: only the shades its map shows (none: no shade line). Absent: all four, as always. */
  only?: ReadonlySet<TrustWord>;
  /** How many points of the map carry the grey mark: with any, the last line says what it means. */
  grey?: number | undefined }>) {
  const { catalog } = props;
  const shows = (word: TrustWord): boolean => props.only === undefined || props.only.has(word);
  const shades = props.only === undefined || props.only.size > 0;
  // The design's legend (12-map.js): the marks of the ground on one line (open ground, the star, a dig at work, new), then
  // the four shades (kit.key) on a line of their own (the empty item between them only breaks the line; it is not read).
  return (
    <>
      <li><i className="mp-kOpen m4MapKey m4MapKeyOpen" aria-hidden="true" />{t(catalog, "v4.map.legendOpen")}</li>
      <li><span className="mp-star m4MapStar" aria-hidden="true">★</span> {t(catalog, "v4.map.legendStar")}</li>
      <li><State kind="run" className="state run m4MapKey m4MapKeyLooking">{t(catalog, "v4.map.legendLooking")}</State></li>
      <li><i className="mp-kNew m4MapKey m4MapKeyNew" aria-hidden="true" />{t(catalog, "v4.map.legendNew")}</li>
      {shades ? <li className="mp-keyBreak m4MapLegendBreak" aria-hidden="true" /> : null}
      {shows("SURE") ? <li><i className="sh-sure m4MapKey m4BarSure" aria-hidden="true" />{t(catalog, "v4.trust.SURE")}</li> : null}
      {shows("SURE_FOR_CASE") ? <li><i className="sh-case m4MapKey m4BarCase" aria-hidden="true" />{t(catalog, "v4.trust.SURE_FOR_CASE")}</li> : null}
      {shows("STILL_ARGUED") ? <li><i className="sh-argued m4MapKey m4BarArgued" aria-hidden="true" />{t(catalog, "v4.trust.STILL_ARGUED")}</li> : null}
      {shows("DIDNT_HOLD") ? <li><i className="sh-fell m4MapKey m4BarFell" aria-hidden="true" />{t(catalog, "v4.trust.DIDNT_HOLD")}</li> : null}
      {(props.grey ?? 0) > 0 ? <li data-legend-same-company=""><i className="mp-kSame sh-same m4MapKey" aria-hidden="true" />{t(catalog, SAME_COMPANY_MEANING_KEY)}</li> : null}
    </>
  );
}
