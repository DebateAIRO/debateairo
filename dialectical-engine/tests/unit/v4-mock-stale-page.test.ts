import { describe, expect, it } from "vitest";
import { PublicDebateSchema, PublicDigNotFoundSchema, PublicDigRefusalCauseSchema } from "../../packages/contract/src/index.js";
import { DIG_STALE_SCENES, stalePageOf, staleRefusalOf } from "../../tools/v4-mock-api/stale-page.js";
import { PUBLIC_REF, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";

/* The local stand-in's public page that went out of date: what it answers is what the server answers, and every page it then serves is a page. */
describe("the mock's page that went out of date", () => {
  const debate = seedPublicDebates().find((one) => one.public_ref === PUBLIC_REF)!;
  const place = { public_ref: PUBLIC_REF, places: ["path:p-fares"] };
  const scenes = DIG_STALE_SCENES.filter((scene) => scene !== "OFF");

  it("refuses with the contract's causes, each in the answer its status has; an older server names none", () => {
    const named = scenes.filter((scene) => scene !== "OLDER_SERVER").map((scene) => staleRefusalOf(scene));
    expect(new Set(named.map((one) => one.body.message))).toEqual(new Set(PublicDigRefusalCauseSchema.options));
    for (const { status, body } of named) expect(status === 404 ? PublicDigNotFoundSchema.safeParse(body).success : body.error === "PUBLIC_DIG_NEEDS_A_PATH", body.message).toBe(true);
    expect(PublicDigRefusalCauseSchema.safeParse(staleRefusalOf("OLDER_SERVER").body.message).success).toBe(false);
  });

  it("serves a valid page after each, changed where the cause says; the seeded page itself never changes", () => {
    const before = JSON.stringify(debate);
    for (const scene of scenes) {
      const next = stalePageOf(debate, scene, place) as unknown;
      if (scene === "NOT_PUBLIC") { expect(next).toBeNull(); continue; }
      expect(PublicDebateSchema.safeParse(next).success, scene).toBe(true);
      expect(JSON.stringify(next) === before, scene).toBe(scene === "UNDER_REVIEW");
    }
    expect(JSON.stringify(debate)).toBe(before);
  });
});
