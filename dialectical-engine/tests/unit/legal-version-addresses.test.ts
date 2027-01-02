import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { NextRequest, type NextResponse } from "../../apps/ui/node_modules/next/server.js";
import { namesNoPublishedVersion } from "../../apps/ui/lib/legal/versionAddresses.js";

// Loaded by a computed path, as in ui-middleware-locale.test.ts: the root type check cannot resolve its imports.
const { middleware } = await import("../../apps/ui/" + "middleware.js") as { middleware: (request: NextRequest) => NextResponse };
const { archivedLegalText } = await import("../../apps/ui/" + "lib/legal/archive.js") as {
  archivedLegalText: (kind: "TERMS" | "PRIVACY", sha256: string, preferredLocale: string, cwd: string) => unknown;
};

/*
 * The middleware answers an unknown version of the Terms or of the Privacy Policy with the site's whole "not found" page.
 * It must never do that to a published version, so its list is held here against the texts on the disk and the lookup the
 * pages make themselves.
 */
const ARCHIVE = resolve(import.meta.dirname, "../../apps/ui/legal/archive");
const ROOT = resolve(import.meta.dirname, "../..");
const files = readdirSync(ARCHIVE, { withFileTypes: true }).filter((entry) => entry.isDirectory())
  .flatMap(({ name }) => readdirSync(resolve(ARCHIVE, name)).filter((file) => file.endsWith(".md")).map((file) => file.slice(0, -3)));
const KINDS = [["terms", "TERMS"], ["privacy", "PRIVACY"]] as const;
const run = (path: string) => middleware(new NextRequest(`https://dezbatere.test${path}`));

describe("the addresses of the published legal versions", () => {
  it("are all known: every archived text has exactly one page, and the page's own lookup agrees", () => {
    expect(files.length).toBeGreaterThan(0);
    for (const sha256 of files) {
      const known = KINDS.filter(([path]) => !namesNoPublishedVersion(`/${path}/versions/${sha256}`));
      expect(known, sha256).toHaveLength(1);
      for (const [path, kind] of KINDS) {
        expect(namesNoPublishedVersion(`/${path}/versions/${sha256}`), `${path} ${sha256}`).toBe(archivedLegalText(kind, sha256, "en", ROOT) === null);
      }
    }
  });

  it("are left to their pages by the middleware, also with an escaped character, as is every other address", () => {
    const [sha256] = files;
    const path = KINDS.find(([kind]) => !namesNoPublishedVersion(`/${kind}/versions/${sha256!}`))![0];
    const escaped = `%${sha256!.charCodeAt(0).toString(16)}${sha256!.slice(1)}`;
    for (const address of [`/${path}/versions/${sha256!}`, `/${path}/versions/${escaped}`, "/terms/versions", "/privacy/versions", "/terms", "/privacy", "/terms/versions/a/b", "/privacy/versions/%E0%A4%A", "/nope", "/"]) {
      const response = run(address);
      expect(response.headers.get("x-middleware-next"), address).toBe("1");
      expect(response.headers.get("x-middleware-rewrite"), address).toBeNull();
    }
  });

  it("unknown ones go to an address no route has, with the same policy, nonce and headers as any other page", () => {
    const names = (response: NextResponse): string[] => [...response.headers.keys()].filter((name) => !/^x-middleware-(?:next|rewrite)$/u.test(name)).sort();
    for (const address of ["/terms/versions/deadbeef", "/privacy/versions/deadbeef", `/terms/versions/${"0".repeat(64)}`, "/privacy/versions/toString"]) {
      const response = run(address);
      expect(response.headers.get("x-middleware-rewrite"), address).toBe("https://dezbatere.test/_no-such-page");
      const policy = response.headers.get("content-security-policy")!;
      expect(policy, address).toContain(`'nonce-${response.headers.get("x-middleware-request-x-nonce")!}'`);
      expect(response.headers.get("x-middleware-request-content-security-policy"), address).toBe(policy);
      expect(names(response), address).toEqual(names(run("/nope")));
    }
    // Next keeps a folder whose name starts with "_" out of the routes, so no page can take that address.
    expect(readdirSync(resolve(ROOT, "apps/ui/app"))).not.toContain("_no-such-page");
  });

  it("the list holds no text: its module reads the manifest and the languages only", () => {
    const source = readFileSync(resolve(ROOT, "apps/ui/lib/legal/versionAddresses.ts"), "utf8");
    expect([...source.matchAll(/^import .* from "([^"]+)";$/gmu)].map((found) => found[1])).toEqual(["@debateai/legal-manifest", "../i18n/locales.js"]);
  });
});
