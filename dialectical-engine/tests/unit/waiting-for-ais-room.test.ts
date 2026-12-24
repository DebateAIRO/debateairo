/**
 * The room's part of a debate or dig that waits for AIs (apps/api/src/ask-room.ts, migration 0283): when it takes the place in line, how
 * many one person can have, and what a look of the waker writes. A made-up line and ledger; the same on a real database, with the waker and
 * the ask, in tests/integration/waiting-for-ais-0283.test.ts.
 */
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import type { PersonWindow } from "@debateai/budget";
import type { WaitingRun, WaitingRunRef } from "@debateai/db";
import { BILLING_PLANS_DEPLOYMENT_REGISTER_ROW, billingPlansFromValue } from "@debateai/register";
import { AIS_WAIT, AskRoom, AskWaitingLimitError, type AisStanding, type AisWait, type AskRoomLine } from "../../apps/api/src/ask-room.js";
import { TEST_RELEASE_KEY } from "../support/releaseKey.js";

const NOW = new Date("2026-12-01T10:00:20.000Z");
const RECHECK = new Date(NOW.getTime() + AIS_WAIT.recheckMs);
const OWNER = "44444444-4444-4444-8444-444444444444";
const CLASS = Object.freeze({ planTier: "free" as const, compositionBudgetTier: "low" as const, makerCount: 2, depth: 1 });
const question = (waitsForAis?: AisWait) => ({ access: { ownerRef: OWNER, legacyAskerId: null }, settingsClass: CLASS, ...(waitsForAis === undefined ? {} : { waitsForAis }) });
const DAY: PersonWindow = Object.freeze({ scope: "PERSON_DAY", limitMicros: 10_000, periodStart: new Date("2026-12-01T00:00:00.000Z"),
  resetsAt: new Date("2026-12-02T00:00:00.000Z"), finishBasisPoints: 12_100, closeBasisPoints: 9_500 });
const ref = (waitsForAis?: AisWait): WaitingRunRef => ({ runId: randomUUID(), waitingSince: NOW, ...(waitsForAis === undefined ? {} : { waitsForAis }) }) as WaitingRunRef;
const waitingRun = (extra: Partial<WaitingRun> = {}): WaitingRun => Object.freeze({
  runId: randomUUID(), waitingSince: new Date("2026-12-01T09:00:00.000Z"), releaseKey: TEST_RELEASE_KEY, ownerRef: OWNER, legacyAskerId: null, planTier: "free",
  compositionBudgetTier: "low", depth: 1, makerCount: 2, waitsFor: "PERSON", personRecheckAt: RECHECK, reasonAt: NOW, ...extra });

function arrange(input: { spent?: number; daySpent?: number; mine?: readonly WaitingRunRef[]; blocking?: boolean; dig?: boolean; plan?: "FREE"; funding?: "REVOKED" | "HELD"; out?: number; share?: number;
  returned?: "NOT_WAITING"; release?: string; version?: number; older?: boolean } = {}) {
  const written: string[] = [];
  const line: AskRoomLine = {
    siteLineBlocking: async () => input.blocking ?? false, wakeCandidates: async () => [], waitingForOwner: async () => input.mine ?? [],
    waitingForLegacyAsker: async () => [], readWaiting: async () => null, isWaiting: async () => true,
    enterWait: async (_tx, runId) => { written.push(`wait ${runId}`); },
    recordReason: async (_tx, runId, reason) => { written.push(`${reason.waitsFor} ${runId} ${reason.personRecheckAt?.toISOString() ?? "-"}`); },
    markStarted: async (_tx, runId) => { written.push(`started ${runId}`); },
    readWaitingDig: async () => (input.dig === true ? "OPEN" : null),
    recordAisWait: async (_tx, runId, waitsFor) => { written.push(`${waitsFor} ${runId}`); return true; },
    aisCandidates: async () => [],
    ...(input.out === undefined ? {} : { startsOut: async () => input.out! }),
    startReturned: async (_tx, { runId, to }) => { written.push(`again ${runId} ${to === null ? "-" : `${to.releaseKey} ${to.registerVersion}`}`); return input.returned ?? "STARTED"; },
    startInRelease: async (_tx, { runId }) => { written.push(`moved ${runId}`); return "STARTED"; }
  };
  const client = { query: vi.fn(async () => ({ rows: [], rowCount: 0 })), release: vi.fn() };
  const room = new AskRoom({
    lockPool: { connect: vi.fn(async () => client) } as unknown as Pool, line,
    spend: { readDaySpentMicros: async () => input.daySpent ?? 0, readSiteCountedHoldsMicros: async () => 0, readOwnerSpentMicros: async () => input.spent ?? 0,
      readOwnerCountedHoldsMicros: async () => 0, openHold: async (_tx, hold) => { written.push(`hold ${hold.runId}`); } },
    estimator: { estimateMicros: async () => 1_000 }, personAllowance: { read: async () => [DAY] },
    ...(input.plan === undefined && input.funding === undefined ? { entitlements: null } : {
      billingPlans: billingPlansFromValue(BILLING_PLANS_DEPLOYMENT_REGISTER_ROW.value, BILLING_PLANS_DEPLOYMENT_REGISTER_ROW.sourceRef),
      entitlements: { current: async () => ({ planId: "FREE" as const, eventId: randomUUID() }), recordRunChargeScope: async () => undefined,
        ...(input.funding === undefined ? {} : { readRunFundingBasis: async () => ({ kind: "INTERNAL" }) as never }) } }),
    // The person has as many debates running as one person may have at once.
    ...(input.share === undefined ? {} : { gate: { releaseKey: TEST_RELEASE_KEY, siteConcurrentDebates: 100, ownReleaseIsCurrent: async () => true,
      activeDebates: async () => 0, ownerConcurrentDebates: input.share, ownerActiveDebates: async () => input.share! } }),
    ...(input.release === undefined ? {} : { gate: { releaseKey: input.release, siteConcurrentDebates: 100, activeDebates: async () => 0,
      ownReleaseIsCurrent: async (_tx: unknown, version?: number) => input.older !== true || version === undefined || version === input.version,
      ...(input.version === undefined ? {} : { activeSettingsVersion: async () => input.version! }) } }),
    ...(input.funding === undefined ? {} : { funding: { assertProviderFundingAdmission: async () => { throw new Error("test: not admitted"); },
      readRunFundingState: async () => input.funding } as never }), dailyCeilingMicros: 100_000, closeBasisPoints: 9_500,
    waitingLinePerPerson: 1, clock: () => NOW
  });
  const ask = (waitsForAis?: AisWait) => room.decide(question(waitsForAis), async (decided) => {
    if (decided.admission.kind === "WAIT") await room.enterWait(decided.tx, "new", decided.now);
    return { kind: decided.admission.kind, waitsForAis: decided.waitsForAis };
  });
  const look = async (run: WaitingRun, ais?: AisStanding) => (await room.startWaiting(run, async () => "job", undefined, ais)).kind;
  return { room, written, ask, look };
}

describe("a question whose AIs cannot be reached", () => {
  it("takes a place in line that names its own person's next look, never the site, and is marked", async () => {
    // A day: a release from before this, after an undone upload, neither asks the AIs for it nor holds others back for it until then.
    expect(AIS_WAIT.recheckMs).toBe(86_400_000);
    for (const waitsForAis of ["BUSY", "ONE_COMPANY"] as const) {
      const { ask, written } = arrange();
      expect(await ask(waitsForAis)).toEqual({ kind: "WAIT", waitsForAis });
      expect(written).toEqual(["wait new", `PERSON new ${RECHECK.toISOString()}`, `${waitsForAis} new`]);
    }
  });

  it("waits for the full window or the full day first, as any question does, unmarked", async () => {
    for (const full of [{ spent: 20_000 }, { daySpent: 100_000 }]) {
      const { ask, written } = arrange(full);
      expect(await ask("BUSY")).toEqual({ kind: "WAIT", waitsForAis: undefined });
      expect(written.filter((entry) => entry.startsWith("BUSY"))).toEqual([]);
    }
  });

  it("waits beside the person's others up to five, whatever those wait for; the sixth is refused and nothing is written", async () => {
    const four = [ref(), ref("BUSY"), ref("BUSY"), ref("ONE_COMPANY")];
    expect(await arrange({ mine: four }).ask("BUSY")).toMatchObject({ waitsForAis: "BUSY" });
    const { ask, written } = arrange({ mine: [...four, ref("BUSY")] });
    expect(AIS_WAIT.perPerson).toBe(5);
    await expect(ask("BUSY")).rejects.toBeInstanceOf(AskWaitingLimitError);
    await expect(ask("BUSY")).rejects.toMatchObject({ code: "ASK_WAITING_LIMIT" });
    expect(written).toEqual([]);
  });

  it("does not count as the person's one question that waits for quota", async () => {
    const marked = arrange({ spent: 20_000, mine: [ref("BUSY")] });
    expect(await marked.ask()).toMatchObject({ kind: "WAIT" });
    await expect(arrange({ spent: 20_000, mine: [ref()] }).ask()).rejects.toMatchObject({ code: "ASK_ALREADY_WAITING" });
  });
});

describe("the waker's look at a waiting run", () => {
  it("starts it when its AIs can be reached, or when nobody looked", async () => {
    for (const ais of ["READY", undefined] as const) {
      const { look, written } = arrange();
      const run = waitingRun({ waitsForAis: "BUSY" });
      expect(await look(run, ais)).toBe("STARTED");
      expect(written).toContain(`hold ${run.runId}`);
    }
  });

  it("asks for the AIs only where everything else would start it, and writes nothing until it knows", async () => {
    const { look, written } = arrange();
    expect(await look(waitingRun(), "NOT_LOOKED")).toBe("LOOK_AT_AIS");
    expect(written).toEqual([]);
    const full = arrange({ spent: 20_000 });
    expect(await full.look(waitingRun(), "NOT_LOOKED")).toBe("PERSON_FULL");
  });

  it("the AIs away: it waits for them, whatever it waited for before, and no hold is taken", async () => {
    for (const run of [waitingRun({ waitsFor: "SITE", personRecheckAt: null }), waitingRun({ waitsForAis: "ONE_COMPANY" })]) {
      const { look, written } = arrange();
      expect(await look(run, "BUSY")).toBe("WAITS_FOR_AIS");
      expect(written).toEqual([`PERSON ${run.runId} ${RECHECK.toISOString()}`, `${run.waitsForAis ?? "BUSY"} ${run.runId}`]);
    }
  });

  it("a start that is only a try goes alone: while another run from the line has asked no AI yet, it waits", async () => {
    for (const [out, ais, kind] of [[0, "TRY", "STARTED"], [undefined, "TRY", "STARTED"], [1, "TRY", "WAITS_FOR_AIS"], [1, "READY", "STARTED"]] as const) {
      const { look, written } = arrange(out === undefined ? {} : { out });
      const run = waitingRun({ waitsForAis: "ONE_COMPANY" });
      expect(await look(run, ais), `${out} ${ais}`).toBe(kind);
      expect(written.some((entry) => entry.startsWith("hold"))).toBe(kind === "STARTED");
      if (kind === "WAITS_FOR_AIS") expect(written).toEqual([`PERSON ${run.runId} ${RECHECK.toISOString()}`, `ONE_COMPANY ${run.runId}`]);
    }
  });

  it("a person with as many debates running as they may have: their others wait for that, but one that waits for AIs keeps its own reason", async () => {
    const [plain, forAis] = [ref(), ref("BUSY")];
    const { look, written } = arrange({ share: 1, mine: [plain, forAis] });
    expect(await look(waitingRun(), "READY")).toBe("PERSON_FULL");
    expect(written.some((entry) => entry.startsWith(`PERSON ${plain.runId}`))).toBe(true);
    expect(written.some((entry) => entry.includes(forAis.runId))).toBe(false);
  });

  it("the month or the day filled meanwhile: it waits for that, and for AIs no more", async () => {
    for (const [full, kind] of [[{ spent: 20_000 }, "PERSON_FULL"], [{ daySpent: 100_000 }, "SITE_FULL"]] as const) {
      const { look, written } = arrange(full);
      const run = waitingRun({ waitsForAis: "BUSY" });
      expect(await look(run, "BUSY")).toBe(kind);
      expect(written).toContain(`REACHED ${run.runId}`);
      const plain = arrange(full);
      await plain.look(waitingRun(), "BUSY");
      expect(plain.written.some((entry) => entry.startsWith("REACHED"))).toBe(false);
    }
  });

  it("the plan dropped to Free, or the team's funding ended: closed with that reason while the AIs are still away", async () => {
    for (const [change, kind] of [[{ plan: "FREE" }, "PLAN_CHANGED"], [{ funding: "REVOKED" }, "FUNDING_FAILED"]] as const) {
      const { look, written } = arrange(change);
      expect(await look(waitingRun({ planTier: "premium", waitsForAis: "BUSY" }), "BUSY")).toBe(kind);
      expect(written).toEqual([]);
    }
    const { look, written } = arrange({ funding: "HELD" });
    const held = waitingRun({ waitsForAis: "BUSY" });
    expect(await look(held, "BUSY")).toBe("ACCOUNT_HELD");
    expect(written.at(-1)).toBe(`REACHED ${held.runId}`);
  });

  it("this release has its AIs no more: a dig is closed, never started on others", async () => {
    const { look, written } = arrange({ dig: true });
    expect(await look(waitingRun({ waitsForAis: "BUSY" }), "GONE")).toBe("ASK_AGAIN");
    expect(written.some((entry) => /^(hold|started)/u.test(entry))).toBe(false);
  });
});

describe("a run that is back in line after its first start", () => {
  const back = (extra: Partial<WaitingRun> = {}) => waitingRun({ waitsForAis: "BUSY", backInLine: true, ...extra });

  it("starts again as itself: no second hold, no second start", async () => {
    const { look, written } = arrange();
    const run = back();
    expect(await look(run, "READY")).toBe("STARTED");
    expect(written.filter((entry) => !entry.startsWith("REACHED"))).toEqual([`again ${run.runId} -`]);
  });

  it("whose place is gone meanwhile is left alone", async () => {
    const { room } = arrange({ returned: "NOT_WAITING" });
    const enqueue = vi.fn(async () => "job");
    expect((await room.startWaiting(back(), enqueue, undefined, "READY")).kind).toBe("GONE");
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("waits on while its AIs are away, and for the month when that filled", async () => {
    const { look, written } = arrange();
    expect(await look(back(), "BUSY")).toBe("WAITS_FOR_AIS");
    expect(written.some((entry) => /^(hold|again)/u.test(entry))).toBe(false);
    expect(await arrange({ spent: 20_000 }).look(back(), "READY")).toBe("PERSON_FULL");
  });

  it("is never admitted again as a new debate: this release has its AIs no more, so it is closed", async () => {
    const { look, written } = arrange();
    expect(await look(back(), "GONE")).toBe("ASK_AGAIN");
    expect(written.some((entry) => /^(hold|again|started)/u.test(entry))).toBe(false);
  });

  it("admitted by an earlier release: it is moved to this one as the same run, and holds no second time", async () => {
    const release = ["r2", "aaaaaaaaaaaa"].join("-");
    const { room, written } = arrange({ release, version: 9 });
    const run = back();
    const first = await room.startWaiting(run, async () => "job", undefined, "READY");
    expect(first).toMatchObject({ kind: "NEEDS_READMISSION", sameRun: true });
    if (first.kind !== "NEEDS_READMISSION") throw new Error("test: not asked for a plan");
    const again = await room.startWaiting(run, async () => "job", { registerVersion: 9, plan: { kind: "HAND_OVER", planId: first.planId },
      createRun: async () => { throw new Error("test: a new run"); } }, "READY");
    expect(again).toMatchObject({ kind: "STARTED", runId: run.runId });
    expect(written.filter((entry) => !entry.startsWith("REACHED"))).toEqual([`again ${run.runId} ${release} 9`]);
  });

  it("on settings this release passes but no longer makes active, it starts where it stands; on those it no longer passes, it is closed", async () => {
    for (const [older, kind] of [[false, "STARTED"], [true, "ASK_AGAIN"]] as const) {
      const { look } = arrange({ release: TEST_RELEASE_KEY, version: 9, older });
      expect(await look(back({ registerVersion: 8 }), "READY")).toBe(kind);
    }
  });
});
