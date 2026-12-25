// tests/unit/dig-admission-open-point.test.ts
// The end game, stage 2, Task 31a: a dig from an open point of the answer ("Dig into this"), on the person's own private debate. The page
// sends the point's place alone ("eg:<version>:<index>"); the server finds it in the answer in force, names the path it belongs to, keeps
// that path beside the place on the dig's link, and marks the run's ask with the version and the notebook entry, never with its words. A
// place of an older answer, or of a point no dig starts from, is refused in words of its own (DIG_OPEN_POINT_GONE), nothing charged. The
// answer read back says which lines changed only when the person's own dig wrote it. Made-up texts and ids; stand-ins only.
import { describe, expect, it, vi } from "vitest";
import { buildApi, type AskApplication } from "@debateai/api";
import {
  AnswerSchema, NotebookSchema, DIG_OPEN_POINT_GONE, DIG_PICKS_ONE_PATH, DigOpenPointGoneSchema, endGamePlaceOf, type Answer, type AskParent, type AskRequest,
  type EndGame, type EndGamePlace, type NotebookEntry, type PublicDebate
} from "@debateai/contract";
import { DIG_BRIEF_POINT_KINDS, framedDigBrief, type DigBriefMaterial } from "@debateai/judgement";
import { readPromptFrame } from "@debateai/providers";
import { END_GAME_ATTACKERS_START, debateShapePolicyStartValues, debateShapeStartStepStartValues, type DebateShapePolicy } from "@debateai/register";
import { admitDig, digSidesOf, joinAtStart, openPointAt, openPointOnPath, openPointPathDug, openPointSideOf, type DigJoinPort } from "../../apps/api/src/dig-admission.js";
import { briefSourceOfAnswer, digBriefMaterialOf } from "../../apps/api/src/dig-brief-material.js";
import { withMainAnswerCompanies } from "../../apps/api/src/one-company-tree.js";
import { readmittedAskContract, type ReadmissionPlan } from "../../apps/api/src/readmission.js";
import { digAskContractMember } from "../../apps/api/src/start-paths-at-ask.js";
import { finishEndGame } from "../../apps/runner/src/end-game-checks.js";
import { digEndGameOfAskContract, digOnPageOfAskContract } from "../../apps/runner/src/result-debate.js";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";
import { endGameAnswer, publicEndGame } from "../support/public-end-game-fixture.js";

const IDENTITY = testHttpIdentity("dig-admission-open-point");
const OWNER_REF = IDENTITY.authenticated.ownerRef;
const HEADERS = testSessionHeaders(IDENTITY, true);
const PARENT = "22222222-2222-4222-8222-222222222222";
const CHILD = "33333333-3333-4333-8333-333333333333";
const OLDER_UPDATE = "99999999-9999-4999-8999-999999999999";
const UPDATE = "88888888-8888-4888-8888-888888888888";
/** The word of L47, as the owner approved it (24 December). */
const L47 = "a point the answer left open";

const OPEN: EndGame["open"] = [
  { text: "Butter: 180 g (200 g) — One path found it richer.", mark: "STILL_OPEN", would_change: null, dig: { ref: "N5", path_id: "b1" } },
  { text: "The two paths disagree on the rise: 12 or 18 hours.", mark: "STILL_OPEN", would_change: null, dig: { ref: "N9", path_id: null } },
  { text: "Candied peel goes in last.", mark: "SETTLED_LEFT_OUT", would_change: null },
  { text: "Whether 26 °C is warm enough.", mark: "NOT_CHECKED", would_change: null, dig: { ref: "N7", path_id: "b2" } },
  { text: "Whether the butter goes in cold.", mark: "STILL_OPEN", would_change: null, dig: { ref: "N12", path_id: "b1" } },
  { text: "Which oven is meant.", mark: "FOUND_LEFT_OUT", would_change: null, dig: { ref: null, path_id: null } }
];
const PARTS: EndGame["parts"] = [{ heading: "First dough", lines: [
  { text: "Strong flour: 250 g", state: "SETTLED", other: null, why: null, unargued_amount: false },
  { text: "Butter: 180 g", state: "STILL_OPEN", other: "200 g", why: "One path found it richer.", unargued_amount: false }] }];
const GAME = publicEndGame({ open: OPEN, parts: PARTS });
/** The person's own debate whose answer in force is `game`, of the version `version`. */
const answerWith = (game: EndGame = GAME, version = "first", over: Partial<Answer> = {}): Answer =>
  AnswerSchema.parse({ ...endGameAnswer({ runId: PARENT, text: game, inForce: game }), end_game_version: version, ...over });

const asking = (place: string, over: Partial<AskParent> = {}): AskParent => ({ parent_run_id: PARENT, places: [place], mode: "quick", ...over });
const PICK = Object.freeze({ kind: "OWN_VIEW" as const, suggestion_id: null, place: "path:b1", text: "My oven runs hot." });

describe("the one resolver of an open point, and the dig's admission", () => {
  const ports = { readDigLevel: async () => 0,
    readOpenPoint: async (_owner: string, _run: string, place: EndGamePlace) => openPointAt(GAME, "first", place) };
  const admit = (parent: AskParent, over: Partial<Parameters<typeof admitDig>[1]> = {}) => admitDig({ ownerRef: OWNER_REF, parent, free: false }, { ...ports, ...over });
  const GONE = { kind: "MALFORMED", reason: "OPEN_POINT_GONE" };

  it("finds the point by its version and its place in that version's list; nothing else is one", () => {
    expect(openPointAt(GAME, "first", { version: "first", index: 0 })).toEqual({ version: "first", ref: "N5", pathId: "b1", text: OPEN[0]!.text });
    expect(openPointAt(GAME, "first", { version: "first", index: 5 })).toEqual({ version: "first", ref: null, pathId: null, text: OPEN[5]!.text });
    expect(openPointAt(GAME, UPDATE, { version: "first", index: 0 })).toBeNull();
    expect(openPointAt(GAME, "first", { version: "first", index: 2 })).toBeNull();
    expect(openPointAt(GAME, "first", { version: "first", index: 6 })).toBeNull();
    expect(endGamePlaceOf({ version: "first", index: 0 })).toBe("eg:first:0");
  });

  it("a point of a path anchors on that path (a misplaced one on the path it belongs to); one of no path, under the main question", async () => {
    expect(await admit(asking("eg:first:0"))).toMatchObject({ kind: "ADMIT", parentLevel: 0, positionRef: "b1", openPoint: { version: "first", ref: "N5" } });
    expect(await admit(asking("eg:first:3"))).toMatchObject({ kind: "ADMIT", positionRef: "b2" });
    expect(await admit(asking("eg:first:1"))).toMatchObject({ kind: "ADMIT", positionRef: null, openPoint: { ref: "N9", pathId: null } });
  });

  it("no such item, an older answer's place, a point no dig starts from, a place no page makes, and an API that reads no answers: gone", async () => {
    for (const place of ["eg:first:99", `eg:${OLDER_UPDATE}:0`, "eg:first:2", "eg:first:01", "eg:", "eg:later:0"]) {
      expect(await admit(asking(place)), place).toEqual(GONE);
    }
    expect(await admitDig({ ownerRef: OWNER_REF, parent: asking("eg:first:0"), free: false }, { readDigLevel: async () => 0 })).toEqual(GONE);
  });

  // Stage 2, Task 34: the places the finished answer itself writes, asked for by hand.
  it("from an answer as code finishes it: an entry's own place and path, a finding's path alone, nothing for a path a dig added, and what the debate settled is gone; another person's debate is not found", async () => {
    const book = (ref: string, over: Partial<NotebookEntry>): NotebookEntry => ({ ref, kind: "ATTACK", status: "NOT_ARGUED", path_id: "b1", path: "The dough", text: `Point ${ref}`, attack: "UNANSWERED", page: null, reason: null, node_ids: [], ...over });
    const notebook = NotebookSchema.parse({ v: 1, rests_on: [], written: null, entries: [book("N1", { leftover: "UNTAKEN_FIX" }), book("N2", { leftover: "MISPLACED", belongs_to: "b2", reason: "It is the other's." }),
      book("N3", { kind: "PATH_FAILED", attack: null, path_id: "more-kp07", leftover: "MISSING_PART" }), book("N4", { kind: "SETTLED", status: "SETTLED", attack: null })] });
    const { endGame } = finishEndGame({ draft: { title: "A loaf", parts: [{ heading: null, lines: [{ text: "Bake it.", state: "NOT_ARGUED", other: null, why: null, rests_on: ["N1"] }] }], choices: [], entries: [], would_change: [], would_change_refused: [],
      why_this_version: "It holds.", stands_against: "", what_next: "Bake it.", checking_changed: null }, notebook, standing: [{ line: "L1", entry: null, text: "It may burn." }], askedFor: "A loaf", harm: false, buildsOn: null, textsOfRef: new Map(), alwaysArgued: [] });
    const readOpenPoint = async (_owner: string, _run: string, place: EndGamePlace) => openPointAt(endGame, "first", place);
    const admitted = await Promise.all(endGame.open.map(async (_item, at) => admit(asking(`eg:first:${String(at)}`), { readOpenPoint })));
    expect(admitted.map((one) => (one.kind === "ADMIT" ? [one.positionRef, one.openPoint?.ref] : one))).toEqual([["b1", "N1"], ["b1", "N1"], ["b2", "N2"], [null, "N3"], GONE]);
    for (const [at] of endGame.open.entries()) expect(await admit(asking(`eg:first:${String(at)}`), { readOpenPoint, readDigLevel: async () => null })).toEqual({ kind: "NOT_FOUND" });
    // On a debate of theirs that is public, a point the page does not show is theirs alone.
    expect(digSidesOf(endGame, publicEndGame({ open: [{ text: "Point N1", mark: "NOT_CHECKED", would_change: null }] }), false).open.map((item) => item.dig?.only_you ?? null)).toEqual([true, null, true, true, null]);
  });

  it("such a place comes alone: with picks, with a second place, or as a pick's own place it is malformed as picks of two paths are", async () => {
    const malformed = { kind: "MALFORMED", reason: "PICKS_NOT_ON_ONE_PATH" };
    for (const parent of [asking("eg:first:0", { picks: [PICK] }), asking("", { places: ["eg:first:0", "path:b1"] }),
      asking("", { places: ["path:b1", "eg:first:0"] }), asking("", { places: [], picks: [{ ...PICK, place: "eg:first:0" }] })]) {
      expect(await admit(parent), JSON.stringify(parent.places)).toEqual(malformed);
    }
  });

  it("every other place is admitted as before, and no answer is read for it; the parent's owner is asked first", async () => {
    const readOpenPoint = vi.fn(ports.readOpenPoint);
    for (const [place, positionRef] of [["w", null], ["o:0", null], ["path:b1", "b1"], ["open:b1", "b1"], ["more-kp07", null]] as const) {
      expect(await admit(asking(place), { readOpenPoint }), place).toEqual({ kind: "ADMIT", parentLevel: 0, positionRef });
    }
    expect(await admit(asking("eg:first:0"), { readOpenPoint, readDigLevel: async () => null })).toEqual({ kind: "NOT_FOUND" });
    expect(readOpenPoint).not.toHaveBeenCalled();
  });

  it("the narrower point a dig left open on a path is the answer's own item when that very text stands there on that path", () => {
    const openNow = (under: string, text: string): Pick<Answer, "end_game" | "end_game_version" | "open_now"> => ({ end_game: GAME, end_game_version: UPDATE,
      open_now: [{ kind: "STILL_OPEN", text, would_settle: "A test bake.", under, place: `open:${under}` }] });
    expect(openPointOnPath(openNow("b1", OPEN[4]!.text), "b1")).toEqual({ version: UPDATE, ref: "N12", pathId: "b1", text: OPEN[4]!.text });
    // Another path's item, another text, a path with no such point, and an answer that is not such a thing: none.
    expect(openPointOnPath(openNow("b2", OPEN[4]!.text), "b2")).toBeNull();
    expect(openPointOnPath(openNow("b1", "Whether the butter goes in."), "b1")).toBeNull();
    expect(openPointOnPath(openNow("b2", OPEN[4]!.text), "b1")).toBeNull();
    expect(openPointOnPath({ open_now: openNow("b1", OPEN[4]!.text).open_now }, "b1")).toBeNull();
  });
});

describe("the side of a point on the person's own published debate", () => {
  const [SHOWN, CONFLICT] = [OPEN[0]!.text, OPEN[1]!.text];
  const shown = publicEndGame({ open: OPEN.slice(0, 3).map(({ dig: _dig, ...item }) => item) });
  const corrected = { harm: false, corrected: { answer: [SHOWN], details: [CONFLICT] } };
  const sides = (...given: Parameters<typeof digSidesOf>) => digSidesOf(...given).open.map((item) => (item.dig === undefined ? null : item.dig.only_you === true ? "ONLY_YOU" : "PUBLIC"));

  it("the page's own list decides it, by the words; a point the debate settled there counts for nothing, and a page without such a list shows none", () => {
    expect(sides(GAME, shown, false)).toEqual(["PUBLIC", "PUBLIC", null, "ONLY_YOU", "ONLY_YOU", "ONLY_YOU"]);
    const settledThere = publicEndGame({ open: [{ text: SHOWN, mark: "SETTLED_LEFT_OUT", would_change: null }] });
    for (const page of [corrected, null, settledThere]) expect(sides(GAME, page, false)).toEqual(["ONLY_YOU", "ONLY_YOU", null, "ONLY_YOU", "ONLY_YOU", "ONLY_YOU"]);
    expect(sides(GAME, shown, true)).toEqual(["ONLY_YOU", "ONLY_YOU", null, "ONLY_YOU", "ONLY_YOU", "ONLY_YOU"]);
    expect(sides(GAME, shown, "UNREAD")).toEqual([null, null, null, null, null, null]);
    // Only the points change, and a point keeps its entry and its path.
    expect({ ...digSidesOf(GAME, shown, true), open: OPEN }).toEqual(GAME);
    expect(digSidesOf(GAME, shown, true).open[3]!.dig).toEqual({ ref: "N7", path_id: "b2", only_you: true });
  });

  it("one place at the ask and at the brief: the same side, or gone", () => {
    const page = { end_game: shown } as PublicDebate;
    const side = (index: number, over: Partial<{ own: EndGame | null; version: string; page: PublicDebate | "UNREAD"; holds: boolean | "UNREAD" }> = {}) =>
      openPointSideOf(over.own === undefined ? GAME : over.own, over.version ?? "first", over.page ?? page, { version: "first", index }, over.holds ?? false);
    expect([0, 1, 2, 3, 4, 99].map((index) => side(index))).toEqual(["PUBLIC", "PUBLIC", "GONE", "ONLY_YOU", "ONLY_YOU", "GONE"]);
    expect([side(0, { holds: true }), side(0, { holds: true, page: "UNREAD" }), side(3, { holds: true })]).toEqual(["ONLY_YOU", "ONLY_YOU", "ONLY_YOU"]);
    expect([side(0, { holds: "UNREAD" }), side(0, { page: "UNREAD" }), side(0, { own: null }), side(0, { version: UPDATE })]).toEqual(["UNREAD", "UNREAD", "GONE", "GONE"]);
    // The page is not there to be read, now or later: told apart from a fault that passes; a point that is gone, and a page of their own, need no page.
    expect([openPointSideOf(GAME, "first", null, { version: "first", index: 0 }, false), openPointSideOf(GAME, "first", null, { version: "first", index: 99 }, false),
      openPointSideOf(GAME, "first", null, { version: "first", index: 0 }, true)]).toEqual(["NO_PAGE", "GONE", "ONLY_YOU"]);
    expect([side(0, { page: { end_game: corrected } as PublicDebate }), side(0, { page: {} as PublicDebate })]).toEqual(["ONLY_YOU", "ONLY_YOU"]);
  });
});

describe("a dig from the narrower point an earlier dig left open is that point's only when nothing was typed (31a's review, M2)", () => {
  it("a view of the person's own at that place is a question of its own: no point of the answer stands behind it", () => {
    const dug = (picks: NonNullable<AskParent["picks"]>) => openPointPathDug(asking("open:b1", picks.length === 0 ? {} : { picks }));
    expect(dug([])).toBe("b1");
    expect(dug([{ kind: "HELPS_MAIN_QUESTION", suggestion_id: "open:b1", place: "open:b1", text: "Whether the butter goes in cold." }])).toBe("b1");
    expect(dug([{ ...PICK, place: "open:b1" }])).toBeNull();
    expect(dug([{ kind: "HELPS_MAIN_QUESTION", suggestion_id: "open:b1", place: "open:b1", text: "Whether the butter goes in cold." }, { ...PICK, place: "open:b1" }])).toBeNull();
  });
});

describe("the dig's link: the place as sent, and its path beside it", () => {
  const placesOf = async (parent: AskParent, anchor?: string | null): Promise<readonly string[]> => {
    const joins: Parameters<DigJoinPort["join"]>[0][] = [];
    await joinAtStart({ ownerRef: OWNER_REF, parent, childRunId: CHILD, ...(anchor === undefined ? {} : { anchor }) }, {
      join: async (input) => { joins.push(input); return { outcome: "JOINED", investigationId: "inv-1", digLevel: 1 }; }, reopen: async () => "REOPENED" });
    return joins[0]!.places;
  };
  it("an open point of a path: both, once; of no path: alone; every other place, and a caller that names no anchor: as before", async () => {
    expect(await placesOf(asking("eg:first:0"), "b1")).toEqual(["eg:first:0", "path:b1"]);
    expect(await placesOf(asking("eg:first:1"), null)).toEqual(["eg:first:1"]);
    expect(await placesOf(asking("eg:first:0"))).toEqual(["eg:first:0"]);
    expect(await placesOf(asking("p:n1"), "b1")).toEqual(["p:n1"]);
    expect(await placesOf(asking("open:b1"), "b1")).toEqual(["open:b1"]);
  });
});

/** The asks route over one answer in force, which the server reads itself; `tails`: what each submit was handed after the ask. */
function apiOver(answer: Answer | null | "FAILS", options: Readonly<{ rootHas?: boolean; brief?: DigBriefMaterial[] }> = {}) {
  const submitted: AskRequest[] = [];
  const tails: unknown[][] = [];
  const checked: string[] = [];
  const joins: Parameters<DigJoinPort["join"]>[0][] = [];
  const picks: unknown[] = [];
  const application = {
    submit: async (ask: AskRequest, ...rest: unknown[]) => { submitted.push(ask); tails.push(rest.slice(2)); return { run_ref: CHILD, status: "QUEUED" as const }; },
    readRunAnswer: async () => { if (answer === "FAILS") throw new Error("the store is away"); return answer; }, readRun: async () => { throw new Error("no run read here"); }
  } as unknown as AskApplication;
  const api = buildApi({
    application, sessions: { ...testSessionApplication([IDENTITY]), readSensitiveDataConsent: async () => "given" }, allowedOrigin: TEST_APP_ORIGIN,
    questionCheck: { check: async (question: string) => { checked.push(question); return { outcome: "PASS" as const }; } },
    digModel: { readDigLevel: async (ownerRef: string, runId: string) => (ownerRef === OWNER_REF && runId === PARENT ? 0 : null),
      readPause: async () => null, resume: async () => "NOT_OWNED" as const, readDigRootHasEndGame: async () => options.rootHas ?? true },
    investigations: { join: async (input: Parameters<DigJoinPort["join"]>[0]) => { joins.push(input);
      return { outcome: "JOINED" as const, investigationId: "inv-1", digLevel: 1 }; }, reopen: async () => "REOPENED" as const },
    digPicks: { record: async (input: unknown) => { picks.push(input); return "RECORDED" as const; } },
    ...(options.brief === undefined ? {} : { digBrief: { read: async (_owner: string, material: DigBriefMaterial) => { options.brief!.push(material); return { source: "NONE" as const }; } } })
  } as never);
  const ask = (parent: AskParent) => api.inject({ method: "POST", url: "/v1/asks", headers: HEADERS, payload: {
    question_line: "Which butter weight holds?", risk_tier: "casual", tier_source: "ASKER", tier_provenance_ref: "asker-declaration:test",
    composition_budget_tier: "low", plan_tier: "premium", depth_params: { depth: 1 }, decision_scope: "test-layer scope",
    as_of: "2026-12-24T00:00:00.000Z", steering_presets: [], steering_annotations: [], parent } });
  return { api, ask, submitted, tails, checked, joins, picks };
}
const ENDS: DebateShapePolicy = { ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues(), endGameAttackers: END_GAME_ATTACKERS_START };
type Admitted = Readonly<{ rootResult?: true; onPage?: true; openPoint?: Readonly<{ version: string; ref: string | null }> }>;
/** The stored ask's dig member, made as submit makes it from what the route handed it (submit itself: start-paths-submit.test.ts). */
const markOf = (asked: AskRequest, admitted: Admitted) => digAskContractMember(asked, { rootHasEndGame: admitted.rootResult === true, onPage: admitted.onPage === true,
  policy: ENDS, ...(admitted.openPoint === undefined ? {} : { openPoint: admitted.openPoint }) });

describe("the asks route", () => {
  it("a dig from an open point starts, marked for the version and the entry it came from, on its path, and works for its own debate", async () => {
    const run = apiOver(answerWith());
    const sent = await run.ask(asking("eg:first:0"));
    expect(sent.statusCode, sent.body).toBe(202);
    const admitted = run.tails[0]![1] as Admitted;
    expect(admitted).toEqual({ digLevel: 1, rootResult: true, openPoint: { version: "first", ref: "N5" } });
    const mark = markOf(run.submitted[0]!, admitted);
    expect(mark).toEqual({ dig_run: true, dig_end_game: { version: "first", ref: "N5" }, dig_on_page: false });
    // Codes and references only: no word of the point goes with the run.
    expect(JSON.stringify([admitted, mark])).not.toContain("Butter");
    // A re-admitted run carries the mark as it was, and the runner reads both words from it.
    const readmitted = readmittedAskContract({ kind: "READMIT", stored: { askContract: { decision_scope: "personal", ...mark } },
      ask: { decision_scope: "personal", steering_presets: [], steering_annotations: [] },
      evaluation: { envelopeBasis: {}, criticUnavailableCap: { applied: false } } } as unknown as Extract<ReadmissionPlan, { kind: "READMIT" }>);
    expect(digOnPageOfAskContract(readmitted)).toBe(false);
    expect(digEndGameOfAskContract(readmitted)).toEqual({ version: "first", ref: "N5" });
    expect(run.joins.map((join) => join.places)).toEqual([["eg:first:0", "path:b1"]]);
    expect(run.picks).toEqual([expect.objectContaining({ positionRef: "b1", picks: [] })]);
    await run.api.close();
  });

  it("an open point of no path hangs under the main question, its place alone on the link", async () => {
    const run = apiOver(answerWith());
    expect((await run.ask(asking("eg:first:1"))).statusCode).toBe(202);
    expect(run.tails[0]![1]).toMatchObject({ openPoint: { version: "first", ref: "N9" } });
    expect(run.joins.map((join) => join.places)).toEqual([["eg:first:1"]]);
    expect(run.picks).toEqual([expect.objectContaining({ positionRef: null })]);
    await run.api.close();
  });

  it("an answer that is there says that its debate has one: a price read that failed or found none loses no mark", async () => {
    const run = apiOver(answerWith(), { rootHas: false });
    expect((await run.ask(asking("eg:first:0"))).statusCode).toBe(202);
    expect(run.tails[0]![1]).toEqual({ digLevel: 1, rootResult: true, openPoint: { version: "first", ref: "N5" } });
    await run.api.close();
  });

  it("a place that is there no more: 400 with its own code, nothing asked, started or joined; two paths' picks keep theirs", async () => {
    for (const [answer, place] of [[answerWith(), "eg:first:99"], [answerWith(GAME, UPDATE), "eg:first:0"], [answerWith(), "eg:first:2"],
      [endGameAnswer({ runId: PARENT, text: GAME }), "eg:first:0"]] as const) {
      const run = apiOver(answer);
      const refused = await run.ask(asking(place));
      expect(refused.statusCode, place).toBe(400);
      expect(DigOpenPointGoneSchema.parse(refused.json())).toEqual({ error: DIG_OPEN_POINT_GONE, message: DIG_OPEN_POINT_GONE });
      expect([run.submitted, run.checked, run.joins]).toEqual([[], [], []]);
      await run.api.close();
    }
    const run = apiOver(answerWith());
    const two = await run.ask(asking("", { places: [], picks: [PICK, { ...PICK, place: "path:b2" }] }));
    expect([two.statusCode, (two.json() as { error: string }).error]).toEqual([400, DIG_PICKS_ONE_PATH]);
    await run.api.close();
  });

  it("a dig from the narrower point an earlier dig left open is marked for the item the answer lists; for none when it does not list it", async () => {
    const openNow: NonNullable<Answer["open_now"]> = [
      { kind: "STILL_OPEN", text: OPEN[4]!.text, would_settle: "A test bake.", under: "b1", place: "open:b1" },
      { kind: "STILL_OPEN", text: "Whether steam helps.", would_settle: "Two loaves.", under: "b2", place: "open:b2" }];
    for (const [place, mark] of [["open:b1", { version: UPDATE, ref: "N12" }], ["open:b2", { version: null, ref: null }]] as const) {
      const run = apiOver(answerWith(GAME, UPDATE, { open_now: openNow }));
      expect((await run.ask(asking(place))).statusCode, place).toBe(202);
      expect(markOf(run.submitted[0]!, run.tails[0]![1] as Admitted).dig_end_game, place).toEqual(mark);
      expect(run.joins.map((join) => join.places)).toEqual([[place]]);
      await run.api.close();
    }
    // An answer that cannot be read just now: the dig starts as it did before there were such marks.
    const away = apiOver("FAILS");
    expect((await away.ask(asking("open:b1"))).statusCode).toBe(202);
    expect(markOf(away.submitted[0]!, away.tails[0]![1] as Admitted).dig_end_game).toEqual({ version: null, ref: null });
    await away.api.close();
  });

  // The other ways to start a dig from one's own map (several cards at once, #758: one ask per card; an open question picked, #750) reach the
  // same submit: each is told that its debate has an answer to work for, so none can fall back to the wording of a debate without one.
  it("each of several cards of one's own map, and an open question picked: marked for the answer, and for no page", async () => {
    const pick = (kind: "HELPS_MAIN_QUESTION" | "OWN_VIEW", place: string, suggestion: string | null, text: string) => ({ kind, suggestion_id: suggestion, place, text });
    for (const [name, parent] of [
      ["the first card of several", asking("w", { picks: [pick("OWN_VIEW", "w", null, "Would a cooler room change it?")] })],
      ["the next card of several", asking("o:0", { picks: [pick("OWN_VIEW", "o:0", null, "Is two days too long?")] })],
      ["a card without picks", asking("w")],
      ["an open question picked", asking("w", { picks: [pick("HELPS_MAIN_QUESTION", "w", "w", "A cooler room.")] })]
    ] as const) {
      const run = apiOver(answerWith());
      const sent = await run.ask(parent);
      expect(sent.statusCode, `${name} ${sent.body}`).toBe(202);
      const mark = markOf(run.submitted[0]!, run.tails[0]![1] as Admitted);
      expect(mark, name).toEqual({ dig_run: true, dig_end_game: { version: null, ref: null }, dig_on_page: false });
      expect(digOnPageOfAskContract(mark), name).toBe(false);
      await run.api.close();
    }
  });
});

describe("the brief of an open point", () => {
  const source = briefSourceOfAnswer(answerWith(), null);
  const pointOf = (material: DigBriefMaterial) => JSON.parse(readPromptFrame(framedDigBrief(material)).fields.find((field) => field.name === "point")!.content) as Record<string, unknown>;

  it("on a path: the item's words, under that path's line, beside the path and the version's other open points there", () => {
    const material = digBriefMaterialOf(source, "eg:first:0", "English")!;
    expect(material.point).toMatchObject({ kind: "STILL_ARGUED", text: "Butter: 180 g (200 g) — One path found it richer.", under: source.paths.find((path) => path.id === "b1")!.line });
    expect(material.beside).toMatchObject({ under: "PATH", other_points: [{ kind: "STILL_ARGUED", text: "Whether the butter goes in cold." }] });
    expect(pointOf(material).kind).toBe("a point still argued under a path");
  });

  it("of no path: under the main question, in the approved word, beside the version's other points of no path", () => {
    const material = digBriefMaterialOf(source, "eg:first:1", "English")!;
    expect(material.point).toEqual({ kind: "OPEN_POINT", text: OPEN[1]!.text, under: null });
    expect(material.beside).toMatchObject({ under: "MAIN_QUESTION", other_points: [{ kind: "OPEN_POINT", text: "Which oven is meant." }] });
    expect(pointOf(material)).toMatchObject({ kind: L47, under: "the main question" });
    expect(DIG_BRIEF_POINT_KINDS.OPEN_POINT).toBe(L47);
  });

  it("a point that is not there any more, a settled one, and a debate without such an answer: no material", () => {
    for (const place of ["eg:first:99", `eg:${OLDER_UPDATE}:0`, "eg:first:2"]) expect(digBriefMaterialOf(source, place, "English"), place).toBeNull();
    expect(digBriefMaterialOf(briefSourceOfAnswer(endGameAnswer({ runId: PARENT, text: GAME }), null), "eg:first:0", "English")).toBeNull();
  });

  it("every other place is briefed as before, whether or not the answer has open points", () => {
    const { endGameOpen: _open, ...without } = source;
    expect(_open?.version).toBe("first");
    for (const place of ["w", "o:0", "path:b1", "path:b2"]) {
      const material = digBriefMaterialOf(source, place, "English");
      expect(material, place).not.toBeNull();
      expect(material, place).toEqual(digBriefMaterialOf(without, place, "English"));
    }
  });

  it("a long item: its reason is cut first; when the line and its other side alone are too long, the other side is a line of its own", () => {
    const briefed = (text: string, other: string, why: string): string => {
      const game = publicEndGame({ parts: [{ heading: null, lines: [{ text, state: "STILL_OPEN", other, why, unargued_amount: false }] }],
        open: [{ text: `${text} (${other}) — ${why}`, mark: "STILL_OPEN", would_change: null, dig: { ref: "N5", path_id: "b1" } }] });
      return digBriefMaterialOf(briefSourceOfAnswer(answerWith(game), null), "eg:first:0", "English")!.point.text;
    };
    const [a, b] = ["a".repeat(200), "b".repeat(150)];
    const long = briefed(a, b, "because ".repeat(60).trim());
    expect(long.startsWith(`${a} (${b}) — because`)).toBe(true);
    expect([Array.from(long).length <= 400, long.endsWith("…")]).toEqual([true, true]);
    // The line and its other side fill the room to the last sign: whole, no reason.
    expect(briefed(a, "b".repeat(197), "because")).toBe(`${a} (${"b".repeat(197)})`);
    expect(briefed(a, "b".repeat(198), "because")).toBe(`${a}\n(${"b".repeat(198)})`);
  });

  it("the route: a point there no more is refused as its dig would be; one that is there is briefed from the answer the server reads", async () => {
    const seen: DigBriefMaterial[] = [];
    const { api } = apiOver(answerWith(), { brief: seen });
    const post = (place: string) => api.inject({ method: "POST", url: "/v1/asks/dig-brief", headers: HEADERS, payload: { parent_run_id: PARENT, place } });
    const gone = await post("eg:first:99");
    expect([gone.statusCode, gone.json()]).toEqual([400, { error: DIG_OPEN_POINT_GONE, message: DIG_OPEN_POINT_GONE }]);
    expect(seen).toEqual([]);
    expect((await post("eg:first:1")).statusCode).toBe(200);
    expect(seen.map((material) => material.point)).toEqual([{ kind: "OPEN_POINT", text: OPEN[1]!.text, under: null }]);
    await api.close();
  });
});

describe("the served answer says which lines changed only after the person's own dig", () => {
  const changed = publicEndGame({ open: OPEN, parts: [{ heading: null, lines: [{ ...PARTS[0]!.lines[0]!, changed: true }, PARTS[0]!.lines[1]!] }] });
  const version = { version: 1, updated_at: "2026-12-24T10:00:00.000Z", trigger: "PATH_REWRITE" as const, position_ref: "b1", segments: [{ text: "The dough, once more." }] };
  const withVersion = { ...answerWith(changed, UPDATE), main_answer: { current: version, history: [version] } } as unknown as Answer;
  const OWNERSHIP = { ownerRef: OWNER_REF, legacyAskerId: null };
  const read = (answer: Answer, dugBy: "OWNER" | "VISITOR" | null) => withMainAnswerCompanies({ query: async () => ({ rows: [
    { answer_seq: 1, trigger_run_id: CHILD, owned: true, one_company: false, dug_by: dugBy }] }) } as never, PARENT, OWNERSHIP, answer);
  const says = (answer: Answer | null): boolean => JSON.stringify(answer!.end_game).includes('"changed":true');

  it("after my dig: kept; after a visitor's, or where nothing tells whose it was: left out, every other word as it was", async () => {
    const mine = await read(withVersion, "OWNER");
    expect(mine!.main_answer!.current!.dug_by).toBe("OWNER");
    expect(says(mine)).toBe(true);
    const visitors = await read(withVersion, "VISITOR");
    expect(visitors!.main_answer!.current!.dug_by).toBe("VISITOR");
    const { changed: _changed, ...line } = changed.parts[0]!.lines[0]!;
    expect(visitors!.end_game).toEqual({ ...changed, parts: [{ heading: null, lines: [line, changed.parts[0]!.lines[1]!] }] });
    expect(says(await read(withVersion, null))).toBe(false);
  });

  it("whose dig it was cannot be read, or the answer has no such version: left out; an answer that marks nothing is the same object", async () => {
    const down = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(says(await withMainAnswerCompanies({ query: async () => { throw new Error("down"); } } as never, PARENT, OWNERSHIP, withVersion))).toBe(false);
    down.mockRestore();
    const never = { query: async () => { throw new Error("asked"); } } as never;
    expect(says(await withMainAnswerCompanies(never, PARENT, OWNERSHIP, answerWith(changed)))).toBe(false);
    const plain = answerWith();
    expect(await withMainAnswerCompanies(never, PARENT, OWNERSHIP, plain)).toBe(plain);
  });
});
