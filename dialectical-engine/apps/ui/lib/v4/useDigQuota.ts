"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { TypicalShare } from "@debateai/contract";
import type { AskRoom, AskRoomQuery } from "../billing/room.js";
import type { MessageCatalog } from "../i18n/translate.js";
import { effectiveDigMode, v4RoomQuery } from "./askConfig.js";
import { digButtonLabel, digPeriodLine, digWaitLine, digWaitOf, shareOfTarget, type DigShares, type V4DigQuota } from "./digQuota.js";
import { digTypicalShare, digUpToPercent, readDigRoom, readDigShare } from "./money.js";
import { useQuotaRefresh } from "./quotaPulse.js";
import type { DigMode, DigTarget, ReadingLevel } from "./types.js";

/*
 * The map page's dig buttons and their quota (owner's screen review, 3 Nov 2026), worked out from the room reads only.
 *  - dig-f5: each button's share comes from its own check with the server. The page's main room read (useV4Ask) is for the
 *    dig it would send now: the person's picks when there are some, else a whole path or one open question. While picks
 *    wait, a second read asks the share of a whole path (or one open question), so another place's "Dig here" never shows
 *    the picks' share. That read is made only when the main read names a share at all, and again only when what it asks
 *    changes.
 *  - dig-f11 / map-f9: after something used quota (lib/v4/quotaPulse.ts: a dig sent or finished, the question finished)
 *    and when the person comes back to the tab, the main read is asked again, so the buttons grey as soon as new digs
 *    wait for a reset, not after a refused press.
 * Each read costs no AI call and no quota. Nothing is kept anywhere.
 */

/** The plan the room read was for, as useV4Ask decides it (the server's plan; team funding counts as paid). */
function planTierOf(room: AskRoom): "free" | "premium" {
  if ("funding" in room) return "premium";
  return room.plan_id === null || room.plan_id === "FREE" ? "free" : "premium";
}

/**
 * The room query of a dig, as useV4Ask asks it: the main read's own settings, the dig's parent and mode, and how many
 * picks it combines (0: a whole path or one open question, which names no picks).
 */
export function digRoomQuery(room: AskRoom, parentRunId: string, mode: DigMode, readingLevel: ReadingLevel, picks: number): AskRoomQuery {
  const planTier = planTierOf(room);
  return {
    ...v4RoomQuery(mode, readingLevel, {
      planTier,
      shapeSettings: room.shape_settings === true,
      lengthSettings: room.length_settings === true,
      ...(room.settings_version === undefined ? {} : { settingsVersion: room.settings_version })
    }),
    dig_parent: parentRunId,
    dig_mode: effectiveDigMode(mode, planTier),
    ...(picks > 0 ? { dig_picks: picks } : {})
  };
}

/**
 * The room query of a dig on a public page: the main read's own settings, the page (no run of the person's), and the dig's mode. The
 * answer gives that dig's share, for each number of paths where the server counts them, as a dig on the person's own debate.
 */
export function publicDigRoomQuery(room: AskRoom, publicRef: string, mode: DigMode, readingLevel: ReadingLevel): AskRoomQuery {
  const { dig_parent: _parent, ...base } = digRoomQuery(room, publicRef, mode, readingLevel, 0);
  return { ...base, dig_public_ref: publicRef };
}

/**
 * A public page's dig reads, one per mode the person can choose (Free: Quick look only), asked once the page's main read answered
 * and again after each quota moment. Null for a mode not read yet or not readable (the box then says no share).
 */
export function usePublicDigRooms(room: AskRoom | null, publicRef: string, readingLevel: ReadingLevel): Readonly<Record<DigMode, AskRoom | null>> {
  const modes: readonly DigMode[] = room === null ? [] : planTierOf(room) === "free" ? ["quick"] : ["quick", "thorough"];
  const key = room === null ? null : JSON.stringify(modes.map((mode) => publicDigRoomQuery(room, publicRef, mode, readingLevel)));
  const [read, setRead] = useState<Readonly<{ key: string; rooms: Readonly<Record<DigMode, AskRoom | null>> }> | null>(null);
  const refresh = useCallback(() => {
    if (key === null) return;
    const queries = JSON.parse(key) as AskRoomQuery[];
    void Promise.all(queries.map((query) => readDigRoom(query))).then((answers) => {
      const rooms = { quick: null, thorough: null } as Record<DigMode, AskRoom | null>;
      answers.forEach((answer, at) => { rooms[(queries[at]!.dig_mode ?? "quick") as DigMode] = answer; });
      setRead({ key, rooms: Object.freeze(rooms) });
    });
  }, [key]);
  useEffect(() => {
    refresh();
  }, [refresh]);
  useQuotaRefresh(refresh, key !== null);
  return read !== null && read.key === key ? read.rooms : NO_PUBLIC_DIG_ROOMS;
}
const NO_PUBLIC_DIG_ROOMS: Readonly<Record<DigMode, AskRoom | null>> = Object.freeze({ quick: null, thorough: null });

/**
 * The dig room read at another depth than the switch's, for a failed dig that is tried again as deep as it was; asked again after each quota
 * moment. `mode` null: none is asked. Null while it is not read, or not readable: no figure is then said.
 */
export function useDigRoomAt(room: AskRoom | null, parentRunId: string | null, mode: DigMode | null, readingLevel: ReadingLevel): AskRoom | null {
  const key = room === null || parentRunId === null || mode === null ? null : JSON.stringify(digRoomQuery(room, parentRunId, mode, readingLevel, 0));
  const [read, setRead] = useState<Readonly<{ key: string; room: AskRoom | null }> | null>(null);
  const refresh = useCallback(() => {
    if (key === null) return;
    void readDigRoom(JSON.parse(key) as AskRoomQuery).then((next) => setRead({ key, room: next }));
  }, [key]);
  useEffect(() => {
    refresh();
  }, [refresh]);
  useQuotaRefresh(refresh, key !== null);
  return read !== null && read.key === key ? read.room : null;
}

function shareOf(room: AskRoom | null): number | null {
  return digUpToPercent(room);
}

/** The main read, asked again after each quota moment: the newest answer for the same question, else the page's own. */
function useLiveDigRoom(room: AskRoom | null, mainKey: string | null): AskRoom | null {
  const [fresh, setFresh] = useState<Readonly<{ base: AskRoom; key: string; room: AskRoom }> | null>(null);
  const refresh = useCallback(() => {
    if (room === null || mainKey === null) return;
    const base = room;
    void readDigRoom(JSON.parse(mainKey) as AskRoomQuery).then((next) => {
      if (next !== null) setFresh({ base, key: mainKey, room: next });
    });
  }, [room, mainKey]);
  useQuotaRefresh(refresh, mainKey !== null);
  // A new read of the page's own (another question: other picks, another mode) replaces anything read here.
  return fresh !== null && fresh.base === room && fresh.key === mainKey ? fresh.room : room;
}

/** dig-f5: the shares per kind of dig, from the main read and, while picks wait, a second read for a whole dig. */
function useDigShares(room: AskRoom | null, parentRunId: string | null, picks: number, mode: DigMode, readingLevel: ReadingLevel): DigShares {
  const main = shareOf(room);
  const wholeKey = useMemo(
    () => (room === null || parentRunId === null || picks === 0 || main === null
      ? null : JSON.stringify(digRoomQuery(room, parentRunId, mode, readingLevel, 0))),
    [room, parentRunId, picks, main, mode, readingLevel]
  );
  const [whole, setWhole] = useState<Readonly<{ key: string; percent: number | null }> | null>(null);
  useEffect(() => {
    if (wholeKey === null) return undefined;
    let active = true;
    void readDigShare(JSON.parse(wholeKey) as AskRoomQuery).then((percent) => {
      if (active) setWhole({ key: wholeKey, percent });
    });
    return () => {
      active = false;
    };
  }, [wholeKey]);
  const wholeShare = parentRunId === null ? null : picks === 0 ? main : whole !== null && whole.key === wholeKey ? whole.percent : null;
  const picksShare = parentRunId === null || picks === 0 ? null : main;
  return useMemo(() => Object.freeze({ whole: wholeShare, picks: picksShare }), [wholeShare, picksShare]);
}

/**
 * What the map page lends its dig buttons (the panel, the tray and the phone's pinned bar), and the room read it works
 * from (the page's own, or the newer one read after a quota moment).
 */
export function useDigQuota(input: Readonly<{
  /** The page's main room read (useV4Ask: for the picks when there are some). */
  room: AskRoom | null;
  /** The debate a dig would dig (null: no dig can start from this map). */
  parentRunId: string | null;
  /** How many picks wait (0: the main read is for a whole path or one open question). */
  picks: number;
  mode: DigMode;
  readingLevel: ReadingLevel;
  catalog: MessageCatalog;
  locale: string;
}>): Readonly<{ quota: V4DigQuota; room: AskRoom | null }> {
  const { parentRunId, picks, mode, readingLevel, catalog, locale } = input;
  const mainKey = input.room === null || parentRunId === null
    ? null : JSON.stringify(digRoomQuery(input.room, parentRunId, mode, readingLevel, picks));
  const room = useLiveDigRoom(input.room, mainKey);
  const shares = useDigShares(room, parentRunId, picks, mode, readingLevel);
  const quota = useMemo<V4DigQuota>(() => {
    const wait = digWaitOf(room);
    const share = (target: DigTarget): number | null => (wait === null ? shareOfTarget(target, shares) : null);
    const anyShare = shares.whole !== null || shares.picks !== null;
    // The main read's typical share, for the dig that read is for (the picks while some wait, else a whole dig); the whole dig's
    // second read carries none, so its line keeps today's words.
    const mainTypical = digTypicalShare(room);
    const typical = (target: DigTarget): TypicalShare | null =>
      (mainTypical === null || share(target) === null || (target.kind === "picks") !== (picks > 0) ? null : mainTypical);
    return Object.freeze({
      label: (target: DigTarget, tray?: boolean) => digButtonLabel({ target, share: share(target), wait, catalog, locale, tray: tray === true }),
      share,
      typical,
      periodLine: wait === null && anyShare ? digPeriodLine(room, catalog) : null,
      waitLine: digWaitLine(room, catalog, locale)
    });
  }, [room, shares, picks, catalog, locale]);
  return { quota, room };
}
