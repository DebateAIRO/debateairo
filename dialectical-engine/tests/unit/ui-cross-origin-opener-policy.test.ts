// NV-05: every response the UI serves through Next carries Cross-Origin-Opener-Policy: same-origin, whatever edge is
// in front of it, so a cross-origin opener of /sign-up (or any other app document) keeps no handle on it and cannot
// count its frames to learn anything about it.
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type HeaderRule = { source: string; headers: Array<{ key: string; value: string }> };

const UI_ROOT = resolve(process.cwd(), "apps/ui");
/**
 * The one file that may open a window: the small sign-in window over a page whose sign-in ended (components/v4/V4SignInWindow.tsx). It is
 * this site's own /login, at an address built from a fixed path, opened only by a person's press on "Sign in". Nothing reads its `.opener`,
 * and nothing trusts the window: the page goes on only once the server names the page's own account as signed in, so it works the same
 * when Google's page has cut the tie between the two, as COOP does. Only `window.open` is allowed, and only here: every other file, and
 * `.opener` in this one, stay under the rule. What the file may do with it is held by the test below.
 */
const SIGN_IN_WINDOW_FILE = join(UI_ROOT, "lib/signInWindow.ts");
const COOP = { key: "Cross-Origin-Opener-Policy", value: "same-origin" };

async function loadHeaderRules(): Promise<HeaderRule[]> {
  // @ts-expect-error -- next.config.mjs has no declaration file
  const config = (await import("../../apps/ui/next.config.mjs")).default as { headers(): Promise<HeaderRule[]> };
  return config.headers();
}

/** Every .ts, .tsx and .mjs source under `directory`, without dependencies, legal texts or tests. */
function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "node_modules" || path === join(UI_ROOT, "lib/legal") ? [] : sources(path);
    }
    if (!/\.(?:ts|tsx|mjs)$/u.test(entry.name) || /\.(?:test|source-test)\./u.test(entry.name)) return [];
    return [path];
  });
}

describe("the UI's own Cross-Origin-Opener-Policy (NV-05)", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("RELEASE_KEY", "");
    // A named revision, so loading the config never reads git.
    vi.stubEnv("DEBATEAI_SOURCE_REVISION", "e".repeat(40));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("every app response carries COOP same-origin, from one rule only", async () => {
    const routes = await loadHeaderRules();
    const site = routes.find((route) => route.source === "/:path*");
    expect(site).toBeDefined();
    expect(site!.headers).toContainEqual(COOP);
    // Two values would fail structured-header parsing and fall back to unsafe-none.
    const everyCoop = routes.flatMap((route) => route.headers.filter(({ key }) => key.toLowerCase() === "cross-origin-opener-policy"));
    expect(everyCoop).toEqual([COOP]);
  });

  it("no app code relies on an opener relationship that COOP severs", () => {
    const files = ["app", "components", "lib"].flatMap((directory) => sources(join(UI_ROOT, directory)));
    files.push(join(UI_ROOT, "middleware.ts"));
    expect(files.length).toBeGreaterThan(100);
    const relying = files.filter((file) => {
      // `focus.opener` (components/v4/V4DigSuggest.tsx) is a React ref to the button that opened an edit box, the box's
      // focus helper's own name, not a window's opener; any other `.opener` still counts.
      const text = readFileSync(file, "utf8").replaceAll("focus.opener", "");
      return (file !== SIGN_IN_WINDOW_FILE && /\b(?:window|globalThis)\.open\s*\(/u.test(text)) || /\.opener\b/u.test(text);
    });
    expect(relying).toEqual([]);
  });

  it("the one file that may open a window opens this site's own sign-in page, and nothing else", async () => {
    const text = readFileSync(SIGN_IN_WINDOW_FILE, "utf8");
    // One opening, with the address the sign-in links use; no other way to one (`open` of another name, or `window["open"]`).
    expect(text.match(/\bopen\b\s*(?:\(|["'`\]])/gu)).toEqual(["open("]);
    expect(text).toContain("return window.open(signInHrefHere(), SIGN_IN_WINDOW_NAME, SIGN_IN_WINDOW_LOOK);");
    expect(text).toContain('import { signInHrefHere } from "./signInWayBack.js";');
    // Only the dialog's press calls it.
    const callers = ["app", "components", "lib"].flatMap((directory) => sources(join(UI_ROOT, directory)))
      .filter((file) => file !== SIGN_IN_WINDOW_FILE && readFileSync(file, "utf8").includes("openSignInWindow"));
    expect(callers).toEqual([join(UI_ROOT, "components/v4/V4SignInWindow.tsx")]);

    const { openSignInWindow } = await import("../../apps/ui/lib/signInWindow.js");
    const run = "11111111-1111-4111-8111-111111111111";
    for (const [pathname, search, next] of [
      [`/debates/${run}`, "?level=brief", `/debates/${run}?level=brief`], [`/public/debate/${run}`, "", `/public/debate/${run}`],
      // A page sign-in may not return to, and addresses made to look like another site's: the plain sign-in page.
      ["/staff", "", null], ["//evil.example/login", "", null], ["/\\evil.example", "?next=https://evil.example", null]
    ] as const) {
      const open = vi.fn(() => null);
      vi.stubGlobal("window", { location: { origin: "https://site.example", pathname, search }, open });
      openSignInWindow();
      vi.unstubAllGlobals();
      expect(open).toHaveBeenCalledTimes(1);
      const [address, name] = open.mock.calls[0] as unknown as [string, string];
      const url = new URL(address, "https://site.example/debates/x");
      expect([url.origin, url.pathname, url.searchParams.get("next"), name]).toEqual(["https://site.example", "/login", next, "debateai-sign-in"]);
      expect([...url.searchParams.keys()]).toEqual(next === null ? [] : ["next"]);
      expect(url.hash).toBe("");
    }
  });

  it("the VPS edge agrees, and replaces the app's value rather than adding a second one", () => {
    const caddyfile = readFileSync(resolve(process.cwd(), "deploy/vps/Caddyfile"), "utf8");
    const site = caddyfile.indexOf("{$DEBATEAI_PUBLIC_HOSTNAME} {");
    expect(site).toBeGreaterThanOrEqual(0);
    const block = /\n\theader \{\n([\s\S]*?)\n\t\}/u.exec(caddyfile.slice(site));
    expect(block).not.toBeNull();
    const lines = block![1]!.split("\n").map((line) => line.trim());
    expect(lines).toContain('Cross-Origin-Opener-Policy "same-origin"');
    // A deletion (or an explicit defer) makes Caddy write the block when the response leaves, over the upstream's value.
    expect(lines.includes("-Server") || lines.includes("defer")).toBe(true);
  });
});
