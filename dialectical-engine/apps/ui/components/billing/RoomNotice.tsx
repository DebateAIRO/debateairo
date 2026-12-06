"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { PlanIdSchema } from "@debateai/contract";
import { exhaustive } from "@debateai/kernel";
import type { AskRoom } from "@/lib/billing/room";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { RESET_TIME_MARK, ResetSentence } from "./ResetSentence";

type RoomSentence = Readonly<{
  key: string;
  at: string | null;
  upgrade: boolean;
  waitingRunRef: string | null;
}>;

/**
 * The highest plan. Plans are sealed in price order FREE, PLUS, PRO, MAX (B4a's
 * parser refuses any other order), and `PlanIdSchema` lists them the same way,
 * so its last option has nothing above it to upgrade to.
 */
const TOP_PLAN = PlanIdSchema.options[PlanIdSchema.options.length - 1];

/**
 * A person window that is FULL. The owner's rule is "out of credit: upgrade
 * only" (spec §1.10), so the sentence offers an upgrade and the plans link,
 * except to a person already on the highest plan, who reads the same sentence
 * without its "Or upgrade…" clause and gets no link.
 */
function timed(key: string, topPlanKey: string, room: AskRoom): RoomSentence | null {
  if (room.resets_at === null) return null;
  // NV-43: billing off names no plan (a person's share of the site's day is full), so there is nothing to upgrade to:
  // the top-plan sentence, no clause, no link.
  const top = room.plan_id === TOP_PLAN || room.plan_id === null;
  return Object.freeze({ key: top ? topPlanKey : key, at: room.resets_at, upgrade: !top, waitingRunRef: null });
}

function fullSentence(room: AskRoom): RoomSentence | null {
  // Final review Part 1b, Important 1: only the person's own running debates
  // fill their windows, so the question starts as soon as one of them finishes.
  // One sentence, with no time and no upgrade: nothing was used up.
  if (room.waits_for === "OWN_DEBATES") {
    return Object.freeze({ key: "newDebate.room.ownDebatesFull", at: null, upgrade: false, waitingRunRef: null });
  }
  // Decisions 14 and 24: the team's month has no time to name. An owner can raise it at any moment, and the sentence says so itself.
  if ("funding" in room && room.scope === "TEAM_MONTH") return Object.freeze({key:"newDebate.room.internalTeamFull",at:null,upgrade:false,waitingRunRef:null});
  if ("funding" in room) return Object.freeze({key:room.scope === "PERSON_GRANT" ? "newDebate.room.internalGrantFull" : "newDebate.room.internalWindowFull",at:room.scope === "PERSON_GRANT" ? room.funding.expires_at : room.resets_at,upgrade:false,waitingRunRef:null});
  const scope = room.scope;
  switch (scope) {
    case null:
    case "SITE_DAY":
      return Object.freeze({ key: "newDebate.room.siteFull", at: null, upgrade: false, waitingRunRef: null });
    case "PERSON_DAY":
      return timed("newDebate.room.personDayFull", "newDebate.room.personDayFullTopPlan", room);
    case "PERSON_WEEK":
      return timed("newDebate.room.personWeekFull", "newDebate.room.personWeekFullTopPlan", room);
    case "PERSON_MONTH":
      return timed(
        room.plan_id === "FREE" ? "newDebate.room.freeMonthFull" : "newDebate.room.personMonthFull",
        "newDebate.room.personMonthFullTopPlan",
        room
      );
    default:
      return exhaustive(scope);
  }
}

/**
 * A CLOSE room. The site's day and a team-given quota have their own sentence. A person's month that says whether the
 * estimate fits (`month_fit`) gets one of two: it should fit, or it may need more than what is left, and then the
 * debate pauses at the limit and can be continued from the month's reset, which the sentence names. Neither promises a
 * full run: the month stops running work. Every other person window keeps P5.
 */
function closeSentence(room: AskRoom): RoomSentence {
  const plain = (key: string): RoomSentence => Object.freeze({ key, at: null, upgrade: false, waitingRunRef: null });
  if (room.scope === null || room.scope === "SITE_DAY") return plain("newDebate.room.siteClose");
  if ("funding" in room) return plain("newDebate.room.internalClose");
  if (room.scope === "PERSON_MONTH" && room.month_fit === "FITS") return plain("newDebate.room.personMonthCloseFits");
  if (room.scope === "PERSON_MONTH" && room.month_fit === "MAY_PAUSE" && room.resets_at !== null) {
    return Object.freeze({ key: "newDebate.room.personMonthCloseMayPause", at: room.resets_at, upgrade: false, waitingRunRef: null });
  }
  return plain("newDebate.room.personClose");
}

/**
 * Which sentence the ask page shows (budget spec §1.3, paid-plans spec §2.9):
 *  - FITS: nothing.
 *  - CLOSE: B (the site's day), P5 (a person window), or one of the month's two (`closeSentence`).
 *  - FULL: A (the site's day), or P1, P2, P3 or P4 (Free's month); on the
 *    highest plan, P1–P3 without the upgrade clause and without the link.
 *    When the person's own running debates are all that fill their windows
 *    (`waits_for: OWN_DEBATES`), one sentence instead of P1–P4: no time, no
 *    upgrade.
 *  - ALREADY_WAITING: D, with a link to the waiting debate.
 * None shows a figure or an internal.
 */
export function roomSentence(room: AskRoom | null): RoomSentence | null {
  if (room === null) return null;
  const state = room.room;
  switch (state) {
    case "FITS":
      return null;
    case "CLOSE":
      return closeSentence(room);
    case "FULL":
      return fullSentence(room);
    case "ALREADY_WAITING":
      return room.resets_at === null
        ? null
        : Object.freeze({ key: "newDebate.room.alreadyWaiting", at: room.resets_at, upgrade: false, waitingRunRef: room.waiting_run_ref });
    default:
      return exhaustive(state);
  }
}

/**
 * V4 start step, Task 70b (read-f17): whether the notice shows sentence D (one question already waits, with its start). A
 * page then adds no refusal line of its own beside it, and its buttons wait, described by it: one line, never both.
 */
export function alreadyWaitingShown(room: AskRoom | null): boolean {
  return roomSentence(room)?.key === "newDebate.room.alreadyWaiting";
}

/**
 * Where "Open the waiting debate" leads (V4 review ask-f11, read-f4, public-f21). The notice is shared by the classic
 * pages (/new, the home composer) and the V4 pages, so it reads the address it sits on: on a V4 page (/debates and below) the
 * link opens the waiting debate's V4 map; anywhere else, the classic debate page as before. V4 start step, Task 75d (owner,
 * 5 Nov): the map shows the waiting debate at the level it was asked at, so the link carries no `?level=`, whatever the address
 * says. `address` is the path with its query ("" while it is unknown, e.g. on the server).
 */
export function waitingDebateHref(runRef: string, address: string): string {
  const run = encodeURIComponent(runRef);
  const queryAt = address.indexOf("?");
  const path = queryAt === -1 ? address : address.slice(0, queryAt);
  return path === "/debates" || path.startsWith("/debates/") ? `/debates/${run}` : `/debate/${run}`;
}

/** The address, read from window.location and re-read on Back/Forward. */
function onTraversal(changed: () => void): () => void {
  window.addEventListener("popstate", changed);
  return () => window.removeEventListener("popstate", changed);
}
const readAddress = (): string => `${window.location.pathname}${window.location.search}`;
const noAddress = (): string => "";

function WaitingDebateLink({ runRef, label }: Readonly<{ runRef: string; label: string }>) {
  const address = useSyncExternalStore(onTraversal, readAddress, noAddress);
  return <Link className="roomNoticeLink" href={waitingDebateHref(runRef, address)}>{label}</Link>;
}

export function RoomNotice({ room, catalog, locale }: { room: AskRoom | null; catalog: MessageCatalog; locale: string }) {
  const sentence = roomSentence(room);
  if (sentence === null) return null;
  return (
    <div className="roomNotice" role="status" data-room={room?.room}>
      {sentence.at === null ? (
        <span className="roomNoticeText">{t(catalog, sentence.key)}</span>
      ) : (
        <ResetSentence
          className="roomNoticeText"
          text={t(catalog, sentence.key, { time: RESET_TIME_MARK })}
          at={sentence.at}
          locale={locale}
        />
      )}
      {sentence.upgrade ? (
        <Link className="roomNoticeLink" href="/pricing">{t(catalog, "newDebate.room.upgradeLink")}</Link>
      ) : null}
      {sentence.waitingRunRef === null ? null : (
        <WaitingDebateLink runRef={sentence.waitingRunRef} label={t(catalog, "newDebate.room.openWaiting")} />
      )}
    </div>
  );
}
