// tests/unit/own-page.test.ts
// The owner's rule of 24 December 2026 (repair OWN-PAGE): once the author's debate holds a private dig of theirs, what public digs wrote after it is
// no part of their own page. The pure rule, shared by the page's reads and by the runner. Data is made up.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { authorsListOf, isFromShown, NO_ROW_ID, isFromUnshown, isOnOwnPage, isPaidByAuthor, isVersionOnOwnPage, ownVersionsResting, pathTextsRestingOnUnshown, readsUnshownText, versionsRestingOnUnshown, ownPageStandsSince, unshownReadBy, unshownReadOf, withShownMark, withUnshownMark, withoutUnshownMark, type OwnPageDig, type OwnPagePathText, type OwnPageReadText, type OwnPageStoredVersion, type OwnPageVersion } from "../../packages/serve/src/own-page.js";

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
    // The other sign: every word was the page's. It is no mark, and leaves no trace either; a row with neither says nothing.
    const clean = withShownMark({ text: "Partly." });
    expect([isFromUnshown(clean), unshownReadBy(clean), withoutUnshownMark(clean)]).toEqual([false, [], { text: "Partly." }]);
    expect([marked, { from_unshown: true }, { from_unshown: true, from_shown: true }, { from_shown: "yes" }, { text: "Partly." }, null].map(unshownReadBy)).toEqual([["a", "b"], null, null, null, null, null]);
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

  describe("a row that says what it was written on is judged by exactly that", () => {
    const text = (id: string, minute: number, over: Partial<OwnPageReadText> = {}): OwnPageReadText => ({ id, positionRef: "b1", publicSide: true, byAuthor: false, climbed: true,
      shown: false, unchecked: false, writtenAt: at(minute), ...over });
    const row = (id: string, minute: number, over: Partial<OwnPageStoredVersion> = {}): OwnPageStoredVersion =>
      ({ id, basedOn: null, visitors: false, shown: false, authorsPublic: true, writtenAt: at(minute), read: null, ...over });
    const rest = (versions: readonly OwnPageStoredVersion[], ...line: readonly OwnPageReadText[]) => [...ownVersionsResting(versions, line)].sort();

    it("a refused text of a path counts against one that read it or does not say, and against no later one that did not read it", () => {
      const refusedText = text("v", 1);
      expect(rest([row("old", 2)], refusedText)).toEqual(["old"]);
      expect(rest([row("a", 2, { read: ["V"] })], refusedText)).toEqual(["a"]);
      expect(rest([row("a", 2, { read: [] }), row("b", 3, { basedOn: "a", read: [] })], refusedText)).toEqual([]);
      // Also one stored after another of the author's own that did read it: it was not written from that one, or it would name it.
      expect(rest([row("a", 2, { read: ["v"] }), row("b", 3, { basedOn: "a", read: [] }), row("old", 4, { basedOn: "a" })], refusedText)).toEqual(["a", "old"]);
      expect(rest([row("a", 2, { read: ["v"] })], text("v", 1, { shown: true }))).toEqual([]);
    });
    it("the rows named: every one of them has to be shown, and one that is not found is not", () => {
      const line = [text("v", 1, { shown: true }), text("w", 1, { positionRef: "b2" })];
      expect(rest([row("a", 2, { read: ["v", "w"] }), row("b", 2, { read: ["v"] }), row("c", 2, { read: ["gone"] })], ...line)).toEqual(["a", "c"]);
    });
    it("the author's own row named is theirs whatever the page says of it: what it says in turn counts, and by the careful rule when it says nothing", () => {
      const line = [text("v", 1), text("mine", 2, { byAuthor: true, read: ["v"] }), text("clean", 2, { byAuthor: true, positionRef: "b2", read: [] }), text("w", 1, { positionRef: "b3" }),
        text("old", 2, { byAuthor: true, positionRef: "b3" })];
      expect(rest([row("a", 3, { read: ["mine"] }), row("b", 3, { read: ["clean"] }), row("c", 3, { read: ["old"] })], ...line)).toEqual(["a", "c"]);
      const versions = [row("v2", 1, { visitors: true, authorsPublic: false, shown: true }), row("a", 2, { read: ["gone"], basedOn: "v2" }), row("b", 3, { basedOn: "a", read: ["a"] }), row("c", 4, { basedOn: "a", read: ["c"] })];
      expect(rest(versions)).toEqual(["a", "b"]);
      // The page took it: its check let its words through.
      expect(rest([row("a", 2, { read: ["gone"], shown: true }), row("b", 3, { basedOn: "a", read: ["a"] })])).toEqual(["a"]);
    });
    it("one stored after a visitor's version the page does not show: judged by what it says it was written on; held as before when it says nothing", () => {
      const after = (read: OwnPageStoredVersion["read"]) => rest([row("v", 1, { visitors: true, authorsPublic: false }), row("a", 2, { basedOn: "v", read })], text("w", 1, { shown: true }));
      expect([after([]), after(null), after(["gone"]), after(["w"])]).toEqual([[], ["a"], ["a"], []]);
      // One that says nothing, stored after a clean one: the careful rule goes on past it.
      expect(rest([row("v", 1, { visitors: true, authorsPublic: false }), row("a", 2, { basedOn: "v", read: [] }), row("old", 3, { basedOn: "a" })])).toEqual(["old"]);
    });
    it("a row named that says nothing and is itself held, by a marked one under it, holds the one that names it; the whole way up", () => {
      const own = (id: string, minute: number, read: OwnPageReadText["read"] = null) => text(id, minute, { byAuthor: true, read });
      const line = [own("marked", 1, ["gone"]), own("old", 2), own("on it", 3, ["old"]), own("old 2", 4), own("on that", 5, ["old 2"]), own("clean", 6, [])];
      expect([...pathTextsRestingOnUnshown(line)]).toEqual(["marked", "old", "on it", "old 2", "on that"]);
      expect(rest([row("a", 7, { read: ["on that"] }), row("b", 7, { read: ["clean"] })], ...line)).toEqual(["a"]);
      expect(rest([row("marked", 1, { read: ["gone"] }), row("old", 2, { basedOn: "marked" }), row("on it", 3, { basedOn: "old", read: ["old"] }), row("old 2", 4, { basedOn: "on it" }),
        row("on that", 5, { basedOn: "old 2", read: ["old 2"] }), row("clean", 6, { basedOn: "on that", read: [] })])).toEqual(["marked", "old", "old 2", "on it", "on that"]);
    });
    it("words of an earlier reading: the mark names a row that no row can be, so the page is asked whatever stands on the path now", () => {
      const read = unshownReadBy(withUnshownMark({ v: 1 }, [NO_ROW_ID]));
      expect(read).toEqual([NO_ROW_ID]);
      const lines = [[text("v", 1, { unchecked: true })], [text("v", 1), text("w", 2, { shown: true })], []];
      expect(lines.map((line) => rest([row("a", 3, { read })], ...line))).toEqual([["a"], ["a"], ["a"]]);
      // A mark that names none is judged by the careful rule, which sees none of these.
      expect(lines.map((line) => rest([row("a", 3)], ...line))).toEqual([[], [], []]);
      expect(rest([row("v2", 1, { visitors: true, authorsPublic: false, shown: true }), row("a", 3, { basedOn: "v2", read })])).toEqual(["a"]);
      expect([...pathTextsRestingOnUnshown([text("a", 3, { byAuthor: true, read })])]).toEqual(["a"]);
    });
    it("a text of the author's that names a row not shown rests on it, wherever that row stands", () => {
      const own = (id: string, over: Partial<OwnPagePathText> = {}): OwnPagePathText => ({ id, positionRef: "b1", publicSide: true, byAuthor: true, climbed: true, shown: false, ...over });
      const texts = (...line: readonly OwnPagePathText[]) => [...pathTextsRestingOnUnshown(line)].sort();
      expect(texts(own("a", { read: ["on another line"] }), own("b", { read: ["a"] }), own("c", { read: [] }), own("d"))).toEqual(["a", "b", "d"]);
      expect(texts(own("v", { byAuthor: false, shown: true }), own("a", { read: ["v"] }))).toEqual([]);
      // What stands under it on its path counts as before when it says nothing of what it was written on, and no more when it does.
      expect(texts(own("v", { byAuthor: false }), own("a", { read: [] }))).toEqual([]);
      expect(texts(own("v", { byAuthor: false }), own("a"))).toEqual(["a"]);
      expect(texts(own("v", { byAuthor: false }), own("w", { byAuthor: false, positionRef: "b2", shown: true }), own("a", { read: ["w"] }))).toEqual([]);
      expect(texts(own("v", { byAuthor: false }), own("a", { read: ["v"] }))).toEqual(["a"]);
      expect(texts(own("v", { byAuthor: false }), own("a", { read: [] }), own("b", { read: ["a"] }))).toEqual([]);
      expect(texts(own("v", { byAuthor: false }), own("a", { read: [] }), own("b"))).toEqual(["b"]);
    });
  });

  it("whether a row says that the page showed all it was written on: one that says nothing does not", () => {
    expect([withShownMark({ text: "Partly." }), withUnshownMark({ text: "Partly." }, ["a"]), { text: "Partly." }, { from_unshown: true, from_shown: true }, null].map(isFromShown))
      .toEqual([true, false, false, false, false]);
  });

  describe("the author's list of a path (`authorsListOf`)", () => {
    type Row = Readonly<{ run_id: string; position_ref: string; before: string; after: string | null; finished: boolean; listed: boolean }>;
    const one = (run_id: string, before: string, after: string | null, over: Partial<Row> = {}): Row => ({ run_id, position_ref: "b1", before, after, finished: after !== null, listed: true, ...over });
    const left = { listed: false } as const;
    const list = (...line: readonly Row[]) => authorsListOf(line, { listed: (row) => row.listed, finished: (row) => row.finished, fatesOf: (row) => ({ before: row.before, after: row.after }) }).map((row) => row.run_id);
    it("starts after a row left out that made something else of the path, and nowhere else", () => {
      expect(list(one("a", "UP", "UP"), one("v", "UP", "FELL", left), one("p", "FELL", "UP"), one("q", "UP", "UP"))).toEqual(["p", "q"]);
      expect(list(one("a", "UP", "UP"), one("v", "UP", "UP", left), one("p", "UP", "UP"))).toEqual(["a", "p"]);
      // Written on the text before the one left out: they follow on.
      expect(list(one("a", "UP", "UP"), one("v", "UP", "FELL", left), one("p", "UP", "UP"))).toEqual(["a", "p"]);
      // Nothing after it is finished yet.
      expect(list(one("a", "UP", "UP"), one("v", "UP", "FELL", left), one("p", "FELL", null))).toEqual(["a", "p"]);
      // What failed after the gap stays with what came after it.
      expect(list(one("a", "UP", "UP"), one("x", "UP", null), one("v", "UP", "FELL", left), one("y", "FELL", null), one("p", "FELL", "UP"))).toEqual(["y", "p"]);
      // The dig between them is deleted, and its row with it: nothing is left out, and still they do not follow on.
      expect(list(one("a", "UP", "UP"), one("v", "UP", null, left), one("p", "FELL", "UP"))).toEqual(["p"]);
      expect(list(one("a", "UP", "UP"), one("p", "FELL", "UP"), one("q", "UP", "UP"))).toEqual(["p", "q"]);
      expect(list(one("a", "UP", "UP"), one("p", "UP", "UP"))).toEqual(["a", "p"]);
    });
    it("each path for itself", () => {
      expect(list(one("a", "UP", "UP"), one("v", "UP", "FELL", left), one("b", "UP", "UP", { position_ref: "b2" }), one("p", "FELL", "UP"))).toEqual(["b", "p"]);
    });
    it("holds a dig once a path, as its newest attempt, also when that one is left out", () => {
      expect(list(one("a", "UP", null), one("a", "UP", "UP", { position_ref: "b2" }), one("A", "UP", "UP"), one("p", "UP", "UP"))).toEqual(["a", "A", "p"]);
      expect(list(one("a", "UP", null), one("a", "UP", "UP", left), one("p", "UP", "UP"))).toEqual(["p"]);
    });
  });

  it("of a version that does not say what it was written on, the author's own text after one that came out unchanged counts as resting on it: the release before did read those", () => {
    const line = (unchecked: boolean): OwnPageReadText[] => [{ id: "v", positionRef: "b1", publicSide: true, byAuthor: false, climbed: true, shown: false, unchecked, writtenAt: at(1) },
      { id: "a", positionRef: "b1", publicSide: true, byAuthor: true, climbed: true, shown: false, unchecked: false, writtenAt: at(2) }];
    expect([line(true), line(false)].map((texts) => readsUnshownText(texts, at(3)))).toEqual([true, true]);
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
