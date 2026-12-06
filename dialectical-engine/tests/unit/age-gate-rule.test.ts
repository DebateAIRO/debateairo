import { describe, expect, it } from "vitest";
import * as kernel from "@debateai/kernel";
import { AGE_RULE_VERSION, MIN_AGE } from "@debateai/kernel";

/* Age gate — the one shared rule: one minimum age for every country, confirmed with the "I am 18 or over." box. */

describe("the age rule", () => {
  it("is a single 18 for every country", () => {
    expect(MIN_AGE).toBe(18);
  });

  it("keeps the version the database's onboarding step accepts", () => {
    // identity.read_onboarding_requirements (migration 0100) refuses any other version and counts an age record of
    // another version as not done; a new version needs a database change first.
    expect(AGE_RULE_VERSION).toBe("age-gate/v2-single-min-age-18");
    expect(AGE_RULE_VERSION).toMatch(/^[a-z0-9][a-z0-9./-]{0,99}$/);
  });

  it("keeps no date-of-birth helpers", () => {
    for (const name of ["checkDob", "meetsMinimumAge", "dobFromIso", "dobToIso", "parseDobPaste", "dobOrderForLocale"]) {
      expect(kernel, name).not.toHaveProperty(name);
    }
  });
});
