/**
 * The owner ends a first order the site cannot leave by itself:
 *
 *   pnpm billing:order-end --charge <32-hex charge ref> --refunded-or-never-charged [--confirm]
 *
 * NETOPIA reported the order paid, but its payment check refused the payment because it was not the order's own
 * (another amount or currency: PAYMENT_AMOUNT_MISMATCH; another customer: PAYMENT_CUSTOMER_MISMATCH). Nothing was
 * recorded, the plan stays CREATED, and because NETOPIA's stored message says paid, every new checkout of that account
 * waits for it until the daily pass ends the order 24 hours after it was made (or until NETOPIA reports a refund of
 * that payment, whose payment check then closes the order itself). This command ends it now, through the
 * daily pass's own `endPlan`, as ABANDONED. It charges and refunds nothing: `--refunded-or-never-charged` is the owner's
 * statement that NETOPIA holds no money for the order any more (refunded in NETOPIA's admin, or never taken), and the
 * command refuses to run without it.
 *
 * Without --confirm it only prints what it would do. With it, every check runs again under the owner lock, in the
 * transaction that writes the ENDED. Runs under `systemd-run` with the API's EnvironmentFile, as the API's principal.
 * A refusal is ONE code on stderr and changes nothing (USAGE exits 2, the others exit 1).
 */
import { pathToFileURL } from "node:url";
import { foldSubscription, type SubscriptionState } from "@debateai/billing-core";
import {
  BillingJobQueries, BillingRepository, EntitlementRepository, type BillingReadExecutor, type Pool
} from "@debateai/db";
import { exhaustive, TypedDomainError } from "@debateai/kernel";
import { netopiaEnvironmentOf } from "@debateai/payments-netopia";
import { loadBillingOrderEndEnvironment } from "@debateai/register";
import { consoleBillingAudit, type BillingAudit } from "./audit.js";
import { endPlan, type PlanEndDeps } from "./maintenance.js";
import { openBillingOperatorPool } from "./operator-connection.js";
import { isThisPaymentSystem } from "./outbox.js";
import { billingClock } from "./stage-clock.js";

export type OrderEndArguments = Readonly<{ chargeRef: string; confirm: boolean }>;
/** The codes a payment check stops with when NETOPIA's paid order is not the order's own payment. */
export type PaymentCheckStop = "PAYMENT_AMOUNT_MISMATCH" | "PAYMENT_CUSTOMER_MISMATCH";
/** A stuck order, once every check passed: the plan as it was read, and the code its payment check stopped with. */
export type OrderEndPlan = Readonly<{ chargeRef: string; seen: SubscriptionState; stoppedWith: PaymentCheckStop }>;
export type OrderEndCliOutput = Readonly<{ stdout(text: string): void; stderr(text: string): void }>;
export type OpenOrderEnder = () => Promise<Readonly<{
  plan(input: OrderEndArguments): Promise<OrderEndPlan>;
  end(plan: OrderEndPlan): Promise<void>;
  close(): Promise<void>;
}>>;
/** The command's stores: the daily pass's own for the ENDED, the charge and its jobs, and this API's payment system. */
export type OrderEndStores = Readonly<PlanEndDeps & {
  repository: PlanEndDeps["repository"] & Pick<BillingRepository, "charge" | "jobsNamingCharge">;
  /** The API's NETOPIA environment, from its NETOPIA_API_BASE_URL: an order of another system is never ended here. */
  paymentEnvironment: "sandbox" | "live";
  audit: BillingAudit;
  clock: () => Date;
}>;

const USAGE = "BILLING_ORDER_END_USAGE";
const CHARGE_REF = /^[0-9a-f]{32}$/u;
const PRINTABLE_CODE = /^[A-Z][A-Z0-9_]{2,95}$/u;
const STOPS: ReadonlySet<string> = new Set<PaymentCheckStop>(["PAYMENT_AMOUNT_MISMATCH", "PAYMENT_CUSTOMER_MISMATCH"]);

/** `--charge <ref>` and `--refunded-or-never-charged` once each, `--confirm` at most once, in any order. */
export function parseOrderEndArguments(args: readonly string[]): OrderEndArguments {
  let chargeRef: string | null = null;
  let stated = false;
  let confirm = false;
  for (let index = 0; index < args.length; index += 1) {
    const name = args[index];
    if (name === "--confirm" && !confirm) {
      confirm = true;
      continue;
    }
    if (name === "--refunded-or-never-charged" && !stated) {
      stated = true;
      continue;
    }
    const value = args[index + 1];
    if (name !== "--charge" || chargeRef !== null || value === undefined || !CHARGE_REF.test(value)) throw new TypeError(USAGE);
    chargeRef = value;
    index += 1;
  }
  if (chargeRef === null || !stated) throw new TypeError(USAGE);
  return Object.freeze({ chargeRef, confirm });
}

export function orderEndStoresFor(pool: Pool, input: Readonly<{
  paymentEnvironment: "sandbox" | "live"; audit: BillingAudit; clock: () => Date;
}>): OrderEndStores {
  return Object.freeze({
    repository: new BillingRepository(pool), jobs: new BillingJobQueries(pool), entitlements: new EntitlementRepository(pool),
    paymentEnvironment: input.paymentEnvironment, audit: input.audit, clock: input.clock
  });
}

/**
 * The order's checks, in order, each refusing with its own code: the charge exists, is its plan's first payment
 * (INITIAL) and belongs to this API's payment system; the plan has not started (CREATED); no payment was recorded on
 * the charge (no SUCCEEDED); no job that names the charge is still open, since a payment check under way may yet
 * record the payment; and a payment check of the charge stopped because the payment was not the order's own. An
 * order without such a check is left to the person and to the daily pass. `executor`: the ending transaction's
 * connection, when the checks run again under the owner lock.
 */
async function stuckOrder(stores: OrderEndStores, chargeRef: string, executor?: BillingReadExecutor): Promise<OrderEndPlan> {
  const charge = await stores.repository.charge(chargeRef, executor);
  if (charge === null) throw new TypeError("BILLING_ORDER_END_CHARGE_NOT_FOUND");
  if (charge.kind !== "INITIAL") throw new TypeError("BILLING_ORDER_END_NOT_FIRST_PAYMENT");
  if (!isThisPaymentSystem(charge, stores.paymentEnvironment)) throw new TypeError("BILLING_ORDER_END_OTHER_PAYMENT_SYSTEM");
  const seen = foldSubscription(await stores.repository.subscriptionEvents(charge.subscriptionId, executor));
  if (seen.status !== "CREATED") throw new TypeError("BILLING_ORDER_END_NOT_OPEN");
  if (charge.events.some((event) => event.kind === "SUCCEEDED")) throw new TypeError("BILLING_ORDER_END_PAYMENT_RECORDED");
  const jobs = await stores.repository.jobsNamingCharge(charge.chargeId, executor);
  if (jobs.open > 0) throw new TypeError("BILLING_ORDER_END_CHECK_UNDER_WAY");
  const stoppedWith = jobs.deadPaymentChecks.find((code): code is PaymentCheckStop => STOPS.has(code));
  if (stoppedWith === undefined) throw new TypeError("BILLING_ORDER_END_NOT_STUCK");
  return Object.freeze({ chargeRef: charge.chargeId, seen, stoppedWith });
}

/** What the command would end, or why it refuses; it reads only. */
export function planOrderEnd(stores: OrderEndStores, chargeRef: string): Promise<OrderEndPlan> {
  return stuckOrder(stores, chargeRef);
}

/**
 * Ends the order as the daily pass ends an order left open for 24 hours (`endPlan`, ABANDONED), with every check run
 * again under the owner lock before the write. The plan changed meanwhile (it started, or something ended it):
 * BILLING_ORDER_END_NOT_OPEN. Another holder had its lease: BILLING_ORDER_END_BUSY. The audit line names only the
 * code the payment check stopped with.
 */
export async function endStuckOrder(stores: OrderEndStores, plan: OrderEndPlan): Promise<void> {
  const outcome = await endPlan(stores, plan.seen, stores.clock(), "ABANDONED", async (client) => {
    await stuckOrder(stores, plan.chargeRef, client);
  });
  switch (outcome) {
    case "ENDED":
      stores.audit("billing.order.ended_by_owner", { code: plan.stoppedWith });
      return;
    case "UNCHANGED":
      throw new TypeError("BILLING_ORDER_END_NOT_OPEN");
    case "BUSY":
      throw new TypeError("BILLING_ORDER_END_BUSY");
    default:
      exhaustive(outcome);
  }
}

const NOT_ITS_OWN: Readonly<Record<PaymentCheckStop, string>> = Object.freeze({
  PAYMENT_AMOUNT_MISMATCH: "in another amount or currency than the order's",
  PAYMENT_CUSTOMER_MISMATCH: "for another customer than the order's"
});

/** What the command found and what it does (owner-facing English): the charge reference the owner typed, never an amount. */
export function renderOrderEndPlan(plan: OrderEndPlan, confirm: boolean): string {
  const lines = [
    `Charge ${plan.chargeRef}: the first payment of a plan that has not started (state CREATED).`,
    `Its payment check stopped with ${plan.stoppedWith}: NETOPIA reported the order paid, but ${NOT_ITS_OWN[plan.stoppedWith]},`
      + " so nothing was recorded and no plan was given.",
    "You stated that NETOPIA holds no money for this order any more (refunded in NETOPIA's admin, or never taken).",
    `${confirm ? "Ending the order now" : "With --confirm the order is ended now"}, as the site ends an unfinished order 24 hours`
      + " after it was made (ABANDONED). This command charges nothing and refunds nothing.",
    "After that the account can start a new checkout.",
    ...(confirm ? [] : ["Nothing was changed. Run the same command with --confirm to end the order."])
  ];
  return `${lines.join("\n")}\n`;
}

export function renderOrderEndResult(plan: OrderEndPlan): string {
  return `Ended. The order of charge ${plan.chargeRef} is closed (ABANDONED); nothing was charged or refunded.`
    + " The account can start a new checkout now.\n";
}

function refusalCode(error: unknown): string {
  if (error instanceof TypedDomainError && PRINTABLE_CODE.test(error.code)) return error.code;
  if (error instanceof TypeError && PRINTABLE_CODE.test(error.message)) return error.message;
  return "BILLING_ORDER_END_FAILED";
}

export async function runBillingOrderEndCli(
  args: readonly string[], output: OrderEndCliOutput, open: OpenOrderEnder
): Promise<number> {
  let input: OrderEndArguments;
  try {
    input = parseOrderEndArguments(args);
  } catch {
    output.stderr(`${USAGE}\n`);
    return 2;
  }
  try {
    const ender = await open();
    try {
      const plan = await ender.plan(input);
      output.stdout(renderOrderEndPlan(plan, input.confirm));
      if (input.confirm) {
        await ender.end(plan);
        output.stdout(renderOrderEndResult(plan));
      }
      return 0;
    } finally {
      await ender.close().catch(() => undefined);
    }
  } catch (error) {
    output.stderr(`${refusalCode(error)}\n`);
    return 1;
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runBillingOrderEndCli(process.argv.slice(2), {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text)
  }, async () => {
    const environment = loadBillingOrderEndEnvironment();
    const paymentEnvironment = netopiaEnvironmentOf(environment.NETOPIA_API_BASE_URL.replace(/\/+$/u, ""));
    if (paymentEnvironment === null) throw new TypeError("BILLING_ORDER_END_OTHER_PAYMENT_SYSTEM");
    // The API's own billing clock, so the ENDED is dated as the daily pass would date it.
    const { clock } = billingClock({ paymentEnvironment, offsetDays: environment.BILLING_STAGE_CLOCK_OFFSET_DAYS ?? null });
    // Two connections: the subscription's lease holds one while the transaction that ends the order runs on the other.
    const pool = await openBillingOperatorPool(environment.DATABASE_URL, {
      production: environment.NODE_ENV === "production", readOnly: false, max: 2
    });
    const stores = orderEndStoresFor(pool, { paymentEnvironment, audit: consoleBillingAudit, clock });
    return Object.freeze({
      plan: (input: OrderEndArguments) => planOrderEnd(stores, input.chargeRef),
      end: (plan: OrderEndPlan) => endStuckOrder(stores, plan),
      close: () => pool.end()
    });
  });
}
