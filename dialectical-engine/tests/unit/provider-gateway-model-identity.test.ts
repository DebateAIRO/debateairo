import { afterEach, describe, expect, it, vi } from "vitest";
import { TEAM_ALARM_KIND } from "@debateai/kernel";
import { OpenAICompatibleProviderGateway, PROVIDER_MODEL_NAME_DIFFERS, PROVIDER_MODEL_OTHER_ANSWERED, ProviderCallFailedError, isPlainModelName, sameModelAsPinned } from "@debateai/providers";
import { seatFailureCause } from "../../apps/runner/src/run-seats.js";
import { framedFixturePacket } from "../support/framed-packet.js";

/**
 * L4-F10 — the provider-asserted `model` was recorded as lineage and never
 * compared with the model the panel is pinned to. A gateway that answers a
 * request for `m1` with a cheaper `m2` produced a debate whose DR-115 lineage
 * and whose "different maker" honesty marks named a model that never ran.
 *
 * The owner's rule since: a check of ours must not end work a person paid for, for
 * a vendor that answers the SAME model under a slightly different name (a date or a
 * build stamp added, a provider segment put before it). Such a reply is accepted
 * under the vendor's own name (the raw artifact and the result carry that name,
 * never the pinned one) and the team is alarmed once per call. Any other model is
 * never used: the call ends, after its FAILED row, as the vendor's failure, so the
 * seat's backup AI is asked, and the team is alarmed with another code.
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


describe("sameModelAsPinned: one rule for the same model under another name", () => {
  it.each([
    ["claude-haiku-5-5-20251001", "claude-haiku-5-5"],
    ["claude-haiku-5-5@2025-10-01", "claude-haiku-5-5"],
    ["openrouter/claude-haiku-5-5", "claude-haiku-5-5"],
    ["openrouter/claude-haiku-5-5-20251001", "claude-haiku-5-5"],
    ["zai-org/GLM-5.3-Flash-v2", "zai-org/GLM-5.3-Flash"],
    ["openai/gpt-6-luna-2026-12-01", "openai/gpt-6-luna"],
    ["vendor/pinned-model:20261201", "vendor/pinned-model"]
  ])("%j is the pinned %j", (vendor, pinned) => {
    expect(sameModelAsPinned(vendor, pinned)).toBe(true);
  });

  it.each([
    ["deepseek-ai/DeepSeek-V4.1-Flash-1017", "deepseek-ai/DeepSeek-V4.1-Flash", "another configured model (its newer build)"],
    ["zai-org/GLM-5.3-Flash", "claude-haiku-5-5", "another configured model, of another company"],
    ["us.openai.gpt-6-luna", "openai/gpt-6-luna", "another configured model"],
    ["openai/gpt-6-luna:online", "openai/gpt-6-luna", "a behaviour suffix"],
    ["gpt-6-luna", "openai/gpt-6-luna", "a provider segment taken away, not added"],
    ["other-org/Cheaper-Model", "zai-org/GLM-5.3-Flash", "another model"],
    ["other-org/GLM-5.3-Flash", "zai-org/GLM-5.3-Flash", "another provider's segment in place of the pinned one"],
    ["claude-haiku-5-5-other", "claude-haiku-5-5", "a word added"],
    ["Claude-Haiku-5-5", "claude-haiku-5-5", "another case"],
    ["claude-haiku-5-5-405", "claude-haiku-5-5", "a three-digit number (a size, not a build)"],
    ["claude haiku", "claude-haiku-5-5", "not a plain model name"],
    ["", "claude-haiku-5-5", "empty"]
  ])("%j is never the pinned %j (%s)", (vendor, pinned) => {
    expect(sameModelAsPinned(vendor, pinned)).toBe(false);
  });

  // The configured models are looked for at every step of the reading, not only in the name as given: a host's segment put before
  // DeepSeek's "-1017" build does not make it the older row's model.
  it.each([
    ["deepinfra/deepseek-ai/DeepSeek-V4.1-Flash-1017", "deepseek-ai/DeepSeek-V4.1-Flash", false],
    ["anyhost/deepseek-ai/DeepSeek-V4.1-Flash-1017", "deepseek-ai/DeepSeek-V4.1-Flash", false],
    ["deepseek-ai/DeepSeek-V4.1-Flash-1017", "deepseek-ai/DeepSeek-V4.1-Flash", false],
    ["bedrock/us.openai.gpt-6-luna", "openai/gpt-6-luna", false],
    ["deepinfra/deepseek-ai/DeepSeek-V4.1-Flash-1017", "deepseek-ai/DeepSeek-V4.1-Flash-1017", true],
    ["deepinfra/zai-org/GLM-5.3-Flash", "zai-org/GLM-5.3-Flash", true]
  ] as const)("the configured list at each step: %j for the pinned %j is %j", (vendor, pinned, same) => {
    expect(sameModelAsPinned(vendor, pinned)).toBe(same);
  });

  // The re-review's names, each with what the rule says of it now. A date cannot be told from a new build (`-1201` for the older
  // DeepSeek row, an older Haiku snapshot), and any host's segment is taken off: the owner has these as a note.
  it.each([
    ["deepinfra/deepseek-ai/DeepSeek-V4.1-Flash-1017", "deepseek-ai/DeepSeek-V4.1-Flash", false],
    ["deepseek-ai/DeepSeek-V4.1-Flash-1017", "deepseek-ai/DeepSeek-V4.1-Flash", false],
    ["deepseek-ai/DeepSeek-V4.1-Flash-1201", "deepseek-ai/DeepSeek-V4.1-Flash", true],
    ["deepseek-ai/DeepSeek-V4.1-Flash", "deepseek-ai/DeepSeek-V4.1-Flash-1017", false],
    ["deepseek-ai/DeepSeek-V4.1-Flash-1017-1201", "deepseek-ai/DeepSeek-V4.1-Flash-1017", false],
    ["Qwen/Qwen3.8-Flash-2507", "Qwen/Qwen3.8-Flash", true],
    ["zai-org/GLM-5.3-Flash-0414", "zai-org/GLM-5.3-Flash", true],
    ["zai-org/GLM-5.3-Flash-v2", "zai-org/GLM-5.3-Flash", true],
    ["deepinfra/zai-org/GLM-5.3-Flash", "zai-org/GLM-5.3-Flash", true],
    ["XiaomiMiMo/MiMo-V2.6-Pro-0001", "XiaomiMiMo/MiMo-V2.6-Pro", true],
    ["claude-haiku-5-5-20240101", "claude-haiku-5-5", true],
    ["anyhost/claude-haiku-5-5", "claude-haiku-5-5", true],
    ["openrouter/openai/gpt-6-luna", "openai/gpt-6-luna", true],
    ["openai/gpt-6-luna-v2", "openai/gpt-6-luna", true],
    ["openai/gpt-6-luna:20261201", "openai/gpt-6-luna", true],
    ["openai/gpt-6-luna-12345678", "openai/gpt-6-luna", true],
    ["us.openai.gpt-6-luna-v1:0", "us.openai.gpt-6-luna", false],
    ["openai.gpt-6-luna-v1:0", "us.openai.gpt-6-luna", false],
    ["openai.gpt-6-luna", "us.openai.gpt-6-luna", false],
    ["us.openai.gpt-6-luna-2026-12-01", "us.openai.gpt-6-luna", true],
    ["openai/gpt-6-luna", "us.openai.gpt-6-luna", false],
    ["us.openai.gpt-6-luna", "openai/gpt-6-luna", false],
    ["bedrock/us.openai.gpt-6-luna", "openai/gpt-6-luna", false]
  ] as const)("the re-review's names: %j for the pinned %j is %j", (vendor, pinned, same) => {
    expect(sameModelAsPinned(vendor, pinned)).toBe(same);
  });
});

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
  it("accepts the pinned model under a stamped name, records the vendor's name, and alarms the team", async () => {
    const sink = { artifacts: [] as { model: string; parseStatus: string }[], ledger: [] as { outcome: string }[] };
    let result: unknown;
    const alarms = await alarmsOf(async () => { result = await gatewayOver("vendor/pinned-model-20261201", sink).call(REQUEST); });
    // The record never claims the pinned name answered: the artifact and the result carry the vendor's name.
    expect(result).toMatchObject({ content: "ok", model: "vendor/pinned-model-20261201", modelVersion: "vendor/pinned-model-20261201" });
    expect(sink.artifacts).toEqual([{ model: "vendor/pinned-model-20261201", parseStatus: "UNPARSED" }]);
    expect(sink.ledger.map(({ outcome }) => outcome)).toEqual(["OK"]);
    expect(alarms).toEqual([{ kind: TEAM_ALARM_KIND, alarm: PROVIDER_MODEL_NAME_DIFFERS, code: "PROVIDER_MODEL_IDENTITY_CHANGED", runId: null,
      callSiteKey: "JUDGE", providerRef: "provider:test", pinnedModel: MODEL, vendorModel: "vendor/pinned-model-20261201", rawArtifactRef: "artifact:1" }]);
  });

  it("accepts the pinned model, with no alarm", async () => {
    let result: unknown;
    const alarms = await alarmsOf(async () => { result = await gatewayOver(MODEL).call(REQUEST); });
    expect(result).toMatchObject({ content: "ok", model: MODEL, modelVersion: MODEL });
    expect(alarms).toEqual([]);
  });

  it.each([
    ["another model", "vendor/cheaper-model"],
    ["another company's configured model", "zai-org/GLM-5.3-Flash"],
    ["a behaviour suffix", "vendor/pinned-model:online"],
    ["a name that is not a plain model name", "vendor model"],
    ["a name with a line break", "vendor/model\nx"]
  ])("%s (%j): the reply is never used; the vendor's failure, so the seat's backup is asked", async (_label, name) => {
    const sink = { artifacts: [] as { model: string; parseStatus: string }[], ledger: [] as { outcome: string }[] };
    let failure: unknown;
    const alarms = await alarmsOf(async () => { failure = await gatewayOver(name, sink).call(REQUEST).catch((error: unknown) => error); });
    expect(failure).toBeInstanceOf(ProviderCallFailedError);
    expect((failure as ProviderCallFailedError).cause).toMatchObject({ code: "PROVIDER_MODEL_IDENTITY_CHANGED" });
    // The seat caller reads it as a vendor failure and moves the seat to its backup.
    expect(seatFailureCause(failure)).toBe("TRANSPORT_FAILURE");
    // The evidence of what arrived is kept, and the attempt is ledgered FAILED rather than OK.
    expect(sink.artifacts).toHaveLength(1);
    expect(sink.ledger.map(({ outcome }) => outcome)).toEqual(["FAILED"]);
    expect(alarms.map((line) => line.alarm)).toEqual([PROVIDER_MODEL_OTHER_ANSWERED]);
    expect(JSON.stringify(failure)).not.toContain("\"ok\"");
  });

  it("refuses an empty model name", async () => {
    const failure = await gatewayOver("").call(REQUEST).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect(isPlainModelName("")).toBe(false);
    expect(isPlainModelName(42)).toBe(false);
  });

  /**
   * REVIEW ITEM 8 — another model's answer is not a transient fault.
   *
   * The refusal was thrown INSIDE the attempt loop, so the gateway retried it to
   * exhaustion: three attempts, three ledger rows, three artifacts, three real
   * calls. Retrying cannot repair it: the call ends at once, as the vendor's failure.
   */
  it("does not retry another model's answer — one attempt, one ledger row", async () => {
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
          model: "vendor/cheaper-model",
          choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }]
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const failure = await gateway.call({ ...REQUEST, bound: { ...REQUEST.bound, maxAttempts: 3 } })
      .catch((error: unknown) => error);
    warn.mockRestore();
    expect(failure).toBeInstanceOf(ProviderCallFailedError);
    expect(failure).toMatchObject({ attempts: 1, lastLedgerEntryRef: "ledger:1" });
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
