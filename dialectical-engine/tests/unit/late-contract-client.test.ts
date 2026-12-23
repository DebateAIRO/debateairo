import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ContractClient, createContractClient } from "@debateai/contract";

/*
 * The typed API client's maker arrives apart from the page (phone loading, 7 Dec 2026): apps/ui/lib/contractClientLate.ts
 * fetches it, and until it is here `contractClient` is a stand-in whose calls wait for it (apps/ui/lib/contractClient.ts).
 *
 * Every other test gets the maker from the start (tests/render/stubs/contract-client-late.ts, vitest.config.ts). Here the
 * real fetching file is read by its path, and the client's file is given a maker that this test lets arrive, or fail.
 */

type Part = Readonly<{ createContractClient: typeof createContractClient }>;
/** Each test reads the site's files anew (their state starts empty), so the contract is read anew with them. */
let PART: Part;
let ContractHttpError: typeof import("@debateai/contract").ContractHttpError;

function notFound(): { fetch: typeof fetch; calls: string[] } {
  const calls: string[] = [];
  const fetchImplementation = (async (input: unknown) => {
    calls.push(String(input));
    return new Response(JSON.stringify({ error: "NOT_FOUND" }), { status: 404, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { fetch: fetchImplementation, calls };
}

beforeEach(async () => {
  vi.resetModules();
  const contract = await import("@debateai/contract");
  PART = { createContractClient: contract.createContractClient };
  ContractHttpError = contract.ContractHttpError;
});

afterEach(() => {
  vi.doUnmock("../render/stubs/contract-client-late.ts");
  vi.restoreAllMocks();
});

describe("the maker's script is fetched once, and a failed fetch is not remembered", () => {
  const late = () => import("../../apps/ui/lib/contractClientLate.js");

  it("is not here before it was fetched, and is here after", async () => {
    const { clientPartNow, fetchClientPart } = await late();
    expect(clientPartNow()).toBeNull();
    const fetchPart = vi.fn(async () => PART);
    await expect(fetchClientPart(fetchPart)).resolves.toBe(PART);
    expect(clientPartNow()).toBe(PART);
  });

  it("asked many times at once, it fetches once; asked again after it arrived, it does not fetch", async () => {
    const { fetchClientPart } = await late();
    const fetchPart = vi.fn(async () => PART);
    const all = await Promise.all([fetchClientPart(fetchPart), fetchClientPart(fetchPart), fetchClientPart(fetchPart)]);
    expect(all).toEqual([PART, PART, PART]);
    await fetchClientPart(fetchPart);
    expect(fetchPart).toHaveBeenCalledTimes(1);
  });

  it("a fetch that fails rejects, and the next ask fetches again", async () => {
    const { clientPartNow, fetchClientPart } = await late();
    const fetchPart = vi.fn<() => Promise<Part>>()
      .mockRejectedValueOnce(new Error("Loading chunk 123 failed"))
      .mockResolvedValueOnce(PART);
    await expect(fetchClientPart(fetchPart)).rejects.toThrow("Loading chunk 123 failed");
    expect(clientPartNow()).toBeNull();
    await expect(fetchClientPart(fetchPart)).resolves.toBe(PART);
    expect(fetchPart).toHaveBeenCalledTimes(2);
  });

  it("for a page: at once when the browser holds a session, and nothing outside a browser", async () => {
    const { fetchClientPartForPage, clientPartNow } = await late();
    const fetchPart = vi.fn(async () => PART);
    fetchClientPartForPage(true, fetchPart);
    expect(fetchPart, "no window here: a server render fetches nothing").not.toHaveBeenCalled();
    vi.stubGlobal("window", {});
    try {
      fetchClientPartForPage(true, fetchPart);
      expect(fetchPart).toHaveBeenCalledTimes(1);
      await vi.waitFor(() => expect(clientPartNow()).toBe(PART));
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("a client made before the maker's script is here", () => {
  /** The client's file, with a maker that arrives when `arrive` is called and whose fetch fails while `failing`. */
  async function clientFile() {
    let here: Part | null = null;
    let failing = false;
    const fetches = { count: 0 };
    let waiting: Array<(part: Part) => void> = [];
    vi.doMock("../render/stubs/contract-client-late.ts", () => ({
      clientPartNow: () => here,
      fetchClientPart: () => {
        fetches.count += 1;
        if (failing) return Promise.reject(new Error("Loading chunk 123 failed"));
        if (here !== null) return Promise.resolve(here);
        return new Promise<Part>((resolve) => { waiting.push(resolve); });
      },
      fetchClientPartForPage: () => {}
    }));
    const file = await import("../../apps/ui/lib/contractClient.js");
    return {
      file,
      fetches,
      arrive: () => { here = PART; for (const resolve of waiting) resolve(PART); waiting = []; },
      fail: (now: boolean) => { failing = now; }
    };
  }

  it("a call waits for the script, then goes out through the real client", async () => {
    const { file, arrive, fetches } = await clientFile();
    const { fetch, calls } = notFound();
    const client = file.createBrowserContractClient(fetch);
    const answer = client.readRun("11111111-1111-4111-8111-111111111111");
    const refused = expect(answer).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
    await Promise.resolve();
    expect(calls, "nothing is sent before the client is here").toEqual([]);
    expect(fetches.count).toBe(1);
    arrive();
    await refused;
    expect(calls).toEqual(["/api/v1/runs/11111111-1111-4111-8111-111111111111?reads_ais_wait=1"]);
  });

  it("once the script is here a call goes straight to the real client, with no second fetch of the script", async () => {
    const { file, arrive, fetches } = await clientFile();
    const { fetch, calls } = notFound();
    const client = file.createBrowserContractClient(fetch);
    arrive();
    await expect(client.readRun("11111111-1111-4111-8111-111111111111")).rejects.toBeInstanceOf(ContractHttpError);
    expect(fetches.count).toBe(0);
    expect(calls).toHaveLength(1);
  });

  it("a script that cannot be fetched fails the call as the network being down does, and the next call fetches again", async () => {
    const { file, arrive, fail, fetches } = await clientFile();
    const { fetch, calls } = notFound();
    const client = file.createBrowserContractClient(fetch);
    fail(true);
    const failure: unknown = await client.readRun("11111111-1111-4111-8111-111111111111").then(() => null, (thrown: unknown) => thrown);
    expect(failure).toBeInstanceOf(ContractHttpError);
    expect(failure).toMatchObject({ code: "NETWORK_FAILURE", status: 0 });
    expect(calls).toEqual([]);
    fail(false);
    const again = client.readRun("11111111-1111-4111-8111-111111111111");
    arrive();
    await expect(again).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(fetches.count).toBe(2);
    expect(calls).toHaveLength(1);
  });

  it("each member is one function for the page's whole life, and the stand-in is not taken for a promise", async () => {
    const { file, arrive } = await clientFile();
    const client = file.createBrowserContractClient(notFound().fetch);
    const before = client.readSession;
    expect(typeof before).toBe("function");
    expect("readSession" in client).toBe(true);
    expect((client as unknown as { then?: unknown }).then).toBeUndefined();
    expect(Reflect.set(client, "readSession", () => {}), "writes are refused, as on the real client").toBe(false);
    arrive();
    expect(client.readSession).toBe(before);
    expect("readSession" in client).toBe(true);
    expect("noSuchCall" in client).toBe(false);
    // Awaiting the stand-in itself hands it back; it is not a promise of something else.
    const awaited: ContractClient = await Promise.resolve(client);
    expect(awaited).toBe(client);
  });

  it("the newer-version watch still hears a call that went out through the stand-in", async () => {
    const { file, arrive } = await clientFile();
    const watch = await import("../../apps/ui/lib/v3/releaseWatch.js");
    const unreadable = (async () => new Response("not json", { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch;
    const client = file.createBrowserContractClient(unreadable);
    const answer = client.readRun("11111111-1111-4111-8111-111111111111");
    arrive();
    await expect(answer).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    expect(watch.newerVersionReason()).toBe("NEWER_BUILD");
  });
});

describe("in every other test the maker is here from the start", () => {
  it("createBrowserContractClient hands back the real client, whose calls go out at once", async () => {
    const file = await import("../../apps/ui/lib/contractClient.js");
    const { fetch, calls } = notFound();
    const client = file.createBrowserContractClient(fetch);
    expect(Object.keys(client).length, "the real client lists its members; the stand-in lists none").toBeGreaterThan(100);
    await expect(client.readRun("11111111-1111-4111-8111-111111111111")).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(calls).toHaveLength(1);
  });
});
