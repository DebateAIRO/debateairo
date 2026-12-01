import { describe, expect, it } from "vitest";
import {
  REGION_COUNTRIES, SERVED_REGION_COUNTRIES, SERVED_REGION_COUNTRY_CODES, SERVED_US_STATES, US_STATES
} from "@debateai/kernel";
import { COUNTRY_POLICY_DEPLOYMENT_REGISTER_ROW, countryPolicyFromValue, countryRule, declaredRegionRule } from "@debateai/register";

/**
 * The country selector (sign-up, social sign-up, the pricing page) offers only the places we serve: where the
 * country policy opens sign-up. The full vocabulary stays what the server parses, so the gate still refuses the rest.
 */
const policy = countryPolicyFromValue(COUNTRY_POLICY_DEPLOYMENT_REGISTER_ROW.value, COUNTRY_POLICY_DEPLOYMENT_REGISTER_ROW.sourceRef);

describe("the selector offers only served places", () => {
  it("S1 lists exactly the vocabulary's countries whose sign-up the policy opens", () => {
    const open = REGION_COUNTRIES.filter(({ code }) => countryRule(policy, code).signup).map(({ code }) => code);
    expect(SERVED_REGION_COUNTRY_CODES).toEqual(open);
    expect(SERVED_REGION_COUNTRIES.every(({ code }) => countryRule(policy, code).signup)).toBe(true);
  });

  it("S2 every country the policy opens is in the vocabulary, so none is left out of the selector", () => {
    const opened = Object.entries(policy.countries).filter(([, rule]) => rule.signup).map(([code]) => code).sort();
    expect([...SERVED_REGION_COUNTRY_CODES].sort()).toEqual(opened);
    expect(policy.defaultRule.signup).toBe(false);
  });

  it("S3 no closed, excluded, sanctioned or provider-refused country is offered", () => {
    for (const code of ["GB", "UA", "CH", "LI", "TR", "BR", "IN", "IL", "TW", "RU", "BY", "KP", "CN", "IR", "VN", "ZA", "RS", "EG"]) {
      expect(SERVED_REGION_COUNTRY_CODES).not.toContain(code);
    }
  });

  it("S5 the US state list leaves out exactly the states the policy closes", () => {
    const open = US_STATES.filter(({ code }) => declaredRegionRule(policy, { country: "US", usState: code }).signup);
    expect(SERVED_US_STATES).toEqual(open);
    expect(SERVED_US_STATES.map(({ code }) => code)).not.toContain("TN");
    expect(SERVED_US_STATES.map(({ code }) => code)).not.toContain("MS");
    expect(SERVED_US_STATES).toHaveLength(US_STATES.length - 2);
  });

  it("S4 the list holds the 37 places we serve", () => {
    expect(SERVED_REGION_COUNTRIES).toHaveLength(37);
  });
});
