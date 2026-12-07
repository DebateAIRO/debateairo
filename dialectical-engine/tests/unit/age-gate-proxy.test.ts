import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as route from "../../apps/ui/app/api/[...path]/route.js";

/* Age gate — sign-up asks the age with one "I am 18 or over." box, so nothing sets an age lockout any more. The
   same-origin proxy neither forwards the lockout cookie an older date-of-birth refusal left in a browser nor passes
   one on from upstream. */

const OLD_LOCKOUT = "__Host-debateai-age-refusal=refused; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax";
const originalFetch = globalThis.fetch;
const originalBase = process.env.DIALECTICAL_API_BASE;

beforeEach(() => { process.env.DIALECTICAL_API_BASE = "http://acceptance.local:8790"; });
afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalBase === undefined) delete process.env.DIALECTICAL_API_BASE;
  else process.env.DIALECTICAL_API_BASE = originalBase;
});

async function proxied(cookie: string, upstreamSetCookies: readonly string[]) {
  const calls: RequestInit[] = [];
  globalThis.fetch = (async (_url: unknown, init: RequestInit = {}) => {
    calls.push(init);
    const headers = new Headers({ "content-type": "application/json" });
    for (const value of upstreamSetCookies) headers.append("set-cookie", value);
    return new Response(JSON.stringify({ outcome: "allowed" }), { status: 200, headers });
  }) as typeof fetch;
  const response = await route.POST(
    new Request("http://web.local/api/v1/auth/age-confirmation", {
      method: "POST",
      headers: { "content-type": "application/json", cookie, origin: "https://ui.example.test" },
      body: JSON.stringify({ age_confirmed: true })
    }),
    { params: Promise.resolve({ path: ["v1", "auth", "age-confirmation"] }) }
  );
  return { status: response.status, forwardedCookie: new Headers(calls[0]!.headers).get("cookie"), setCookies: response.headers.getSetCookie() };
}

describe("an old age lockout through the proxy", () => {
  it("is not forwarded upstream; the session pair still is", async () => {
    const { forwardedCookie } = await proxied(
      `other=x; __Host-debateai-session=${"s".repeat(43)}; __Host-debateai-age-refusal=refused`, []
    );
    expect(forwardedCookie).toBe(`__Host-debateai-session=${"s".repeat(43)}`);
  });

  it("alone, or with any other value, forwards nothing and refuses nothing", async () => {
    for (const cookie of ["__Host-debateai-age-refusal=refused", "__Host-debateai-age-refusal=anything-else"]) {
      const { status, forwardedCookie } = await proxied(cookie, []);
      expect(status).toBe(200);
      expect(forwardedCookie).toBeNull();
    }
  });

  it("is never passed on from upstream", async () => {
    const { status, setCookies } = await proxied("", [OLD_LOCKOUT, "tracking=1; Path=/"]);
    expect(status).toBe(200);
    expect(setCookies).toEqual([]);
  });
});
