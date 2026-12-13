// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";

/*
 * The website's own switch for private copies (apps/ui/lib/v4/privateCopySwitch.ts, PRIVATE_COPY_OFFERED, off by default): while it is
 * off, the copy's address is the site's ordinary not-found page and reads nothing; on, it draws the copy's frame. The public debate's
 * server page hands the switch to its client, which reads nothing of private copies while it is off. The server's pieces are stood in.
 */
const seen = vi.hoisted(() => ({ reads: 0, cookies: 0 }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NEXT_NOT_FOUND"); }, useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("next/headers", () => ({
  cookies: async () => { seen.cookies += 1; return { get: () => undefined }; },
  headers: async () => new Headers()
}));
vi.mock("@/lib/serverApi", () => ({
  createServerContractClient: () => ({ readPublicDebate: async () => { seen.reads += 1; return { language: "en", public_ref: "f1000000-0000-4000-8000-000000000001" }; } }),
  readTrustedClientIp: () => undefined,
  readSessionCookie: () => null
}));
vi.mock("@/lib/billing/footerBilling", () => ({ lineFooterBilling: async () => ({ billingOn: false }) }));

import PrivateCopyPage from "../../apps/ui/app/public/debate/[id]/private-copy/page.js";
import PublicDebatePage from "../../apps/ui/app/public/debate/[id]/page.js";

const REF = "f1000000-0000-4000-8000-000000000001";
afterEach(() => { vi.unstubAllEnvs(); seen.reads = 0; seen.cookies = 0; });

describe("the copy's address and the website's switch", () => {
  it.each([[undefined], ["false"], ["yes"]])("off (%s): the site's not-found page, and nothing is read", async (value) => {
    if (value !== undefined) vi.stubEnv("PRIVATE_COPY_OFFERED", value);
    else vi.stubEnv("PRIVATE_COPY_OFFERED", undefined as unknown as string);
    await expect(PrivateCopyPage({ params: Promise.resolve({ id: REF }) })).rejects.toThrow("NEXT_NOT_FOUND");
    expect(seen).toEqual({ reads: 0, cookies: 0 });
  });

  it("on: the copy's frame is drawn", async () => {
    vi.stubEnv("PRIVATE_COPY_OFFERED", "true");
    const page = await PrivateCopyPage({ params: Promise.resolve({ id: REF }) });
    expect((page.props as { publicRef: string }).publicRef).toBe(REF);
    expect(seen.reads).toBe(1);
  });
});

describe("the public debate's server page and the website's switch", () => {
  it.each([[undefined, false], ["false", false], ["true", true]] as const)("PRIVATE_COPY_OFFERED=%s: the client is told %s", async (value, on) => {
    vi.stubEnv("PRIVATE_COPY_OFFERED", value as unknown as string);
    const page = await PublicDebatePage({ params: Promise.resolve({ id: REF }) });
    expect((page.props as { privateCopyOn: boolean }).privateCopyOn).toBe(on);
  });
});
