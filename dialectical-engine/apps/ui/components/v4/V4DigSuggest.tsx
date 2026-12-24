"use client";

import { useCallback, useEffect, useId, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from "react";
import type { DigSuggestion } from "@debateai/contract";
import { cx, I } from "@/components/ui/kit";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { cardLabel } from "@/lib/v4/mapLooks";
import {
  isEdited,
  pickedSuggestionIds,
  picksMax,
  suggestionKindKey,
  suggestionsByKind,
  type PickRefusal,
  type V4PlanTier
} from "@/lib/v4/suggestions";
import type { V4DigDraft, V4DigPick, V4OpenQuestion, V4Path } from "@/lib/v4/types";
import type { DigCards } from "@/lib/v4/useDigCards";
import type { TypedWords } from "@/lib/v4/useLeaveGuard";
import { V4DigPaths, type V4DigPathsProps } from "./V4DigPaths";
import { V4TypedTextNote, type TypedNote } from "./V4TypedTextNote";

/*
 * Perplexity plan W3-4 and the dig model revision (2026-10-30/31): choosing what to dig on the map. A path's dig
 * suggestions are shown by kind (on the tree, the phone outline and the panel); the person picks and combines them,
 * edits a suggestion's wording, or adds their own view. Owner Q-D1: a dig combines picks of one path only — the page
 * says so, and every pick box of another path is closed while picks are waiting (lib/v4/suggestions.ts refuses them too).
 * Owner Q19: on Free a dig combines at most 3. There is no search-words box (the owner's correction of 31 Oct): what is
 * sent to the web search stays the planner's decision. Users see shares of their quota, never prices. Nothing here
 * fetches or stores anything; the page owns the draft.
 * V4 screen review (owner picks, 3 Nov): a greyed pick box always has a reason the person can see, one line above the
 * first box greyed for it (dig-f22); Cancel on a wording puts the tick back as it was (dig-f14); the boxes and the
 * person's own words follow the direction of what is typed (dig-f21); on Free a line under the own-view box says the
 * view may be shown publicly (dig-f26); a picked open question and the person's own view are labelled (dig-f34).
 * V4 start step, Task 62 (spec §2.5, "it is offered first when you dig"): on a path debate the main question's dig list
 * starts with the menu paths the person left out before Start ("+ N more to explore"), each a pick box of its own
 * (V4MorePickRows), before its open questions; an R22 debate's list is unchanged.
 * V4 start step, Task 79 (spec §4.4, dig-f35): on a path debate, with two picks or more that make paths, the dig's path rows
 * (V4DigPaths, the choosing step's own rows) are drawn under the picks; a pick box that would make one path too many is closed
 * with its line ("A dig looks into up to 7 paths. …"), and words past a path's 1,000 characters say so.
 * The redesign (28 Nov 2026, build/app/screens/12-map.js): on the map a suggestion is the design's open-question card
 * (`.card.tight.dash.mp-open`, its one button holding its words, the pick box laid over its foot with "Pick to dig"); in the
 * panel each pick box is the design's drawn box (k.chk) beside its words; a dig button shows its words and the line beside
 * it says its share ("Up to 3% of today. You can still finish your report."), the whole label still its name.
 */

/** What the page lends the map pieces and the panel for choosing what to dig. */
export type V4DigChoice = Readonly<{
  draft: V4DigDraft;
  planTier: V4PlanTier;
  /** False at the deepest level (10): nothing can be dug from this map, so nothing can be picked. */
  canDig: boolean;
  /** Owner: "Dig here too" on a path that already has a dig, and on every path of a dig's own map. */
  digHereToo: (pathId: string) => boolean;
  /**
   * Why a pick of this group cannot join the draft now (null: it can). Task 79: `makesPath`, a pick that would be a path of a
   * path debate's dig (a suggestion, an own view, a "+ N more" item; never an open question), which PATHS_FULL can refuse.
   */
  refusalFor: (group: string | null, makesPath?: boolean) => PickRefusal | null;
  onToggleSuggestion: (pathId: string, suggestion: DigSuggestion) => void;
  /** Returns why the new text was refused (null: kept). */
  onEditPick: (key: string, text: string) => PickRefusal | null;
  onAddOwnView: (pathId: string, text: string) => PickRefusal | null;
  onRemovePick: (key: string) => void;
  onClear: () => void;
  /**
   * V4 screen review (dig-f23): words typed here and not added yet (an own view, a wording being edited), kept by the
   * page while the person moves between questions. Left out: they last only while this part is on screen, as before.
   */
  typed?: TypedWords;
  /**
   * dig-f5 (owner's screen review, 3 Nov): where the person's picks wait, named, and a way there: "Your picks are waiting
   * on “Mostly renewables”. [Go to them] [Clear them]". Left out: the older one-line warning and "Clear".
   */
  picksPlace?: Readonly<{ title: Readonly<{ text: string; ai: boolean }>; onGo: () => void }>;
  /**
   * journey-f20 / dig-f26 / public-f26: what the person types here goes on the debate's public page: one grey line under
   * the own-view box ("This will be public."), which the box points to. Left out: a private debate (or one whose state the
   * page does not know).
   */
  publicLine?: string;
  /**
   * V4 start step, Task 62: what the main question offers to dig before its open questions (lib/v4/suggestions.ts
   * digSuggestionsWithMore: on a path debate the menu paths left out, as MORE picks). Absent or empty: nothing more.
   */
  mainQuestionPicks?: readonly V4DigPick[];
  /** Task 62: ticks or unticks one of `mainQuestionPicks` (a pick of the main question). */
  onToggleMainPick?: (pick: V4DigPick) => void;
  /** V4 start step, Task 79: a path debate's dig (each pick a path: its words at most 1,000 characters). Absent: today's dig. */
  pathsParent?: boolean;
  /**
   * The ticked list of the cards, where each is a path of the dig and may be linked: the place it is of shows it in place of its pick
   * boxes and rows. Absent: the boxes alone.
   */
  cards?: DigCards;
  /** Task 79: the dig's path rows, drawn under the picks (two picks or more that make paths). Absent: no rows. */
  digPaths?: Omit<V4DigPathsProps, "catalog">;
  /**
   * A dig of this debate once it is public, refused for details that could identify a person, text by text: the note under each pick
   * the person typed that they were found in (by the pick's key), as on a public page's dig box. Absent or empty: none.
   */
  typedNotes?: ReadonlyMap<string, TypedNote>;
  /** "Use this wording" under such a pick: the rewrite takes that pick's words on the tray; nothing is sent. */
  onUseRewrite?: (key: string, text: string) => void;
  /** The same for the dig's question (the brief's, as the person left it): shown by the dig button. Absent or null: none. */
  questionNote?: TypedNote | null;
  /** "Use this wording" under the question's note: the rewrite waits for the brief, which opens on it at the next press. */
  onUseQuestionRewrite?: (text: string) => void;
  /** The question's rewrite the person chose to use, for the brief to open on (`serial` tells two apart). Absent: none. */
  questionOffer?: Readonly<{ text: string; serial: number }>;
  /** The person's own public debate: each card ticked under its main question is a dig of its own, and none can be linked. */
  cardsApart?: boolean;
}>;

/** On the tree and the outline, at most this many suggestions per path; the panel lists them all. */
const SHOWN_ON_MAP = 2;
/** The contract's longest pick text (WEB_CONTRACT_LIMITS.pickTextMaxChars). */
const PICK_TEXT_MAX = 2000;

function shortLine(text: string, max = 70): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.\-–—]+$/u, "")}…`;
}

/**
 * The plain sentence for a refusal the page shows beside the picks. Task 79: `pathsParent`, a path debate's dig, whose words are
 * a path's question (TOO_LONG says its 1,000 characters).
 */
export function refusalLine(refusal: PickRefusal, planTier: V4PlanTier, catalog: MessageCatalog, pathsParent = false): string {
  // A table, one line per refusal (the source audit wants no switch without an exhaustive fall-through).
  const lines: Readonly<Record<PickRefusal, () => string>> = {
    OTHER_PATH: () => t(catalog, "v4.suggest.otherPath"),
    FULL: () => (planTier === "free"
      ? t(catalog, "v4.suggest.freeCap", { count: picksMax("free") })
      : t(catalog, "v4.suggest.full")),
    EMPTY: () => t(catalog, "v4.suggest.empty"),
    TOO_LONG: () => (pathsParent ? t(catalog, "v4.digPaths.ownTooLong") : t(catalog, "v4.suggest.tooLong", { count: PICK_TEXT_MAX })),
    PATHS_FULL: () => t(catalog, "v4.digPaths.full"),
    CARDS_FULL: () => t(catalog, "v4.suggest.cardsFull")
  };
  return lines[refusal]();
}

/** A sign no catalogue word holds, so a sentence splits around the place a value goes. */
const WORD_SLOT = "\u2063\u2063";

/** The design's visible "Pick to dig" beside a pick box (the box keeps its whole sentence as its name). */
export function pickWord(catalog: MessageCatalog): string {
  return (t(catalog, "v4.suggest.pick", { text: WORD_SLOT }).split(WORD_SLOT)[0] ?? "").replace(/[\s:：]+$/u, "");
}

/** Whether a card of this place is a dig of its own when ticked, never one of several "picked to dig together". */
export function digsApart(choice: V4DigChoice | undefined, pathId: string | null): boolean {
  return choice?.cardsApart === true && pathId === null;
}

/** A pick box's name for screen readers: what a tick does with this card. */
export function pickName(text: string, apart: boolean, catalog: MessageCatalog): string {
  return apart ? t(catalog, "v4.suggest.pick", { text }) : t(catalog, "v4.map.pick", { question: text });
}

/** A dig button's label ("Dig here · up to 3%") in the design's parts: the button's words, and what follows them. */
export function labelParts(label: string): Readonly<{ words: string; rest: string | null }> {
  const at = label.indexOf(" · ");
  return at < 0 ? { words: label, rest: null } : { words: label.slice(0, at), rest: label.slice(at + 3) };
}

/**
 * The design's line beside a dig button ("Up to 3% of today. You can still finish your report."), from the button's share and
 * the period line the page lends ("of today · you can still finish your report"); null when either is not known.
 */
export function digShareLine(share: number | null, periodLine: string | null, catalog: MessageCatalog): string | null {
  if (share === null || periodLine === null) return null;
  const scope = (["PERSON_DAY", "PERSON_WEEK", "PERSON_MONTH"] as const).find((one) => t(catalog, `v4.dig.period.${one}`) === periodLine);
  return scope === undefined ? null : t(catalog, `v4.dig.shareLine.${scope}`, { percent: share });
}

/**
 * A dig button's words: the design shows the words alone on the button; the rest of its label (its share, or when it can
 * start) stays in its name for screen readers, so the button is named and reads as before.
 */
export function DigButtonWords(props: Readonly<{ label: string }>): ReactNode {
  const { words, rest } = labelParts(props.label);
  return <>{words}{rest === null ? null : <span className="sr">{` · ${rest}`}</span>}</>;
}

/** Stands in for the path's label while the sentence around it is read from the catalogue (the label is AI text). */
const PATH_SLOT = "\u0000path\u0000";

/**
 * dig-f22: the one visible line above the first pick box greyed for `reason`, on the map and in the phone outline:
 * "Your picks are on “Mostly renewables”." (picks of another path wait), or the plan's cap ("On the Free plan a dig
 * combines up to 3 picks."). Only the path's own label is marked as AI text. It appears at once with the soft highlight.
 */
export function V4PickReason(props: Readonly<{ reason: PickRefusal; choice: V4DigChoice; paths: readonly V4Path[]; catalog: MessageCatalog }>) {
  const { reason, choice, catalog } = props;
  if (reason !== "OTHER_PATH") {
    return <p className="sm mut m4PickReason v4Highlight" role="note">{refusalLine(reason, choice.planTier, catalog, choice.pathsParent === true)}</p>;
  }
  const path = choice.draft.group === null ? undefined : props.paths.find((candidate) => candidate.id === choice.draft.group);
  const label = path === undefined ? "" : shortLine(cardLabel(path.line), 40);
  const [before = "", after = ""] = t(catalog, "v4.suggest.picksOn", { path: PATH_SLOT }).split(PATH_SLOT);
  return (
    <p className="sm mut m4PickReason v4Highlight" role="note">
      {before}
      {label.length > 0
        ? <span data-ai-generated="true">{label}</span>
        : t(catalog, path === undefined ? "v4.panel.crumbRoot" : "v4.map.pathUntitled")}
      {after}
    </p>
  );
}

/**
 * V4 start step, Task 62 (spec §2.5): the main question's "+ N more" picks, first in its "Where to dig from here", as rows of
 * that list: a pick box (closed with its reason read aloud when it cannot join the picks), the path's title (AI text), "New"
 * when the AIs found it after the person had looked, and its question. Null when nothing can be dug or none is offered.
 */
export function V4MorePickRows(props: Readonly<{ picks: readonly V4DigPick[]; choice: V4DigChoice; catalog: MessageCatalog }>) {
  const { choice, catalog } = props;
  const toggle = choice.onToggleMainPick;
  const more = props.picks.filter((pick): pick is Extract<V4DigPick, { kind: "MORE" }> => pick.kind === "MORE");
  if (!choice.canDig || toggle === undefined || more.length === 0) return null;
  const picked = new Set(choice.draft.picks.map((pick) => pick.key));
  return (
    <>
      {more.map((pick) => {
        const isPicked = picked.has(pick.key);
        const refusal = isPicked ? null : choice.refusalFor(null, true);
        return (
          <li key={pick.key} className="mp-pOpen m4PanelOpenRow m4MorePick">
            <label className={cx("chk m4PanelPick", isPicked && "on")}>
              <input type="checkbox" className="sr" checked={isPicked} disabled={refusal !== null} onChange={() => toggle(pick)} />
              <span className="chkBox" aria-hidden="true"><I.tick /></span>
              <span className="sr">
                {pickName(shortLine(pick.more.title), digsApart(choice, null), catalog)}
                {refusal === null ? null : ` ${refusalLine(refusal, choice.planTier, catalog, choice.pathsParent === true)}`}
              </span>
            </label>
            <span className="mp-pOpenB m4MorePickBody">
              <span className="row g8">
                <span className="b m4PanelRowTitle" data-ai-generated="true">{pick.more.title}</span>
                {pick.more.isNew ? <span className="tag m4MoreNew">{t(catalog, "v4.paths.moreNew")}</span> : null}
              </span>
              <span className="sm t2 m4MapNote" data-ai-generated="true">{shortLine(pick.more.question, 120)}</span>
            </span>
          </li>
        );
      })}
      {/* Task 79: the main question's picks as path rows, right under them. */}
      {choice.digPaths !== undefined && choice.draft.group === null && choice.draft.picks.some((pick) => pick.kind === "MORE") ? (
        <li className="mp-pRowWide m4PanelOpenRow m4DigPathsRow">
          <V4DigPaths {...choice.digPaths} catalog={catalog} />
        </li>
      ) : null}
    </>
  );
}

/** One group of pick boxes as it is drawn: its open questions in order, and whether its suggestion leaves are drawn. */
export type PickGroup = Readonly<{ key: string; path: V4Path | null; open: readonly V4OpenQuestion[]; suggestions: boolean }>;

/** Where a reason line goes: before this open question's row (its id), or before the group's suggestions ("suggestions"). */
export type PickReasonPlace = Readonly<{ reason: PickRefusal; before: string }>;

/**
 * dig-f22: for each reason a box can be greyed for, the group (in the order drawn) that shows the first box greyed for it,
 * and where in that group the line goes. A picked box is never greyed; nothing is placed at the deepest level (no box can
 * be picked there, and the page says so once at the top).
 */
export function pickReasonPlaces(groups: readonly PickGroup[], picked: ReadonlySet<string>, choice: V4DigChoice | undefined):
  ReadonlyMap<string, PickReasonPlace> {
  const places = new Map<string, PickReasonPlace>();
  if (choice === undefined || !choice.canDig || choice.draft.picks.length === 0) return places;
  const placed = new Set<PickRefusal>();
  for (const group of groups) {
    let found: PickReasonPlace | null = null;
    for (const question of group.open) {
      // A point a dig left open has no pick box (it is dug through its path), so no reason line goes above it.
      if (question.stillOpen !== undefined) continue;
      const reason = picked.has(question.id) ? null : choice.refusalFor(question.pathId, true);
      if (reason !== null) {
        found = { reason, before: question.id };
        break;
      }
    }
    if (found === null && group.suggestions && group.path !== null && shownSuggestions(group.path, choice).closed > 0) {
      const reason = choice.refusalFor(group.path.id, true);
      if (reason !== null) found = { reason, before: "suggestions" };
    }
    if (found !== null && !placed.has(found.reason)) {
      placed.add(found.reason);
      places.set(group.key, found);
    }
  }
  return places;
}

/**
 * The suggestions a path shows on the tree and the outline: the picked ones always, then the first ones in the answer's
 * order, at most two unless more are picked; the rest are in the panel ("{count} more"). `closed`: how many of those
 * shown have a box that cannot join the picks now.
 */
export function shownSuggestions(path: V4Path, choice: V4DigChoice): Readonly<{ shown: readonly DigSuggestion[]; more: number; closed: number }> {
  const all = choice.canDig ? path.suggestions ?? [] : [];
  const picked = pickedSuggestionIds(choice.draft);
  const mine = all.filter((item) => picked.has(item.suggestion_id));
  const shown = [...mine, ...all.filter((item) => !picked.has(item.suggestion_id))].slice(0, Math.max(SHOWN_ON_MAP, mine.length));
  const closed = choice.refusalFor(path.id, true) === null ? 0 : shown.filter((item) => !picked.has(item.suggestion_id)).length;
  return { shown, more: all.length - shown.length, closed };
}

/**
 * A pick box for one suggestion, drawn as the design's box (k.chk) over a real, visually hidden checkbox. Closed (with its
 * reason read aloud) when it cannot join the draft. `word`: the design's visible "Pick to dig" beside the box (on the map).
 */
function SuggestionBox(props: Readonly<{
  path: V4Path; suggestion: DigSuggestion; choice: V4DigChoice; catalog: MessageCatalog; className: string; word?: boolean;
}>) {
  const { path, suggestion, choice, catalog } = props;
  const picked = pickedSuggestionIds(choice.draft).has(suggestion.suggestion_id);
  const refusal = picked ? null : choice.canDig ? choice.refusalFor(path.id, true) : null;
  const closed = !choice.canDig || refusal !== null;
  return (
    <label className={cx("chk", picked && "on", props.className)}>
      <input
        type="checkbox"
        className="sr"
        checked={picked}
        disabled={closed}
        onChange={() => choice.onToggleSuggestion(path.id, suggestion)}
      />
      <span className="chkBox" aria-hidden="true"><I.tick /></span>
      {props.word === true ? <span className="sm" aria-hidden="true">{pickWord(catalog)}</span> : null}
      <span className="sr">
        {t(catalog, "v4.suggest.pick", { text: shortLine(suggestion.text) })}
        {refusal !== null ? ` ${refusalLine(refusal, choice.planTier, catalog, choice.pathsParent === true)}` : null}
      </span>
    </label>
  );
}

/** The kind of a suggestion, as a small label. */
function KindTag(props: Readonly<{ suggestion: DigSuggestion; catalog: MessageCatalog }>) {
  return <span className="sm mut m4SugKind">{t(props.catalog, suggestionKindKey(props.suggestion))}</span>;
}

/**
 * The tree and the outline: a path's first suggestions, each with its kind and a pick box; the rest are in the panel
 * ("{count} more"). Selecting the row opens the path in the panel, where they can be edited.
 */
export function SuggestionLeaves(props: Readonly<{
  path: V4Path;
  choice: V4DigChoice;
  onOpenPath: (event: MouseEvent<HTMLElement>) => void;
  variant: "tree" | "outline";
  catalog: MessageCatalog;
}>) {
  const { path, choice, catalog } = props;
  // The picked ones always show, then the first ones in the answer's order.
  const { shown, more } = shownSuggestions(path, choice);
  if (shown.length === 0) return null;
  const picked = pickedSuggestionIds(choice.draft);
  const tree = props.variant === "tree";
  const leaf = tree ? "mp-leaf m4MapLeaf m4MapLeafSuggestion" : "m4OutRow m4OutSuggestion";
  return (
    <>
      {shown.map((suggestion) => {
        const on = picked.has(suggestion.suggestion_id);
        return (
          <li key={`suggestion/${path.id}/${suggestion.suggestion_id}`} className={leaf}>
            {/* The design's open-question card: its one button holds its words, the pick box lies over its foot. */}
            <div className={cx("card tight dash mp-open mp-cb m4Sug", on && "on m4SugPicked")}>
              <button type="button" className="mp-cbMain m4SugMain" data-row={`suggestion:${suggestion.suggestion_id}@path:${path.id}`} onClick={props.onOpenPath}>
                <KindTag suggestion={suggestion} catalog={catalog} />
                <span className="mp-oq m4SugText" data-ai-generated="true">{shortLine(suggestion.text)}</span>
                <span className="row between g8 mp-openFoot">
                  <span className="sm b">{t(catalog, "v4.ground.open")}</span>
                  <PickRoom catalog={catalog} />
                </span>
              </button>
              <SuggestionBox path={path} suggestion={suggestion} choice={choice} catalog={catalog} className="mp-cbPick m4MapPick" word />
            </div>
          </li>
        );
      })}
      {more > 0 ? (
        <li className={leaf}>
          <button type="button" className="btn out sm mp-more m4MapMore" data-row={`suggestions-more@path:${path.id}`} onClick={props.onOpenPath}>
            {t(catalog, "v4.suggest.more", { count: more })}
          </button>
        </li>
      ) : null}
    </>
  );
}

/**
 * The room the pick box laid over a card's foot takes in the card's last line (the lead's `.mp-cbRoom`): the same box and
 * words, unseen, so the card's words never run under the box whatever the language.
 */
export function PickRoom(props: Readonly<{ catalog: MessageCatalog }>) {
  return (
    <span className="mp-cbRoom mp-pRoom" aria-hidden="true">
      <span className="chkBox" /><span className="sm">{pickWord(props.catalog)}</span>
    </span>
  );
}

/** A catalogue line that ends in an arrow ("Choose what to dig ›"): the words alone; the design draws the arrow. */
export function arrowless(text: string): string {
  return text.replace(/\s*[›▸»→]\s*$/u, "");
}

/**
 * On the tree and the outline, under a path that already has a dig (and every path of a dig's own map): opens the path in
 * the panel, where the person chooses what to dig. journey-f13 (owner's screen review, 3 Nov): it no longer says "Dig
 * here too", which promised a dig it did not start; it says where it goes, "Choose what to dig ›" (dig-f31's words).
 */
export function DigHereTooLeaf(props: Readonly<{
  onOpenPath: (event: MouseEvent<HTMLElement>) => void;
  variant: "tree" | "outline";
  catalog: MessageCatalog;
  /** The path it hangs under: its row keeps one id on the map's arrow keys (map-f10). */
  pathId?: string;
}>) {
  return (
    <li className={props.variant === "tree" ? "mp-leaf m4MapLeaf m4MapLeafSuggestion" : "m4OutRow m4OutSuggestion"}>
      <button
        type="button"
        className="btn out sm mp-more m4MapMore m4SugAgain"
        {...(props.pathId === undefined ? {} : { "data-row": `dig-here-too@path:${props.pathId}` })}
        onClick={props.onOpenPath}
      >
        {arrowless(t(props.catalog, "v4.dig.chooseWhat"))}<I.right />
      </button>
    </li>
  );
}

/** Stands in for the picks' path title while the sentence around it is read from the catalogue (the title is AI text). */
const PLACE_MARK = "\u0000place\u0000";

/** dig-f5: "Your picks are waiting on “Mostly renewables”." with the title marked as the AI's words when it is. */
function WaitingOn(props: Readonly<{ title: Readonly<{ text: string; ai: boolean }>; catalog: MessageCatalog }>) {
  const [before = "", after = ""] = t(props.catalog, "v4.suggest.waitingOn", { path: PLACE_MARK }).split(PLACE_MARK);
  return (
    <p className="m4PanelText">
      {before}
      <span data-ai-generated={props.title.ai ? "true" : undefined}>{props.title.text}</span>
      {after}
    </p>
  );
}

/**
 * The browser check (4 Nov): "Change the wording" and "Add your own view" go away when pressed, and so do the box's own
 * buttons when it closes, so focus fell to the page. It now moves into the box when it opens and back to the button that
 * opened it when it closes (or, where that button is not shown, to the pick box in `row`). Nothing is kept anywhere.
 * The wave-2 checks (4 Nov): where neither is shown (an own view that fills the plan's pick cap takes "Add your own view"
 * away), focus goes to the last picked row's Remove in `section` (the view just added), else to its first pick box that
 * can be pressed, else to the section itself, never to the page.
 */
function useBoxFocus(row?: RefObject<HTMLElement | null>, section?: RefObject<HTMLElement | null>): Readonly<{
  box: RefObject<HTMLTextAreaElement | null>;
  opener: RefObject<HTMLButtonElement | null>;
  focusBox: () => void;
  focusOpener: () => void;
}> {
  const box = useRef<HTMLTextAreaElement | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const [request, setRequest] = useState<Readonly<{ to: "box" | "opener"; count: number }> | null>(null);
  useEffect(() => {
    if (request === null) return;
    const target = request.to === "box"
      ? box.current
      : opener.current ?? row?.current?.querySelector<HTMLInputElement>("input[type=checkbox]") ?? sectionFallback(section?.current ?? null);
    target?.focus();
    // The second browser check (4 Nov): the box opened under the pinned dig block, its lower half and its buttons behind it.
    // The whole editor is brought into view (the panel column's scroll padding keeps it clear of the pinned block).
    const editor = request.to === "box" ? box.current?.closest<HTMLElement>(".m4SugEditor") ?? null : null;
    if (editor !== null && typeof editor.scrollIntoView === "function") editor.scrollIntoView({ block: "nearest" });
  }, [request, row, section]);
  const focusBox = useCallback((): void => setRequest((last) => ({ to: "box", count: (last?.count ?? 0) + 1 })), []);
  const focusOpener = useCallback((): void => setRequest((last) => ({ to: "opener", count: (last?.count ?? 0) + 1 })), []);
  return { box, opener, focusBox, focusOpener };
}

/** Where focus goes in the choosing section when the button that opened a box is gone (see useBoxFocus). */
function sectionFallback(section: HTMLElement | null): HTMLElement | null {
  if (section === null) return null;
  const removes = section.querySelectorAll<HTMLButtonElement>(".m4SugRowPlain button");
  const last = removes.item(removes.length - 1) as HTMLButtonElement | null;
  if (last !== null) return last;
  const box = section.querySelector<HTMLInputElement>("input[type=checkbox]:not(:disabled)");
  if (box !== null) return box;
  if (!section.hasAttribute("tabindex")) section.setAttribute("tabindex", "-1");
  return section;
}

/** One suggestion in the panel: its pick box, its text (or the person's wording), and "Edit this path". */
function PanelSuggestion(props: Readonly<{ path: V4Path; suggestion: DigSuggestion; choice: V4DigChoice; catalog: MessageCatalog }>) {
  const { path, suggestion, choice, catalog } = props;
  const key = `suggestion:${suggestion.suggestion_id}`;
  const pick = choice.draft.picks.find((candidate) => candidate.key === key);
  const editedText = pick?.kind === "SUGGESTION" && isEdited(pick) ? pick.text : null;
  const row = useRef<HTMLLIElement | null>(null);
  return (
    <li ref={row} className={cx("mp-pSug m4SugRow", pick !== undefined && "m4SugPicked")}>
      <div className="mp-pOpen m4SugRowHead">
        <SuggestionBox path={path} suggestion={suggestion} choice={choice} catalog={catalog} className="m4PanelPick" />
        <p className="mp-pOpenB m4SugRowText">
          {/* dig-f21: the person's wording follows the direction it was typed in. */}
          {editedText !== null
            ? <span dir="auto">{editedText}</span>
            : <span data-ai-generated="true">{suggestion.text}</span>}
          {editedText !== null ? <> <span className="tag m4SugTag">{t(catalog, "v4.suggest.edited")}</span></> : null}
        </p>
      </div>
      {pick === undefined ? null : <TypedPickNote pickKey={key} choice={choice} catalog={catalog} />}
      <SuggestionWording suggestion={suggestion} text={pick?.kind === "SUGGESTION" ? pick.text : suggestion.text} ticked={pick !== undefined}
        refused={pick === undefined && choice.refusalFor(path.id, true) !== null} onTick={() => choice.onToggleSuggestion(path.id, suggestion)}
        row={row} choice={choice} catalog={catalog} />
    </li>
  );
}

/** "Change the wording" of a suggestion, and the box it opens: the words written there are what is dug. */
export function SuggestionWording(props: Readonly<{
  suggestion: DigSuggestion;
  /** Its words as they are now, the AI's or the person's. */
  text: string;
  ticked: boolean;
  /** It cannot be ticked now, so its words cannot be changed either. */
  refused: boolean;
  /** Ticks it, or takes the tick back. */
  onTick: (on: boolean) => void;
  row?: RefObject<HTMLElement | null>;
  choice: V4DigChoice;
  catalog: MessageCatalog;
}>) {
  const { suggestion, text: startText, ticked, choice, catalog } = props;
  const id = useId();
  const key = `suggestion:${suggestion.suggestion_id}`;
  // dig-f23: a wording being edited stays in the page while the person looks at another question.
  const typedKey = `edit:${suggestion.suggestion_id}`;
  const [editing, setEditingNow] = useState<string | null>(() => choice.typed?.get(typedKey) ?? null);
  const [problem, setProblem] = useState<PickRefusal | null>(null);
  // The wording the box starts with is not "typed words": only a change is kept as worth asking about.
  const setEditing = (text: string | null): void => {
    setEditingNow(text);
    choice.typed?.set(typedKey, text, startText);
  };
  // dig-f14: whether starting the edit ticked the box, so Cancel can put the tick back as it was. Kept beside the typed
  // wording in the page's memory (its text equals its start, so it never counts as typed words), never in the browser.
  const tickedKey = `edit-ticked:${suggestion.suggestion_id}`;
  const setTickedByEdit = (by: boolean): void => {
    choice.typed?.set(tickedKey, by ? "yes" : null, "yes");
  };
  const [tickedByEdit, setTickedByEditNow] = useState(() => choice.typed?.get(tickedKey) === "yes");
  const focus = useBoxFocus(props.row);
  const startEdit = (): void => {
    // Editing a suggestion picks it, so the wording the person writes is what is sent.
    if (!ticked) props.onTick(true);
    setTickedByEditNow(!ticked);
    setTickedByEdit(!ticked);
    setProblem(null);
    setEditing(startText);
    focus.focusBox();
  };
  const saveEdit = (): void => {
    if (editing === null) return;
    // Picks cleared while the wording waited in the page: editing picks it again, as starting the edit did.
    if (!ticked) props.onTick(true);
    const refused = choice.onEditPick(key, editing);
    setProblem(refused);
    if (refused === null) {
      setEditing(null);
      setTickedByEditNow(false);
      setTickedByEdit(false);
      focus.focusOpener();
    }
  };
  const cancelEdit = (): void => {
    // dig-f14: an edit that ticked the box gives the tick back on Cancel; a box ticked before the edit stays ticked.
    if (tickedByEdit && ticked) props.onTick(false);
    setTickedByEditNow(false);
    setTickedByEdit(false);
    setProblem(null);
    setEditing(null);
    focus.focusOpener();
  };
  if (editing === null) {
    return props.refused ? null
      : <button ref={focus.opener} type="button" className="link sm mp-pLinkBtn mp-pUnder m4Link m4SugEdit" onClick={startEdit}>{t(catalog, "v4.suggest.edit")}</button>;
  }
  return (
    <div className="field mp-pEditor mp-pUnder m4SugEditor">
      <label className="sr" htmlFor={`${id}-edit`}>{t(catalog, "v4.suggest.editLabel")}</label>
      <textarea
        ref={focus.box}
        id={`${id}-edit`}
        className="textarea m4SugInput"
        dir="auto"
        value={editing}
        maxLength={PICK_TEXT_MAX}
        rows={3}
        onChange={(event) => setEditing(event.target.value)}
      />
      {problem !== null ? <p className="err m4SugProblem" role="alert"><I.warn /><span>{refusalLine(problem, choice.planTier, catalog, choice.pathsParent === true)}</span></p> : null}
      <div className="row g8 m4SugEditorActions">
        <button type="button" className="btn sm m4Btn" onClick={saveEdit}>{t(catalog, "v4.suggest.editDone")}</button>
        <button type="button" className="btn quiet sm m4Link" onClick={cancelEdit}>{t(catalog, "v4.suggest.cancel")}</button>
      </div>
    </div>
  );
}

/** The check's note under a pick the person typed, when its dig was refused for details that could identify a person in it. */
export function TypedPickNote(props: Readonly<{ pickKey: string; choice: V4DigChoice; catalog: MessageCatalog }>) {
  const note = props.choice.typedNotes?.get(props.pickKey);
  if (note === undefined) return null;
  return (
    <V4TypedTextNote of="view" note={note} found={t(props.catalog, "v4.dig.personalDetails.boxFound")} catalog={props.catalog}
      disabled={props.choice.onUseRewrite === undefined} onUse={(text) => props.choice.onUseRewrite?.(props.pickKey, text)} />
  );
}

/** "Add your own view": the person's words, added to this path's dig as their own (never as a finding). */
function OwnView(props: Readonly<{ path: V4Path; choice: V4DigChoice; section: RefObject<HTMLElement | null>; catalog: MessageCatalog }>) {
  const { path, choice, catalog, section } = props;
  const id = useId();
  // dig-f23: an own view typed but not added yet stays in the page while the person looks at another question.
  const typedKey = `own:${path.id}`;
  const [text, setTextNow] = useState<string | null>(() => choice.typed?.get(typedKey) ?? null);
  const setText = (next: string | null): void => {
    setTextNow(next);
    choice.typed?.set(typedKey, next);
  };
  const [problem, setProblem] = useState<PickRefusal | null>(null);
  const refusal = choice.refusalFor(path.id, true);
  const focus = useBoxFocus(undefined, section);
  if (text === null) {
    return refusal === null ? (
      <button ref={focus.opener} type="button" className="btn out sm m4Btn m4SugOwnOpen" onClick={() => { setProblem(null); setText(""); focus.focusBox(); }}>
        <I.plus />{t(catalog, "v4.suggest.ownView")}
      </button>
    ) : null;
  }
  const add = (): void => {
    const refused = choice.onAddOwnView(path.id, text);
    setProblem(refused);
    if (refused === null) {
      setText(null);
      focus.focusOpener();
    }
  };
  // journey-f20 / dig-f26: one line under the box when what is typed here will be public.
  const shownPublicly = choice.publicLine !== undefined;
  return (
    <div className="field mp-pEditor m4SugEditor">
      <label className="label m4SugLabel" htmlFor={`${id}-own`}>{t(catalog, "v4.suggest.ownViewLabel")}</label>
      <textarea
        ref={focus.box}
        id={`${id}-own`}
        className="textarea m4SugInput"
        dir="auto"
        value={text}
        maxLength={PICK_TEXT_MAX}
        rows={3}
        onChange={(event) => setText(event.target.value)}
        {...(shownPublicly ? { "aria-describedby": `${id}-public` } : {})}
      />
      {shownPublicly ? <p id={`${id}-public`} className="help m4PanelHint m4SugPublic" data-public-will-be>{choice.publicLine}</p> : null}
      {problem !== null ? <p className="err m4SugProblem" role="alert"><I.warn /><span>{refusalLine(problem, choice.planTier, catalog, choice.pathsParent === true)}</span></p> : null}
      <div className="row g8 m4SugEditorActions">
        <button type="button" className="btn sm m4Btn" onClick={add}>{t(catalog, "v4.suggest.ownViewAdd")}</button>
        <button type="button" className="btn quiet sm m4Link" onClick={() => { setText(null); focus.focusOpener(); }}>{t(catalog, "v4.suggest.cancel")}</button>
      </div>
    </div>
  );
}

/**
 * The person's own views and the open questions picked on this path (the suggestions show their own boxes). dig-f34:
 * each says what it is, "Open question" or "Your view", so a picked open question never looks like the person's view.
 */
function OtherPicks(props: Readonly<{
  picks: readonly V4DigPick[];
  choice: V4DigChoice;
  /** The choosing section, where focus goes once the last of these is removed. */
  section: RefObject<HTMLElement | null>;
  catalog: MessageCatalog;
}>) {
  const { catalog, section } = props;
  const list = useRef<HTMLUListElement | null>(null);
  // The second browser check (4 Nov): each Remove is named with what it removes ("Remove" then the row's own words), so two
  // Remove buttons are told apart; the shown word comes first (WCAG 2.5.3) and no new words are needed.
  const rowIds = useId();
  // The browser check (4 Nov): Remove takes its own row away, so focus fell to the page. It goes to the next pick's Remove
  // (or the one before), else to "Add your own view", else to the first pick box that can be pressed.
  const [removed, setRemoved] = useState<Readonly<{ index: number; count: number }> | null>(null);
  useEffect(() => {
    if (removed === null) return;
    const left = [...(list.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    const target = left[Math.min(removed.index, left.length - 1)]
      ?? section.current?.querySelector<HTMLElement>(".m4SugOwnOpen")
      ?? section.current?.querySelector<HTMLElement>("input[type=checkbox]:not(:disabled)")
      ?? null;
    target?.focus();
  }, [removed, section]);
  const shown = props.picks.filter((pick) => pick.kind !== "SUGGESTION");
  if (shown.length === 0) return null;
  return (
    <ul ref={list} className="mp-pRows m4SugList">
      {shown.map((pick, index) => (
        <li key={pick.key} className="mp-pPick m4SugRow m4SugRowPlain m4SugPicked">
          <p className="m4SugRowText" id={`${rowIds}-text-${index}`}>
            {pick.kind === "OWN_VIEW"
              // dig-f21: the person's own words follow the direction they were typed in.
              ? <><span className="tag m4SugTag">{t(catalog, "v4.suggest.ownViewTag")}</span> <span dir="auto">{pick.text}</span></>
              : pick.kind === "OPEN"
                ? <><span className="tag m4SugTag">{t(catalog, "v4.suggest.openTag")}</span> <span data-ai-generated="true">{shortLine(pick.question.text, 120)}</span></>
                : null}
          </p>
          <button type="button" className="link sm mp-pLinkBtn m4Link" id={`${rowIds}-remove-${index}`}
            aria-labelledby={`${rowIds}-remove-${index} ${rowIds}-text-${index}`} onClick={() => {
              props.choice.onRemovePick(pick.key);
              setRemoved((last) => ({ index, count: (last?.count ?? 0) + 1 }));
            }}>
            {t(catalog, "v4.suggest.remove")}
          </button>
          <TypedPickNote pickKey={pick.key} choice={props.choice} catalog={catalog} />
        </li>
      ))}
    </ul>
  );
}

/* The money lines live in V4MoneyLines.tsx (the ask page shows them without this panel); still exported from here. */
export { V4MoneyLines } from "@/components/v4/V4MoneyLines";

/**
 * The panel of a path: "Choose what to dig". Its suggestions by kind, each with a pick box and "Edit this path"; "Add your
 * own view"; the one-path line, and Free's cap. Another path's picks waiting: one plain line and "Clear", nothing else.
 * `list`: the path's cards as the ticked list, in place of its boxes and rows.
 */
export function V4DigCompose(props: Readonly<{ path: V4Path; choice: V4DigChoice; catalog: MessageCatalog; locale: string; list?: ReactNode }>) {
  const { path, choice, catalog, list } = props;
  const section = useRef<HTMLElement | null>(null);
  if (!choice.canDig) return null;
  const suggestions = path.suggestions ?? [];
  const mine = choice.draft.group === path.id ? choice.draft.picks : [];
  const elsewhere = choice.draft.picks.length > 0 && choice.draft.group !== path.id;
  const full = !elsewhere && choice.refusalFor(path.id) === "FULL";
  // Task 79: one more pick would give the dig more paths than it may look into.
  const oneMore = elsewhere ? null : choice.refusalFor(path.id, true);
  const pathsFull = oneMore === "PATHS_FULL" || oneMore === "CARDS_FULL" ? oneMore : null;
  return (
    <section ref={section} className="mp-sec m4PanelSection m4Sugs" aria-labelledby={`v4-sug-${path.id}`}>
      <h3 className="h-sec m4PanelH3" id={`v4-sug-${path.id}`}>{t(catalog, "v4.suggest.heading")}</h3>
      {list === undefined ? <p className="sm mut m4PanelHint">{t(catalog, "v4.suggest.oneGroup")}</p> : null}
      {choice.planTier === "free" ? (
        <p className="sm mut m4PanelHint">{t(catalog, "v4.suggest.freeCap", { count: picksMax("free") })}</p>
      ) : null}
      {elsewhere ? (
        <div className="note m4SugElsewhere" role="status">
          <I.info />
          <div className="stack g8">
            {choice.picksPlace === undefined ? (
              <>
                <p className="m4PanelText">{t(catalog, "v4.suggest.otherPath")}</p>
                <button type="button" className="btn out sm m4Btn" onClick={choice.onClear}>{t(catalog, "v4.dig.trayClear")}</button>
              </>
            ) : (
              <>
                <WaitingOn title={choice.picksPlace.title} catalog={catalog} />
                <div className="row g8 m4SugElsewhereActions">
                  <button type="button" className="btn out sm m4Btn" onClick={choice.picksPlace.onGo}>{t(catalog, "v4.suggest.goToPicks")}</button>
                  <button type="button" className="btn out sm m4Btn" onClick={choice.onClear}>{t(catalog, "v4.suggest.clearPicks")}</button>
                </div>
              </>
            )}
          </div>
        </div>
      ) : null}
      {/* dig-f22: the reason sits right above the boxes it greys (Free's cap is said above already). */}
      {full && choice.planTier !== "free" ? <p className="sm mut m4PanelHint">{t(catalog, "v4.suggest.full")}</p> : null}
      {list === undefined && pathsFull !== null ? <p className="sm mut m4PanelHint">{refusalLine(pathsFull, choice.planTier, catalog)}</p> : null}
      {suggestions.length === 0
        // A failure to make suggestions is said as one, never as "none offered"; the person can still add their own view.
        ? <p className="sm t2">{t(catalog, path.suggestionsFailed === true ? "v4.suggest.failed" : "v4.suggest.none")}</p>
        : list !== undefined ? null : suggestionsByKind(suggestions).map((group) => (
          <div key={group.group} className="stack g8 m4SugGroup">
            <h4 className="sm b m4PanelSmallHead">{t(catalog, group.key)}</h4>
            <ul className="mp-pRows m4SugList">
              {group.suggestions.map((suggestion) => (
                <PanelSuggestion
                  key={suggestion.suggestion_id}
                  path={path}
                  suggestion={suggestion}
                  choice={choice}
                  catalog={catalog}
                />
              ))}
            </ul>
          </div>
        ))}
      {list ?? <OtherPicks picks={mine} choice={choice} section={section} catalog={catalog} />}
      {/* Task 79 (dig-f35): the picks as path rows, under the picks. */}
      {list === undefined && choice.digPaths !== undefined && mine.length > 0 ? <V4DigPaths {...choice.digPaths} catalog={catalog} /> : null}
      {elsewhere ? null : <OwnView key={`own/${path.id}`} path={path} choice={choice} section={section} catalog={catalog} />}
      {/* journey-f23 (owner's screen review): no "N picked" count; the picks are marked above and shown as chips in the tray. */}
    </section>
  );
}
