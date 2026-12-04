import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as route from "../../apps/ui/app/api/[...path]/route.js";

/**
 * Remember this device (0208) through the /api proxy. The browser's device cookie reaches the API only in the shape the
 * API reads (one 43-character base64url value); a malformed or repeated one is left out on its own and never refuses the
 * request, so the sign-in just asks its second step. The API's device cookie reaches the browser only in its exact shapes:
 * set for 30 days, or cleared; HttpOnly, Secure, SameSite=Strict.
 */
const originalFetch = globalThis.fetch, originalBase = process.env.DIALECTICAL_API_BASE;
const DEVICE = "__Host-debateai-device";
const TOKEN = "D".repeat(21) + "-_" + "q".repeat(20);
const SESSION = "S".repeat(43);
const ISSUED = `${DEVICE}=${TOKEN}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Strict`;
const CLEARED = `${DEVICE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`;
beforeEach(() => { process.env.DIALECTICAL_API_BASE = "http://acceptance.local:8790"; });
afterEach(() => { globalThis.fetch = originalFetch; if (originalBase === undefined) delete process.env.DIALECTICAL_API_BASE; else process.env.DIALECTICAL_API_BASE = originalBase; });

async function proxy(outgoing: string[], browserCookie?: string): Promise<Readonly<{ response: Response; forwarded: string | null }>> {
  let forwarded: string | null = null;
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    forwarded = new Headers(init?.headers).get("cookie");
    const headers = new Headers({ "content-type": "application/json" });
    for (const cookie of outgoing) headers.append("set-cookie", cookie);
    return new Response('{"status":"mfa_required","challenge_token":"' + "m".repeat(43) + '","available_methods":["totp"]}', { status: 202, headers });
  }) as typeof fetch;
  const response = await route.POST(new Request("https://ui.example.test/api/v1/auth/login", {
    method: "POST", headers: { origin: "https://ui.example.test", "content-type": "application/json", ...(browserCookie === undefined ? {} : { cookie: browserCookie }) },
    body: JSON.stringify({ email: "person@example.test", password: "password" })
  }), { params: Promise.resolve({ path: ["v1", "auth", "login"] }) });
  return { response, forwarded };
}

describe("the device cookie through the /api proxy", () => {
  it("forwards the browser's device cookie with the session's, as the API reads it", async () => {
    const { forwarded } = await proxy([], `${DEVICE}=${TOKEN}; __Host-debateai-session=${SESSION}`);
    expect(forwarded).toContain(`${DEVICE}=${TOKEN}`);
    expect(forwarded).toContain(`__Host-debateai-session=${SESSION}`);
  });

  it.each([
    ["a short value", `${DEVICE}=short; __Host-debateai-session=${SESSION}`],
    ["a repeated cookie", `${DEVICE}=${TOKEN}; ${DEVICE}=${TOKEN}; __Host-debateai-session=${SESSION}`]
  ])("leaves out %s on its own and still forwards the rest", async (_label, cookie) => {
    const { response, forwarded } = await proxy([], cookie);
    expect(response.status).toBe(202);
    expect(forwarded ?? "").not.toContain(DEVICE);
    expect(forwarded).toContain(`__Host-debateai-session=${SESSION}`);
  });

  it("passes the API's device cookie, set and cleared", async () => {
    expect((await proxy([ISSUED])).response.headers.getSetCookie()).toEqual([ISSUED]);
    expect((await proxy([CLEARED])).response.headers.getSetCookie()).toEqual([CLEARED]);
  });

  it.each([
    ["SameSite=Lax", `${DEVICE}=${TOKEN}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`],
    ["a missing HttpOnly", `${DEVICE}=${TOKEN}; Path=/; Max-Age=2592000; Secure; SameSite=Strict`],
    ["a longer life than 30 days", `${DEVICE}=${TOKEN}; Path=/; Max-Age=2592001; HttpOnly; Secure; SameSite=Strict`],
    ["a 42-character value", `${DEVICE}=${TOKEN.slice(1)}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Strict`],
    ["a Domain attribute", `${DEVICE}=${TOKEN}; Path=/; Domain=ui.example.test; Max-Age=2592000; HttpOnly; Secure; SameSite=Strict`]
  ])("never passes a device cookie with %s", async (_label, cookie) => {
    expect((await proxy([cookie])).response.headers.getSetCookie()).toEqual([]);
  });
});
