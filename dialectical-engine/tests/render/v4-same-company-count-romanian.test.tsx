import { describe, expect, it } from "vitest";
import ro from "../../apps/ui/messages/ro/v4.json" with { type: "json" };
import { howSureSentence } from "../../apps/ui/components/v4/V4TrustBar.js";

describe("the number of grey points in Romanian", () => {
  it("one point takes the singular, more take the plural (with no noun after the number, 20 and more read as 2 does)", () => {
    const said = (grey: number) => howSureSentence({ SURE: 0, SURE_FOR_CASE: 0, STILL_ARGUED: 1, DIDNT_HOLD: 0 }, ro as Record<string, string>, 0, true, grey);
    expect(said(1)).toMatch(/(?:^| )1 verificat doar de un model de IA al aceleiași companii$/u);
    for (const grey of [2, 19, 20, 101]) expect(said(grey)).toMatch(new RegExp(`(?:^| )${String(grey)} verificate doar de un model de IA al aceleiași companii$`, "u"));
  });
});
