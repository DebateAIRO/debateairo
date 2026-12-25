import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { safeReturnPath, signInHref } from "../../apps/ui/lib/returnPath.js";
import { endsOn, sentTo } from "../support/old-debate-address.js";

// The older debate page, its PDF and its one-debate download are closed: every address that led to one opens the same debate's page.
const RUN = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("RELEASE_KEY", "");
  vi.stubEnv("DEBATEAI_SOURCE_REVISION", "e".repeat(40));
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("the older debate page's addresses", () => {
  it.each([
    ["the page", `/debate/${RUN}`, `/debates/${RUN}`],
    ["the page as a new question opened it", `/debate/${RUN}?starting=1`, `/debates/${RUN}?starting=1`],
    ["its PDF", `/debate/${RUN}/report`, `/debates/${RUN}/report`],
    ["an answer's id, which the debate's page reads too", "/debate/answer-7", "/debates/answer-7"],
    ["an id that is no debate's: its page says so", "/debate/nothing-here", "/debates/nothing-here"],
    ["an id with a written-out sign", "/debate/run%3A7", "/debates/run%3A7"],
    ["the address in older emails", `/v4/debate/${RUN}`, `/debates/${RUN}`],
    ["the report's address in older emails", `/v4/debate/${RUN}/report`, `/debates/${RUN}/report`]
  ])("%s: in one step, and no further", async (_name, from, to) => {
    // A browser keeps a permanent redirect: the older page's are not, for as long as its code could open again.
    expect(await sentTo(from)).toEqual({ address: to, permanent: from.startsWith("/v4/") });
    expect(await sentTo(to)).toBeNull();
    expect(await endsOn(from)).toBe(to);
  });

  it.each([
    `/debates/${RUN}`, `/debates/${RUN}/report`, `/debates/${RUN}/report/pdf`, "/debates", `/public/debate/${RUN}`, `/public/debate/${RUN}/report`,
    "/debate", `/debate/${RUN}/something`, "/"
  ])("%s opens as it is", async (address) => {
    expect(await sentTo(address)).toBeNull();
  });

  it("signed out: sign-in comes back to the page the old address leads to, never to the old address", async () => {
    for (const old of [`/debate/${RUN}`, `/debate/${RUN}/report`, `/debate/${RUN}?starting=1`]) {
      const here = await endsOn(old);
      const next = new URL(signInHref(here), "https://example.invalid").searchParams.get("next");
      expect(next).toBe(here);
      expect(safeReturnPath(next)).toBe(here);
    }
  });

  it("leaves the older page's code in the tree, saying at its top why and what removes it", () => {
    const folder = resolve(import.meta.dirname, "../../apps/ui/app/debate/[id]");
    for (const file of ["page.tsx", "DebatePageClient.tsx", "report/route.ts"]) expect(existsSync(resolve(folder, file)), file).toBe(true);
    const page = readFileSync(resolve(folder, "page.tsx"), "utf8");
    expect(page.startsWith("/*\n * The older debate page. Nobody can open it:")).toBe(true);
    expect(page.slice(0, page.indexOf("*/"))).toMatch(/deleted from a list the owner approves first/u);
  });
});
