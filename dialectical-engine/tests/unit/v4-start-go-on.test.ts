/** How a kept question's reading goes on as it is opened (startGoOnOf): waited for, put together, asked for again, or left as it was. */
import { describe, expect, it } from "vitest";
import { START_JOIN_WITHIN_MS, closedWords, startGoOnOf, type V4StartKept } from "../../apps/ui/lib/v4/startKept.js";
import { newSavedPerson, newStartStepKey, savedSigner } from "../support/saved-questions.js";

const NOW = 1_797_000_000_000;
const signs = savedSigner(newStartStepKey(), newSavedPerson());
const keptOf = (over: Partial<V4StartKept>): V4StartKept => ({ check: { ref: "c.r" }, menu: null, lists: [], lateLists: [], end: "LEFT_EARLY",
  tried: { id: "t", at: NOW - 60_000 }, ...over } as V4StartKept);
const LONG_AGO = { id: "t", at: NOW - START_JOIN_WITHIN_MS };
const goOn = (over: Partial<V4StartKept>, input: Partial<Parameters<typeof startGoOnOf>[1]> = {}) =>
  startGoOnOf(keptOf(over), { pressed: false, readable: true, seats: 4, now: NOW, ...input });
const lists = (count: number) => Array.from({ length: count }, (_, at) => signs.late(at + 1));

describe("how a kept reading goes on", () => {
  it("while the server still remembers it, the same AIs are waited for; not once every list is in the copy", () => {
    expect(goOn({})).toBe("JOIN");
    expect(goOn({ lateLists: lists(3) })).toBe("JOIN");
    expect(goOn({ lateLists: lists(4) })).toBe("MERGE");
    // A copy that does not say how many AIs were asked is waited for.
    expect(goOn({ lateLists: lists(4) }, { seats: null })).toBe("JOIN");
  });

  it("later, the lists that came are put together, also when some never came; with none, only Next asks again", () => {
    expect(goOn({ tried: LONG_AGO, lateLists: lists(2) })).toBe("MERGE");
    expect(goOn({ tried: LONG_AGO })).toBeNull();
    expect(goOn({ tried: LONG_AGO }, { pressed: true })).toBe("AGAIN");
  });

  it("a finished reading stays as it is; one no longer valid on today's plan is asked again only by Next", () => {
    expect(goOn({ end: "READY" }, { pressed: true })).toBeNull();
    expect(goOn({ menu: {} as never })).toBe("LAND");
    expect(goOn({ lateLists: lists(4) }, { readable: false })).toBeNull();
    expect(goOn({ lateLists: lists(4) }, { readable: false, pressed: true })).toBe("AGAIN");
  });

  it("a copy kept before questions had a try is never taken for one the server still remembers", () => {
    const { tried: _none, ...before } = keptOf({ lateLists: lists(1) });
    expect(startGoOnOf(before as V4StartKept, { pressed: false, readable: true, seats: 4, now: NOW })).toBe("MERGE");
  });

  it("the same words are the same question whatever their spaces and capitals; other words are not", () => {
    expect(closedWords("  Should we\n build  it? ")).toBe(closedWords("should we build it?"));
    expect(closedWords("Should we build it?")).not.toBe(closedWords("Should we build it"));
  });
});
