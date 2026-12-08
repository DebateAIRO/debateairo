import { randomUUID } from "node:crypto";
import { SELLER_COMPANY } from "@debateai/billing-core";
import type { LateWorkMailClaim, PostgresLateWorkMailRepository } from "@debateai/db";
import type { TemplatedMailChannel } from "./mail-channel.js";
import { gatedInterval, type ReleaseGate } from "./release-loops.js";

/**
 * LATE, NOT LOST: THE TEAM'S EMAIL (migration 0242). A story or a report still not written after a day of tries is emailed once to
 * the team's support address (`SELLER_COMPANY.emails.general`, the address every mail to a person names for replies), through the
 * site's own mail program and daily limit, as a team notice. The mail holds the step, the item's and the debate's ids, the tries,
 * the last failure's code and the team page's link: never a word of the debate or of a reply, never the person or their address.
 * A send that fails is tried again on the next tick, at most ten times, then marked failed (the team page shows it).
 */
export type LateWorkMailInputs = Readonly<{
  repository: Pick<PostgresLateWorkMailRepository, "claimMail" | "completeMail">;
  mail: TemplatedMailChannel;
  /** The site's own address (PUBLIC_APP_URL); the mail links to its team page, on the tab that lists the item. */
  publicAppUrl: string;
  /** The team's support address; absent: SELLER_COMPANY's general address. */
  to?: string;
  everyMs?: number;
}>;

const STEP_WORDS = Object.freeze({ STORY: "debate's story", REPORT: "report", PUBLIC_REPORT: "public debate's report" } as const);

/** The mail's params for one claimed item: ids and codes only. */
export function lateWorkMailParams(claim: LateWorkMailClaim, publicAppUrl: string): Readonly<Record<string, string>> {
  const team = new URL("/admin/team", publicAppUrl);
  team.searchParams.set("tab", "problems");
  return Object.freeze({
    step: STEP_WORDS[claim.kind],
    itemId: claim.item_id,
    runId: claim.run_id,
    tries: String(Math.min(claim.tries, 9999)),
    failureCode: claim.last_failure_code,
    teamUrl: team.toString(),
    story: claim.kind === "STORY" ? "true" : "false",
    report: claim.kind === "STORY" ? "false" : "true"
  });
}

/** One pass: each queued email claimed, sent and marked. Never rejects for one mail. */
export async function drainLateWorkMail(input: LateWorkMailInputs): Promise<number> {
  let sent = 0;
  for (const claim of await input.repository.claimMail(20)) {
    let ok = false;
    try {
      await input.mail.sendTemplated({ to: input.to ?? SELLER_COMPANY.emails.general, templateId: "LATE_WORK_STUCK", locale: "en",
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
