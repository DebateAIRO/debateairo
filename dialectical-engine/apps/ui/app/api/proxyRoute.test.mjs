import assert from "node:assert/strict";
import test, { after, beforeEach } from "node:test";

// The site's API proxy (app/api/[...path]/route.ts), run with a stand-in for the API. The test lives beside the
// folder, not in it: node's test runner reads "[...path]" in a file name as a pattern, not a folder.
const routeUrl = new URL("./[...path]/route.ts", import.meta.url).href;
const loadRoute = () => import(`${routeUrl}?cacheBust=${Date.now()}`);

/** The old developer sign-in header, retired: the proxy must not carry it any more. */
const RETIRED_DEV_HEADER = ["x", "user", "dev", "token"].join("-");

after(() => {
  delete globalThis.fetch;
  delete process.env.DIALECTICAL_API_BASE;
});

beforeEach(() => {
  process.env.DIALECTICAL_API_BASE = "http://acceptance.local:8790";
  delete globalThis.fetch;
});

test("forwards method, path, query and body, and only the headers on its list", async () => {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify({ run_ref: "run:test", status: "QUEUED" }), {
      status: 202,
      headers: { "content-type": "application/json", "x-upstream": "dropped" }
    });
  };
  const { POST } = await loadRoute();
  const response = await POST(new Request("http://web.local/api/v1/asks?mode=live", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      [RETIRED_DEV_HEADER]: "token:test"
    },
    body: JSON.stringify({ question_line: "What follows?" })
  }), { params: Promise.resolve({ path: ["v1", "asks"] }) });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "http://acceptance.local:8790/v1/asks?mode=live");
  assert.equal(calls[0].init.method, "POST");
  const forwardedHeaders = new Headers(calls[0].init.headers);
  // The proxy builds the upstream headers from its own list: transport headers and anything unlisted stay behind.
  assert.equal(forwardedHeaders.get(RETIRED_DEV_HEADER), null);
  assert.equal(forwardedHeaders.get("host"), null);
  assert.equal(forwardedHeaders.get("expect"), null);
  assert.deepEqual([...forwardedHeaders.keys()].sort(), ["content-type"]);
  assert.equal(new TextDecoder().decode(calls[0].init.body), JSON.stringify({ question_line: "What follows?" }));
  assert.equal(response.status, 202);
  // The answer's headers pass through the proxy's list as well.
  assert.equal(response.headers.get("content-type"), "application/json");
  assert.equal(response.headers.get("x-upstream"), null);
  assert.deepEqual(await response.json(), { run_ref: "run:test", status: "QUEUED" });
});

test("passes an upstream event stream through without buffering it", async () => {
  let streamController;
  const upstreamBody = new ReadableStream({
    start(controller) {
      streamController = controller;
      controller.enqueue(new TextEncoder().encode("data: first\n\n"));
    }
  });
  globalThis.fetch = async () => new Response(upstreamBody, {
    headers: { "content-type": "text/event-stream", "cache-control": "no-cache" }
  });
  const { GET } = await loadRoute();

  const response = await Promise.race([
    GET(new Request("http://web.local/api/v1/runs/run%3Atest/events"), {
      params: Promise.resolve({ path: ["v1", "runs", "run:test", "events"] })
    }),
    new Promise((_, reject) => setTimeout(() => reject(new Error("proxy buffered the event stream")), 250))
  ]);
  streamController.enqueue(new TextEncoder().encode("data: second\n\n"));
  streamController.close();

  assert.equal(response.headers.get("content-type"), "text/event-stream");
  assert.equal(await response.text(), "data: first\n\ndata: second\n\n");
});

test("fails loudly when the server-only upstream base is absent", async () => {
  delete process.env.DIALECTICAL_API_BASE;
  globalThis.fetch = async () => {
    throw new Error("fetch must not run without a configured upstream");
  };
  const { GET } = await loadRoute();
  await assert.rejects(
    () => GET(new Request("http://web.local/api/v1/session"), {
      params: Promise.resolve({ path: ["v1", "session"] })
    }),
    /DIALECTICAL_API_BASE_REQUIRED/
  );
});
