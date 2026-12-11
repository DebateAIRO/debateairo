// tests/unit/failed-steps-routes.test.ts
// 0196's Team page "Failed steps" over HTTP, on fake ports: only the Owner reads or acts; "Try again" opens the attempt the dig's last
// step needs (its contribution and check, or the climb above it), with the independent alert, and only with the team tools unlocked;
// "Try again with…" takes a writer and a checker from the dig's own panel only, never the same one for both. Data is made up.
import { describe, expect, it } from "vitest";
import { DigRetryRequestSchema, type FailedDigStep } from "@debateai/contract";
import { FailedStepsHttpError, registerFailedStepRoutes, retryStepOf } from "../../apps/api/src/staff/failed-steps.js";

const DIG = "d1000000-0000-4000-8000-000000000001";
const step = (over: Partial<FailedDigStep> = {}): FailedDigStep => ({
  dig_run_id: DIG, debate_run_id: "d2000000-0000-4000-8000-000000000002", publication_ref: "d3000000-0000-4000-8000-000000000003", position_ref: "b1",
  pseudonym: "name-1", contributed_at: "2026-11-29T13:25:05.180Z", outcome: "UNAVAILABLE", checked_at: "2026-11-29T13:29:30.100Z",
  levels: [{ update_id: "d4000000-0000-5000-8000-000000000004", step: 0, attempt: 1, taken_at: "2026-11-29T13:29:30.054Z", outcome: "FAILED",
    failure_code: "PATH_REWRITE_INPUT_UNREAD", recorded_at: "2026-11-29T13:29:30.091Z", rounds: 0, writer: null, checker: null }],
  answers: [], attempts: [], failed_calls: [], charged: {}, panel: ["ref-haiku", "ref-glm", "ref-deepseek"], ...over
});

function world(input: Readonly<{ designation?: string; unlocked?: boolean; listed?: FailedDigStep[] }> = {}) {
  const handlers = new Map<string, (request: unknown, reply: unknown) => Promise<unknown>>();
  const retries: unknown[] = [];
  const alerts: unknown[] = [];
  const authentication = { context: { userId: "u", staffId: "s", designation: input.designation ?? "OWNER" }, baseSession: { tokenHash: "t" } };
  registerFailedStepRoutes((method, path, handler) => { handlers.set(`${method} ${path}`, handler as never); },
    () => ({ repository: { readList: async () => input.listed ?? [step()], retry: async (value) => { retries.push(value); return { outcome: "OPENED" as const, attempt: 2 }; } } }),
    () => ({ requireCapability: async () => undefined }) as never,
    () => ({ mutation: async (value: unknown) => { alerts.push(value); return { schema: "staff-alert-v1" } as never; } }),
    () => authentication as never, async () => input.unlocked ?? true);
  const reply = { header: () => reply };
  const call = (key: string, request: object = {}) => handlers.get(key)!({ params: {}, body: {}, ...request }, reply);
  return { call, retries, alerts };
}
const retryBody = (over: object = {}) => ({ operation_id: "d5000000-0000-4000-8000-000000000005", writer_ref: null, checker_ref: null, ...over });

describe("the Owner's failed steps", () => {
  it("lists them for the Owner and for nobody else", async () => {
    expect(await world().call("GET /v1/admin/failed-steps")).toEqual({ steps: [step()] });
    await expect(world({ designation: "MEMBER" }).call("GET /v1/admin/failed-steps")).rejects.toMatchObject({ status: 403, code: "STAFF_REQUEST_REFUSED" });
  });

  it("a dig re-checked after its owner's version shows its round turns as their round and try; one step the page cannot read never empties the list", async () => {
    const round = { ...step().levels[0]!, update_id: "d4000000-0000-5000-8000-000000000006", attempt: 103, failure_code: "DIG_ROUND_UNWRITTEN" };
    const listed = step({ levels: [step().levels[0]!, round] });
    const broken = { ...step({ dig_run_id: "d1000000-0000-4000-8000-000000000009" }), position_ref: "x".repeat(400) };
    const page = await world({ listed: [listed, broken as FailedDigStep] }).call("GET /v1/admin/failed-steps") as { steps: FailedDigStep[] };
    expect(page.steps.map((one) => one.dig_run_id)).toEqual([DIG]);
    expect(page.steps[0]!.levels.map((level) => [level.round, level.attempt])).toEqual([[undefined, 1], [2, 2]]);
    // A dig with many turns (rounds and their tries, levels above) stays on the list whole.
    const many = step({ levels: Array.from({ length: 70 }, (_, at) => ({ ...step().levels[0]!, update_id: `d4000000-0000-5000-8000-${String(at).padStart(12, "0")}`,
      attempt: 102 + at })) });
    const long = await world({ listed: [many] }).call("GET /v1/admin/failed-steps") as { steps: FailedDigStep[] };
    expect(long.steps[0]!.levels).toHaveLength(70);
    // Try again works on it from the tab: its contribution, as for any check that could not finish.
    const here = world({ listed: [listed] });
    expect(await here.call("POST /v1/admin/failed-steps/:dig/retry", { params: { dig: DIG }, body: retryBody() })).toEqual({ outcome: "OPENED", attempt: 2 });
    expect(here.retries).toEqual([expect.objectContaining({ step: "CONTRIBUTION" })]);
  });

  it("Try again: the attempt the step needs, with the alert, as a change under TEAM_GRANT", async () => {
    const here = world();
    expect(await here.call("POST /v1/admin/failed-steps/:dig/retry", { params: { dig: DIG }, body: retryBody() })).toEqual({ outcome: "OPENED", attempt: 2 });
    expect(here.retries).toEqual([expect.objectContaining({ runId: DIG, step: "CONTRIBUTION", writerRef: null, checkerRef: null, operationId: retryBody().operation_id })]);
    expect(here.alerts).toEqual([expect.objectContaining({ event: "GRANT", reason: { code: "SECURITY_RESPONSE" } })]);
  });

  it("Try again with…: models from the dig's panel only, never one for both; locked team tools change nothing", async () => {
    const here = world();
    await here.call("POST /v1/admin/failed-steps/:dig/retry", { params: { dig: DIG }, body: retryBody({ writer_ref: "ref-glm", checker_ref: "ref-haiku" }) });
    expect(here.retries).toEqual([expect.objectContaining({ writerRef: "ref-glm", checkerRef: "ref-haiku" })]);
    await expect(here.call("POST /v1/admin/failed-steps/:dig/retry", { params: { dig: DIG }, body: retryBody({ writer_ref: "ref-other" }) }))
      .rejects.toMatchObject({ status: 422 });
    expect(DigRetryRequestSchema.safeParse(retryBody({ writer_ref: "ref-glm", checker_ref: "ref-glm" })).success).toBe(false);
    const locked = world({ unlocked: false });
    await expect(locked.call("POST /v1/admin/failed-steps/:dig/retry", { params: { dig: DIG }, body: retryBody() }))
      .rejects.toEqual(new FailedStepsHttpError(503, "STAFF_ALERT_UNAVAILABLE"));
    expect(locked.retries).toEqual([]);
  });

  it("which attempt a step needs: its contribution and check when it ended UNAVAILABLE; the climb when it is on the page and a step above or its answer failed; nothing otherwise", () => {
    expect(retryStepOf(step())).toBe("CONTRIBUTION");
    expect(retryStepOf(step({ outcome: "ALLOWED", answers: [{ update_id: "d6000000-0000-5000-8000-000000000006", outcome: "FAILED", failure_code: "MAIN_ANSWER_CHECK_UNAVAILABLE", recorded_at: "2026-11-29T14:00:00.000Z" }] }))).toBe("CLIMB");
    expect(retryStepOf(step({ outcome: null }))).toBeNull();
    expect(retryStepOf(step({ outcome: "ALLOWED" }))).toBeNull();
  });
});
