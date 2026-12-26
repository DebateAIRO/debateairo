import { randomUUID } from "node:crypto";
import {
  settledChargeForUsage, chargeableUsage, costEnvelopeDay, preStartSpendRef, projectedCallCeilingMicros, projectedCallUsage, readUsageCounters, type LanguageCheckSpendEntry, type PreStartChargeEntry, type PreStartChargeKind,
  type ProviderTargetPrice, type ReportedUsage
} from "@debateai/budget";
import { TypedDomainError, type FundingBasis } from "@debateai/kernel";
import type { BeforeStartLinks, MadeFor } from "./before-start.js";
import { previewModelRow, type ProviderCostEnvelopeSeam, type ProviderDiscoveryTarget } from "@debateai/providers";

/**
 * V4 start step, Task 27 (spec 2026-11-03 §4.1 "Allowance"): THE PER-PERSON CHARGE of every call before Start. No run
 * exists yet, so each call has its own record (0158): one row naming the person, the kind of call, the cost and the
 * time, beside a run-less ledger row that keeps it in the site's day; the windows, a team member's grant and the team's
 * one limit read it, as they read step 2's clarifying call (ask-clarify.ts, 0144), whose rules this follows.
 *
 * The money seam each call is sent with:
 *  · before the send: refused while the record is down (START_STEP_RECORD_DOWN: never spend unrecorded) or when the
 *    target has no price or no reviewed provider (START_STEP_UNPRICED: a call that could not be charged is never sent);
 *  · after it: the vendor's REAL counts only. On the preview the gate settles the money, and a send it refused, or a
 *    reply whose counts cannot be read, settles there at its projection; charging the person that projection would book
 *    spend the vendor may never have billed. A usage-less call charges the person nothing.
 *  · an answer whose counts cannot be read, and a call that was sent, may have been billed and brought no answer (`recordUnanswered`), are
 *    the site's, at the most the call can come to. Never the person's. A record of these that fails is one code line and no more: they
 *    are counted so that the site's book is whole, and a count never stops anybody's call.
 *  · It never throws after a call: a record that fails is one code line (a report that throws is dropped), and the
 *    breaker latches until a restart on a refusal every later record would meet too (42501, 42883, 23514) or on the third
 *    failure in a row (a success resets that count). Nothing here logs the person, the question or the reply.
 *
 * A call that does not count on the person is still money spent: it is the site's own cost (`recordForSite`), one run-less row that names nobody,
 * as a clarifying call nobody got an answer from (ask-clarify.ts), so the site's day and its ceiling hold it. Never both for one call.
 */
export type StartChargeSeam = ProviderCostEnvelopeSeam & Readonly<{ recordForSite: ProviderCostEnvelopeSeam["recordCall"] }>;
export type StartCharges = Readonly<{
  recordDown(): boolean;
  /**
   * Task 57c (owner, 5 Nov: a failed question gives back its path-list charge): `tryRef`, the try the call is made for (Task 57d: the
   * reading's random id its check carries, signing.ts), rides the record, so Start can give the try's charges to its debate and 0165 gives
   * them back if it fails.
   */
  seamFor(input: Readonly<{ ownerRef: string; funding: FundingBasis | null; kind: PreStartChargeKind; target: ProviderDiscoveryTarget } & MadeFor>): StartChargeSeam;
}>;

/**
 * The calls of one answer a person waits for, up to a deadline of the server's own. Until that answer is given they are kept; then those whose
 * vendor had answered by then count, whatever the answer was. When it was "no AI" because the time ran out, a call its vendor answers after
 * that does not count on them: the person never sees it, so it is written as the site's own cost, and `late` says so once for each.
 */
/** A call's cost, written in one of two ways: on the person's quota, or as the site's own. */
export type CallCost = Readonly<{ onThePerson(): Promise<void>; onTheSite(): Promise<void> }>;
export type AnswerCharges = Readonly<{ take(cost: CallCost): Promise<void>; given(timeRanOut: boolean): Promise<void> }>;
export function chargesOfOneAnswer(late: () => void): AnswerCharges {
  let kept: CallCost[] | null = [];
  let ranOut = false;
  return Object.freeze({
    async take(cost: CallCost): Promise<void> {
      if (kept !== null) kept.push(cost);
      else if (ranOut) {
        late();
        await cost.onTheSite();
      } else await cost.onThePerson();
    },
    async given(timeRanOut: boolean): Promise<void> {
      const calls = kept ?? [];
      kept = null;
      ranOut = timeRanOut;
      for (const cost of calls) await cost.onThePerson();
    }
  });
}

const RECORD_LATCHING_CODES: ReadonlySet<string> = new Set(["42501", "42883", "23514"]);
const RECORD_FAILURES_IN_A_ROW = 3;

/** The one form the site's writer takes (0118): codes only. The row names neither the person nor the kind of call. */
const siteSpendRef = (provider: string, model: string): string => `language-check:${provider}:${model}`;

/** The vendor's own counts (an absent side is zero, the cache parts kept), or null when they cannot be read. */
function realUsage(usage: unknown, projection: Readonly<{ requestBytes: number; completionTokenCeiling: number }>): ReportedUsage | null {
  if (usage === undefined || usage === null) return null;
  const parts = readUsageCounters(usage);
  if (parts.malformed || (typeof parts.promptTokens !== "number" && typeof parts.completionTokens !== "number")) return null;
  return chargeableUsage(usage, projection);
}

export function createStartCharges(deps: Readonly<{
  /** The one writer (0158): identity.record_pre_start_charge. */
  record(entry: PreStartChargeEntry): Promise<void>;
  /** The writer of a cost no person pays for (0118): ledger.record_language_check_spend. */
  recordSite(entry: LanguageCheckSpendEntry): Promise<void>;
  /** The target's price (main: previewTargetChargePrice over providerTargetPrice), or null: none. */
  priceOf(providerRef: string): ProviderTargetPrice | null;
  clock(): Date;
  report(line: Readonly<{ event: string; code: string }>): void;
  /** Called as a call for a try begins; what it returns, once that call's charge is written (before-start.ts). */
  making?: BeforeStartLinks["making"];
  newId?: () => string;
}>): StartCharges {
  const newId = deps.newId ?? randomUUID;
  let down = false;
  /** In a row, each writer its own: one that still works never hides that the other does not. */
  const failuresInARow = { person: 0, site: 0 };
  /** `whose` null: a cost that is only counted, which touches the breaker neither way. */
  const unrecorded = (failure: unknown, whose: "person" | "site" | null): void => {
    const code = typeof failure === "object" && failure !== null && "code" in failure ? String(failure.code) : "";
    if (whose !== null) {
      failuresInARow[whose] += 1;
      if (RECORD_LATCHING_CODES.has(code) || failuresInARow[whose] >= RECORD_FAILURES_IN_A_ROW) down = true;
    }
    // Wave 2 review fix (Task 27): the report is this seam's one log line, so a report that throws has nowhere else to go;
    // it is dropped, after the count and the latch above, and recordCall still never throws.
    try {
      deps.report({ event: "api.start_step.charge_unrecorded", code: "RECORD_DOWN" });
    } catch {
      // the report never changes the record
    }
  };
  const charges: StartCharges = {
    recordDown: () => down,
    seamFor(input) {
      const provider = previewModelRow(input.target.model)?.provider ?? null;
      const grant = input.funding?.kind === "INTERNAL"
        ? Object.freeze({ grantId: input.funding.grantId, grantEventId: input.funding.grantEventId }) : null;
      const written = input.tryRef === null ? undefined : deps.making?.(input.tryRef);
      /** What a call came to by the vendor's own counts, or null: nothing to charge. */
      const costOf = (observed: Parameters<ProviderCostEnvelopeSeam["recordCall"]>[0]) => {
        const usage = realUsage(observed.usage, observed.projection);
        const price = deps.priceOf(input.target.providerRef);
        return usage === null || price === null || provider === null ? null
          : { provider, spendId: newId(), chargedOn: costEnvelopeDay(deps.clock()), chargeMicros: settledChargeForUsage(price, usage, observed.usage).chargeMicros,
            inputTokens: usage.promptTokens, outputTokens: usage.completionTokens };
      };
      const bySite = ({ provider: vendor, ...counted }: NonNullable<ReturnType<typeof costOf>>): Promise<void> =>
        deps.recordSite(Object.freeze({ ...counted, providerRef: siteSpendRef(vendor, input.target.model) }));
      /** The site's row of a call that gave nothing to charge by: by the vendor's counts, if there were any, else at the most it can come to. */
      const countOnly = async (observed: Parameters<ProviderCostEnvelopeSeam["recordCall"]>[0]): Promise<void> => {
        try {
          const price = deps.priceOf(input.target.providerRef);
          if (price === null || provider === null) return;
          const most = projectedCallUsage(observed.projection);
          await bySite(costOf(observed) ?? { provider, spendId: newId(), chargedOn: costEnvelopeDay(deps.clock()),
            chargeMicros: projectedCallCeilingMicros(price, observed.projection), inputTokens: most.promptTokens, outputTokens: most.completionTokens });
        } catch (failure) {
          unrecorded(failure, null);
        }
      };
      const seam: StartChargeSeam = {
        assertCallAllowed: () => {
          if (down) throw new TypedDomainError("START_STEP_RECORD_DOWN", "START_STEP_RECORD_DOWN");
          if (provider === null || deps.priceOf(input.target.providerRef) === null) {
            throw new TypedDomainError("START_STEP_UNPRICED", "START_STEP_UNPRICED");
          }
        },
        recordCall: async (observed) => {
          try {
            const cost = costOf(observed);
            if (cost === null) {
              await countOnly(observed);
              return;
            }
            const { provider: vendor, ...counted } = cost;
            await deps.record(Object.freeze({ ...counted, ownerRef: input.ownerRef, kind: input.kind, providerRef: preStartSpendRef(input.kind, vendor, input.target.model),
              grant, tryRef: input.tryRef }));
            failuresInARow.person = 0;
          } catch (failure) {
            unrecorded(failure, "person");
            return;
          }
          await written?.();
        },
        recordForSite: async (observed) => {
          try {
            const cost = costOf(observed);
            if (cost === null) {
              await countOnly(observed);
              return;
            }
            await bySite(cost);
            failuresInARow.site = 0;
          } catch (failure) {
            unrecorded(failure, "site");
          }
        },
        recordUnanswered: countOnly,
        assertUsageReported: () => undefined
      };
      return Object.freeze(seam);
    }
  };
  return Object.freeze(charges);
}
