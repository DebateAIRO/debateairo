/**
 * One honest figure for what a debate takes, as the pages say it (apps/ui/lib/v4/money.ts): before Start, a measured figure keeps today's
 * sentence and a first estimate says its range (a debate's, a dig's with the report's line, a public dig's without it); while it runs,
 * the live line beside the figure stored at Start; after, what its own work used beside it and what the report added. The ask hands its
 * stored figure to the map page (apps/ui/lib/askApi.ts). Shares only, never an amount. Every figure is made up.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { ContractClient, RunQuotaExpected, TypicalShare } from "@debateai/contract";
import { createDebate } from "../../apps/ui/lib/api.js";
import { liveShareLine, readBorrowed, readRunShare, runShareLines, typicalShareLine, type MoneyLine } from "../../apps/ui/lib/v4/money.js";
import { quotaChanged } from "../../apps/ui/lib/v4/quotaPulse.js";
import { sharedUsageRead } from "../../apps/ui/lib/v4/usageRead.js";

const english = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/v4.json"), "utf8")) as Record<string, string>;
const say = (line: MoneyLine | null | undefined): string | null => line === null || line === undefined ? null
  : english[line.key]!.replace(/\{(\w+)\}/gu, (_whole, name: string) => String(line.values[name]));
const sayAll = (lines: readonly MoneyLine[]): string => lines.map((line) => say(line)).join(" ");

const MEASURED: RunQuotaExpected = { basis: "MEASURED", month_permille: 30, month_low_permille: 24, month_high_permille: 40 };
const FIRST: RunQuotaExpected = { basis: "FIRST", month_permille: 30, month_low_permille: 20, month_high_permille: 45 };

describe("before Start", () => {
  const first: TypicalShare = { month_permille: 12, month_low_permille: 8, month_high_permille: 24, day_permille: 108, day_high_permille: 216,
    day_low_permille: 72, basis: "FIRST" };

  it("a first estimate says the month's range, a debate's, a dig's with the report's line, and a public dig's without it", () => {
    expect(say(typicalShareLine(first, "debate", "en")))
      .toBe("This debate will use between 0.8% and 2.4% of your month. It is a first estimate for this kind of debate.");
    expect(say(typicalShareLine(first, "dig", "en")))
      .toBe("This dig will use between 0.8% and 2.4% of your month. It is a first estimate for this kind of dig. You can still finish your report.");
    expect(say(typicalShareLine(first, "publicDig", "en")))
      .toBe("This dig will use between 0.8% and 2.4% of your month. It is a first estimate for this kind of dig.");
    expect(typicalShareLine(first, "debate", "ro")?.values).toEqual({ low: "0,8", high: "2,4" });
    // Its low member missing (an older server): the range starts at the typical figure.
    expect(say(typicalShareLine({ month_permille: 12, month_high_permille: 120, basis: "FIRST" }, "debate", "en")))
      .toBe("This debate will use between 1.2% and 12% of your month. It is a first estimate for this kind of debate.");
    expect(typicalShareLine({ month_permille: 0, month_high_permille: 0, basis: "FIRST" }, "debate", "en")).toBeNull();
  });

  it("a measured figure, or a server that names no basis, keeps today's sentence; a public dig's as a new question's", () => {
    const measured: TypicalShare = { month_permille: 12, month_low_permille: 10, month_high_permille: 15, basis: "MEASURED" };
    expect(say(typicalShareLine(measured, "debate", "en"))).toBe("Usually about 1.2% of this month, rarely more than 1.5%.");
    expect(say(typicalShareLine(measured, "dig", "en"))).toBe("Usually about 1.2% of this month, rarely more than 1.5%. You can still finish your report.");
    expect(say(typicalShareLine(measured, "publicDig", "en"))).toBe("Usually about 1.2% of this month, rarely more than 1.5%.");
    expect(say(typicalShareLine({ month_permille: 12, month_high_permille: 15 }, "debate", "en"))).toBe("Usually about 1.2% of this month, rarely more than 1.5%.");
    expect(typicalShareLine(null, "debate", "en")).toBeNull();
  });
});

describe("while it runs", () => {
  it("below, at and past the expected figure, a first estimate's range, a dig's own words, and a use under 0.1%", () => {
    expect(say(liveShareLine(120, MEASURED, false, "en")?.line)).toBe("Used so far: 1.2% of your month, of about 3.0% expected.");
    expect(liveShareLine(120, MEASURED, false, "en")).toMatchObject({ fill: 0.3, over: false });
    expect(say(liveShareLine(400, MEASURED, false, "en")?.line)).toBe("Used so far: 4.0% of your month, of about 3.0% expected.");
    expect(liveShareLine(400, MEASURED, false, "en")).toMatchObject({ fill: 1, over: false });
    // 401 basis points print 4.0, the high figure itself: not past it; 405 print 4.1.
    expect(liveShareLine(401, MEASURED, false, "en")).toMatchObject({ over: false });
    expect(say(liveShareLine(405, MEASURED, false, "en")?.line))
      .toBe("Used so far: 4.1% of your month. This debate is taking more than the about 3.0% we expected.");
    expect(say(liveShareLine(510, MEASURED, true, "en")?.line))
      .toBe("Used so far: 5.1% of your month. This dig is taking more than the about 3.0% we expected.");
    expect(say(liveShareLine(120, FIRST, false, "en")?.line)).toBe("Used so far: 1.2% of your month, of between 2.0% and 4.5% expected.");
    expect(say(liveShareLine(510, FIRST, false, "en")?.line))
      .toBe("Used so far: 5.1% of your month. This debate is taking more than the 2.0% to 4.5% we expected.");
    expect(say(liveShareLine(510, FIRST, true, "en")?.line))
      .toBe("Used so far: 5.1% of your month. This dig is taking more than the 2.0% to 4.5% we expected.");
    expect(say(liveShareLine(0, MEASURED, false, "en")?.line)).toBe("Used so far: less than 0.1% of your month, of about 3.0% expected.");
    expect(say(liveShareLine(9, FIRST, false, "en")?.line)).toBe("Used so far: less than 0.1% of your month, of between 2.0% and 4.5% expected.");
    expect(liveShareLine(1_320, { ...MEASURED, month_permille: 120, month_high_permille: 150 }, false, "ro")?.line.values)
      .toEqual({ used: "13,2", expected: "12" });
  });

  it("is past the expected figure only as both numbers are printed: never 3.0% more than 3.0%, nor 12.0% more than 12%", () => {
    // Under 10% the high figure prints in tenths: 302 basis points print 3.0, not past 3.0; 305 print 3.1, past it.
    const tight: RunQuotaExpected = { basis: "FIRST", month_permille: 30, month_low_permille: 20, month_high_permille: 30 };
    expect(say(liveShareLine(302, tight, false, "en")?.line)).toBe("Used so far: 3.0% of your month, of between 2.0% and 3.0% expected.");
    expect(liveShareLine(302, tight, false, "en")?.over).toBe(false);
    expect(say(liveShareLine(305, tight, false, "en")?.line))
      .toBe("Used so far: 3.1% of your month. This debate is taking more than the 2.0% to 3.0% we expected.");
    // From 10% the high figure prints whole: 12.0% is not past 12%, 12.1% is.
    const wide: RunQuotaExpected = { basis: "MEASURED", month_permille: 100, month_low_permille: 80, month_high_permille: 120 };
    expect(say(liveShareLine(1_204, wide, false, "en")?.line)).toBe("Used so far: 12.0% of your month, of about 10% expected.");
    expect(say(liveShareLine(1_205, wide, false, "en")?.line))
      .toBe("Used so far: 12.1% of your month. This debate is taking more than the about 10% we expected.");
    // A high figure that prints as 12 (12.4%): a use printed 12.4 is past what the line says was expected, as it reads.
    const rounded: RunQuotaExpected = { basis: "FIRST", month_permille: 100, month_low_permille: 80, month_high_permille: 124 };
    expect(liveShareLine(1_204, rounded, false, "en")?.over).toBe(false);
    expect(say(liveShareLine(1_238, rounded, false, "en")?.line))
      .toBe("Used so far: 12.4% of your month. This debate is taking more than the 8.0% to 12% we expected.");
  });

  it("says nothing without both figures, or for an expected figure of nothing", () => {
    expect(liveShareLine(null, MEASURED, false, "en")).toBeNull();
    expect(liveShareLine(120, null, false, "en")).toBeNull();
    expect(liveShareLine(120, undefined, false, "en")).toBeNull();
    expect(liveShareLine(1.5, MEASURED, false, "en")).toBeNull();
    expect(liveShareLine(120, { ...MEASURED, month_low_permille: 0, month_permille: 0 }, false, "en")).toBeNull();
  });
});

describe("after", () => {
  it("its own work beside what was expected, and the report's part, so the figures add up to the whole", () => {
    expect(sayAll(runShareLines({ basisPoints: 400, ownWorkBasisPoints: 290, expected: MEASURED }, false, "en")))
      .toBe("This debate used 2.9% of your month's quota. We expected about 3.0%. The report used a further 1.1%.");
    expect(sayAll(runShareLines({ basisPoints: 290, ownWorkBasisPoints: 290, expected: FIRST }, false, "en")))
      .toBe("This debate used 2.9% of your month's quota. We expected between 2.0% and 4.5%.");
    expect(sayAll(runShareLines({ basisPoints: 296, ownWorkBasisPoints: 290, expected: MEASURED }, false, "en")))
      .toBe("This debate used 2.9% of your month's quota. We expected about 3.0%. The report added less than 0.1%.");
    expect(sayAll(runShareLines({ basisPoints: 5, ownWorkBasisPoints: 5, expected: MEASURED }, false, "en")))
      .toBe("This debate used less than 0.1% of your month's quota. We expected about 3.0%.");
    // A dig carries no report: its line never speaks of one.
    expect(sayAll(runShareLines({ basisPoints: 140, ownWorkBasisPoints: 110, expected: FIRST }, true, "en")))
      .toBe("This dig used 1.1% of your month's quota. We expected between 2.0% and 4.5%.");
  });

  it("without the stored figure, today's one line of the whole; nothing without a share", () => {
    expect(sayAll(runShareLines({ basisPoints: 320, ownWorkBasisPoints: null, expected: null }, false, "en"))).toBe("This debate used 3.2% of your month's quota.");
    expect(sayAll(runShareLines({ basisPoints: 320, ownWorkBasisPoints: null, expected: MEASURED }, false, "en"))).toBe("This debate used 3.2% of your month's quota.");
    expect(runShareLines({ basisPoints: null, ownWorkBasisPoints: null, expected: null }, false, "en")).toEqual([]);
    expect(runShareLines(null, false, "en")).toEqual([]);
  });

  it("the run read gives the whole, its own work's and the stored figure; a read that fails gives nothing", async () => {
    const read = await readRunShare("run:after", { readRun: async () => ({ run_ref: "run:after", question_line: "Q?", state: "SETTLED",
      terminal_reason: null, hold_until: null, quota_share_basis_points: 400, quota_own_work_basis_points: 290, quota_expected: MEASURED }) } as never);
    expect(read).toEqual({ basisPoints: 400, ownWorkBasisPoints: 290, expected: MEASURED, final: true });
    expect(await readRunShare("run:after", { readRun: async () => { throw new Error("down"); } } as never))
      .toEqual({ basisPoints: null, ownWorkBasisPoints: null, expected: null, final: false });
  });
});

describe("the usage readers share one read per quota moment", () => {
  it("the circle's read and the borrow notices' read at the same moment are one read; a later moment, or a read after it ended, is another", async () => {
    const usage = { plan_id: "PLUS", windows: [], borrowed: [{ scope: "PERSON_DAY", run_ref: "run-a", percent: 4, next_window_starts_at: "2026-12-10T00:00:00.000Z" }] };
    const client = { getBillingUsage: vi.fn(async () => usage) } as unknown as ContractClient;
    // Both readers ask at the same moment, as both do after quotaChanged() and when the tab is shown again.
    const [circle, borrowed] = await Promise.all([sharedUsageRead(client), readBorrowed(client)]);
    expect(client.getBillingUsage).toHaveBeenCalledTimes(1);
    expect(circle).toBe(usage);
    expect(borrowed).toEqual(usage.borrowed);
    // The read ended: a reader asking now reads again.
    await sharedUsageRead(client);
    expect(client.getBillingUsage).toHaveBeenCalledTimes(2);
    // A quota moment while a read is out: a reader after it gets a read of its own, never the older answer.
    const out = sharedUsageRead(client);
    quotaChanged();
    const after = sharedUsageRead(client);
    expect(after).not.toBe(out);
    await Promise.all([out, after]);
    expect(client.getBillingUsage).toHaveBeenCalledTimes(4);
  });

  it("a failed read is every asker's at that moment: the circle keeps what it showed, the notices say none", async () => {
    const client = { getBillingUsage: vi.fn(async () => { throw new Error("down"); }) } as unknown as ContractClient;
    const circle = sharedUsageRead(client).then(() => "read", () => "failed");
    const borrowed = readBorrowed(client);
    expect(await circle).toBe("failed");
    expect(await borrowed).toEqual([]);
    expect(client.getBillingUsage).toHaveBeenCalledTimes(1);
  });
});

describe("the ask hands its stored figure to the map page", () => {
  const config = { risk_tier: "standard", plan_tier: "premium", tier_source: "ASKER", tier_provenance_ref: "wire", composition_budget_tier: "low",
    as_of: "2026-12-09T10:00:00.000Z", depth: 1, decision_scope: "expected figure wire" } as never;

  it("the accepted ask's quota_expected comes back with the run's id; none when the ask carries none", async () => {
    const shown = vi.fn(async () => ({ run_ref: "run:wire", status: "QUEUED", quota_expected: FIRST }));
    expect(await createDebate("Should the town open its pool in winter?", config, "test-token", { submitAsk: shown } as unknown as ContractClient))
      .toEqual({ id: "run:wire", quota_expected: FIRST });
    const none = vi.fn(async () => ({ run_ref: "run:wire", status: "QUEUED" }));
    expect(await createDebate("Should the town open its pool in winter?", config, "test-token", { submitAsk: none } as unknown as ContractClient))
      .toEqual({ id: "run:wire" });
  });
});
