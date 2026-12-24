import { randomUUID } from "node:crypto";
import { costEnvelopeDay, type AskClarifyChargeEntry } from "@debateai/budget";
import type { FundingBasis } from "@debateai/kernel";
import type { BeforeStartLinks, MadeFor } from "./start-step/before-start.js";

/**
 * THE TWO CHECKS OF A QUESTION COUNT IN THE PERSON'S QUOTA: the check whether it may be asked (question-check/check.ts) and the call that decides
 * its language (question-language/decider.ts), at Next, at "Show me the paths", at Start and for a dig. No run exists yet, so each call has the
 * record of the other small calls before Start (0144's writer, as a dig's brief), named with its question or dig box: Start gives them to the
 * debate, and they come back when the site stops it.
 *
 * What counts, and what does not:
 *  · a call the check passed on counts at once, a first try whose reply could not be read included, by the vendor's own counts;
 *  · a question the check refuses, or one no AI could check, starts nothing and cannot go on: neither of its two calls counts;
 *  · a call whose vendor named no counts never counts;
 *  · nobody signed in has no quota: such a call has no bill at all.
 * Whatever does not count on a person stays the site's own cost, recorded where the site records it.
 */

/** One answered call of a check: what the vendor's own counts come to. */
export type CheckSend = Readonly<{ provider: string; model: string; chargeMicros: number; inputTokens: number; outputTokens: number }>;
/**
 * Where a check's calls are counted: on the person's quota, or, when it does not count there, as the site's own cost by `site`. Exactly one of
 * the two for each call. Never throws.
 */
export type CheckBill = Readonly<{ count(send: CheckSend, site: () => Promise<void>): Promise<void> }>;
export type CheckPayer = Readonly<{ ownerRef: string; funding: FundingBasis | null }> & MadeFor;
/** A bill is made before the calls it counts are sent, so a call that ends after its Start is still given to it (before-start.ts). */
export type CheckCharges = Readonly<{ billFor(payer: CheckPayer): CheckBill }>;

export function createCheckCharges(deps: Readonly<{
  /** The writer of a small call before Start: the ledger's row and the person's, in one transaction. */
  record(entry: AskClarifyChargeEntry): Promise<void>;
  making?: BeforeStartLinks["making"];
  clock(): Date;
  report(line: Readonly<{ event: string; code: string }>): void;
  newId?: () => string;
}>): CheckCharges {
  const newId = deps.newId ?? randomUUID;
  return Object.freeze({
    billFor({ ownerRef, funding, tryRef }): CheckBill {
      const grant = funding?.kind === "INTERNAL" ? Object.freeze({ grantId: funding.grantId, grantEventId: funding.grantEventId }) : null;
      const written = tryRef === null ? undefined : deps.making?.(tryRef);
      return Object.freeze({
        async count(send: CheckSend, site: () => Promise<void>): Promise<void> {
          try {
            await deps.record(Object.freeze({ spendId: newId(), ownerRef, providerRef: `ask-clarify:${send.provider}:${send.model}`,
              chargedOn: costEnvelopeDay(deps.clock()), chargeMicros: send.chargeMicros, inputTokens: send.inputTokens, outputTokens: send.outputTokens,
              grant, tryRef }));
          } catch {
            try {
              deps.report({ event: "api.checks_before_start.charge_unrecorded", code: "RECORD_DOWN" });
            } catch {
              // the report never changes the record
            }
            return asSites(site);
          }
          await written?.();
        }
      });
    }
  });
}

/** The bill of a check whose end another check decides: counted once `passed` says so, and the site's otherwise. */
export function billOncePassed(bill: CheckBill, passed: Promise<boolean>): CheckBill {
  return Object.freeze({ count: async (send: CheckSend, site: () => Promise<void>): Promise<void> =>
    await passed.catch(() => false) ? bill.count(send, site) : asSites(site) });
}

/**
 * The bill of one Start: its calls are kept until the Start has ended, for a Start the site itself refuses (its AIs are busy, or only one company's
 * can be reached) used nothing from the quota, and the page says so. `end(true)`: they count; `end(false)`: they are the site's. A call that comes
 * after the end follows it.
 */
export function heldBill(bill: CheckBill): Readonly<{ bill: CheckBill; end(counts: boolean): Promise<void> }> {
  let kept: (() => Promise<void>)[] = [];
  let ended: boolean | null = null;
  const take = (send: CheckSend, site: () => Promise<void>): Promise<void> => ended === true ? bill.count(send, site) : asSites(site);
  return Object.freeze({
    bill: Object.freeze({
      async count(send: CheckSend, site: () => Promise<void>): Promise<void> {
        if (ended === null) kept.push(() => take(send, site));
        else await take(send, site);
      }
    }),
    async end(counts: boolean): Promise<void> {
      if (ended !== null) return;
      ended = counts;
      const calls = kept;
      kept = [];
      for (const call of calls) await call();
    }
  });
}

/** The site's own record says itself when it fails; it never fails the check. */
async function asSites(site: () => Promise<void>): Promise<void> {
  await site().catch(() => undefined);
}
