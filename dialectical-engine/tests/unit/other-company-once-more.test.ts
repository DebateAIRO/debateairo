// THE ONE MORE TRY of a one-company debate whose last other company just missed a call (apps/runner/src/other-company-once-more.ts), over the
// runner's own book and, where a gate's count matters, over the REAL gate program (offline). The minute is not waited: each case sees what
// is asked while it would run.
import { afterEach, describe, expect, it, vi } from "vitest";
import { TypedDomainError } from "@debateai/kernel";
import { PreviewGateUnsent, PreviewUnbilledRefusal, PreviewVendorRefusedUnbilled, ProviderCallFailedError, ProviderContentUnacceptedError,
  type PreviewGateState, type ProviderCallRequest, type ProviderCallResult, type ProviderGateway } from "@debateai/providers";
import { ONE_MORE_TRY_AFTER_MS, withOneMoreTry } from "../../apps/runner/src/other-company-once-more.js";
import { OTHER_COMPANY_NOT_ASKED, type OtherCompanyCheckers } from "../../apps/runner/src/other-company-checkers.js";
import { gateStateFor, otherCompanyCheckersOf, realGates, type NamedForTest } from "../support/other-company-gates.js";

const HAIKU = "preview:claude-haiku-5-5";
const MIMO = "preview:mimo-v2-6-pro";
const MODEL_OF: Readonly<Record<string, string>> = { [HAIKU]: "claude-haiku-5-5", [MIMO]: "XiaomiMiMo/MiMo-V2.6-Pro" };
const DEBATE = "11111111-1111-4111-8111-111111111111";
const REQUEST = { runId: DEBATE, subjectItemId: "item", callSiteKey: "JUDGE:review:one" } as unknown as ProviderCallRequest;
const RESULT = { content: "{}" } as unknown as ProviderCallResult;
const failed = (cause: unknown): ProviderCallFailedError => new ProviderCallFailedError(cause, 1, "FAILED", "row");
const UNSENT = (): Error => failed(new PreviewGateUnsent());
const endOf = (call: Promise<unknown>): Promise<string> => call.then(() => "ANSWERED", (error: unknown) =>
  error instanceof TypedDomainError && error.code === OTHER_COMPANY_NOT_ASKED ? "NOT_ASKED" : "FAILED");
const turnOver = () => new Promise<void>((resolve) => { setImmediate(resolve); });

let gates: ReturnType<typeof realGates> | undefined;
afterEach(() => { gates?.close(); gates = undefined; });

/** One runner's checkers. `answers`: what each send meets, in order, the last one repeated. A wait ends when the case says so. */
function runner(options: Readonly<{ answers: readonly (() => Error | null)[]; named?: () => readonly NamedForTest[]; readGate?: (gate: string) => Promise<PreviewGateState>;
  stays?: (runId: string) => Promise<boolean> }>) {
  const waits: { ms: number; over: () => void }[] = [];
  const out: string[] = [];
  const sent: string[] = [];
  const seen = new Map<string, number>();
  const back = { answered: (ref: string, leftAt: number) => { seen.set(ref, leftAt + 1); }, droppedOut: (name: string, ref: string) => { if (!out.includes(`${ref} out of ${name}`)) out.push(`${ref} out of ${name}`); } };
  const book = otherCompanyCheckersOf(() => (options.named ?? (() => [named(HAIKU)]))().filter((ai) => !out.includes(`${ai.providerRef} out of ${DEBATE}`))
    .map((ai) => ({ ...ai, seenAt: Math.max(ai.seenAt ?? 1, seen.get(ai.providerRef) ?? 1) })), options.readGate, back);
  const checkers: OtherCompanyCheckers = withOneMoreTry(book, { back, stays: options.stays ?? (async () => true),
    pause: (ms) => new Promise<void>((over) => { waits.push({ ms, over }); }) });
  const providerOf = (ref: string): ProviderGateway => ({ call: async () => {
    const answer = options.answers[Math.min(sent.length, options.answers.length - 1)]!();
    sent.push(ref);
    if (answer !== null) throw answer;
    return RESULT;
  } });
  const ask = (ref = HAIKU, name = DEBATE) => endOf(checkers.inTurn(name, ref, checkers.guarded(name, ref, providerOf(ref))).call(REQUEST));
  /** Until a wait has begun or nothing moves any more: two sends are a second apart. */
  const settle = async (): Promise<void> => { for (let turn = 0; turn < 20; turn += 1) await turnOver(); };
  return { checkers, waits, out, sent, ask, settle, providerOf };
}
const named = (ref: string, seenAt = 1): NamedForTest => ({ providerRef: ref, maker: `maker of ${ref}`, model: MODEL_OF[ref]!, seenAt });
const answers = (): null => null;

describe("the last other company missed a call", () => {
  it("is asked once more after three quarters of a minute; it answers, and stays in the debate", async () => {
    const made = runner({ answers: [UNSENT, answers] });
    const check = made.ask();
    await made.settle();
    expect(made.waits.map(({ ms }) => ms)).toEqual([ONE_MORE_TRY_AFTER_MS]);
    expect(ONE_MORE_TRY_AFTER_MS).toBeLessThan(60_000);
    expect([made.sent, made.out]).toEqual([[HAIKU], []]);
    // While the try is waited for, the AI is still named, so a check that starts now waits for it instead of going to the writers' company.
    expect(made.checkers.askableNow(DEBATE).map((ai) => ai.providerRef)).toEqual([HAIKU]);
    made.waits[0]!.over();
    expect(await check).toBe("ANSWERED");
    expect([made.sent, made.out]).toEqual([[HAIKU, HAIKU], []]);
    expect(made.checkers.askableNow(DEBATE).map((ai) => ai.providerRef)).toEqual([HAIKU]);
  }, 30_000);

  it("missed again: it has dropped out, and the check goes on to the next on the list", async () => {
    const made = runner({ answers: [UNSENT] });
    const check = made.ask();
    await made.settle();
    made.waits[0]!.over();
    expect(await check).toBe("FAILED");
    expect([made.sent.length, made.out, made.checkers.askableNow(DEBATE)]).toEqual([2, [`${HAIKU} out of ${DEBATE}`], []]);
  }, 30_000);

  it("the debate waits once: a later miss passes the check on at once, in a step done after the debate too; another debate has its own wait", async () => {
    const made = runner({ answers: [UNSENT, answers, UNSENT] });
    const first = made.ask();
    await made.settle();
    made.waits[0]!.over();
    expect(await first).toBe("ANSWERED");
    expect(await made.ask()).toBe("FAILED");
    expect(made.waits).toHaveLength(1);
    const later = runner({ answers: [UNSENT] });
    const step = later.ask(HAIKU, `${DEBATE}:a-step`);
    await later.settle();
    expect(later.waits).toHaveLength(1);
    later.waits[0]!.over();
    expect(await step).toBe("FAILED");
    expect(later.out).toEqual([`${HAIKU} out of ${DEBATE}:a-step`]);
  }, 30_000);

  it("the checks of the debate that start or miss during the wait take part in the same try", async () => {
    for (const comesBack of [true, false]) {
      let away = true;
      const made = runner({ answers: [() => (away ? UNSENT() : null)] });
      const first = made.ask();
      await made.settle();
      const later = [made.ask(), made.ask()];
      await made.settle();
      expect([made.sent.length, made.waits.length], String(comesBack)).toEqual([1, 1]);
      away = !comesBack;
      made.waits[0]!.over();
      expect(await Promise.all([first, ...later]), String(comesBack)).toEqual(comesBack ? ["ANSWERED", "ANSWERED", "ANSWERED"] : ["FAILED", "NOT_ASKED", "NOT_ASKED"]);
      expect(made.sent.length, String(comesBack)).toBe(comesBack ? 4 : 2);
      expect(made.waits).toHaveLength(1);
    }
  }, 30_000);

  it("two checks under way together that both miss make one try; it answers, and the other check is asked again", async () => {
    for (const comesBack of [true, false]) {
      const made = runner({ answers: [answers] });
      // The first check is answered, so the next two leave a second apart, and neither has ended when the other leaves.
      const ends: ((error: Error | null) => void)[] = [];
      const slow: ProviderGateway = { call: () => new Promise((over, fails) => { ends.push((error) => { if (error === null) over(RESULT); else fails(error); }); }) };
      const [first, ...both] = [0, 1, 2].map(() => endOf(made.checkers.inTurn(DEBATE, HAIKU, made.checkers.guarded(DEBATE, HAIKU, slow)).call(REQUEST)));
      const underWay = (count: number) => vi.waitFor(() => { expect(ends).toHaveLength(count); }, { timeout: 5_000, interval: 20 });
      await underWay(1);
      ends[0]!(null);
      expect(await first).toBe("ANSWERED");
      await underWay(3);
      ends[1]!(UNSENT());
      ends[2]!(UNSENT());
      await made.settle();
      expect([made.waits.length, made.out], String(comesBack)).toEqual([1, []]);
      made.waits[0]!.over();
      await underWay(4);
      ends[3]!(comesBack ? null : UNSENT());
      if (comesBack) { await underWay(5); ends[4]!(null); }
      expect(await Promise.all(both), String(comesBack)).toEqual(comesBack ? ["ANSWERED", "ANSWERED"] : ["FAILED", "FAILED"]);
      expect([ends.length, made.waits.length], String(comesBack)).toEqual([comesBack ? 5 : 4, 1]);
    }
  }, 30_000);

  it("no wait where another company's AI can be asked, nor for a call that was sent and not answered, an answer nobody can use, money, or a place at the gate", async () => {
    const two = runner({ answers: [UNSENT], named: () => [named(HAIKU), named(MIMO)] });
    expect(await two.ask()).toBe("FAILED");
    expect([two.waits, two.out]).toEqual([[], [`${HAIKU} out of ${DEBATE}`]]);
    for (const error of [failed(new Error("no answer in time")), new ProviderContentUnacceptedError(2, "SCHEMA_FAILED", "[]", "artifact", "row"),
      new TypedDomainError("DAILY_COST_ENVELOPE_REACHED", "no money"), failed(new PreviewUnbilledRefusal("CONCURRENCY_LIMIT_REACHED"))]) {
      const made = runner({ answers: [() => error] });
      expect(await made.ask(), String(error)).toBe("FAILED");
      expect(made.waits, String(error)).toEqual([]);
    }
    const busy = runner({ answers: [() => failed(new PreviewVendorRefusedUnbilled("PROVIDER_REFUSED_UNBILLED")), answers] });
    const check = busy.ask();
    await busy.settle();
    busy.waits[0]!.over();
    expect(await check).toBe("ANSWERED");
  }, 30_000);

  it("nothing is sent again for a debate its person deleted meanwhile, nor when that cannot be read", async () => {
    for (const stays of [async () => false, async () => { throw new Error("down"); }]) {
      const asked: string[] = [];
      const made = runner({ answers: [UNSENT, answers], stays: (runId) => { asked.push(runId); return stays(); } });
      const check = made.ask(HAIKU, `${DEBATE}:a-step`);
      await made.settle();
      made.waits[0]!.over();
      expect(await check).toBe("FAILED");
      expect([made.sent.length, asked]).toEqual([1, [DEBATE]]);
      expect(made.out).toEqual([`${HAIKU} out of ${DEBATE}:a-step`]);
    }
  }, 30_000);

  it("the debate's money ends before the try: that is what the check meets, and the company is still in the debate", async () => {
    const wall = new TypedDomainError("DAILY_COST_ENVELOPE_REACHED", "no money");
    const made = runner({ answers: [UNSENT, () => wall] });
    const check = made.checkers.guarded(DEBATE, HAIKU, made.providerOf(HAIKU)).call(REQUEST).catch((error: unknown) => error);
    await made.settle();
    made.waits[0]!.over();
    expect(await check).toBe(wall);
    expect(made.out).toEqual([]);
  }, 30_000);

  it("the try is held to the gate's count: at most the one call that was missed", async () => {
    for (const [unsent, sent] of [[1, 2], [2, 1], [4, 1]] as const) {
      let counted = 0;
      const made = runner({ answers: [UNSENT], readGate: async (gate) => gateStateFor(gate, { unsent: counted }) });
      const check = made.ask();
      await made.settle();
      counted = unsent;
      made.waits[0]!.over();
      expect(await check).toBe("FAILED");
      expect(made.sent.length, String(unsent)).toBe(sent);
      expect(made.out).toHaveLength(1);
    }
  }, 30_000);
});

it("a company that stays away, wanted by twenty checks of each of three debates: its gate counts two at most and stays open", async () => {
  gates = realGates();
  const book = otherCompanyCheckersOf(() => [named(HAIKU)], gates.readGate);
  let waits = 0;
  const checkers = withOneMoreTry(book, { back: { droppedOut: () => undefined }, stays: async () => true,
    // Longer than a gate's answer may be old.
    pause: () => { waits += 1; return new Promise((over) => { setTimeout(over, 1_200); }); } });
  const away: ProviderGateway = { call: async () => { await gates!.call("anthropic", MODEL_OF[HAIKU]!, false); throw UNSENT(); } };
  await Promise.all(["a", "b", "c"].flatMap((name) => Array.from({ length: 20 }, () => endOf(checkers.inTurn(name, HAIKU, checkers.guarded(name, HAIKU, away)).call(REQUEST)))));
  expect(waits).toBeGreaterThan(0);
  expect(gates.sent.anthropic.length).toBeLessThanOrEqual(2);
  expect(await gates.figures("anthropic")).toEqual({ state: "active", reason: null, count: 2 });
}, 60_000);
