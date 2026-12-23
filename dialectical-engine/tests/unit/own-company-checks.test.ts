// HOW A ONE-COMPANY DEBATE ASKS ITS OWN COMPANY'S AIs TO CHECK (apps/runner/src/own-company-checks.ts), over the REAL gate program (offline): a
// company with three models A, B and C behind one gate. Another model than the writer's adds at most one undelivered call a debate, none
// while the gate counts one; the last one left keeps one resend, shared by every debate; and no check is ever the call that closes the gate.
import { afterEach, describe, expect, it } from "vitest";
import { PreviewGateUnsent, ProviderCallFailedError, type ProviderCallRequest, type ProviderCallResult, type ProviderGateway } from "@debateai/providers";
import { checkNotDelivered, createOwnCompanyChecks, type CompanyChecksOfDebate } from "../../apps/runner/src/own-company-checks.js";
import { gateStateFor, realGates } from "../support/other-company-gates.js";

// The gate serves these three; that one company makes them all is made up.
const MODEL: Readonly<Record<string, string>> = { A: "deepseek-ai/DeepSeek-V4.1-Flash-1017", B: "XiaomiMiMo/MiMo-V2.6-Pro", C: "Qwen/Qwen3.8-Flash" };
const subjects = { subjectOf: (ref: string) => ({ model: MODEL[ref]!, vendor: "deepinfra", gate: "deepinfra" }) } as never;
const RESULT = { content: "{}" } as unknown as ProviderCallResult;
const unsent = () => new ProviderCallFailedError(new PreviewGateUnsent(), 1, "FAILED", "row");
/** A check of a point `writer` wrote (`check`) or of an answer (`answer`), or any other call. */
const check = (writer: string) => ({ callSiteKey: `check:${writer}` }) as unknown as ProviderCallRequest;
const answer = (writer: string) => ({ callSiteKey: `answer:${writer}` }) as unknown as ProviderCallRequest;
const OTHER_CALL = { callSiteKey: "write" } as unknown as ProviderCallRequest;
const checkOf = (request: ProviderCallRequest) => {
  const [, kind, writerRef] = /^(check|answer):(.)$/u.exec(request.callSiteKey) ?? [];
  return writerRef === undefined ? null : { writerRef, writerIsLast: kind === "answer" };
};

let gates: ReturnType<typeof realGates>;
afterEach(() => { gates?.close(); });

function world(down: ReadonlySet<string>, over: Partial<Parameters<typeof createOwnCompanyChecks>[0]> = {}) {
  gates = realGates();
  const sent: string[] = [];
  let most = 0;
  const waits: number[] = [];
  const book = createOwnCompanyChecks({ subjects, readGate: gates.readNow, sleep: async (ms) => { waits.push(ms); }, ...over });
  const through = (ref: string): ProviderGateway => ({ call: async (request) => {
    sent.push(ref);
    expect(request.undeliveredOnce).toBe(checkOf(request) === null ? undefined : true);
    const answered = await gates.call("deepinfra", MODEL[ref]!, !down.has(ref));
    most = Math.max(most, (await gates.figures("deepinfra")).count);
    if (answered !== "ANSWERED") throw unsent();
    return RESULT;
  } });
  const ask = (debate: CompanyChecksOfDebate, ref: string, request: ProviderCallRequest) => debate.inTurn(ref, debate.guarded(ref, through(ref))).call(request)
    .then(() => "ANSWERED", (error: unknown) => error instanceof ProviderCallFailedError && error.cause instanceof PreviewGateUnsent ? "NOT_REACHED"
      : checkNotDelivered(error as ProviderCallFailedError) ? "NOT_SENT" : String(error));
  /** A debate of `refs`: the runner guards each of its AIs when the debate starts. */
  const debate = (refs = "ABC"): CompanyChecksOfDebate => {
    const one = book.ofDebate(checkOf);
    for (const ref of refs) one.guarded(ref, through(ref));
    return one;
  };
  return { book, debate, ask, sent, waits, most: () => most };
}

describe("another model than the writer's", () => {
  it("is sent once when it cannot be delivered, however many checks want it at once; then it is passed over in that debate", async () => {
    const { debate, ask, sent, most } = world(new Set(["B"]));
    const one = debate();
    const ends = await Promise.all(Array.from({ length: 12 }, () => ask(one, "B", check("A"))));
    expect([ends.filter((end) => end === "NOT_REACHED").length, ends.filter((end) => end === "NOT_SENT").length, sent.length, most()]).toEqual([1, 11, 1, 1]);
    expect(one.passedOver("B", "A")).toBe(true);
    // The model answering another call does not bring it back in this debate; a new debate may ask it.
    expect(await ask(one, "A", OTHER_CALL)).toBe("ANSWERED");
    expect([one.passedOver("C", "A"), one.passedOver("A", "C"), one.passedOver("A", "A")]).toEqual([false, false, false]);
  });

  it("two of three models out of reach: one undelivered call each, never two in a row, and none of the second while the gate counts the first", async () => {
    const { debate, ask, sent, most } = world(new Set(["B", "C"]));
    const one = debate();
    expect(await ask(one, "B", check("A"))).toBe("NOT_REACHED");
    expect(await ask(one, "C", check("A"))).toBe("NOT_SENT");
    expect(await ask(one, "A", check("A"))).toBe("ANSWERED");
    await new Promise((resolve) => { setTimeout(resolve, 1_150); });
    expect(await ask(one, "C", check("A"))).toBe("NOT_REACHED");
    expect(await ask(one, "A", check("A"))).toBe("ANSWERED");
    for (let again = 0; again < 5; again += 1) for (const ref of ["B", "C"]) expect(await ask(one, ref, check("A"))).toBe("NOT_SENT");
    expect([sent, most()]).toEqual([["B", "A", "C", "A"], 1]);
  });

  it("is not asked while the gate counts an undelivered call or is closed, and is asked when the gate cannot be read", async () => {
    for (const [state, end] of [[gateStateFor("deepinfra", { unsent: 1 }), "NOT_SENT"], [gateStateFor("deepinfra", { state: "halted" }), "NOT_SENT"],
      [gateStateFor("deepinfra", { windowOpen: false }), "NOT_SENT"], [gateStateFor("deepinfra"), "ANSWERED"], [null, "ANSWERED"]] as const) {
      const { debate, ask } = world(new Set(), { readGate: async () => { if (state === null) throw new Error("no answer"); return state; } });
      expect(await ask(debate(), "B", check("A"))).toBe(end);
      gates.close();
    }
  });

  it("another company's undelivered call at the same gate holds it back at once, before the gate's own answer can show it", async () => {
    let now = 1_000_000;
    const { book, debate, ask } = world(new Set(), { now: () => now, readGate: async () => gateStateFor("deepinfra") });
    const one = debate();
    book.undelivered("C");
    expect(await ask(one, "B", check("A"))).toBe("NOT_SENT");
    now += 1_100;
    expect(await ask(one, "B", check("A"))).toBe("ANSWERED");
  });

  it("a model that wrote the point itself: once unreached in this debate it is not asked again, although it answers other calls; the next checks its words even while the gate counts", async () => {
    const down = new Set(["B"]);
    const { debate, ask, sent } = world(down);
    const one = debate("AB");
    // The other model's check is not sent while the gate counts a call, so the writer's own model is asked, once.
    await gates.alreadyAt("deepinfra", MODEL.C!, 1);
    expect([await ask(one, "A", check("B")), await ask(one, "B", check("B")), sent]).toEqual(["NOT_SENT", "NOT_REACHED", ["B"]]);
    expect(await ask(one, "A", check("B"))).toBe("ANSWERED");
    down.clear();
    expect(await ask(one, "B", OTHER_CALL)).toBe("ANSWERED");
    expect([await ask(one, "B", check("B")), await ask(one, "B", check("A"))]).toEqual(["NOT_SENT", "NOT_SENT"]);
    expect(sent).toEqual(["B", "A", "B"]);
  });
});

describe("the last one left", () => {
  it("keeps its one resend after a minute; out of reach, it is asked for no check until it answers, or ten minutes passed", async () => {
    let now = 1_000_000;
    const down = new Set(["A"]);
    const { debate, ask, sent, waits, most } = world(down, { now: () => now });
    const [one, two] = [debate("A"), debate("A")];
    const ends = await Promise.all([one, two].flatMap((debateOf) => Array.from({ length: 6 }, () => ask(debateOf, "A", check("A")))));
    expect(ends.filter((end) => end === "NOT_REACHED").length).toBeLessThanOrEqual(2);
    expect(sent.length).toBeLessThanOrEqual(3);
    expect(most()).toBeLessThanOrEqual(3);
    expect(waits).toEqual([60_000]);
    const before = sent.length;
    expect(await ask(debate("A"), "A", check("A"))).toBe("NOT_SENT");
    down.clear();
    expect([await ask(one, "A", OTHER_CALL), await ask(one, "A", check("A"))]).toEqual(["ANSWERED", "ANSWERED"]);
    expect(sent.length).toBe(before + 2);
    down.add("A");
    expect(await ask(one, "A", check("A"))).toBe("NOT_REACHED");
    now += 600_000;
    down.clear();
    expect(await ask(one, "A", check("A"))).toBe("ANSWERED");
  });

  it("one undelivered call, then the company is back: the check is answered by the resend", async () => {
    const down = new Set(["A"]);
    const { debate, ask, sent } = world(down, { sleep: async () => { down.clear(); } });
    expect([await ask(debate("A"), "A", check("A")), sent]).toEqual(["ANSWERED", ["A", "A"]]);
  });

  it("while the writer's own model cannot be reached, another model is the last one left: it is asked although the gate counts a call", async () => {
    const { debate, ask, sent } = world(new Set(["B"]));
    const one = debate();
    expect(await ask(one, "B", OTHER_CALL)).toBe("NOT_REACHED");
    expect([one.passedOver("A", "B"), await ask(one, "A", check("B")), sent]).toEqual([false, "ANSWERED", ["B", "A"]]);
  });

  it("no check is sent, first or again, that could close the gate; the gate at three takes one, at four none", async () => {
    for (const [counted, sends] of [[2, 2], [3, 1], [4, 0]] as const) {
      const { debate, ask, sent } = world(new Set(["A"]));
      await gates.alreadyAt("deepinfra", MODEL.C!, counted);
      expect(await ask(debate("A"), "A", check("A")), String(counted)).toBe(sends === 0 ? "NOT_SENT" : "NOT_REACHED");
      expect([sent.length, await gates.figures("deepinfra")], String(counted)).toMatchObject([sends, { state: "active", count: 4 }]);
      gates.close();
    }
  });

  it("the writer of an answer is the last one whoever was not sent before it: it keeps its resend", async () => {
    const down = new Set(["A"]);
    const { debate, ask, sent } = world(down, { sleep: async () => { down.clear(); } });
    await gates.alreadyAt("deepinfra", MODEL.C!, 1);
    const one = debate("AB");
    expect([await ask(one, "B", answer("A")), await ask(one, "A", answer("A")), sent]).toEqual(["NOT_SENT", "ANSWERED", ["A", "A"]]);
  });
});
