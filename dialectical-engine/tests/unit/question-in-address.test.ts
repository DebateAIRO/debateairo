import { describe, expect, it } from "vitest";
import { addressWithoutQuestion, stateWithoutQuestion } from "../../apps/ui/lib/questionInAddress.js";

/* A question leaves an address and the router's copies of it, and everything else there stays. */
const Q = "Should trams run all night, & who pays?";
const ASKED = `topic=${encodeURIComponent(Q)}`;

describe("an address without the question it carried", () => {
  it.each([
    [`/debates?${ASKED}`, "/debates"],
    [`/debates?${ASKED}&level=plain#box`, "/debates?level=plain#box"],
    [`/debates?level=plain&${ASKED}&topic=second`, "/debates?level=plain"],
    [`/debates?${ASKED}#box`, "/debates#box"],
    ["/debates?step=2&again=a%20b", "/debates?step=2&again=a%20b"],
    ["/debates#topic=1", "/debates#topic=1"],
    ["/debates", "/debates"]
  ])("%s", (address, without) => {
    expect(addressWithoutQuestion(address)).toBe(without);
  });
});

describe("an entry's state without the question", () => {
  it("the router's tree names the page without it, whatever else the page was asked for, and the rest is untouched", () => {
    const state = (page: string, address: string) => ({ __NA: true, n: null, v4ask: { step: "ask", line: "key-1" },
      tree: ["", { children: ["debates", { children: [page, {}, address, "refresh"] }] }, null, true] });
    const before = state(`__PAGE__?${JSON.stringify({ topic: Q, level: "plain" })}`, `/debates?${ASKED}&level=plain`);
    const text = JSON.stringify(before);
    expect(stateWithoutQuestion(before)).toEqual(state('__PAGE__?{"level":"plain"}', "/debates?level=plain"));
    expect(stateWithoutQuestion(state(`__PAGE__?${JSON.stringify({ topic: Q })}`, `/debates?${ASKED}`))).toEqual(state("__PAGE__", "/debates"));
    expect(JSON.stringify(before)).toBe(text);
  });

  it("a page name that cannot be read keeps nothing of it; no state stays no state", () => {
    expect(stateWithoutQuestion([`__PAGE__?{"topic":"${Q}`])).toEqual(["__PAGE__"]);
    expect(stateWithoutQuestion(null)).toBeNull();
    expect(stateWithoutQuestion(["__PAGE__", "topics"])).toEqual(["__PAGE__", "topics"]);
  });
});
