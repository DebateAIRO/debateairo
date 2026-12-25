import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { PrivateCopyDebateSchema, PrivateCopyListSchema, PrivateCopyPageSchema, type PageEndGame } from "../../packages/contract/src/index.js";
import { PUBLIC_REF, PUBLIC_UPDATE_REF, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";
import {
  COPY_DIG_REFS, COPY_RUNS, createPrivateCopyMock, PRIVATE_COPY_LISTS, PRIVATE_COPY_SCENES, PRIVATE_COPY_STARTS, privateCopySamples
} from "../../tools/v4-mock-api/private-copy-seed.js";

/*
 * The stand-in's private copy of its first public page (tools/v4-mock-api/private-copy-seed.ts): every scene's bodies pass the contract, the
 * switch off answers every route as an unknown route, a kept-private Start is refused or lands on the copy where it was dug, Try again and
 * the Delete answer as the API's. server.ts listens when it is imported, so its wiring is read as source.
 */

const NOW = Date.parse("2026-12-13T10:00:00.000Z");
const page = seedPublicDebates().find((debate) => debate.public_ref === PUBLIC_REF)!;
const mockIn = (scene: (typeof PRIVATE_COPY_SCENES)[number]) => {
  const mock = createPrivateCopyMock({ runSeconds: 10, publicPage: () => page });
  mock.setScene(scene);
  return mock;
};
const yes = () => true;
const get = (mock: ReturnType<typeof mockIn>, ...rest: string[]) => mock.route("GET", ["private-copies", PUBLIC_REF, ...rest], null, yes, NOW);

describe("the private copy in the mock", () => {
  it("passes the contract in every scene and every answer", () => {
    const samples = privateCopySamples(page);
    for (const sample of samples) expect(sample.schema.safeParse(sample.body).success, sample.label).toBe(true);
    expect(samples.filter((sample) => sample.label.startsWith("POST /v1/asks")).length).toBe(PRIVATE_COPY_STARTS.length);
  });

  it("with the switch off, every route is an unknown route; Free is not offered and has no copy", () => {
    const off = mockIn("OFF");
    expect(off.route("GET", ["private-copy-offer"], null, yes)).toMatchObject({ status: 404, body: { error: "NOT_FOUND" } });
    expect(get(off)).toMatchObject({ status: 404 });
    expect(get(off, "debate")).toMatchObject({ status: 404 });
    const free = mockIn("FREE");
    expect(free.route("GET", ["private-copy-offer"], null, yes)).toMatchObject({ status: 200, body: { offered: false } });
    expect(get(free)).toMatchObject({ status: 404 });
    expect(mockIn("OFFERED").route("GET", ["private-copy-offer"], null, yes)).toMatchObject({ status: 200, body: { offered: true } });
  });

  it("seeds a dig under a private finding, its place named by the first dig's rewrite, and the copy's debate holds both", () => {
    const mock = mockIn("UNDER_FINDING");
    const read = PrivateCopyPageSchema.parse(get(mock)!.body);
    expect(read.digs.map((dig) => [dig.run_ref, dig.state, dig.position_ref, dig.under_ref, dig.dig_ref])).toEqual([
      [COPY_RUNS.first, "WRITTEN", "p-service", null, COPY_DIG_REFS.first],
      [COPY_RUNS.under, "WRITTEN", "p-night", COPY_DIG_REFS.first, COPY_DIG_REFS.under]
    ]);
    const debate = PrivateCopyDebateSchema.parse(get(mock, "debate")!.body);
    expect(debate.debate.contributions!.filter((one) => one.contributor === null).map((one) => one.update_ref)).toEqual([COPY_DIG_REFS.first, COPY_DIG_REFS.under]);
  });

  it("a copy with an answer of its own says where a dig on each open point of it starts; a dig from one lands on the path it adds, and one that is gone is refused (Task 31g)", () => {
    const mock = mockIn("OWN_ANSWER");
    const shown = () => PrivateCopyDebateSchema.parse(get(mock, "debate")!.body).debate;
    const [first, second] = (shown().end_game as PageEndGame).open;
    // Its version is the copy's own dig's, never the public page's.
    expect([first!.dig_place, second!.dig_place]).toEqual([`eg:${COPY_DIG_REFS.first}:0`, `eg:${COPY_DIG_REFS.first}:1`]);
    expect(first!.dig_lands_on).toMatch(/^added:op:[0-9a-f]{32}$/u);
    const kept = (place: string, more: object = {}) => ({ public_ref: PUBLIC_REF, places: [place], keep_private: true, ...more });
    expect(mock.briefOf({ public_ref: PUBLIC_REF, place: first!.dig_place, keep_private: true })).toBeNull();
    expect(mock.startOf({ publicParent: kept(first!.dig_place!) }, COPY_RUNS.third, NOW)).toMatchObject({ kind: "ACCEPTED", extra: { on_private_copy: { dig_count: 2 } } });
    expect(PrivateCopyPageSchema.parse(get(mock)!.body).digs.at(-1)).toMatchObject({ state: "RUNNING", position_ref: first!.dig_lands_on });
    const gone = { status: 400, body: { error: "DIG_OPEN_POINT_GONE", message: "DIG_OPEN_POINT_GONE" } };
    for (const place of ["eg:first:0", `eg:${COPY_DIG_REFS.first}:9`]) {
      expect(mock.briefOf({ public_ref: PUBLIC_REF, place, keep_private: true }), place).toEqual(gone);
      expect(mock.startOf({ publicParent: kept(place) }, COPY_RUNS.third, NOW), place).toEqual({ kind: "REFUSED", answer: gone });
    }
    // Any other scene's copy has no answer of its own, as before.
    expect(get(mockIn("ONE_DIG"), "debate")!.body).not.toHaveProperty("debate.end_game");
  });

  it("the stand-in server says those places only to a page that says it knows them, and never asks the public page's list about a dig kept private", () => {
    const source = readFileSync(resolve(import.meta.dirname, "../../tools/v4-mock-api/server.ts"), "utf8");
    expect(source).toContain("withoutPlaces(");
    expect(source).toContain('"keep_private" in briefed.data');
  });

  it("a dig under a public dig's path is named by that public dig's reference, as the API names it; under a private finding by its rewrite", () => {
    const seeded = PrivateCopyPageSchema.parse(get(mockIn("UNDER_PUBLIC"))!.body);
    expect(seeded.digs[1]).toEqual({ run_ref: COPY_RUNS.third, state: "NOT_WRITTEN", code: "HELD_COPY_DIG_GAVE_UP", can_retry: true, position_ref: "p-towns",
      under_ref: PUBLIC_UPDATE_REF });
    const mock = mockIn("ONE_DIG");
    mock.startOf({ publicParent: { public_ref: PUBLIC_REF, dig_ref: PUBLIC_UPDATE_REF, places: ["path:p-towns"], keep_private: true } }, COPY_RUNS.under, NOW);
    const started = PrivateCopyPageSchema.parse(mock.route("GET", ["private-copies", PUBLIC_REF], null, yes, NOW)!.body).digs.at(-1)!;
    expect([started.position_ref, started.under_ref]).toEqual(["p-towns", PUBLIC_UPDATE_REF]);
    expect(PrivateCopyPageSchema.parse(get(mockIn("UNDER_FINDING"))!.body).digs[1]!.under_ref).toBe(COPY_DIG_REFS.first);
  });

  it("closes the copy under review (409 on its debate) and shows no text once taken down, keeping the Delete's target", () => {
    const review = mockIn("UNDER_REVIEW");
    expect(get(review, "debate")).toMatchObject({ status: 409, body: { error: "PRIVATE_COPY_UNDER_REVIEW" } });
    // A Delete sent during the review deletes nothing: WAIT_REVIEW, as the server answers.
    expect(review.route("DELETE", ["private-copies", PUBLIC_REF], { step_up_grant: "g" }, yes, NOW)).toMatchObject({ status: 409, body: { state: "WAIT_REVIEW" } });
    expect(get(review)).toMatchObject({ status: 200 });
    const down = PrivateCopyPageSchema.parse(get(mockIn("TAKEN_DOWN"))!.body);
    expect([down.page_state, down.copy, down.delete_target]).toEqual(["TAKEN_DOWN", null, COPY_RUNS.first]);
    expect(down.digs[0]!.position_ref).toBeUndefined();
    expect(get(mockIn("TAKEN_DOWN"), "debate")).toMatchObject({ status: 404 });
  });

  it("a kept-private Start: refused by the scene first, then by the switch; accepted, it runs where it was dug, then is written", () => {
    const ask = { publicParent: { public_ref: PUBLIC_REF, places: ["path:p-targeted"], keep_private: true, picks: [{ text: "Students first." }] } };
    expect(mockIn("FREE").startOf(ask, COPY_RUNS.third)).toMatchObject({ kind: "REFUSED", answer: { status: 403, body: { error: "KEEP_PRIVATE_NEEDS_PAID_PLAN" } } });
    expect(mockIn("OFF").startOf(ask, COPY_RUNS.third)).toMatchObject({ kind: "REFUSED", answer: { status: 409, body: { error: "KEEP_PRIVATE_NOT_OFFERED" } } });
    expect(mockIn("UNDER_REVIEW").startOf(ask, COPY_RUNS.third)).toMatchObject({ kind: "REFUSED", answer: { body: { error: "KEEP_PRIVATE_DEBATE_HIDDEN" } } });
    const refusing = mockIn("OFFERED");
    refusing.setStart("UNAVAILABLE");
    expect(refusing.startOf(ask, COPY_RUNS.third)).toMatchObject({ kind: "REFUSED", answer: { status: 503, body: { error: "PRIVATE_COPY_UNAVAILABLE" } } });
    // A public dig is not the copy's: the mock leaves it to the public flow.
    expect(mockIn("OFFERED").startOf({ publicParent: { public_ref: PUBLIC_REF, places: ["path:p-targeted"] } }, COPY_RUNS.third)).toBeNull();
    const mock = mockIn("OFFERED");
    const started = mock.startOf(ask, COPY_RUNS.third, NOW);
    expect(started).toMatchObject({ kind: "ACCEPTED", extra: { on_private_copy: { private_copy: true, public_ref: PUBLIC_REF } } });
    const running = PrivateCopyPageSchema.parse(mock.route("GET", ["private-copies", PUBLIC_REF], null, yes, NOW + 1_000)!.body);
    expect(running.digs).toEqual([{ run_ref: COPY_RUNS.third, state: "RUNNING", can_retry: false, position_ref: "p-targeted", under_ref: null }]);
    const after = PrivateCopyPageSchema.parse(mock.route("GET", ["private-copies", PUBLIC_REF], null, yes, NOW + 11_000)!.body);
    expect(after.digs[0]!.state).toBe("WRITTEN");
    const debate = PrivateCopyDebateSchema.parse(mock.route("GET", ["private-copies", PUBLIC_REF, "debate"], null, yes, NOW + 11_000)!.body);
    expect(debate.debate.contributions!.at(-1)).toMatchObject({ position_ref: "p-targeted", update_ref: after.digs[0]!.dig_ref, contributor: null });
  });

  it("a Start under a place a copy dig found is the copy's, placed under that dig's rewrite", () => {
    const mock = mockIn("ONE_DIG");
    expect(mock.startOf({ parentRunId: COPY_RUNS.first, parentPlaces: ["path:p-night"] }, COPY_RUNS.under, NOW)).toMatchObject({ kind: "ACCEPTED" });
    const read = PrivateCopyPageSchema.parse(mock.route("GET", ["private-copies", PUBLIC_REF], null, yes, NOW)!.body);
    expect(read.digs.at(-1)).toMatchObject({ run_ref: COPY_RUNS.under, state: "RUNNING", position_ref: "p-night", under_ref: COPY_DIG_REFS.first });
    expect(mock.startOf({ parentRunId: "f6100000-0000-4000-8000-0000000000ff", parentPlaces: ["path:x"] }, COPY_RUNS.stray)).toBeNull();
  });

  it("Try again re-opens a dig that can be tried again, and answers why not otherwise", () => {
    const mock = mockIn("NOT_FINISHED");
    const retry = (at: number) => mock.route("POST", ["private-copies", PUBLIC_REF, "digs", COPY_RUNS.third, "retry"], null, yes, at);
    expect(retry(NOW)).toMatchObject({ status: 202, body: { state: "REOPENED" } });
    expect(PrivateCopyPageSchema.parse(mock.route("GET", ["private-copies", PUBLIC_REF], null, yes, NOW + 1_000)!.body).digs[1]!.state).toBe("RUNNING");
    expect(retry(NOW + 1_000)).toMatchObject({ status: 409, body: { state: "NOT_ENDED" } });
    expect(mockIn("CANNOT_RETRY").route("POST", ["private-copies", PUBLIC_REF, "digs", COPY_RUNS.third, "retry"], null, yes, NOW))
      .toMatchObject({ status: 409, body: { state: "NOT_REOPENABLE" } });
  });

  it("the Delete takes a grant for the copy's target, waits while a dig runs, and leaves no copy", () => {
    expect(mockIn("DELETE_WAITS").route("DELETE", ["private-copies", PUBLIC_REF], { step_up_grant: "g" }, yes, NOW))
      .toMatchObject({ status: 409, body: { state: "WAIT_RUNNING" } });
    expect(mockIn("RUNNING").route("DELETE", ["private-copies", PUBLIC_REF], { step_up_grant: "g" }, yes, NOW)).toMatchObject({ body: { state: "WAIT_RUNNING" } });
    const mock = mockIn("STRAY");
    const targets: string[] = [];
    expect(mock.route("DELETE", ["private-copies", PUBLIC_REF], { step_up_grant: "g" }, (_token, target) => { targets.push(target); return false; }, NOW))
      .toMatchObject({ status: 409, body: { state: "NOT_CONFIRMED" } });
    expect(targets).toEqual([COPY_RUNS.first]);
    expect(mock.route("DELETE", ["private-copies", PUBLIC_REF], { step_up_grant: "g" }, yes, NOW)).toMatchObject({ status: 200, body: { state: "DELETED", dig_count: 2 } });
    expect(get(mock)).toMatchObject({ status: 404 });
  });

  it("lists the person's copies for My questions in each list scene, 404 with the switch off, 503 when the read fails", () => {
    const mock = mockIn("ONE_DIG");
    const listed = (scene: (typeof PRIVATE_COPY_LISTS)[number]) => { mock.setList(scene); return mock.route("GET", ["private-copies"], null, yes, NOW)!; };
    expect(PrivateCopyListSchema.parse(listed("AUTO").body).copies).toMatchObject([{ public_ref: PUBLIC_REF, copy: "LIVE", page_state: "OPEN",
      question: "Should cities make public transport free?" }]);
    expect(PrivateCopyListSchema.parse(listed("NONE").body)).toEqual({ copies: [], more: false });
    expect(PrivateCopyListSchema.parse(listed("TWO").body).copies).toHaveLength(2);
    expect(PrivateCopyListSchema.parse(listed("RUNNING").body).copies[0]!.running).toBe(true);
    const review = PrivateCopyListSchema.parse(listed("UNDER_REVIEW").body).copies[0]!;
    expect([review.page_state, review.question]).toEqual(["UNDER_REVIEW", undefined]);
    expect(PrivateCopyListSchema.parse(listed("GONE").body).copies[0]).toMatchObject({ copy: "GONE", stray_count: 1 });
    expect(PrivateCopyListSchema.parse(listed("MORE").body).more).toBe(true);
    expect(listed("FAILED")).toMatchObject({ status: 503, body: { error: "PRIVATE_COPY_UNAVAILABLE" } });
    expect(mockIn("OFF").route("GET", ["private-copies"], null, yes)).toMatchObject({ status: 404 });
  });

  it("the author's own map with the box: a dig on the author's copy at the place the map named", () => {
    const mock = mockIn("OFFERED");
    expect(mock.startOf({ authorKeepsPrivate: true, parentRunId: "f3100000-0000-4000-8000-000000000001", parentPlaces: ["path:p-service"] }, COPY_RUNS.third, NOW))
      .toMatchObject({ kind: "ACCEPTED", extra: { on_private_copy: { private_copy: true, public_ref: PUBLIC_REF } } });
    const read = PrivateCopyPageSchema.parse(mock.route("GET", ["private-copies", PUBLIC_REF], null, yes, NOW)!.body);
    expect(read.digs[0]).toMatchObject({ run_ref: COPY_RUNS.third, state: "RUNNING", position_ref: "p-service", under_ref: null });
    const server = readFileSync(resolve(import.meta.dirname, "../../tools/v4-mock-api/server.ts"), "utf8");
    expect(server).toContain("if (authorKeepsPrivate && (publicParent !== undefined || !ownRunIsPublic(parent!.parent_run_id))) {");
  });

  it("the ends the public debate caused, and a Try again that could not get ready (503), each in its own scene", () => {
    for (const scene of ["PAGE_REVIEWED", "PAGE_CLOSED"] as const) {
      const third = PrivateCopyPageSchema.parse(get(mockIn(scene))!.body).digs.find((dig) => dig.run_ref === COPY_RUNS.third)!;
      expect([third.state, third.code, third.can_retry]).toEqual(["NOT_WRITTEN", `HELD_COPY_${scene}`, true]);
    }
    const mock = mockIn("RETRY_UNAVAILABLE");
    const retry = () => mock.route("POST", ["private-copies", PUBLIC_REF, "digs", COPY_RUNS.third, "retry"], null, yes, NOW);
    expect(retry()).toMatchObject({ status: 503, body: { error: "PRIVATE_COPY_UNAVAILABLE" } });
    // Nothing re-opened: a second press gets the same answer, and the dig can still be tried again.
    expect(retry()).toMatchObject({ status: 503 });
    expect(PrivateCopyPageSchema.parse(get(mock)!.body).digs.find((dig) => dig.run_ref === COPY_RUNS.third)!.can_retry).toBe(true);
  });

  it("names the copy's digs in the runs list (private_copy_of) while copies are offered: the seeded ones but the stray, and every dig a Start made", () => {
    const off = mockIn("OFF");
    expect(off.copyOfRun(COPY_RUNS.first)).toBeNull();
    const mock = mockIn("ONE_DIG");
    expect([COPY_RUNS.first, COPY_RUNS.under, COPY_RUNS.third].map((run) => mock.copyOfRun(run))).toEqual([PUBLIC_REF, PUBLIC_REF, PUBLIC_REF]);
    expect(mock.copyOfRun(COPY_RUNS.stray)).toBeNull();
    const made = "f6100000-0000-4000-8000-0000000000aa";
    mock.startOf({ publicParent: { public_ref: PUBLIC_REF, places: ["path:p-service"], keep_private: true } }, made, NOW);
    expect(mock.copyOfRun(made)).toBe(PUBLIC_REF);
    expect(mock.copyOfRun("f6100000-0000-4000-8000-0000000000bb")).toBeNull();
    const server = readFileSync(resolve(import.meta.dirname, "../../tools/v4-mock-api/server.ts"), "utf8");
    expect(server.match(/\.\.\.copyDigPart\(run\.runRef\)/gu)).toHaveLength(2);
  });

  it("has a scene for each thing a team review did: changed, hidden, both, closed with its day, and a Try again on a hidden dig", () => {
    const facts = (scene: (typeof PRIVATE_COPY_SCENES)[number]) => {
      const read = PrivateCopyPageSchema.parse(get(mockIn(scene))!.body);
      return [read.changed_by_review, read.hidden_by_review, read.delete_on];
    };
    expect(facts("REVIEW_CHANGED")).toEqual([true, undefined, undefined]);
    expect(facts("REVIEW_HIDDEN")).toEqual([undefined, 2, undefined]);
    expect(facts("REVIEW_BOTH")).toEqual([true, 2, undefined]);
    expect(facts("CLOSED_DATED")).toEqual([undefined, undefined, "2027-01-31"]);
    expect(facts("ONE_DIG")).toEqual([undefined, undefined, undefined]);
    const mock = mockIn("RETRY_HIDDEN");
    expect(mock.route("POST", ["private-copies", PUBLIC_REF, "digs", COPY_RUNS.third, "retry"], null, yes, NOW))
      .toMatchObject({ status: 409, body: { state: "HIDDEN_BY_REVIEW" } });
    const after = PrivateCopyPageSchema.parse(get(mock)!.body);
    expect([after.digs.some((dig) => dig.run_ref === COPY_RUNS.third), after.hidden_by_review]).toEqual([false, 1]);
    const listed = createPrivateCopyMock({ runSeconds: 10, publicPage: () => page });
    listed.setScene("ONE_DIG");
    listed.setList("CLOSED_AND_CHANGED");
    const cards = PrivateCopyListSchema.parse(listed.route("GET", ["private-copies"], null, yes, NOW)!.body).copies;
    expect(cards.map((card) => [card.page_state, card.delete_on, card.changed_by_review])).toEqual([["TAKEN_DOWN", "2027-01-31", undefined], ["OPEN", undefined, true]]);
  });

  it("a dig's brief inside the copy: refused as Start would refuse that dig, else written; with the switch off as before", () => {
    const keep = { public_ref: PUBLIC_REF, place: "path:p-fares", keep_private: true, reads_words_ref: true };
    const byRun = { parent_run_id: COPY_RUNS.first, place: "path:p-night" };
    // Off: the site offers no copies, so the copy's request is malformed as it always was; a run's own brief is asked of as before.
    const off = mockIn("OFF");
    expect(off.briefOf(keep)).toEqual({ status: 400, body: { error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" } });
    expect(off.briefOf(byRun)).toBeNull();
    // A brief that is no copy's is not the copy's to answer.
    const copy = mockIn("ONE_DIG");
    expect(copy.briefOf({ public_ref: PUBLIC_REF, place: "path:p-fares" })).toBeNull();
    expect(copy.briefOf({ parent_run_id: "f6100000-0000-4000-8000-0000000000ff", place: "w" })).toBeNull();
    // Written: the made-up brief, by the copy's place or by a copy dig's own debate (in upper case too).
    expect(copy.briefOf(keep)).toBeNull();
    expect(copy.briefOf({ ...byRun, parent_run_id: COPY_RUNS.first.toUpperCase() })).toBeNull();
    // Refused by the scene first, then by what Start is set to answer, with Start's own codes; another page's copy is not found.
    expect(mockIn("FREE").briefOf(keep)).toMatchObject({ status: 403, body: { error: "KEEP_PRIVATE_NEEDS_PAID_PLAN" } });
    expect(mockIn("UNDER_REVIEW").briefOf(keep)).toMatchObject({ status: 409, body: { error: "KEEP_PRIVATE_DEBATE_HIDDEN" } });
    expect(mockIn("TAKEN_DOWN").briefOf(keep)).toMatchObject({ status: 404 });
    expect(copy.briefOf({ ...keep, public_ref: "f1000000-0000-4000-8000-0000000000ff" })).toMatchObject({ status: 404 });
    for (const [start, status, code] of [["PLACE_NEWER", 409, "KEEP_PRIVATE_PLACE_NEWER"], ["DEBATE_HIDDEN", 409, "KEEP_PRIVATE_DEBATE_HIDDEN"],
      ["TOO_DEEP", 409, "KEEP_PRIVATE_TOO_DEEP"], ["NEEDS_PAID_PLAN", 403, "KEEP_PRIVATE_NEEDS_PAID_PLAN"], ["UNAVAILABLE", 503, "PRIVATE_COPY_UNAVAILABLE"],
      ["NOT_OFFERED", 400, "MALFORMED_REQUEST"]] as const) {
      const refusing = mockIn("ONE_DIG");
      refusing.setStart(start);
      expect(refusing.briefOf(keep), start).toMatchObject({ status, body: { error: code } });
    }
    const joined = mockIn("ONE_DIG");
    joined.setStart("NOT_JOINED");
    expect(joined.briefOf(keep)).toBeNull();
    const server = readFileSync(resolve(import.meta.dirname, "../../tools/v4-mock-api/server.ts"), "utf8");
    expect(server).toContain("privateCopyMock.briefOf(body)");
  });

  it("is wired into the server, its switches checked at the start and named in the README", () => {
    const server = readFileSync(resolve(import.meta.dirname, "../../tools/v4-mock-api/server.ts"), "utf8");
    expect(server).toContain("for (const sample of privateCopySamples(publicDebates.get(PUBLIC_REF))) check(sample.label, sample.schema, sample.body);");
    expect(server).toContain("privateCopyMock.startOf(");
    expect(server).toContain("parts[2] === \"private-copies\"");
    const readme = readFileSync(resolve(import.meta.dirname, "../../tools/v4-mock-api/README.md"), "utf8");
    for (const word of ["privatecopy=", "privatecopystart=", "privatecopylist=", "private-copy-seed.ts", "PRIVATE_COPY_OFFERED=true"]) expect(readme).toContain(word);
  });
});
