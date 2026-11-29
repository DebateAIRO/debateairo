import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { t } from "../../apps/ui/lib/i18n/translate.js";
import { answerSureKey, howSureKeys } from "../../apps/ui/lib/v4/mapLooks.js";
import { POINT_POINTER_MAX_CHARS, pointPointer, publicMapOf } from "../../apps/ui/lib/v4/publicMap.js";
import { publicReadsDebate, READS_ARGUED_FIRST, READS_ARGUED_POINT } from "../support/publicPageReadsFixture.js";

/*
 * What a public page's map says about how sure the answer is and how sure each path is, read from a debate in the live site's shape.
 * A path debate carries its answer's own trust word (`branches.main_trust`, the weakest-path rule); a count of the points may say
 * otherwise. A path a contribution rewrote shows no word from before the rewrite. A still-argued point listed again as a place to
 * dig is a short pointer to it.
 */
const V4 = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/v4.json"), "utf8")) as Record<string, string>;

describe("how sure the answer is, on a path debate's public map", () => {
  it("carries the debate's own trust word, which the majority of its points would contradict", () => {
    const { map } = publicMapOf(publicReadsDebate());
    expect(map.mainTrust).toBe("STILL_ARGUED");
    // The count of the points alone reads "Mostly sure for the case named": the reason the page must not lead with it.
    expect(howSureKeys(map.counts, map.unchecked)[0]).toBe("v4.sure.SURE_FOR_CASE.most");
    expect(t(V4, answerSureKey("STILL_ARGUED"))).toBe("Still argued.");
  });

  it("a debate without paths has no trust word of its own", () => {
    const { map } = publicMapOf(publicReadsDebate({ branches: undefined }));
    expect(map.mainTrust).toBeNull();
  });
});

describe("a path's word after a contribution rewrote it", () => {
  it("shows no word from before the rewrite; a path no contribution touched keeps its own", () => {
    const { map } = publicMapOf(publicReadsDebate());
    const [b1, b2] = map.paths;
    expect(b1!.trust).toBe("STILL_ARGUED");
    expect(b2!.line).toContain("same signals can also come before a collapse");
    // The snapshot said "Sure for the case named" about the old line; the contribution says only "partly held", which has no word.
    expect(b2!.trust).toBeNull();
  });

  it("a rewrite that made the path fall says \"Didn't hold\"", () => {
    const debate = publicReadsDebate();
    const fell = { ...debate, contributions: debate.contributions!.map((one) => ({ ...one, fate: "FELL" as const })) };
    expect(publicMapOf(fell).map.paths[1]!.trust).toBe("DIDNT_HOLD");
  });
});

describe("a pointer to a point the page already shows whole", () => {
  it("is the point's first sentence", () => {
    expect(pointPointer(READS_ARGUED_POINT)).toBe(READS_ARGUED_FIRST);
    expect(pointPointer("Only one sentence, with no full stop")).toBe("Only one sentence, with no full stop");
  });

  it("cuts a long first sentence at a word edge, with the cut mark", () => {
    const long = `${"A sentence that runs on and on ".repeat(10).trim()}. And a second one.`;
    const pointer = pointPointer(long);
    expect(Array.from(pointer).length).toBeLessThanOrEqual(POINT_POINTER_MAX_CHARS);
    expect(pointer.endsWith("…")).toBe(true);
    expect(long.startsWith(pointer.slice(0, -1))).toBe(true);
    expect(pointer).not.toContain("second");
  });
});
