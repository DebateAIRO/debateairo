// A run admitted with no structure repair (its receipt carries `NO_STRUCTURE_REPAIR_RECEIPT_MEMBER`) never asks the repair
// model for a copy, for its whole life: the route asks the run's stored receipt before every repair call, whatever the repair
// gate says by then, and a run whose receipt has no such member keeps the route as it was. The original AI's own follow-up
// (B) answers instead, as after any failed copy.
import { describe, expect, it } from "vitest";
import { withStructureRepair, type ProviderCallRequest } from "@debateai/providers";
import {
  STRUCTURE_REPAIR_OFF_FOR_RUN, runReceiptRefusesStructureRepair, runStructureRepairChoice
} from "../../apps/runner/src/structure-repair-choice.js";
import { HAIKU_REF, previewGlmHarness, scriptedRepairGateway } from "../support/lg-a-harness.js";
import { PATCH_REPLY, WRAPPED_QUALITY, panelRequest, scoreRequest } from "../support/structure-salvage-shapes.js";

const ROUTE_BOUND = { tokenCeiling: 32768, deadlineMs: 1_260_000 };
const RUN = "0f6c3a52-9d1e-4b7a-8c33-5a1f2e9b7d40";
const panel = (runId: string | null = RUN): ProviderCallRequest => ({ ...panelRequest(scoreRequest()), runId }) as ProviderCallRequest;

/** GLM's broken reply then its follow-up B; the repair model's gateway records every request that reaches it. */
function scene(refuses: boolean) {
  const glm = previewGlmHarness([{ content: WRAPPED_QUALITY }, { content: PATCH_REPLY }]);
  // The repair model would fail if asked, so a request that reaches it is seen and B still answers.
  const haiku = scriptedRepairGateway(new Error("socket hang up"));
  const asked: (string | null)[] = [];
  const route = runStructureRepairChoice({ providerRef: HAIKU_REF, gateway: haiku.gateway, bound: ROUTE_BOUND },
    async (runId) => { asked.push(runId); return refuses; });
  return { glm, haiku, asked, member: withStructureRepair(glm.gateway, route) };
}

describe("the route asks the run's receipt before every repair call", () => {
  it("a run admitted with no structure repair: the repair model is never asked, and the original AI's follow-up answers", async () => {
    const { glm, haiku, asked, member } = scene(true);
    const result = await member.call(panel());
    expect(haiku.requests).toEqual([]);
    expect(asked).toEqual([RUN]);
    expect(result).toMatchObject({ repairForm: "PATCH", ledgerEntryRef: glm.ledger[1]!.attemptId });
  });

  it("any other run: the repair model is asked, as before", async () => {
    const { haiku, member } = scene(false);
    const result = await member.call(panel());
    expect(haiku.requests).toHaveLength(1);
    expect(result).toMatchObject({ repairForm: "PATCH" });
  });

  it("a call of no run keeps the repair without asking; no route stays no route", async () => {
    const { haiku, asked, member } = scene(true);
    await member.call(panel(null));
    expect(asked).toEqual([]);
    expect(haiku.requests).toHaveLength(1);
    expect(runStructureRepairChoice(null, async () => true)).toBeNull();
  });

  it("the refusal is the run's own code and is never sent", async () => {
    const haiku = scriptedRepairGateway(new Error("never"));
    const route = runStructureRepairChoice({ providerRef: HAIKU_REF, gateway: haiku.gateway, bound: ROUTE_BOUND }, async () => true)!;
    await expect(route.gateway.call(panel())).rejects.toMatchObject({ code: STRUCTURE_REPAIR_OFF_FOR_RUN });
    expect(haiku.requests).toEqual([]);
  });
});

describe("the run's answer is its stored receipt, read by run id and kept", () => {
  /** A pool whose answer for the receipt query is scripted; every query is recorded. */
  function pool(answer: () => Promise<readonly { refuses: boolean | null }[]>) {
    const queries: unknown[][] = [];
    return { queries, pool: { query: async (_sql: string, values: unknown[]) => { queries.push(values); return { rows: await answer() }; } } as never };
  }

  it("a receipt with the member: true, read once and kept; a later pass in another process reads the same record again", async () => {
    const first = pool(async () => [{ refuses: true }]);
    const read = runReceiptRefusesStructureRepair(first.pool);
    expect(await read(RUN)).toBe(true);
    expect(await read(RUN)).toBe(true);
    expect(first.queries).toEqual([[RUN, "no_structure_repair"]]);
    // A resumed run: a new process starts with nothing kept and reads the stored receipt, which never changes.
    const resumed = pool(async () => [{ refuses: true }]);
    expect(await runReceiptRefusesStructureRepair(resumed.pool)(RUN)).toBe(true);
    expect(resumed.queries).toHaveLength(1);
  });

  it("a receipt without it: false; no run row or an id that is no run's: false, the second never queried", async () => {
    expect(await runReceiptRefusesStructureRepair(pool(async () => [{ refuses: false }]).pool)(RUN)).toBe(false);
    expect(await runReceiptRefusesStructureRepair(pool(async () => [{ refuses: null }]).pool)(RUN)).toBe(false);
    const none = pool(async () => []);
    const read = runReceiptRefusesStructureRepair(none.pool);
    expect(await read(RUN)).toBe(false);
    expect(await read(RUN)).toBe(false);
    expect(none.queries).toHaveLength(2);
    const unread = pool(async () => [{ refuses: true }]);
    expect(await runReceiptRefusesStructureRepair(unread.pool)("run:lg-a")).toBe(false);
    expect(unread.queries).toEqual([]);
  });

  it("a read that fails gives no repair for that call only, never kept", async () => {
    let fail = true;
    const flaky = pool(async () => { if (fail) throw new Error("connection reset"); return [{ refuses: false }]; });
    const read = runReceiptRefusesStructureRepair(flaky.pool);
    expect(await read(RUN)).toBe(true);
    fail = false;
    expect(await read(RUN)).toBe(false);
    expect(flaky.queries).toHaveLength(2);
  });
});
