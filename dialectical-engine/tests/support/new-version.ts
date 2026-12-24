import { vi } from "vitest";

/** The build a test's page is from, and the one the website serves after "an upload". */
export const OLD_CODE = "a".repeat(12);
export const NEW_CODE = "b".repeat(12);
export const releaseOf = (code: string): string => ["r17", code].join("-");

/**
 * A page of build OLD_CODE under a website of build `site`: every website answer names its release, and full loads are counted instead
 * of made. Call before the page's watch starts; a test's own `vi.unstubAllEnvs`, `vi.unstubAllGlobals` and `vi.restoreAllMocks` take it away.
 */
export function websiteServing(site: { code: string }, onLoad: () => void = () => undefined): Readonly<{ loads: () => number; asks: () => number }> {
  vi.stubEnv("NEXT_PUBLIC_DEBATEAI_RELEASE_CODE", OLD_CODE);
  let loads = 0;
  let asks = 0;
  vi.stubGlobal("fetch", vi.fn(async (_input: unknown, init?: RequestInit) => {
    if (init?.method !== "HEAD") throw new TypeError("offline");
    asks += 1;
    return new Response(null, { status: 200, headers: { "x-debateai-release": releaseOf(site.code) } });
  }));
  const real = window.location;
  vi.spyOn(window, "location", "get").mockReturnValue({
    get href() { return real.href; }, get origin() { return real.origin; }, get protocol() { return real.protocol; },
    get host() { return real.host; }, get hostname() { return real.hostname; }, get pathname() { return real.pathname; },
    get search() { return real.search; }, get hash() { return real.hash; },
    assign: (url: string | URL) => real.assign(url), replace: (url: string | URL) => real.replace(url),
    reload: () => { loads += 1; onLoad(); }
  } as unknown as Location);
  return { loads: () => loads, asks: () => asks };
}

export async function showTab(): Promise<void> {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
  document.dispatchEvent(new Event("visibilitychange"));
}
