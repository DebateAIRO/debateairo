import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { publicOpenPointPlaceOf } from "@debateai/serve";
import {
  PUBLIC_ADDED_PATH_PREFIX, PUBLIC_OPEN_POINT_PLACE, PublicContributionSchema, PublicDebateSchema, isPublicAddedPathRef, publicAddedPathPlaceOf, publicAddedPathRefOf
} from "../../packages/contract/src/index.js";
import type { PublicDebate } from "@debateai/contract";
import { cardTextOf } from "../../apps/api/src/public-tree.js";
import { publicEndGame } from "../support/public-end-game-fixture.js";
import { seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";

/*
 * A path a dig adds to a public debate is named after the place it was dug from: "would change the answer" ("w"), an objection
 * ("o:<n>"), a path left out before Start ("more-kp<nn>") or an open point of the page's answer that belongs to no path
 * ("op:<32 signs>", the point's own words as a digest). The name is that place behind one prefix, so the page can tie a card to
 * its path, and whether a reference names an added path is read from the reference alone. Every name fits what the page's rows
 * store (printable characters without a quote or a backslash, at most 150) and the contract's own reference (at most 160).
 */
const STORED = /^[\x21\x23-\x5b\x5d-\x7e]{1,150}$/u;

describe("an added path's reference", () => {
  it("is the place behind the prefix, for each of the three kinds of card (the fourth kind, an open point, below)", () => {
    expect(PUBLIC_ADDED_PATH_PREFIX).toBe("added:");
    expect(publicAddedPathRefOf("w")).toBe("added:w");
    expect(publicAddedPathRefOf("o:0")).toBe("added:o:0");
    expect(publicAddedPathRefOf("o:12")).toBe("added:o:12");
    expect(publicAddedPathRefOf("more-kp07")).toBe("added:more-kp07");
    for (const place of ["w", "o:0", "o:12", "more-kp07", "more-kp59"]) {
      const ref = publicAddedPathRefOf(place)!;
      expect(ref, place).toMatch(STORED);
      expect(PublicContributionSchema.shape.position_ref.safeParse(ref).success, place).toBe(true);
    }
  });

  it("is none for a place that is not one of the kinds, or whose name would not fit", () => {
    for (const place of ["", "W", "w ", "o:", "o:-1", "o:01", "o:1.5", "o:x", "p:n-fares", "path:p-fares", "open:w", "more-", "more-kp60", "more-kp7", "more-p-fares",
      "added:w", "b1", "f1000000-0000-4000-8000-000000000001", `o:${"9".repeat(150)}`]) {
      expect(publicAddedPathRefOf(place), JSON.stringify(place)).toBeNull();
    }
  });

  it("reads back to its card's place, and is told from any other reference by itself", () => {
    for (const place of ["w", "o:0", "o:3", "more-kp07"]) {
      const ref = publicAddedPathRefOf(place)!;
      expect(isPublicAddedPathRef(ref)).toBe(true);
      expect(publicAddedPathPlaceOf(ref)).toBe(place);
    }
    // A story path's name (a node id, a path debate's b1, a repeated position's "#2"), a dig's own path and the private name of an
    // added path ("more-kp07", "b1@<run>") are never an added path's: none of them starts with the prefix.
    for (const ref of ["f1000000-0000-4000-8000-000000000001", "b1", "p-fares", "p-fares#2", "more-kp07", "b1@0b5a1c2d-0000-4000-8000-000000000001",
      "added:", "added:x", "added:o:01", "added:added:w", "Added:w", "added:w ", `added:o:${"9".repeat(150)}`]) {
      expect(isPublicAddedPathRef(ref), ref).toBe(false);
      expect(publicAddedPathPlaceOf(ref), ref).toBeNull();
    }
  });
});

describe("the fourth kind: an open point of the page's answer that belongs to no path", () => {
  const conflictText = "Butter: 180 g (200 g) \u2014 One path found it richer.";
  const place = publicOpenPointPlaceOf(conflictText);

  it("is named by the digest of its own words, trimmed as the page's card text is", () => {
    expect(place).toBe(`op:${createHash("sha256").update(conflictText, "utf8").digest("hex").slice(0, 32)}`);
    expect(publicOpenPointPlaceOf(` ${conflictText}\n`)).toBe(place);
    expect(publicOpenPointPlaceOf(`${conflictText} `)).toBe(place);
    expect(publicOpenPointPlaceOf(conflictText.replace("180", "181"))).not.toBe(place);
    expect(place).toMatch(/^op:[0-9a-f]{32}$/u);
    expect(place).toMatch(PUBLIC_OPEN_POINT_PLACE);
  });

  it("names its added path like the other kinds, fits what a page stores, and reads back", () => {
    const ref = publicAddedPathRefOf(place)!;
    expect(ref).toBe(`added:${place}`);
    expect(ref.length).toBeLessThan(150);
    expect(ref).toMatch(STORED);
    expect(PublicContributionSchema.shape.position_ref.safeParse(ref).success).toBe(true);
    expect(isPublicAddedPathRef(ref)).toBe(true);
    expect(publicAddedPathPlaceOf(ref)).toBe(place);
    for (const known of ["w", "o:3", "more-kp07"]) expect(publicAddedPathRefOf(known)).toBe(`added:${known}`);
  });

  it("is none for anything but those 32 signs, and for the place a page sends", () => {
    for (const wrong of ["op:", "op:w", place.toUpperCase(), `${place}0`, place.slice(0, -1), `${place}\n`, ` ${place}`, "eg:first:1", `added:${place}`]) {
      expect(publicAddedPathRefOf(wrong), JSON.stringify(wrong)).toBeNull();
      expect(PUBLIC_OPEN_POINT_PLACE.test(wrong), JSON.stringify(wrong)).toBe(false);
    }
  });

  it("has its text from the page's own open points alone: never from a page without it, corrected, without an end game, or where it is settled", async () => {
    const seeded = PublicDebateSchema.parse(seedPublicDebates()[0]);
    const { end_game: _seeded, ...without } = seeded;
    const pageWith = (open: ReturnType<typeof publicEndGame>["open"]): PublicDebate => PublicDebateSchema.parse({ ...without, end_game: publicEndGame({ open }) });
    const other = { text: "Nobody checked the salt.", mark: "NOT_CHECKED" as const, would_change: null };
    const never = async (): Promise<string> => { throw new Error("an open point is never read from the owner's list"); };
    for (const mark of ["STILL_OPEN", "NOT_CHECKED", "FOUND_LEFT_OUT"] as const) {
      const page = pageWith([other, { text: conflictText, mark, would_change: null }]);
      expect(await cardTextOf(page, place, undefined), mark).toBe(conflictText);
      expect(await cardTextOf(page, place, never), mark).toBe(conflictText);
      expect(await cardTextOf(page, "w", undefined)).toBe(await cardTextOf(without as PublicDebate, "w", undefined));
    }
    const corrected = PublicDebateSchema.parse({ ...without, end_game: { harm: false, corrected: { answer: [conflictText], details: [conflictText] } } });
    for (const page of [pageWith([other]), corrected, without as PublicDebate, pageWith([other, { text: conflictText, mark: "SETTLED_LEFT_OUT", would_change: null }])]) {
      expect(await cardTextOf(page, place, async () => "never asked")).toBe("");
    }
  });
});

describe("the contract's added path and older report", () => {
  const page = PublicDebateSchema.parse(seedPublicDebates()[0]);
  const contribution = page.contributions![0]!;

  it("a contribution may say its path was added, true only; one without it parses as before", () => {
    expect(PublicContributionSchema.parse(contribution)).toEqual(contribution);
    expect(PublicContributionSchema.parse({ ...contribution, position_ref: "added:w", added_path: true }).added_path).toBe(true);
    for (const bad of [false, "yes", 1, null]) {
      expect(PublicContributionSchema.safeParse({ ...contribution, added_path: bad }).success, JSON.stringify(bad)).toBe(false);
    }
    // The counts still ride last.
    // Changed on purpose (the later-dig rule): whether the dig ran on one company comes last, after them.
    expect(Object.keys(PublicContributionSchema.shape).slice(-7)).toEqual(["added_path", "calls", "result", "basis", "settled", "still_open", "one_company"]);
  });

  it("a page may say its report is older than the debate, true only, before the vote count", () => {
    expect("report_older" in page).toBe(false);
    expect(PublicDebateSchema.parse({ ...page, report_older: true }).report_older).toBe(true);
    for (const bad of [false, "yes", 1, null]) expect(PublicDebateSchema.safeParse({ ...page, report_older: bad }).success, JSON.stringify(bad)).toBe(false);
    // The end game, its advice line and whether any AI could check the answer come after them, last.
    expect(Object.keys(PublicDebateSchema.shape).slice(-7)).toEqual(["report_older", "vote_count", "dug_cards", "open_now", "end_game", "advice_line", "answer_unchecked"]);
  });
});
