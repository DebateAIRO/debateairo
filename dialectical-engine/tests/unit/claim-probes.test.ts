// The small calls of a pickup (claim-probes.ts): shared by the pickups that want the same AI at the same moment, held back by the gate's count, and
// sent again after a while. What they do to a real gate when many leave at once is in refused-at-once-ordinary.test.ts.
import { describe, expect, it } from "vitest";
import { PreviewGateUnsent, PreviewUnbilledRefusal, type PreviewGateState } from "@debateai/providers";
import { createClaimProbes } from "../../apps/runner/src/claim-probes.js";
import { createGateBook } from "../../apps/runner/src/gate-book.js";
import { gateStateFor } from "../support/other-company-gates.js";

const GATE = "deepinfra";
function world(state: () => PreviewGateState) {
  let now = 1_000_000;
  const book = createGateBook({ readGate: async () => state(), now: () => now });
  const sent: string[] = [];
  const probes = createClaimProbes({ book, now: () => now });
  const ask = (name: string, answer: () => Promise<Response> = async () => new Response("{}")) =>
    probes.fetchAt(GATE, async () => { sent.push(name); return answer(); })("http://gate.test");
  return { book, probes, sent, ask, later: (ms: number) => { now += ms; } };
}

describe("the small calls of a pickup", () => {
  it("pickups that want the same AI at the same moment share one question; the next one asks again", async () => {
    const { probes } = world(() => gateStateFor(GATE));
    let asked = 0;
    let answer = (): void => undefined;
    const observe = () => { asked += 1; return new Promise<number>((resolve) => { answer = () => { resolve(asked); }; }); };
    const first = [probes.shared("a", observe), probes.shared("a", observe), probes.shared("a", observe)];
    expect(asked).toBe(1);
    answer();
    expect(await Promise.all(first)).toEqual([1, 1, 1]);
    const next = probes.shared("a", observe);
    answer();
    expect(await next).toBe(2);
  });

  it("one that failed is not kept for the next pickup", async () => {
    const { probes } = world(() => gateStateFor(GATE));
    await expect(probes.shared("a", async () => { throw new Error("lost"); })).rejects.toThrow("lost");
    expect(await probes.shared("a", async () => "answered")).toBe("answered");
  });

  it("nothing is sent to a gate that counts three until five minutes after the last loss; then one is, and it can bring the count back", async () => {
    let unsent = 2;
    const { book, sent, ask, later } = world(() => gateStateFor(GATE, { unsent }));
    await expect(ask("lost", async () => { unsent = 3; throw new PreviewGateUnsent(); })).rejects.toBeInstanceOf(PreviewGateUnsent);
    await expect(ask("held")).rejects.toBeInstanceOf(PreviewUnbilledRefusal);
    later(299_000);
    await expect(ask("held still")).rejects.toBeInstanceOf(PreviewUnbilledRefusal);
    later(1_000);
    expect((await ask("sent")).ok).toBe(true);
    expect(sent).toEqual(["lost", "sent"]);
    expect(book.answeredAt(GATE)).toBeGreaterThan(book.lostAt(GATE));
  });

  it("at a count of two it is sent, and a gate that takes no calls is left to refuse by itself", async () => {
    let state = gateStateFor(GATE, { unsent: 2 });
    const { sent, ask } = world(() => state);
    await expect(ask("at two", async () => { throw new PreviewGateUnsent(); })).rejects.toThrow();
    state = gateStateFor(GATE, { unsent: 5, state: "halted" });
    await ask("at a closed gate");
    expect(sent).toEqual(["at two", "at a closed gate"]);
  });
});
