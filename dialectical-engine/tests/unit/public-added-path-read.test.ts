import { describe, expect, it } from "vitest";
import { PublicDebateSchema, type PublicDebate } from "@debateai/contract";
import type { PublicPageUpdateRead, PublicReportCopyRead } from "@debateai/db";
import { admitPublicDig, heldCardsOf, mergedPublicDebate, withoutCards, ownerPublicChangesOf, pathCopyOf, publicMaterialOf, publicPathIndexOf } from "../../apps/api/src/public-tree.js";
import { buildInvestigationDossier } from "../../apps/runner/src/investigation-dossier.js";
import { publicReportDossierOf } from "../../apps/runner/src/public-tree-sources.js";
import { seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";

/*
 * A path a dig added from a card under the main question, as the API reads it: the page's copy says so (step 0 on an added reference),
 * the public read carries it on the first contribution on that reference only, the runner's copy lists it among the debate's paths, and
 * a later dig on it finds it. The reports section says when the newest report was asked for before a change reached the page.
 * Made-up words and ids only.
 */
const seeded = PublicDebateSchema.parse(seedPublicDebates()[0]);
const { contributions: _c, main_answer_update: _m, reports: _r, ...snapshot } = seeded;
const SNAPSHOT = snapshot as PublicDebate;
const ADDED = "added:w";
const DIG_PATH = "f3000000-0000-4000-8000-0000000000b1";
const id = (seq: number): string => `f2000000-0000-4000-8000-${String(seq).padStart(12, "0")}`;

/** A sealed rewrite row as the runner writes it (only what pathCopyOf reads). */
const row = (line: string) => ({ text: { line, summary: `${line} In short.`, fate: "PARTLY_HELD" }, what_changed: ["A new path was added."],
  dig_paths: [{ position_ref: DIG_PATH, line: "A dig's own path.", fate: "HELD_UP" }], public_points: [{ position_ref: DIG_PATH, points: [{ text: "A point." }] }] });

/** A path copy as the page keeps it. */
const copy = (line: string, extra: Record<string, unknown> = {}) => ({ v: 1, line, summary: `${line} In short.`, fate: "PARTLY_HELD", what_changed: ["It changed."],
  own_rewrite: true, written_at: "2026-12-01T10:00:00.000Z", on_ref: null, dig_paths: [{ position_ref: DIG_PATH, line: "A dig's own path.", fate: "HELD_UP", points: ["A point."] }], ...extra });
const update = (seq: number, positionRef: string | null, content: unknown, at = "2026-12-01T10:00:00.000Z"): PublicPageUpdateRead => ({
  update_seq: seq, update_id: id(seq), kind: positionRef === null ? "MAIN_ANSWER" : "PATH", position_ref: positionRef, recorded_at: at,
  contributed_at: positionRef === null ? null : at, contributor: "Steady Lark", content: content as never });
const report = (version: number, requestedAt: string, recordedAt: string): PublicReportCopyRead => ({ report_version: version, requested_at: requestedAt, recorded_at: recordedAt,
  writer: "Quiet Heron", content: { answer: { segments: ["A report's answer."] }, story: null, sources: [], shortened: false } as never });
const read = (updates: readonly PublicPageUpdateRead[], reports: readonly PublicReportCopyRead[] = []) =>
  mergedPublicDebate(SNAPSHOT, { updates, reports, open: (content) => content });

describe("the page's copy of a dig's own rewrite", () => {
  const written = "2026-12-01T10:00:00.000Z";
  it("marks step 0 on an added reference as the added path, with the dig's own paths under it", () => {
    const made = pathCopyOf(row("A new path."), { ownRewrite: true, writtenAt: written, onRef: null, positionRef: ADDED })!;
    expect(made.added_path).toBe(true);
    expect(made.dig_paths.map((path) => path.position_ref)).toEqual([DIG_PATH]);
    expect(pathCopyOf(row("A new path."), { ownRewrite: true, writtenAt: written, onRef: null, positionRef: "added:o:2" })!.added_path).toBe(true);
  });

  it("marks nothing else: a climb's row, a path of the debate, a reference that only looks added, a dig under another dig, or no reference", () => {
    for (const input of [{ ownRewrite: false, onRef: null, positionRef: ADDED }, { ownRewrite: true, onRef: null, positionRef: "p-fares" },
      { ownRewrite: true, onRef: null, positionRef: "added:x" }, { ownRewrite: true, onRef: id(9), positionRef: ADDED }, { ownRewrite: true, onRef: null }]) {
      expect(pathCopyOf(row("A line."), { ...input, writtenAt: written }), JSON.stringify(input)).not.toHaveProperty("added_path");
    }
  });
});

describe("0260: a dig's own rewrite served not checked, on the page", () => {
  const written = "2026-12-01T10:00:00.000Z";
  it("the page's copy carries the mark of a dig's own rewrite whose sealed text says so; a climb's row never", () => {
    const marked = { ...row("A line."), not_checked: true };
    expect(pathCopyOf(marked, { ownRewrite: true, writtenAt: written, onRef: null, positionRef: "p-fares" })).toMatchObject({ not_checked: true });
    expect(pathCopyOf(marked, { ownRewrite: false, writtenAt: written, onRef: null, positionRef: "p-fares" })).not.toHaveProperty("not_checked");
    expect(pathCopyOf(row("A line."), { ownRewrite: true, writtenAt: written, onRef: null, positionRef: "p-fares" })).not.toHaveProperty("not_checked");
  });

  it("the public read carries it on that dig's own contribution only, and the page's contract parses it", () => {
    const page = read([update(1, ADDED, copy("A new path.", { added_path: true, not_checked: true })), update(2, ADDED, copy("Dug again.")),
      update(3, ADDED, copy("A climb's row.", { own_rewrite: false, not_checked: true }))]);
    expect(page.contributions!.map((one) => one.not_checked ?? null)).toEqual([true, null, null]);
    expect(PublicDebateSchema.parse(page)).toEqual(page);
  });
});

describe("the public read of an added path", () => {
  it("carries the mark on the first contribution on that reference only; a later dig on the path is an ordinary change to it", () => {
    const page = read([update(1, ADDED, copy("A new path.", { added_path: true })), update(2, ADDED, copy("The new path, dug again.", { added_path: true }))]);
    expect(page.contributions!.map((one) => [one.position_ref, one.added_path ?? null])).toEqual([[ADDED, true], [ADDED, null]]);
    expect(PublicDebateSchema.parse(page)).toEqual(page);
  });

  it("never marks a contribution on a reference that names no added path, a climb's row, or a dig under another dig", () => {
    const page = read([update(1, "p-fares", copy("A forged mark.", { added_path: true })), update(2, "added:x", copy("Not a card.", { added_path: true })),
      update(3, ADDED, copy("A climb's row.", { own_rewrite: false, added_path: true })), update(4, ADDED, copy("Under another dig.", { on_ref: id(1), added_path: true }))]);
    expect(page.contributions!.map((one) => one.added_path ?? null)).toEqual([null, null, null, null]);
  });

  it("marks the path from the row itself: a copy an older release swept, with no mark stored, still adds its path", () => {
    // An older API's copy of the same row: everything but the mark.
    const page = read([update(1, ADDED, copy("A new path."))]);
    expect(page.contributions!.map((one) => [one.position_ref, one.added_path ?? null])).toEqual([[ADDED, true]]);
    const material = publicMaterialOf(page, { now: new Date("2026-12-02T00:00:00.000Z") });
    expect(material.paths.map((path) => path.ref)).toContain(ADDED);
    expect(publicPathIndexOf(page, null)!.map((path) => path.pathId)).toContain(ADDED);
  });

  it("gives the mark to the next dig's own rewrite on that reference when the first one is not shown", () => {
    const shut = "sealed shut";
    const updates = [update(1, ADDED, shut), update(2, ADDED, copy("")), update(3, ADDED, copy("A climb's row.", { own_rewrite: false })),
      update(4, ADDED, copy("A new path.")), update(5, ADDED, copy("The new path, dug again."))];
    const page = mergedPublicDebate(SNAPSHOT, { updates, reports: [], open: (content) => { if (content === (shut as never)) throw new Error("no key"); return content; } });
    // The copy that does not open and the one that does not parse never reach the page; a climb's row adds no path.
    expect(page.contributions!.map((one) => [one.line, one.added_path ?? null])).toEqual([["A climb's row.", null], ["A new path.", true], ["The new path, dug again.", null]]);
  });
});

describe("a report older than the debate", () => {
  const before = "2026-12-01T09:00:00.000Z";
  const after = "2026-12-01T11:00:00.000Z";

  it("is said when a change reached the page after the newest report was asked for", () => {
    expect(read([update(1, ADDED, copy("A new path.", { added_path: true }), after)], [report(1, "2026-12-01T10:00:00.000Z", "2026-12-01T10:05:00.000Z")]).report_older).toBe(true);
    // Any change, not only an added path: here the main answer.
    expect(read([update(1, null, { v: 1, segments: ["The answer now."], written_at: after }, after)], [report(1, "2026-12-01T10:00:00.000Z", "2026-12-01T10:05:00.000Z")]).report_older).toBe(true);
    // A change that landed while the report was being written is not in it: the report read the page when it was asked for.
    expect(read([update(1, "p-fares", copy("A line."), "2026-12-01T10:02:00.000Z")], [report(1, "2026-12-01T10:00:00.000Z", "2026-12-01T10:05:00.000Z")]).report_older).toBe(true);
  });

  it("is not said when the newest report is newer than every change, with no report, or for a change the page does not show", () => {
    const reports = [report(1, "2026-12-01T08:00:00.000Z", "2026-12-01T08:05:00.000Z"), report(2, "2026-12-01T10:00:00.000Z", "2026-12-01T10:05:00.000Z")];
    expect(read([update(1, "p-fares", copy("A line."), before)], reports)).not.toHaveProperty("report_older");
    expect(read([update(1, "p-fares", copy("A line."), after)])).not.toHaveProperty("report_older");
    expect(read([], reports)).not.toHaveProperty("report_older");
    // A copy that does not open, and a path copy with no contribution, never reached the page.
    expect(read([update(1, "p-fares", "not a copy", after), { ...update(2, "p-fares", copy("A line."), after), contributed_at: null }], reports)).not.toHaveProperty("report_older");
  });

  it("goes by the newest report by its version, whatever order the reports are read in", () => {
    const change = [update(1, "p-fares", copy("A line."), "2026-12-01T09:00:00.000Z")];
    const v1 = report(1, "2026-12-01T08:00:00.000Z", "2026-12-01T08:05:00.000Z");
    const v2 = report(2, "2026-12-01T10:00:00.000Z", "2026-12-01T10:05:00.000Z");
    expect(read(change, [v2, v1])).not.toHaveProperty("report_older");
    expect(read(change, [v1, v2])).not.toHaveProperty("report_older");
    // With only the first report, the same change came after it.
    expect(read(change, [v1]).report_older).toBe(true);
  });

  it("goes by the newest report the page shows: one that does not parse is not shown, so the one before it is the page's report", () => {
    const change = [update(1, "p-fares", copy("A line."), "2026-12-01T09:00:00.000Z")];
    const unreadable = { ...report(2, "2026-12-01T10:00:00.000Z", "2026-12-01T10:05:00.000Z"), content: "not a report" as never };
    const page = read(change, [report(1, "2026-12-01T08:00:00.000Z", "2026-12-01T08:05:00.000Z"), unreadable]);
    expect(page.reports!.map((one) => one.report_version)).toEqual([1]);
    expect(page.report_older).toBe(true);
  });

  it("is not said, and the read does not fail, when the newest report's asked time does not read as a time", () => {
    const page = read([update(1, "p-fares", copy("A line."), after)], [report(1, "not a time", "2026-12-01T10:05:00.000Z")]);
    expect(page.reports!.map((one) => one.report_version)).toEqual([1]);
    expect(page).not.toHaveProperty("report_older");
  });
});

describe("a path from several linked cards, and the cards being dug", () => {
  /** The cards of the digs that wrote the page's rows, by the row: here the first row's dig took two. */
  const joined = { [id(1)]: [ADDED, "added:o:0"] };
  const merged = (updates: readonly PublicPageUpdateRead[], joinedCards: Readonly<Record<string, readonly string[]>>) =>
    mergedPublicDebate(SNAPSHOT, { updates, reports: [], joinedCards: new Map(Object.entries(joinedCards)), open: (content) => content });
  const result = { result: "NARROWED", basis: "REASONING" };

  it("the contribution that added it says its cards, a later one on the same path does not; each card is dug, on the one path", () => {
    const page = merged([update(1, ADDED, copy("A new path.", result)), update(2, ADDED, copy("Dug again."))], joined);
    expect(page.contributions!.map((one) => one.joined_cards)).toEqual([["w", "o:0"], undefined]);
    expect(page.dug_cards).toEqual(["w", "o:0"].map((place) => ({ place, position_ref: ADDED, result: "NARROWED" })));
    expect(page.open_now?.some((item) => item.kind === "CARD" && ["w", "o:0"].includes(item.place))).toBe(false);
    expect(ownerPublicChangesOf(page).added_paths).toMatchObject([{ position_ref: ADDED, joined_cards: ["w", "o:0"] }]);
    // A linked dig of one company: the path says both, its cards and the one company.
    expect(ownerPublicChangesOf({ ...page, contributions: page.contributions!.map((one) => ({ ...one, one_company: true as const })) }).added_paths)
      .toMatchObject([{ joined_cards: ["w", "o:0"], one_company: true }]);
    expect(ownerPublicChangesOf(page).dug_cards).toEqual(page.dug_cards);
  });

  it("two digs that share their first card land on one path: the path is made from the first one's cards alone, and every card of both is dug, each with its own dig's word", () => {
    const later = { ...result, result: "SETTLED" };
    const updates = [update(1, ADDED, copy("A new path.", result)), update(2, ADDED, copy("Dug again.", later))];
    // The dig that added the path was on one card: the later one's other card is dug, and the path is not said to be made from it.
    const single = merged(updates, { [id(2)]: [ADDED, "added:o:0"] });
    expect(single.contributions!.map((one) => [one.added_path, one.joined_cards])).toEqual([[true, undefined], [undefined, ["w", "o:0"]]]);
    expect(single.dug_cards).toEqual([{ place: "w", position_ref: ADDED, result: "NARROWED" }, { place: "o:0", position_ref: ADDED, result: "SETTLED" }]);
    expect(single.open_now?.some((item) => item.kind === "CARD" && ["w", "o:0"].includes(item.place))).toBe(false);
    expect(ownerPublicChangesOf(single).added_paths[0]).not.toHaveProperty("joined_cards");
    expect(ownerPublicChangesOf(single).dug_cards).toEqual(single.dug_cards);
    expect(publicMaterialOf(single, { now: new Date("2026-12-02T00:00:00.000Z") }).paths.at(-1)).toMatchObject({ story_line: SNAPSHOT.story_short!.change.text });
    const cards = { taken: new Map([["added:w", "DUG"], ["added:o:0", "DUG"], ["added:o:1", "DUG"]] as const), arriving: new Set(["added:o:0", "added:o:1"]), joined: new Map() };
    expect(heldCardsOf(single, cards)).toEqual(["o:1"]);
    // Both of several.
    const both = merged(updates, { [id(1)]: [ADDED, "added:o:1"], [id(2)]: [ADDED, "added:o:0"] });
    expect(ownerPublicChangesOf(both).added_paths).toMatchObject([{ joined_cards: ["w", "o:1"] }]);
    expect(both.dug_cards!.map((card) => card.place)).toEqual(["w", "o:1", "o:0"]);
    // The first dig's row off the page: the path is the other's, made from its own cards, and the first one's other card is open.
    const left = merged([updates[1]!], { [id(2)]: [ADDED, "added:o:0"] });
    expect(ownerPublicChangesOf(left).added_paths).toMatchObject([{ joined_cards: ["w", "o:0"] }]);
    expect(left.dug_cards!.map((card) => card.place)).toEqual(["w", "o:0"]);
    // Cards are dug whatever their dig gave back.
    expect(merged([update(1, ADDED, copy("A new path.")), update(2, ADDED, copy("Dug again."))], { [id(2)]: [ADDED, "added:o:0"] }).dug_cards!.map((card) => card.place)).toEqual(["w", "o:0"]);
  });

  it("how many cards stays with the path's own copy once the dig's rows are gone, and which ones does not", () => {
    const counted = (count: unknown) => copy("A new path.", { ...result, joined_count: count });
    const known = merged([update(1, ADDED, counted(2))], joined);
    expect(known.contributions).toMatchObject([{ joined_cards: ["w", "o:0"], joined_count: 2 }]);
    // A copy an older release wrote has no number: the cards themselves say it while they are known.
    expect(merged([update(1, ADDED, copy("A new path.", result))], joined).contributions).toMatchObject([{ joined_count: 2 }]);
    const gone = merged([update(1, ADDED, counted(3))], {});
    expect(gone.contributions).toMatchObject([{ joined_count: 3 }]);
    expect(gone.contributions![0]).not.toHaveProperty("joined_cards");
    expect(gone.dug_cards!.map((card) => card.place)).toEqual(["w"]);
    expect(ownerPublicChangesOf(gone).added_paths).toMatchObject([{ joined_count: 3 }]);
    for (const read of [gone, ownerPublicChangesOf(gone)]) expect(JSON.stringify(withoutCards(read))).not.toContain("joined_count");
    for (const count of [0, 1, 5, 2.5, "2", null]) expect(merged([update(1, ADDED, counted(count))], {}).contributions![0], String(count)).not.toHaveProperty("joined_count");
    // Never on a row that is no dig on a card.
    expect(merged([update(1, ADDED, copy("Moved.", { own_rewrite: false, joined_count: 2 }))], {}).contributions![0]).not.toHaveProperty("joined_count");
  });

  it("a climb's row and a dig under another one's paths say no cards", () => {
    const updates = [update(1, ADDED, copy("A new path.", result)), update(2, ADDED, copy("Moved.", { own_rewrite: false })), update(3, ADDED, copy("Below.", { on_ref: id(1) }))];
    expect(merged(updates, { [id(2)]: [ADDED, "added:o:0"], [id(3)]: [ADDED, "added:o:0"] }).contributions!.some((one) => one.joined_cards !== undefined)).toBe(false);
  });

  it("nothing is said of a path of one card, of a dig whose first card names another path, or of a group the contract would not carry", () => {
    const updates = [update(1, ADDED, copy("A new path.", result))];
    for (const cards of [[], ["added:o:0", "added:o:1"], [ADDED, "added:no-card"], [ADDED, "added:o:0", "added:o:1", "added:o:2", "added:o:3"]]) {
      const groups = { [id(1)]: cards };
      expect(merged(updates, groups).contributions![0], JSON.stringify(groups)).not.toHaveProperty("joined_cards");
    }
  });

  it("the runner's copy starts such a path from all its cards' words where the page shows them all, else from the path's own first text", () => {
    const at = { now: new Date("2026-12-02T00:00:00.000Z") };
    const words = SNAPSHOT.answer.residual_objections[0]!.trim();
    expect(words).not.toBe("");
    const startOf = (groups: Readonly<Record<string, readonly string[]>>, ref = ADDED) =>
      publicMaterialOf(merged([update(1, ref, copy("A new path."))], groups), at).paths.find((path) => path.ref === ref)!;
    expect(startOf(joined)).toMatchObject({ story_line: `${SNAPSHOT.story_short!.change.text}\n${words}`, story_fate: "SET_ASIDE" });
    // A path left out before Start is on the owner's list only.
    expect(startOf({ [id(1)]: ["added:o:0", "added:more-kp07"] }, "added:o:0")).toMatchObject({ story_line: "A new path.", story_fate: "PARTLY_HELD" });
  });

  it("held cards: every card being dug or about to land, never one whose path the page read already shows; nothing claimed when they could not be read", () => {
    const page = merged([update(1, ADDED, copy("A new path."))], joined);
    const cards = { taken: new Map([["added:more-kp07", "DIGGING"], ["added:o:10", "DIGGING"], ["added:o:2", "DUG"], ["added:o:3", "DUG"], ["added:w", "DIGGING"], ["added:o:0", "DUG"]] as const),
      arriving: new Set(["added:o:2", "added:o:0"]), joined: new Map() };
    expect(heldCardsOf(page, cards)).toEqual(["o:2", "o:10", "more-kp07"]);
    expect(heldCardsOf({}, cards)).toEqual(["w", "o:0", "o:2", "o:10", "more-kp07"]);
    expect(heldCardsOf(page, null)).toBeUndefined();
  });

  it("without the members, for a page that does not say it reads them, both reads are the ones they were", () => {
    const updates = [update(1, ADDED, copy("A new path.", result))];
    const page = merged(updates, joined);
    const plain = (read: object) => JSON.parse(JSON.stringify({ ...read, dug_cards: null })) as unknown;
    const before = merged(updates, {});
    expect(plain(withoutCards({ ...page, held_cards: ["o:1"], cards_link: true }))).toEqual(plain({ ...before, open_now: page.open_now }));
    const own = ownerPublicChangesOf(page);
    expect(withoutCards({ ...own, held_cards: ["o:1"], cards_link: true })).toEqual({ ...ownerPublicChangesOf(before), dug_cards: undefined, open_now: own.open_now });
    expect(JSON.stringify(withoutCards(own))).not.toMatch(/joined_cards|dug_cards|held_cards|cards_link/u);
  });
});

describe("the runner's copy and a later dig", () => {
  const page = read([update(1, ADDED, copy("A new path.", { added_path: true })), update(2, ADDED, copy("The new path, dug again.", { added_path: true, on_ref: null }))]);

  it("lists the added path among the debate's paths, at its newest text, with its dig and that dig's own paths", () => {
    const material = publicMaterialOf(page, { now: new Date("2026-12-02T00:00:00.000Z") });
    const added = material.paths.find((path) => path.ref === ADDED)!;
    expect(material.paths.map((path) => path.ref)).toEqual([...SNAPSHOT.story_short!.paths.map((path) => path.position_ref), ADDED]);
    // It starts as its card, what would change the answer.
    expect(added).toMatchObject({ story_line: SNAPSHOT.story_short!.change.text, story_fate: "SET_ASIDE", line: "The new path, dug again.", summary: "The new path, dug again. In short.", fate: "PARTLY_HELD", points: [], extracts: [] });
    expect(material.digs.map((dig) => [dig.position_ref, dig.level])).toEqual([[ADDED, 1], [ADDED, 1]]);
    expect(material.digs[0]!.paths.map((path) => path.ref)).toEqual([DIG_PATH]);
  });

  it("finds the added path as one of the debate's own, with no points to place; a dig named under it finds the dig's own paths", () => {
    const index = publicPathIndexOf(page, null)!;
    expect(index.map((path) => path.pathId)).toEqual([...SNAPSHOT.story_short!.paths.map((path) => path.position_ref), ADDED]);
    expect(index.at(-1)!.nodeRefs).toEqual([]);
    expect(publicPathIndexOf(page, id(1))!.map((path) => path.pathId)).toEqual([DIG_PATH]);
    // A debate with no story still lists its added paths.
    const { story_short: _story, ...noStory } = page;
    expect(publicPathIndexOf(noStory as PublicDebate, null)!.map((path) => path.pathId)).toEqual([ADDED]);
    expect(publicPathIndexOf({ ...noStory, contributions: [] } as PublicDebate, null)).toBeNull();
  });

  it("admits a later dig on the added path; the card it was dug from is taken, its path dug instead", async () => {
    const ports = { readPublicDebate: async () => page, tree: { readDigParent: async () => ({ root_run_id: id(90), parent_run_id: id(90), level: 0, writing: false }),
      readCards: async () => ({ taken: new Map([["added:w", "DUG" as const]]), arriving: new Set<string>(), joined: new Map() }) } };
    const pick = (place: string) => [{ kind: "OWN_VIEW" as const, suggestion_id: null, place, text: "My view." }];
    const onPath = await admitPublicDig({ parent: { public_ref: page.public_ref, places: [`path:${ADDED}`], mode: "quick", picks: pick(`path:${ADDED}`) }, free: true }, ports);
    expect(onPath).toMatchObject({ kind: "ADMIT", positionRef: ADDED });
    const onCard = await admitPublicDig({ parent: { public_ref: page.public_ref, places: ["w"], mode: "quick", picks: pick("w") }, free: true }, ports);
    expect(onCard).toEqual({ kind: "CARD_TAKEN", state: "DUG" });
  });
});

describe("the report's material on an added path", () => {
  const CARD = SNAPSHOT.story_short!.change.text;
  const page = read([update(1, ADDED, copy("A new path.")), update(2, "added:o:0", copy("An objection's path.")), update(3, ADDED, copy("The new path, dug again."))]);
  const material = publicMaterialOf(page, { now: new Date("2026-12-02T00:00:00.000Z") });

  it("starts a path added from what would change the answer at that card's text, set aside; an objection's path, whose text the copy lacks, at its first text", () => {
    expect(material.paths.find((path) => path.ref === ADDED)).toMatchObject({ story_line: CARD, story_fate: "SET_ASIDE", line: "The new path, dug again." });
    expect(material.paths.find((path) => path.ref === "added:o:0")).toMatchObject({ story_line: "An objection's path.", line: "An objection's path." });
  });

  it("never says the dig that added a path left it as it was: before it, the card's text, or no text where the card's text is not known", () => {
    const input = publicReportDossierOf(material);
    const rewriteOf = (at: number) => input.digs[at]!.rewrite!;
    expect(input.digs.map((dig) => dig.positionRef)).toEqual([ADDED, "added:o:0", ADDED]);
    expect(rewriteOf(0).before).toEqual({ line: CARD, summary: null, fate: "SET_ASIDE" });
    expect(rewriteOf(0).after!.line).toBe("A new path.");
    expect(rewriteOf(1).before).toEqual({ line: "", summary: null, fate: "SET_ASIDE" });
    expect(rewriteOf(1).after!.line).toBe("An objection's path.");
    // A later dig on the path reads it from the path's start, as on any path.
    expect(rewriteOf(2).before.line).toBe(CARD);
    // The report's writer takes it.
    expect(buildInvestigationDossier(input).kind).toBe("BUILT");
  });
});

describe("the owner's own map of a public debate, from its page", () => {
  it("lists each added path at its newest page text, the day and who added it; a path of the debate and a reference no dig's own rewrite added are not listed", () => {
    const page = read([update(1, "p-fares", copy("A path of the debate, rewritten.")), update(2, ADDED, copy("A new path.", { added_path: true })),
      update(3, "added:o:1", copy("A climb's row only: it adds no path.", { own_rewrite: false })), update(4, ADDED, copy("The new path, dug again.", { own_rewrite: false }), "2026-12-02T09:00:00.000Z")]);
    expect(ownerPublicChangesOf(page)).toEqual({ public_ref: SNAPSHOT.public_ref, added_paths: [{ position_ref: ADDED, line: "The new path, dug again.",
      summary: "The new path, dug again. In short.", fate: "PARTLY_HELD", added_on: "2026-12-01", added_by: "Steady Lark" }] });
  });

  it("says the report is older exactly when the page does, and names no one when the adder's name went", () => {
    const later = read([update(1, ADDED, copy("A new path.", { added_path: true }), "2026-12-02T10:00:00.000Z")],
      [report(1, "2026-12-01T09:00:00.000Z", "2026-12-01T09:30:00.000Z")]);
    expect(later.report_older).toBe(true);
    expect(ownerPublicChangesOf(later).report_older).toBe(true);
    const gone = { ...later, contributions: later.contributions!.map((one) => ({ ...one, contributor: null })) };
    expect(ownerPublicChangesOf(gone).added_paths[0]!.added_by).toBeNull();
    const before = read([update(1, ADDED, copy("A new path.", { added_path: true }), "2026-12-01T08:00:00.000Z")],
      [report(1, "2026-12-01T09:00:00.000Z", "2026-12-01T09:30:00.000Z")]);
    expect(ownerPublicChangesOf(before)).not.toHaveProperty("report_older");
  });
});
