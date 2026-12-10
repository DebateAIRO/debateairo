import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { TRUSTED_CLIENT_IP_HEADER } from "../../trusted-client-ip.mjs";

const source = readFileSync(new URL("./[...path]/route.ts", import.meta.url), "utf8");

test("api proxy builds the upstream headers from its own list, which leaves out the transport-owned ones", () => {
  const list = source.match(/const REQUEST_HEADER_ALLOWLIST = Object\.freeze\(\[([\s\S]*?)\] as const\);/);
  assert.ok(list, "the request header list is where the proxy keeps it");
  const names = [...list[1].matchAll(/"([^"]+)"/g)].map((match) => match[1]);
  assert.ok(names.length > 0);
  for (const transport of ["host", "expect", "connection", "content-length", "transfer-encoding"]) {
    assert.ok(!names.includes(transport), `${transport} is not forwarded`);
  }
  // Nor what the proxy decides itself: the cookies are filtered apart, and the visitor's address is stamped by the
  // site's own front door (server.mjs), never taken from the browser.
  for (const own of ["cookie", "authorization", "x-forwarded-for", TRUSTED_CLIENT_IP_HEADER]) {
    assert.ok(!names.includes(own), `${own} is not passed through as sent`);
  }
  assert.match(source, /TRUSTED_CLIENT_IP_HEADER/);
  assert.ok(!/REQUEST_HEADER_ALLOWLIST = Object\.freeze\(\[[^\]]*TRUSTED_CLIENT_IP_HEADER/.test(source));
  // The upstream headers start empty and only listed names are copied in.
  assert.match(source, /const headers = new Headers\(\);\s*for \(const name of REQUEST_HEADER_ALLOWLIST\)/);
});

test("api proxy exposes every ordinary route-handler method", () => {
  for (const method of ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
    assert.match(source, new RegExp(`export function ${method}\\(`));
  }
});
