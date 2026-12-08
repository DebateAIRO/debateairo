import { randomUUID } from "node:crypto";
import type { LateWorkMailClaim, PostgresLateWorkMailRepository } from "@debateai/db";
import type { TemplatedMailChannel } from "./mail-channel.js";
import { gatedInterval, type ReleaseGate } from "./release-loops.js";

/**
 * LATE, NOT LOST: THE TEAM'S EMAIL (migration 0242). A story or a report whose automatic tries stopped (a day of them, the same
 * failure twice at the same step, or a money stop) is emailed to the team's support mailbox once for each round that stopped (a
 * second day after a "Try again" is emailed again), through the site's own mail program and daily limit, in its own purpose of the
 * standard class (never the reserve kept for sign-in codes and password resets), and at most 20 claims a UTC day. The address is
 * the server's LATE_WORK_NOTICE_TO; with none set, nothing is sent and the team page still lists the item. The mail holds the step,
 * the item's and the debate's ids, the round, the tries, the last failure's code and step and the team page's link: never a word of
 * the debate or of a reply, never the person or their address. Each claim counts as a try: a send that failed, or one whose mark was
 * lost, goes again on a later tick at most twice more, then reads failed on the team page.
 */
export type LateWorkMailInputs = Readonly<{
  repository: Pick<PostgresLateWorkMailRepository, "claimMail" | "completeMail">;
  mail: TemplatedMailChannel;
  /** The site's own address (PUBLIC_APP_URL); the mail links to its team page, on the tab that lists the item. */
  publicAppUrl: string;
  /** The team's support mailbox (LATE_WORK_NOTICE_TO). */
  to: string;
  everyMs?: number;
}>;

const STEP_WORDS = Object.freeze({ STORY: "debate's story", REPORT: "report", PUBLIC_REPORT: "public debate's report" } as const);

/** The mail's params for one claimed round: ids and codes only. */
export function lateWorkMailParams(claim: LateWorkMailClaim, publicAppUrl: string): Readonly<Record<string, string>> {
  const team = new URL("/admin/team", publicAppUrl);
  team.searchParams.set("tab", "problems");
  return Object.freeze({
    step: STEP_WORDS[claim.kind],
    itemId: claim.item_id,
    runId: claim.run_id,
    round: String(Math.min(Math.max(1, claim.round), 20)),
    tries: String(Math.min(claim.tries, 9999)),
    failureCode: claim.last_failure_code,
    failureStep: claim.last_failure_step,
    teamUrl: team.toString(),
    story: claim.kind === "STORY" ? "true" : "false",
    report: claim.kind === "STORY" ? "false" : "true",
    dayOver: claim.given_up_reason === "DAY" ? "true" : "false",
    sameTwice: claim.given_up_reason === "REPEATED" ? "true" : "false",
    moneyStop: claim.given_up_reason === "FINAL" ? "true" : "false"
  });
}

/** One pass: each queued email claimed (the claim counts), sent and marked. Never rejects for one mail. */
export async function drainLateWorkMail(input: LateWorkMailInputs): Promise<number> {
  let sent = 0;
  for (const claim of await input.repository.claimMail(20)) {
    let ok = false;
    try {
      await input.mail.sendTemplated({ to: input.to, templateId: "LATE_WORK_STUCK", locale: "en",
        params: lateWorkMailParams(claim, input.publicAppUrl), messageId: randomUUID() });
      ok = true;
      sent += 1;
    } catch {
      console.error(`[LATE_WORK_MAIL_FAILED] kind=${claim.kind} item=${claim.item_id}`);
    }
    await input.repository.completeMail(claim.kind, claim.item_id, claim.claim, ok).catch(() => undefined);
  }
  return sent;
}

const LATE_WORK_MAIL_EVERY_MS = 60_000;
/** The tick claims rows, so it runs only while this process's release is current (`gate`), as the team notices do. */
export function startLateWorkMail(input: LateWorkMailInputs, gate: ReleaseGate): NodeJS.Timeout {
  let active = false;
  return gatedInterval(gate, () => {
    if (active) return;
    active = true;
    void drainLateWorkMail(input).catch(() => undefined).finally(() => { active = false; });
  }, input.everyMs ?? LATE_WORK_MAIL_EVERY_MS);
}
