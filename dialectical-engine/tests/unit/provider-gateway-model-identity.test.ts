import { afterEach, describe, expect, it, vi } from "vitest";
import { TEAM_ALARM_KIND } from "@debateai/kernel";
import { OpenAICompatibleProviderGateway, PROVIDER_MODEL_NAME_DIFFERS, ProviderCallFailedError, isPlainModelName } from "@debateai/providers";
import { framedFixturePacket } from "../support/framed-packet.js";

/**
 * L4-F10 — the provider-asserted `model` was recorded as lineage and never
 * compared with the model the panel is pinned to. A gateway that answers a
 * request for `m1` with a cheaper `m2` produced a debate whose DR-115 lineage
 * and whose "different maker" honesty marks named a model that never ran.
 *
 * The owner's rule since: a check of ours must not end work a person paid for.
 * A reply naming another model is a paid answer, so it is accepted under the
 * vendor's OWN name (the raw artifact and the result carry that name, never the
 * pinned one), and the team is alarmed once per call. Only a reply that names no
 * plain model is refused, before the OK ledger row. The raw artifact is
 * persisted first either way — the evidence of what arrived is kept.
 */

const MODEL = "vendor/pinned-model";

function gatewayOver(responseModel: unknown, sink?: {
  artifacts: { model: string; parseStatus: string }[];
  ledger: { outcome: string }[];
}) {
  return new OpenAICompatibleProviderGateway({
    endpoint: "http://127.0.0.1:1/v1",
    model: MODEL,
    maker: "vendor",
    assertNoOpenWriteTransaction: () => undefined,
    sleepImplementation: async () => {},
    persistRawArtifact: async (artifact) => {
      sink?.artifacts.push({ model: artifact.model, parseStatus: artifact.parseStatus });
      return "artifact:1";
    },
    appendLedgerEntry: async (entry) => { sink?.ledger.push({ outcome: entry.outcome }); return "ledger:1"; },
    fetchImplementation: async () => new Response(JSON.stringify({
      id: "cmpl-1",
      model: responseModel,
      choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }]
    }), { status: 200, headers: { "content-type": "application/json" } })
  });
}

const REQUEST = {
  runId: null,
  subjectItemId: "node:identity",
  callSiteKey: "JUDGE",
  role: "JUDGE" as const,
  lane: "served" as const,
  bound: { maxAttempts: 1, tokenCeiling: 64, deadlineMs: 5_000 },
  contractHash: "contract:test",
  providerRef: "provider:test",
  packet: framedFixturePacket("Should the proposal stand?")
};

afterEach(() => {
  vi.restoreAllMocks();
});

/** The team alarm lines written while `run` ran. */
async function alarmsOf(run: () => Promise<unknown>): Promise<Record<string, unknown>[]> {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  await run();
  return warn.mock.calls.map((call) => String(call[0])).filter((line) => line.includes(TEAM_ALARM_KIND))
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe("L4-F10 — the provider-asserted model, read against the pinned one", () => {
  it("accepts a relabelled response under the vendor's own name, records that name, and alarms the team", async () => {
    const sink = { artifacts: [] as { model: string; parseStatus: string }[], ledger: [] as { outcome: string }[] };
    let result: unknown;
    const alarms = await alarmsOf(async () => { result = await gatewayOver("vendor/pinned-model-2026-12-01", sink).call(REQUEST); });
    // The record never claims the pinned model answered: the artifact and the result carry the vendor's name.
    expect(result).toMatchObject({ content: "ok", model: "vendor/pinned-model-2026-12-01", modelVersion: "vendor/pinned-model-2026-12-01" });
    expect(sink.artifacts).toEqual([{ model: "vendor/pinned-model-2026-12-01", parseStatus: "UNPARSED" }]);
    expect(sink.ledger.map(({ outcome }) => outcome)).toEqual(["OK"]);
    expect(alarms).toEqual([{ kind: TEAM_ALARM_KIND, alarm: PROVIDER_MODEL_NAME_DIFFERS, code: "PROVIDER_MODEL_IDENTITY_CHANGED", runId: null,
      callSiteKey: "JUDGE", providerRef: "provider:test", pinnedModel: MODEL, vendorModel: "vendor/pinned-model-2026-12-01", rawArtifactRef: "artifact:1" }]);
  });

  it("accepts the pinned model, with no alarm", async () => {
    let result: unknown;
    const alarms = await alarmsOf(async () => { result = await gatewayOver(MODEL).call(REQUEST); });
    expect(result).toMatchObject({ content: "ok", model: MODEL, modelVersion: MODEL });
    expect(alarms).toEqual([]);
  });

  it.each(["vendor model", "vendor/model\nx", "<model>", "-model", "model\"quoted"])("refuses a reply whose model name %j is not a plain model name, with a typed code", async (name) => {
    const sink = { artifacts: [] as { model: string; parseStatus: string }[], ledger: [] as { outcome: string }[] };
    const failure = await gatewayOver(name, sink).call(REQUEST).catch((error: unknown) => error);
    // Review item 8: the refusal propagates as ITSELF. It used to be retried to
    // exhaustion and re-emerge wrapped in a transport failure.
    expect(failure).toMatchObject({ code: "PROVIDER_MODEL_IDENTITY_CHANGED" });
    // The evidence of what arrived is kept, and the attempt is ledgered FAILED rather than OK.
    expect(sink.artifacts).toHaveLength(1);
    expect(sink.ledger.map(({ outcome }) => outcome)).toEqual(["FAILED"]);
  });

  it("refuses an empty model name", async () => {
    const failure = await gatewayOver("").call(REQUEST).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect(isPlainModelName("")).toBe(false);
    expect(isPlainModelName(42)).toBe(false);
  });

  it("names the provider ref, never the response body", async () => {
    const failure = await gatewayOver("vendor model").call(REQUEST)
      .catch((error: unknown) => error) as { message: string };
    expect(failure.message).toContain("provider:test");
    expect(failure.message).not.toContain("ok");
    expect(failure.message).not.toContain("vendor model");
  });

  /**
   * REVIEW ITEM 8 — a reply with no plain model name is not a transient fault.
   *
   * The refusal was thrown INSIDE the attempt loop, so the gateway retried it to
   * exhaustion: three attempts, three ledger rows, three artifacts, three real
   * calls. Retrying cannot repair it — it is the same class as a frame refusal,
   * and it short-circuits the same way.
   */
  it("does not retry a reply with no plain model name — one attempt, one ledger row", async () => {
    const sink = { artifacts: [] as { model: string; parseStatus: string }[], ledger: [] as { outcome: string }[] };
    let fetches = 0;
    const gateway = new OpenAICompatibleProviderGateway({
      endpoint: "http://127.0.0.1:1/v1",
      model: MODEL,
      maker: "vendor",
      assertNoOpenWriteTransaction: () => undefined,
      sleepImplementation: async () => {},
      persistRawArtifact: async (artifact) => {
        sink.artifacts.push({ model: artifact.model, parseStatus: artifact.parseStatus });
        return "artifact:1";
      },
      appendLedgerEntry: async (entry) => { sink.ledger.push({ outcome: entry.outcome }); return "ledger:1"; },
      fetchImplementation: async () => {
        fetches += 1;
        return new Response(JSON.stringify({
          id: "cmpl-1",
          model: "vendor cheaper model",
          choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }]
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
    });
    const failure = await gateway.call({ ...REQUEST, bound: { ...REQUEST.bound, maxAttempts: 3 } })
      .catch((error: unknown) => error);

    // The refusal propagates as itself, not wrapped in a transport failure.
    expect(failure).toMatchObject({ code: "PROVIDER_MODEL_IDENTITY_CHANGED" });
    expect(fetches).toBe(1);
    expect(sink.ledger).toHaveLength(1);
    expect(sink.artifacts).toHaveLength(1);
  });

  it("refuses an over-long model string before it is recorded as lineage", async () => {
    const failure = await gatewayOver(`${MODEL}${"x".repeat(4_096)}`).call(REQUEST)
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ProviderCallFailedError);
  });
});
