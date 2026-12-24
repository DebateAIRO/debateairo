/** How a kept question's reading goes on as it is opened (startGoOnOf): listened to, shown, asked for, or left as it was. */
import { describe, expect, it } from "vitest";
import { START_JOIN_WITHIN_MS, closedWords, sameWords, startGoOnOf, type V4StartKept } from "../../apps/ui/lib/v4/startKept.js";
import { newSavedPerson, newStartStepKey, savedSigner } from "../support/saved-questions.js";

const NOW = 1_797_000_000_000;
/** What "Show me the paths" asked the lists for. */
const ASKED = { line: "Should we build it?", answers: [] };
const signs = savedSigner(newStartStepKey(), newSavedPerson());
const keptOf = (over: Partial<V4StartKept>): V4StartKept => ({ check: { ref: "c.r" }, menu: null, lists: [], lateLists: [], end: "LEFT_EARLY",
  tried: { id: "t", at: NOW - 60_000 }, listsAsked: true, listsFor: ASKED, ...over } as V4StartKept);
const LONG_AGO = { id: "t", at: NOW - START_JOIN_WITHIN_MS };
const goOn = (over: Partial<V4StartKept>, input: Partial<Parameters<typeof startGoOnOf>[1]> = {}) =>
  startGoOnOf(keptOf(over), { pressed: false, readable: true, now: NOW, ...input });
const lists = (count: number) => Array.from({ length: count }, (_, at) => signs.late(at + 1));

describe("how a kept reading goes on", () => {
  it("a reload or Pick up only listens, and only while the AIs may still be writing; it never asks", () => {
    expect(goOn({})).toBe("JOIN");
    expect(goOn({ lateLists: lists(4) })).toBe("JOIN");
    expect(goOn({ end: "NONE", noneReason: "TRANSPORT" })).toBe("JOIN");
    expect(goOn({ end: "NONE", noneReason: "NO_LISTS" })).toBeNull();
    expect(goOn({ tried: LONG_AGO, lateLists: lists(2) })).toBeNull();
    expect(goOn({ tried: LONG_AGO })).toBeNull();
  });

  it("the person's own Next asks for what is missing, whenever that is", () => {
    for (const over of [{}, { tried: LONG_AGO }, { tried: LONG_AGO, lateLists: lists(4) }, { end: "NONE" as const, noneReason: "NO_LISTS" as const }]) {
      expect(goOn(over, { pressed: true })).toBe("ASK");
    }
  });

  it("a finished reading stays as it is; one no longer valid on today's plan is read anew only by Next", () => {
    expect(goOn({ end: "READY" }, { pressed: true })).toBeNull();
    expect(goOn({ menu: {} as never })).toBe("LAND");
    expect(goOn({ lateLists: lists(4) }, { readable: false })).toBeNull();
    expect(goOn({ lateLists: lists(4) }, { readable: false, pressed: true })).toBe("AGAIN");
  });

  it("a copy kept before questions had a try is never taken for one the server still remembers", () => {
    const { tried: _none, ...before } = keptOf({ lateLists: lists(1) });
    expect(startGoOnOf(before as V4StartKept, { pressed: false, readable: true, now: NOW })).toBeNull();
  });

  it("a step 2 left before \"Show me the paths\" opens at that button, whoever opens it: nothing is asked, and nothing is listened to", () => {
    for (const pressed of [false, true]) expect(goOn({ listsAsked: false, listsFor: null }, { pressed })).toBeNull();
    expect(goOn({ listsAsked: false, listsFor: null }, { pressed: true, readable: false })).toBe("AGAIN");
  });

  it("a copy that does not say which words and answers its lists were asked for (the release before kept it) is read anew by Next, and only then", () => {
    for (const listsFor of [null, undefined]) {
      expect(goOn({ listsFor, lateLists: lists(2) } as Partial<V4StartKept>)).toBeNull();
      expect(goOn({ listsFor, lateLists: lists(2) } as Partial<V4StartKept>, { pressed: true })).toBe("AGAIN");
      // Its paths, though, are there.
      expect(goOn({ listsFor, menu: {} as never } as Partial<V4StartKept>)).toBe("LAND");
    }
  });

  it("the same words are the same question whatever their spaces and capitals; other words are not", () => {
    expect(closedWords("  Should we\n build  it? ")).toBe(closedWords("should we build it?"));
    expect(sameWords("  Should we\n build  it? ")).toBe("Should we build it?");
    expect(sameWords("Should WE build it?")).not.toBe(sameWords("Should we build it?"));
    expect(closedWords("Should we build it?")).not.toBe(closedWords("Should we build it"));
  });
});
