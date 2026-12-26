// Run resilience (spec docs/superpowers/specs/2026-10-12-preview-run-resilience-design.md, fix (d); rulings R-a, R-b,
// and the review amendment R-d of 2026-10-12): the per-run sit-out book, driven alone. The whole run is driven through
// the REAL runner by tests/integration/preview-busy-model-run.test.ts (T1, T2); this file pins the book's own rules: a
// call ending in a VENDOR's gate-proven unbilled refusal makes the MODEL sit out on every ref, an unavailable gate
// makes every member behind it sit out, a member that sits out is refused before anything is sent, and nothing else
// changes the book — the gate's own unbilled refusals (its slots full, the vendor not reached) included (R-d).
import { describe, expect, it, vi } from "vitest";
import { TEAM_ALARM_KIND, TypedDomainError } from "@debateai/kernel";
import {
  OpenAICompatibleProviderGateway,
  PROVIDER_GATE_UNAVAILABLE,
  PROVIDER_MODEL_OTHER_ANSWERED,
  ProviderCallFailedError,
  PreviewUnbilledRefusal,
  PreviewVendorRefusedUnbilled,
  previewRunResilience,
  type PreviewProviderTestConfig,
  type ProviderCallRequest,
  type ProviderCallResult,
  type ProviderGateway
} from "@debateai/providers";
import {
  MAKER_SAT_OUT,
  createRunSitOutBook,
  reviewEndsForMembersSatOut,
  panelNotWholeReason, runPanelRevisedReason
} from "../../apps/runner/src/run-sit-out.js";
import {
  buildMakerPositionDisclosure,
  callServeRoleWithFallback,
  servePhaseFallbackOrder,
  withCooldownRetry,
  type HoldProgressEvent,
  type ServeRoleMaker
} from "../../apps/runner/src/index.js";
import { framedFixturePacket } from "../support/framed-packet.js";

const GLM_A = "preview:fixture-a";
const GLM_B = "preview:fixture-b";
const QWEN = "preview:qwen-3-8-flash";
const DEEPSEEK = "preview:deepseek-v4-1-flash-1017";
const HAIKU = "preview:claude-haiku-5-5";
/** The preview's own facts about the reviewed refs (main.ts composes the book from the same helper). */
const SETTINGS = previewRunResilience({ deployment: "v3-preview" } as unknown as PreviewProviderTestConfig)!;

const request = { callSiteKey: "JUDGE" } as unknown as ProviderCallRequest;
const answered = { content: "{}" } as unknown as ProviderCallResult;
/** A failure as the counting gateway throws it: PROVIDER_CALL_FAILED with the last attempt's error as its cause. */
const failed = (cause: unknown, ledgerEntryRef = "ledger:failure"): ProviderCallFailedError =>
  new ProviderCallFailedError(cause, 1, "FAILED", ledgerEntryRef);
/** R-d: the vendor refused unbilled (the gate's PROVIDER_REFUSED_UNBILLED): the only unbilled refusal that marks busy. */
const unbilled = (ref = "ledger:refused") => failed(new PreviewVendorRefusedUnbilled(), ref);
/**
 * R-d: the gate's OWN unbilled refusals — its slots were full (CONCURRENCY_LIMIT_REACHED) or the vendor was never
 * reached (PROVIDER_NOT_REACHED). The app maps both to a plain PreviewUnbilledRefusal (pinned through the real socket
 * in tests/unit/preview-budget-gate-refusals.test.ts); neither says anything about the model.
 */
const gateSlotsFull = (ref = "ledger:gate-busy") => failed(new PreviewUnbilledRefusal("Private preview gate is at its limit of calls in flight"), ref);
const notReached = (ref = "ledger:not-reached") => failed(new PreviewUnbilledRefusal(), ref);
const gateClosed = (ref = "ledger:gate") => failed(new TypedDomainError(PROVIDER_GATE_UNAVAILABLE, "halted"), ref);
const billed = () => failed(new Error("connection reset"));

/** A gateway that answers `outcomes` in turn (an Error is thrown) and counts the calls it was asked. */
function scripted(outcomes: Array<Error | "OK">): ProviderGateway & { calls: number } {
  const gateway = {
    calls: 0,
    call: async () => {
      gateway.calls += 1;
      const next = outcomes.shift() ?? "OK";
      if (next instanceof Error) throw next;
      return answered;
    }
  };
  return gateway;
}

describe("the run's sit-out book (fix (d), R-a)", () => {
  it("knows the preview's gates and models", () => {
    expect(SETTINGS.gateOf(GLM_A)).toBe("deepinfra");
    expect(SETTINGS.gateOf(HAIKU)).toBe("anthropic");
    // Both GLM refs serve the one GLM model (so a busy GLM sits out on both); never two undefined values agreeing.
    expect(SETTINGS.modelOf(GLM_A)).toBe("zai-org/GLM-5.3-Flash");
    expect(SETTINGS.modelOf(GLM_B)).toBe("zai-org/GLM-5.3-Flash");
    expect(SETTINGS.modelOf(QWEN)).toBe("Qwen/Qwen3.8-Flash");
    expect(previewRunResilience(undefined)).toBeUndefined();
  });

  it("one call ending in unbilled refusals makes the MODEL sit out, on every ref that serves it", async () => {
    const book = createRunSitOutBook(SETTINGS);
    const glm = scripted([unbilled()]);
    await expect(book.gateway(GLM_A, glm).call(request)).rejects.toBeInstanceOf(ProviderCallFailedError);
    expect(book.sitsOut(GLM_A)).toBe(true);
    expect(book.sitsOut(GLM_B)).toBe(true);
    expect(book.reasonOf(GLM_A)).toBe("PROVIDER_BUSY");
    // Another model behind the same gate is still asked.
    expect(book.sitsOut(QWEN)).toBe(false);
    expect(book.reasonOf(QWEN)).toBeNull();
  });

  it("a member that sits out is refused before anything is sent, citing the row that made it sit out", async () => {
    const book = createRunSitOutBook(SETTINGS);
    await book.gateway(GLM_A, scripted([unbilled("ledger:glm-refused")])).call(request).catch(() => undefined);
    const second = scripted(["OK"]);
    const refusal: unknown = await book.gateway(GLM_B, second).call(request).then(() => null, (error: unknown) => error);
    expect(second.calls).toBe(0);
    expect(refusal).toBeInstanceOf(ProviderCallFailedError);
    expect(refusal).toMatchObject({ code: "PROVIDER_CALL_FAILED", attempts: 0, lastOutcome: "FAILED",
      lastLedgerEntryRef: "ledger:glm-refused", cause: { code: MAKER_SAT_OUT } });
    expect(book.haltsAtOnce(refusal)).toBe(true);
  });

  it("an unavailable gate makes every member behind it sit out, and only those", async () => {
    const book = createRunSitOutBook(SETTINGS);
    await book.gateway(DEEPSEEK, scripted([gateClosed()])).call(request).catch(() => undefined);
    for (const ref of [GLM_A, GLM_B, QWEN, DEEPSEEK]) {
      expect(book.sitsOut(ref)).toBe(true);
      expect(book.reasonOf(ref)).toBe("PROVIDER_GATE_UNAVAILABLE");
    }
    expect(book.sitsOut(HAIKU)).toBe(false);
  });

  it("a member's reason is the first that applied to it", async () => {
    const book = createRunSitOutBook(SETTINGS);
    await book.gateway(GLM_A, scripted([unbilled()])).call(request).catch(() => undefined);
    await book.gateway(QWEN, scripted([gateClosed()])).call(request).catch(() => undefined);
    expect(book.reasonOf(GLM_A)).toBe("PROVIDER_BUSY");
    expect(book.reasonOf(QWEN)).toBe("PROVIDER_GATE_UNAVAILABLE");
    expect(runPanelRevisedReason(book, [DEEPSEEK, GLM_A, HAIKU, QWEN, GLM_A]))
      .toBe(`RUN_PANEL_REVISED:${DEEPSEEK}=PROVIDER_GATE_UNAVAILABLE,${GLM_A}=PROVIDER_BUSY,${QWEN}=PROVIDER_GATE_UNAVAILABLE`);
  });

  it("a billed failure, an answer, or a refusal that is not the transport's leaves the book as it was", async () => {
    const book = createRunSitOutBook(SETTINGS);
    await book.gateway(GLM_A, scripted([billed()])).call(request).catch(() => undefined);
    await book.gateway(GLM_A, scripted(["OK"])).call(request);
    // A bare unbilled refusal (never what the counting gateway throws) cites no ledger row, so it marks nothing.
    await book.gateway(GLM_A, scripted([new PreviewVendorRefusedUnbilled()])).call(request).catch(() => undefined);
    await book.gateway(GLM_A, scripted([new TypedDomainError("RUN_COST_ENVELOPE_MONEY_REACHED", "money")])).call(request)
      .catch(() => undefined);
    expect(book.sitsOut(GLM_A)).toBe(false);
    expect(runPanelRevisedReason(book, [GLM_A, QWEN])).toBeNull();
    expect(runPanelRevisedReason(null, [GLM_A])).toBeNull();
  });

  it("R-d: a call ending in the gate's OWN unbilled refusals (slots full, vendor not reached) never makes a member sit out", async () => {
    const book = createRunSitOutBook(SETTINGS);
    for (const failure of [gateSlotsFull(), notReached()]) {
      const glm = scripted([failure]);
      await expect(book.gateway(GLM_A, glm).call(request)).rejects.toBe(failure);
      expect(book.sitsOut(GLM_A)).toBe(false);
      expect(book.haltsAtOnce(failure)).toBe(false);
    }
    // GLM is still asked: the next call goes out and is answered.
    const again = scripted(["OK"]);
    await expect(book.gateway(GLM_B, again).call(request)).resolves.toBe(answered);
    expect(again.calls).toBe(1);
    expect(runPanelRevisedReason(book, [GLM_A, GLM_B])).toBeNull();
  });

  it("the cooldown halts at once only for the failures that made a member sit out, seen through this book", async () => {
    const book = createRunSitOutBook(SETTINGS);
    const busy = unbilled();
    await book.gateway(GLM_A, scripted([busy])).call(request).catch(() => undefined);
    expect(book.haltsAtOnce(busy)).toBe(true);
    const closed = gateClosed();
    await book.gateway(HAIKU, scripted([closed])).call(request).catch(() => undefined);
    expect(book.haltsAtOnce(closed)).toBe(true);
    const billedFailure = billed();
    await book.gateway(DEEPSEEK, scripted([billedFailure])).call(request).catch(() => undefined);
    expect(book.haltsAtOnce(billedFailure)).toBe(false);
    expect(book.haltsAtOnce(new TypedDomainError(MAKER_SAT_OUT, "bare"))).toBe(false);
  });

  it("finding 4: a busy failure that never went through this book's gateway keeps the hold (the member did not sit out)", async () => {
    const book = createRunSitOutBook(SETTINGS);
    // An unwrapped gateway's vendor-busy failure: the type alone would halt at once, but nobody sits out in the book.
    const unwrapped = unbilled("ledger:unwrapped");
    expect(book.sitsOut(GLM_A)).toBe(false);
    expect(book.haltsAtOnce(unwrapped)).toBe(false);
    // An unavailable gate the book never saw, and a sat-out refusal some OTHER book made, keep the hold too.
    expect(book.haltsAtOnce(gateClosed("ledger:elsewhere"))).toBe(false);
    const other = createRunSitOutBook(SETTINGS);
    await other.gateway(GLM_A, scripted([unbilled()])).call(request).catch(() => undefined);
    const foreignSatOut: unknown = await other.gateway(GLM_A, scripted(["OK"])).call(request).then(() => null, (error: unknown) => error);
    expect(other.haltsAtOnce(foreignSatOut)).toBe(true);
    expect(book.haltsAtOnce(foreignSatOut)).toBe(false);
  });
});

/** Serve-role makers for the fallback, in claim-eligible (local: roster) order; each records whether it was asked. */
function makers(refs: readonly string[], book: ReturnType<typeof createRunSitOutBook>, script: Record<string, Error>) {
  const asked: string[] = [];
  const list: ServeRoleMaker[] = refs.map((providerRef) => ({
    providerRef,
    provider: book.gateway(providerRef, { call: async () => {
      asked.push(providerRef);
      const failure = script[providerRef];
      if (failure !== undefined) throw failure;
      return answered;
    } })
  }));
  return { list, asked };
}
const serveRequest = {
  runId: "run:synthetic", subjectItemId: "item:synthetic", callSiteKey: "COMPOSER:SYNTHESIZER:INITIAL:1",
  role: "SYNTHESIZER", lane: "served", bound: { maxAttempts: 3, tokenCeiling: 2048, deadlineMs: 5000 },
  contractHash: "contract:synthetic", providerRef: GLM_A, packet: framedFixturePacket("Synthetic question; no personal data.")
} as unknown as ProviderCallRequest;
const MIMO = "preview:mimo-v2-6-pro";

/**
 * A gate that routes a seat's requests to another model: the gateway never uses that reply, ends the call as the vendor's failure
 * (cause PROVIDER_MODEL_IDENTITY_CHANGED) after charging it, and the seat's backup is asked. Every later call of that seat would pay
 * for the wrong model's reply and then for the backup's, so after the first such reply the model sits out the rest of the debate, as a
 * busy model does, and the team hears of it once.
 */
describe("another model answering for a seat", () => {
  const otherModel = (ref = "ledger:other-model") => failed(new TypedDomainError("PROVIDER_MODEL_IDENTITY_CHANGED", "another model"), ref);

  it("makes the MODEL sit out the rest of the run on every ref that serves it, and only that model", async () => {
    const book = createRunSitOutBook(SETTINGS);
    const glm = scripted([otherModel()]);
    await expect(book.gateway(GLM_A, glm).call(request)).rejects.toBeInstanceOf(ProviderCallFailedError);
    expect([book.sitsOut(GLM_A), book.sitsOut(GLM_B), book.sitsOut(QWEN), book.sitsOut(DEEPSEEK)]).toEqual([true, true, false, false]);
    expect(book.reasonOf(GLM_B)).toBe("PROVIDER_MODEL_IDENTITY_CHANGED");
    expect(runPanelRevisedReason(book, [GLM_A, QWEN])).toBe(`RUN_PANEL_REVISED:${GLM_A}=PROVIDER_MODEL_IDENTITY_CHANGED`);
  });

  it("the second call of that seat sends no request: it is refused before anything is sent, citing the first call's row", async () => {
    const book = createRunSitOutBook(SETTINGS);
    const glm = scripted([otherModel("ledger:wrong-model"), "OK"]);
    const first: unknown = await book.gateway(GLM_A, glm).call(request).then(() => null, (error: unknown) => error);
    expect(book.haltsAtOnce(first)).toBe(true);
    const second: unknown = await book.gateway(GLM_A, glm).call(request).then(() => null, (error: unknown) => error);
    expect(glm.calls).toBe(1);
    expect(second).toMatchObject({ code: "PROVIDER_CALL_FAILED", attempts: 0, lastLedgerEntryRef: "ledger:wrong-model", cause: { code: MAKER_SAT_OUT } });
    expect(book.haltsAtOnce(second)).toBe(true);
  });

  it("through the real gateway: one request goes to the changed seat in the whole run, and the team is alarmed once", async () => {
    let requests = 0;
    const gateway = new OpenAICompatibleProviderGateway({
      endpoint: "http://127.0.0.1:1/v1", model: "zai-org/GLM-5.3-Flash", maker: "Z.ai",
      assertNoOpenWriteTransaction: () => undefined, sleepImplementation: async () => {},
      persistRawArtifact: async () => "artifact:wrong-model",
      appendLedgerEntry: async () => "ledger:wrong-model",
      fetchImplementation: async () => {
        requests += 1;
        return new Response(JSON.stringify({ id: "cmpl-1", model: "other-org/Cheaper-Model",
          choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }] }), { status: 200, headers: { "content-type": "application/json" } });
      }
    });
    const call = { runId: null, subjectItemId: "node:seat", callSiteKey: "JUDGE", role: "JUDGE" as const, lane: "served" as const,
      bound: { maxAttempts: 3, tokenCeiling: 64, deadlineMs: 5_000 }, contractHash: "contract:test", providerRef: GLM_A,
      packet: framedFixturePacket("Should the proposal stand?") } as unknown as ProviderCallRequest;
    const book = createRunSitOutBook(SETTINGS);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const first: unknown = await book.gateway(GLM_A, gateway).call(call).then(() => null, (error: unknown) => error);
    const second: unknown = await book.gateway(GLM_A, gateway).call(call).then(() => null, (error: unknown) => error);
    const third: unknown = await book.gateway(GLM_B, gateway).call({ ...call, providerRef: GLM_B }).then(() => null, (error: unknown) => error);
    const alarms = warn.mock.calls.map((line) => JSON.parse(String(line[0])) as Record<string, unknown>).filter((line) => line.kind === TEAM_ALARM_KIND);
    warn.mockRestore();
    expect(first).toMatchObject({ code: "PROVIDER_CALL_FAILED", cause: { code: "PROVIDER_MODEL_IDENTITY_CHANGED" } });
    for (const later of [second, third]) expect(later).toMatchObject({ attempts: 0, cause: { code: MAKER_SAT_OUT } });
    expect(requests).toBe(1);
    expect(alarms.map((line) => [line.alarm, line.vendorModel])).toEqual([[PROVIDER_MODEL_OTHER_ANSWERED, "other-org/Cheaper-Model"]]);
  });
});

describe("the serve fallback with the sit-out book (fix (a))", () => {
  it("a planned member that sits out moves on (ROLE_UNAVAILABLE), skipping members that sit out, another gate first", async () => {
    const book = createRunSitOutBook(SETTINGS);
    const { list, asked } = makers([GLM_A, DEEPSEEK, MIMO, QWEN, HAIKU], book, { [GLM_A]: unbilled(), [QWEN]: unbilled() });
    await list[3]!.provider.call(request).catch(() => undefined); // Qwen sat out earlier in the run.
    asked.length = 0;
    const outcome = await callServeRoleWithFallback({
      planned: list[0]!, claimEligible: list, prices: new Map(), preferNot: DEEPSEEK, request: serveRequest, sitOut: book,
      call: (maker, sent) => maker.provider.call(sent)
    });
    // GLM was asked once and is now busy; Haiku (another gate) serves before DeepSeek and MiMo; Qwen never asked.
    expect(asked).toEqual([GLM_A, HAIKU]);
    expect(outcome).toMatchObject({ fallback: true, movedFor: "ROLE_UNAVAILABLE" });
    expect(outcome.servedBy.providerRef).toBe(HAIKU);
  });

  it("a gate that halts mid-search: every member behind it is skipped, and nobody left sends the planned refusal back", async () => {
    const book = createRunSitOutBook(SETTINGS);
    const { list, asked } = makers([GLM_A, DEEPSEEK, MIMO], book, { [GLM_A]: unbilled(), [DEEPSEEK]: gateClosed() });
    const refusal: unknown = await callServeRoleWithFallback({
      planned: list[0]!, claimEligible: list, prices: new Map(), preferNot: null, request: serveRequest, sitOut: book,
      call: (maker, sent) => maker.provider.call(sent)
    }).then(() => null, (error: unknown) => error);
    expect(asked).toEqual([GLM_A, DEEPSEEK]);
    expect(refusal).toMatchObject({ code: "PROVIDER_CALL_FAILED", cause: expect.any(PreviewVendorRefusedUnbilled) });
    // Never CALL_BUDGET_EXHAUSTED: the search ended because nobody was left, not because an allowance was spent.
  });

  it("T5: without the book, and with the book but nobody sitting out, the order and the outcome are today's", async () => {
    const book = createRunSitOutBook(SETTINGS);
    const { list } = makers([GLM_A, DEEPSEEK, MIMO, HAIKU], book, {});
    const today = servePhaseFallbackOrder({ planned: GLM_A, claimEligible: list, prices: new Map(), request: serveRequest, preferNot: DEEPSEEK });
    expect(today.map((maker) => maker.providerRef)).toEqual([MIMO, HAIKU, DEEPSEEK]);
    expect(servePhaseFallbackOrder({
      planned: GLM_A, claimEligible: list, prices: new Map(), request: serveRequest, preferNot: DEEPSEEK, sitOut: book, avoidGate: null
    })).toEqual(today);
    const billedFailure = billed();
    const { list: failing } = makers([GLM_A, DEEPSEEK], book, { [GLM_A]: billedFailure });
    // A billed failure of the planned member is not money and nobody sits out: it travels, exactly as today.
    await expect(callServeRoleWithFallback({
      planned: failing[0]!, claimEligible: failing, prices: new Map(), preferNot: null, request: serveRequest, sitOut: book,
      call: (maker, sent) => maker.provider.call(sent)
    })).rejects.toBe(billedFailure);
    const served = await callServeRoleWithFallback({
      planned: list[1]!, claimEligible: list, prices: new Map(), preferNot: null, request: serveRequest,
      call: (maker, sent) => maker.provider.call(sent)
    });
    expect(served).toMatchObject({ fallback: false, movedFor: null });
  });
});

describe("withCooldownRetry's haltsAtOnce (ruling R-a)", () => {
  const policy = Object.freeze({ cooldownMs: 600_000, finalRetryAttempts: 1, maxCooldownHoldsPerRun: 2 });
  const recorder = () => {
    const events: HoldProgressEvent[] = [];
    const waits: number[] = [];
    return { events, waits, hold: {
      countCooldownHolds: async () => events.filter((event) => event.state === "COOLDOWN_HOLD").length,
      record: async (event: HoldProgressEvent) => { events.push(event); },
      wait: async (milliseconds: number) => { waits.push(milliseconds); }
    } };
  };
  const site = { runId: "run:synthetic", callSiteKey: "JUDGE:root:4", parentNodeId: null, plannedLegCount: 1,
    baseMaxAttempts: 3, failureScope: "MAKER_POSITION" as const, policy };

  it("a vendor's unbilled-only failure through the book halts at once: no ten-minute hold, no final retry", async () => {
    const { events, waits, hold } = recorder();
    const book = createRunSitOutBook(SETTINGS);
    let attempts = 0;
    const glm = book.gateway(GLM_A, { call: async () => { attempts += 1; throw unbilled("ledger:busy"); } });
    const result = await withCooldownRetry({ ...site, hold, haltsAtOnce: book.haltsAtOnce,
      attempt: () => glm.call(request) });
    expect(result).toMatchObject({ kind: "HALTED", record: { lastLedgerEntryRef: "ledger:busy", terminalTransportOutcome: "FAILED" } });
    expect(attempts).toBe(1);
    expect(waits).toEqual([]);
    expect(events.map((event) => event.state)).toEqual(["MAKER_POSITION_HALTED"]);
  });

  it("a billed failure keeps the hold and the final retry; so does every failure without the option", async () => {
    // A billed failure through the book's gateway, with the option; a vendor-busy failure with no option at all.
    for (const withBook of [true, false]) {
      const { events, waits, hold } = recorder();
      const book = createRunSitOutBook(SETTINGS);
      const failure = withBook ? billed() : unbilled();
      let attempts = 0;
      const vendor: ProviderGateway = { call: async () => { attempts += 1; if (attempts === 1) throw failure; return answered; } };
      const glm = withBook ? book.gateway(GLM_A, vendor) : vendor;
      const result = await withCooldownRetry({ ...site, hold, ...(withBook ? { haltsAtOnce: book.haltsAtOnce } : {}),
        attempt: () => glm.call(request) });
      expect(result).toEqual({ kind: "AUTHORED", value: answered });
      expect(waits).toEqual([policy.cooldownMs]);
      expect(events.map((event) => event.state)).toEqual(["COOLDOWN_HOLD", "COOLDOWN_RETRY"]);
    }
  });

  it.each([
    ["CONCURRENCY_LIMIT_REACHED (the gate's slots were full)", gateSlotsFull],
    ["PROVIDER_NOT_REACHED (the vendor was never reached)", notReached]
  ])("R-d: a call ending in two %s refusals: no sit-out, the hold happens, and the final retry is sent", async (_name, refusal) => {
    const { events, waits, hold } = recorder();
    const book = createRunSitOutBook(SETTINGS);
    let attempts = 0;
    const glm = book.gateway(GLM_A, { call: async () => { attempts += 1; if (attempts === 1) throw refusal(); return answered; } });
    const result = await withCooldownRetry({ ...site, hold, haltsAtOnce: book.haltsAtOnce, attempt: () => glm.call(request) });
    expect(result).toEqual({ kind: "AUTHORED", value: answered });
    expect(attempts).toBe(2);
    expect(waits).toEqual([policy.cooldownMs]);
    expect(events.map((event) => event.state)).toEqual(["COOLDOWN_HOLD", "COOLDOWN_RETRY"]);
    expect(book.sitsOut(GLM_A)).toBe(false);
  });

  it("finding 4: an unwrapped gateway's vendor-busy failure keeps the hold and the final retry", async () => {
    const { events, waits, hold } = recorder();
    const book = createRunSitOutBook(SETTINGS);
    let attempts = 0;
    const result = await withCooldownRetry({ ...site, hold, haltsAtOnce: book.haltsAtOnce,
      attempt: async () => { attempts += 1; if (attempts === 1) throw unbilled("ledger:unwrapped"); return "authored"; } });
    expect(result).toEqual({ kind: "AUTHORED", value: "authored" });
    expect(waits).toEqual([policy.cooldownMs]);
    expect(events.map((event) => event.state)).toEqual(["COOLDOWN_HOLD", "COOLDOWN_RETRY"]);
  });
});

describe("the answer's disclosure when too few members were left to argue (fix (d), R-b)", () => {
  const root = Object.freeze({ nodeId: "node:root-0", maker: "DeepSeek" });
  const base = { effectiveMakerCount: 5, runBodyBudgetStop: null, authoredMakerPositions: [root], servedRoot: root,
    monoMakerConditionMarks: [], monoMakerRecords: [] };
  it("one authored root: SINGLE-LINEAGE naming the members that sat out, never money", () => {
    const reason = `RUN_PANEL_REVISED:${GLM_A}=PROVIDER_BUSY,${QWEN}=PROVIDER_GATE_UNAVAILABLE`;
    expect(buildMakerPositionDisclosure({ ...base, membersSatOut: reason })).toEqual({
      conditionMarks: ["SINGLE-LINEAGE"],
      records: [{ mark: "SINGLE-LINEAGE", scope: "answer", subjectRef: root.nodeId, reason,
        liftPath: "RESTORE_PINNED_PROVIDER_AND_RUN_AGAIN", servedRootRule: null, affectedNodeIds: [root.nodeId] }]
    });
  });
  it("T5: without it the state is still refused as unreachable, exactly as before", () => {
    expect(() => buildMakerPositionDisclosure(base)).toThrow(expect.objectContaining({ code: "MAKER_POSITION_DISCLOSURE_UNRESOLVED" }));
  });
});

describe("finding 3: a review ends the arguing for members that sat out only when one actually did", () => {
  const author = "Z.AI";
  it("no reviewer of another maker and nobody sat out: not a sat-out stop (the run keeps DIFFERENT_MAKER_REVIEWER_UNAVAILABLE)", () => {
    const book = createRunSitOutBook(SETTINGS);
    for (const candidateMakers of [[], [author], [author, author]]) {
      expect(reviewEndsForMembersSatOut({ book, reviewerRefs: [GLM_A, GLM_B], candidateMakers, authorMaker: author })).toBe(false);
    }
  });
  it("a reviewer that sat out and no other maker left to review: the arguing ends (MEMBERS_SAT_OUT)", async () => {
    const book = createRunSitOutBook(SETTINGS);
    await book.gateway(QWEN, scripted([unbilled()])).call(request).catch(() => undefined);
    expect(reviewEndsForMembersSatOut({ book, reviewerRefs: [GLM_A, QWEN], candidateMakers: [], authorMaker: author })).toBe(true);
    expect(reviewEndsForMembersSatOut({ book, reviewerRefs: [GLM_A, QWEN], candidateMakers: [author], authorMaker: author })).toBe(true);
    // Another maker can still review: no stop.
    expect(reviewEndsForMembersSatOut({ book, reviewerRefs: [GLM_A, QWEN], candidateMakers: ["DeepSeek"], authorMaker: author })).toBe(false);
    // A member that sat out but is not a reviewer does not make an unreviewable node a sat-out stop.
    expect(reviewEndsForMembersSatOut({ book, reviewerRefs: [GLM_A, HAIKU], candidateMakers: [], authorMaker: author })).toBe(false);
  });
  it("without the book (hosted and local): never", () => {
    expect(reviewEndsForMembersSatOut({ book: null, reviewerRefs: [GLM_A], candidateMakers: [], authorMaker: author })).toBe(false);
  });
});

describe("the AIs that were not there to a debate's end", () => {
  const away = (...refs: string[]) => refs.map((providerRef) => ({ providerRef, failureCode: "PROVIDER_PROBE_HTTP_503" }));
  it("one that never took part and one that stopped answering are told apart; those that sat out are of the second kind", () => {
    expect(panelNotWholeReason([], () => true, null)).toBeNull();
    expect(panelNotWholeReason([], () => true, "RUN_PANEL_REVISED:c=PROVIDER_BUSY")).toBe("RUN_PANEL_REVISED:c=PROVIDER_BUSY");
    expect(panelNotWholeReason(away("a", "b"), () => false, "RUN_PANEL_REVISED:c=PROVIDER_BUSY"))
      .toBe("CLAIM_PANEL_REVISED:a=PROVIDER_PROBE_HTTP_503,b=PROVIDER_PROBE_HTTP_503|RUN_PANEL_REVISED:c=PROVIDER_BUSY");
    expect(panelNotWholeReason(away("a", "b"), (ref) => ref === "b", null))
      .toBe("CLAIM_PANEL_REVISED:a=PROVIDER_PROBE_HTTP_503|RUN_PANEL_REVISED:b=PROVIDER_PROBE_HTTP_503");
    expect(panelNotWholeReason(away("b"), () => true, "RUN_PANEL_REVISED:c=PROVIDER_BUSY"))
      .toBe("RUN_PANEL_REVISED:c=PROVIDER_BUSY,b=PROVIDER_PROBE_HTTP_503");
  });
});
