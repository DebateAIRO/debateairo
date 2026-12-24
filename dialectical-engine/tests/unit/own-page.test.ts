// tests/unit/own-page.test.ts
// The owner's rule of 24 December 2026 (repair OWN-PAGE): once the author's debate holds a private dig of theirs, what public digs wrote after it is
// no part of their own page. The pure rule, shared by the page's reads and by the runner. Data is made up.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isFromUnshown, isOnOwnPage, isPaidByAuthor, isVersionOnOwnPage, pathTextsRestingOnUnshown, readsUnshownText, versionsRestingOnUnshown, ownPageStandsSince, unshownReadOf, withUnshownMark, withoutUnshownMark, type OwnPageDig, type OwnPagePathText, type OwnPageReadText, type OwnPageVersion } from "../../packages/serve/src/own-page.js";

const at = (minute: number, ms = 0) => new Date(Date.UTC(2026, 11, 24, 10, minute, 0, ms)).toISOString();
const dig = (minute: number, over: Partial<OwnPageDig> = {}): OwnPageDig => ({ joinedAt: at(minute), publicSide: false, standing: "SERVED", ...over });

describe("since when the author's own page stands still", () => {
  it("no dig, or public digs alone, the author's own too: it follows the public page", () => {
    expect(ownPageStandsSince([])).toBeNull();
    expect(ownPageStandsSince([dig(1, { publicSide: true }), dig(2, { publicSide: true, standing: "RUNNING" })])).toBeNull();
  });

  it("one private dig, from before the debate was published or after: since it joined", () => {
    expect(ownPageStandsSince([dig(1)])).toBe(at(1));
    expect(ownPageStandsSince([dig(1, { publicSide: true }), dig(5), dig(9, { publicSide: true })])).toBe(at(5));
  });

  it("a private dig that found nothing has an answer, so it counts; one that failed without an answer does not; one still running does", () => {
    expect(ownPageStandsSince([dig(3, { standing: "SERVED" })])).toBe(at(3));
    expect(ownPageStandsSince([dig(3, { standing: "ENDED_WITHOUT_ANSWER" })])).toBeNull();
    expect(ownPageStandsSince([dig(3, { standing: "RUNNING" })])).toBe(at(3));
  });

  it("two private digs: the first, whatever their order; a failed first one leaves the second", () => {
    expect(ownPageStandsSince([dig(7), dig(4)])).toBe(at(4));
    expect(ownPageStandsSince([dig(4), dig(7)])).toBe(at(4));
    expect(ownPageStandsSince([dig(4, { standing: "ENDED_WITHOUT_ANSWER" }), dig(7)])).toBe(at(7));
  });

  it("a time as the database writes it is the same moment", () => {
    expect(ownPageStandsSince([dig(4), dig(0, { joinedAt: "2026-12-24T12:02:00.5+02:00" })])).toBe("2026-12-24T12:02:00.5+02:00");
  });
});

describe("whether a row is on the author's own page", () => {
  it("a page that follows the public one takes every row, one still being written too", () => {
    for (const publicSide of [true, false]) {
      expect(isOnOwnPage({ publicSide, at: at(5) }, null)).toBe(true);
      expect(isOnOwnPage({ publicSide, at: null }, null)).toBe(true);
    }
  });

  it("the author's private rows are always on it", () => {
    for (const recorded of [at(1), at(5), at(9), null]) expect(isOnOwnPage({ publicSide: false, at: recorded }, at(5))).toBe(true);
  });

  it("a public row recorded before the page stood still stays; one in the same millisecond, one after and one still being written do not", () => {
    expect(isOnOwnPage({ publicSide: true, at: at(4, 999) }, at(5))).toBe(true);
    expect(isOnOwnPage({ publicSide: true, at: at(5) }, at(5))).toBe(false);
    expect(isOnOwnPage({ publicSide: true, at: "2026-12-24T12:05:00.000400+02:00" }, "2026-12-24T12:05:00.000900+02:00")).toBe(false);
    expect(isOnOwnPage({ publicSide: true, at: at(5, 1) }, at(5))).toBe(false);
    expect(isOnOwnPage({ publicSide: true, at: null }, at(5))).toBe(false);
  });
});

describe("whether a version of the answer is on the author's own page", () => {
  /** A visitor's version, written at minute 1 and taken by the page at minute 3. */
  const version = (over: Partial<OwnPageVersion> = {}): OwnPageVersion => ({ publicSide: true, paidByAuthor: false, restsOnUnshown: false, writtenAt: at(1), pageTookAt: at(3), ...over });

  it("a visitor's: by when the page took it, never by when it was written", () => {
    expect(isVersionOnOwnPage(version(), null)).toBe(true);
    expect(isVersionOnOwnPage(version(), at(5))).toBe(true);
    // The author's first private dig joined between the two.
    expect(isVersionOnOwnPage(version(), at(2))).toBe(false);
    expect(isVersionOnOwnPage(version(), at(3))).toBe(false);
  });

  it("a visitor's the page does not show now (refused, waiting, on hold, or not known): on no page of the author's", () => {
    for (const since of [null, at(5)]) expect(isVersionOnOwnPage(version({ pageTookAt: null }), since)).toBe(false);
  });

  it("one the author paid for, a public dig's: whatever the page's check says of it, and cut by when it was written", () => {
    for (const pageTookAt of [null, at(3), at(9)]) {
      expect(isVersionOnOwnPage(version({ paidByAuthor: true, pageTookAt }), null)).toBe(true);
      expect(isVersionOnOwnPage(version({ paidByAuthor: true, pageTookAt }), at(2))).toBe(true);
      expect(isVersionOnOwnPage(version({ paidByAuthor: true, pageTookAt, writtenAt: at(4) }), at(2))).toBe(false);
    }
  });

  it("one the author paid for that rests on a visitor's version the page does not show: judged by the page as a visitor's", () => {
    const mine = { paidByAuthor: true, restsOnUnshown: true } as const;
    for (const since of [null, at(5)]) {
      expect(isVersionOnOwnPage(version({ ...mine, pageTookAt: null }), since)).toBe(false);
      expect(isVersionOnOwnPage(version({ ...mine, pageTookAt: at(3) }), since)).toBe(true);
    }
    expect(isVersionOnOwnPage(version({ ...mine, pageTookAt: at(3) }), at(2))).toBe(false);
    // A private dig's version stays, whatever it rests on.
    expect(isVersionOnOwnPage(version({ ...mine, publicSide: false, pageTookAt: null }), at(2))).toBe(true);
  });

  it("which versions rest on one: by the version each names, up to one the page shows", () => {
    const row = (id: string, basedOn: string | null, visitors = false, shown = false) => ({ id, basedOn, visitors, shown });
    const rest = (rows: Parameters<typeof versionsRestingOnUnshown>[0]) => [...versionsRestingOnUnshown(rows)].sort();
    // The author's own alone, and on a visitor's the page shows.
    expect(rest([row("a", null), row("b", "a")])).toEqual([]);
    expect(rest([row("v", null, true, true), row("a", "v")])).toEqual([]);
    // On a visitor's it does not show, also through the author's own ones; ids in any case.
    expect(rest([row("v", null, true), row("a", "V"), row("b", "a")])).toEqual(["a", "b"]);
    // One the page shows in between ends it.
    expect(rest([row("v", null, true), row("a", "v", false, true), row("b", "a")])).toEqual(["a"]);
    // A version that is not in the list is not known to be shown.
    expect(rest([row("a", "gone")])).toEqual(["a"]);
  });

  it("a version that read a path's text the page does not show rests on it, and so do the author's own written from it, up to one the page shows", () => {
    const row = (id: string, basedOn: string | null, over: Partial<Parameters<typeof versionsRestingOnUnshown>[0][number]> = {}) => ({ id, basedOn, visitors: false, shown: false, ...over });
    const rest = (rows: Parameters<typeof versionsRestingOnUnshown>[0]) => [...versionsRestingOnUnshown(rows)].sort();
    expect(rest([row("v", null, { visitors: true, shown: true }), row("a", "v", { readUnshown: true }), row("b", "a")])).toEqual(["a", "b"]);
    expect(rest([row("a", null, { readUnshown: true })])).toEqual(["a"]);
    expect(rest([row("a", null, { readUnshown: true, shown: true }), row("b", "a")])).toEqual(["a"]);
  });

  it("which text of each path a version read: the newest public one before it, never one that came out unchanged", () => {
    const text = (id: string, minute: number, over: Partial<OwnPageReadText> = {}): OwnPageReadText => ({ id, positionRef: "b1", publicSide: true, byAuthor: false, climbed: true,
      shown: false, unchecked: false, writtenAt: at(minute), ...over });
    const reads = (...line: readonly OwnPageReadText[]) => readsUnshownText(line, at(5));
    expect(reads()).toBe(false);
    expect(reads(text("v", 3))).toBe(true);
    expect(reads(text("v", 3, { shown: true }))).toBe(false);
    // Written later, or another's text the page shows on top of it.
    expect(reads(text("v", 6))).toBe(false);
    expect(reads(text("v", 3), text("w", 4, { shown: true }))).toBe(false);
    expect(reads(text("v", 3), text("w", 4, { shown: true, positionRef: "b2" }))).toBe(true);
    // The author's own on top of it holds its words; the author's own alone does not.
    expect(reads(text("v", 3), text("a", 4, { byAuthor: true }))).toBe(true);
    expect(reads(text("a", 4, { byAuthor: true }))).toBe(false);
    // Nobody reads one that came out unchanged; a dig's own rewrite was checked; a private dig's text no public dig reads.
    expect(reads(text("v", 3, { unchecked: true }))).toBe(false);
    expect(reads(text("v", 3), text("u", 4, { unchecked: true }))).toBe(true);
    expect(reads(text("v", 3, { climbed: false }))).toBe(false);
    expect(reads(text("p", 3, { publicSide: false }))).toBe(false);
  });

  it("the mark of a text written on words the page did not show: it names the rows, one that names none counts too, and a person's copy is without it", () => {
    const marked = withUnshownMark({ text: "Partly." }, ["a", "b"]);
    expect([isFromUnshown(marked), unshownReadOf(marked), withoutUnshownMark(marked)]).toEqual([true, ["a", "b"], { text: "Partly." }]);
    for (const from_unshown of [true, [], [1]]) expect([isFromUnshown({ from_unshown }), unshownReadOf({ from_unshown })]).toEqual([true, null]);
    for (const none of [null, "text", { text: "Partly." }]) expect([isFromUnshown(none), unshownReadOf(none), withoutUnshownMark(none)]).toEqual([false, null, none]);
  });

  it("which of the author's texts of a path rest on one: by the public text before each on its path, climbed ones alone", () => {
    const text = (id: string, over: Partial<OwnPagePathText> = {}): OwnPagePathText => ({ id, positionRef: "b1", publicSide: true, byAuthor: true, climbed: true, shown: false, ...over });
    const visitors = { byAuthor: false } as const;
    const rest = (...line: readonly OwnPagePathText[]) => [...pathTextsRestingOnUnshown(line)].sort();
    expect(rest(text("a"), text("b"))).toEqual([]);
    expect(rest(text("v", { ...visitors, shown: true }), text("a"))).toEqual([]);
    // The whole way, over the author's own and past a private dig's, which no public dig reads.
    expect(rest(text("v", visitors), text("p", { publicSide: false }), text("a"), text("b", { positionRef: "B1" }))).toEqual(["a", "b"]);
    // Another path's is no base.
    expect(rest(text("v", { ...visitors, positionRef: "b2" }), text("a"))).toEqual([]);
    // A dig's own rewrite was checked before it was public: it rests on nothing, and nothing rests on it.
    expect(rest(text("v", { ...visitors, climbed: false }), text("a"))).toEqual([]);
    expect(rest(text("v", visitors), text("a", { climbed: false }), text("b"))).toEqual([]);
    // One the page shows in between ends it.
    expect(rest(text("v", visitors), text("a", { shown: true }), text("b"))).toEqual(["a"]);
  });

  it("the author's private dig's: always", () => {
    expect(isVersionOnOwnPage(version({ publicSide: false, paidByAuthor: true, pageTookAt: null, writtenAt: at(9) }), at(2))).toBe(true);
  });

  it("paid by the author: the version names them; one that names nobody is not theirs", () => {
    const [ana, dan] = ["0A000000-0000-4000-8000-000000000001", "0a000000-0000-4000-8000-000000000002"];
    expect([isPaidByAuthor(ana.toLowerCase(), ana), isPaidByAuthor(dan, ana), isPaidByAuthor(null, ana)]).toEqual([true, false, false]);
  });
});

describe("the live site", () => {
  it("gives the API the reader, so no composition starts a public dig from a page that stands still (source pin)", () => {
    expect(readFileSync("apps/api/src/main.ts", "utf8")).toContain("ownPage: new PostgresOwnPageReader(pool),");
  });
});
