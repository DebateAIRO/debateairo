import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { BillingJobQueries, BillingRepository, createPool, EntitlementRepository, migrate, type OutboxJob } from "@debateai/db";
import { consumerCalendarDay, foldSubscription, microsToDecimal } from "@debateai/billing-core";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";
import { testHttpIdentity } from "../support/httpSession.js";
import { testBillingPolicy } from "../support/billingFixtures.js";
import {
  mountSubscriptionRoutes,
  netopiaRefundDesk,
  ownerRefundDone,
  recordingAudit,
  seedNetopiaSubscription,
  seedPaidUpgrade,
  subscriptionDeps
} from "../support/billingSubscriptionFixtures.js";
import { chargeEvent } from "../../apps/api/src/billing/rows.js";
import { withdraw } from "../../apps/api/src/billing/withdrawal.js";

let database: TestDatabase;
beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
}, 120_000);
afterAll(async () => database?.stop());

const DAY = 86_400_000;

async function start(label: string, input: Readonly<{ activatedDaysAgo: number; taxCountry: string; spentMicros?: number }>) {
  const identity = testHttpIdentity(label);
  const now = new Date();
  const seeded = await seedNetopiaSubscription(database.pool, {
    ownerRef: identity.authenticated.ownerRef, planId: "PLUS",
    activatedAt: new Date(now.getTime() - input.activatedDaysAgo * DAY), taxCountry: input.taxCountry
  });
  const audit = recordingAudit();
  const kick = vi.fn();
  const billing = new BillingRepository(database.pool);
  const deps = subscriptionDeps(database.pool, {
    billing, audit, kick,
    ownerSpend: { readWithdrawalSpend: async () => ({ spentMicros: input.spentMicros ?? 1_000_000, liveRuns: 0 }) },
    clock: () => now
  });
  const api = await mountSubscriptionRoutes(deps, identity);
  // OUG 34/2014 art. 11^1 (owner ruling 2026-11-04): the signed-in session withdraws with an empty body, no step-up.
  const withdraw = (payload: Record<string, unknown> = {}) => api.inject({
    method: "POST", url: "/v1/billing/subscription/withdraw",
    headers: { "x-test-session": identity.rawSessionToken }, payload
  });
  return { identity, now, seeded, audit, kick, billing, deps, api, withdraw };
}

const refundRequests = async (billing: BillingRepository, chargeId: string) =>
  (await billing.charge(chargeId))!.events
    .filter((event) => event.kind === "REFUND_REQUESTED")
    .map((event) => [event.providerPaymentId, event.amountMicros, event.errorCode]);

const m8Of = async (subscriptionId: string) => (await database.pool.query<{ payload: Record<string, unknown> }>(
  "SELECT payload FROM billing.outbox WHERE kind='EMAIL' AND ref=$1", [`M8:${subscriptionId}`]
)).rows;

/** The EMAIL jobs a template queued under this ref (W9: `M8_RECEIVED:<subscription>`, `O2_WITHDRAWAL:<subscription>`). */
const emailOf = async (template: string, ref: string) => (await database.pool.query<{ payload: Record<string, unknown> }>(
  "SELECT payload FROM billing.outbox WHERE kind='EMAIL' AND ref=$1", [`${template}:${ref}`]
)).rows.map((row) => row.payload);

/** The PAYMENT_REFUND jobs these refs name, claimed as P7's worker would (attempt 1). */
async function claimRefunds(refs: readonly string[]): Promise<OutboxJob[]> {
  const claimed = await new BillingRepository(database.pool).claim(["PAYMENT_REFUND"], 50, "p12d-test", new Date());
  return claimed.filter((job) => refs.includes(job.ref)).sort((left, right) => left.ref.localeCompare(right.ref));
}

/** The API's desk in NETOPIA's owner mode (spec §2.12.2): a refund job hands the refund to the owner, moving no money. */
const desk = () => netopiaRefundDesk(database.pool);
const stageOf = (jobId: string) => new BillingJobQueries(database.pool).jobStage(jobId);

/** The REFUNDED amounts recorded on a charge (none until the owner runs `pnpm billing:refund-done`). */
const refundedOf = async (billing: BillingRepository, chargeId: string) =>
  (await billing.charge(chargeId))!.events.filter((event) => event.kind === "REFUNDED").map((event) => event.amountMicros);

/** The credit-note jobs a refund queued under `<charge>:<payment>` (RO sells through SmartBill: its storno). */
const creditNotesOf = async (ref: string) => (await database.pool.query<{ kind: string; payload: Record<string, unknown> }>(
  "SELECT kind, payload FROM billing.outbox WHERE kind IN ('SMARTBILL_STORNO','QUADERNO_RECORD_REFUND') AND ref=$1", [ref]
)).rows;

describe("P12d withdrawal on real PostgreSQL", () => {
  it("refunds the share of the credit not used across both charges newest first, ends the plan, and sends M8 after the last refund", async () => {
    const run = await start("p12d-happy", { activatedDaysAgo: 1, taxCountry: "RO" });
    const upgradeAt = new Date(run.now.getTime() - 12 * 3_600_000);
    const upgrade = await seedPaidUpgrade(database.pool, run.seeded, {
      at: upgradeAt, netMicros: 15_000_000, taxMicros: 3_150_000,
      providerPaymentId: "7700123", monthCreditOverrideMicros: 19_800_000
    });
    // Owner's decision of 16 November 2026: both payments, 24.20 + 18.15 = 42.35, times the credit not used, 18.80 of
    // the 19.80 in force after the upgrade (1.00 spent): 42.35 × 18.80 ÷ 19.80 = 40.2111…, floored to 40.21. The day
    // the person withdraws on plays no part.
    expect(run.seeded.totalMicros).toBe(24_200_000);
    const expected = 40_210_000;
    // Both transactions are needed: the upgrade alone cannot cover the refund.
    expect(expected).toBeGreaterThan(18_150_000);
    const response = await run.withdraw();
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ refund: microsToDecimal(expected), currency: "USD" });
    const events = await run.billing.subscriptionEvents(run.seeded.subscriptionId);
    expect(events.at(-1)).toMatchObject({ kind: "WITHDRAWN", data: { refund_micros: expected } });
    expect(foldSubscription(events).status).toBe("WITHDRAWN");
    expect(await new EntitlementRepository(database.pool).current(run.identity.authenticated.ownerRef, new Date()))
      .toMatchObject({ planId: "FREE", cause: "ENDED_WITHDRAWAL" });
    // A4(b): the newest transaction (the upgrade) is refunded first, and never beyond what it took.
    expect(await refundRequests(run.billing, upgrade.chargeId)).toEqual([["7700123", 18_150_000, "WITHDRAWAL"]]);
    expect(await refundRequests(run.billing, run.seeded.initialChargeId)).toEqual(
      [[run.seeded.providerPaymentId, expected - 18_150_000, "WITHDRAWAL"]]
    );
    const initialRef = `${run.seeded.initialChargeId}:${run.seeded.providerPaymentId}`;
    const upgradeRef = `${upgrade.chargeId}:7700123`;
    const refs = [initialRef, upgradeRef].sort();
    expect(run.audit.events.map(({ event }) => event)).toContain("billing.withdrawal");
    expect(run.kick).toHaveBeenCalledTimes(1);
    // No "we refunded" email while the money has not moved.
    expect(await m8Of(run.seeded.subscriptionId)).toEqual([]);
    // The acknowledgement, queued in the withdrawal's own transaction, repeats the statement: its instant in the
    // buyer's zone, the plan and the day it started in the buyer's calendar. The name is read when it is sent.
    const acknowledged = await emailOf("M8_RECEIVED", run.seeded.subscriptionId);
    expect(acknowledged).toEqual([expect.objectContaining({
      template: "M8_RECEIVED", recipient: "CUSTOMER", "param.plan": "PRO",
      "param.withdrawalDate": run.now.toISOString(), "param.refundAmount": microsToDecimal(expected),
      "param.timeZone": "Europe/Bucharest", "param.startDate": consumerCalendarDay(run.seeded.periodStart, "RO"),
      "resolve.buyer_name": true
    })]);
    // The seeded payer is "Test Subscriber": the queue holds no name.
    expect(JSON.stringify(acknowledged)).not.toMatch(/Subscriber|buyerName/u);
    expect(await emailOf("O2_WITHDRAWAL", run.seeded.subscriptionId)).toEqual([]);
    const jobs = await claimRefunds(refs);
    expect(jobs.map((job) => job.ref)).toEqual(refs);
    const owner = desk();
    // Spec §2.12.2 (owner mode): each PAYMENT_REFUND job hands its refund to the owner, with the amount, the reason and
    // the withdrawal's legal deadline, and moves no money.
    for (const job of jobs) {
      expect(await owner.handle(job, new Date())).toEqual({ kind: "DONE" });
      expect(await stageOf(job.jobId)).toBe("OWNER_REFUND_DUE");
    }
    // The upgrade's payment goes back whole; the first payment only in part.
    for (const [ref, amountMicros, whole] of [[upgradeRef, 18_150_000, "true"], [initialRef, expected - 18_150_000, "false"]] as const) {
      expect(await emailOf("O2_REFUND_DUE", ref)).toEqual([expect.objectContaining({
        template: "O2_REFUND_DUE", recipient: "OWNER", "param.refundAmount": microsToDecimal(amountMicros),
        "param.refundReason": "WITHDRAWAL", "param.whole": whole,
        "param.refundDeadline": new Date(run.now.getTime() + 14 * DAY).toISOString()
      })]);
    }
    expect(await refundedOf(run.billing, upgrade.chargeId)).toEqual([]);
    expect(await refundedOf(run.billing, run.seeded.initialChargeId)).toEqual([]);
    expect(await m8Of(run.seeded.subscriptionId)).toEqual([]);
    // The owner refunds the upgrade's share in NETOPIA's admin and records it: its credit note follows, M8 waits.
    expect(await ownerRefundDone(owner, upgrade.chargeId, 18_150_000)).toContain("Recorded.");
    expect(await refundedOf(run.billing, upgrade.chargeId)).toEqual([18_150_000]);
    expect((await creditNotesOf(upgradeRef)).map((row) => row.payload)).toEqual([expect.objectContaining({ refund_micros: 18_150_000 })]);
    expect(await m8Of(run.seeded.subscriptionId)).toEqual([]);
    // The last refund of the withdrawal, recorded the same way: M8 names the whole refund.
    expect(await ownerRefundDone(owner, run.seeded.initialChargeId, expected - 18_150_000)).toContain("Recorded.");
    expect((await creditNotesOf(initialRef)).map((row) => row.payload))
      .toEqual([expect.objectContaining({ refund_micros: expected - 18_150_000 })]);
    const m8 = await m8Of(run.seeded.subscriptionId);
    expect(m8).toHaveLength(1);
    expect(m8[0]!.payload).toMatchObject({ "param.refundAmount": microsToDecimal(expected), "param.plan": "PRO" });
    const again = await run.withdraw();
    expect(again.statusCode).toBe(409);
    expect(again.json().error).toBe("NOT_SUBSCRIBED");
    await run.api.close();
  });

  it("never sends M8 for a withdrawal whose refund the owner has not recorded", async () => {
    const run = await start("p12d-refused", { activatedDaysAgo: 1, taxCountry: "DE" });
    expect((await run.withdraw()).statusCode).toBe(200);
    const ref = `${run.seeded.initialChargeId}:${run.seeded.providerPaymentId}`;
    const [request] = (await refundRequests(run.billing, run.seeded.initialChargeId)).filter(([, , reason]) => reason === "WITHDRAWAL");
    const [job] = await claimRefunds([ref]);
    // Owner mode: the job ends DONE having moved no money; the refund stays open until the owner records it.
    expect(await desk().handle(job!, new Date())).toEqual({ kind: "DONE" });
    expect(await stageOf(job!.jobId)).toBe("OWNER_REFUND_DUE");
    expect(await refundedOf(run.billing, run.seeded.initialChargeId)).toEqual([]);
    expect(await creditNotesOf(ref)).toEqual([]);
    expect(await m8Of(run.seeded.subscriptionId)).toEqual([]);
    // W9: the person still holds the acknowledgement, and the owner's O2_REFUND_DUE names the amount, the reason and
    // the legal deadline.
    expect(await emailOf("M8_RECEIVED", run.seeded.subscriptionId)).toHaveLength(1);
    expect(await emailOf("O2_REFUND_DUE", ref)).toEqual([expect.objectContaining({
      template: "O2_REFUND_DUE", recipient: "OWNER", "param.refundAmount": microsToDecimal(request![1] as number),
      "param.refundReason": "WITHDRAWAL", "param.refundDeadline": new Date(run.now.getTime() + 14 * DAY).toISOString()
    })]);
    await run.api.close();
  });

  it("keeps the rest of a withdrawal refund open when the owner records a part: still reminded, no M8 until the rest", async () => {
    // 1.00 of Plus's made-up 6.60 credit used, so the refund is a part of the payment from the start:
    // 24.20 × 5.60 ÷ 6.60 = 20.5333…, floored to 20.53.
    const run = await start("p12d-part", { activatedDaysAgo: 1, taxCountry: "RO", spentMicros: 1_000_000 });
    expect((await run.withdraw()).statusCode).toBe(200);
    const ref = `${run.seeded.initialChargeId}:${run.seeded.providerPaymentId}`;
    const [request] = (await refundRequests(run.billing, run.seeded.initialChargeId)).filter(([, , reason]) => reason === "WITHDRAWAL");
    const requestedMicros = request![1] as number;
    expect(requestedMicros).toBe(20_530_000);
    const partMicros = 5_000_000;
    const owner = desk();
    const [job] = await claimRefunds([ref]);
    expect(await owner.handle(job!, new Date())).toEqual({ kind: "DONE" });
    // The worker ends the job; the owner's reminder lists a refund only once its job is over.
    await database.pool.query("UPDATE billing.outbox SET done_at = now() WHERE job_id = $1", [job!.jobId]);
    // The owner refunded only a part in NETOPIA's admin and records that part.
    expect(await ownerRefundDone(owner, run.seeded.initialChargeId, partMicros))
      .toContain(`${microsToDecimal(requestedMicros - partMicros)} USD is still open`);
    expect(await refundedOf(run.billing, run.seeded.initialChargeId)).toEqual([partMicros]);
    // A part runs no follow-up: no M8 and no credit note yet, and the rest is in the owner's reminder.
    expect(await m8Of(run.seeded.subscriptionId)).toEqual([]);
    expect(await creditNotesOf(ref)).toEqual([]);
    const now = new Date();
    expect(await owner.remindOwnerRefunds(now)).toBeGreaterThan(0);
    const [reminder] = await emailOf("O2_REFUND_REMINDER", now.toISOString().slice(0, 10));
    expect(String(reminder!["param.refundList"])).toContain(
      `- charge ${run.seeded.initialChargeId}, NETOPIA payment ${run.seeded.providerPaymentId}:`
        + ` refund ${microsToDecimal(requestedMicros - partMicros)} USD (part of the payment), reason WITHDRAWAL`
    );
    // The rest recorded: M8 and the credit note now follow, for the whole refund.
    expect(await ownerRefundDone(owner, run.seeded.initialChargeId, requestedMicros - partMicros)).toContain("Recorded.");
    expect(await refundedOf(run.billing, run.seeded.initialChargeId)).toEqual([partMicros, requestedMicros - partMicros]);
    expect((await creditNotesOf(ref)).map((row) => row.payload)).toEqual([expect.objectContaining({ refund_micros: requestedMicros })]);
    expect((await m8Of(run.seeded.subscriptionId)).map((row) => row.payload))
      .toEqual([expect.objectContaining({ "param.refundAmount": microsToDecimal(requestedMicros) })]);
    await run.api.close();
  });

  it("needs no step-up grant, and refuses a body that still carries one without writing anything", async () => {
    const run = await start("p12d-grant", { activatedDaysAgo: 2, taxCountry: "DE" });
    const refused = await run.withdraw({ step_up_grant: "x".repeat(43) });
    expect(refused.statusCode).toBe(400);
    expect(refused.json().error).toBe("MALFORMED_REQUEST");
    expect(foldSubscription(await run.billing.subscriptionEvents(run.seeded.subscriptionId)).status).toBe("ACTIVE");
    expect(await refundRequests(run.billing, run.seeded.initialChargeId)).toEqual([]);
    expect(await emailOf("M8_RECEIVED", run.seeded.subscriptionId)).toEqual([]);
    expect(run.kick).not.toHaveBeenCalled();
    await run.api.close();
  });

  it("refuses long after 14 days and for a tax country that is not on the policy's list", async () => {
    // 25 days: well past the 14 calendar days (R2 Q-6) in any time zone, whatever day the test runs on.
    const late = await start("p12d-late", { activatedDaysAgo: 25, taxCountry: "RO" });
    expect((await late.withdraw()).json().error).toBe("WITHDRAWAL_WINDOW_CLOSED");
    await late.api.close();
    // The list (`policy.withdrawalCountries`) is still what opens the window. It holds every country the site serves;
    // Brazil is not one of them, so a plan whose tax country is Brazil has no window.
    expect(testBillingPolicy.withdrawalCountries).not.toContain("BR");
    const unlisted = await start("p12d-unlisted", { activatedDaysAgo: 1, taxCountry: "BR" });
    const refused = await unlisted.withdraw();
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error).toBe("WITHDRAWAL_WINDOW_CLOSED");
    expect(foldSubscription(await unlisted.billing.subscriptionEvents(unlisted.seeded.subscriptionId)).status).toBe("ACTIVE");
    await unlisted.api.close();
  });

  it("lets a buyer in the United States and one in Japan withdraw inside the 14 days (owner's decision of 16 November 2026)", async () => {
    // Day 13 for the United States and day 1 for Japan, nothing used: the whole 24.20 goes back on either day.
    for (const [label, taxCountry, activatedDaysAgo] of [["p12d-us", "US", 13], ["p12d-jp", "JP", 1]] as const) {
      const run = await start(label, { activatedDaysAgo, taxCountry, spentMicros: 0 });
      const view = await run.api.inject({
        method: "GET", url: "/v1/billing/subscription", headers: { "x-test-session": run.identity.rawSessionToken }
      });
      expect(view.json().subscription.withdrawal_open_until, taxCountry).not.toBeNull();
      const response = await run.withdraw();
      expect(response.statusCode, taxCountry).toBe(200);
      expect(response.json(), taxCountry).toEqual({ refund: "24.20", currency: "USD" });
      expect(foldSubscription(await run.billing.subscriptionEvents(run.seeded.subscriptionId)).status).toBe("WITHDRAWN");
      expect(await refundRequests(run.billing, run.seeded.initialChargeId))
        .toEqual([[run.seeded.providerPaymentId, 24_200_000, "WITHDRAWAL"]]);
      await run.api.close();
    }
    // The day does not count for a part refund either: 30 % of the credit used gives 70 % back on day 1 and on day 13
    // alike (24.20 × 4.62 ÷ 6.60 = 16.94).
    for (const [label, activatedDaysAgo] of [["p12d-us-day1", 1], ["p12d-us-day13", 13]] as const) {
      const run = await start(label, { activatedDaysAgo, taxCountry: "US", spentMicros: 1_980_000 });
      expect((await run.withdraw()).json(), label).toEqual({ refund: "16.94", currency: "USD" });
      await run.api.close();
    }
  });

  it("writes no refund intent when the whole credit was used, and the acknowledgement with its date and time is the only email", async () => {
    const run = await start("p12d-used", { activatedDaysAgo: 1, taxCountry: "RO", spentMicros: 6_600_000 });
    const response = await run.withdraw();
    expect(response.json()).toEqual({ refund: "0.00", currency: "USD" });
    expect(foldSubscription(await run.billing.subscriptionEvents(run.seeded.subscriptionId)).status).toBe("WITHDRAWN");
    expect(await refundRequests(run.billing, run.seeded.initialChargeId)).toEqual([]);
    // Nothing will move, so no M8 follows: the acknowledgement says nothing is due back.
    expect(await m8Of(run.seeded.subscriptionId)).toEqual([]);
    expect(await emailOf("M8_RECEIVED", run.seeded.subscriptionId)).toEqual([expect.objectContaining({
      template: "M8_RECEIVED", recipient: "CUSTOMER", "param.plan": "PLUS", "param.withdrawalDate": run.now.toISOString(),
      "param.refundAmount": "0.00", "param.timeZone": "Europe/Bucharest", "resolve.buyer_name": true
    })]);
    expect(run.kick).not.toHaveBeenCalled();
    await run.api.close();
  });

  it("refuses when the plan changed between the reads and the lock, and withdraws on the next try", async () => {
    const run = await start("p12d-raced", { activatedDaysAgo: 1, taxCountry: "RO" });
    // An upgrade settles while the withdrawal is reading the spend: the owner lock then sees PRO, not PLUS.
    const raced = subscriptionDeps(database.pool, {
      billing: run.billing, clock: () => run.now,
      ownerSpend: {
        readWithdrawalSpend: async () => {
          await seedPaidUpgrade(database.pool, run.seeded, {
            at: new Date(run.now.getTime() - 60_000), netMicros: 15_000_000, taxMicros: 3_150_000,
            providerPaymentId: "7700456", monthCreditOverrideMicros: 19_800_000
          });
          return { spentMicros: 0, liveRuns: 0 };
        }
      }
    });
    await expect(withdraw(raced, { authenticated: run.identity.authenticated }))
      .rejects.toMatchObject({ code: "NOT_SUBSCRIBED" });
    expect((await run.withdraw()).statusCode).toBe(200);
    await run.api.close();
  });

  it("hands the withdrawal to the owner when a dashboard refund touched a payment: plan ended, no refund, no M8", async () => {
    const run = await start("p12d-dashboard", { activatedDaysAgo: 1, taxCountry: "RO" });
    // VERIFY_PAYMENT's record of a refund made in NETOPIA's admin: its true amount is unknown (an upper bound here).
    await run.billing.withTransaction(async (client) => {
      for (const kind of ["REFUND_REQUESTED", "REFUNDED"] as const) {
        await run.billing.appendChargeEvent(client, chargeEvent(run.seeded.initialChargeId, kind, new Date(run.now.getTime() - 60_000), {
          providerPaymentId: run.seeded.providerPaymentId, amountMicros: 5_000_000, errorCode: "PROVIDER_REFUND"
        }));
      }
    });
    const response = await run.withdraw();
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ refund: null, currency: "USD" });
    const events = await run.billing.subscriptionEvents(run.seeded.subscriptionId);
    expect(events.at(-1)).toMatchObject({
      kind: "WITHDRAWN", data: { refund_micros: null, refund_by_owner: true, source: "SETTINGS" }
    });
    expect(foldSubscription(events).status).toBe("WITHDRAWN");
    expect(await new EntitlementRepository(database.pool).current(run.identity.authenticated.ownerRef, new Date()))
      .toMatchObject({ planId: "FREE", cause: "ENDED_WITHDRAWAL" });
    expect((await refundRequests(run.billing, run.seeded.initialChargeId))
      .filter(([, , reason]) => reason === "WITHDRAWAL")).toEqual([]);
    expect(await m8Of(run.seeded.subscriptionId)).toEqual([]);
    // W9 (P2-I11): the person's acknowledgement names no amount; the owner is told at once, with the deadline.
    const acknowledged = await emailOf("M8_RECEIVED", run.seeded.subscriptionId);
    expect(acknowledged).toEqual([expect.objectContaining({
      template: "M8_RECEIVED", recipient: "CUSTOMER", "param.plan": "PLUS", "param.withdrawalDate": run.now.toISOString(),
      "param.timeZone": "Europe/Bucharest", "resolve.buyer_name": true
    })]);
    expect(acknowledged[0]).not.toHaveProperty("param.refundAmount");
    expect(await emailOf("O2_WITHDRAWAL", run.seeded.subscriptionId)).toEqual([expect.objectContaining({
      template: "O2_WITHDRAWAL", recipient: "OWNER", "param.ownerRef": run.identity.authenticated.ownerRef,
      "param.reasonCode": "WITHDRAWAL_BY_OWNER", "param.withdrawalDate": run.now.toISOString(),
      "param.refundDeadline": new Date(run.now.getTime() + 14 * DAY).toISOString()
    })]);
    expect(run.kick).not.toHaveBeenCalled();
    expect(run.audit.events.map(({ event }) => event))
      .toEqual(expect.arrayContaining(["billing.withdrawal", "billing.withdrawal.owner_review"]));
    await run.api.close();
  });

  it("hands it to the owner too when a refund request already holds a transaction, keeping none of the new intents", async () => {
    const run = await start("p12d-held", { activatedDaysAgo: 1, taxCountry: "RO" });
    const upgrade = await seedPaidUpgrade(database.pool, run.seeded, {
      at: new Date(run.now.getTime() - 12 * 3_600_000), netMicros: 15_000_000, taxMicros: 3_150_000,
      providerPaymentId: "7700789", monthCreditOverrideMicros: 19_800_000
    });
    // An earlier refund of ours on the INITIAL payment, still in flight: that transaction cannot take a second request.
    await run.billing.withTransaction((client) => run.billing.appendChargeEvent(client, chargeEvent(
      run.seeded.initialChargeId, "REFUND_REQUESTED", new Date(run.now.getTime() - 60_000), {
        providerPaymentId: run.seeded.providerPaymentId, amountMicros: 1_000_000, errorCode: "SUBSCRIPTION_ENDED"
      }
    )));
    const response = await run.withdraw();
    expect(response.json()).toEqual({ refund: null, currency: "USD" });
    // The upgrade's intent was written first (newest first) and went back with the savepoint, job and all.
    expect(await refundRequests(run.billing, upgrade.chargeId)).toEqual([]);
    // No job of any kind (a refund job or its follow-ups) names the upgrade's payment.
    expect((await database.pool.query(
      "SELECT 1 FROM billing.outbox WHERE ref=$1", [`${upgrade.chargeId}:7700789`]
    )).rowCount).toBe(0);
    expect((await run.billing.subscriptionEvents(run.seeded.subscriptionId)).at(-1))
      .toMatchObject({ kind: "WITHDRAWN", data: { refund_micros: null, refund_by_owner: true } });
    expect(await m8Of(run.seeded.subscriptionId)).toEqual([]);
    // W9: the savepoint took back the refund intents, not the acknowledgement or the owner's alert.
    expect(await emailOf("M8_RECEIVED", run.seeded.subscriptionId)).toHaveLength(1);
    expect(await emailOf("O2_WITHDRAWAL", run.seeded.subscriptionId)).toHaveLength(1);
    await run.api.close();
  });

  it("measures the share on what each payment still holds: an earlier refund of ours is not refunded twice", async () => {
    // Plus (24.20) holds an earlier refund request of ours for 1.00, so it still holds 23.20; the upgrade holds its
    // whole 18.15 (15.00 + 21 % VAT): 23.20 + 18.15 = 41.35 in all. 11.88 of the 19.80 credit in force after the upgrade
    // is used (60 %), so 7.92 is left: 41.35 × 7.92 ÷ 19.80 = 41.35 × 0.4 = 16.54 exactly. Measured on what the two
    // payments took (24.20 + 18.15 = 42.35) it would be 42.35 × 0.4 = 16.94, the 1.00 counted a second time.
    const run = await start("p12d-still-held", { activatedDaysAgo: 1, taxCountry: "RO", spentMicros: 11_880_000 });
    expect(run.seeded.totalMicros).toBe(24_200_000);
    const upgrade = await seedPaidUpgrade(database.pool, run.seeded, {
      at: new Date(run.now.getTime() - 12 * 3_600_000), netMicros: 15_000_000, taxMicros: 3_150_000,
      providerPaymentId: "7700790", monthCreditOverrideMicros: 19_800_000
    });
    // An earlier refund of ours on the INITIAL payment, still in flight (as in the case above).
    await run.billing.withTransaction((client) => run.billing.appendChargeEvent(client, chargeEvent(
      run.seeded.initialChargeId, "REFUND_REQUESTED", new Date(run.now.getTime() - 60_000), {
        providerPaymentId: run.seeded.providerPaymentId, amountMicros: 1_000_000, errorCode: "SUBSCRIPTION_ENDED"
      }
    )));
    const response = await run.withdraw();
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ refund: "16.54", currency: "USD" });
    expect((await run.billing.subscriptionEvents(run.seeded.subscriptionId)).at(-1))
      .toMatchObject({ kind: "WITHDRAWN", data: { refund_micros: 16_540_000 } });
    // 16.54 is under the upgrade's 18.15, so the newest payment covers it alone: the payment that already holds a
    // request is not asked again, and the withdrawal stays with RefundDesk (not handed to the owner).
    expect(await refundRequests(run.billing, upgrade.chargeId)).toEqual([["7700790", 16_540_000, "WITHDRAWAL"]]);
    expect(await refundRequests(run.billing, run.seeded.initialChargeId))
      .toEqual([[run.seeded.providerPaymentId, 1_000_000, "SUBSCRIPTION_ENDED"]]);
    await run.api.close();
  });

  it("records a withdrawal refund under the owner lock first, then the charge's refund lock (the writers' order)", async () => {
    const run = await start("p12d-lock-order", { activatedDaysAgo: 1, taxCountry: "RO" });
    expect((await run.withdraw()).statusCode).toBe(200);
    const ownerRef = run.identity.authenticated.ownerRef;
    const [request] = (await refundRequests(run.billing, run.seeded.initialChargeId))
      .filter(([, , reason]) => reason === "WITHDRAWAL");
    const amountMicros = request![1] as number;
    // The owner's command plans the refund first (it reads, and takes no lock), then records it.
    const owner = desk();
    const plan = await owner.planOwnerRefund(run.seeded.initialChargeId, amountMicros);
    const holder = await database.pool.connect();
    let recording: Promise<unknown> | undefined;
    try {
      await holder.query("BEGIN");
      await new BillingJobQueries(database.pool).lockOwner(holder, ownerRef);
      recording = owner.recordOwnerRefund(plan, new Date());
      // Wait until the recording is queued behind the owner lock this test holds.
      const deadline = Date.now() + 5_000;
      let waiting = false;
      while (!waiting && Date.now() < deadline) {
        waiting = ((await database.pool.query(
          "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND NOT granted"
        )).rowCount ?? 0) > 0;
        if (!waiting) await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(waiting).toBe(true);
      // The recording waits for the owner lock BEFORE its REFUNDED insert takes the charge's refund lock (0086).
      const free = await holder.query<{ free: boolean }>(
        "SELECT pg_try_advisory_xact_lock(hashtextextended('debateai.billing.refund:'||$1,0)) AS free",
        [run.seeded.initialChargeId]
      );
      expect(free.rows[0]!.free).toBe(true);
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
    }
    expect(await recording).toBe("RECORDED");
    const m8 = await m8Of(run.seeded.subscriptionId);
    expect(m8).toHaveLength(1);
    expect(m8[0]!.payload).toMatchObject({ "param.refundAmount": microsToDecimal(amountMicros) });
    await run.api.close();
  });

  it("records one refund once when the owner's command runs twice at once: one REFUNDED, one M8 (P2-M6)", async () => {
    // 3.96 of Plus's made-up 6.60 credit used, 60 %: the refund is 24.20 × 2.64 ÷ 6.60 = 9.68, under half the payment,
    // so the sum guard alone would let a second REFUNDED row for it in (a NETOPIA refund may be recorded in parts,
    // PR-20: no unique key stops a second one, only the re-read under the owner lock does).
    const run = await start("p2-m6-two-recorders", { activatedDaysAgo: 1, taxCountry: "RO", spentMicros: 3_960_000 });
    expect((await run.withdraw()).statusCode).toBe(200);
    const ownerRef = run.identity.authenticated.ownerRef;
    const [request] = (await refundRequests(run.billing, run.seeded.initialChargeId))
      .filter(([, , reason]) => reason === "WITHDRAWAL");
    const amountMicros = request![1] as number;
    const paidMicros = (await run.billing.charge(run.seeded.initialChargeId))!.totalMicros;
    expect(amountMicros).toBe(9_680_000);
    expect(2 * amountMicros).toBeLessThanOrEqual(paidMicros);
    expect(ownerRef).toBe(run.seeded.ownerRef);
    // Two runs of `pnpm billing:refund-done` for the whole request (the owner pressed it twice), each on its own desk
    // and connection, both planned while the request was still open.
    const [first, second] = [desk(), desk()];
    const plans = await Promise.all([first, second].map((owner) => owner.planOwnerRefund(run.seeded.initialChargeId, amountMicros)));
    const results = await Promise.all([first.recordOwnerRefund(plans[0]!, new Date()), second.recordOwnerRefund(plans[1]!, new Date())]);
    expect([...results].sort()).toEqual(["ALREADY_RECORDED", "RECORDED"]);
    const refunded = (await run.billing.charge(run.seeded.initialChargeId))!.events.filter((event) => event.kind === "REFUNDED");
    expect(refunded).toHaveLength(1);
    expect(refunded[0]).toMatchObject({ amountMicros });
    expect(await m8Of(run.seeded.subscriptionId)).toHaveLength(1);
    await run.api.close();
  });

  it("withdraws on a pool of ONE connection: every read under the owner lock uses the transaction's own", async () => {
    const small = createPool(database.connectionString, { max: 1 });
    try {
      const run = await start("p12d-small-pool", { activatedDaysAgo: 1, taxCountry: "RO" });
      const deps = subscriptionDeps(small, {
        ownerSpend: { readWithdrawalSpend: async () => ({ spentMicros: 1_000_000, liveRuns: 0 }) }, clock: () => run.now
      });
      expect(await withdraw(deps, { authenticated: run.identity.authenticated }))
        .toMatchObject({ refundMicros: expect.any(Number) });
      await run.api.close();
    } finally {
      await small.end();
    }
  }, 10_000);
});
