// `pnpm billing:order-end`: the owner ends a first order whose payment the site refused (another amount or currency,
// or another customer), instead of waiting 24 hours for the daily pass. The parser, the checks in their order with one
// code each, the ending through the daily pass's own `endPlan` with the checks run again under the owner lock, what
// the command prints, and the two guides that run it.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { foldSubscription, type SubscriptionEvent } from "@debateai/billing-core";
import type { ChargeEventRow, ChargeRow } from "@debateai/db";
import { parseBillingOrderEndEnvironment } from "@debateai/register";
import {
  endStuckOrder, parseOrderEndArguments, planOrderEnd, renderOrderEndPlan, renderOrderEndResult, runBillingOrderEndCli,
  type OrderEndArguments, type OrderEndPlan, type OrderEndStores
} from "../../apps/api/src/billing/order-end-cli.js";
import { hostCommand } from "../../apps/api/src/billing/refunds.js";
import { runbookBillingCommands } from "../support/runbookHostCommands.js";

const REF = "c".repeat(32);
const SUBSCRIPTION = randomUUID();
const OWNER = randomUUID();
const AT = new Date("2026-11-28T09:00:00.000Z");
const STATEMENT = "--refunded-or-never-charged";

const output = () => {
  const lines = { out: "", err: "" };
  return { lines, sink: { stdout: (text: string) => { lines.out += text; }, stderr: (text: string) => { lines.err += text; } } };
};

const event = (kind: SubscriptionEvent["kind"], data: SubscriptionEvent["data"] = {}, extra: Partial<SubscriptionEvent> = {}): SubscriptionEvent => ({
  eventId: randomUUID(), subscriptionId: SUBSCRIPTION, ownerRef: OWNER, kind, at: AT, planId: "PLUS", periodAnchorAt: null,
  cardTokenId: null, data, ...extra
});
const CREATED = event("CREATED", { payment_provider: "netopia", payment_environment: "sandbox", currency: "USD", locale: "en" });
const chargeEventOf = (kind: ChargeEventRow["kind"]): ChargeEventRow => ({
  eventId: randomUUID(), chargeId: REF, kind, at: AT, providerPaymentId: kind === "REQUESTED" ? null : "ntp-1",
  amountMicros: 24_200_000, errorCode: null, paymentProvider: "netopia", paymentEnvironment: "sandbox"
} as ChargeEventRow);
const initialCharge = (extra: Partial<ChargeRow> = {}, kinds: ReadonlyArray<ChargeEventRow["kind"]> = ["REQUESTED", "SUBMITTED"]) => ({
  chargeId: REF, ownerRef: OWNER, subscriptionId: SUBSCRIPTION, kind: "INITIAL", attempt: 1, periodStart: AT, periodEnd: AT,
  quoteId: randomUUID(), netMicros: 20_000_000, taxMicros: 4_200_000, totalMicros: 24_200_000, currency: "USD", createdAt: AT,
  paymentProvider: "netopia", paymentEnvironment: "sandbox", ...extra, events: kinds.map(chargeEventOf)
}) as ChargeRow & { events: ChargeEventRow[] };

type World = {
  charge: (ChargeRow & { events: ChargeEventRow[] }) | null;
  events: SubscriptionEvent[];
  jobs: { open: number; deadPaymentChecks: string[] };
  busy: boolean;
  /** What the reads were given as their executor, in order: undefined on the pool, the client inside the transaction. */
  executors: unknown[];
};
const TRANSACTION = Object.freeze({ name: "the ending transaction's client" });

/** The command's stores over one order in memory; the lease and the owner lock are stand-ins. */
function storesOver(world: World, paymentEnvironment: "sandbox" | "live" = "sandbox", audit = vi.fn()): OrderEndStores {
  return {
    repository: {
      charge: async (_chargeId: string, executor?: unknown) => { world.executors.push(executor); return world.charge; },
      subscriptionEvents: async (_subscriptionId: string, executor?: unknown) => { world.executors.push(executor); return [...world.events]; },
      jobsNamingCharge: async (_chargeId: string, executor?: unknown) => { world.executors.push(executor); return world.jobs; },
      withTransaction: async <T>(fn: (client: never) => Promise<T>) => fn(TRANSACTION as never),
      appendSubscriptionEvent: async (_client: unknown, written: SubscriptionEvent) => {
        foldSubscription([...world.events, written]);
        world.events.push(written);
      }
    },
    jobs: {
      lockOwner: async () => undefined,
      withSubscriptionLease: async <T>(_id: string, use: (client: never) => Promise<T>) =>
        world.busy ? { kind: "BUSY" as const } : { kind: "RAN" as const, value: await use(TRANSACTION as never) }
    },
    entitlements: { append: vi.fn() },
    paymentEnvironment, audit, clock: () => new Date("2026-11-28T10:00:00.000Z")
  } as unknown as OrderEndStores;
}
const stuck = (extra: Partial<World> = {}): World => ({
  charge: initialCharge(), events: [CREATED], jobs: { open: 0, deadPaymentChecks: ["PAYMENT_AMOUNT_MISMATCH"] }, busy: false,
  executors: [], ...extra
});
const planOf = (world: World, stoppedWith: OrderEndPlan["stoppedWith"] = "PAYMENT_AMOUNT_MISMATCH"): OrderEndPlan =>
  ({ chargeRef: REF, seen: foldSubscription(world.events), stoppedWith });

describe("the order-end command's arguments", () => {
  it("takes --charge <32 hex> and the owner's statement once each, and --confirm at most once, in any order", () => {
    expect(parseOrderEndArguments(["--charge", REF, STATEMENT])).toEqual({ chargeRef: REF, confirm: false });
    expect(parseOrderEndArguments([STATEMENT, "--confirm", "--charge", REF])).toEqual({ chargeRef: REF, confirm: true });
    expect(parseOrderEndArguments(["--charge", REF, "--confirm", STATEMENT])).toEqual({ chargeRef: REF, confirm: true });
  });

  it("refuses with its usage code without the statement, so the refund can never be forgotten, and on any other shape", () => {
    for (const args of [
      [], ["--charge", REF], ["--charge", REF, "--confirm"], [STATEMENT], [STATEMENT, "--confirm"],
      ["--charge", REF.toUpperCase(), STATEMENT], ["--charge", "c".repeat(31), STATEMENT], ["--charge", `${REF}0`, STATEMENT],
      ["--charge", REF, STATEMENT, STATEMENT], ["--charge", REF, STATEMENT, "--confirm", "--confirm"],
      ["--charge", REF, "--charge", REF, STATEMENT], ["--charge", REF, STATEMENT, "--amount", "1.00"], ["--charge"],
      ["--charge", STATEMENT, REF]
    ]) {
      expect(() => parseOrderEndArguments(args), args.join(" ")).toThrow("BILLING_ORDER_END_USAGE");
    }
  });

  it("reads NETOPIA's address from the API's EnvironmentFile, and the sandbox's billing clock offset when it is there", () => {
    const base = { DATABASE_URL: "postgres://api@127.0.0.1/debateai", NODE_ENV: "test", REGISTER_VERSION: "3" };
    const sandbox = "https://secure-sandbox.netopia-payments.com";
    expect(parseBillingOrderEndEnvironment({ ...base, NETOPIA_API_BASE_URL: sandbox })).toMatchObject({
      NETOPIA_API_BASE_URL: sandbox, BILLING_STAGE_CLOCK_OFFSET_DAYS: undefined
    });
    expect(parseBillingOrderEndEnvironment({ ...base, NETOPIA_API_BASE_URL: sandbox, BILLING_STAGE_CLOCK_OFFSET_DAYS: "3" })
      .BILLING_STAGE_CLOCK_OFFSET_DAYS).toBe(3);
    expect(() => parseBillingOrderEndEnvironment(base)).toThrow();
  });
});

describe("the order's checks, in order, one code each", () => {
  const refusal = async (world: World, paymentEnvironment: "sandbox" | "live" = "sandbox") =>
    planOrderEnd(storesOver(world, paymentEnvironment), REF).then(() => "PLANNED", (error: Error) => error.message);

  it("plans a stuck order: a first payment of this system, the plan CREATED, nothing paid, no job open, a check stopped at a mismatch", async () => {
    const world = stuck();
    expect(await planOrderEnd(storesOver(world), REF)).toEqual(planOf(world));
    const customer = stuck({ jobs: { open: 0, deadPaymentChecks: ["PAYMENT_STATUS_UNREADABLE", "PAYMENT_CUSTOMER_MISMATCH"] } });
    expect((await planOrderEnd(storesOver(customer), REF)).stoppedWith).toBe("PAYMENT_CUSTOMER_MISMATCH");
    // The plan reads on the pool: it changes nothing and holds no lock.
    expect(world.executors).toEqual([undefined, undefined, undefined]);
  });

  it("1. the charge: missing, not the plan's first payment, or of another payment system", async () => {
    expect(await refusal(stuck({ charge: null }))).toBe("BILLING_ORDER_END_CHARGE_NOT_FOUND");
    for (const kind of ["RENEWAL", "UPGRADE", "CARD_CHECK"] as const) {
      expect(await refusal(stuck({ charge: initialCharge({ kind }) })), kind).toBe("BILLING_ORDER_END_NOT_FIRST_PAYMENT");
    }
    expect(await refusal(stuck(), "live")).toBe("BILLING_ORDER_END_OTHER_PAYMENT_SYSTEM");
    expect(await refusal(stuck({ charge: initialCharge({ paymentProvider: "xmoney" } as Partial<ChargeRow>) })))
      .toBe("BILLING_ORDER_END_OTHER_PAYMENT_SYSTEM");
  });

  it("2. the plan is no longer CREATED: it started, or something ended it", async () => {
    const activated = event("ACTIVATED", { announced_total_micros: 24_200_000, recurring_net_micros: 20_000_000 }, { periodAnchorAt: AT });
    expect(await refusal(stuck({ events: [CREATED, activated] }))).toBe("BILLING_ORDER_END_NOT_OPEN");
    expect(await refusal(stuck({ events: [CREATED, event("ENDED", { cause: "ABANDONED" })] }))).toBe("BILLING_ORDER_END_NOT_OPEN");
  });

  it("3. a payment was recorded on the charge (it has a SUCCEEDED)", async () => {
    expect(await refusal(stuck({ charge: initialCharge({}, ["REQUESTED", "SUBMITTED", "SUCCEEDED"]) })))
      .toBe("BILLING_ORDER_END_PAYMENT_RECORDED");
  });

  it("4. a job that names the charge is still open, even beside a check that stopped at a mismatch", async () => {
    expect(await refusal(stuck({ jobs: { open: 1, deadPaymentChecks: ["PAYMENT_AMOUNT_MISMATCH"] } })))
      .toBe("BILLING_ORDER_END_CHECK_UNDER_WAY");
  });

  it("5. no payment check of the charge stopped at a mismatch: the order is left to the person and the daily pass", async () => {
    for (const deadPaymentChecks of [[], ["PAYMENT_STATUS_UNREADABLE"], ["OTHER_PAYMENT_SYSTEM"]]) {
      expect(await refusal(stuck({ jobs: { open: 0, deadPaymentChecks } })), deadPaymentChecks.join(",")).toBe("BILLING_ORDER_END_NOT_STUCK");
    }
  });
});

describe("ending the order", () => {
  it("appends one ENDED(ABANDONED) on the billing clock, as the daily pass does, and writes one content-free audit line", async () => {
    const world = stuck();
    const audit = vi.fn();
    await endStuckOrder(storesOver(world, "sandbox", audit), planOf(world));
    expect(world.events.map((written) => written.kind)).toEqual(["CREATED", "ENDED"]);
    expect(world.events[1]).toMatchObject({ data: { cause: "ABANDONED" }, at: new Date("2026-11-28T10:00:00.000Z") });
    expect(Object.keys(world.events[1]!.data)).toEqual(["cause"]);
    expect(foldSubscription(world.events)).toMatchObject({ status: "ENDED", endedCause: "ABANDONED" });
    expect(audit.mock.calls).toEqual([["billing.order.ended_by_owner", { code: "PAYMENT_AMOUNT_MISMATCH" }]]);
    // The fold before the write and every check run again on the transaction's own connection.
    expect(world.executors).toEqual([TRANSACTION, TRANSACTION, TRANSACTION, TRANSACTION]);
  });

  it("writes nothing when a check fails under the lock: a payment check queued since the plan was read", async () => {
    const world = stuck();
    const plan = planOf(world);
    world.jobs = { open: 1, deadPaymentChecks: ["PAYMENT_AMOUNT_MISMATCH"] };
    const audit = vi.fn();
    await expect(endStuckOrder(storesOver(world, "sandbox", audit), plan)).rejects.toThrow("BILLING_ORDER_END_CHECK_UNDER_WAY");
    expect(world.events).toEqual([CREATED]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("refuses NOT_OPEN when the plan changed since it was read, and BUSY when another holder has the lease", async () => {
    const changed = stuck();
    const plan = planOf(changed);
    changed.events.push(event("ENDED", { cause: "ABANDONED" }));
    await expect(endStuckOrder(storesOver(changed), plan)).rejects.toThrow("BILLING_ORDER_END_NOT_OPEN");
    expect(changed.events).toHaveLength(2);
    const busy = stuck({ busy: true });
    await expect(endStuckOrder(storesOver(busy), planOf(busy))).rejects.toThrow("BILLING_ORDER_END_BUSY");
    expect(busy.events).toEqual([CREATED]);
  });
});

describe("what the command prints", () => {
  const plan = planOf(stuck());

  it("says the plan's state, what the check stopped at, that the order is ended, that nothing is charged or refunded, and that a new checkout follows", () => {
    const tail = [
      "You stated that NETOPIA holds no money for this order any more (refunded in NETOPIA's admin, or never taken).",
      "With --confirm the order is ended now, as the site ends an unfinished order 24 hours after it was made (ABANDONED)."
        + " This command charges nothing and refunds nothing.",
      "After that the account can start a new checkout.",
      "Nothing was changed. Run the same command with --confirm to end the order."
    ];
    expect(renderOrderEndPlan(plan, false)).toBe([
      `Charge ${REF}: the first payment of a plan that has not started (state CREATED).`,
      "Its payment check stopped with PAYMENT_AMOUNT_MISMATCH: NETOPIA reported the order paid, but in another amount or"
        + " currency than the order's, so nothing was recorded and no plan was given.",
      ...tail
    ].join("\n") + "\n");
    const confirmed = renderOrderEndPlan({ ...plan, stoppedWith: "PAYMENT_CUSTOMER_MISMATCH" }, true);
    expect(confirmed).toContain("NETOPIA reported the order paid, but for another customer than the order's,");
    expect(confirmed).toContain("\nThe order is ended now, as the site ends an unfinished order 24 hours after it was made (ABANDONED).");
    expect(confirmed).not.toContain("Nothing was changed");
    expect(renderOrderEndResult(plan)).toBe(`Ended. The order of charge ${REF} is closed (ABANDONED); nothing was charged or`
      + " refunded. The account can start a new checkout now.\n");
  });

  it("names no id but the charge reference the owner typed, and no amount", () => {
    for (const text of [renderOrderEndPlan(plan, false), renderOrderEndPlan(plan, true), renderOrderEndResult(plan)]) {
      expect(text).not.toContain(SUBSCRIPTION);
      expect(text).not.toContain(OWNER);
      expect(text).not.toMatch(/[0-9]+\.[0-9]{2}\b|USD|RON|EUR/u);
    }
  });
});

describe("running the command", () => {
  const command = (refuseAt: "plan" | "end" | null = null) => {
    const plan = planOf(stuck());
    const end = vi.fn(async (_: OrderEndPlan) => { if (refuseAt === "end") throw new TypeError("BILLING_ORDER_END_BUSY"); });
    const close = vi.fn(async () => undefined);
    const asked: OrderEndArguments[] = [];
    const open = vi.fn(async () => ({
      plan: async (input: OrderEndArguments) => {
        asked.push(input);
        if (refuseAt === "plan") throw new TypeError("BILLING_ORDER_END_NOT_STUCK");
        return plan;
      },
      end, close
    }));
    return { plan, end, close, open, asked };
  };

  it("without --confirm prints the plan and ends nothing; with it, ends the order and says so; it closes its connection", async () => {
    const dry = command();
    const preview = output();
    expect(await runBillingOrderEndCli(["--charge", REF, STATEMENT], preview.sink, dry.open)).toBe(0);
    expect(dry.end).not.toHaveBeenCalled();
    expect(preview.lines.out).toBe(renderOrderEndPlan(dry.plan, false));
    expect(preview.lines.err).toBe("");
    expect(dry.close).toHaveBeenCalledTimes(1);

    const real = command();
    const confirmed = output();
    expect(await runBillingOrderEndCli(["--charge", REF, STATEMENT, "--confirm"], confirmed.sink, real.open)).toBe(0);
    expect(real.asked).toEqual([{ chargeRef: REF, confirm: true }]);
    expect(real.end).toHaveBeenCalledWith(real.plan);
    expect(confirmed.lines.out).toBe(renderOrderEndPlan(real.plan, true) + renderOrderEndResult(real.plan));
    expect(real.close).toHaveBeenCalledTimes(1);
  });

  it("exits 2 with its usage code and opens nothing; exits 1 with ONE code on a refusal, never an error's text", async () => {
    const unused = command();
    const usage = output();
    expect(await runBillingOrderEndCli(["--charge", REF, "--confirm"], usage.sink, unused.open)).toBe(2);
    expect(usage.lines).toEqual({ out: "", err: "BILLING_ORDER_END_USAGE\n" });
    expect(unused.open).not.toHaveBeenCalled();

    const notStuck = command("plan");
    const refused = output();
    expect(await runBillingOrderEndCli(["--charge", REF, STATEMENT, "--confirm"], refused.sink, notStuck.open)).toBe(1);
    expect(refused.lines).toEqual({ out: "", err: "BILLING_ORDER_END_NOT_STUCK\n" });
    expect(notStuck.close).toHaveBeenCalledTimes(1);

    const busy = command("end");
    const late = output();
    expect(await runBillingOrderEndCli(["--charge", REF, STATEMENT, "--confirm"], late.sink, busy.open)).toBe(1);
    expect(late.lines.err).toBe("BILLING_ORDER_END_BUSY\n");
    expect(late.lines.out).not.toContain("Ended.");

    const crashed = output();
    const open = vi.fn(async () => { throw new Error("connect ECONNREFUSED postgres://api@127.0.0.1"); });
    expect(await runBillingOrderEndCli(["--charge", REF, STATEMENT], crashed.sink, open)).toBe(1);
    expect(crashed.lines).toEqual({ out: "", err: "BILLING_ORDER_END_FAILED\n" });
  });
});

describe("the guides run it as the parser takes it", () => {
  const read = (path: string) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), "utf8");

  it("README §14.8 gives the host form, first without --confirm, then with it", () => {
    const runbook = runbookBillingCommands();
    const preview = `${hostCommand("billing:order-end")} --charge "$CHARGE_REF" ${STATEMENT}`;
    expect(runbook).toContain(preview);
    expect(runbook).toContain(`${preview} --confirm`);
    const ran = runbook.filter((line) => line.includes("billing:order-end"))
      .map((line) => line.slice(line.indexOf("billing:order-end ") + "billing:order-end ".length).replace('"$CHARGE_REF"', REF).split(" "));
    expect(ran.map(parseOrderEndArguments)).toEqual([{ chargeRef: REF, confirm: false }, { chargeRef: REF, confirm: true }]);
  });

  it("MAIN-SITE 3.3's ORDEREND step reads the names file and runs the tool through RUNAPI, first without --confirm", () => {
    const blocks = [...read("deploy/preview-auth-dev/v1/MAIN-SITE.md").matchAll(/```sh\n([\s\S]*?)```/gu)].map((found) => found[1]!.split("\n"));
    const found = blocks.filter((lines) => lines.some((line) => line.startsWith("# ORDEREND: ")));
    expect(found).toHaveLength(1);
    const lines = found[0]!.filter((line) => line !== "");
    expect(lines.slice(0, 2)).toEqual(["set -euo pipefail", ". /root/preview-archive/main-site/names.sh"]);
    expect(lines.slice(-2)).toEqual(["echo ORDEREND_DONE", "exit 0"]);
    const runs = lines.filter((line) => line.startsWith("RUNAPI "));
    expect(runs).toHaveLength(1);
    const call = /^RUNAPI apps\/api\/src\/billing\/order-end-cli\.ts (.*?) \|\| \{ echo "ORDEREND_NOT_DONE: [^"]+"; exit 1; \}$/u.exec(runs[0]!);
    expect(call, runs[0]).not.toBeNull();
    const args = call![1]!.replace(/'<[^>]+>'/u, REF).split(" ");
    expect(parseOrderEndArguments(args)).toEqual({ chargeRef: REF, confirm: false });
    // The owner adds --confirm at the end of the arguments, before the `||`.
    expect(parseOrderEndArguments([...args, "--confirm"])).toEqual({ chargeRef: REF, confirm: true });
    for (const line of lines) {
      for (const match of line.matchAll(/([A-Z][A-Z0-9_]*?)_(?:NOT_)?DONE\b/gu)) expect(match[1], line).toBe("ORDEREND");
    }
  });
});
