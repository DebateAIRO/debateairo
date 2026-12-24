import type { PostgresWorkAlarmRepository, WaitingLineCount, WorkAlarmLevel, WorkAlarmTimes } from "@debateai/db";
import { teamAlarm } from "@debateai/kernel";
import { MailDeliveryError } from "./mail-channel.js";

/**
 * THE TEAM HEARS OF WORK THAT WAITS TOO LONG (migration 0295). Once a minute the release that is current asks each source what waits and
 * since when. The database raises a level when the oldest has waited ten minutes, when one has waited an hour, once a day after that, and
 * once when it is over if an email had gone out; and it hands each email to one sender, whichever processes look at the same minute.
 *
 * Every level raised is a team alarm (a journal line, and a row the Team page lists), with or without an email. A source without `mail`,
 * or a server without the team's address, sends none; the alarm is stored and listed all the same, and nothing is owed later.
 *
 * It only reads what waits: it asks no AI and never changes, starts or ends a waiting debate. Another kind of waiting work is another source.
 */
export type WorkAlarmKind = "DEBATES_WAITING" | "DEBATES_HELD_BY_SITE" | "PUBLISH_WAITING" | "DIG_CHECK_WAITING" | "DELETE_NOT_FINISHED";

/** How many wait, since when the oldest, and its debate when it has one. */
export type WaitingWork = Readonly<{ items: number; oldestSince: Date | null; runId: string | null }>;
export type WorkAlarmSource<W extends WaitingWork = WaitingWork> = Readonly<{
  kind: WorkAlarmKind;
  /** Reads only. A failure leaves the kind's alarm as it was: it is never taken for an empty line. */
  waiting: (now: Date) => Promise<W>;
  /** Sends the team's email of this level; it throws when no email went out, and is then asked again later. */
  mail?: (level: WorkAlarmLevel, waiting: W, now: Date) => Promise<void>;
  /** There are no words to say that it is over: the end is still recorded and listed, and no email is sent for it. */
  noAllClear?: boolean;
}>;
/** Keeps each source's own counts typed inside it, so that a list may hold sources of different counts. */
export type AnyWorkAlarmSource = Readonly<{ kind: WorkAlarmKind; look: (now: Date) => Promise<Readonly<{ waiting: WaitingWork; mail: ((level: WorkAlarmLevel) => Promise<void>) | null }>> }>;
export function workAlarmSource<W extends WaitingWork>(source: WorkAlarmSource<W>): AnyWorkAlarmSource {
  const { kind, mail, noAllClear = false } = source;
  return Object.freeze({ kind, look: async (now: Date) => {
    const waiting = await source.waiting(now);
    // An all clear is owed only while nothing waits, and nothing else is then.
    return { waiting, mail: mail === undefined || (noAllClear && waiting.items === 0) ? null : (level: WorkAlarmLevel) => mail(level, waiting, now) };
  } });
}

/**
 * Ten minutes, one hour, then once a day. An empty line is over after ten quiet minutes, so one that empties for a moment and fills again
 * tells the team once, not at every turn.
 */
export const WORK_ALARM_TIMES: WorkAlarmTimes = Object.freeze({ firstMinutes: 10, loudMinutes: 60, againMinutes: 24 * 60, quietMinutes: 10 });

/** The team alarms' names. At most one a level of a spell, so a day never comes near the 200 rows a name may list. */
export const WORK_WAITS_TOO_LONG = "WORK_WAITS_TOO_LONG" as const;
export const WORK_WAITS_NO_LONGER = "WORK_WAITS_NO_LONGER" as const;

export type WorkAlarmsOptions = Readonly<{
  repository: Pick<PostgresWorkAlarmRepository, "look" | "claim" | "settle">;
  sources: readonly AnyWorkAlarmSource[];
  diagnosticOf: (error: unknown) => string;
  times?: WorkAlarmTimes;
  clock?: () => Date;
  raise?: typeof teamAlarm;
  log?: (line: string) => void;
}>;

export class WorkAlarms {
  constructor(private readonly options: WorkAlarmsOptions) {}

  /** One look at every source, one after the other. A source that fails is said in the journal and holds back no other. */
  async pass(): Promise<void> {
    for (const source of this.options.sources) {
      try { await this.#pass(source); } catch (error) { this.#failed("look", source.kind, error); }
    }
  }

  #failed(part: "look" | "mail" | "mail_record", kind: WorkAlarmKind, error: unknown): void {
    (this.options.log ?? console.error)(JSON.stringify({ event: `api.work_alarm.${part}_failed`, kind, diagnostic: this.options.diagnosticOf(error) }));
  }

  async #pass(source: AnyWorkAlarmSource): Promise<void> {
    const { repository, times = WORK_ALARM_TIMES, clock = () => new Date(), raise = teamAlarm } = this.options;
    const now = clock();
    const { waiting, mail } = await source.look(now);
    const { raised, closed } = await repository.look({ kind: source.kind, at: now, ...waiting, times });
    if (raised !== null && raised !== "ALL_CLEAR") {
      raise(WORK_WAITS_TOO_LONG, { code: source.kind, level: raised, items: waiting.items,
        oldestMinutes: waiting.oldestSince === null ? null : Math.floor((now.getTime() - waiting.oldestSince.getTime()) / 60_000),
        since: waiting.oldestSince?.toISOString() ?? null, ...(waiting.runId === null ? {} : { runId: waiting.runId }) });
    }
    if (closed) raise(WORK_WAITS_NO_LONGER, { code: source.kind });
    if (mail === null) return;
    const claim = await repository.claim(source.kind, now);
    if (claim === null) return;
    let sent = true;
    try { await mail(claim.level); } catch (error) {
      // A mail program that did not answer in time may still have sent it: that one is not tried again.
      sent = error instanceof MailDeliveryError && error.operatorCode === "SENDMAIL_TIMEOUT";
      this.#failed("mail", source.kind, error);
    }
    // An email that went out and could not be noted stays claimed, so it is never sent twice.
    try { await repository.settle(claim.claimId, clock(), sent); } catch (error) { this.#failed("mail_record", source.kind, error); }
  }
}

/** The debates and digs in line, as the emails say them. */
export type WaitingDebates = WaitingWork & Readonly<{ debates: number; digs: number; people: number }>;
/** `usual`: every one of them waits because the site's day is used up or all its places are taken, and for no other reason of the site's. */
export type HeldBySite = WaitingDebates & Readonly<{ usual: boolean }>;

const NOTHING: HeldBySite = Object.freeze({ items: 0, oldestSince: null, runId: null, debates: 0, digs: 0, people: 0, usual: true });

/**
 * The waiting line's two sources, both from the database's one count of the line.
 *   DEBATES_WAITING       waits for busy AIs (AIS), as the line itself counts them; none before the step that lets a debate wait for them.
 *   DEBATES_HELD_BY_SITE  waits for the site itself: its day is used up or the line ahead (SITE), every place is taken (SITE_BUSY),
 *                         another release takes over (SWITCHING), or nobody has written why (NONE).
 * A debate that waits for its own person's quota or places (PERSON) is no alarm: the line leaves it out. Both count a wait from when it began
 * for this reason: time spent in line for a quota before it is never part of it.
 */
export function waitingLineSources(input: Readonly<{
  readLine: (now: Date) => Promise<readonly WaitingLineCount[]>;
  mailForAis?: WorkAlarmSource<WaitingDebates>["mail"];
  /** Has no words for the all clear, so none is asked of it. */
  mailForSite?: WorkAlarmSource<HeldBySite>["mail"];
}>): readonly AnyWorkAlarmSource[] {
  const counted = async (now: Date, forAis: boolean): Promise<HeldBySite> =>
    (await input.readLine(now)).filter((row) => (row.reason === "AIS") === forAis).reduce<HeldBySite>((sum, row) => {
      const older = sum.oldestSince === null || row.oldestSince < sum.oldestSince;
      return { items: sum.items + row.debates + row.digs, debates: sum.debates + row.debates, digs: sum.digs + row.digs, people: sum.people + row.people,
        oldestSince: older ? row.oldestSince : sum.oldestSince, runId: older ? row.runId : sum.runId, usual: sum.usual && (row.reason === "SITE" || row.reason === "SITE_BUSY") };
    }, NOTHING);
  const { mailForAis, mailForSite } = input;
  return Object.freeze([
    workAlarmSource<WaitingDebates>({ kind: "DEBATES_WAITING", waiting: (now) => counted(now, true), ...(mailForAis === undefined ? {} : { mail: mailForAis }) }),
    workAlarmSource<HeldBySite>({ kind: "DEBATES_HELD_BY_SITE", waiting: (now) => counted(now, false), noAllClear: true, ...(mailForSite === undefined ? {} : { mail: mailForSite }) })
  ]);
}
