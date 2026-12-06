// 6 Dec 2026: the person's own debates moved from /v4 to /debates. Mailed report links (/v4/debate/<id>/report) and
// bookmarks carry the old address, so it must keep landing on the new one, permanently, deep paths included.
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Redirect = { source: string; destination: string; permanent: boolean };

async function loadRedirects(): Promise<Redirect[]> {
  // @ts-expect-error -- next.config.mjs has no declaration file
  const config = (await import("../../apps/ui/next.config.mjs")).default as { redirects(): Promise<Redirect[]> };
  return config.redirects();
}

describe("the old /v4 addresses lead to /debates", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("RELEASE_KEY", "");
    vi.stubEnv("DEBATEAI_SOURCE_REVISION", "e".repeat(40));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("redirects the ask page and every debate page under it, permanently", async () => {
    const redirects = await loadRedirects();
    expect(redirects).toContainEqual({ source: "/v4", destination: "/debates", permanent: true });
    expect(redirects).toContainEqual({ source: "/v4/debate/:path*", destination: "/debates/:path*", permanent: true });
  });

  it("serves the pages from app/debates and no longer from app/v4", () => {
    const app = resolve(process.cwd(), "apps/ui/app");
    expect(existsSync(resolve(app, "debates/page.tsx"))).toBe(true);
    expect(existsSync(resolve(app, "debates/[id]/page.tsx"))).toBe(true);
    expect(existsSync(resolve(app, "debates/[id]/report/page.tsx"))).toBe(true);
    expect(existsSync(resolve(app, "debates/[id]/report/pdf/route.ts"))).toBe(true);
    expect(existsSync(resolve(app, "v4"))).toBe(false);
  });
});
