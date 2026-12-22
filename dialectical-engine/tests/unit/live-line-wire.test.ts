import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "../../apps/ui/app/api/[...path]/route.js";
import { createLiveWire, livePath, type LiveEnd, type LiveReceiver } from "../../apps/ui/lib/v4/liveWire.js";
import { LiveLineStandIn, sendLiveLine } from "../../tools/v4-mock-api/live-line.js";

const VISITOR = { signedIn: false, debate: { publicRef: "pub-1" } } as const;

function receiver() {
  const got: string[] = [];
  const hears: LiveReceiver = {
    onByte: () => got.push("byte"),
    onToken: (token) => got.push(`token ${token}`),
    onChange: (kind, spread) => got.push(`${kind} ${spread}`)
  };
  return { got, hears };
}
/** An answer that arrives in exactly these pieces. */
const inPieces = (pieces: readonly string[], headers: Record<string, string> = {}): typeof fetch => (async () => new Response(new ReadableStream({
  start(controller) {
    for (const piece of pieces) controller.enqueue(new TextEncoder().encode(piece));
    controller.close();
  }
}), { headers: { "content-type": "text/event-stream", ...headers } })) as typeof fetch;
const openWith = async (fetchOne: typeof fetch, address: Parameters<typeof livePath>[0] = VISITOR): Promise<Readonly<{ got: string[]; end: LiveEnd }>> => {
  const { got, hears } = receiver();
  return { got, end: await createLiveWire(fetchOne).open(address, null, hears, new AbortController().signal) };
};

describe("the wire form", () => {
  it("frames cut anywhere, either line ending, heartbeats, an event of a later release, a spread that is no number", async () => {
    const { got, end } = await openWith(inPieces([
      ": open\n\nid: t0\n\nevent: PA", "GE\nid: t1\ndata: {\"spread_ms\": 250}\n", "\nevent: CARDS\r\nid: t2\r\ndata: {}\r\n\r\n: still here\n\n",
      "event: SOMETHING_LATER\nid: t3\ndata: {\"spread_ms\": 5}\n\n", "event: LIST\ndata: not json\n\nid: t4\n\nevent: DEBATE\ndata: {\"spread_ms\": -4}\n\nevent: PAGE\ndata: {}"
    ], { "x-debateai-live": "t0" }));
    expect(got.filter((one) => one !== "byte")).toEqual(["token t0", "token t0", "token t1", "PAGE 250", "token t2", "CARDS 0", "token t3", "LIST 0", "token t4", "DEBATE 0"]);
    expect(got[0]).toBe("byte");
    expect(end).toEqual({ kind: "CLOSED" });
  });

  it("each refusal is told apart", async () => {
    const answer = (status: number, headers: Record<string, string> = {}): typeof fetch => (async () => new Response("{}", { status, headers })) as typeof fetch;
    const account = { signedIn: true, debate: null } as const;
    expect((await openWith(answer(429, { "retry-after": "90" }))).end).toEqual({ kind: "OVER", retryAfterMs: 90_000 });
    expect((await openWith(answer(429))).end).toEqual({ kind: "OVER", retryAfterMs: 0 });
    expect((await openWith(answer(404))).end).toEqual({ kind: "MISSING" });
    expect((await openWith(answer(503))).end).toEqual({ kind: "FAILED", answered: true });
    expect((await openWith(answer(401), account)).end).toEqual({ kind: "SIGNED_OUT" });
    // A visitor's 401 is not the API's: there is no session to have ended.
    expect((await openWith(answer(401))).end).toEqual({ kind: "MISSING" });
    // A page where a line was asked for (a hotel's sign-in page), and a "frame" that never ends.
    expect((await openWith(answer(200, { "content-type": "text/html" }))).end).toEqual({ kind: "MISSING" });
    expect((await openWith(inPieces(["x".repeat(20_000)]))).end).toEqual({ kind: "MISSING" });
    expect((await openWith((async () => { throw new TypeError("offline"); }) as typeof fetch)).end).toEqual({ kind: "FAILED", answered: false });
  });

  it("a ref is one part of the address, whatever is in it", () => {
    expect(livePath({ signedIn: false, debate: { publicRef: "a/b?c" } })).toBe("/v1/public/debates/a%2Fb%3Fc/live");
    expect(livePath({ signedIn: true, debate: { runId: "a&once=1" } })).toBe("/v1/live?run=a%26once%3D1");
    expect(livePath({ signedIn: false, debate: { runId: "r" } })).toBeNull();
    expect(livePath({ signedIn: false, debate: null })).toBeNull();
  });

  it("an answer's release is not reported: a line that returns after an upload never brings up the reload note", async () => {
    const { newerVersionReason } = await import("../../apps/ui/lib/v3/releaseWatch.js");
    vi.stubEnv("NEXT_PUBLIC_DEBATEAI_RELEASE_CODE", "a".repeat(12));
    await openWith(inPieces([": open\n\n"], { "x-debateai-release": `r50-${"b".repeat(12)}` }));
    expect(newerVersionReason()).toBeNull();
    vi.unstubAllEnvs();
  });
});

describe("over HTTP, through the site's own proxy", () => {
  let http: Server | null = null;
  afterEach(async () => {
    vi.unstubAllEnvs();
    http?.closeAllConnections();
    await new Promise<void>((done) => { if (http === null) done(); else http.close(() => done()); });
    http = null;
  });

  it("the token goes up, the frames come down as they happen, a slow look answers, and leaving frees the place", async () => {
    const server = new LiveLineStandIn();
    http = createServer((req, res) => {
      const url = new URL(req.url!, "http://stand-in.invalid");
      const lastEventId = req.headers["last-event-id"];
      const answer = server.answer({ path: url.pathname, query: url.searchParams, lastEventId: typeof lastEventId === "string" ? lastEventId : null, signedIn: false });
      if (answer === null) res.writeHead(404).end();
      else sendLiveLine(req, res, answer);
    });
    await new Promise<void>((done) => http!.listen(0, "127.0.0.1", done));
    vi.stubEnv("DIALECTICAL_API_BASE", `http://127.0.0.1:${(http.address() as AddressInfo).port}`);
    const throughProxy = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://site.invalid");
      return GET(new Request(url, init), { params: Promise.resolve({ path: url.pathname.replace(/^\/api\//u, "").split("/") }) });
    }) as typeof fetch;
    const wire = createLiveWire(throughProxy);

    const read = server.publicToken("pub-1")!;
    server.change("CARDS", "pub-1");
    const { got, hears } = receiver();
    const leaving = new AbortController();
    const over = wire.open(VISITOR, read, hears, leaving.signal);
    await vi.waitFor(() => expect(got).toContain("CARDS 0"));
    expect(server.asked[0]!.lastEventId).toBe(read);
    // The opening's token twice: in its header, which the proxy must pass on, and in the first frame.
    expect(got.slice(0, 3)).toEqual(["byte", `token ${read}`, `token ${read}`]);
    server.spreadMs = 400;
    server.change("PAGE", "pub-1");
    await vi.waitFor(() => expect(got).toContain("PAGE 400"));
    expect(got).toContain(`token ${server.publicToken("pub-1")}`);

    expect(await wire.once(VISITOR, read, new AbortController().signal)).toEqual({ kind: "TOKEN", token: server.publicToken("pub-1") });
    leaving.abort();
    expect(await over).toEqual({ kind: "CLOSED" });
    await vi.waitFor(() => expect(server.openLines).toBe(0));
  });
});
