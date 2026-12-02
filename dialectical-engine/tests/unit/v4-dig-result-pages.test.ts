import { describe, expect, it } from "vitest";
import {
  AnswerSchema, OwnerPublicChangesSchema, PublicDebateSchema, type Answer, type AnswerStory, type PathRewrite, type PublicDebate
} from "@debateai/contract";
import * as fixture from "../../apps/ui/lib/v3/storyFixture.js";
import { STORY_FIXTURE_ANSWER, storyFixture } from "../../apps/ui/lib/v3/storyFixture.js";
import {
  digResultViewOf, digViewResult, newestRewriteResult, resultWordKey, settledByReasoning
} from "../../apps/ui/lib/v4/digResult.js";
import { buildV4Map, openQuestionsOf, restarMap } from "../../apps/ui/lib/v4/mapModel.js";
import { openNowSelection } from "../../apps/ui/lib/v4/openNow.js";
import { pathSureOf, publicMapOf } from "../../apps/ui/lib/v4/publicMap.js";
import type { DigView } from "../../apps/ui/lib/v4/types.js";
import { createSeed, STORY_CHANGE_TEXT } from "../../tools/v4-mock-api/seed.js";
import { DIG_ANSWERS, DIG_RUNS, PATH_REWRITES, rootOpenNow } from "../../tools/v4-mock-api/rewrite-seed.js";
import { CARD_DIG, cardDigParentPart } from "../../tools/v4-mock-api/card-dig-seed.js";
import { PUBLIC_REF_FOUR_DAY, PUBLIC_REF_HOMEWORK, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";

/*
 * What a dig gives back, on both debate pages (packages/contract/src/dig-result.ts): the result word on the path a dig wrote or added, in
 * place of any fate word; the narrower point it left open as an open point under that path, dug through the path; the cards a dig took
 * gone from the open ground, by one rule from `dug_cards`, on a person's own map and on the public page; what would change the answer now,
 * each item placed on the map. A debate whose reads carry none of these reads as before. Every text is made up.
 */

const seed = createSeed(fixture);
const story = seed.story("aaaa1111-1111-4111-8111-111111111111", "READY", "2026-10-27T15:41:00.000Z") as AnswerStory;
const answerOf = (runId: string, extra: Partial<Answer> = {}): Answer => AnswerSchema.parse({
  ...(seed.answer({ answerId: "aaaa1111-1111-4111-8111-111111111111", runRef: runId, question: "Nuclear or renewables?",
    askedAt: "2026-10-27T15:12:00.000Z", servedAt: "2026-10-27T15:40:00.000Z", web: "PAID" }) as Answer),
  ...extra
});
/** The first debate as the mock serves it: its paths rewritten by digs that kept their results, and what is open now. */
const rootAnswer = (withResults = true): Answer => {
  const base = answerOf(DIG_RUNS.root, { path_rewrites: PATH_REWRITES[DIG_RUNS.root]! });
  return withResults ? AnswerSchema.parse({ ...base, open_now: rootOpenNow(base.residual_objections, STORY_CHANGE_TEXT) }) : base;
};
const page = (ref: string): PublicDebate => PublicDebateSchema.parse(seedPublicDebates().find((one) => one.public_ref === ref));
const doneDig = (childRunId: string, places: readonly string[], rewrite: PathRewrite | null): DigView => ({
  link: { parentRunId: "p", childRunId, openQuestionIds: places, questions: [], mode: "quick", startedAt: null },
  state: "DONE", headline: null, counts: null, rewrite
});

describe("the result word", () => {
  it("is Settled, Settled by reasoning, Narrowed or Nothing moved; only a settled result on reasoning alone says so", () => {
    expect(resultWordKey({ result: "SETTLED", basis: "SOURCES" })).toBe("v4.digResult.word.SETTLED");
    expect(resultWordKey({ result: "SETTLED", basis: null })).toBe("v4.digResult.word.SETTLED");
    expect(resultWordKey({ result: "SETTLED", basis: "REASONING" })).toBe("v4.digResult.word.SETTLED_BY_REASONING");
    expect(resultWordKey({ result: "NARROWED", basis: "REASONING" })).toBe("v4.digResult.word.NARROWED");
    expect(resultWordKey({ result: "UNMOVED", basis: "REASONING" })).toBe("v4.digResult.word.UNMOVED");
    expect(settledByReasoning({ result: "NARROWED", basis: "REASONING" })).toBe(false);
    // A read with no result word carries none, whatever else it says.
    expect(digResultViewOf({ settled: "Something." })).toBeNull();
    expect(digResultViewOf({ result: "UNMOVED", settled: "  " })).toEqual({ result: "UNMOVED", basis: null, settled: null, stillOpen: null });
  });

  it("of a path is its newest finished rewrite that kept one: a later row with none (a climb, an older writer) decides nothing", () => {
    const history = PATH_REWRITES[DIG_RUNS.root]!.paths[1]!.history;
    const kept = newestRewriteResult(history)!;
    expect(kept.result).toBe("NARROWED");
    const climb = { ...history[0]!, rewrite_id: "rw-climb", dig_run_id: "d9000000-0000-4000-8000-000000000009" } as PathRewrite;
    delete (climb as Record<string, unknown>).result;
    expect(newestRewriteResult([...history, climb])).toEqual(kept);
    expect(newestRewriteResult([...history, { rewrite_id: "rw-w", dig_run_id: "d9", dig_level: 1, dig_finished_at: "2026-11-01T00:00:00.000Z", state: "WRITING" } as PathRewrite]))
      .toEqual(kept);
    expect(newestRewriteResult(undefined)).toBeNull();
  });
});

describe("a person's own map", () => {
  const map = buildV4Map({ runId: DIG_RUNS.root, answer: rootAnswer(), story });
  const path = (id: string) => map.paths.find((one) => one.id === id)!;

  it("gives each path a dig wrote its result: settled by reasoning, narrowed with what is still open, nothing moved", () => {
    expect(path("n-mix").result).toMatchObject({ result: "SETTLED", basis: "REASONING", stillOpen: null });
    expect(path("n-mix").result!.settled).toMatch(/^Keeping some existing plants/u);
    expect(path("n-renew").result).toMatchObject({ result: "NARROWED", basis: "SOURCES" });
    expect(path("n-smr").result).toMatchObject({ result: "UNMOVED", settled: null, stillOpen: null });
    // A failed rewrite gave nothing back.
    expect(path("n-nuclear").result).toBeUndefined();
  });

  it("draws the narrower point a dig left open first under its path, dug through the path: never a pick place, never the star", () => {
    const renew = path("n-renew");
    expect(renew.open[0]).toEqual({ id: "s:n-renew", kind: "STILL_ARGUED", pathId: "n-renew", star: false,
      text: "Whether storage lasting whole weeks will become cheap within the next ten years.",
      stillOpen: { wouldSettle: "Published prices of storage plants that already run a grid for a week or more." } });
    // With every other open question dug, the star stays off it.
    const others = new Set(openQuestionsOf(map).filter((question) => question.stillOpen === undefined).map((question) => question.id));
    expect(openQuestionsOf(restarMap(map, others)).find((question) => question.star)).toBeUndefined();
    expect(map.openNow).toHaveLength(4);
  });

  it("with no result anywhere in its reads, is exactly the map it was", () => {
    const old = buildV4Map({ runId: DIG_RUNS.root, answer: stripResults(rootAnswer(false)), story });
    expect(old.paths.every((one) => one.result === undefined && one.open.every((question) => question.stillOpen === undefined))).toBe(true);
    expect(Object.keys(old)).not.toContain("openNow");
    expect(Object.keys(old)).not.toContain("cardResults");
    // The result members alone change nothing else on the map.
    const withResults = buildV4Map({ runId: DIG_RUNS.root, answer: rootAnswer(false), story });
    const shape = (paths: typeof old.paths) => paths.map((one) => ({ id: one.id, line: one.line, fate: one.fate, trust: one.trust, open: one.open, counts: one.counts }));
    expect(shape(withResults.paths)).toEqual(shape(old.paths));
    expect(withResults.open).toEqual(old.open);
  });

  it("drops a card a dig took (dug_cards), keeps what that dig gave back by the card's place, and places what is open now", () => {
    const base = answerOf(CARD_DIG.parentRunRef);
    const answer = AnswerSchema.parse({ ...base, ...cardDigParentPart(base.residual_objections, STORY_CHANGE_TEXT) });
    const dugMap = buildV4Map({ runId: CARD_DIG.parentRunRef, answer, story });
    expect(dugMap.open.map((question) => question.id)).toEqual(["o:0", "w"]);
    const card = dugMap.cardResults!.get("o:1")!;
    expect(card.view).toMatchObject({ result: "NARROWED", basis: "SOURCES" });
    expect(card.positionRef).toBe(`b1@${CARD_DIG.runRef}`);
    // The dig of that card (it writes no rewrite of its own) says the word the card's result gives it.
    const dig = doneDig(CARD_DIG.runRef, ["o:1"], null);
    expect(digViewResult(dig, dugMap)!.result).toBe("NARROWED");
    expect(digViewResult({ ...dig, state: "RUNNING" }, dugMap)).toBeNull();
    // What would change it now: the narrower point opens that dig (its path is not drawn here), a card opens itself.
    const [still, objection, change] = answer.open_now!;
    expect(openNowSelection(dugMap, [dig], still!)).toBe(`dig:${CARD_DIG.runRef}`);
    expect(openNowSelection(dugMap, [], still!)).toBeNull();
    expect(openNowSelection(dugMap, [dig], objection!)).toBe("open:o:0");
    expect(openNowSelection(dugMap, [dig], change!)).toBe("open:w");
    expect(openNowSelection(dugMap, [dig], { kind: "CARD", place: "o:1", text: "Gone." })).toBeNull();
    // A dig whose rewrite kept its result gives that, whatever the map keeps.
    const rewrite = PATH_REWRITES[DIG_RUNS.root]!.paths[0]!.history[0]!;
    expect(digViewResult(doneDig(DIG_RUNS.ownView, ["path:n-mix"], rewrite), null)!.result).toBe("SETTLED");
    expect(DIG_ANSWERS[DIG_RUNS.ownView]!.rewrite).toBe(rewrite);
  });

  it("places a still-open point of open_now on its own card under its path", () => {
    expect(openNowSelection(map, [], map.openNow![0]!)).toBe("open:s:n-renew");
  });
});

describe("the owner's map of a public debate", () => {
  it("gives a path its page added the word its dig gave back, never \"Didn't hold\" beside it, and the page's narrower point under it", () => {
    const changes = OwnerPublicChangesSchema.parse({ public_ref: PUBLIC_REF_HOMEWORK, added_paths: [{ position_ref: "added:w", line: "A path: did not hold.",
      summary: "In short.", fate: "FELL", added_on: "2026-12-02", added_by: null, result: "SETTLED", basis: "SOURCES", settled: "It fell." }],
    open_now: [{ kind: "STILL_OPEN", text: "Whether small schools differ.", would_settle: "A study of small schools.", under: "added:w" },
      { kind: "STILL_OPEN", text: "A point under the debate's own path.", would_settle: "Its page's text.", under: "n-hybrid" }] });
    const map = buildV4Map({ runId: "run-1", answer: STORY_FIXTURE_ANSWER, story: storyFixture("READY"), publicChanges: changes });
    const added = map.paths.find((one) => one.id === "added:w")!;
    expect(added.trust).toBeNull();
    expect(added.result).toMatchObject({ result: "SETTLED", settled: "It fell." });
    expect(added.open.map((question) => question.id)).toEqual(["s:added:w"]);
    // The owner's own path shows the owner's own text: the page's point under it stays on the page.
    expect(map.paths.find((one) => one.id === "n-hybrid")!.open.some((question) => question.stillOpen !== undefined)).toBe(false);
  });
});

describe("the public page's map", () => {
  it("says the result word in place of the fate word, with the narrower point under its path", () => {
    const { map } = publicMapOf(page(PUBLIC_REF_FOUR_DAY));
    const b1 = map.paths.find((one) => one.id === "b1")!;
    expect(b1.result).toMatchObject({ result: "NARROWED", basis: "REASONING" });
    expect(pathSureOf(b1, undefined)).toEqual({ kind: "result", result: b1.result });
    expect(b1.open[0]).toMatchObject({ id: "s:b1", stillOpen: { wouldSettle: "Trial results from small teams that cover each other's days." } });
    expect(map.openNow).toHaveLength(2);
    expect(openNowSelection(map, [], map.openNow![0]!)).toBe("open:s:b1");
    expect(openNowSelection(map, [], map.openNow![1]!)).toBe("open:w");
  });

  it("drops a card a dig took by the read's dug_cards, as the owner's map does, and gives the added path its word", () => {
    const homework = page(PUBLIC_REF_HOMEWORK);
    const { map } = publicMapOf(homework);
    expect(map.open.map((question) => question.id)).toEqual(["o:0"]);
    expect(map.paths.find((one) => one.id === "added:w")!.result).toMatchObject({ result: "SETTLED", basis: "SOURCES" });
    // The one rule: a card in dug_cards leaves, with no added path standing for it on this page.
    const { contributions: _gone, ...bare } = homework;
    expect(publicMapOf({ ...bare, dug_cards: [{ place: "o:0", result: "UNMOVED" }] }).map.open.map((question) => question.id)).toEqual(["w"]);
  });

  it("with no result in its read, reads as before: the fate word stays, and nothing new is placed", () => {
    const old = stripPublicResults(page(PUBLIC_REF_FOUR_DAY));
    const { map } = publicMapOf(old);
    const b1 = map.paths.find((one) => one.id === "b1")!;
    expect(b1.result).toBeUndefined();
    expect(pathSureOf(b1, publicMapOf(old).views.get("b1"))).toEqual({ kind: "fate", fate: "HELD_UP" });
    expect(map.paths.flatMap((one) => one.open).some((question) => question.stillOpen !== undefined)).toBe(false);
    expect(Object.keys(map)).not.toContain("openNow");
  });
});

/** An answer as served before dig results were kept: no result members on any rewrite, no open_now, no dug_cards. */
function stripResults(answer: Answer): Answer {
  const { open_now: _now, dug_cards: _dug, ...rest } = answer;
  const paths = (rest.path_rewrites?.paths ?? []).map((one) => ({ ...one, history: one.history.map(withoutResult) }));
  return AnswerSchema.parse({ ...rest, ...(rest.path_rewrites === undefined ? {} : { path_rewrites: { ...rest.path_rewrites, paths } }) });
}
function withoutResult<T extends object>(one: T): T {
  const { result: _r, basis: _b, settled: _s, still_open: _o, ...rest } = one as Record<string, unknown>;
  return rest as T;
}
/** A public page as read before dig results were kept. */
function stripPublicResults(debate: PublicDebate): PublicDebate {
  const { open_now: _now, dug_cards: _dug, ...rest } = debate;
  return PublicDebateSchema.parse({ ...rest, ...(rest.contributions === undefined ? {} : { contributions: rest.contributions.map(withoutResult) }),
    ...(rest.main_answer_update === undefined ? {} : { main_answer_update: withoutMoved(rest.main_answer_update) }) });
}
function withoutMoved<T extends object>(one: T): T {
  const { moved: _m, ...rest } = one as Record<string, unknown>;
  return rest as T;
}
