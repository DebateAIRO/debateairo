import { heldBySiteMail, sendAlarmMail, sendRightNowMail } from "./right-now-mail.js";
import type { HeldBySite, WaitingDebates, WorkAlarmSource } from "./work-alarms.js";

/**
 * The team's emails about debates that wait, as the alarm (./work-alarms.ts) asks for them: it says when and how often, and
 * ./right-now-mail.ts writes and sends the words.
 */
const countsOf = (waiting: WaitingDebates, now: Date): Readonly<{ debates: number; digs: number; people: number; oldestMinutes: number | null }> => ({
  debates: waiting.debates, digs: waiting.digs, people: waiting.people,
  oldestMinutes: waiting.oldestSince === null ? null : Math.floor((now.getTime() - waiting.oldestSince.getTime()) / 60_000)
});

/**
 * For the ones that wait for busy AIs. An email that went out and could not be put on the page's list is only said in the journal: a failure
 * here would read as "not sent", and the team would get it twice.
 */
export function alarmMailForAis(input: Omit<Parameters<typeof sendAlarmMail>[0], "now" | "kind" | "waiting"> & Readonly<{ notNoted: (error: unknown) => void }>):
  NonNullable<WorkAlarmSource<WaitingDebates>["mail"]> {
  const { notNoted, repository, ...sender } = input;
  const noted: typeof repository = {
    read: (now, from) => repository.read(now, from),
    noteMail: async (kind, now) => { try { return await repository.noteMail(kind, now); } catch (error) { notNoted(error); return false; } }
  };
  return (kind, waiting, now) => sendAlarmMail({ ...sender, repository: noted, kind, now, waiting: countsOf(waiting, now) });
}

/** For the ones our own site makes wait. The page's list of emails is about AIs only, so these are not on it; the team's alarms list them. */
export function alarmMailForSite(input: Readonly<{ channel: Parameters<typeof sendRightNowMail>[0]; to: string; publicAppUrl: string }>):
  NonNullable<WorkAlarmSource<HeldBySite>["mail"]> {
  return async (kind, waiting, now) => {
    if (kind === "ALL_CLEAR") throw new TypeError("WORK_ALARM_MAIL_HAS_NO_WORDS");
    await sendRightNowMail(input.channel, input.to, heldBySiteMail(countsOf(waiting, now), waiting.usual, input.publicAppUrl));
  };
}
