import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import owner from "../../packages/mail-templates/messages/en/owner.json";

describe("S04 review pass 1 contracts", () => {
  // 2026-11-19: the threat reports were removed, with their staff alert mail and their console's styles.
  it("has no staff alert mail for threat reports", () => {
    expect(Object.keys(owner).filter(key => key.startsWith("owner.threatReport."))).toEqual([]);
  });

  it("has no S04 console CSS in any of the design's stylesheets", () => {
    // The redesign (28 Nov 2026): app/globals.css and its delimited slice blocks are gone; the styles are the design's
    // (app/design/*.css and every screen's sheet), and none of them styles the removed console.
    const root = join(process.cwd(), "apps/ui/app/design");
    const sheets = [...readdirSync(root).filter((name) => name.endsWith(".css")),
      ...readdirSync(join(root, "screens")).filter((name) => name.endsWith(".css")).map((name) => `screens/${name}`)];
    expect(sheets.length).toBeGreaterThan(10);
    for (const name of sheets) {
      expect(readFileSync(join(root, name), "utf8"), name).not.toMatch(/threatReports?|threat-report|S04 threat reports staff console/iu);
    }
  });

  it("arms the S04 ask ceiling while ordinary proxy calls retain 30 seconds", async () => {
    // Property: the proxy leaves enough time for both question and language checks on POST /v1/asks.
    const previousBase = process.env.DIALECTICAL_API_BASE;
    process.env.DIALECTICAL_API_BASE = "http://api.internal:8000";
    const fetchStub = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({}));
    const armed: number[] = [];
    const originalTimeout = AbortSignal.timeout;
    const timeoutStub = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      armed.push(ms);
      return originalTimeout.call(AbortSignal, ms);
    });
    try {
      const route = await import("../../apps/ui/app/api/[...path]/route.js");
      await route.POST(new Request("https://app.test/api/v1/asks", { method: "POST", body: "{}" }),
        { params: Promise.resolve({ path: ["v1", "asks"] }) });
      expect(armed).toEqual([55_000]);
      armed.length = 0;
      await route.GET(new Request("https://app.test/api/v1/session"),
        { params: Promise.resolve({ path: ["v1", "session"] }) });
      expect(armed).toEqual([30_000]);
    } finally {
      timeoutStub.mockRestore();
      fetchStub.mockRestore();
      if (previousBase === undefined) delete process.env.DIALECTICAL_API_BASE;
      else process.env.DIALECTICAL_API_BASE = previousBase;
    }
  });
});
