// tests/unit/v4-dig-brief-page.test.ts
// The dig brief on the page (apps/ui/lib/v4/digBrief.ts) and in the stand-in API (tools/v4-mock-api/dig-brief.ts): which point the page names
// for a dig (only a dig of exactly one point gets a brief), the point's own words when no brief comes, a read that never blocks the dig (any
// refusal, failure or wait past the page's bound is NONE), and the stand-in's scenes, each a reply the contract accepts. Made-up words.
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError, DigBriefResponseSchema } from "@debateai/contract";
import { briefFallbackOf, briefPlaceOf, DIG_BRIEF_PAGE_WAIT_MS, readDigBrief } from "../../apps/ui/lib/v4/digBrief.js";
import { openPick, ownViewPick } from "../../apps/ui/lib/v4/suggestions.js";
import type { DigTarget, V4OpenQuestion, V4Path } from "../../apps/ui/lib/v4/types.js";
import { DIG_BRIEF_SCENES, mockDigBrief, mockDigBriefAnswer } from "../../tools/v4-mock-api/dig-brief.js";

const PATH: V4Path = { id: "n-smr", fate: "HELD_UP", line: "Small reactors could help later.", points: [],
  counts: { SURE: 0, SURE_FOR_CASE: 0, STILL_ARGUED: 0, DIDNT_HOLD: 0 }, unchecked: 0, open: [] };
const card = (id: string, text: string, kind: V4OpenQuestion["kind"] = "WOULD_CHANGE"): V4OpenQuestion => ({ id, kind, text, star: false, pathId: null });
const BRIEF = mockDigBrief("w");
const REQUEST = { parent_run_id: "11111111-1111-4111-8111-111111111111", place: "w" };

afterEach(() => {
  vi.useRealTimers();
});

describe("the point a dig names for its brief", () => {
  it("one point: what would change the answer, an objection, a still-argued point, a whole path, or one card picked alone", () => {
    expect(briefPlaceOf({ kind: "open", questions: [card("w", "Gas gets cheap.")] })).toBe("w");
    expect(briefPlaceOf({ kind: "open", questions: [card("o:2", "Waste is unsolved.", "OBJECTION")] })).toBe("o:2");
    expect(briefPlaceOf({ kind: "path", path: PATH })).toBe("path:n-smr");
    expect(briefPlaceOf({ kind: "picks", path: PATH, picks: [openPick(card("p:n-smr-cost", "Costs fall.", "STILL_ARGUED"))] })).toBe("p:n-smr-cost");
  });
  it("several points, or picks the person shaped: no brief, the dig goes as before", () => {
    expect(briefPlaceOf({ kind: "open", questions: [card("w", "A."), card("o:0", "B.", "OBJECTION")] })).toBeNull();
    const shaped: DigTarget = { kind: "picks", path: PATH, picks: [openPick(card("p:x", "A.", "STILL_ARGUED")), ownViewPick(PATH.id, "My view.", 0)] };
    expect(briefPlaceOf(shaped)).toBeNull();
    expect(briefPlaceOf({ kind: "picks", path: PATH, picks: [ownViewPick(PATH.id, "My view.", 0)] })).toBeNull();
  });
  it("the point's own words are the question when no brief comes", () => {
    expect(briefFallbackOf({ kind: "open", questions: [card("w", "Gas gets cheap.")] })).toBe("Gas gets cheap.");
    expect(briefFallbackOf({ kind: "path", path: PATH })).toBe(PATH.line);
  });
});

describe("reading the brief never blocks the dig", () => {
  it("the server's brief", async () => {
    // A reply without signed candidate paths (no signing key on the server): the brief is ready, and the wider dig is not offered.
    expect(await readDigBrief(REQUEST, new AbortController().signal, async () => ({ source: "AI", brief: BRIEF })))
      .toEqual({ kind: "READY", brief: BRIEF, candidatePaths: null, wordsRef: null });
    // With the brief's lines signed, the reference is kept to go back with the dig.
    expect(await readDigBrief(REQUEST, new AbortController().signal, async () => ({ source: "AI", brief: BRIEF, words_ref: "a.b" })))
      .toEqual({ kind: "READY", brief: BRIEF, candidatePaths: null, wordsRef: "a.b" });
  });
  it("no brief, a refusal or a failure: NONE", async () => {
    const signal = new AbortController().signal;
    expect(await readDigBrief(REQUEST, signal, async () => ({ source: "NONE" }))).toEqual({ kind: "NONE" });
    expect(await readDigBrief(REQUEST, signal, async () => { throw new Error("409 PUBLIC_DIG_CARD_DIGGING"); })).toEqual({ kind: "NONE" });
  });
  it("a card someone is digging or has dug: REFUSED with its code, said at once; any other refusal is NONE", async () => {
    const signal = new AbortController().signal;
    const refusedWith = (status: number, code: string) => async () => { throw new ContractHttpError("SERVER_FAILURE", status, code, code); };
    expect(await readDigBrief(REQUEST, signal, refusedWith(409, "PUBLIC_DIG_CARD_DIGGING"))).toEqual({ kind: "REFUSED", code: "PUBLIC_DIG_CARD_DIGGING" });
    expect(await readDigBrief(REQUEST, signal, refusedWith(409, "PUBLIC_DIG_CARD_DUG"))).toEqual({ kind: "REFUSED", code: "PUBLIC_DIG_CARD_DUG" });
    expect(await readDigBrief(REQUEST, signal, refusedWith(409, "DIG_TOO_DEEP"))).toEqual({ kind: "NONE" });
    expect(await readDigBrief(REQUEST, signal, refusedWith(404, "RUN_NOT_FOUND"))).toEqual({ kind: "NONE" });
  });
  it("a server slower than the page's bound: NONE once the bound passes", async () => {
    vi.useFakeTimers();
    const read = readDigBrief(REQUEST, new AbortController().signal, () => new Promise(() => undefined));
    await vi.advanceTimersByTimeAsync(DIG_BRIEF_PAGE_WAIT_MS + 1);
    expect(await read).toEqual({ kind: "NONE" });
  });
});

describe("the stand-in's brief", () => {
  it("every kind of point and scene is a reply the contract accepts", () => {
    for (const place of ["w", "o:0", "p:n-mix", "path:n-mix", "more-b4"]) {
      for (const scene of DIG_BRIEF_SCENES) {
        const answer = mockDigBriefAnswer({ parent_run_id: REQUEST.parent_run_id, place }, scene);
        if (scene === "TAKEN") {
          expect(answer).toMatchObject({ status: 409, body: { error: "PUBLIC_DIG_CARD_DIGGING" } });
          continue;
        }
        expect(answer.status).toBe(200);
        expect(DigBriefResponseSchema.parse(answer.body).source).toBe(scene === "NONE" ? "NONE" : "AI");
      }
    }
  });
  it("PLAIN has no question to the person and needs no facts; AI has one, and needs facts", () => {
    expect(mockDigBrief("w", "PLAIN")).toMatchObject({ questions: [], needs_facts: false });
    expect(mockDigBrief("w", "AI").questions).toHaveLength(1);
    expect(mockDigBrief("w", "AI").needs_facts).toBe(true);
  });
  it("SLOW waits past the page's own bound; a body that is not one point is refused", () => {
    expect(mockDigBriefAnswer(REQUEST, "SLOW").delayMs).toBeGreaterThan(DIG_BRIEF_PAGE_WAIT_MS);
    expect(mockDigBriefAnswer({ ...REQUEST, text: "words of my own" }, "AI").status).toBe(400);
  });
});
