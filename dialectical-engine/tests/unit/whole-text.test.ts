// Text that stays whole: a cut by length never splits a two-part character, and what goes to a plain database column holds no
// null character and no lone half. Everything is made up.
import { describe, expect, it } from "vitest";
import { cutOnWholeCharacters, wellFormedDeep, wellFormedText } from "@debateai/kernel";
import { JudgementRepository, type RecordReducedJudgementInput } from "@debateai/judgement";
import type { Pool } from "@debateai/db";
import { webSourcesText, type DebateWebPacks } from "../../apps/runner/src/web-packs.js";

/** No lone half: read with the `u` flag, only a half standing alone falls in the surrogate range. */
const isWhole = (text: string): boolean => !/[\uD800-\uDFFF]/u.test(text);
const SMILE = "\u{1F600}";
const HIGH = SMILE[0]!;
const LOW = SMILE[1]!;

describe("cutOnWholeCharacters", () => {
  it("cuts at the limit in code units, leaving out a two-part character that stands on the line", () => {
    expect(cutOnWholeCharacters(`abc${SMILE}`, 4)).toBe("abc");
    expect(cutOnWholeCharacters(`abc${SMILE}`, 5)).toBe(`abc${SMILE}`);
    expect(cutOnWholeCharacters(`ab${SMILE}cd`, 4)).toBe(`ab${SMILE}`);
    expect(cutOnWholeCharacters("abcdef", 3)).toBe("abc");
    expect(cutOnWholeCharacters("abc", 10)).toBe("abc");
    expect(cutOnWholeCharacters(SMILE, 1)).toBe("");
    expect(cutOnWholeCharacters("abc", 0)).toBe("");
    expect(() => cutOnWholeCharacters("abc", -1)).toThrow(RangeError);
    for (let limit = 0; limit < 12; limit += 1) expect(isWhole(cutOnWholeCharacters(`a${SMILE}b${SMILE}${SMILE}c`, limit))).toBe(true);
  });
});

describe("wellFormedText and wellFormedDeep", () => {
  it("removes the null character and replaces a lone half, keeping every whole character", () => {
    expect(wellFormedText("a\u0000b")).toBe("ab");
    expect(wellFormedText(`x${HIGH}y`)).toBe("x�y");
    expect(wellFormedText(`x${LOW}y`)).toBe("x�y");
    expect(wellFormedText(`${LOW}${HIGH}`)).toBe("��");
    expect(wellFormedText(`ok ${SMILE} ăîșț 中`)).toBe(`ok ${SMILE} ăîșț 中`);
  });

  it("cleans every string of a value, keys included, and leaves other values as they are", () => {
    expect(wellFormedDeep({ note: "a\u0000", list: [`b${HIGH}`, 3, true, null], [`k${LOW}`]: { deep: "c" } }))
      .toEqual({ note: "a", list: ["b�", 3, true, null], "k�": { deep: "c" } });
    expect(wellFormedDeep(42)).toBe(42);
    expect(wellFormedDeep(null)).toBeNull();
  });
});

describe("the judge's notes reach their jsonb columns well formed", () => {
  it("recordReduced writes no null character and no lone half in any jsonb column", async () => {
    const queries: Array<{ text: string; values: unknown[] }> = [];
    const client = {
      query: async (text: string, values: unknown[] = []) => {
        queries.push({ text, values });
        return { rows: [{ sequence: "7", reduced_judgement_id: "r-1" }] };
      },
      release: () => undefined
    };
    const pool = { connect: async () => client } as unknown as Pool;
    const input: RecordReducedJudgementInput = {
      runId: "11111111-1111-4111-8111-111111111111", nodeId: "22222222-2222-4222-8222-222222222222", rawArtifactRef: "artifact-1", tau: 0.5,
      numberKind: "SCORE", producer: "reducer", wayOfKnowing: "REASONING", uncertaintyLadderPosition: "LOW",
      uncertaintyDrivers: [{ note: "the count\u0000 is old" }], scoreCaps: [], holes: [{ description: `half an emoji ${HIGH}` }],
      branchIdentifier: "b", reducerVersion: "v1", judgeWeightVersion: "w1", selectedJudgementRef: "j-1", dispersion: null,
      panelContractHashes: ["h"], disagreement: { fatal: `flag ${LOW}` }
    };
    expect(await new JudgementRepository(pool).recordReduced(input)).toBe("r-1");
    const insert = queries.find((query) => query.text.includes("INSERT INTO ledger.reduced_judgement"))!;
    const jsonb = [insert.values[12], insert.values[13], insert.values[14], insert.values[20], insert.values[21]].map(String);
    for (const value of jsonb) {
      expect(value).not.toContain("\\u0000");
      expect(value).not.toMatch(/\\ud[89ab][0-9a-f]{2}(?!\\udc)/iu);
      expect(isWhole(value)).toBe(true);
    }
    expect(JSON.parse(jsonb[0]!)).toEqual([{ note: "the count is old" }]);
    expect(JSON.parse(jsonb[2]!)).toEqual([{ description: "half an emoji �" }]);
  });
});

describe("a dig pick's words in the sources", () => {
  it("are cut on whole characters", () => {
    const chosen = `${"w".repeat(299)}${SMILE} and more words`;
    const read = { chosen, pack: { pathRef: "dig-pick-1", pages: [], extracts: [] } };
    const packs = { digPacksOf: () => [read], packOf: () => undefined } as unknown as DebateWebPacks;
    const shown = webSourcesText(packs, [{ pathRef: "dig-pick-1", for: "own_position" }]);
    const entry = (JSON.parse(shown!) as Array<{ chosen: string }>)[0]!;
    // 299 letters and an emoji standing on the 300-unit line: the emoji goes whole.
    expect(entry.chosen).toBe("w".repeat(299));
    expect(isWhole(entry.chosen)).toBe(true);
  });
});

describe("the other cuts of AI text on the debate path", () => {
  it("the map's stand-in second answer is cut on whole characters", async () => {
    const { mapOppositeTemplate } = await import("@debateai/map");
    const statement = `${"a".repeat(30)}${SMILE}tail`;
    for (let limit = 30; limit < 40; limit += 1) expect(isWhole(mapOppositeTemplate(statement, "en", limit))).toBe(true);
  });

  it("a dig pick's path title is cut on whole characters", async () => {
    const { digPathTitleOf } = await import("../../apps/api/src/start-paths-at-ask.js");
    const title = digPathTitleOf(`${"x".repeat(118)}${SMILE}${"y".repeat(20)}`);
    expect(isWhole(title)).toBe(true);
    expect(title).toBe(`${"x".repeat(118)}…`);
  });
});
