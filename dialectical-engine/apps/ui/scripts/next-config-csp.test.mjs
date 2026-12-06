import assert from "node:assert/strict";
import test from "node:test";

import nextConfig from "../next.config.mjs";
import { API_CONTENT_SECURITY_POLICY } from "../content-security-policy.mjs";

const NON_CSP_SECURITY_HEADERS = Object.freeze([
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  { key: "Cache-Control", value: "no-store" }
]);

async function headerRoutes() {
  assert.equal(typeof nextConfig, "object", "Next config is a static object; the CSP no longer varies by build phase");
  return nextConfig.headers();
}

test("the site-wide header rule keeps every non-CSP security header and carries no CSP (the middleware owns it)", async () => {
  const routes = await headerRoutes();
  const site = routes.find((route) => route.source === "/:path*");
  assert.notEqual(site, undefined);
  assert.deepEqual(site.headers, NON_CSP_SECURITY_HEADERS);
  assert.equal(site.headers.some(({ key }) => /content-security-policy/i.test(key)), false);
});

test("proxied /api responses get the static deny-all policy the upstream cannot supply", async () => {
  const routes = await headerRoutes();
  const api = routes.find((route) => route.source === "/api/:path*");
  assert.notEqual(api, undefined);
  assert.deepEqual(api.headers, [{ key: "Content-Security-Policy", value: API_CONTENT_SECURITY_POLICY }]);
  assert.equal(API_CONTENT_SECURITY_POLICY, "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
  assert.deepEqual(routes.map((route) => route.source), ["/:path*", "/api/:path*"]);
});

test("a build tells the browser to keep its hashed files; a development server says nothing of the kind", async () => {
  const before = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = "production";
    const built = await nextConfig.headers();
    // Last, so its Cache-Control is the one a script file leaves with, after the site-wide "no-store".
    assert.deepEqual(built.map((route) => route.source), ["/:path*", "/api/:path*", "/_next/static/:path*"]);
    assert.deepEqual(built[2].headers, [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }]);
    process.env.NODE_ENV = "development";
    assert.deepEqual((await nextConfig.headers()).map((route) => route.source), ["/:path*", "/api/:path*"]);
  } finally {
    if (before === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = before;
  }
});

test("dead export knob is gone, the framework fingerprint is off, the image optimizer is off", () => {
  assert.equal(nextConfig.output, undefined, "L3-F10: NEXT_OUTPUT_EXPORT could never build and silently dropped every header");
  assert.equal(nextConfig.poweredByHeader, false, "L3-F9");
  assert.deepEqual(nextConfig.images, { unoptimized: true }, "L3-F4: sharp leaves the runtime path");
  assert.equal(nextConfig.typescript.ignoreBuildErrors, false);
});
