import { describe, expect, it } from "vitest";
import type { GeoLookup } from "@debateai/geo";
import { pricingPlace } from "../../apps/api/src/billing/place.js";

describe("pricingPlace", () => {
  const PLACES: Record<string, { country: string; tor: boolean }> = {
    "198.51.100.20": { country: "DE", tor: false }, "198.51.100.40": { country: "DE", tor: true }
  };
  const geo: GeoLookup = { lookup: (ip) => PLACES[ip] ?? { country: "XX", tor: false }, close: () => undefined };
  const place = (over: Partial<Parameters<typeof pricingPlace>[0]>) =>
    pricingPlace({ geo, ip: "198.51.100.20", country: undefined, ...over });

  it("takes the chosen country, else the account's, else the connection's, else none", () => {
    expect(place({ country: "FR", accountCountry: "RO" })).toEqual({ country: "FR", status: "READY" });
    expect(place({ accountCountry: "RO" })).toEqual({ country: "RO", status: "READY" });
    expect(place({ accountCountry: null })).toEqual({ country: "DE", status: "READY" });
    expect(place({})).toEqual({ country: "DE", status: "READY" });
    expect(place({ ip: "203.0.113.9" })).toEqual({ country: null, status: "COUNTRY_NEEDED" });
  });

  it("prices an account country where the connection says nothing: Tor, an unknown address, no lookup", () => {
    for (const over of [{ ip: "198.51.100.40" }, { ip: "203.0.113.9" }, { ip: "not-an-address" }, { geo: undefined }]) {
      expect(place({ ...over, accountCountry: "RO" })).toEqual({ country: "RO", status: "READY" });
    }
  });

  it("prices the default country only where nothing else names one: no choice, no account country, no connection country", () => {
    for (const over of [{ ip: "198.51.100.40" }, { ip: "203.0.113.9" }, { ip: "not-an-address" }, { geo: undefined }, { accountCountry: null }]) {
      const ip = "ip" in over || "geo" in over ? {} : { ip: "203.0.113.9" };
      expect(place({ ...ip, ...over, defaultCountry: "RO" })).toEqual({ country: "RO", status: "READY" });
    }
    // Every other source still comes first.
    expect(place({ country: "FR", defaultCountry: "RO" })).toEqual({ country: "FR", status: "READY" });
    expect(place({ accountCountry: "IT", defaultCountry: "RO" })).toEqual({ country: "IT", status: "READY" });
    expect(place({ defaultCountry: "RO" })).toEqual({ country: "DE", status: "READY" });
    // No default given: as before, a country is asked for.
    expect(place({ ip: "203.0.113.9", defaultCountry: null })).toEqual({ country: null, status: "COUNTRY_NEEDED" });
  });

  it("prices the US and Canada before tax, the tax added at checkout, with no postal code asked", () => {
    expect(place({ accountCountry: "US" })).toEqual({ country: "US", status: "TAX_AT_PAYMENT" });
    expect(place({ country: "CA" })).toEqual({ country: "CA", status: "TAX_AT_PAYMENT" });
    expect(place({ ip: "203.0.113.9", defaultCountry: "US" })).toEqual({ country: "US", status: "TAX_AT_PAYMENT" });
  });
});
