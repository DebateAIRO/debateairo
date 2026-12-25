/**
 * Whether a debate that finds too few companies' AIs at its first pickup may go back in line (apps/runner/src/back-in-line.ts): only where
 * the gates bring their own counts back. The pickup itself, with its job and its place, on a real database:
 * tests/integration/one-company-pickup.test.ts and waiting-for-ais-0294.test.ts.
 */
import { describe, expect, it } from "vitest";
import { TypedDomainError } from "@debateai/kernel";
import type { PreviewGateState } from "@debateai/providers";
import { backInLineStop, createBackInLine, GONE_AT_PICKUP, isBackInLineStop, NEVER_ASKED_AGAIN, unresolvedAtPickup } from "../../apps/runner/src/back-in-line.js";

const AT = new Date("2026-12-01T10:00:00.000Z");
const JOB = Object.freeze({ runId: "11111111-1111-4111-8111-111111111111", workItemId: "22222222-2222-4222-8222-222222222222", workerId: "runner:one" });
/** What each gate says of its own calls; null: it does not answer. */
function line(gates: Readonly<Record<string, object | null>>, written = true) {
  const asked: unknown[] = [];
  const way = createBackInLine({ gates: Object.keys(gates), clock: () => AT,
    readGate: async (gate) => {
      const said = gates[gate];
      if (said === null) throw new Error("test: no answer");
      return said as PreviewGateState;
    },
    line: { returnToLine: async (job) => { asked.push(job); return written; } } });
  return { way, asked };
}
const CLEARS = { trials: { clearsFrom: 1 } };

describe("a debate that finds too few companies' AIs at its first pickup", () => {
  it("goes back in line where every gate that answers brings its count back by itself, or none can be asked", async () => {
    for (const gates of [{ a: CLEARS, b: CLEARS }, { a: CLEARS, b: null }, { a: null, b: null }]) {
      const { way, asked } = line(gates);
      expect(await way.returnToLine(JOB)).toBe(true);
      expect(asked).toEqual([{ ...JOB, at: AT }]);
    }
  });

  it("is stopped as before, and the line never asked, where a gate leaves its count standing", async () => {
    for (const older of [{}, { trials: {} }, { trials: { clearsFrom: 4 } }]) {
      const { way, asked } = line({ a: CLEARS, b: older });
      expect(await way.returnToLine(JOB)).toBe(false);
      expect(asked).toEqual([]);
    }
  });

  it("is stopped as before when the line has no place for it", async () => {
    expect(await line({ a: CLEARS }, false).way.returnToLine(JOB)).toBe(false);
  });

  it("ends its copy with a stop of its own, which no other error is; an AI that is gone from the release is not one that comes back", () => {
    expect(isBackInLineStop(backInLineStop())).toBe(true);
    for (const other of [new TypedDomainError("RUN_MONTH_PAUSED", "test"), new Error("RUN_BACK_IN_LINE"), null]) expect(isBackInLineStop(other)).toBe(false);
    expect([...GONE_AT_PICKUP]).toEqual(["CLAIM_GATEWAY_UNRESOLVED", "CLAIM_MODEL_IDENTITY_CHANGED", "PROVIDER_PROBE_NOT_ON_REGISTER"]);
  });

  it("only an AI that may not be asked never comes back at all: one whose address the server's list lacks today may stand there again", () => {
    expect(["openai/gpt-6-luna", "Qwen/Qwen3.8-Flash"].map(unresolvedAtPickup)).toEqual([NEVER_ASKED_AGAIN, NEVER_ASKED_AGAIN]);
    expect(["gpt-6-luna", "zai-org/GLM-5.3-Flash", "a-local-model", undefined].map(unresolvedAtPickup)).toEqual(Array(4).fill("CLAIM_GATEWAY_UNRESOLVED"));
  });
});
