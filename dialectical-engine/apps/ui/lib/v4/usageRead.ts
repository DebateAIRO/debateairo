import type { ContractClient } from "@debateai/contract";
import { sessionHeldNow } from "../pageAccount.js";

/*
 * The person's usage read (GET /v1/billing/usage), once for every reader that asks at the same quota moment. The header's circle
 * (components/v4/V4QuotaPill.tsx) and the map's borrow notices (lib/v4/useBorrowed.ts) both read it after each quota moment and
 * when the tab is shown again (lib/v4/quotaPulse.ts), so the second asks while the first's read is out and gets that same answer.
 * Never one that left with another session: that may be the answer of whoever was signed in before.
 * Plain module (no React), so the money lines can share it too. Memory only.
 */

/** The person's usage read, as every reader of it gets it. */
export type UsageRead = Awaited<ReturnType<ContractClient["getBillingUsage"]>>;

let moment = 0;
let shared: Readonly<{ moment: number; session: string | null; client: object; read: Promise<UsageRead> }> | null = null;

/** A quota moment began (lib/v4/quotaPulse.ts quotaChanged): a read asked from now on is a new one. */
export function nextUsageMoment(): void {
  moment += 1;
}

/**
 * The usage read of this quota moment: the one already out when another reader asked for it at the same moment, else a new one. A
 * read asked after a later moment, or after the shared one ended, is a read of its own; a failure is every asker's.
 */
export function sharedUsageRead(client: Pick<ContractClient, "getBillingUsage">): Promise<UsageRead> {
  const session = sessionHeldNow();
  if (shared !== null && shared.moment === moment && shared.session === session && shared.client === client) return shared.read;
  const read = Promise.resolve().then(() => client.getBillingUsage());
  const entry = Object.freeze({ moment, session, client, read });
  shared = entry;
  const done = (): void => {
    if (shared === entry) shared = null;
  };
  read.then(done, done);
  return read;
}
