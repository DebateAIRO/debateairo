// Room for a late story's or report's try at the gates (apps/runner/src/late-work-room.ts, migration 0242). Made-up gates.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { previewModelRowForRef, type PreviewGateRemaining } from "@debateai/providers";
import { createLateWorkRoom } from "../../apps/runner/src/late-work-room.js";

const [GLM, HAIKU, QWEN, NANOGPT] = ["preview:fixture-a", "preview:claude-haiku-5-5", "preview:qwen-3-8-flash", "preview:gpt-6-luna-nanogpt"] as const;
const OPEN = { state: "active", windowOpen: true, remainingNanoUsd: 100n, remainingCalls: 5, maxConcurrentCalls: 10, largestReservationNanoUsd: 10n, enabledModels: [] } as unknown as PreviewGateRemaining;
const HALTED = { ...OPEN, state: "halted" } as PreviewGateRemaining;
const subjects = { subjectOf: (ref: string) => { const row = previewModelRowForRef(ref)!; return { model: row.model, vendor: row.provider, gate: row.provider }; } };

function room(over: Readonly<Record<string, PreviewGateRemaining | null>> = {}) {
  const asked: string[] = [];
  const figures: Record<string, PreviewGateRemaining | null> = { deepinfra: OPEN, anthropic: OPEN, openai: OPEN, nanogpt: HALTED, ...over };
  const remaining = Object.fromEntries(Object.entries(figures).map(([gate, figure]) => [gate, async () => {
    asked.push(gate); if (figure === null) throw new Error("unreachable"); return figure; }]));
  return { asked, roomFor: createLateWorkRoom({ subjects, remaining }) };
}

describe("room for a late try", () => {
  it("a gate that serves only an AI that may not be asked is not waited for: shut for good, it holds back no report and no story", async () => {
    const { asked, roomFor } = room();
    expect(await roomFor()).toBe(true);
    expect(asked.sort()).toEqual(["anthropic", "deepinfra", "openai"]);
    expect(await roomFor([GLM, NANOGPT])).toBe(true);
    // DeepInfra's gate serves other AIs: only a debate that needs one of them waits for it.
    const shut = room({ deepinfra: HALTED });
    expect([await shut.roomFor([HAIKU, QWEN]), await shut.roomFor([HAIKU, GLM])]).toEqual([true, false]);
  });

  it("any other gate that is shut, spent, out of calls or silent still holds the try back", async () => {
    for (const anthropic of [HALTED, { ...OPEN, windowOpen: false }, { ...OPEN, remainingCalls: 0 }, { ...OPEN, remainingNanoUsd: 9n }, null] as const) {
      const { roomFor } = room({ anthropic });
      expect([await roomFor(), await roomFor([HAIKU]), await roomFor([GLM])]).toEqual([false, false, true]);
    }
  });

  it("the runner counts room with it, for the reports and for the stories, and leaves such a gate out where a debate goes back in line", () => {
    const runner = readFileSync(new URL("../../apps/runner/src/main.ts", import.meta.url), "utf8");
    expect(runner).toContain("createLateWorkRoom({ subjects: previewCallSubjects(previewGate), remaining: previewGateRemaining })");
    expect(runner.split("lateWorkRoomFor(").length - 1).toBe(3);
    expect(runner).toContain("gates: previewGateNames(previewGate).filter(gateMayBeAsked)");
  });
});
