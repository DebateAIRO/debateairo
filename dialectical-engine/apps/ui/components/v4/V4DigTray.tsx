"use client";

import { useEffect, useId, useRef, useState, type Ref, type RefObject } from "react";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import type { V4DigQuota } from "@/lib/v4/digQuota";
import { replayHighlight } from "@/lib/v4/highlight";
import type { MoneyLine } from "@/lib/v4/money";
import { picksMax, type V4PlanTier } from "@/lib/v4/suggestions";
import type { DigMode, DigTarget } from "@/lib/v4/types";
import { useBrowserLayoutEffect } from "@/lib/v4/useBrowserLayoutEffect";
import { V4PickChips } from "./V4ChoiceChips";
import { DigButtonWords, labelParts, V4MoneyLines } from "./V4DigSuggest";
import { pathTitle, TitleText } from "./V4MapTree";
import { V4ShareChange } from "./V4ShareChange";
import { V4KeepPrivateBox, V4OnlyYouNote, type DigsStayPrivate, type KeepPrivateTick } from "./V4KeepPrivateBox";

/*
 * The tray of picks on the map page (row D decision 1), moved out of V4DebateClient so the page only wires it.
 * V4 screen review, 3 Nov 2026 (OWNER-PICKS-2026-11-03.md: dig-f4, map-f14, map-d4 A, journey-f13, dig-f5, dig-f11):
 *  - On a computer it appears only from the second pick (while new digs wait for a reset, from the first: public-d4 A, it
 *    is then the only way to keep a pick), docked at the foot of the panel column (never floating over the map or the
 *    panel), under the panel's own pinned dig block. When that block already digs these picks, the tray offers no second
 *    dig button, only the picks and Clear (lib/v4/digDock.ts).
 *  - A phone has no tray: its pinned bar carries the picks, and the Map sheet lists them with Clear (V4PicksList).
 *  - Its button reads "Dig into these · up to 5%" ("Dig into this" for one), the picks' own share from their own
 *    room read, through the one dig-button helper of lib/v4/digQuota.ts (useDigQuota); a share that changed shows its grey
 *    mark for 2 seconds (journey-f8). While new digs wait for a reset it stays, greyed with the reset time, and the line
 *    beside it says why; pressing it starts nothing (dig-f11, journey-f14).
 * It names the path its picks are on (owner Q-D1: one path per dig) and Free's cap. The picks show as chips, never as a
 * count (journey-f23); on Free no mode word (dig-f8). It appears at once with the shared soft highlight (journey-d1: no
 * move of its own). Nothing here fetches or stores anything.
 */

type PicksTarget = Extract<DigTarget, { kind: "picks" }>;

/**
 * map-d4 A: the docked tray's real height on the panel column (--v4-dock-room), so the panel's pinned dig block sits
 * right above it while the panel scrolls; removed when the tray goes.
 */
function useDockRoom(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const element = ref.current;
    const column = element?.parentElement ?? null;
    if (element === null || column === null) return undefined;
    const set = (): void => column.style.setProperty("--v4-dock-room", `${Math.ceil(element.getBoundingClientRect().height)}px`);
    set();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(set) : null;
    // Its border box, so a change of its padding alone is measured too (as the panel's pinned block, V4Panel.tsx).
    observer?.observe(element, { box: "border-box" });
    return () => {
      observer?.disconnect();
      column.style.removeProperty("--v4-dock-room");
    };
  }, [ref]);
}

/**
 * The browser check (4 Nov): while new digs wait for a reset, or digging rests while the report is written, the panel's
 * pinned dig block right above the docked tray already says why, in the same words. The tray then leaves its own line out
 * and its greyed button points at that visible line instead (journey-f14: a greyed button points at the line that says
 * why). Null: no such line above (the panel shows a dig, or the deepest level), so the tray shows its own. Read again after
 * each of the tray's renders: the page draws the panel and the tray together, so a change of panel redraws the tray too.
 */
function useReasonAbove(ref: RefObject<HTMLElement | null>, reason: string | null): string | null {
  const [above, setAbove] = useState<string | null>(null);
  // Before the browser paints (WHOLE NEW-5, the wave-2 checks): no frame shows the reason twice while this looks.
  useBrowserLayoutEffect(() => {
    const column = ref.current?.parentElement ?? null;
    const line = reason === null || column === null ? undefined
      // The second browser check (4 Nov): a failed dig's "Try this dig again" carries the same line under it (V4DigFailed).
      : [...column.querySelectorAll<HTMLElement>(".m4PanelDig > p[id], .m4DigFailed > p[id][data-dig-rest]")]
        .find((element) => element.textContent === reason);
    const id = line?.id ?? null;
    setAbove((previous) => (previous === id ? previous : id));
  });
  return above;
}

/**
 * A press of a greyed tray button gives the line above that says why the shared highlight again (public-d4 A), as
 * glowOnPage does (V4PublicDig.tsx), without moving focus or the page.
 */
function replayHighlightOf(id: string): void {
  replayHighlight(document.getElementById(id));
}

/** The path the picks are on, then the mode word (left out on Free, which has no Quick look / Thorough choice). */
function TrayText(props: Readonly<{ target: PicksTarget; planTier: V4PlanTier; mode: DigMode | null; catalog: MessageCatalog }>) {
  const { target, catalog } = props;
  const mode = props.planTier === "free" || props.mode === null ? null : t(catalog, `v4.digMode.${props.mode}`);
  if (target.path === null && mode === null) return null;
  return (
    // The redesign splits the " · " line into its parts: the path in bold, the mode word as a tag.
    <p className="row g8 m4DebTrayText">
      {target.path !== null ? <TitleText className="sm b" title={pathTitle(target.path, catalog, 40)} catalog={catalog} /> : null}
      {target.path !== null && mode !== null ? <span className="sr"> · </span> : null}
      {mode === null ? null : <span className="tag">{mode}</span>}
    </p>
  );
}

/** dig-f4: the docked tray on a computer (the page shows it only from the second pick, or the first while digs wait). */
export function V4DigTray(props: Readonly<{
  target: PicksTarget;
  planTier: V4PlanTier;
  mode: DigMode;
  money: readonly MoneyLine[];
  /** The dig buttons' quota words (lib/v4/useDigQuota.ts): the label, the share and the waiting line. */
  quota: V4DigQuota;
  /**
   * report-d2: while the report waits for digs or is written, digging rests: the button is disabled and this line says why
   * ("Digging opens again when your report is written."). Absent or null: digging can start.
   */
  rest?: string | null;
  /** public-f26: on a debate whose page is public, "This adds to your public debate." (null or absent: nothing). */
  publicNote?: string | null;
  /** What the tray's dig costs beside its share: said before the press (null or absent: nothing). */
  digNote?: string | null;
  /**
   * Cards that are a dig each: what is said of them in place of the lines on picks that go together in one dig, where the tray starts
   * them; the panel's own dig block says it where that starts them. Null: nothing, their list says what is linked.
   */
  cardsLine?: "v4.cards.each" | "v4.cards.noLink" | null;
  /** Some of these cards are linked into one path: the line that each is a path of its own is then not said. */
  linked?: boolean;
  /** False when the panel's own pinned dig block already digs these picks: the tray then offers no second button. */
  withDig: boolean;
  onDig: () => void;
  /** The author's map of their public debate, offered to keep a dig private: the box beside the tray's own dig button, the page's tick. */
  keepPrivate?: KeepPrivateTick;
  /** Every dig from this page stays private: said under the tray's own dig button. */
  digsStayPrivate?: DigsStayPrivate;
  onClear: () => void;
  /** The Clear button (dig-f23: focus comes back to it after "Picks cleared" is undone). */
  clearRef?: Ref<HTMLButtonElement>;
  catalog: MessageCatalog;
  locale: string;
}>) {
  const { target, catalog, quota } = props;
  const ref = useRef<HTMLElement | null>(null);
  useDockRoom(ref);
  const waiting = quota.waitLine !== null;
  const rest = props.rest ?? null;
  // journey-f14 / dig-f11 (the wave-2 review, 4 Nov): one pattern with the panel's button: greyed but focusable, pointing at
  // the visible line that says why, and a press gives that line the highlight again.
  const reasonId = useId();
  const [replay, setReplay] = useState(0);
  const greyed = waiting || rest !== null;
  const reasonAbove = useReasonAbove(ref, !props.withDig ? null : rest ?? (waiting ? quota.waitLine : null));
  const label = quota.label(target, true);
  // The " · " tail of the button's words ("up to 5%", "after 08:00") shown beside it; the button keeps it for screen readers.
  const tail = labelParts(label).rest;
  return (
    // The redesign: a raised surface docked at the foot of the panel column, drawn as the panel's dig foot (.mp-pFoot):
    // the picks as tags, the path and mode, the one-path line, then the dig button and Clear.
    <section ref={ref} className="mp-pTray m4DebTray m4DebTrayDock v4Highlight" aria-label={t(catalog, props.cardsLine === undefined ? "v4.dig.trayLabel" : "v4.bar.yourPicks")}>
      <V4PickChips picks={target.picks} label={t(catalog, props.cardsLine === undefined ? "v4.map.picked" : "v4.bar.yourPicks")} />
      <TrayText target={target} planTier={props.planTier} mode={props.mode} catalog={catalog} />
      {props.cardsLine === undefined ? (
        <p className="sm mut m4DebTrayHint">
          {t(catalog, props.linked === true ? "v4.suggest.onePath" : "v4.suggest.oneGroup")}
          {props.planTier === "free" ? <>{" "}{t(catalog, "v4.suggest.freeCap", { count: picksMax("free") })}</> : null}
        </p>
      ) : props.withDig && props.cardsLine !== null ? <p className="sm mut m4DebTrayHint">{t(catalog, props.cardsLine)}</p> : null}
      {/* The share is said once, beside the button that spends it. dig-f11 / journey-f14: while new digs wait, the greyed
          button carries the reset time and this line says why. */}
      {props.withDig
        ? waiting && rest === null
          ? reasonAbove !== null ? null : <p key={replay} id={reasonId} className={`sm t2 m4PanelHint m4DigWaitLine${replay > 0 ? " v4Highlight" : ""}`} role="note">{quota.waitLine}</p>
          : waiting ? null : <V4MoneyLines lines={props.money} catalog={catalog} />
        : null}
      {props.publicNote === null || props.publicNote === undefined ? null : <p className="sm t2 m4DebTrayPublic">{props.publicNote}</p>}
      {!props.withDig || props.digNote === null || props.digNote === undefined ? null : <p className="sm t2 m4DebTrayHint" data-dig-note="">{props.digNote}</p>}
      {props.withDig && props.keepPrivate !== undefined ? (
        <V4KeepPrivateBox {...props.keepPrivate} disabled={greyed} catalog={catalog} />
      ) : null}
      <div className="mp-go m4DebTrayActions">
        {props.withDig ? (
          <span className="row g8 m4DigBtnRow">
            <button
              type="button"
              className={`btn cta${greyed ? " mp-pOff" : ""} m4Btn m4BtnPrimary${greyed ? " m4DigWaiting" : ""}`}
              aria-disabled={greyed ? "true" : undefined}
              aria-describedby={greyed ? reasonAbove ?? reasonId : undefined}
              onClick={() => {
                if (greyed && reasonAbove !== null) replayHighlightOf(reasonAbove);
                else if (greyed) setReplay((count) => count + 1);
                else props.onDig();
              }}
            >
              <DigButtonWords label={label} />
            </button>
            {tail === null ? null : <span className="sm t2 m4TrayShare" aria-hidden="true">{tail}</span>}
            <V4ShareChange share={quota.share(target)} subject={`path:${target.path?.id ?? "root"}`} />
          </span>
        ) : null}
        <button ref={props.clearRef} type="button" className="btn quiet sm m4Link m4DebTrayClear" onClick={props.onClear}>
          {t(catalog, "v4.dig.trayClear")}
        </button>
      </div>
      {props.withDig && props.digsStayPrivate !== undefined ? <V4OnlyYouNote {...props.digsStayPrivate} catalog={catalog} /> : null}
      {props.withDig && rest !== null && reasonAbove === null ? (
        <p key={replay} id={reasonId} className={`sm t2 m4DebTrayHint${replay > 0 ? " v4Highlight" : ""}`} data-dig-rest="">{rest}</p>
      ) : null}
    </section>
  );
}

/**
 * dig-f4 (phone): the Map sheet lists the picks with Clear, so the outline is also the tray; the pinned bar under the
 * sheet carries the dig. From the first pick, since a phone has no tray of its own.
 */
export function V4PicksList(props: Readonly<{
  target: PicksTarget;
  planTier: V4PlanTier;
  onClear: () => void;
  /** The Clear button (dig-f23: focus comes back to it after "Picks cleared" is undone). */
  clearRef?: Ref<HTMLButtonElement>;
  /** public-f26: on a debate whose page is public, "This adds to your public debate." (null or absent: nothing). */
  publicNote?: string | null;
  /** Cards that are a dig each: the list is never named as picked to dig together. */
  apart?: boolean;
  catalog: MessageCatalog;
}>) {
  const { target, catalog } = props;
  return (
    <section className="mp-pTray mp-pTrayList m4DebTray m4DebTrayList" aria-label={t(catalog, props.apart === true ? "v4.bar.yourPicks" : "v4.dig.trayLabel")}>
      <V4PickChips picks={target.picks} label={t(catalog, props.apart === true ? "v4.bar.yourPicks" : "v4.map.picked")} />
      <TrayText target={target} planTier={props.planTier} mode={null} catalog={catalog} />
      {props.publicNote === null || props.publicNote === undefined ? null : <p className="sm t2 m4DebTrayPublic">{props.publicNote}</p>}
      <div className="mp-go m4DebTrayActions">
        <button ref={props.clearRef} type="button" className="btn quiet sm m4Link m4DebTrayClear" onClick={props.onClear}>
          {t(catalog, "v4.dig.trayClear")}
        </button>
      </div>
    </section>
  );
}
