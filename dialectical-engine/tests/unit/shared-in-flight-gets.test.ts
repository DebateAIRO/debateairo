import { describe, expect, it, vi } from "vitest";
import { createBrowserContractClient, shareInFlightGets } from "../../apps/ui/lib/api.js";

/*
 * Parts of the map page ask for the same thing at the same moment. While a GET is in flight an identical GET joins it, and
 * each caller reads its own copy of the answer; once the answer is in nothing is kept, so the next read goes out again. A GET
 * that carries an AbortSignal, anything but a GET, and an event stream are always sent on their own.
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
