import { describe, expect, it } from "vitest";
import { PublicDebateSchema, type PublicDebate } from "@debateai/contract";
import type { PublicPageUpdateRead, PublicReportCopyRead } from "@debateai/db";
import { admitPublicDig, mergedPublicDebate, pathCopyOf, publicMaterialOf, publicPathIndexOf } from "../../apps/api/src/public-tree.js";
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

describe("the public read of an added path", () => {
  it("carries the mark on the first contribution on that reference only; a later dig on the path is an ordinary change to it", () => {
    const page = read([update(1, ADDED, copy("A new path.", { added_path: true })), update(2, ADDED, copy("The new path, dug again.", { added_path: true }))]);
    expect(page.contributions!.map((one) => [one.position_ref, one.added_path ?? null])).toEqual([[ADDED, true], [ADDED, null]]);
    expect(PublicDebateSchema.parse(page)).toEqual(page);
  });

  it("never marks a contribution on a reference that names no added path, nor a copy that does not say it", () => {
    const page = read([update(1, "p-fares", copy("A forged mark.", { added_path: true })), update(2, "added:x", copy("Not a card.", { added_path: true })),
      update(3, ADDED, copy("No mark."))]);
    expect(page.contributions!.map((one) => one.added_path ?? null)).toEqual([null, null, null]);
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
});

describe("the runner's copy and a later dig", () => {
  const page = read([update(1, ADDED, copy("A new path.", { added_path: true })), update(2, ADDED, copy("The new path, dug again.", { added_path: true, on_ref: null }))]);

  it("lists the added path among the debate's paths, at its newest text, with its dig and that dig's own paths", () => {
    const material = publicMaterialOf(page, { now: new Date("2026-12-02T00:00:00.000Z") });
    const added = material.paths.find((path) => path.ref === ADDED)!;
    expect(material.paths.map((path) => path.ref)).toEqual([...SNAPSHOT.story_short!.paths.map((path) => path.position_ref), ADDED]);
    expect(added).toMatchObject({ story_line: "A new path.", line: "The new path, dug again.", summary: "The new path, dug again. In short.", fate: "PARTLY_HELD", points: [], extracts: [] });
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

  it("admits a later dig on the added path; the card itself still needs a path for now", async () => {
    const ports = { readPublicDebate: async () => page, tree: { readDigParent: async () => ({ root_run_id: id(90), parent_run_id: id(90), level: 0, writing: false }) } };
    const pick = (place: string) => [{ kind: "OWN_VIEW" as const, suggestion_id: null, place, text: "My view." }];
    const onPath = await admitPublicDig({ parent: { public_ref: page.public_ref, places: [`path:${ADDED}`], mode: "quick", picks: pick(`path:${ADDED}`) }, free: true }, ports);
    expect(onPath).toMatchObject({ kind: "ADMIT", positionRef: ADDED });
    const onCard = await admitPublicDig({ parent: { public_ref: page.public_ref, places: ["w"], mode: "quick", picks: pick("w") }, free: true }, ports);
    expect(onCard).toEqual({ kind: "NEEDS_A_PATH" });
  });
});
