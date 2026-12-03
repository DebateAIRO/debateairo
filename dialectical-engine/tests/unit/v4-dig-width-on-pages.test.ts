import { describe, expect, it } from "vitest";
import { AnswerSchema, PublicDebateSchema, type Answer, type AnswerStory } from "@debateai/contract";
import * as fixture from "../../apps/ui/lib/v3/storyFixture.js";
import type { AskRoom } from "../../apps/ui/lib/billing/room.js";
import { digQuestion } from "../../apps/ui/lib/v4/askText.js";
import { briefPlaceOf, candidateStartPaths } from "../../apps/ui/lib/v4/digBrief.js";
import { digBriefWideOf, digHoldsPicks, digNamesItsBriefPlace, digPathsPercentOf, digPathsShareOf, digWidestOf } from "../../apps/ui/lib/v4/digBriefWide.js";
import { digOutcome } from "../../apps/ui/lib/v4/mapLooks.js";
import { buildV4Map } from "../../apps/ui/lib/v4/mapModel.js";
import { openNowSelection } from "../../apps/ui/lib/v4/openNow.js";
import { publicDigAsk, publicStillOpenView } from "../../apps/ui/lib/v4/publicPage.js";
import { publicMapOf } from "../../apps/ui/lib/v4/publicMap.js";
import { askParentOf, openPick, ownViewPick, placesOf } from "../../apps/ui/lib/v4/suggestions.js";
import type { DigTarget, DigView, V4OpenQuestion } from "../../apps/ui/lib/v4/types.js";
import { createSeed, STORY_CHANGE_TEXT } from "../../tools/v4-mock-api/seed.js";
import { DIG_RUNS, PATH_REWRITES, rootOpenNow } from "../../tools/v4-mock-api/rewrite-seed.js";
import { PUBLIC_REF_FOUR_DAY, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";
import { mockDigBriefAnswer } from "../../tools/v4-mock-api/dig-brief.js";
import { startAskRefusal } from "../../tools/v4-mock-api/start-step.js";
import v4English from "../../apps/ui/messages/en/v4.json" with { type: "json" };

/*
 * The dig's width on both pages, and a narrower point dug at its own place. "How wide" offers one path for each candidate with the room
 * read's share of that many paths, only for a dig that names exactly the place its brief was asked for, and never beside the person's own
 * picks. A narrower point a dig left open is named by the server's place ("open:<path ref>") in its brief and its dig, which hangs under its
 * path; a read without that place digs the whole path, as before. Every text is made up.
 */

const catalog = v4English as Readonly<Record<string, string>>;
const seed = createSeed(fixture);
const story = seed.story("aaaa1111-1111-4111-8111-111111111111", "READY", "2026-10-27T15:41:00.000Z") as AnswerStory;
const base = AnswerSchema.parse({
  ...(seed.answer({ answerId: "aaaa1111-1111-4111-8111-111111111111", runRef: DIG_RUNS.root, question: "Nuclear or renewables?",
    askedAt: "2026-10-27T15:12:00.000Z", servedAt: "2026-10-27T15:40:00.000Z", web: "PAID" }) as Answer),
  path_rewrites: PATH_REWRITES[DIG_RUNS.root]!
});
const answer = AnswerSchema.parse({ ...base, open_now: rootOpenNow(base.residual_objections, STORY_CHANGE_TEXT) });
const map = buildV4Map({ runId: DIG_RUNS.root, answer, story });
const renew = map.paths.find((one) => one.id === "n-renew")!;
const stillOpen = renew.open.find((question) => question.stillOpen !== undefined)!;

const room = (over: Record<string, unknown> = {}): AskRoom => ({
  room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: "PRO",
  start_step: { lists: "ON", widths: { options: [1, 3, 5], default: 3 } },
  dig_share_percent: 3, dig_share_by_paths: [3, 7, 10, 14, 18], ...over
} as unknown as AskRoom);

describe("How wide on a host page", () => {
  it("the share of a dig of N paths is the room read's own for that count; with no figure per count, none is said", () => {
    expect(digPathsShareOf(room(), 3)).toEqual({ typical: null, percent: 10 });
    expect(digPathsPercentOf(room(), 3)).toBe(10);
    // A count past the list reads its last entry.
    expect(digPathsShareOf(room(), 9)!.percent).toBe(18);
    // A read with one share only (one path's): never said for a wider dig.
    expect(digPathsShareOf(room({ dig_share_by_paths: undefined }), 3)).toBeNull();
    expect(digPathsShareOf(null, 3)).toBeNull();
  });

  it("the plan's widest from the room read (Free at most 3), over when that many paths take all that is left, and the host's own words", () => {
    expect(digWidestOf(room())).toBe(5);
    expect(digWidestOf(room({ plan_id: "FREE", start_step: { lists: "ON", widths: { options: [1, 3, 5], default: 3 } } }))).toBe(3);
    expect(digWidestOf(room({ start_step: undefined }))).toBeNull();
    const wide = digBriefWideOf({ room: room({ dig_share_by_paths: [40, 80, 100] }), picks: false, locale: "en",
      line: (share) => (share.percent === null ? null : `Usually about ${String(share.percent)}% of today.`) });
    expect(wide.shareLine(2)).toBe("Usually about 80% of today.");
    expect(wide.over(2)).toBe(false);
    expect(wide.over(3)).toBe(true);
    expect(wide.free).toBe(false);
    expect(digBriefWideOf({ room: null, picks: true, locale: "en", line: () => "x" })).toMatchObject({ widest: null, picks: true, free: false });
    expect(digBriefWideOf({ room: null, picks: false, locale: "en", line: () => "x" }).shareLine(3)).toBeNull();
  });

  it("only a dig that names exactly its brief's place can send the candidates; one with the person's own words holds picks", () => {
    expect(digNamesItsBriefPlace({ kind: "path", path: renew })).toBe(true);
    expect(digNamesItsBriefPlace({ kind: "open", questions: [stillOpen] })).toBe(true);
    const card: V4OpenQuestion = { id: "w", kind: "WOULD_CHANGE", text: "Gas gets cheap.", star: false, pathId: null };
    expect(digNamesItsBriefPlace({ kind: "open", questions: [card] })).toBe(true);
    // A point picked under a path names the path too: its candidates, signed for the point alone, could not go.
    const point: V4OpenQuestion = { id: "p:n-renew-storage", kind: "STILL_ARGUED", text: "Storage gets cheap.", star: false, pathId: "n-renew" };
    expect(digNamesItsBriefPlace({ kind: "picks", path: renew, picks: [openPick(point)] })).toBe(false);
    expect(digNamesItsBriefPlace({ kind: "open", questions: [card, point] })).toBe(false);
    const withView: DigTarget = { kind: "picks", path: renew, picks: [ownViewPick(renew.id, "My own view.", 0)] };
    expect(digHoldsPicks(withView)).toBe(true);
    expect(digHoldsPicks({ kind: "open", questions: [card] })).toBe(false);
  });
});

describe("a narrower point a dig left open, dug at its own place", () => {
  it("carries the server's place on the map; its brief and its dig name it, and the dig is told by its path's rewrite", () => {
    expect(stillOpen.stillOpen).toEqual({ wouldSettle: "Published prices of storage plants that already run a grid for a week or more.", place: "open:n-renew" });
    const target: DigTarget = { kind: "open", questions: [stillOpen] };
    expect(briefPlaceOf(target)).toBe("open:n-renew");
    expect(placesOf(target)).toEqual(["open:n-renew"]);
    expect(askParentOf(DIG_RUNS.root, target, "quick")).toEqual({ parent_run_id: DIG_RUNS.root, places: ["open:n-renew"], mode: "quick" });
    const dig: DigView = { link: { parentRunId: DIG_RUNS.root, childRunId: "d9100000-0000-4000-8000-000000000001", openQuestionIds: ["open:n-renew"],
      questions: [stillOpen.text], mode: "quick", startedAt: null }, state: "DONE", headline: null, counts: null, rewrite: null };
    // A dig on a path is told by its path's rewrite, not by its own points.
    expect(digOutcome(dig)).toBeNull();
  });

  it("only the newest point under a path is named by its place; a read without a place digs the whole path", () => {
    const second = { kind: "STILL_OPEN" as const, text: "Whether weekly storage needs new land.", would_settle: "Siting records.", under: "n-renew", place: "open:n-renew" };
    const twice = buildV4Map({ runId: DIG_RUNS.root, answer: AnswerSchema.parse({ ...answer, open_now: [...answer.open_now!, second] }), story });
    const points = twice.paths.find((one) => one.id === "n-renew")!.open.filter((question) => question.stillOpen !== undefined);
    expect(points.map((question) => question.stillOpen!.place ?? null)).toEqual(["open:n-renew", null]);
    const unplaced = buildV4Map({ runId: DIG_RUNS.root, answer: AnswerSchema.parse({ ...answer,
      open_now: answer.open_now!.map((item) => (item.kind === "STILL_OPEN" ? (({ place: _place, ...rest }) => rest)(item) : item)) }), story });
    expect(unplaced.paths.find((one) => one.id === "n-renew")!.open[0]!.stillOpen).toEqual({ wouldSettle: stillOpen.stillOpen!.wouldSettle });
  });

  it("an item of what would change it now opens the point the server's place names", () => {
    const item = answer.open_now!.find((one) => one.kind === "STILL_OPEN")!;
    expect(openNowSelection(map, [], item)).toBe("open:s:n-renew");
  });

  it("the owner's map: two points under one path, only the one the server reads first for the place carries it; the other is dug through its path", () => {
    const newer = { kind: "STILL_OPEN" as const, text: "Whether weekly storage needs new land.", would_settle: "Siting records.", under: "n-renew", place: "open:n-renew" };
    const both = buildV4Map({ runId: DIG_RUNS.root, answer: AnswerSchema.parse({ ...answer, open_now: [newer, ...answer.open_now!] }), story });
    const points = both.paths.find((one) => one.id === "n-renew")!.open.filter((question) => question.stillOpen !== undefined);
    expect(points.map((question) => [question.text, question.stillOpen!.place ?? null])).toEqual([[newer.text, "open:n-renew"], [stillOpen.text, null]]);
    // A dig of the one without a place digs the whole path.
    expect(briefPlaceOf({ kind: "open", questions: [points[1]!] })).toBe(points[1]!.id);
  });

  it("the public page: a point it draws under its own path is not the one the server reads first for that reference, so it carries no place", () => {
    const seeded = PublicDebateSchema.parse(seedPublicDebates().find((one) => one.public_ref === PUBLIC_REF_FOUR_DAY));
    // A newer point under the same reference, left by a dig's own path the page draws elsewhere (no contribution here says the page's path).
    const elsewhere = { kind: "STILL_OPEN" as const, text: "Whether the dig's own path holds in winter.", would_settle: "Winter figures.", under: "b1", place: "open:b1" };
    const shared = PublicDebateSchema.parse({ ...seeded, open_now: [elsewhere, ...seeded.open_now!] });
    const drawn = publicMapOf(shared).map.paths.flatMap((path) => path.open).filter((question) => question.stillOpen !== undefined);
    expect(drawn.map((question) => question.text)).not.toContain(elsewhere.text);
    expect(drawn).toHaveLength(1);
    expect(drawn[0]!.stillOpen!.place).toBeUndefined();
    // Without the other point, the page's own point is the first under its reference and carries the place.
    expect(publicMapOf(seeded).map.paths.flatMap((path) => path.open).find((question) => question.stillOpen !== undefined)!.stillOpen!.place).toBe("open:b1");
  });

  it("on the public page: the point under the page's own path is dug at its place, with the person's views there too", () => {
    const fourDay = PublicDebateSchema.parse(seedPublicDebates().find((one) => one.public_ref === PUBLIC_REF_FOUR_DAY));
    const shown = publicMapOf(fourDay).map;
    const path = shown.paths.find((one) => one.open.some((question) => question.stillOpen !== undefined))!;
    const point = path.open.find((question) => question.stillOpen !== undefined)!;
    expect(point.stillOpen!.place).toBe("open:b1");
    const view = publicStillOpenView(point, { ref: path.positionRef ?? path.id, line: path.line })!;
    expect(view.point).toEqual({ place: "open:b1", path: "b1", pathLine: path.line });
    const sent = publicDigAsk({ publicRef: PUBLIC_REF_FOUR_DAY, question: fourDay.question, path: view, views: ["Small teams cover each other."], catalog, locale: "en" })!;
    expect(sent.parent).toEqual({ public_ref: PUBLIC_REF_FOUR_DAY, places: ["open:b1"], mode: "quick",
      picks: [{ kind: "OWN_VIEW", suggestion_id: null, place: "open:b1", text: "Small teams cover each other." }] });
    // Without a place the read names, the box is the path's own, as before.
    expect(publicStillOpenView({ ...point, stillOpen: { wouldSettle: point.stillOpen!.wouldSettle } }, { ref: "b1", line: path.line })).toBeNull();
  });
});

describe("the per-candidate instruction reaches the debaters only with a dig of one path for each candidate", () => {
  // A Romanian debate: the brief's lines are the AI's, in the debate's language; nothing English is written around them.
  const parent = "Ce se va întâmpla dacă Rusia va pierde războiul?";
  const goal = "Care forme de înfrângere sunt realiste, cât de probabilă este fiecare și ce ar urma din fiecare?";
  const together = "Cântăriți cele trei forme una față de alta. S-a lămurit când fiecare are o probabilitate cu un motiv.";
  const each = "Argumentați cât de probabilă este forma de înfrângere a căii dumneavoastră și ce ar urma din ea.";
  const candidates = ["O retragere ordonată", "O criză a regimului", "Destrămarea autorității"];
  const target: DigTarget = { kind: "open", questions: [{ id: "w", kind: "WOULD_CHANGE", text: "Concluzia s-ar schimba.", star: false, pathId: null }] };
  const signedPaths = candidateStartPaths(candidates.map((question, at) => ({ title: question, question, ref: `p${String(at)}.s${String(at)}` })));

  it("one path for each candidate: the question line carries the brief's note for that dig, in the debate's language, and not the other", () => {
    const line = digQuestion(target, parent, catalog, "ro", { question: goal, answers: [], note: each, ownWords: [], paths: signedPaths });
    expect(line.split("\n\n")[0]).toBe(goal);
    expect(line).toContain(each);
    expect(line).not.toContain(together);
    // No English catalogue sentence is written around the Romanian lines.
    for (const key of ["v4.digText.context", "v4.digText.together"]) expect(line).not.toContain(catalog[key]!.split("{")[0]!.trim());
  });

  it("one path, and every other debate: as today, the note that weighs the candidates together", () => {
    const line = digQuestion(target, parent, catalog, "ro", { question: goal, answers: [], note: together, ownWords: [] });
    expect(line).toContain(together);
    expect(line).not.toContain(each);
    // A dig without a brief carries no note at all.
    expect(digQuestion(target, parent, catalog, "ro")).not.toContain(each);
  });
});

describe("the stand-in answers as the API does", () => {
  const RUN = "11111111-1111-4111-8111-111111111111";
  it("a narrower point's brief: NONE when the debate shows no point open under that path; a brief when it does", () => {
    expect(mockDigBriefAnswer({ parent_run_id: RUN, place: "open:n-smr" }, "AI", () => false)).toMatchObject({ status: 200, body: { source: "NONE" } });
    expect(mockDigBriefAnswer({ parent_run_id: RUN, place: "open:n-renew" }, "AI", (_request, under) => under === "n-renew").body).toMatchObject({ source: "AI" });
  });

  it("candidate paths beside the person's picks are refused, START_PATHS_INVALID; alone they pass", () => {
    const paths = candidateStartPaths(["One", "Two"].map((question, at) => ({ title: question, question, ref: `p${String(at)}.s${String(at)}` })));
    const ask = (picks: boolean) => ({ question_line: "Which?", risk_tier: "casual", tier_source: "ASKER", tier_provenance_ref: "asker:x", composition_budget_tier: "low",
      depth_params: { depth: 1 }, decision_scope: "x", as_of: "2026-12-03T00:00:00.000Z", steering_presets: [], plan_tier: "premium", steering_annotations: [],
      parent: { parent_run_id: RUN, places: ["w"], mode: "quick", ...(picks ? { picks: [{ kind: "OWN_VIEW", suggestion_id: null, place: "w", text: "Mine." }] } : {}) },
      start_paths: paths }) as unknown as Parameters<typeof startAskRefusal>[0]["ask"];
    expect(startAskRefusal({ ask: ask(true), newQuestion: false, plan: "PLUS" })).toEqual({ status: 400, error: "START_PATHS_INVALID" });
    expect(startAskRefusal({ ask: ask(false), newQuestion: false, plan: "PLUS" })).toBeNull();
  });
});
