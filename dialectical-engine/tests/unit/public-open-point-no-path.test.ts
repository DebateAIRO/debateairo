// tests/unit/public-open-point-no-path.test.ts
// The end game, stage 2, Task 31d: an open point of a public page's answer that belongs to no path, below the routes (those:
// public-open-point-dig.test.ts): its admission from the page's own words, what the copy its AIs read holds of a dug open point, and which page is
// told of such points (only one that says it knows them; a page of a release before parses these reads strictly). Made-up words and ids.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { OwnerPublicChangesSchema, PublicDebateSchema, PublicMaterialSchema, READS_OPEN_POINTS_QUERY, createContractClient, publicAddedPathRefOf, type EndGame, type PublicDebate } from "@debateai/contract";
import type { PublicCardsRead } from "@debateai/db";
import { publicOpenPointPlaceOf } from "@debateai/serve";
import type { OpenPoint } from "../../apps/api/src/dig-admission.js";
import * as fixture from "../../apps/ui/lib/v3/storyFixture.js";
import { admitPublicDig, heldCardsOf, ownerPublicChangesOf, pageWithoutOpenPoints, publicDigResultsOf, publicMaterialOf, publicOpenPointOf } from "../../apps/api/src/public-tree.js";
import { seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";
import { mockDigBriefAnswer, serverMadePlaceRefusal } from "../../tools/v4-mock-api/dig-brief.js";
import { END_GAME_SCENES, endGameAnswerOf, openPointCardOf, openPointOfAnswer } from "../../tools/v4-mock-api/end-game-seed.js";
import { createSeed } from "../../tools/v4-mock-api/seed.js";
import { publicEndGame } from "../support/public-end-game-fixture.js";

const { contributions: _c, main_answer_update: _m, reports: _r, dug_cards: _d, open_now: _o, ...snapshot } = PublicDebateSchema.parse(seedPublicDebates()[0]);
const ROOT = "f1000000-0000-4000-8000-000000000001";
const WORDS = "The two paths disagree on the rise: 12 or 18 hours.";
/** The longest text a dig's copy holds (`fitsPublicMaterialText`), and one longer. */
const LONGEST = "y".repeat(40_000);
const LONG = "x".repeat(40_001);
const pageOf = (open: EndGame["open"], over: Partial<PublicDebate> = {}): PublicDebate => PublicDebateSchema.parse({ ...snapshot, end_game: publicEndGame({ open }), ...over });
const item = (text: string, mark: EndGame["open"][number]["mark"] = "STILL_OPEN"): EndGame["open"][number] => ({ text, mark, would_change: null });
const PAGE = pageOf([item(WORDS)]);
const PLACE = publicOpenPointPlaceOf(WORDS);
const REF = publicAddedPathRefOf(PLACE)!;
const FIRST_PATH = PAGE.story_short!.paths[0]!.position_ref;
const contribution = (seq: number, positionRef: string, added = false) => ({ position_ref: positionRef, contributed_on: "2026-12-21", contributor: "Steady Lark", line: `Line ${String(seq)}.`, summary: "In short.",
  fate: "HELD_UP" as const, what_changed: ["It changed."], own_rewrite: true as const, update_ref: `f2000000-0000-4000-8000-${String(seq).padStart(12, "0")}`, ...(added ? { added_path: true as const } : {}) });

/** The admission of the owner's own dig at `place`, whose own answer says `point` there. */
async function admit(page: PublicDebate, point: Partial<OpenPoint> | null, states: Readonly<Record<string, "DIGGING" | "DUG">> | null = {}, over: Readonly<{ places?: readonly string[]; dig_ref?: string }> = {}) {
  const asked = vi.fn(async () => (states === null ? null : { taken: new Map(Object.entries(states)), arriving: new Set<string>(), joined: new Map() }));
  const admission = await admitPublicDig({ parent: { public_ref: page.public_ref, places: ["eg:first:0"], mode: "quick", ...over } as never, free: true }, {
    readPublicDebate: async () => page, tree: { readDigParent: async () => ({ root_run_id: ROOT, parent_run_id: ROOT, level: 1, writing: false }), readCards: asked },
    readOwnOpenPoint: async () => (point === null ? null : { version: "first", ref: "N9", pathId: null, text: WORDS, ...point }) });
  return { admission, asked };
}
const GONE = { kind: "MALFORMED", reason: "OPEN_POINT_GONE" };

describe("the admission of a dig on an open point of the page's answer", () => {
  it("of no path: a card of its own, named after its words and with the page's text, whatever its mark; its place kept as sent", async () => {
    for (const mark of ["STILL_OPEN", "NOT_CHECKED", "FOUND_LEFT_OUT"] as const) {
      const { admission } = await admit(pageOf([item("Another."), item(WORDS, mark)]), {});
      expect(admission, mark).toMatchObject({ kind: "ADMIT", positionRef: REF, places: ["eg:first:0"], card: { place: PLACE, text: WORDS } });
      expect(admission).not.toHaveProperty("openPoint");
    }
  });

  it("of a path the page shows: on that path, with the point's words from the page for the copy, and no card; of a path the page does not show: gone", async () => {
    const { admission, asked } = await admit(PAGE, { pathId: FIRST_PATH as never });
    expect(admission).toMatchObject({ kind: "ADMIT", positionRef: FIRST_PATH, openPoint: { text: WORDS, path_id: FIRST_PATH } });
    expect(admission).not.toHaveProperty("card");
    expect(asked).not.toHaveBeenCalled();
    expect((await admit(PAGE, { pathId: "b9" as never })).admission).toEqual(GONE);
  });

  it("reworded, settled there, on a corrected page, on one with no such list, longer than a copy holds, or under somebody's dig: gone, and no state is asked", async () => {
    for (const [page, point] of [[pageOf([item(`${WORDS} Now 14.`)]), {}], [pageOf([item(WORDS, "SETTLED_LEFT_OUT")]), {}], [PublicDebateSchema.parse({ ...snapshot, end_game: { harm: false, corrected: { answer: [WORDS], details: [] } } }), {}],
      [PublicDebateSchema.parse(snapshot), {}], [pageOf([item(LONG)]), { text: LONG }], [pageOf([item(LONG)]), { text: LONG, pathId: FIRST_PATH as never }], [PAGE, null]] as ReadonlyArray<readonly [PublicDebate, Partial<OpenPoint> | null]>) {
      const { admission, asked } = await admit(page, point);
      expect(admission).toEqual(GONE);
      expect(asked).not.toHaveBeenCalled();
    }
    expect((await admit(pageOf([item(WORDS)], { contributions: [contribution(1, FIRST_PATH)] }), {}, {}, { dig_ref: "f2000000-0000-4000-8000-000000000001" })).admission).toEqual(GONE);
    expect((await admit(pageOf([item(LONGEST)]), { text: LONGEST })).admission).toMatchObject({ kind: "ADMIT" });
  });

  it("taken: refused with its state while its path is not on the page; once it is, any dig on the point lands on that path, whoever digs there", async () => {
    for (const state of ["DIGGING", "DUG"] as const) expect((await admit(PAGE, {}, { [REF]: state })).admission).toEqual({ kind: "CARD_TAKEN", state });
    const shown = pageOf([item(WORDS)], { contributions: [contribution(1, REF, true)] });
    for (const state of ["DIGGING", "DUG"] as const) {
      const { admission } = await admit(shown, {}, { [REF]: state });
      expect(admission).toMatchObject({ kind: "ADMIT", positionRef: REF });
      expect(admission).not.toHaveProperty("card");
    }
    // Another point's dig, or a card's, says nothing of this one; a debate no longer public by then is not there.
    expect((await admit(PAGE, {}, { "added:w": "DIGGING", [`added:op:${"0".repeat(32)}`]: "DUG" })).admission).toMatchObject({ kind: "ADMIT", positionRef: REF });
    expect((await admit(PAGE, {}, null)).admission).toEqual({ kind: "NOT_FOUND" });
  });

  it("the page's own reader finds a point by its words or by its place, and only one still open there", () => {
    expect([publicOpenPointOf(PAGE, { text: WORDS }), publicOpenPointOf(PAGE, { place: PLACE })]).toEqual([WORDS, WORDS]);
    for (const page of [pageOf([item(WORDS, "SETTLED_LEFT_OUT")]), PublicDebateSchema.parse(snapshot)]) expect([publicOpenPointOf(page, { text: WORDS }), publicOpenPointOf(page, { place: PLACE })]).toEqual([null, null]);
  });
});

describe("the copy of the page a dug open point's AIs read", () => {
  const now = new Date("2026-12-25T00:00:00.000Z");
  it("holds the words and the path of a dug point that has one, and nothing of the kind for any other dig", () => {
    const material = publicMaterialOf(PAGE, { now, openPoint: { text: WORDS, path_id: FIRST_PATH } });
    expect(material.open_point).toEqual({ text: WORDS, path_id: FIRST_PATH });
    expect(PublicMaterialSchema.parse(material)).toEqual(material);
    expect(publicMaterialOf(PAGE, { now })).not.toHaveProperty("open_point");
    // As a runner of a release before this member reads it: refused whole, so the dig is left for a runner that knows it.
    expect(PublicMaterialSchema.omit({ open_point: true }).strict().safeParse(material).success).toBe(false);
    const { open_point: _point, ...rest } = material;
    expect(rest).toEqual(publicMaterialOf(PAGE, { now }));
  });
});

describe("which page is told of open points being dug, and of the paths their digs added", () => {
  const cards = (states: Readonly<Record<string, "DIGGING" | "DUG">>, arriving: readonly string[] = []): PublicCardsRead => ({ taken: new Map(Object.entries(states)), arriving: new Set(arriving), joined: new Map() });
  const narrowed = { result: "NARROWED" as const, basis: "REASONING" as const, still_open: { text: "Narrower.", would_settle: "A bake." } };
  /** A page with these contributions, and what its digs gave back as the page's own read works it out. */
  const dugPage = (...contributions: NonNullable<PublicDebate["contributions"]>): PublicDebate => pageOf([item(WORDS)], { contributions, ...publicDigResultsOf(PAGE, contributions) });
  const DUG_PAGE = dugPage({ ...contribution(1, "added:w", true), ...narrowed }, { ...contribution(2, REF, true), ...narrowed }, contribution(3, REF));

  it("a page that says it knows them: each by its place, the ones on their way too, never who digs them", () => {
    expect(heldCardsOf(PAGE, cards({ "added:w": "DIGGING", [REF]: "DIGGING" }), true)).toEqual(["w", PLACE]);
    expect(heldCardsOf(PAGE, cards({ [REF]: "DUG" }, [REF]), true)).toEqual([PLACE]);
    expect(heldCardsOf(DUG_PAGE, cards({ [REF]: "DUG" }), true)).toEqual([]);
    expect(ownerPublicChangesOf(DUG_PAGE).added_paths.map((path) => path.position_ref)).toEqual(["added:w", REF]);
  });

  // The review of the whole, 25 Dec 2026 (B-M1).
  it("a point somebody digs is named only while the page shows it open: never once it is gone from there, corrected or settled; a card is named as before", () => {
    const held = cards({ "added:w": "DIGGING", [REF]: "DIGGING" }, [REF]);
    for (const page of [pageOf([]), pageOf([item("Another.")]), pageOf([item(WORDS, "SETTLED_LEFT_OUT")]), PublicDebateSchema.parse(snapshot),
      PublicDebateSchema.parse({ ...snapshot, end_game: { harm: false, corrected: { answer: [WORDS], details: [] } } })]) expect(heldCardsOf(page, held, true)).toEqual(["w"]);
    expect(heldCardsOf(pageOf([item("Another."), item(WORDS)]), held, true)).toEqual(["w", PLACE]);
  });

  it("every other page: the same reads as if there were none, byte for byte", () => {
    expect(heldCardsOf(PAGE, cards({ "added:w": "DIGGING", [REF]: "DIGGING" }))).toEqual(["w"]);
    const without = dugPage({ ...contribution(1, "added:w", true), ...narrowed });
    // The page of today says all of it to a page that knows such points.
    expect(JSON.stringify(ownerPublicChangesOf(DUG_PAGE))).toContain(`open:${REF}`);
    // Beside a card's path, and alone: where the only dig was an open point's, not even an empty list of taken cards is left.
    for (const [page, bare] of [[DUG_PAGE, without], [dugPage({ ...contribution(2, REF, true), ...narrowed }), dugPage()]] as const) {
      const read = ownerPublicChangesOf(pageWithoutOpenPoints(page));
      expect(JSON.stringify(read)).toBe(JSON.stringify(ownerPublicChangesOf(bare)));
      expect(JSON.stringify(read)).not.toContain("op:");
      expect(OwnerPublicChangesSchema.parse(read)).toEqual(read);
    }
    // Nothing of the kind on the page: the very same page.
    expect(pageWithoutOpenPoints(without)).toBe(without);
  });

  it("the website of this release says it knows them, on both reads", async () => {
    const urls: string[] = [];
    const client = createContractClient("https://api.example.test", (async (url: string | URL | Request) => { urls.push(String(url)); return new Response("{}", { status: 404 }); }) as typeof fetch);
    await client.readPublicDebate(PAGE.public_ref).catch(() => undefined);
    await client.readOwnerPublicChanges(ROOT).catch(() => undefined);
    expect(urls.map((url) => new URL(url).search)).toEqual([`?reads_cards=1&${READS_OPEN_POINTS_QUERY}=1`, `?reads_cards=1&${READS_OPEN_POINTS_QUERY}=1`]);
  });
});

describe("the mock server the click test runs on", () => {
  const REFUSED = { status: 400, body: { error: "PUBLIC_DIG_NEEDS_A_PATH", message: "PUBLIC_DIG_NEEDS_A_PATH" } };
  it("takes the server's own name for an open point from nobody, as a place or a pick, at Start or for a brief; every other place goes on", () => {
    expect(serverMadePlaceRefusal({ places: [PLACE] })).toEqual(REFUSED);
    expect(serverMadePlaceRefusal({ places: ["w"], picks: [{ place: PLACE }] })).toEqual(REFUSED);
    for (const place of ["w", "o:0", "eg:first:0", "path:b1", "open:b1", `path:${REF}`]) expect(serverMadePlaceRefusal({ places: [place], picks: [{ place }] }), place).toBeNull();
    expect(mockDigBriefAnswer({ public_ref: PAGE.public_ref, place: PLACE }, "AI")).toMatchObject(REFUSED);
    expect(mockDigBriefAnswer({ parent_run_id: ROOT, place: "eg:first:0" }, "AI")).toMatchObject({ status: 200, body: { source: "AI" } });
  });
  it("names an open point of no path after its words, as the API does, and no other place", () => {
    const seed = createSeed(fixture);
    const answers = END_GAME_SCENES.map((scene) => endGameAnswerOf(seed, scene));
    const named = answers.flatMap((answer) => (answer.end_game.open as EndGame["open"]).map((item, at) => ({ answer, item, place: `eg:${String(answer.end_game_version)}:${String(at)}` })));
    const free = named.filter((one) => openPointOfAnswer(one.answer, one.place)?.path_id === null);
    expect(free.length).toBeGreaterThan(0);
    for (const one of free) expect(openPointCardOf(one.answer, one.place)).toBe(publicOpenPointPlaceOf(one.item.text));
    for (const one of named.filter((other) => !free.includes(other))) expect(openPointCardOf(one.answer, one.place), one.item.text).toBeNull();
    for (const place of ["w", "o:0", "eg:first:99", PLACE]) expect(openPointCardOf(free[0]!.answer, place), place).toBeNull();
  });
  it("tells which of them somebody digs only to a page that says it knows them, on both reads, and refuses the second press", () => {
    const server = readFileSync(join(import.meta.dirname, "../../tools/v4-mock-api/server.ts"), "utf8");
    expect(server.match(/held_cards: heldPublicCards\([a-z]+, readsPoints\)/gu)).toHaveLength(2);
    const ask = server.slice(server.indexOf("async function postAsk("), server.indexOf("function sendProgress("));
    expect(ask).toContain("openPointCardOf(runs.get(parent!.parent_run_id)?.answer, named[0]!)");
    expect(ask.indexOf("openPointCardOf(")).toBeLessThan(ask.indexOf("const runRef = randomUUID();\n  if (ask.saved_question_id"));
  });
  it("asks at Start too, and tells an owner's page of the paths of open points only when it says it knows them", () => {
    const server = readFileSync(join(import.meta.dirname, "../../tools/v4-mock-api/server.ts"), "utf8");
    expect(server.slice(server.indexOf("async function postAsk("), server.indexOf("function sendProgress(")).split("serverMadePlaceRefusal(")).toHaveLength(2);
    expect(server).toContain('readsPoints ? reviewed : pageWithoutOpenPoints(C.PublicDebateSchema.parse(reviewed))');
  });
});
