import type { TypicalShare } from "@debateai/contract";
import type { AskRoom } from "../billing/room.js";
import { t, tPlural, type MessageCatalog } from "../i18n/translate.js";
import { digTypicalShare, limitLine, limitWindowOf, resetText, sharePeriodOf, typicalWholePercent, type LimitWindow } from "./money.js";
import { timesShare } from "./severalDigs.js";
import type { DigTarget } from "./types.js";

/*
 * The owner's screen review (3 Nov 2026): what every dig button on the map says about the quota, in one place. Pure
 * functions: nothing here reads or keeps anything.
 *  - journey-f13 / public-d3 A: one dig button, "Dig here · up to 3%"; dig-f5: with picks, "Dig into your picks · up to
 *    6%" (one pick: map-f14's "Dig into this", the owner's answer to question 1 of 5 Nov, B, in the panel, the phone bar,
 *    the tray and a public dig box alike); the tray, "Dig into these · up to 5%". "Dig here too" and "Dig deeper here" are gone. The
 *    share is on the button (the Undo note repeats it) and in no other line. dig-f5: "up to", not "about", until the
 *    server's estimate stops counting every rewrite above a deep dig as if every level changes (still so on 4 Nov:
 *    apps/api ask-room.ts #digUpdatesPartMicros); the word is one catalogue line (v4.undo.barShare), so the switch to
 *    "about" is one line.
 *  - dig-f5: each button's share comes from its own check with the server (lib/v4/useDigQuota.ts): a whole path or one
 *    open question has one share, the person's picks another; a button whose share is not known shows its words alone.
 *  - public-d3 A / journey-f8: the period is named once, by the Quick look / Thorough switch, with the approved
 *    reassurance: "of today · you can still finish your report" ("of this month" on Free; the window the server names,
 *    map-f33). A share that changed shows its change in grey for 2 seconds ("+4%", "−2%"), never in red.
 *  - dig-f11 / journey-f14 / journey-f15: while new digs wait for a reset, every dig button stays where it is, greyed,
 *    with the reset time on it ("Dig here · after 08:00"), and a visible line beside it says why and from when (the
 *    approved day line; the week's and the month's own lines). Nothing starts by itself.
 */

/** The share the page knows per kind of dig (null: not known). */
export type DigShares = Readonly<{ whole: number | null; picks: number | null }>;

/** While new digs wait for a reset: which window holds them, and until when. */
export type DigWait = LimitWindow;

/** New digs wait for this window's reset (public-f24: whichever server switch is in force); null while digs can start. */
export function digWaitOf(room: AskRoom | null): DigWait | null {
  return limitWindowOf(room);
}

/** This dig's share: the picks' read for the picks, the whole read for a whole path or one open question; else none. */
export function shareOfTarget(target: DigTarget, shares: DigShares): number | null {
  if (target.kind === "picks") return shares.picks;
  if (target.kind === "open" && target.questions.length !== 1) return null;
  return shares.whole;
}

/** "after 08:00", "after Monday 09:00", or "on December 1" (journey-f15: one way to write a reset). */
export function waitWords(wait: DigWait, catalog: MessageCatalog, locale: string): string {
  const when = resetText(wait.at, wait.scope, locale);
  return wait.scope === "PERSON_MONTH" ? t(catalog, "v4.dig.on", { date: when }) : t(catalog, "v4.dig.after", { time: when });
}

/** The button's own words: "Dig here", "Dig into this" (one pick), "Dig into your picks", or in the tray, for several picks, "Dig into these". */
export function digWords(target: DigTarget, catalog: MessageCatalog, locale: string, tray = false): string {
  if (target.kind !== "picks") return t(catalog, "v4.panel.dig");
  if (tray && target.picks.length >= 2) return t(catalog, "v4.dig.trayDigThese");
  return tPlural(catalog, "v4.dig.yourPicks", target.picks.length, locale);
}

/**
 * The dig button's whole label: "Dig here · up to 3%"; while new digs wait for a reset, "Dig here · after 08:00";
 * without a known share, the words alone.
 */
export function digButtonLabel(input: Readonly<{
  target: DigTarget; share: number | null; wait: DigWait | null; catalog: MessageCatalog; locale: string; tray?: boolean;
}>): string {
  const { target, share, wait, catalog, locale } = input;
  const words = digWords(target, catalog, locale, input.tray === true);
  if (wait !== null) return `${words} · ${waitWords(wait, catalog, locale)}`;
  return withShare(words, share, catalog);
}

/** A dig button's words with its share: "Dig here · up to 3%"; without a known share, the words alone. */
export function withShare(words: string, share: number | null, catalog: MessageCatalog): string {
  return share === null ? words : `${words} · ${t(catalog, "v4.undo.barShare", { percent: share })}`;
}

/**
 * journey-f13 / dig-f5 on a public page's dig box (the wave-2 review, 4 Nov): the box digs the person's picks (its chips
 * and own views), so its button reads as the map's picks button, "Dig into this · up to 3%" ("Dig into your picks" for more).
 */
export function picksButtonLabel(count: number, share: number | null, catalog: MessageCatalog, locale: string): string {
  return withShare(tPlural(catalog, "v4.dig.yourPicks", count, locale), share, catalog);
}

/** public-d3 A: the period, once, by the Quick look / Thorough switch: "of today · you can still finish your report". */
export function digPeriodLine(room: AskRoom | null, catalog: MessageCatalog): string {
  return t(catalog, `v4.dig.period.${sharePeriodOf(room)}`);
}

/**
 * The owner's answer to question 34 (5 Nov 2026, A, and its follow-up): a public page's dig box names the period alone,
 * "of today" ("of this month" on Free; the window the server names, read-f19 / journey-f8), for every reader of the page,
 * its owner included. The person's own map keeps digPeriodLine's "of today · you can still finish your report".
 */
export function publicDigPeriodLine(room: AskRoom | null, catalog: MessageCatalog): string {
  return t(catalog, `v4.public.dig.period.${sharePeriodOf(room)}`);
}

/**
 * dig-f11: the line beside a greyed dig button. The day: the approved "You've used what today allows for digging. Write
 * your report now, or keep digging after 14:00."; the week and the month: the V4 limit line of that window (public-f24).
 * Null while digs can start.
 */
export function digWaitLine(room: AskRoom | null, catalog: MessageCatalog, locale: string): string | null {
  const wait = digWaitOf(room);
  if (wait === null) return null;
  if (wait.scope === "PERSON_DAY") return t(catalog, "v4.dig.quotaDayUsed", { time: resetText(wait.at, wait.scope, locale) });
  const line = limitLine(room, locale);
  return line === null ? null : t(catalog, line.key, line.values);
}

/** journey-f8: a share that changed, as its grey mark: "+4%" or "−2%" (the real minus sign); null when it did not change. */
export function shareChangeText(before: number, after: number): string | null {
  const change = after - before;
  if (change === 0) return null;
  return change > 0 ? `+${change}%` : `−${-change}%`;
}

/**
 * A dig's quote follows the number of paths it argues. Where the room read gives the dig's share for each path count
 * (`dig_share_by_paths`, entry i - 1 for i paths), every dig button reads its own count's entry: the person's picks as the
 * page shaped them (`draftPaths`, for the draft's own target), any other dig one path per pick, a dig that names no pick
 * (a whole path, one open question) one path (lib/v4/suggestions.ts digPathsOfTarget). Without that read (no share per count, an R22
 * debate) or while new digs wait for a reset, the quota's own words stand.
 */
export function quotaByPaths(input: Readonly<{
  quota: V4DigQuota;
  room: AskRoom | null;
  pathsOf: (target: DigTarget) => number;
  catalog: MessageCatalog;
  locale: string;
}>): V4DigQuota {
  const byPaths = input.room?.dig_share_by_paths;
  if (byPaths === undefined || byPaths.length === 0 || input.quota.waitLine !== null) return input.quota;
  // The typical share of the same count, when the read carries one per count; else the quota's own.
  const typicalByPaths = input.room !== null && !("funding" in input.room) ? input.room.dig_typical_share_by_paths : undefined;
  const percentOf = (target: DigTarget): number | null => {
    const paths = input.pathsOf(target);
    const percent = byPaths[Math.min(byPaths.length, Math.max(1, Math.trunc(paths))) - 1];
    if (percent === undefined || percent <= 0) return null;
    // A button's "up to 6%" is the figure the runs rarely go past, so it agrees with the typical line beside it.
    const typicalHigh = typicalByPaths === undefined || typicalByPaths.length === 0 ? null
      : typicalWholePercent(digTypicalShare(input.room, paths), true);
    return typicalHigh ?? percent;
  };
  const { quota, catalog, locale } = input;
  const typical = typicalByPaths === undefined || typicalByPaths.length === 0 ? quota.typical
    : (target: DigTarget): TypicalShare | null => (percentOf(target) === null ? null : digTypicalShare(input.room, input.pathsOf(target)));
  return Object.freeze({
    ...quota,
    ...(typical === undefined ? {} : { typical }),
    share: (target: DigTarget) => percentOf(target) ?? quota.share(target),
    label: (target: DigTarget, tray?: boolean) => {
      const percent = percentOf(target);
      return percent === null ? quota.label(target, tray)
        : digButtonLabel({ target, share: percent, wait: null, catalog, locale, tray: tray === true });
    },
    periodLine: quota.periodLine ?? digPeriodLine(input.room, catalog)
  });
}

/** A label's own words swapped for `words` ("Dig into your picks · up to 6%" → "Dig here · up to 6%"); the rest kept. */
export function labelWithWords(label: string, from: string, words: string): string {
  return label.startsWith(from) ? `${words}${label.slice(from.length)}` : label;
}

/**
 * A place's own dig button keeps "Dig here" when what it digs is that place with angles ticked for it (`placeDig`: a point's
 * angles, lib/v4/suggestions.ts isPointDigTarget), never "Dig into your picks": the person pressed the place's button, and
 * picked nothing of their own. Its share is the one the reads give it, else the point's own (below).
 */
export function withPlaceWords(quota: V4DigQuota, placeDig: (target: DigTarget) => boolean, catalog: MessageCatalog,
  locale: string): V4DigQuota {
  // Without a share per path count in the room read (the server leaves it out where the start step does not run, or under team
  // funding), a point's dig with angles ticked is a dig of picks the page's reads do not price: it keeps the share of the point
  // alone, the one its button showed before an angle was ticked.
  const fallback = (target: DigTarget): number | null => {
    if (quota.waitLine !== null || !placeDig(target) || target.kind !== "picks") return null;
    const first = target.picks[0];
    return first?.kind === "OPEN" ? quota.share(Object.freeze({ kind: "open" as const, questions: Object.freeze([first.question]) })) : null;
  };
  const share = (target: DigTarget): number | null => quota.share(target) ?? fallback(target);
  return Object.freeze({
    ...quota,
    share,
    label: (target: DigTarget, tray?: boolean) => {
      const own = quota.share(target) === null ? fallback(target) : null;
      const label = own === null ? quota.label(target, tray) : digButtonLabel({ target, share: own, wait: null, catalog, locale, tray: tray === true });
      return placeDig(target) ? labelWithWords(label, digWords(target, catalog, locale, tray === true), t(catalog, "v4.panel.dig")) : label;
    }
  });
}

/**
 * A press that starts several digs (`digsOf`: a dig for each card; null, one dig) says how many it starts and what they take together: the
 * sum of what the reads say of each. While new digs wait for a reset, the button keeps the reset time.
 */
export function withSeveralDigs(quota: V4DigQuota, digsOf: (target: DigTarget) => readonly DigTarget[] | null, catalog: MessageCatalog,
  locale: string): V4DigQuota {
  const sum = (digs: readonly DigTarget[]): number | null => digs.reduce<number | null>((all, dig) => {
    const one = quota.share(dig);
    return all === null || one === null ? null : all + one;
  }, 0);
  const typical = quota.typical;
  return Object.freeze({
    ...quota,
    share: (target: DigTarget) => {
      const digs = digsOf(target);
      return digs === null ? quota.share(target) : sum(digs);
    },
    label: (target: DigTarget, tray?: boolean) => {
      const digs = digsOf(target);
      if (digs === null) return quota.label(target, tray);
      const words = t(catalog, "v4.cards.start", { count: digs.length });
      return quota.waitLine === null ? withShare(words, sum(digs), catalog)
        : labelWithWords(quota.label(target, tray), digWords(target, catalog, locale, tray === true), words);
    },
    ...(typical === undefined ? {} : { typical: (target: DigTarget) => {
      const digs = digsOf(target);
      if (digs === null) return typical(target);
      const one = typical(digs[0]!);
      // A first estimate's sentence speaks of one dig.
      return one === null || one.basis === "FIRST" ? null : timesShare(one, digs.length);
    } })
  });
}

/** What the page lends the panel and the tray for the dig buttons' quota words (V4Panel's optional `digQuota`). */
export type V4DigQuota = Readonly<{
  /** The button's whole label for a dig of this target (`tray`: the tray's own words for several picks). */
  label: (target: DigTarget, tray?: boolean) => string;
  /** The share shown on the button for this target (for its grey change mark), or null. */
  share: (target: DigTarget) => number | null;
  /** The period line by the switch; null when no share is known or new digs wait. */
  periodLine: string | null;
  /** New digs wait for a reset: the visible line saying why and from when; null while digs can start. */
  waitLine: string | null;
  /**
   * The typical share of a dig of this target, when the server sent one (`typicalShareLine` says it); absent or null: the share
   * line keeps today's words.
   */
  typical?: (target: DigTarget) => TypicalShare | null;
}>;
