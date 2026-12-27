import { describe, expect, it, vi } from "vitest";
import { createBrowserContractClient, createSameOriginFetch, shareInFlightGets } from "../../apps/ui/lib/api.js";

/*
 * Parts of the map page ask for the same thing at the same moment. While a GET is in flight an identical GET joins it, and
 * each caller reads its own copy of the answer; once the answer is in nothing is kept, so the next read goes out again. A GET
 * that carries an AbortSignal, anything but a GET, and an event stream are always sent on their own. A read made after this
 * page sent a change never joins one from before it, and the later read's answer is the one every caller gets.
 */

function heldFetch(): { fetch: ReturnType<typeof vi.fn>; answer: (body: unknown) => void } {
  const waiting: Array<(response: Response) => void> = [];
  const fetch = vi.fn((_input: unknown, _init?: RequestInit) => new Promise<Response>((done) => waiting.push(done)));
  return {
    fetch,
    answer: (body) => {
      for (const done of waiting.splice(0)) {
        done(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
      }
    }
  };
}

async function flush(): Promise<void> {
  for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
}

describe("identical reads in flight are sent once", () => {
  it("two identical GETs make one request and both callers get the body", async () => {
    const held = heldFetch();
    const shared = shareInFlightGets(held.fetch as unknown as typeof fetch);
    const init = { headers: { accept: "application/json" }, cache: "no-store" as const, credentials: "same-origin" as const };
    const first = shared("/api/v1/runs/r1", init);
    const second = shared("/api/v1/runs/r1", init);
    await flush();
    expect(held.fetch).toHaveBeenCalledTimes(1);
    held.answer({ run: "r1" });
    expect(await (await first).json()).toEqual({ run: "r1" });
    expect(await (await second).json()).toEqual({ run: "r1" });
  });

  it("keeps nothing once the answer is in: the next read goes out again", async () => {
    const held = heldFetch();
    const shared = shareInFlightGets(held.fetch as unknown as typeof fetch);
    const first = shared("/api/v1/session");
    await flush();
    held.answer({ n: 1 });
    await (await first).json();
    const again = shared("/api/v1/session");
    await flush();
    expect(held.fetch).toHaveBeenCalledTimes(2);
    held.answer({ n: 2 });
    expect(await (await again).json()).toEqual({ n: 2 });
  });

  it("sends reads with different addresses or headers apart", async () => {
    const held = heldFetch();
    const shared = shareInFlightGets(held.fetch as unknown as typeof fetch);
    void shared("/api/v1/runs/r1");
    void shared("/api/v1/runs/r2");
    void shared("/api/v1/runs/r1", { headers: { accept: "text/plain" } });
    await flush();
    expect(held.fetch).toHaveBeenCalledTimes(3);
    held.answer({});
  });

  it("never shares a GET with an AbortSignal, a POST or an event stream", async () => {
    const held = heldFetch();
    const shared = shareInFlightGets(held.fetch as unknown as typeof fetch);
    const signal = new AbortController().signal;
    void shared("/api/v1/runs/r1", { signal });
    void shared("/api/v1/runs/r1", { signal });
    void shared("/api/v1/asks", { method: "POST", body: "{}" });
    void shared("/api/v1/asks", { method: "POST", body: "{}" });
    void shared("/api/v1/runs/r1/events");
    void shared("/api/v1/runs/r1/events");
    void shared("/api/v1/stream", { headers: { accept: "text/event-stream" } });
    void shared("/api/v1/stream", { headers: { accept: "text/event-stream" } });
    await flush();
    expect(held.fetch).toHaveBeenCalledTimes(8);
    held.answer({});
  });

  it("the browser's contract client sends two identical reads once, and both callers get the answer", async () => {
    const held = heldFetch();
    const client = createBrowserContractClient(held.fetch as unknown as typeof fetch);
    const first = client.readAgeConfirmation();
    const second = client.readAgeConfirmation();
    await flush();
    expect(held.fetch).toHaveBeenCalledTimes(1);
    expect(String(held.fetch.mock.calls[0]![0])).toBe("/api/v1/auth/age-confirmation");
    held.answer({ status: "confirmed" });
    expect(await first).toEqual({ status: "confirmed" });
    expect(await second).toEqual({ status: "confirmed" });
  });
});

describe("a read never brings back what a change took away", () => {
  /** Until every answer given so far has reached its caller: reading a copied body takes more than microtasks. */
  const arrived = async (): Promise<void> => { for (let turn = 0; turn < 5; turn += 1) await new Promise((done) => { setTimeout(done, 0); }); };
  /** Requests answered one by one, in any order, through the two fetches the browser's client is made of. */
  function door() {
    const waiting: Array<Readonly<{ line: string; done: (response: Response) => void; lost: (failure: Error) => void }>> = [];
    const send = ((input: unknown, init?: RequestInit) => new Promise<Response>((done, lost) => {
      waiting.push({ line: `${init?.method ?? "GET"} ${String(input)}`, done, lost });
    })) as unknown as typeof fetch;
    const page = createSameOriginFetch("/api", shareInFlightGets(send));
    const read = (path = "/v1/runs/r1", init?: RequestInit): Promise<unknown> => page(`http://localhost${path}`, init).then((response) => response.json());
    return {
      waiting, read, change: (path = "/v1/asks", method = "POST") => page(`http://localhost${path}`, { method, body: "{}" }),
      answer: async (at: number, body: unknown) => { waiting[at]!.done(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })); await arrived(); },
      lose: async (at: number) => { waiting[at]!.lost(new TypeError("Failed to fetch")); await arrived(); }
    };
  }
  const settled = (promise: Promise<unknown>): { now: () => unknown } => {
    let state: unknown = "WAITING";
    promise.then((value) => { state = value; }, () => { state = "FAILED"; });
    return { now: () => state };
  };

  it.each(["POST", "PUT", "PATCH", "DELETE"])("once a change has left (%s), a read joins none from before it", async (method) => {
    const one = door();
    void one.read(); await arrived();
    void one.change("/v1/asks", method); void one.read(); void one.read(); await arrived();
    expect(one.waiting.map(({ line }) => line)).toEqual(["GET /api/v1/runs/r1", `${method} /api/v1/asks`, "GET /api/v1/runs/r1"]);
  });

  it.each([["is in", "answer"], ["is lost", "lose"]] as const)("once a change's answer %s, a read joins none from before that", async (_name, how) => {
    const one = door();
    // Asked for in the same moment as the change's answer arrives, as a page does that reads again after its change.
    let after: Promise<unknown> | null = null;
    void one.change().finally(() => { after = one.read(); after.catch(() => undefined); }).catch(() => undefined);
    void one.read(); await arrived();
    expect(one.waiting).toHaveLength(2);
    if (how === "answer") await one.answer(0, {}); else await one.lose(0);
    expect(one.waiting).toHaveLength(3);
    await one.answer(2, { n: "after" });
    expect(await after).toEqual({ n: "after" });
  });

  it("a read of any kind, an event stream included, leaves the reads on their way shared", async () => {
    const one = door();
    void one.read(); await arrived();
    void one.read("/v1/runs/r2"); void one.read("/v1/runs/r1/events"); void one.read("/v1/runs/r3", { signal: new AbortController().signal }); await arrived();
    void one.read(); await arrived();
    expect(one.waiting.filter(({ line }) => line === "GET /api/v1/runs/r1")).toHaveLength(1);
  });

  it("an answer from before the change that arrives last does not win: its caller gets the later one", async () => {
    const one = door();
    const before = settled(one.read()); await arrived();
    void one.change(); await arrived(); await one.answer(1, {});
    const after = settled(one.read()); await arrived();
    await one.answer(2, { n: "after" });
    expect(after.now()).toEqual({ n: "after" });
    await one.answer(0, { n: "before" });
    expect(before.now()).toEqual({ n: "after" });
  });

  it("nor when it arrives first: it waits for the later one, and shares its failure", async () => {
    for (const lost of [false, true]) {
      const one = door();
      const before = settled(one.read()); await arrived();
      void one.change(); const after = settled(one.read()); await arrived();
      await one.answer(0, { n: "before" });
      expect(before.now()).toBe("WAITING");
      if (lost) await one.lose(2); else await one.answer(2, { n: "after" });
      expect([before.now(), after.now()]).toEqual(lost ? ["FAILED", "FAILED"] : [{ n: "after" }, { n: "after" }]);
    }
  });

  it("after two changes everyone gets the read made after the second", async () => {
    const one = door();
    const first = settled(one.read()); await arrived();
    void one.change(); const second = settled(one.read()); await arrived();
    await one.answer(2, { n: "second" });
    void one.change(); const third = settled(one.read()); await arrived();
    await one.answer(4, { n: "third" }); await one.answer(0, { n: "first" });
    expect([first.now(), second.now(), third.now()]).toEqual([{ n: "third" }, { n: "second" }, { n: "third" }]);
  });

  it("a read made after the last one has been answered goes out, although an older one is still on its way", async () => {
    const one = door();
    void one.read(); await arrived();
    void one.change(); void one.read(); await arrived();
    await one.answer(2, { n: "after" });
    void one.read(); await arrived();
    expect(one.waiting).toHaveLength(4);
  });

  it("a read with no answer is joined for a while only, and with no change between them each keeps the best answer there is", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const one = door();
      const silent = settled(one.read()); await arrived();
      vi.setSystemTime(Date.now() + 14_000); void one.read(); await arrived();
      expect(one.waiting).toHaveLength(1);
      vi.setSystemTime(Date.now() + 1_000); const next = settled(one.read()); await arrived();
      expect(one.waiting).toHaveLength(2);
      // The later one fails: the first one's own answer is as true as any.
      await one.lose(1); await one.answer(0, { n: "slow" });
      expect([silent.now(), next.now()]).toEqual([{ n: "slow" }, "FAILED"]);
      const slow = settled(one.read()); await arrived(); vi.setSystemTime(Date.now() + 15_000); void one.read(); await arrived();
      await one.answer(3, { n: "newer" }); await one.answer(2, { n: "older" });
      expect(slow.now()).toEqual({ n: "newer" });
    } finally { vi.useRealTimers(); }
  });
});
