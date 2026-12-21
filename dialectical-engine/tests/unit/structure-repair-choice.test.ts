// A run admitted with no structure repair (its receipt carries `NO_STRUCTURE_REPAIR_RECEIPT_MEMBER`) never asks the repair
// model for a copy, for its whole life: the route asks the run's stored receipt before every copy call, whatever the repair
// gate says by then, and a run whose receipt has no such member keeps the route as it was. The same AI is still asked again
// first, as for every run; where the copy would follow, the call ends exactly as when the copy is unavailable: an unusable
// reply with the original AI's facts, so the caller's backups take over.
import { describe, expect, it } from "vitest";
import {
  PreviewGateUnavailable, ProviderCallFailedError, ProviderContentUnacceptedError, withStructureRepair, type ProviderCallRequest,
  type ProviderGateway
} from "@debateai/providers";
import { storyBackupSignalOf } from "@debateai/story";
import { seatFailureCause } from "../../apps/runner/src/run-seats.js";
import {
  STRUCTURE_REPAIR_OFF_FOR_RUN, runReceiptRefusesStructureRepair, runStructureRepairChoice
} from "../../apps/runner/src/structure-repair-choice.js";
import { HAIKU_REF, previewGlmHarness, scriptedRepairGateway, type HarnessStep } from "../support/lg-a-harness.js";
import { PATCH_REPLY, SCORE_BROKEN, WRAPPED_QUALITY, panelRequest, scoreRequest } from "../support/structure-salvage-shapes.js";

const ROUTE_BOUND = { tokenCeiling: 32768, deadlineMs: 1_260_000 };
const RUN = "0f6c3a52-9d1e-4b7a-8c33-5a1f2e9b7d40";
/** A judge call (code's salvage, the same AI's short follow-up, its full re-ask), on a run. */
const panel = (runId: string | null = RUN): ProviderCallRequest => ({ ...panelRequest(scoreRequest()), runId }) as ProviderCallRequest;
/** A step that may send twice and is no judge call: the map. */
const map = (): ProviderCallRequest => scoreRequest({ callSiteKey: "MAP:angles", runId: RUN });
/** The panel's three replies, each still broken in form, so the call reaches the copy. */
const STILL_WRAPPED = "{\"evidence.quality\": {\"value\": 0.5}}";
const ALL_BROKEN: readonly HarnessStep[] = [{ content: WRAPPED_QUALITY }, { content: STILL_WRAPPED }, { content: WRAPPED_QUALITY }];

/** GLM scripted, and a repair model that records every request reaching it (it fails if asked, as an unavailable copy). */
function scene(refuses: boolean, script: readonly HarnessStep[], haikuCause: unknown = new Error("socket hang up")) {
  const glm = previewGlmHarness([...script]);
  const haiku = scriptedRepairGateway(new ProviderCallFailedError(haikuCause, 1, "FAILED", "ledger:haiku"));
  const asked: (string | null)[] = [];
  const route = runStructureRepairChoice({ providerRef: HAIKU_REF, gateway: haiku.gateway, bound: ROUTE_BOUND },
    async (runId) => { asked.push(runId); return refuses; });
  const member: ProviderGateway = withStructureRepair(glm.gateway, route);
  return { glm, haiku, asked, member };
}
const failure = (promise: Promise<unknown>) => promise.then(() => { throw new Error("the call was answered"); }, (caught: unknown) => caught);

describe("the route asks the run's receipt before every copy call", () => {
  it("no structure repair, every reply broken in form: the same AI asked again first, no copy sent, the call ends unusable", async () => {
    const { glm, haiku, asked, member } = scene(true, ALL_BROKEN);
    const error = await failure(member.call(panel()));
    // The same AI's three sends, as for every run; then no copy, and nothing written for one.
    expect(glm.executions).toHaveLength(3);
    expect(haiku.requests).toEqual([]);
    expect(asked).toEqual([RUN]);
    expect(error).toBeInstanceOf(ProviderContentUnacceptedError);
    expect(error).toMatchObject({ attempts: 3, lastRawArtifactRef: glm.artifacts[2]!.artifactId, lastLedgerEntryRef: glm.ledger[2]!.attemptId,
      followUpFailure: null });
    // An unusable reply: the caller's backups are asked; no seat switch, since nothing failed at the vendor.
    expect(seatFailureCause(error)).toBeNull();
    expect(storyBackupSignalOf(error)).toBe("UNUSABLE");
  });

  it("the same end as a run whose copy is unavailable (its gate halted), field for field", async () => {
    const off = scene(true, ALL_BROKEN);
    const unavailable = scene(false, ALL_BROKEN, new PreviewGateUnavailable());
    const offError = await failure(off.member.call(panel())) as ProviderContentUnacceptedError;
    const unavailableError = await failure(unavailable.member.call(panel())) as ProviderContentUnacceptedError;
    expect(unavailable.haiku.requests).toHaveLength(1);
    const shape = (error: ProviderContentUnacceptedError, harness: typeof off.glm) => ({
      name: error.name, code: error.code, attempts: error.attempts, lastParseStatus: error.lastParseStatus, lastParseError: error.lastParseError,
      followUpFailure: error.followUpFailure, artifactIndex: harness.artifacts.findIndex((artifact) => artifact.artifactId === error.lastRawArtifactRef),
      seat: seatFailureCause(error), story: storyBackupSignalOf(error)
    });
    expect(shape(offError, off.glm)).toEqual(shape(unavailableError, unavailable.glm));
  });

  it("no structure repair, the same AI's follow-up failing at the vendor: the call ends unusable with that failure, as an unavailable copy's", async () => {
    // The map's two sends: a broken reply, then the follow-up's vendor error (the script runs out).
    const { glm, haiku, member } = scene(true, [{ content: SCORE_BROKEN }]);
    const error = await failure(member.call(map()));
    expect(haiku.requests).toEqual([]);
    expect(error).toMatchObject({ attempts: 2, lastRawArtifactRef: glm.artifacts[0]!.artifactId,
      followUpFailure: { outcome: "FAILED", ledgerEntryRef: glm.ledger[1]!.attemptId } });
    // The seat moves for the vendor's failure, exactly as when the copy is unavailable; never for the run's own choice.
    expect(seatFailureCause(error)).toBe("TRANSPORT_FAILURE");
  });

  it("no structure repair, the same AI's follow-up mends the reply: answered as for every run, the receipt never even asked", async () => {
    const { glm, haiku, asked, member } = scene(true, [{ content: WRAPPED_QUALITY }, { content: PATCH_REPLY }]);
    const result = await member.call(panel());
    expect(result).toMatchObject({ repairForm: "PATCH", ledgerEntryRef: glm.ledger[1]!.attemptId });
    expect(haiku.requests).toEqual([]);
    expect(asked).toEqual([]);
  });

  it("any other run: the copy is asked, as before", async () => {
    const { haiku, asked, member } = scene(false, ALL_BROKEN);
    await failure(member.call(panel()));
    expect(asked).toEqual([RUN]);
    expect(haiku.requests).toHaveLength(1);
  });

  it("a call of no run keeps the copy without asking; no route stays no route", async () => {
    const { haiku, asked, member } = scene(true, ALL_BROKEN);
    await failure(member.call(panel(null)));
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
    // The receipt's two members that refuse a repair: no structure repair, and one company (the fixed repair model is no AI of it).
    expect(first.queries).toEqual([[RUN, "no_structure_repair", "one_company"]]);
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
