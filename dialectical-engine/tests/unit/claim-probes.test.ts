// The small calls of a pickup (claim-probes.ts): shared by the pickups that want the same AI at the same moment, and let through by the rule of a
// person's press. What they do to a real gate when many leave at once is in refused-at-once-ordinary.test.ts.
import { describe, expect, it } from "vitest";
import { PERSON_GATE, PersonGateHeld, PreviewGateUnsent, previewModelRowForRef } from "@debateai/providers";
import { createClaimProbes } from "../../apps/runner/src/claim-probes.js";
import { createGateBook } from "../../apps/runner/src/gate-book.js";
import { gateStateFor, realGates } from "../support/other-company-gates.js";

const GATE = "deepinfra";
const THERE = async (): Promise<boolean> => true;
const [, SECOND, THIRD] = PERSON_GATE.tryAfterMs;
/** One gate and its count, on a clock moved by hand; `inFlight`: calls of others that are out. */
function world(unsent: number, inFlight = 0) {
  const gate = { unsent, inFlight, lastTry: true };
  let now = 1_800_000_000_000;
  const state = async () => { const { counts, ...rest } = gateStateFor(GATE, { unsent: gate.unsent }); return { ...rest, counts: { ...counts, in_flight: gate.inFlight } }; };
  const book = createGateBook({ readGate: state, now: () => now });
  const sent: string[] = [];
  const probes = createClaimProbes({ book, gates: { [GATE]: { places: async () => 10 } }, mayTryLast: () => gate.lastTry, pause: async (ms) => { now += ms; }, now: () => now });
  const lose = async (): Promise<Response> => { gate.unsent += 1; throw new PreviewGateUnsent(); };
  const ask = (name: string, answer: () => Promise<Response> = async () => { gate.unsent = 0; return new Response("{}"); }, stays = THERE) =>
    probes.fetchAt(GATE, async () => { sent.push(name); return answer(); }, stays)("http://gate.test").then(() => "ANSWERED", (error: unknown) =>
      error instanceof PersonGateHeld ? "HELD" : error instanceof PreviewGateUnsent ? "LOST" : (error as { code?: string }).code ?? "OTHER");
  return { gate, book, probes, sent, ask, lose, later: (ms: number) => { now += ms; } };
}

describe("the small calls of a pickup", () => {
  it("pickups that want the same AI at the same moment share one question; the next one asks again", async () => {
    const { probes } = world(0);
    let asked = 0;
    let answer = (): void => undefined;
    const observe = () => { asked += 1; return new Promise<number>((resolve) => { answer = () => { resolve(asked); }; }); };
    const first = [probes.shared("a", THERE, observe), probes.shared("a", THERE, observe), probes.shared("a", THERE, observe)];
    expect(asked).toBe(1);
    answer();
    expect(await Promise.all(first)).toEqual([1, 1, 1]);
    const next = probes.shared("a", THERE, observe);
    answer();
    expect(await next).toBe(2);
  });

  it("one that failed is not kept for the next pickup", async () => {
    const { probes } = world(0);
    await expect(probes.shared("a", THERE, async () => { throw new Error("lost"); })).rejects.toThrow("lost");
    expect(await probes.shared("a", THERE, async () => "answered")).toBe("answered");
  });

  it("tries as a person's press does: at one at once, at two after two minutes, at three after half an hour, at four never", async () => {
    const { sent, ask, lose, later } = world(0);
    expect([await ask("at none", lose), await ask("at one", lose), await ask("too soon at two", lose)]).toEqual(["LOST", "LOST", "HELD"]);
    later(SECOND);
    expect([await ask("at two", lose), await ask("too soon at three", lose)]).toEqual(["LOST", "HELD"]);
    later(SECOND);
    expect(await ask("still too soon at three", lose)).toBe("HELD");
    later(THIRD);
    expect(await ask("at three", lose)).toBe("LOST");
    later(2 * THIRD);
    expect(await ask("at four", lose)).toBe("HELD");
    expect(sent).toEqual(["at none", "at one", "at two", "at three"]);
  }, 30_000);

  it("the last try goes only while nothing else is out to that gate; answered, it brings the count back", async () => {
    const { gate, book, ask, later, sent } = world(3, 1);
    expect(await ask("first look")).toBe("HELD");
    later(THIRD);
    expect(await ask("beside another call")).toBe("HELD");
    gate.inFlight = 0;
    expect([await ask("alone"), await ask("after it")]).toEqual(["ANSWERED", "ANSWERED"]);
    expect([sent, book.answeredAt(GATE) > 0]).toEqual([["alone", "after it"], true]);
  }, 30_000);

  it("a release on its way out does not send the last try", async () => {
    const { gate, ask, later } = world(3);
    gate.lastTry = false;
    expect(await ask("first look")).toBe("HELD");
    later(THIRD);
    expect(await ask("half an hour later")).toBe("HELD");
    gate.lastTry = true;
    expect(await ask("in front again")).toBe("ANSWERED");
  }, 60_000);

  it("a company away for over an hour and a pickup every six minutes: the real gate program counts four at most and stays open", async () => {
    const gates = realGates();
    try {
      let now = 1_800_000_000_000;
      const readGate = async (gate: string) => {
        const { counts, ...rest } = await gates.readNow(gate);
        // Every call has ended before the next pickup.
        return { ...rest, counts: { ...counts, in_flight: 0 } };
      };
      const book = createGateBook({ readGate, now: () => now });
      const probes = createClaimProbes({ book, gates: { [GATE]: { places: async () => 10 } }, pause: async (ms) => { now += ms; }, now: () => now });
      const model = previewModelRowForRef("preview:mimo-v2-6-pro")!.model;
      const counts: number[] = [];
      for (let pickup = 0; pickup < 13; pickup += 1) {
        const started = now;
        // The question, and its resend after a minute.
        for (let again = 0; again < 2; again += 1) {
          await probes.fetchAt(GATE, async () => { await gates.call(GATE, model, false); throw new PreviewGateUnsent(); }, THERE)("http://gate.test").catch(() => undefined);
          now += 60_000;
          await new Promise((resolve) => { setTimeout(resolve, 1_150); });
        }
        now = Math.max(now, started + 360_000);
        counts.push((await gates.figures(GATE)).count);
      }
      expect(await gates.figures(GATE)).toMatchObject({ state: "active", count: 4 });
      expect([counts.slice(0, 5), counts.at(-1)]).toEqual([[2, 3, 3, 3, 3], 4]);
    } finally {
      gates.close();
    }
  }, 120_000);

  it("a deleted debate asks nothing and does not wait, also one deleted while its question waited", async () => {
    const { book, sent, ask } = world(0);
    const over = book.take(GATE, 60_000);
    expect(await ask("deleted", undefined, async () => false)).toBe("PRIVATE_CONTENT_ERASED");
    let there = true;
    const asked = ask("deleted meanwhile", undefined, async () => there);
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    there = false;
    over();
    expect([await asked, sent]).toEqual(["PRIVATE_CONTENT_ERASED", []]);
  });

  it("a question two pickups share is wanted while either debate is still there", async () => {
    const { probes } = world(0);
    const there = { a: false, b: true };
    let wantedNow: () => Promise<boolean> = THERE;
    let end = (): void => undefined;
    const observe = (wanted: () => Promise<boolean>) => { wantedNow = wanted; return new Promise<void>((resolve) => { end = resolve; }); };
    const both = [probes.shared("a", async () => there.a, observe), probes.shared("a", async () => there.b, observe)];
    expect(await wantedNow()).toBe(true);
    there.b = false;
    expect(await wantedNow()).toBe(false);
    end();
    await Promise.all(both);
  });

  it("waits out the moment after a check left for the same gate", async () => {
    const { book, sent, ask } = world(0);
    const over = book.take(GATE, 60_000);
    const asked = ask("beside a check");
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    expect(sent).toEqual([]);
    over();
    expect([await asked, sent]).toEqual(["ANSWERED", ["beside a check"]]);
  });

  it("what a check of this process just lost is counted before the gate's own answer shows it", async () => {
    const { gate, book, sent, ask } = world(1);
    // The check's loss is the gate's second; its answer shows it a second later.
    book.lost(GATE, new PreviewGateUnsent());
    setTimeout(() => { gate.unsent = 2; }, 900);
    expect([await ask("right after"), sent]).toEqual(["HELD", []]);
  }, 30_000);
});
