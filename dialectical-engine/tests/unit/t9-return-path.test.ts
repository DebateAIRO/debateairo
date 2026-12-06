import { describe, expect, it } from "vitest";
import { PublicDebateSummarySchema } from "@debateai/contract";
import {
  DEFAULT_RETURN_PATH,
  RETURN_PATH_ALLOW_LIST,
  safeReturnPath,
  signInHref
} from "../../apps/ui/lib/returnPath.js";

const ACCEPTED_PUBLIC_REF = "3f2a1b4c-9d8e-4f70-b1c2-5a6d7e8f9012";

describe("T9 return-path validation", () => {
  it.each(RETURN_PATH_ALLOW_LIST)("accepts allow-listed path %s", (path) => {
    expect(safeReturnPath(path)).toBe(path);
  });

  it("accepts a bounded public debate path", () => {
    const path = "/public/debate/7f6c5b4a-3210-4fed-8cba-9876543210ab";

    expect(safeReturnPath(path)).toBe(path);
  });

  it("accepts a UUID public debate path", () => {
    const path = `/public/debate/${ACCEPTED_PUBLIC_REF}`;

    expect(safeReturnPath(path)).toBe(path);
  });

  it("keeps the accepted public ref aligned with the contract schema", () => {
    expect(
      PublicDebateSummarySchema.shape.public_ref.safeParse(ACCEPTED_PUBLIC_REF).success
    ).toBe(true);
  });

  it.each([
    ["/debates/a1b2c3d4-e5f6-4789-abcd-0123456789ef", "/debates/a1b2c3d4-e5f6-4789-abcd-0123456789ef"],
    ["/debates/a1b2c3d4-e5f6-4789-abcd-0123456789ef?level=plain&path=p-1", "/debates/a1b2c3d4-e5f6-4789-abcd-0123456789ef?level=plain&path=p-1"],
    ["/debates/a1b2c3d4-e5f6-4789-abcd-0123456789ef/report", "/debates/a1b2c3d4-e5f6-4789-abcd-0123456789ef/report"],
    ["/public/debate/a1b2c3d4-e5f6-4789-abcd-0123456789ef?dig=p-fares&under=b1b2c3d4-e5f6-4789-abcd-0123456789ef", "/public/debate/a1b2c3d4-e5f6-4789-abcd-0123456789ef?dig=p-fares&under=b1b2c3d4-e5f6-4789-abcd-0123456789ef"]
  ])("public-f13: a signed-out link to a V4 debate, its report or a public dig box comes back to it (%s)", (raw, expected) => {
    expect(safeReturnPath(raw)).toBe(expected);
  });

  it.each([
    ["v4 debate without an id", "/debates/"],
    ["v4 debate non-uuid id", "/debates/not-a-run"],
    ["v4 debate traversal", "/debates/a1b2c3d4-e5f6-4789-abcd-0123456789ef/../../settings"],
    ["v4 debate other sub-path", "/debates/a1b2c3d4-e5f6-4789-abcd-0123456789ef/report/pdf"],
    ["v4 debate prefix", "/debates/debatex/a1b2c3d4-e5f6-4789-abcd-0123456789ef"],
    ["scheme-relative v4 debate", "//evil.example/v4/debate/a1b2c3d4-e5f6-4789-abcd-0123456789ef"]
  ])("rejects the V4 debate shape %s", (_case, raw) => {
    expect(safeReturnPath(raw)).toBe(DEFAULT_RETURN_PATH);
  });

  it.each([
    ["/new?x=1", "/new?x=1"],
    [
      "/public/debate/a1b2c3d4-e5f6-4789-abcd-0123456789ef?from=share",
      "/public/debate/a1b2c3d4-e5f6-4789-abcd-0123456789ef?from=share"
    ]
  ])("preserves accepted return path %s unchanged", (raw, expected) => {
    expect(safeReturnPath(raw)).toBe(expected);
  });

  it.each([
    ["scheme-relative authority", "//evil.example"],
    ["slash then backslash", "/\\evil"],
    ["leading backslash", "\\evil"],
    ["absolute URL", "http://evil"],
    ["allow-list prefix", "/newx"],
    ["path traversal", "/new/../settings"],
    ["missing public debate ref", "/public/debate/"],
    ["public debate dot-dot ref", "/public/debate/.."],
    ["public debate dot ref", "/public/debate/."],
    ["129-char non-uuid ref rejected on shape", `/public/debate/${"a".repeat(129)}`],
    ["null", null],
    ["undefined", undefined],
    ["empty", ""]
  ])("rejects %s", (_case, raw) => {
    expect(safeReturnPath(raw)).toBe(DEFAULT_RETURN_PATH);
  });

  it.each([
    ["/checkout?plan=PLUS", "/checkout?plan=PLUS"],
    ["/checkout/return?charge=0123456789abcdef0123456789abcdef", "/checkout/return?charge=0123456789abcdef0123456789abcdef"],
    ["/settings/card", "/settings/card"],
    // P20: back from the bank's card check signed out, the sign-in returns to the charge it must poll.
    ["/settings/card?charge=fedcba9876543210fedcba9876543210", "/settings/card?charge=fedcba9876543210fedcba9876543210"]
  ])("preserves the paid-plans return path %s (spec 2026-09-29 §2.10)", (raw, expected) => {
    expect(safeReturnPath(raw)).toBe(expected);
  });

  it.each([
    ["checkout prefix", "/checkoutx?plan=PLUS"],
    ["checkout traversal", "/checkout/../new"],
    ["checkout sub-path", "/checkout/other"],
    ["scheme-relative checkout", "//evil.example/checkout?plan=PLUS"],
    ["encoded authority", "/%2F%2Fevil.example"],
    ["settings card traversal", "/settings/card/../../x"]
  ])("rejects the open-redirect shape %s", (_case, raw) => {
    expect(safeReturnPath(raw)).toBe(DEFAULT_RETURN_PATH);
  });
});
import {safeSocialReturnPath} from '../../apps/ui/lib/returnPath.js';
import {BeginSocialLoginRequestSchema,BeginSocialStepUpRequestSchema} from '@debateai/contract';
it('ordinary success defaults to /debates (V4 review ask-f1) and OAuth admits only exact closed routes including Security',()=>{expect(DEFAULT_RETURN_PATH).toBe('/debates');for(const path of ['/new','/settings/security'] as const){expect(safeSocialReturnPath(path)).toBe(path);expect(BeginSocialLoginRequestSchema.safeParse({next:path}).success).toBe(true);expect(BeginSocialStepUpRequestSchema.safeParse({authorization:{action:'CHANGE_EMAIL'},next:path}).success).toBe(true);}for(const path of ['//evil.invalid','https://evil.invalid','/settings/security/../x','/new?next=//evil.invalid','/settings/security#token=secret']){expect(safeSocialReturnPath(path)).toBe('/new');expect(BeginSocialLoginRequestSchema.safeParse({next:path}).success).toBe(false);}});

/*
 * V4 review ask-f1: sign-in from a page carries the way back to that page, its query included (a question handed in by a
 * link, the reading level), whenever sign-in may return there. Anywhere else it is the plain sign-in page, whose default
 * is the new ask page. The outside sign-in list is the database's own and does not take /debates yet (a migration's work), so
 * it still falls back to /new.
 */
describe("V4 review ask-f1: the way back through sign-in", () => {
  it.each([
    ["/debates", "/login?next=%2Fdebates"],
    ["/debates?topic=Should%20Romania%20build%20nuclear%20plants%3F&level=plain", `/login?next=${encodeURIComponent("/debates?topic=Should%20Romania%20build%20nuclear%20plants%3F&level=plain")}`],
    ["/settings/security", "/login?next=%2Fsettings%2Fsecurity"],
    ["/debates#token=secret", "/login?next=%2Fdebates"],
    // public-f13: a V4 debate's map is now on the return list, so its way back travels too.
    ["/debates/11111111-1111-4111-8111-111111111111", "/login?next=%2Fdebates%2F11111111-1111-4111-8111-111111111111"],
    ["/debate/11111111-1111-4111-8111-111111111111", "/login"],
    ["/pricing", "/login"],
    ["//evil.example/v4", "/login"],
    ["", "/login"]
  ])("from %s, sign-in is %s", (here, href) => {
    expect(signInHref(here)).toBe(href);
  });

  it("keeps a question handed in by a link through the sign-in page's own return", () => {
    const next = new URL(signInHref("/debates?topic=Why%20now%3F"), "https://example.invalid").searchParams.get("next");
    expect(safeReturnPath(next)).toBe("/debates?topic=Why%20now%3F");
  });

  it("an outside sign-in from the new page still returns to /new until the database list takes /debates", () => {
    expect(safeSocialReturnPath("/debates")).toBe("/new");
    expect(BeginSocialLoginRequestSchema.safeParse({ next: "/debates" }).success).toBe(false);
  });
});
