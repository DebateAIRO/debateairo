import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { foldSubscription } from "@debateai/billing-core";
import { BillingJobQueries, BillingRepository, type ChargeRow, type Pool } from "@debateai/db";
import { openBillingOperatorPool } from "../../apps/api/src/billing/operator-connection.js";
import {
  endStuckOrder, orderEndStoresFor, planOrderEnd, runBillingOrderEndCli, type OrderEndArguments, type OrderEndPlan
} from "../../apps/api/src/billing/order-end-cli.js";
import { queueVerifyNow } from "../../apps/api/src/billing/renewal.js";
import { chargeEvent, newChargeId } from "../../apps/api/src/billing/rows.js";
import { recordingAudit } from "../support/billingSubscriptionFixtures.js";
import { netopiaCountry, startBillingStack, type BillingPerson, type BillingStack } from "../support/billingStack.js";

/**
 * `pnpm billing:order-end` on the fake stack (embedded Postgres, the NETOPIA protocol fake, the real routes and jobs).
 * The stuck order is built the way it happens: a checkout asks NETOPIA for the plan's price in its own currency, NETOPIA
 * takes the payment in another one and says so in its signed message, and the payment check refuses it
 * (PAYMENT_AMOUNT_MISMATCH): the plan stays CREATED and the account's next checkout answers CHECKOUT_PENDING. The
 * command then refuses every order it must leave alone, changes nothing without --confirm, and with it ends the order
 * as the daily pass would after 24 hours, so the sandbox records no longer count it and a new checkout starts. The cases
 * share one stack and run in order.
 */
let stack: BillingStack;
/** The command's own pool, opened the way `pnpm billing:order-end` opens it (two connections, bounded waits). */
let operator: Pool;
let billing: BillingRepository;
beforeAll(async () => {
  stack = await startBillingStack();
  operator = await openBillingOperatorPool(stack.database.connectionString, { production: false, readOnly: false, max: 2 });
  billing = new BillingRepository(stack.database.pool);
}, 600_000);
afterAll(async () => {
  await operator?.end();
  await stack?.stop();
});

const STATEMENT = "--refunded-or-never-charged";
/** What the stack's API is not: it runs NETOPIA's sandbox, so the live system's view counts the sandbox's open records. */
const LIVE = Object.freeze({ paymentProvider: "netopia", paymentEnvironment: "live" } as const);
const audit = recordingAudit();

/** The command as its entry block composes it, over the operator pool and the stack's clock. Its exit code and output. */
async function orderEnd(args: readonly string[], paymentEnvironment: "sandbox" | "live" = "sandbox") {
  const lines = { code: -1, out: "", err: "" };
  const stores = orderEndStoresFor(operator, { paymentEnvironment, audit, clock: () => stack.now() });
  lines.code = await runBillingOrderEndCli(args, {
    stdout: (text) => { lines.out += text; }, stderr: (text) => { lines.err += text; }
  }, async () => Object.freeze({
    plan: (input: OrderEndArguments) => planOrderEnd(stores, input.chargeRef),
    end: (plan: OrderEndPlan) => endStuckOrder(stores, plan),
    close: async () => undefined
  }));
  return lines;
}
const refusal = async (chargeRef: string, paymentEnvironment: "sandbox" | "live" = "sandbox") => {
  const ran = await orderEnd(["--charge", chargeRef, STATEMENT, "--confirm"], paymentEnvironment);
  expect(ran.out).not.toContain("Ended.");
  return `${ran.code} ${ran.err.trim()}`;
};

async function checkout(person: BillingPerson) {
  const quote = await stack.quote(person, "PLUS");
  expect(quote.status).toBe(200);
  return stack.checkout(person, String(quote.body.quote_ref));
}

/** A checkout whose page is open and unpaid: the person has not finished it. */
async function unfinished(email: string) {
  const person = await stack.signUp(email, "RO");
  const started = await checkout(person);
  expect(started.status).toBe(200);
  const charge = (await billing.charge(String(started.body.charge_ref)))!;
  return { person, charge };
}

/** NETOPIA takes the order's payment in another currency than the one the site asked for, and says so in its message. */
async function stuck(email: string) {
  const { person, charge } = await unfinished(email);
  const other = charge.currency === "RON" ? "USD" : "RON";
  stack.netopia.pay(charge.chargeId, "APPROVE", undefined, netopiaCountry("RO"), other);
  expect((await stack.deliverNotices()).map((delivery) => delivery.httpStatus)).toEqual([200]);
  await stack.runJobs();
  return { person, charge };
}

/** The charge's event kinds, sorted: events written in one transaction share one instant. */
const eventKinds = async (chargeId: string) => ((await billing.charge(chargeId))?.events ?? []).map((written) => written.kind).sort();
const statusOf = async (subscriptionId: string) => foldSubscription(await billing.subscriptionEvents(subscriptionId));
const paymentChecks = async (chargeId: string) => (await stack.database.pool.query<{ open: boolean; code: string | null }>(
  "SELECT done_at IS NULL AND dead_at IS NULL AS open, last_error_code AS code FROM billing.outbox WHERE kind = 'VERIFY_PAYMENT' AND ref = $1 ORDER BY created_at",
  [chargeId]
)).rows;

describe("pnpm billing:order-end on a first order NETOPIA took in another currency", () => {
  let order: Awaited<ReturnType<typeof stuck>>;

  it("the stuck order: the payment check refused the payment, the plan stays CREATED, and a new checkout waits for it", async () => {
    order = await stuck("stuck.order@example.test");
    expect(order.charge).toMatchObject({ kind: "INITIAL", paymentProvider: "netopia", paymentEnvironment: "sandbox" });
    expect(await paymentChecks(order.charge.chargeId)).toEqual([{ open: false, code: "PAYMENT_AMOUNT_MISMATCH" }]);
    expect(await eventKinds(order.charge.chargeId)).toEqual(["REQUESTED", "SUBMITTED"]);
    expect((await statusOf(order.charge.subscriptionId)).status).toBe("CREATED");
    // NETOPIA's stored message says paid, so the next checkout of the account waits for this order.
    const again = await checkout(order.person);
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ error: "CHECKOUT_PENDING", charge_ref: order.charge.chargeId });
    // That checkout's status read asked for one more payment check, which stops at the same mismatch.
    await stack.runJobs();
    expect((await paymentChecks(order.charge.chargeId)).map((row) => row.open)).not.toContain(true);
  });

  it("refuses every order it must leave alone, with one code each, and changes nothing", async () => {
    const unknown = randomUUID().replaceAll("-", "");
    expect(await refusal(unknown)).toBe("1 BILLING_ORDER_END_CHARGE_NOT_FOUND");
    // An API on NETOPIA's live system never ends a sandbox order.
    expect(await refusal(order.charge.chargeId, "live")).toBe("1 BILLING_ORDER_END_OTHER_PAYMENT_SYSTEM");

    // A plan that started: its first payment went through.
    const paid = await stack.signUp("paid.order@example.test", "RO");
    const paidCharge = await stack.subscribe(paid, "PLUS", "RO");
    expect(await refusal(paidCharge)).toBe("1 BILLING_ORDER_END_NOT_OPEN");

    // An unfinished page: no payment check stopped at a mismatch, so it is left to the person and the daily pass.
    const open = await unfinished("unfinished.order@example.test");
    expect(await refusal(open.charge.chargeId)).toBe("1 BILLING_ORDER_END_NOT_STUCK");
    // A charge of the same plan that is not its first payment (a card check needs no quote).
    const cardCheck: ChargeRow = {
      ...open.charge, chargeId: newChargeId(), kind: "CARD_CHECK", quoteId: null, netMicros: 0, taxMicros: 0, totalMicros: 0
    };
    await billing.withTransaction((client) => billing.insertCharge(client, cardCheck));
    expect(await refusal(cardCheck.chargeId)).toBe("1 BILLING_ORDER_END_NOT_FIRST_PAYMENT");
    // A payment recorded on the first payment of a plan still CREATED.
    await billing.withTransaction((client) => billing.appendChargeEvent(client, chargeEvent(open.charge.chargeId, "SUCCEEDED", stack.now(), {
      providerPaymentId: open.charge.events.find((written) => written.kind === "SUBMITTED")!.providerPaymentId,
      amountMicros: open.charge.totalMicros, errorCode: null
    })));
    expect((await statusOf(open.charge.subscriptionId)).status).toBe("CREATED");
    expect(await refusal(open.charge.chargeId)).toBe("1 BILLING_ORDER_END_PAYMENT_RECORDED");

    // A payment check still open may yet record the payment: the command waits for it.
    await billing.withTransaction((client) => queueVerifyNow({ repository: billing, jobs: new BillingJobQueries(stack.database.pool) }, client, order.charge.chargeId, stack.now()));
    expect(await refusal(order.charge.chargeId)).toBe("1 BILLING_ORDER_END_CHECK_UNDER_WAY");
    await stack.runJobs();
    expect((await paymentChecks(order.charge.chargeId)).every((row) => !row.open && row.code === "PAYMENT_AMOUNT_MISMATCH")).toBe(true);
    // Jobs are matched to the charge as the sandbox's open-record count matches them: an invoice job by its ref too.
    const invoice = await billing.withTransaction((client) => billing.enqueue(client, {
      kind: "SMARTBILL_INVOICE", ref: order.charge.chargeId, notBefore: new Date(stack.now().getTime() + 3_600_000), payload: {}
    }));
    expect(await refusal(order.charge.chargeId)).toBe("1 BILLING_ORDER_END_CHECK_UNDER_WAY");
    expect(await billing.complete(invoice, stack.now())).toBe(true);

    // Without the owner's statement that NETOPIA holds no money for it, the command does not even look.
    const unstated = await orderEnd(["--charge", order.charge.chargeId, "--confirm"]);
    expect(unstated).toEqual({ code: 2, out: "", err: "BILLING_ORDER_END_USAGE\n" });

    expect((await statusOf(order.charge.subscriptionId)).status).toBe("CREATED");
    expect(audit.events).toEqual([]);
  });

  it("without --confirm prints what it would do and changes nothing", async () => {
    const before = await billing.subscriptionEvents(order.charge.subscriptionId);
    const preview = await orderEnd(["--charge", order.charge.chargeId, STATEMENT]);
    expect(preview.code).toBe(0);
    expect(preview.err).toBe("");
    expect(preview.out).toContain(`Charge ${order.charge.chargeId}: the first payment of a plan that has not started (state CREATED).`);
    expect(preview.out).toContain("Its payment check stopped with PAYMENT_AMOUNT_MISMATCH");
    expect(preview.out).toContain("This command charges nothing and refunds nothing.");
    expect(preview.out).toContain("Nothing was changed. Run the same command with --confirm to end the order.");
    expect(preview.out).not.toContain(order.charge.subscriptionId);
    expect(preview.out).not.toContain(order.person.ownerRef);
    expect(await billing.subscriptionEvents(order.charge.subscriptionId)).toEqual(before);
    expect(audit.events).toEqual([]);
  });

  it("with --confirm ends the order as the daily pass would, and the sandbox records no longer count it", async () => {
    const before = await billing.openOtherSystemRecordCounts(LIVE);
    const ended = await orderEnd(["--charge", order.charge.chargeId, STATEMENT, "--confirm"]);
    expect(ended.code).toBe(0);
    expect(ended.err).toBe("");
    expect(ended.out).toContain(`Ended. The order of charge ${order.charge.chargeId} is closed (ABANDONED); nothing was charged or refunded.`);
    const events = await billing.subscriptionEvents(order.charge.subscriptionId);
    expect(events.map((written) => written.kind)).toEqual(["CREATED", "ENDED"]);
    expect(events.at(-1)!.data).toEqual({ cause: "ABANDONED" });
    expect(foldSubscription(events)).toMatchObject({ status: "ENDED", endedCause: "ABANDONED" });
    // Nothing was charged or refunded: the charge's own history is as NETOPIA's refused payment left it.
    expect(await eventKinds(order.charge.chargeId)).toEqual(["REQUESTED", "SUBMITTED"]);
    expect(audit.events).toEqual([{ event: "billing.order.ended_by_owner", fields: { code: "PAYMENT_AMOUNT_MISMATCH" } }]);
    // Switching the API to live counts open sandbox records: the order and its charge are no longer among them.
    expect(await billing.openOtherSystemRecordCounts(LIVE))
      .toEqual({ ...before, subscriptions: before.subscriptions - 1, charges: before.charges - 1 });
  });

  it("refuses a second run: the plan is no longer CREATED", async () => {
    expect(await refusal(order.charge.chargeId)).toBe("1 BILLING_ORDER_END_NOT_OPEN");
    expect(await billing.subscriptionEvents(order.charge.subscriptionId)).toHaveLength(2);
  });

  it("a new checkout of the account starts, on a new order", async () => {
    const fresh = await checkout(order.person);
    expect(fresh.status).toBe(200);
    expect(fresh.body.charge_ref).not.toBe(order.charge.chargeId);
    const charge = (await billing.charge(String(fresh.body.charge_ref)))!;
    expect(charge).toMatchObject({ kind: "INITIAL", ownerRef: order.person.ownerRef });
    expect(charge.subscriptionId).not.toBe(order.charge.subscriptionId);
    expect((await statusOf(charge.subscriptionId)).status).toBe("CREATED");
    // The ended order stays ended.
    expect(await refusal(order.charge.chargeId)).toBe("1 BILLING_ORDER_END_NOT_OPEN");
    expect(audit.events).toHaveLength(1);
  });

  it("when NETOPIA tells the site about the owner's refund, the site closes the order itself, and the command has nothing left to do", async () => {
    const refunded = await stuck("refunded.order@example.test");
    stack.netopia.refundInAdmin(refunded.charge.chargeId, "WHOLE");
    await stack.runJobs();
    expect(await statusOf(refunded.charge.subscriptionId)).toMatchObject({ status: "ENDED", endedCause: "ABANDONED" });
    expect(await refusal(refunded.charge.chargeId)).toBe("1 BILLING_ORDER_END_NOT_OPEN");
    expect(audit.events).toHaveLength(1);
  });
});
