import { randomUUID } from "node:crypto";
import { Pool as AccountPool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BillingJobQueries, BillingRepository, EntitlementRepository, migrate, type Pool } from "@debateai/db";
import { consumerCalendarDay, foldSubscription, microsToDecimal } from "@debateai/billing-core";
import { renderMail } from "@debateai/mail-templates";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";
import { createEncryptedStoryRun, provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { testHttpIdentity } from "../support/httpSession.js";
import { testBillingPlans, testBillingPolicy } from "../support/billingFixtures.js";
import {
  netopiaRefundDesk,
  ownerRefundDone,
  recordingAudit,
  seedNetopiaSubscription,
  seedPaidUpgrade,
  subscriptionDeps,
  type SeededNetopiaSubscription
} from "../support/billingSubscriptionFixtures.js";
import { openBillingOperatorPool } from "../../apps/api/src/billing/operator-connection.js";
import { chargeEvent } from "../../apps/api/src/billing/rows.js";
import { withdrawalOpenUntil } from "../../apps/api/src/billing/subscription-view.js";
import { withdraw } from "../../apps/api/src/billing/withdrawal.js";
import {
  parseWithdrawArguments,
  recordOwnerWithdrawal,
  runWithdrawCommand,
  settleOwnerWithdrawal,
  withdrawStoresFor
} from "../../apps/api/src/billing/withdraw-cli.js";

let database: TestDatabase;
/** The command's own pool, opened the way `pnpm billing:withdraw` opens it (two connections, bounded waits). */
let operator: Pool;
beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  operator = await openBillingOperatorPool(database.connectionString, { production: false, readOnly: false, max: 2 });
}, 120_000);
afterAll(async () => {
  await operator?.end();
  await database?.stop();
});

const DAY = 86_400_000;
/**
 * The command's stores; the API's NETOPIA environment is the sandbox, `seedNetopiaSubscription`'s default (spec §2.5.4,
 * N14's `servedHere` guard: with `null` a NETOPIA plan would be refused NOT_SUBSCRIBED).
 */
const stores = (audit = recordingAudit(), paymentEnvironment: "sandbox" | "live" = "sandbox") => withdrawStoresFor(operator, {
  policy: testBillingPolicy, plans: testBillingPlans, audit, clock: () => new Date(), paymentEnvironment
});
const rows = () => new BillingRepository(database.pool);

const m8Of = async (subscriptionId: string) => (await database.pool.query<{ payload: Record<string, unknown> }>(
  "SELECT payload FROM billing.outbox WHERE kind='EMAIL' AND ref=$1", [`M8:${subscriptionId}`]
)).rows;

/** The English text of a queued EMAIL job, rendered from its own params (`param.<name>` in the payload). */
const renderedText = (payload: Record<string, unknown>): string => renderMail(
  payload.template as "M8", "en", Object.fromEntries(Object.entries(payload)
    .filter(([key]) => key.startsWith("param.")).map(([key, value]) => [key.slice("param.".length), String(value)]))
).text;

/** The EMAIL job a template queued under this ref (W9: `M8_RECEIVED:<subscription>`, `O2_WITHDRAWAL:<subscription>`). */
const emailOf = async (template: string, ref: string) => (await database.pool.query<{ payload: Record<string, unknown> }>(
  "SELECT payload FROM billing.outbox WHERE kind='EMAIL' AND ref=$1", [`${template}:${ref}`]
)).rows;

const withdrawalRequests = async (chargeId: string) => ((await rows().charge(chargeId))?.events ?? [])
  .filter((event) => event.kind === "REFUND_REQUESTED" && event.errorCode === "WITHDRAWAL")
  .map((event) => [event.providerPaymentId, event.amountMicros]);

/** VERIFY_PAYMENT's record of a refund made in NETOPIA's admin on the first payment: its true amount is unknown. */
async function dashboardRefund(seeded: SeededNetopiaSubscription, at: Date): Promise<void> {
  const repository = rows();
  await repository.withTransaction(async (client) => {
    for (const kind of ["REFUND_REQUESTED", "REFUNDED"] as const) {
      await repository.appendChargeEvent(client, chargeEvent(seeded.initialChargeId, kind, at, {
        providerPaymentId: seeded.providerPaymentId, amountMicros: 5_000_000, errorCode: "PROVIDER_REFUND"
      }));
    }
  });
}

const refundedOf = async (chargeId: string) => ((await rows().charge(chargeId))?.events ?? [])
  .filter((event) => event.kind === "REFUNDED").map((event) => event.amountMicros);

/**
 * The API's outbox worker handing this charge's PAYMENT_REFUND jobs to the owner (NETOPIA's owner mode, spec §2.12.2:
 * DONE at OWNER_REFUND_DUE, O2_REFUND_DUE with the amount, the reason and the withdrawal's deadline, nothing refunded
 * yet), then the owner recording each refund with `pnpm billing:refund-done --amount <the request's amount> --confirm`,
 * whose credit note follows.
 */
async function refundThroughOwner(chargeId: string, deadline: Date): Promise<void> {
  const owner = netopiaRefundDesk(database.pool);
  const claimed = (await rows().claim(["PAYMENT_REFUND"], 50, "p14c-test", new Date()))
    .filter((candidate) => candidate.ref.startsWith(`${chargeId}:`));
  expect(claimed.length).toBeGreaterThan(0);
  for (const job of claimed) {
    const amountMicros = job.payload.amount_micros as number;
    expect(await owner.handle(job, new Date())).toEqual({ kind: "DONE" });
    expect(await new BillingJobQueries(database.pool).jobStage(job.jobId)).toBe("OWNER_REFUND_DUE");
    expect((await emailOf("O2_REFUND_DUE", job.ref)).map((row) => row.payload)).toEqual([expect.objectContaining({
      recipient: "OWNER", "param.refundAmount": microsToDecimal(amountMicros), "param.refundReason": "WITHDRAWAL",
      "param.refundDeadline": deadline.toISOString()
    })]);
    expect(await refundedOf(chargeId)).toEqual([]);
    expect(await ownerRefundDone(owner, chargeId, amountMicros)).toContain("Recorded.");
    expect(await refundedOf(chargeId)).toEqual([amountMicros]);
    const notes = await database.pool.query<{ payload: Record<string, unknown> }>(
      "SELECT payload FROM billing.outbox WHERE kind IN ('SMARTBILL_STORNO','QUADERNO_RECORD_REFUND') AND ref=$1", [job.ref]
    );
    expect(notes.rows.map((row) => row.payload)).toEqual([expect.objectContaining({ refund_micros: amountMicros })]);
  }
}

describe("P14c a withdrawal the person sent by email, carried out by the owner's command", () => {
  it("records it as of the instant it arrived and refunds through RefundDesk and the owner's record, M8 after the refund", async () => {
    const now = new Date();
    const seeded = await seedNetopiaSubscription(database.pool, {
      ownerRef: randomUUID(), planId: "PLUS", activatedAt: new Date(now.getTime() - 20 * DAY), taxCountry: "RO"
    });
    const receivedAt = new Date(seeded.periodStart.getTime() + 12 * DAY);
    // Settings could no longer take it (the window has closed since), but it was open when the email arrived.
    const state = foldSubscription(await rows().subscriptionEvents(seeded.subscriptionId));
    // In its own environment: the window is closed by the date alone, not by the plan's payment system.
    expect(withdrawalOpenUntil({
      state, taxCountry: "RO", policy: testBillingPolicy, now, paymentEnvironment: "sandbox"
    })).toBeNull();
    expect(withdrawalOpenUntil({
      state, taxCountry: "RO", policy: testBillingPolicy, now: receivedAt, paymentEnvironment: "sandbox"
    })).not.toBeNull();
    // Owner's decision of 16 November 2026: nothing of the credit was used, so the whole 24.20 goes back, although
    // the statement arrived on day 12 (the days no longer count).
    const expected = 24_200_000;
    expect(seeded.totalMicros).toBe(expected);
    expect(await recordOwnerWithdrawal(stores(), { ownerRef: seeded.ownerRef, receivedAt }))
      .toEqual({ kind: "REFUNDING", refundMicros: expected, currency: "USD" });
    expect((await rows().subscriptionEvents(seeded.subscriptionId)).at(-1)).toMatchObject({
      kind: "WITHDRAWN", data: { refund_micros: expected, source: "OWNER", withdrew_at: receivedAt.toISOString() }
    });
    expect(await new EntitlementRepository(database.pool).current(seeded.ownerRef, new Date()))
      .toMatchObject({ planId: "FREE", cause: "ENDED_WITHDRAWAL" });
    expect(await withdrawalRequests(seeded.initialChargeId)).toEqual([[seeded.providerPaymentId, expected]]);
    expect(await m8Of(seeded.subscriptionId)).toEqual([]);
    // The acknowledgement goes at once, dated when the statement arrived, in the buyer's zone, never "refunded"; it
    // names the day the plan started in the buyer's calendar, and the name only when it is sent.
    const acknowledged = (await emailOf("M8_RECEIVED", seeded.subscriptionId)).map((row) => row.payload);
    expect(acknowledged).toEqual([expect.objectContaining({
      template: "M8_RECEIVED", recipient: "CUSTOMER", "param.plan": "PLUS",
      "param.withdrawalDate": receivedAt.toISOString(), "param.refundAmount": microsToDecimal(expected),
      "param.timeZone": "Europe/Bucharest", "param.startDate": consumerCalendarDay(seeded.periodStart, "RO"),
      "resolve.buyer_name": true
    })]);
    expect(renderedText(acknowledged[0]!)).toMatch(/We have received your withdrawal statement of .+, \d{2}:\d{2} \(GMT\+[23]\)\./u);
    expect(await emailOf("O2_WITHDRAWAL", seeded.subscriptionId)).toEqual([]);
    await refundThroughOwner(seeded.initialChargeId, new Date(receivedAt.getTime() + 14 * DAY));
    expect((await m8Of(seeded.subscriptionId))[0]?.payload)
      .toMatchObject({ "param.refundAmount": microsToDecimal(expected), "param.plan": "PLUS" });
    // Once recorded, a second statement is refused like a second click.
    await expect(recordOwnerWithdrawal(stores(), { ownerRef: seeded.ownerRef, receivedAt }))
      .rejects.toMatchObject({ code: "NOT_SUBSCRIBED" });
  }, 10_000);

  it("keeps the rest of the refund open when the owner records a part of it: still reminded, no M8 until the rest", async () => {
    const now = new Date();
    const seeded = await seedNetopiaSubscription(database.pool, {
      ownerRef: randomUUID(), planId: "PLUS", activatedAt: new Date(now.getTime() - 5 * DAY), taxCountry: "RO"
    });
    const receivedAt = new Date(now.getTime() - 60_000);
    const recorded = await recordOwnerWithdrawal(stores(), { ownerRef: seeded.ownerRef, receivedAt });
    expect(recorded).toMatchObject({ kind: "REFUNDING" });
    // Nothing of the credit was used, so the request is the whole payment, 24.20 (owner's decision of 16 November 2026).
    const requestedMicros = (recorded as Readonly<{ refundMicros: number }>).refundMicros;
    expect(requestedMicros).toBe(24_200_000);
    expect(requestedMicros).toBe(seeded.totalMicros);
    const partMicros = 2_000_000;
    const owner = netopiaRefundDesk(database.pool);
    const ref = `${seeded.initialChargeId}:${seeded.providerPaymentId}`;
    const [job] = (await rows().claim(["PAYMENT_REFUND"], 50, "p14c-part", new Date())).filter((claimed) => claimed.ref === ref);
    expect(await owner.handle(job!, new Date())).toEqual({ kind: "DONE" });
    // The worker ends the job; the owner's reminder lists a refund only once its job is over.
    await database.pool.query("UPDATE billing.outbox SET done_at = now() WHERE job_id = $1", [job!.jobId]);
    // While all of it is open, the owner's reminder calls it the whole payment.
    expect(await owner.remindOwnerRefunds(now)).toBeGreaterThan(0);
    const [whole] = await emailOf("O2_REFUND_REMINDER", now.toISOString().slice(0, 10));
    expect(String(whole!.payload["param.refundList"])).toContain(
      `- charge ${seeded.initialChargeId}, NETOPIA payment ${seeded.providerPaymentId}:`
        + " refund 24.20 USD (the whole payment), reason WITHDRAWAL"
    );
    expect(await ownerRefundDone(owner, seeded.initialChargeId, partMicros))
      .toContain(`${microsToDecimal(requestedMicros - partMicros)} USD is still open`);
    expect(await refundedOf(seeded.initialChargeId)).toEqual([partMicros]);
    // The rest stays open: listed by the owner's reminder, and no M8 (nor credit note) before it is recorded.
    expect(await m8Of(seeded.subscriptionId)).toEqual([]);
    expect((await database.pool.query(
      "SELECT 1 FROM billing.outbox WHERE kind IN ('SMARTBILL_STORNO','QUADERNO_RECORD_REFUND') AND ref=$1", [ref]
    )).rowCount).toBe(0);
    // The label follows the amount still open: 22.20 of a 24.20 payment is a part of it, though the request was for
    // the whole payment. Three days on, when the open refund is due in the reminder again (one reminder a day).
    const later = new Date(now.getTime() + 3 * DAY);
    expect(await owner.remindOwnerRefunds(later)).toBeGreaterThan(0);
    const [reminder] = await emailOf("O2_REFUND_REMINDER", later.toISOString().slice(0, 10));
    const refundList = String(reminder!.payload["param.refundList"]);
    expect(refundList).toContain(
      `- charge ${seeded.initialChargeId}, NETOPIA payment ${seeded.providerPaymentId}:`
        + " refund 22.20 USD (part of the payment), reason WITHDRAWAL"
    );
    expect(refundList).not.toContain(`NETOPIA payment ${seeded.providerPaymentId}: refund 22.20 USD (the whole payment)`);
    // The rest recorded: M8 names the whole refund.
    expect(await ownerRefundDone(owner, seeded.initialChargeId, requestedMicros - partMicros)).toContain("Recorded.");
    expect((await m8Of(seeded.subscriptionId)).map((row) => row.payload))
      .toEqual([expect.objectContaining({ "param.refundAmount": microsToDecimal(requestedMicros), "param.plan": "PLUS" })]);
  }, 10_000);

  it("runs P12d's withdrawal as of the command's own clock for `--owner <ref>` alone (R2 Q-9)", async () => {
    const at = new Date();
    const seeded = await seedNetopiaSubscription(database.pool, {
      ownerRef: randomUUID(), planId: "PLUS", activatedAt: new Date(at.getTime() - 2 * DAY), taxCountry: "RO"
    });
    const audit = recordingAudit();
    const clocked = withdrawStoresFor(operator, {
      policy: testBillingPolicy, plans: testBillingPlans, audit, clock: () => at, paymentEnvironment: "sandbox"
    });
    expect(await runWithdrawCommand(clocked, parseWithdrawArguments(["--owner", seeded.ownerRef])))
      .toMatchObject({ kind: "REFUNDING" });
    expect((await rows().subscriptionEvents(seeded.subscriptionId)).at(-1)).toMatchObject({
      kind: "WITHDRAWN", data: { source: "OWNER", withdrew_at: at.toISOString() }
    });
    // Owner-run and audited: the same content-free line as a Settings withdrawal, with its source.
    expect(audit.events).toContainEqual({ event: "billing.withdrawal", fields: { refunds: 1, source: "OWNER" } });
  }, 10_000);

  it("refuses a statement that arrived after the window closed or is dated ahead, and settles nothing not handed over", async () => {
    const now = new Date();
    const seeded = await seedNetopiaSubscription(database.pool, {
      ownerRef: randomUUID(), planId: "PLUS", activatedAt: new Date(now.getTime() - 23 * DAY), taxCountry: "DE"
    });
    // Day 21 after the activation: past the 14 calendar days and the longest run of days off that can follow them
    // (Good Friday to a Tuesday 1 May moves the last day by five), in any time zone.
    await expect(recordOwnerWithdrawal(stores(), {
      ownerRef: seeded.ownerRef, receivedAt: new Date(seeded.periodStart.getTime() + 21 * DAY)
    })).rejects.toMatchObject({ code: "WITHDRAWAL_WINDOW_CLOSED" });
    await expect(recordOwnerWithdrawal(stores(), { ownerRef: seeded.ownerRef, receivedAt: new Date(now.getTime() + 60_000) }))
      .rejects.toThrow("BILLING_WITHDRAW_RECEIVED_IN_FUTURE");
    await expect(recordOwnerWithdrawal(stores(), { ownerRef: randomUUID(), receivedAt: new Date(now.getTime() - DAY) }))
      .rejects.toMatchObject({ code: "NOT_SUBSCRIBED" });
    await expect(settleOwnerWithdrawal(stores(), { ownerRef: seeded.ownerRef, refundMicros: 1_000_000, dashboardMicros: 0 }))
      .rejects.toThrow("BILLING_WITHDRAW_NOT_AWAITING_OWNER");
    expect(foldSubscription(await rows().subscriptionEvents(seeded.subscriptionId)).status).toBe("ACTIVE");
  }, 10_000);

  it("hands a withdrawal over a dashboard-refunded payment to the owner, then refunds what the owner names and M8 says the whole", async () => {
    const now = new Date();
    const seeded = await seedNetopiaSubscription(database.pool, {
      ownerRef: randomUUID(), planId: "PLUS", activatedAt: new Date(now.getTime() - 3 * DAY), taxCountry: "RO"
    });
    const upgrade = await seedPaidUpgrade(database.pool, seeded, {
      at: new Date(now.getTime() - 2 * DAY), netMicros: 15_000_000, taxMicros: 3_150_000, providerPaymentId: "7720001",
      monthCreditOverrideMicros: 19_800_000
    });
    await dashboardRefund(seeded, new Date(now.getTime() - DAY));
    const receivedAt = new Date(now.getTime() - 60_000);
    expect(await recordOwnerWithdrawal(stores(), { ownerRef: seeded.ownerRef, receivedAt }))
      .toEqual({ kind: "OWNER_REVIEW" });
    // W9 (P2-I11): the person's acknowledgement (no amount: the owner works it out), and the owner's own alert with
    // the 14-day deadline counted from when the statement arrived.
    const acknowledged = (await emailOf("M8_RECEIVED", seeded.subscriptionId)).map((row) => row.payload);
    expect(acknowledged).toEqual([expect.objectContaining({
      template: "M8_RECEIVED", recipient: "CUSTOMER", "param.withdrawalDate": receivedAt.toISOString(),
      "param.timeZone": "Europe/Bucharest", "resolve.buyer_name": true
    })]);
    expect(acknowledged[0]).not.toHaveProperty("param.refundAmount");
    expect((await emailOf("O2_WITHDRAWAL", seeded.subscriptionId)).map((row) => row.payload)).toEqual([expect.objectContaining({
      template: "O2_WITHDRAWAL", recipient: "OWNER", "param.ownerRef": seeded.ownerRef,
      "param.reasonCode": "WITHDRAWAL_BY_OWNER", "param.withdrawalDate": receivedAt.toISOString(),
      "param.refundDeadline": new Date(receivedAt.getTime() + 14 * DAY).toISOString()
    })]);
    expect((await rows().subscriptionEvents(seeded.subscriptionId)).at(-1)).toMatchObject({
      kind: "WITHDRAWN", data: { refund_micros: null, refund_by_owner: true, source: "OWNER" }
    });
    expect(await withdrawalRequests(upgrade.chargeId)).toEqual([]);
    expect(await m8Of(seeded.subscriptionId)).toEqual([]);
    expect(await rows().withdrawalsAwaitingOwner()).toEqual(expect.arrayContaining([expect.objectContaining({
      ownerRef: seeded.ownerRef, subscriptionId: seeded.subscriptionId, planId: "PRO"
    })]));
    // More than the untouched payments still hold: the rest is the dashboard's, and nothing is written.
    await expect(settleOwnerWithdrawal(stores(), { ownerRef: seeded.ownerRef, refundMicros: 999_000_000, dashboardMicros: 0 }))
      .rejects.toMatchObject({ code: "REFUND_EXCEEDS_CHARGE" });
    expect(await rows().withdrawalOwnerSettlement(seeded.subscriptionId)).toBeNull();
    const audit = recordingAudit();
    // 3.00 through RefundDesk, and 5.00 the owner refunded in NETOPIA's admin for this withdrawal.
    expect(await settleOwnerWithdrawal(stores(audit), { ownerRef: seeded.ownerRef, refundMicros: 3_000_000, dashboardMicros: 5_000_000 }))
      .toEqual({ kind: "SETTLED", refundMicros: 3_000_000, dashboardMicros: 5_000_000, currency: "USD" });
    // Only the payment no dashboard refund touched takes it; the touched one is the owner's to judge.
    expect(await withdrawalRequests(upgrade.chargeId)).toEqual([["7720001", 3_000_000]]);
    expect(await withdrawalRequests(seeded.initialChargeId)).toEqual([]);
    expect(await rows().withdrawalOwnerSettlement(seeded.subscriptionId)).toMatchObject({ dashboardRefundMicros: 5_000_000 });
    expect(audit.events).toContainEqual({ event: "billing.withdrawal.settled", fields: { refunds: 1 } });
    expect(await rows().withdrawalsAwaitingOwner(seeded.ownerRef)).toEqual([]);
    await expect(settleOwnerWithdrawal(stores(), { ownerRef: seeded.ownerRef, refundMicros: 1_000_000, dashboardMicros: 0 }))
      .rejects.toThrow("BILLING_WITHDRAW_NOT_AWAITING_OWNER");
    // M8 waits for the money to move, then names the whole refund: both parts.
    expect(await m8Of(seeded.subscriptionId)).toEqual([]);
    await refundThroughOwner(upgrade.chargeId, new Date(receivedAt.getTime() + 14 * DAY));
    expect((await m8Of(seeded.subscriptionId))[0]?.payload).toMatchObject({ "param.refundAmount": "8.00", "param.plan": "PRO" });
  }, 10_000);

  it("refuses to record or settle the withdrawal of a plan paid in the other NETOPIA environment (P2-I4, spec §2.5.4)", async () => {
    const now = new Date();
    const seeded = await seedNetopiaSubscription(database.pool, {
      ownerRef: randomUUID(), planId: "PLUS", activatedAt: new Date(now.getTime() - 2 * DAY), taxCountry: "RO",
      paymentEnvironment: "live"
    });
    await dashboardRefund(seeded, new Date(now.getTime() - DAY));
    // The command on a host pointed at the sandbox: the live plan is not its to end.
    await expect(recordOwnerWithdrawal(stores(), { ownerRef: seeded.ownerRef, receivedAt: new Date(now.getTime() - 60_000) }))
      .rejects.toMatchObject({ code: "NOT_SUBSCRIBED" });
    expect((await rows().subscriptionEvents(seeded.subscriptionId)).map((event) => event.kind)).not.toContain("WITHDRAWN");
    // Handed to the owner in its own environment (live), then settled from a host pointed at the sandbox: refused,
    // nothing written.
    expect(await recordOwnerWithdrawal(stores(recordingAudit(), "live"), {
      ownerRef: seeded.ownerRef, receivedAt: new Date(now.getTime() - 60_000)
    })).toEqual({ kind: "OWNER_REVIEW" });
    await expect(runWithdrawCommand(stores(), parseWithdrawArguments(["--owner", seeded.ownerRef, "--refund", "1.00", "--dashboard", "2.00"])))
      .rejects.toMatchObject({ code: "NOT_SUBSCRIBED" });
    expect(await withdrawalRequests(seeded.initialChargeId)).toEqual([]);
    expect(await rows().withdrawalOwnerSettlement(seeded.subscriptionId)).toBeNull();
    expect(await m8Of(seeded.subscriptionId)).toEqual([]);
  }, 10_000);

  it("settles a refund made wholly in the dashboard: M8 at once for that amount, and a second settlement is refused", async () => {
    const now = new Date();
    const seeded = await seedNetopiaSubscription(database.pool, {
      ownerRef: randomUUID(), planId: "PLUS", activatedAt: new Date(now.getTime() - 2 * DAY), taxCountry: "RO"
    });
    // A partial refund in NETOPIA's admin touched the only payment; the owner refunds the rest there too, by hand.
    await dashboardRefund(seeded, new Date(now.getTime() - DAY));
    expect(await recordOwnerWithdrawal(stores(), { ownerRef: seeded.ownerRef, receivedAt: new Date(now.getTime() - 60_000) }))
      .toEqual({ kind: "OWNER_REVIEW" });
    // A figure above what the withdrawal's payments took is a typo: refused, and nothing is written.
    await expect(runWithdrawCommand(stores(), parseWithdrawArguments(["--owner", seeded.ownerRef, "--refund", "0.00", "--dashboard", "99.00"])))
      .rejects.toThrow("BILLING_WITHDRAW_EXCEEDS_PAID");
    expect(await rows().withdrawalOwnerSettlement(seeded.subscriptionId)).toBeNull();
    const settle = parseWithdrawArguments(["--owner", seeded.ownerRef, "--refund", "0.00", "--dashboard", "17.59"]);
    expect(await runWithdrawCommand(stores(), settle)).toEqual({ kind: "SETTLED", refundMicros: 0, dashboardMicros: 17_590_000, currency: "USD" });
    // Nothing moves through RefundDesk, so M8 goes now, worded as refunded (D7's `mail.M8.refunded`).
    expect((await m8Of(seeded.subscriptionId))[0]?.payload).toMatchObject({ "param.refundAmount": "17.59", "param.plan": "PLUS" });
    // P2-M7's control: a settlement with money due keeps today's M8, its params unchanged.
    expect((await m8Of(seeded.subscriptionId))[0]?.payload).not.toHaveProperty("param.ownerSettled");
    expect(renderedText((await m8Of(seeded.subscriptionId))[0]!.payload))
      .toContain("Your Plus plan has ended, and we refunded $17.59 to your card.");
    expect(await withdrawalRequests(seeded.initialChargeId)).toEqual([]);
    expect(await rows().withdrawalsAwaitingOwner(seeded.ownerRef)).toEqual([]);
    await expect(runWithdrawCommand(stores(), settle)).rejects.toThrow("BILLING_WITHDRAW_NOT_AWAITING_OWNER");
    expect(await m8Of(seeded.subscriptionId)).toHaveLength(1);
  }, 10_000);

  it("settles with nothing refunded by either part: M8 at once for 0.00, saying only that nothing more is due (P2-M7), and the withdrawal leaves the owner's list", async () => {
    const now = new Date();
    const seeded = await seedNetopiaSubscription(database.pool, {
      ownerRef: randomUUID(), planId: "PLUS", activatedAt: new Date(now.getTime() - 2 * DAY), taxCountry: "RO"
    });
    await dashboardRefund(seeded, new Date(now.getTime() - DAY));
    expect(await recordOwnerWithdrawal(stores(), { ownerRef: seeded.ownerRef, receivedAt: new Date(now.getTime() - 60_000) }))
      .toEqual({ kind: "OWNER_REVIEW" });
    // `--refund 0.00` with no dashboard part.
    expect(await runWithdrawCommand(stores(), parseWithdrawArguments(["--owner", seeded.ownerRef, "--refund", "0.00"])))
      .toEqual({ kind: "SETTLED", refundMicros: 0, dashboardMicros: 0, currency: "USD" });
    const [m8] = await m8Of(seeded.subscriptionId);
    expect(m8?.payload).toMatchObject({ "param.refundAmount": "0.00", "param.ownerSettled": "true" });
    // P2-M7: the money had usually gone back already (here, a dashboard refund), so M8 never says that the part already
    // used covers the whole price; it says only what is true in both cases.
    const text = renderedText(m8!.payload);
    expect(text).toContain("Your Plus plan has ended, and nothing more is due back to you.");
    expect(text).not.toContain("covers the whole price");
    expect(await rows().withdrawalsAwaitingOwner(seeded.ownerRef)).toEqual([]);
  }, 10_000);
});

describe("W6 Settings and the owner's command: the refund after an upgrade, the day that does not count, and the weekend roll (P2-I9)", () => {
  /** The spend a withdrawal reads, the same for both paths. */
  const spending = (spentMicros: number) => ({ readWithdrawalSpend: async () => ({ spentMicros, liveRuns: 0 }) });

  /** P12d's Settings route at `at`: the signed-in session alone, no step-up (owner ruling 2026-11-04). */
  async function viaSettings(label: string, seed: (ownerRef: string) => Promise<SeededNetopiaSubscription>, at: Date, spentMicros: number) {
    const identity = testHttpIdentity(label);
    const seeded = await seed(identity.authenticated.ownerRef);
    const deps = subscriptionDeps(database.pool, { clock: () => at, ownerSpend: spending(spentMicros) });
    return { seeded, run: () => withdraw(deps, { authenticated: identity.authenticated }) };
  }

  /** The owner's command for a statement that arrived at `at`. */
  async function viaCommand(seed: (ownerRef: string) => Promise<SeededNetopiaSubscription>, at: Date, spentMicros: number) {
    const seeded = await seed(randomUUID());
    return {
      seeded,
      run: () => recordOwnerWithdrawal({ ...stores(), ownerSpend: spending(spentMicros) }, { ownerRef: seeded.ownerRef, receivedAt: at })
    };
  }

  it("refunds the money-data reviewer's worked example by the credit not used, the same in Settings and by the command", async () => {
    // Final review F1, on fixed dates: Romania, Plus from Wednesday 1 April 2026 09:00 UTC (a 30-day period, 24.20),
    // Max quoted and paid on day 13 ((200 − 20) × 17/30 = 102.00 net, 123.42 with VAT), 4.40 of credit spent, and
    // the withdrawal half a day later.
    const activatedAt = new Date("2026-04-01T09:00:00.000Z");
    const day13 = new Date(activatedAt.getTime() + 13 * DAY);
    const withdrewAt = new Date(activatedAt.getTime() + 13.5 * DAY);
    let transaction = 7_730_000;
    const workedExample = async (ownerRef: string) => {
      const seeded = await seedNetopiaSubscription(database.pool, { ownerRef, planId: "PLUS", activatedAt, taxCountry: "RO" });
      expect([seeded.totalMicros, seeded.periodEnd]).toEqual([24_200_000, new Date("2026-05-01T09:00:00.000Z")]);
      await seedPaidUpgrade(database.pool, seeded, {
        at: new Date(day13.getTime() + 60_000), planId: "MAX", netMicros: 102_000_000, taxMicros: 21_420_000,
        providerPaymentId: String(transaction += 1), monthCreditOverrideMicros: 127_526_666
      });
      return seeded;
    };
    // Owner's decision of 16 November 2026: both payments, 24.20 + 123.42 = 147.62, times the credit not used, on the
    // made-up credits 127.526666 − 4.40 of the 127.526666 in force after the upgrade: 142.5267…, floored to 142.52.
    // (Before it, Plus gave back only 16.5 of its 30 days, 13.31, and the refund was 132.47.)
    const expected = 142_520_000;
    const settings = await viaSettings("w6-worked", workedExample, withdrewAt, 4_400_000);
    expect(await settings.run()).toEqual({ refundMicros: expected, currency: "USD" });
    const command = await viaCommand(workedExample, withdrewAt, 4_400_000);
    expect(await command.run()).toEqual({ kind: "REFUNDING", refundMicros: expected, currency: "USD" });
    for (const { seeded } of [settings, command]) {
      expect((await rows().subscriptionEvents(seeded.subscriptionId)).at(-1))
        .toMatchObject({ kind: "WITHDRAWN", data: { refund_micros: expected, withdrew_at: withdrewAt.toISOString() } });
      // A4(b) unchanged: the newest payment (the upgrade) gives back first, the rest, 19.10, comes from Plus.
      expect(await withdrawalRequests(seeded.initialChargeId)).toEqual([[seeded.providerPaymentId, 19_100_000]]);
    }
  }, 20_000);

  it("refunds in full a payment made after the statement arrived; one made before it keeps its share (P2-W6, C1)", async () => {
    // The W6 judge's example: Romania, Plus from 1 April 2026 09:00 UTC (24.20), the emailed statement arrives on
    // day 13 with half of Plus's credit spent, and a Max upgrade is paid on day 14 ((200 − 20) × 16/30 = 96.00
    // net, 116.16 with VAT) before the owner runs the command.
    const activatedAt = new Date("2026-04-01T09:00:00.000Z");
    const day13 = new Date(activatedAt.getTime() + 13 * DAY);
    let transaction = 7_740_000;
    const upgradedToMax = async (upgrade: Readonly<{ at: Date; netMicros: number; taxMicros: number; monthCreditOverrideMicros: number }>) => {
      const seeded = await seedNetopiaSubscription(database.pool, {
        ownerRef: randomUUID(), planId: "PLUS", activatedAt, taxCountry: "RO"
      });
      expect(seeded.totalMicros).toBe(24_200_000);
      const paid = await seedPaidUpgrade(database.pool, seeded, { ...upgrade, planId: "MAX", providerPaymentId: String(transaction += 1) });
      return { seeded, upgradeChargeId: paid.chargeId, upgradeTransactionId: String(transaction) };
    };
    const command = (seeded: SeededNetopiaSubscription, receivedAt: Date) =>
      recordOwnerWithdrawal({ ...stores(), ownerSpend: spending(3_300_000) }, { ownerRef: seeded.ownerRef, receivedAt });

    // Plus gives back its credit share, 24.20 × (1 − 1/2) = 12.10 (half of Plus's 6.60 was used when the statement
    // arrived), and the upgrade, paid after the person had withdrawn, goes back whole, 116.16: 128.26 in all. Before C1
    // it kept the same credit share of the upgrade (58.08), and the refund was 70.18 of 140.36.
    const after = await upgradedToMax({
      at: new Date(activatedAt.getTime() + 14 * DAY), netMicros: 96_000_000, taxMicros: 20_160_000,
      monthCreditOverrideMicros: 120_413_333
    });
    expect(await command(after.seeded, day13)).toEqual({ kind: "REFUNDING", refundMicros: 128_260_000, currency: "USD" });
    expect((await rows().subscriptionEvents(after.seeded.subscriptionId)).at(-1))
      .toMatchObject({ kind: "WITHDRAWN", data: { refund_micros: 128_260_000, withdrew_at: day13.toISOString() } });
    // A4(b) unchanged, newest first: the upgrade's payment goes back whole, then Plus's 12.10.
    expect(await withdrawalRequests(after.upgradeChargeId)).toEqual([[after.upgradeTransactionId, 116_160_000]]);
    expect(await withdrawalRequests(after.seeded.initialChargeId)).toEqual([[after.seeded.providerPaymentId, 12_100_000]]);
    expect((await emailOf("M8_RECEIVED", after.seeded.subscriptionId)).map((row) => row.payload)).toEqual([expect.objectContaining({
      template: "M8_RECEIVED", "param.withdrawalDate": day13.toISOString(), "param.refundAmount": "128.26"
    })]);

    // Control: a statement received after the upgrade. Max paid half a day earlier, on day 12.5 ((200 − 20) × 17.5/30
    // = 105.00 net, 127.05 with VAT), so at day 13 both payments were made before the person withdrew and both take
    // the one credit share, with Max's credit (A6's override, 131.083333) in force: (24.20 + 127.05) × (131.083333 −
    // 3.30) ÷ 131.083333 = 147.4422…, floored to 147.44.
    const upgradeAt = new Date(activatedAt.getTime() + 12.5 * DAY);
    const before = await upgradedToMax({
      at: upgradeAt, netMicros: 105_000_000, taxMicros: 22_050_000, monthCreditOverrideMicros: 131_083_333
    });
    const expected = 147_440_000;
    expect(await command(before.seeded, day13)).toEqual({ kind: "REFUNDING", refundMicros: expected, currency: "USD" });
    // Newest first: the upgrade's 127.05 whole, then 20.39 of Plus's 24.20.
    expect(await withdrawalRequests(before.upgradeChargeId)).toEqual([[before.upgradeTransactionId, 127_050_000]]);
    expect(await withdrawalRequests(before.seeded.initialChargeId)).toEqual([[before.seeded.providerPaymentId, 20_390_000]]);
  }, 20_000);

  it("refunds the same for the same credit used on day 1 and on day 13 of the window, in Settings and by the command", async () => {
    // Owner's decision of 16 November 2026: the days gone by do not count. Romania, Plus (24.20) from Wednesday 1 April
    // 2026 09:00 UTC; the window closes at the end of Wednesday 15 April, Bucharest time.
    const activatedAt = new Date("2026-04-01T09:00:00.000Z");
    const plus = (ownerRef: string) => seedNetopiaSubscription(database.pool, { ownerRef, planId: "PLUS", activatedAt, taxCountry: "RO" });
    const day1 = new Date(activatedAt.getTime() + DAY);
    const day13 = new Date(activatedAt.getTime() + 13 * DAY);
    // 30 % of Plus's made-up 6.60 credit used (1.98): 24.20 × 4.62 ÷ 6.60 = 16.94 back. Under the rule before it, day 13
    // gave back only 24.20 × 17/30 = 13.71.
    const early = await (await viaSettings("credit-only-day1", plus, day1, 1_980_000)).run();
    const late = await (await viaSettings("credit-only-day13", plus, day13, 1_980_000)).run();
    expect(early).toEqual({ refundMicros: 16_940_000, currency: "USD" });
    expect(late).toEqual(early);
    expect(await (await viaCommand(plus, day1, 1_980_000)).run()).toEqual({ kind: "REFUNDING", refundMicros: 16_940_000, currency: "USD" });
    expect(await (await viaCommand(plus, day13, 1_980_000)).run()).toEqual({ kind: "REFUNDING", refundMicros: 16_940_000, currency: "USD" });
    // Nothing used: the whole price back on day 13 too.
    expect(await (await viaSettings("credit-only-unused", plus, day13, 0)).run()).toEqual({ refundMicros: 24_200_000, currency: "USD" });
  }, 20_000);

  it("reads the credit used from the period's start to the moment the person withdrew, in Settings and by the command", async () => {
    // The refund now turns on the credit used alone, so the interval it is read over is pinned: from the period's
    // start (the activation, 1 April 2026 09:00 UTC) to the moment the person withdrew. For the owner's command that is
    // the statement's arrival on day 13, not the day the command runs (the command's clock is today): what was spent
    // between the two is not the person's to pay for.
    const activatedAt = new Date("2026-04-01T09:00:00.000Z");
    const plus = (ownerRef: string) => seedNetopiaSubscription(database.pool, { ownerRef, planId: "PLUS", activatedAt, taxCountry: "RO" });
    const day13 = new Date(activatedAt.getTime() + 13 * DAY);
    const reads: Array<readonly [string, Date, Date]> = [];
    const counted = {
      readWithdrawalSpend: async (ownerRef: string, from: Date, to: Date) => {
        reads.push([ownerRef, from, to]);
        return { spentMicros: 1_980_000, liveRuns: 0 };
      }
    };
    // 30 % of Plus's made-up 6.60 credit used (1.98), 4.62 left: 24.20 × 4.62 ÷ 6.60 = 24.20 × 0.7 = 16.94 back.
    const byCommand = await plus(randomUUID());
    expect(byCommand.periodStart).toEqual(activatedAt);
    expect(await recordOwnerWithdrawal({ ...stores(), ownerSpend: counted }, { ownerRef: byCommand.ownerRef, receivedAt: day13 }))
      .toEqual({ kind: "REFUNDING", refundMicros: 16_940_000, currency: "USD" });
    expect(reads).toEqual([[byCommand.ownerRef, activatedAt, day13]]);
    // Settings withdraws now: the read ends at the route's clock (day 13 here).
    reads.length = 0;
    const identity = testHttpIdentity("credit-read-interval");
    await plus(identity.authenticated.ownerRef);
    const deps = subscriptionDeps(database.pool, { clock: () => day13, ownerSpend: counted });
    expect(await withdraw(deps, { authenticated: identity.authenticated })).toEqual({ refundMicros: 16_940_000, currency: "USD" });
    expect(reads).toEqual([[identity.authenticated.ownerRef, activatedAt, day13]]);
  }, 20_000);

  it("keeps a window whose 14th day is a Saturday open through Monday, in Settings and by the command", async () => {
    // Romania, activated Saturday 5 September 2026: the 14th day is Saturday 19 September, so the window closes at
    // Monday 21 September's midnight, Bucharest time (21:00 UTC).
    const saturday = (ownerRef: string) => seedNetopiaSubscription(database.pool, {
      ownerRef, planId: "PLUS", activatedAt: new Date("2026-09-05T09:00:00.000Z"), taxCountry: "RO"
    });
    const mondayEvening = new Date("2026-09-21T20:59:00.000Z");
    const tuesdayMidnight = new Date("2026-09-21T21:00:00.000Z");
    const refund = (await (await viaSettings("w6-monday", saturday, mondayEvening, 0)).run()).refundMicros;
    // Nothing used, so the whole price goes back on the 16th day too (the days gone by do not count): Plus in Romania
    // is 20.00 + 21 % VAT (4.20) = 24.20, × 6.60 ÷ 6.60 of the credit left = 24.20.
    expect(refund).toBe(24_200_000);
    expect(await (await viaCommand(saturday, mondayEvening, 0)).run()).toEqual({ kind: "REFUNDING", refundMicros: refund, currency: "USD" });
    await expect((await viaSettings("w6-tuesday", saturday, tuesdayMidnight, 0)).run())
      .rejects.toMatchObject({ code: "WITHDRAWAL_WINDOW_CLOSED" });
    await expect((await viaCommand(saturday, tuesdayMidnight, 0)).run()).rejects.toMatchObject({ code: "WITHDRAWAL_WINDOW_CLOSED" });
  }, 20_000);

  it("keeps a window whose 14th day is a Romanian public holiday open to the next working day, in Settings and by the command", async () => {
    // Romania, activated Friday 27 March 2026: the 14th day is Good Friday, 10 April, followed by Saturday, Easter
    // Sunday and Easter Monday, so the window closes at Tuesday 14 April's midnight, Bucharest summer time (21:00 UTC).
    const goodFriday = (ownerRef: string) => seedNetopiaSubscription(database.pool, {
      ownerRef, planId: "PLUS", activatedAt: new Date("2026-03-27T09:00:00.000Z"), taxCountry: "RO"
    });
    const tuesdayEvening = new Date("2026-04-14T20:59:00.000Z");
    const wednesdayMidnight = new Date("2026-04-14T21:00:00.000Z");
    const refund = (await (await viaSettings("w5-easter-tuesday", goodFriday, tuesdayEvening, 0)).run()).refundMicros;
    expect(refund).toBe(24_200_000);
    expect(await (await viaCommand(goodFriday, tuesdayEvening, 0)).run())
      .toEqual({ kind: "REFUNDING", refundMicros: refund, currency: "USD" });
    await expect((await viaSettings("w5-easter-wednesday", goodFriday, wednesdayMidnight, 0)).run())
      .rejects.toMatchObject({ code: "WITHDRAWAL_WINDOW_CLOSED" });
    await expect((await viaCommand(goodFriday, wednesdayMidnight, 0)).run())
      .rejects.toMatchObject({ code: "WITHDRAWAL_WINDOW_CLOSED" });
  }, 20_000);
});

describe("the owner's command for an account whose erasure has finished, with the credit used read from the real rows", () => {
  const USED_MICROS = 2_000_000;
  const owners: StoryEncryptedOwner[] = [];
  /** One pool per account: a pool carries one account's content cipher. */
  const accountPools: AccountPool[] = [];
  afterAll(async () => {
    for (const owner of owners) await releaseStoryEncryptedOwner(owner);
    for (const pool of accountPools) await pool.end();
  });

  /** An account on Plus for three days (24.20 paid, 6.60 of credit) with one debate that used 2.00 of the credit an hour ago. */
  async function paidAccountWithOneDebate() {
    const pool = new AccountPool({ connectionString: database.connectionString, max: 2 });
    accountPools.push(pool);
    const who = await provisionStoryEncryptedOwner(pool);
    owners.push(who);
    const run = await createEncryptedStoryRun(pool, who, "a question");
    const seeded = await seedNetopiaSubscription(database.pool, {
      ownerRef: who.ownerRef, planId: "PLUS", activatedAt: new Date(Date.now() - 3 * DAY), taxCountry: "RO"
    });
    const entitlementEventId = (await database.pool.query<{ event_id: string }>(
      "SELECT event_id FROM billing.entitlement_event WHERE owner_ref=$1 AND plan_id='PLUS' ORDER BY effective_at DESC LIMIT 1", [who.ownerRef])).rows[0]!.event_id;
    // The usage row admission writes, and one charge of the debate.
    await database.pool.query(
      "INSERT INTO billing.run_charge_scope (run_id,owner_ref,plan_id,entitlement_event_id,admitted_at) VALUES ($1,$2,'PLUS',$3,now() - interval '2 hours')",
      [run, who.ownerRef, entitlementEventId]);
    await database.pool.query(`INSERT INTO ledger.model_spend(spend_id,spend_source,run_id,spend_phase,provider_ref,charged_on,charge_micros,input_tokens,output_tokens,recorded_at)
      VALUES(gen_random_uuid(),'RUN',$1,'BODY','fake-provider',(now() AT TIME ZONE 'UTC')::date,$2,1,1,now() - interval '1 hour')`, [run, USED_MICROS]);
    return { who, seeded };
  }

  it("refuses the withdrawal before the stop sweep has run, where the credit used would read as none and the whole price would go back", async () => {
    // The account that stays: the command reads the 2.00 used and gives back 24.20 × 4.60 ÷ 6.60, floored to cents.
    const stays = await paidAccountWithOneDebate();
    expect(stays.seeded.totalMicros).toBe(24_200_000);
    expect(await recordOwnerWithdrawal(stores(), { ownerRef: stays.who.ownerRef, receivedAt: new Date() }))
      .toEqual({ kind: "REFUNDING", refundMicros: 16_860_000, currency: "USD" });

    // The account that is erased: its statement arrived while it existed, and the owner runs the command after the
    // account row went (the erasure's last step) and before billing's stop sweep ended the plan.
    const erased = await paidAccountWithOneDebate();
    const receivedAt = new Date();
    const spend = stores().ownerSpend;
    const periodStart = (await rows().subscriptionForOwner(erased.who.ownerRef))!.currentPeriodStart!;
    expect((await spend.readWithdrawalSpend(erased.who.ownerRef, periodStart, receivedAt)).spentMicros).toBe(USED_MICROS);
    await database.pool.query('DELETE FROM identity."user" WHERE user_id=$1', [erased.who.userId]);
    expect(await rows().ownerErasureCommitted(erased.who.ownerRef)).toBe(true);
    expect(foldSubscription(await rows().subscriptionEvents(erased.seeded.subscriptionId)).status).toBe("ACTIVE");
    // Why it must be refused: the usage row no longer names the account, so its credit used cannot be found.
    expect((await spend.readWithdrawalSpend(erased.who.ownerRef, periodStart, receivedAt)).spentMicros).toBe(0);

    await expect(recordOwnerWithdrawal(stores(), { ownerRef: erased.who.ownerRef, receivedAt }))
      .rejects.toMatchObject({ code: "NOT_SUBSCRIBED" });
    // Nothing was written: the plan is as it was for the sweep to end, and no refund was asked for.
    expect((await rows().subscriptionEvents(erased.seeded.subscriptionId)).map((event) => event.kind)).not.toContain("WITHDRAWN");
    expect(await withdrawalRequests(erased.seeded.initialChargeId)).toEqual([]);
  }, 60_000);
});
