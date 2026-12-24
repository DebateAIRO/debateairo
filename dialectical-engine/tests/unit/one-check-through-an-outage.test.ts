// ONE CHECK ASKED AGAIN AT EVERY PASS OF A SWEEP, WHILE ITS COMPANY CANNOT BE REACHED (apps/runner/src/checks-spare-gates.ts), over the REAL gate
// program (offline), which closes at five undelivered calls in a row: the runner stops sending long before that.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STRUCTURE_REPAIR_CALL_SITE_PREFIX } from "@debateai/kernel";
import { PreviewGateUnsent, ProviderCallFailedError, previewModelRowForRef, type ProviderCallRequest, type ProviderCallResult, type ProviderGateway } from "@debateai/providers";
import { createChecksSpareGates } from "../../apps/runner/src/checks-spare-gates.js";
import { createGateBook } from "../../apps/runner/src/gate-book.js";
import { checkNotDelivered } from "../../apps/runner/src/own-company-checks.js";
import { gateStateFor, realGates } from "../support/other-company-gates.js";

const REF = "preview:deepseek-v4-1-flash-1017";
/** Another company's AI behind the same gate. */
const BESIDE = "preview:mimo-v2-6-pro";
const modelOf = (ref: string) => previewModelRowForRef(ref)!.model;
const subjects = { subjectOf: (ref: string) => ({ model: modelOf(ref), vendor: "deepinfra", gate: "deepinfra" }) };
const RESULT = { content: "{}" } as unknown as ProviderCallResult;
const CHECK = { callSiteKey: "JUDGE:review:n1" } as unknown as ProviderCallRequest;
const RESCUE = { callSiteKey: `${STRUCTURE_REPAIR_CALL_SITE_PREFIX}JUDGE` } as unknown as ProviderCallRequest;
const MINUTE = 60_000;

/** Questions to the real gate that are not answered yet. */
let unanswered = 0;
const answered = <T>(question: Promise<T>): Promise<T> => {
  unanswered += 1;
  return question.finally(() => { unanswered -= 1; });
};
/** Until the gate has answered everything it was asked and the runner has done all it does with that: from there only the clock brings anything new. */
const quiet = async (): Promise<void> => {
  for (let calm = 0; calm < 2; calm = unanswered === 0 ? calm + 1 : 0) await new Promise((resolve) => { setImmediate(resolve); });
};
/**
 * The test's own clock, the runner's and the gate's too: it goes from one timer to the next, and only once all is quiet. So nothing here
 * depends on how fast the machine is, and the rule's minutes are whole ones.
 */
const during = async <T>(work: Promise<T>): Promise<T> => {
  let ended = false;
  const end = (): void => { ended = true; };
  work.then(end, end);
  for (;;) {
    await quiet();
    if (ended) return work;
    if (vi.getTimerCount() === 0) throw new Error("it waits for nothing the clock brings");
    await vi.advanceTimersToNextTimerAsync();
  }
};
const passes = (milliseconds: number): Promise<void> => during(new Promise((resolve) => { setTimeout(resolve, milliseconds); }));
type ReadGate = (gate: string) => Promise<ReturnType<typeof gateStateFor>>;

let gates: ReturnType<typeof realGates>;
vi.setConfig({ testTimeout: 60_000 });
beforeEach(() => { unanswered = 0; vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }); });
afterEach(() => { vi.useRealTimers(); gates?.close(); });

/** `newsAfter`: how long the runner hears later of what its gate counted. */
function world(over: { down?: boolean; readGate?: ReadGate; newsAfter?: number; sleep?: (ms: number) => Promise<void>; stays?: (runId: string) => Promise<boolean> } = {}) {
  gates = realGates();
  const company = { down: over.down ?? false, beside: false };
  const sent: ProviderCallRequest[] = [];
  const waits: number[] = [];
  let lost = 0;
  let most = 0;
  const book = createGateBook({ readGate: over.readGate ?? ((gate) => answered(gates.readGate(gate))) });
  const guard = createChecksSpareGates({ subjects, book, ...(over.stays === undefined ? {} : { stays: over.stays }), sleep: over.sleep ?? (async (ms) => {
    waits.push(ms);
    await new Promise((resolve) => { setTimeout(resolve, ms); });
  }) });
  const vendorOf = (ref: string): ProviderGateway => ({ call: async (request) => {
    sent.push(request);
    const reached = !(ref === REF ? company.down : company.beside);
    const told = await answered(gates.call("deepinfra", modelOf(ref), reached));
    most = Math.max(most, (await answered(gates.figures("deepinfra"))).count);
    if (over.newsAfter !== undefined) await new Promise((resolve) => { setTimeout(resolve, over.newsAfter); });
    if (told === "ANSWERED") return RESULT;
    if (!reached) lost += 1;
    throw new ProviderCallFailedError(new PreviewGateUnsent(), 1, "FAILED", "row");
  } });
  const gateway = guard.gateway(REF, vendorOf(REF));
  const beside = guard.gateway(BESIDE, vendorOf(BESIDE));
  const ask = (request = CHECK, through = gateway) => through.call(request).then(() => "ANSWERED", (error: unknown) =>
    error instanceof ProviderCallFailedError && error.cause instanceof PreviewGateUnsent ? "NOT_REACHED"
      : error instanceof ProviderCallFailedError && checkNotDelivered(error) ? "NOT_SENT" : String((error as { code?: unknown }).code ?? error));
  return { ask, company, sent, waits, gateway, beside, guard, vendorOf, book, lost: () => lost, most: () => most };
}

describe("one dig's check asked again at every pass of its sweep, through an outage", () => {
  for (const [name, request] of [["a review", CHECK], ["the rescue of a reply", RESCUE]] as const) {
    it(`(${name}): two hours of a pass a minute, the gate's own calls lost too: at most a few calls leave, and the gate never counts four through them`, async () => {
      const { ask, company, sent, most } = world({ down: true });
      expect(await during(ask())).toBe("NOT_REACHED");
      for (let pass = 0; pass < 120; pass += 1) {
        const got = await during(ask(request));
        expect(["NOT_REACHED", "NOT_SENT"]).toContain(got);
        await passes(MINUTE);
      }
      expect(most()).toBeLessThanOrEqual(3);
      expect(sent.length).toBeLessThanOrEqual(6);
      company.down = false;
    }, 120_000);
  }
});
