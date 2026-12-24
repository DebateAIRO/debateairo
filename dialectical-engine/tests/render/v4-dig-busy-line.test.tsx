// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import { DIG_UNDO_MS, readDigUndo } from "../../apps/ui/lib/v4/digUndo.js";
import { advance, buttonNamed, CATALOG, click, harness, mountMap, openPath, panel, PATHS, resetHarness, settle, text, typeInto, unmountMap } from "./v4-debate-harness.js";

/*
 * A dig the server refuses because the AIs are busy, on the owner's map with the real ask hook: only the reads and the ask itself are
 * stand-ins. Once the dig's brief was written its call was counted, so the note says that the dig has not started and nothing about the
 * quota; a dig for which nothing was counted keeps the line that names it.
 */
const createDebate = vi.hoisted(() => vi.fn());
vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));
vi.mock("@/lib/v4/digBrief", async (original) => (await import("./v4-debate-harness.js")).digBriefMock(await original()));
vi.mock("@/lib/api", async (original) => {
  const real = await original<Record<string, unknown> & { contractClient: Record<string, unknown> }>();
  const answers: Record<string, () => Promise<unknown>> = {
    readSensitiveDataConsent: async () => ({ status: "given" }),
    getAskRoom: async () => ({ room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: "PLUS", settings_version: 7 })
  };
  return { ...real, createDebate, contractClient: new Proxy(real.contractClient, { get: (target, key) => answers[String(key)] ?? Reflect.get(target, key) }) };
});

const BUSY = (code: string) => new ContractHttpError("UNPROCESSABLE", 422, `${code}: ${code}`, code);
const NOT_STARTED = "The AIs we need are busy right now. Your dig has not started. Please try again in a few minutes.";

beforeEach(() => {
  vi.useFakeTimers();
  resetHarness();
  createDebate.mockReset();
});
afterEach(async () => {
  await unmountMap();
  vi.useRealTimers();
});

/** "Dig here" on a path (its brief's Start when one opened), the Undo window over: what the dig's note says. */
async function refusedDig(brief: typeof harness.brief, changedTo?: string): Promise<string | null> {
  harness.brief = brief;
  await mountMap();
  await openPath(PATHS.smr);
  await click(buttonNamed(CATALOG["v4.panel.dig"]!, panel()));
  await settle();
  const start = panel().querySelector<HTMLButtonElement>("[data-dig-brief-start]");
  expect(start !== null).toBe(brief !== null);
  if (changedTo !== undefined) await typeInto(panel().querySelector<HTMLTextAreaElement>("[data-dig-brief-edit]")!, changedTo);
  if (start !== null) await click(start);
  await advance(DIG_UNDO_MS + 100);
  await settle();
  expect(createDebate).toHaveBeenCalledTimes(1);
  const result = readDigUndo()[0]?.result;
  const said = result?.kind === "REFUSED" ? result.message : null;
  // The note on the page draws it.
  if (said !== null) expect(text()).toContain(said);
  return said;
}

describe("the AIs are busy when a dig starts", () => {
  it.each(["ASK_PLAN_TIER_MODEL_UNAVAILABLE", "ASK_MODEL_CANDIDATE_UNAVAILABLE"])("from its brief (%s): the dig has not started, and no word of the quota", async (code) => {
    createDebate.mockRejectedValue(BUSY(code));
    expect(await refusedDig("AI")).toBe(NOT_STARTED);
    // The page alone knows it: the ask goes as it went, with only the box its brief was written in, no lane of its own.
    expect(createDebate.mock.calls[0]![8]).toEqual({ beforeStartId: expect.any(String) });
  });

  it.each([["no brief is offered", null], ["no brief could be made", "NONE"]] as const)("%s: today's line", async (_name, brief) => {
    createDebate.mockRejectedValue(BUSY("ASK_PLAN_TIER_MODEL_UNAVAILABLE"));
    expect(await refusedDig(brief)).toBe(CATALOG["v4.askError.aisBusy"]);
  });

  it("no brief could be made and the person changed the question: today's line", async () => {
    createDebate.mockRejectedValue(BUSY("ASK_PLAN_TIER_MODEL_UNAVAILABLE"));
    expect(await refusedDig("NONE", "Could small reactors be built here before 2035?")).toBe(CATALOG["v4.askError.aisBusy"]);
    expect(createDebate.mock.calls[0]![0]).toContain("Could small reactors be built here before 2035?");
  });
});
