import { describe, expect, it } from "vitest";
import { TRUST_MARKS } from "../../packages/contract/src/index.js";
import { dropUnknownMarks, fetchWithKnownMarks } from "../../apps/ui/lib/v4/knownMarks.js";

/*
 * A mark this page does not know yet (a newer server's): the point stands with no word and no mark, and the debate loads. Everything else
 * of the body is left exactly as it came.
 */

const NEW_MARK = "A_MARK_OF_LATER";

describe("a mark the page does not know", () => {
  it("is taken off a point with no word, wherever the point stands; a known mark, and every other member called mark, stay", () => {
    const body = () => ({
      path_rewrites: { paths: [{ history: [{ trust: [{ node_id: "a", word: null, mark: NEW_MARK }, { node_id: "b", word: null, mark: TRUST_MARKS[0] }, { node_id: "c", word: "SURE" }] }] }] },
      versions: [{ paths: [{ points: [{ text: "A point.", trust: null, mark: NEW_MARK, side: "for" }] }] }],
      elsewhere: { mark: NEW_MARK }, mark: 3, none: null, list: [null, "x", 1]
    });
    const expected = body() as Record<string, any>;
    delete expected.path_rewrites.paths[0].history[0].trust[0].mark;
    delete expected.versions[0].paths[0].points[0].mark;
    expect(dropUnknownMarks(body())).toEqual(expected);
    for (const mark of TRUST_MARKS) expect(dropUnknownMarks({ word: null, mark })).toEqual({ word: null, mark });
    for (const simple of [null, "text", 4, undefined]) expect(dropUnknownMarks(simple)).toBe(simple);
  });

  it("a name every object has is not a known mark", () => {
    expect(dropUnknownMarks({ word: null, mark: "toString" })).toEqual({ word: null });
  });

  it("the fetch the pages read with: the same answer, its JSON without the mark, its text and a copy untouched", async () => {
    const sent = JSON.stringify({ trust: null, mark: NEW_MARK, text: "A point." });
    const calls: unknown[][] = [];
    const read = fetchWithKnownMarks((async (...args: unknown[]) => { calls.push(args); return new Response(sent, { status: 203, headers: { "x-made-up": "1" } }); }) as typeof fetch);
    const response = await read("/api/x", { method: "GET" });
    expect([response.status, response.headers.get("x-made-up"), response instanceof Response]).toEqual([203, "1", true]);
    expect(await response.clone().text()).toBe(sent);
    expect(await response.json()).toEqual({ trust: null, text: "A point." });
    expect(calls).toEqual([["/api/x", { method: "GET" }]]);
    await expect(fetchWithKnownMarks((async () => new Response("not json")) as typeof fetch)("/api/x").then((bad) => bad.json())).rejects.toThrow();
  });
});
