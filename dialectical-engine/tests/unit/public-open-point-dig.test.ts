// tests/unit/public-open-point-dig.test.ts
// The end game, stage 2, Task 31b: "Dig into this" on the person's own PUBLISHED debate. The server works out the side of each open point from its
// own store and from the page as anyone reads it: a point the public page shows too is dug publicly, one it does not is dug by the person alone
// (`only_you`), and on a page that holds a private dig of its author every point is theirs alone. Asked at the read of the answer, at the brief
// and at Start; an ask that says another side is refused as out of date before anything is asked, started or charged, so nothing a person read
// as "only you" ever goes public. Made-up texts and ids; the store, the page, the AIs and the copy are stand-ins.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApi, type AskApplication } from "@debateai/api";
import { publicOpenPointPlaceOf } from "@debateai/serve";
import {
  AnswerSchema, DIG_OPEN_POINT_GONE, DigBriefResponseSchema, PublicDebatePageSchema, publicAddedPathRefOf, publicBranchesOf, type Answer, type AskParent, type AskRequest, type EndGame, type PublicDebate
} from "@debateai/contract";
import type { DigBriefMaterial } from "@debateai/judgement";
import { BILLING_PLANS_DEPLOYMENT_REGISTER_ROW, billingPlansFromValue, debateShapePolicyStartValues, debateShapeStartStepStartValues, type PlanId } from "@debateai/register";
import type { CheckBill } from "../../apps/api/src/check-charge.js";
import type { DigJoinPort } from "../../apps/api/src/dig-admission.js";
import { MadeByNewerReleaseError } from "../../apps/api/src/made-by-newer-release.js";
import type { PrivateCopyPorts } from "../../apps/api/src/private-copy.js";
import { withoutOpenPlaces } from "../../apps/api/src/public-tree.js";
import { PublicDebateUnavailableError } from "../../apps/api/src/publications.js";
import { digBriefLineHashes, digBriefSlotsOf, newStartStepKey } from "../../apps/api/src/start-step/signing.js";
import { branchFixture, branchesFixture } from "../support/branchesFixture.js";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";
import { pageForDigOver } from "../support/page-for-dig.js";
import { endGameAnswer, pageEndGame, publicEndGame } from "../support/public-end-game-fixture.js";

const IDENTITY = testHttpIdentity("public-open-point");
const OWNER = IDENTITY.authenticated.ownerRef;
const HEADERS = testSessionHeaders(IDENTITY, true);
const KEY = newStartStepKey();
const RUN = "22222222-2222-4222-8222-222222222222";
const CHILD = "33333333-3333-4333-8333-333333333333";
const PAGE_REF = "44444444-4444-4444-8444-444444444444";
const COPY_ID = "66666666-6666-4666-8666-666666666666";
const COPY_DIG = "55555555-5555-4555-8555-555555555555";
const AT = "2026-12-20T09:00:00.000Z";
const PLANS = billingPlansFromValue(BILLING_PLANS_DEPLOYMENT_REGISTER_ROW.value, BILLING_PLANS_DEPLOYMENT_REGISTER_ROW.sourceRef);

const [SHOWN, SHOWN_CONFLICT, SETTLED, FINDING, OWN_CONFLICT, LAST] = ["Butter: 180 g (200 g) — One path found it richer.", "The two paths disagree on the rise: 12 or 18 hours.",
  "Candied peel goes in last.", "My oven runs cold, so 26 °C is not reached.", "My two digs disagree on the honey.", "Whether steam helps the crust."] as const;
/** The owner's own list: what the page shows, and between it two things only their own digs found. */
const OPEN: EndGame["open"] = [
  { text: SHOWN, mark: "STILL_OPEN", would_change: null, dig: { ref: "N5", path_id: "b1" } },
  { text: SHOWN_CONFLICT, mark: "STILL_OPEN", would_change: null, dig: { ref: "N9", path_id: null } },
  { text: SETTLED, mark: "SETTLED_LEFT_OUT", would_change: null },
  { text: FINDING, mark: "NOT_CHECKED", would_change: null, dig: { ref: "N7", path_id: "b2" } },
  { text: OWN_CONFLICT, mark: "STILL_OPEN", would_change: null, dig: { ref: "N11", path_id: null } },
  { text: LAST, mark: "FOUND_LEFT_OUT", would_change: null, dig: { ref: "N12", path_id: "b1" } }];
const OWN = publicEndGame({ open: OPEN });
/** The same list as the public page has it, with no word of a dig: the last point stands at another number there. */
const PUBLIC = publicEndGame({ open: OPEN.filter((item) => item.text !== FINDING && item.text !== OWN_CONFLICT).map(({ dig: _dig, ...item }) => item) });
const at = (text: string): string => `eg:first:${String(OPEN.findIndex((item) => item.text === text))}`;

const answerWith = (game: EndGame = OWN): Answer => AnswerSchema.parse({ ...endGameAnswer({ runId: RUN, text: game, inForce: game }), end_game_version: "first" });
// Built from pieces: a `…_KEY = "literal"` pair on one line trips gitleaks' generic-api-key rule.
const OWN_RELEASE = ["r17", "0123456789ab"].join("-");
const NEWER_RELEASE = ["r18", "ba9876543210"].join("-");
/** An answer with a value this release's contract does not know. */
const UNKNOWN_TO_US = { ...answerWith(), end_game: { ...OWN, open: [{ text: SHOWN, mark: "A_MARK_OF_LATER", would_change: null }] } } as unknown as Answer;
/** The public page with `endGame` (null: none, as after a correction elsewhere on it). */
const pageWith = (endGame: PublicDebate["end_game"] | null = PUBLIC): PublicDebate => PublicDebatePageSchema.parse({ public_ref: PAGE_REF, author_pseudonym: "a-made-up-name",
  published_at: AT, question: "How do I bake a panettone at home?", language: "en",
  answer: { terminal: "COMPONENTS_ONLY", verdict: null, verdict_available: false, confidence_band: null, summary_segments: [{ text: "PAGE-ANSWER." }], badges: [],
    residual_objections: ["PAGE-OBJECTION."], reversal_point: "none", as_of: AT, nodes: [], edges: [], tree_included: false },
  story_short: { headline: "Headline.", summary: "Summary.", confidence: "Fairly sure.", reviewer_note: null, change: { text: "PAGE-CHANGE.", node_refs: [] },
    paths: [{ position_ref: "b1", fate: "HELD_UP", line: "PAGE-PATH-ONE.", node_refs: [] }, { position_ref: "b2", fate: "FELL", line: "PAGE-PATH-TWO.", node_refs: [] }] },
  branches: publicBranchesOf(branchesFixture([branchFixture(1), branchFixture(2)])), ...(endGame === null ? {} : { end_game: endGame }) });

const BRIEF = Object.freeze({ goal_question: "Which butter weight holds?", candidates: ["The lighter dough", "The richer dough"], done_when: "Each weight has a reason.",
  already_found: [], questions: [], needs_facts: false, note_for_debaters: "Weigh the two against each other.", note_per_candidate: "Argue your path's weight." });
type CopyFixture = Readonly<{ endGame: PublicDebate["end_game"] | null }> | "UNREAD";
/** The page: null, it can never be read (its key is gone, its copy does not parse); UNAVAILABLE, not for the moment; NEWER, a newer release made it. */
type PageFixture = PublicDebate | null | "FAILS" | "UNAVAILABLE" | "NEWER";
/** The person's own answer: UNREADABLE and NEWER hold a value this release does not know; only NEWER's debate is stamped by a newer release. */
type OwnFixture = Answer | null | "FAILS" | "UNREADABLE" | "NEWER";
type Setup = Readonly<{ /** The person's copy as its whole page, its state, and what its reservation says of the place. */
  copyPage?: PublicDebate; copyState?: "UNDER_REVIEW"; reservation?: "NEWER_THAN_COPY";
  holds?: boolean | "FAILS"; own?: OwnFixture; page?: PageFixture; public?: boolean; review?: boolean; plan?: PlanId; copy?: CopyFixture;
  /** The root of the page as its publication names it; null: not found. */
  target?: string | null;
  /** The cards and open points of the page that are not free, by their paths' references; and what the hold right before the charge says. */
  states?: Readonly<Record<string, "DIGGING" | "DUG">>; hold?: "HELD" | "NOT_PUBLIC" | "DIGGING" | "DUG";
  /** Where the checks Start makes are counted, once it has ended: on the person, or as the site's own. */
  counted?: ("PERSON" | "SITE")[] }>;

/** The routes over one published debate of the person's. */
function apiOver(setup: Setup = {}) {
  const { holds = false, own = answerWith(), page = pageWith(), copy } = setup;
  const [submitted, tails, checked, seen, reserved] = [[] as AskRequest[], [] as unknown[][], [] as unknown[][], [] as DigBriefMaterial[], [] as unknown[]];
  const [joins, publicJoins, picks] = [[] as Parameters<DigJoinPort["join"]>[0][], [] as unknown[], [] as unknown[]];
  const [holds_, released, reads, links] = [[] as Array<Readonly<{ runId: string; positionRefs: readonly string[] }>>, [] as string[], [] as string[], [] as unknown[]];
  // As the store's own read: what passes is null too, unless the caller asks to be told it apart (`sayUnavailable`).
  const readPage = async (_ref?: string, read?: Readonly<{ sayUnavailable?: true }>): Promise<PublicDebate | null> => {
    reads.push("page");
    if (page === "FAILS") throw new Error("the page is away");
    if (page === "NEWER") throw new MadeByNewerReleaseError();
    if (page !== "UNAVAILABLE") return page;
    if (read?.sayUnavailable === true) throw new PublicDebateUnavailableError();
    return null;
  };
  const readOwn = async (): Promise<Answer | null> => {
    reads.push("answer");
    if (own === "FAILS") throw new Error("the answer is away");
    // As the real store: it hands on what it holds, and the read's own parse is what fails.
    if (own === "NEWER" || own === "UNREADABLE") return UNKNOWN_TO_US;
    return own;
  };
  const application = {
    submit: async (ask: AskRequest, ...rest: unknown[]) => { submitted.push(ask); tails.push(rest.slice(2)); return { run_ref: CHILD, status: "QUEUED" as const }; },
    readRunAnswer: readOwn, readAnswer: readOwn, readRun: async () => { throw new Error("no run read here"); },
    readRunReleaseKey: async () => (own === "NEWER" ? NEWER_RELEASE : OWN_RELEASE)
  } as unknown as AskApplication;
  const row = { copy_id: COPY_ID, publication_ref: PAGE_REF, root_run_id: RUN, made_at: AT, rests_on_seq: 0, rests_on_update_id: null, rests_on_at: AT, version: 1, state: setup.copyState ?? "OPEN", line: [], answers: [],
    digs: [{ dig_run_id: COPY_DIG, dig_order: 1, parent_kind: "PUBLIC", parent_run_id: RUN, parent_update_id: null, parent_public_ref: null, position_ref: "b1", dig_level: 1, holds_private_text: false,
      copy_version: 1, joined_at: AT, finished: false }] };
  const ports = {
    offered: true, pool: { query: async () => ({ rows: [] }) },
    digOfRun: async (runId: string) => (runId === COPY_DIG ? { owner_ref: OWNER, publication_ref: PAGE_REF, dig_level: 1, state: "OPEN", deleted: false, hidden_by_review: false } : null),
    copies: {
      reserveDig: async (input: unknown) => { reserved.push(input); return setup.reservation === undefined ? { outcome: "RESERVED", reservationId: CHILD, digLevel: 1 } : { outcome: setup.reservation }; },
      checkDig: async () => (setup.reservation === undefined ? { outcome: "ALLOWED", digLevel: 1 } : { outcome: setup.reservation }), joinReserved: async () => ({ outcome: "JOINED", copyId: COPY_ID, digOrder: 2, digLevel: 1, holdsPrivateText: false }),
      releaseReservation: async () => "RELEASED", recordPicks: async () => "RECORDED", recordMaterial: async () => "RECORDED", readOwnTextRevision: async () => 1,
      readOwnCopy: async () => (copy === undefined ? null : row), readOwnPage: async () => null, reopenDig: async () => "NOT_FOUND", listOwnCopies: async () => ({ copies: [], more: false })
    },
    readPublicDebate: readPage, readPublicDebateAsOf: async () => (copy === undefined || copy === "UNREAD" ? null : setup.copyPage ?? pageWith(copy.endGame)),
    readPublicPageForDig: pageForDigOver(() => ({ readPublicDebate: readPage })), isUnderReview: async () => false
  } as unknown as PrivateCopyPorts;
  const api = buildApi({
    application, releaseKey: OWN_RELEASE, sessions: { ...testSessionApplication([IDENTITY]), readSensitiveDataConsent: async () => "given" }, allowedOrigin: TEST_APP_ORIGIN, startStepKey: KEY,
    admissionView: async () => ({ registerVersion: 31, debateShapePolicy: { ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues() }, modelScorecardInForce: false }),
    askBilling: { plans: PLANS, coarseFit: {}, clock: () => new Date(AT), entitlements: { current: async () => ({ planId: setup.plan ?? "PLUS", eventId: "3c1d5e7f-9a2b-4c6d-8e0f-1a3b5c7d9e2f" }) } },
    questionCheck: { check: async (...args: unknown[]) => {
      checked.push(args);
      await (args[1] as Readonly<{ bill?: CheckBill }> | undefined)?.bill?.count({ provider: "p", model: "m", chargeMicros: 7, inputTokens: 1, outputTokens: 1 }, async () => { setup.counted!.push("SITE"); });
      return { outcome: "PASS" as const };
    } },
    ...(setup.counted === undefined ? {} : { checkCharges: { billFor: () => ({ count: async () => { setup.counted!.push("PERSON"); } }) } }),
    digBrief: { read: async (_owner: string, material: DigBriefMaterial) => { seen.push(material); return { source: "AI" as const, brief: BRIEF }; } },
    digModel: { readDigLevel: async (ownerRef: string, runId: string) => (ownerRef === OWNER && runId === RUN && own !== null ? 0 : null), readPause: async () => null,
      resume: async () => "NOT_OWNED" as const, readDigRootHasEndGame: async () => true },
    investigations: { join: async (input: Parameters<DigJoinPort["join"]>[0]) => { joins.push(input); return { outcome: "JOINED" as const, investigationId: "inv-1", digLevel: 1 }; },
      reopen: async () => "REOPENED" as const },
    digPicks: { record: async (input: unknown) => { picks.push(input); return "RECORDED" as const; } },
    ...(setup.review === undefined ? {} : { publications: { isUnderReview: async () => setup.review } }),
    publicFlags: { repository: { readTarget: async () => (setup.target === undefined ? RUN : setup.target) } },
    publicTree: {
      pool: {}, ownPage: { holdsPrivateDig: async () => { if (holds === "FAILS") throw new Error("down"); return holds; } },
      tree: { readTreeOfRun: async (runId: string) => { reads.push("tree"); return (setup.public !== false && runId === RUN ? { publication_ref: PAGE_REF, dig_update_id: null } : null); },
        readDigParent: async () => ({ root_run_id: RUN, parent_run_id: RUN, level: 1, writing: false }),
        readCards: async () => ({ taken: new Map(Object.entries(setup.states ?? {})), arriving: new Set(), joined: new Map() }),
        holdCards: async (input: Readonly<{ runId: string; positionRefs: readonly string[] }>) => {
          holds_.push(input);
          const said = setup.hold ?? "HELD";
          return said === "DIGGING" || said === "DUG" ? { outcome: "CARD_TAKEN", cardRef: input.positionRefs[0], state: said } : { outcome: said };
        },
        joinCards: async (input: unknown) => { publicJoins.push(input); return { outcome: "NOT_PUBLIC", digLevel: null }; },
        releaseCards: async (_owner: string, runId: string) => { released.push(runId); return "RELEASED"; },
        join: async (input: unknown) => { publicJoins.push(input); return { outcome: "NOT_PUBLIC", digLevel: null }; } },
      contributions: { readOwn: async () => [], recordPicks: async () => "RECORDED" }, readPublicDebate: readPage, readPublicPageForDig: async () => null
    },
    accountMemory: { recordDigLink: async (...input: unknown[]) => { links.push(input); return "RECORDED"; } },
    privateCopy: ports
  } as never);
  const inject = (url: string, payload: unknown) => api.inject({ method: "POST", url, headers: HEADERS, payload: payload as Record<string, unknown> });
  const send = (over: Record<string, unknown>) => inject("/v1/asks", { question_line: "Which butter weight holds?", risk_tier: "casual", tier_source: "ASKER",
    tier_provenance_ref: "asker-declaration:test", composition_budget_tier: "low", plan_tier: "premium", depth_params: { depth: 1 }, decision_scope: "test-layer scope",
    as_of: "2026-12-24T00:00:00.000Z", steering_presets: [], steering_annotations: [], ...over });
  const ask = (place: string, over: Partial<AskParent> = {}) => send({ parent: { parent_run_id: RUN, places: [place], mode: "quick", ...over } });
  const brief = (payload: Record<string, unknown>) => inject("/v1/asks/dig-brief", { reads_words_ref: true, ...payload });
  const read = async (url = `/v1/runs/${RUN}/answer`) => { const sent = await api.inject({ method: "GET", url, headers: HEADERS }); expect(sent.statusCode, sent.body).toBe(200); return sent.json() as Answer; };
  /** Nothing was asked of an AI, started, joined, kept or reserved. */
  const untouched = () => expect([submitted, checked, joins, publicJoins, picks, reserved, seen, holds_, links]).toEqual([[], [], [], [], [], [], [], [], []]);
  return { api, ask, send, brief, read, submitted, tails, checked, joins, publicJoins, picks, seen, reserved, untouched, holds: holds_, released, reads, links };
}
const GONE = { error: DIG_OPEN_POINT_GONE, message: DIG_OPEN_POINT_GONE };
/** What cannot be told now and may be told a moment later. */
const FOR_NOW = [{ holds: "FAILS" }, { page: "FAILS" }, { page: "UNAVAILABLE" }, { own: "FAILS" },
  // An answer of a debate of our own release that this release cannot read is a fault of ours, logged as one by its ordinary read.
  { own: "UNREADABLE" }] as const satisfies readonly Setup[];
/** What no second try changes, and what is said of it: the page is not there to be read, as any dig of it is told; or a newer release made it. */
const NEVER = [[{ page: null }, 404, { error: "RUN_NOT_FOUND" }], [{ page: null, review: true }, 404, { error: "RUN_NOT_FOUND", message: "PUBLIC_DIG_UNDER_REVIEW" }],
  [{ page: "NEWER" }, 409, { error: "MADE_BY_NEWER_RELEASE", message: "MADE_BY_NEWER_RELEASE" }],
  // The owner, 25 December: the person's own answer that a newer release made is told so too, whatever the page is (Task 31d).
  [{ own: "NEWER" }, 409, { error: "MADE_BY_NEWER_RELEASE", message: "MADE_BY_NEWER_RELEASE" }],
  [{ own: "NEWER", page: "NEWER" }, 409, { error: "MADE_BY_NEWER_RELEASE", message: "MADE_BY_NEWER_RELEASE" }]] as const satisfies ReadonlyArray<readonly [Setup, number, unknown]>;
/** Each open point's words with its side: "PUBLIC", "ONLY_YOU", or null where no dig starts. */
const sidesOf = (answer: Answer): Record<string, string | null> => Object.fromEntries(answer.end_game!.open.filter((item) => item.mark !== "SETTLED_LEFT_OUT")
  .map((item) => [item.text, item.dig === undefined ? null : item.dig.only_you === true ? "ONLY_YOU" : "PUBLIC"]));
const every = (side: string | null) => Object.fromEntries([SHOWN, SHOWN_CONFLICT, FINDING, OWN_CONFLICT, LAST].map((text) => [text, side]));

beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => undefined); });
afterEach(() => { vi.restoreAllMocks(); });

describe("the owner's own page says each point's side", () => {
  it("what the public page shows too is public, the rest is theirs alone; both reads of the answer say it, and only the points change", async () => {
    const h = apiOver();
    const served = await h.read();
    expect(sidesOf(served)).toEqual({ ...every("ONLY_YOU"), [SHOWN]: "PUBLIC", [SHOWN_CONFLICT]: "PUBLIC", [LAST]: "PUBLIC" });
    expect(await h.read(`/v1/answers/${RUN}`)).toEqual(served);
    expect({ ...served.end_game, open: null }).toEqual({ ...OWN, open: null });
    expect(served.end_game!.open.map((item) => item.dig?.ref)).toEqual(OPEN.map((item) => item.dig?.ref));
    await h.api.close();
  });

  it("a page that holds a private dig of its author: every point is theirs alone, the public ones too", async () => {
    const h = apiOver({ holds: true });
    expect(sidesOf(await h.read())).toEqual(every("ONLY_YOU"));
    await h.api.close();
  });

  it("a corrected page, and one without an end game: every point theirs alone", async () => {
    for (const page of [pageWith({ harm: false, corrected: { answer: [SHOWN], details: [] } }), pageWith(null)]) {
      const h = apiOver({ page });
      expect(sidesOf(await h.read())).toEqual(every("ONLY_YOU"));
      await h.api.close();
    }
  });

  it("whether it holds one, or the page itself, cannot be read: no point can be dug for that moment", async () => {
    for (const setup of [{ holds: "FAILS" }, { page: "FAILS" }, { page: "UNAVAILABLE" }, { page: null }] as const) {
      const h = apiOver(setup);
      expect(sidesOf(await h.read()), JSON.stringify(setup)).toEqual(every(null));
      await h.api.close();
    }
  });

  it("a private debate is served as it was, with no word of sides", async () => {
    const h = apiOver({ public: false });
    expect(await h.read()).toEqual(answerWith());
    await h.api.close();
  });
});

describe("the person's own answer that this release cannot read (Task 31d)", () => {
  it("its ordinary read tells a newer release's (409) from one of our own (500), and so does a dig on its open points (NEVER, FOR_NOW)", async () => {
    for (const [own, status] of [["NEWER", 409], ["UNREADABLE", 500]] as const) {
      const h = apiOver({ own });
      expect((await h.api.inject({ method: "GET", url: `/v1/runs/${RUN}/answer`, headers: HEADERS })).statusCode, own).toBe(status);
      await h.api.close();
    }
  });
});

describe("Start takes the side the server finds, and refuses any other before a charge", () => {
  it("a public point: a public dig on its path, its place as sent; it works for the page and names nothing of the owner's notebook", async () => {
    const h = apiOver();
    const sent = await h.ask(at(SHOWN));
    expect(sent.statusCode, sent.body).toBe(202);
    expect(h.publicJoins).toEqual([expect.objectContaining({ publicationRef: PAGE_REF, parentRunId: RUN, positionRef: "b1" })]);
    expect(h.tails[0]![1]).toEqual({ digLevel: 1, rootResult: true, onPage: true });
    expect([h.joins, h.picks]).toEqual([[], []]);
    // Its text is judged as text that goes public.
    expect(h.checked[0]![1]).toMatchObject({ textGoesPublic: true });
    await h.api.close();
  });

  it("a point only they see, on a path or on none, and on every plan: into their own investigation, marked for their own answer, on no page", async () => {
    for (const [setup, text, ref, places] of [[{}, FINDING, "N7", [at(FINDING), "path:b2"]], [{}, OWN_CONFLICT, "N11", [at(OWN_CONFLICT)]], [{ holds: true }, SHOWN, "N5", [at(SHOWN), "path:b1"]],
      [{ holds: true }, SHOWN_CONFLICT, "N9", [at(SHOWN_CONFLICT)]], [{ holds: true, plan: "FREE" }, FINDING, "N7", [at(FINDING), "path:b2"]]] as const) {
      const h = apiOver(setup);
      const sent = await h.ask(at(text), { only_you: true });
      expect(sent.statusCode, sent.body).toBe(202);
      expect(h.publicJoins, text).toEqual([]);
      expect(h.joins.map((join) => join.places), text).toEqual([places]);
      expect(h.tails[0]![1], text).toEqual({ digLevel: 1, rootResult: true, openPoint: { version: "first", ref } });
      // Judged as a private dig's question is: nothing of it goes public.
      expect(h.checked, text).toEqual([["Which butter weight holds?"]]);
      await h.api.close();
    }
  });

  it("another side than the ask says, and a place that is there no more: refused as out of date; a side that cannot be told now: try again; nothing charged", async () => {
    for (const [setup, place, over] of [
      [{}, at(FINDING), {}], [{}, at(OWN_CONFLICT), {}], [{}, at(SHOWN), { only_you: true }], [{}, at(SHOWN_CONFLICT), { only_you: true }],
      [{ holds: true }, at(FINDING), {}], [{ holds: true }, at(SHOWN), {}],
      [{}, "eg:first:99", {}], [{}, "eg:first:99", { only_you: true }], [{}, at(SETTLED), {}], [{}, "eg:first:01", {}],
      // A debate that is not public has no such side; a stranger's has no point of theirs.
      [{ public: false }, at(SHOWN), { only_you: true }], [{ own: null }, at(SHOWN), {}], [{ own: null }, at(SHOWN), { only_you: true }]
    ] as ReadonlyArray<readonly [Setup, string, Partial<AskParent>]>) {
      const h = apiOver(setup);
      const sent = await h.ask(place, over);
      expect([sent.statusCode, sent.json()], JSON.stringify([setup, place, over])).toEqual([400, GONE]);
      h.untouched();
      await h.api.close();
    }
    for (const setup of FOR_NOW) for (const over of [{}, { only_you: true }] as const) {
      const h = apiOver(setup);
      const sent = await h.ask(at(SHOWN), over);
      expect([sent.statusCode, sent.json()], JSON.stringify([setup, over])).toEqual([503, expect.objectContaining({ error: "PRIVATE_COPY_UNAVAILABLE" })]);
      h.untouched();
      await h.api.close();
    }
  });

  it("a page that can never be read, or a newer release's: never \"try again\"; answered as any dig of that page is, and nothing charged", async () => {
    for (const [setup, status, body] of NEVER) for (const over of [{}, { only_you: true }, { keep_private: true }] as const) {
      const h = apiOver(setup);
      const sent = await h.ask(at(SHOWN), over);
      expect([sent.statusCode, sent.json()], JSON.stringify([setup, over])).toEqual([status, body]);
      h.untouched();
      await h.api.close();
    }
  });

  it("only_you beside anything else is malformed, on whatever debate, and starts nothing: it never turns an ordinary dig of a public debate into one the page was told is private", async () => {
    const pick = { kind: "OWN_VIEW" as const, suggestion_id: null, place: at(FINDING), text: "My oven runs cold." };
    for (const setup of [{}, { holds: true }, { public: false }] as const) for (const [place, over] of [["w", {}], ["path:b1", {}], ["open:b1", {}], ["o:0", {}],
      [at(FINDING), { picks: [pick] }], [at(FINDING), { keep_private: true }], [at(FINDING), { places: [at(FINDING), "path:b2"] }], [at(FINDING), { places: [at(FINDING), at(SHOWN)] }]] as const) {
      const h = apiOver(setup);
      const sent = await h.ask(place, { ...over, only_you: true } as Partial<AskParent>);
      expect([sent.statusCode, (sent.json() as { error: string }).error], JSON.stringify([setup, place, over])).toEqual([400, "MALFORMED_REQUEST"]);
      h.untouched();
      await h.api.close();
    }
    const h = apiOver();
    const both = await h.send({ parent: { parent_run_id: RUN, places: [at(FINDING)], mode: "quick", only_you: true }, public_parent: { public_ref: PAGE_REF, places: ["w"], mode: "quick" } });
    expect(both.statusCode).toBe(400);
    h.untouched();
    await h.api.close();
  });

  it("every other place of a published debate is dug as before: publicly, or, from a page that holds a private dig, privately", async () => {
    for (const [setup, publicly] of [[{}, 1], [{ holds: true }, 0]] as const) {
      const h = apiOver(setup);
      expect((await h.ask("path:b1")).statusCode).toBe(202);
      expect([h.publicJoins.length, h.joins.length]).toEqual([publicly, 1 - publicly]);
      await h.api.close();
    }
  });
});

/** The place and the reference the server gives an open point of the page that belongs to no path. */
const POINT = publicOpenPointPlaceOf(SHOWN_CONFLICT);
const POINT_REF = `added:${POINT}`;
/** The page as a reader opens it (Task 31f): each point says where a dig starts in the page's OWN list, and the path it lands on. */
const PLACED = pageEndGame({ open: PUBLIC.open.map((item, index) => (item.mark === "SETTLED_LEFT_OUT" ? item
  : { ...item, dig_place: `eg:first:${String(index)}`, dig_lands_on: item.text === SHOWN_CONFLICT ? POINT_REF : "b1" })) });
const onPage = (text: string): string => PLACED.open.find((item) => item.text === text)!.dig_place!;
/** The page once a dig on that point has added its path. */
const pageWithItsPath = (): PublicDebate => PublicDebatePageSchema.parse({ ...pageWith(), contributions: [{ position_ref: POINT_REF, contributed_on: "2026-12-21", contributor: "a-made-up-visitor", line: "PAGE-ADDED.",
  summary: "Added.", fate: "HELD_UP", what_changed: ["A new path was added."], own_rewrite: true, added_path: true, update_ref: "77777777-7777-4777-8777-777777777777" }] });

describe("a point the page shows that belongs to no path is dug publicly, and adds one (Task 31d)", () => {
  it("held right before the charge under the id its run is made with, then joined on the point's own name; on the Free plan too, and its text judged as public", async () => {
    for (const plan of ["PLUS", "FREE"] as const) {
      const h = apiOver({ plan });
      const sent = await h.ask(at(SHOWN_CONFLICT));
      expect(sent.statusCode, sent.body).toBe(202);
      expect(h.holds).toEqual([expect.objectContaining({ ownerRef: OWNER, publicationRef: PAGE_REF, positionRefs: [POINT_REF] })]);
      expect(h.tails[0]![1]).toEqual({ digLevel: 1, runId: h.holds[0]!.runId, rootResult: true, onPage: true });
      expect(h.publicJoins).toEqual([expect.objectContaining({ publicationRef: PAGE_REF, parentRunId: RUN, positionRefs: [POINT_REF] })]);
      expect(h.checked[0]![1]).toMatchObject({ textGoesPublic: true });
      // The page went private in between: the dig stays the person's own, the point is given back, and no link says it hangs on the page.
      expect([(sent.json() as { public_dig_not_joined?: boolean }).public_dig_not_joined, h.released, h.links, h.joins]).toEqual([true, [h.holds[0]!.runId], [], []]);
      // The ask keeps the place it was sent.
      expect(h.submitted[0]!.parent!.places).toEqual([at(SHOWN_CONFLICT)]);
      await h.api.close();
    }
  });

  it("somebody digs it, or has dug it and its path is about to arrive: told, before the question is checked; nothing starts and nothing is charged; the brief says the same", async () => {
    for (const [state, code] of [["DIGGING", "PUBLIC_DIG_CARD_DIGGING"], ["DUG", "PUBLIC_DIG_CARD_DUG"]] as const) {
      const h = apiOver({ states: { [POINT_REF]: state } });
      for (const sent of [await h.ask(at(SHOWN_CONFLICT)), await h.brief({ parent_run_id: RUN, place: at(SHOWN_CONFLICT) })]) {
        expect([sent.statusCode, sent.json()], state).toEqual([409, { error: code, message: code }]);
      }
      h.untouched();
      await h.api.close();
    }
  });

  it("two people pressed in the same second: the one whose hold came second is told, and nothing of theirs is started, charged or released", async () => {
    for (const [hold, status, body] of [["DIGGING", 409, { error: "PUBLIC_DIG_CARD_DIGGING", message: "PUBLIC_DIG_CARD_DIGGING" }], ["DUG", 409, { error: "PUBLIC_DIG_CARD_DUG", message: "PUBLIC_DIG_CARD_DUG" }],
      ["NOT_PUBLIC", 404, { error: "RUN_NOT_FOUND", message: "PUBLIC_DIG_NOT_PUBLIC" }]] as const) {
      const h = apiOver({ hold });
      const sent = await h.ask(at(SHOWN_CONFLICT));
      expect([sent.statusCode, sent.json()], hold).toEqual([status, body]);
      expect([h.submitted, h.publicJoins, h.joins, h.released, h.links]).toEqual([[], [], [], [], []]);
      await h.api.close();
    }
  });

  it("its path is on the page already: the dig lands on that path as any dig on a path does, and holds nothing", async () => {
    const h = apiOver({ page: pageWithItsPath(), states: { [POINT_REF]: "DUG" } });
    const sent = await h.ask(at(SHOWN_CONFLICT));
    expect(sent.statusCode, sent.body).toBe(202);
    expect([h.holds, h.publicJoins]).toEqual([[], [expect.objectContaining({ positionRef: POINT_REF })]]);
    await h.api.close();
  });

  it("beside anything else, a card, a path, another open point or a pick, it is refused as places of two paths are: a plain 400, nothing charged", async () => {
    const pick = { kind: "OWN_VIEW" as const, suggestion_id: null, place: at(SHOWN_CONFLICT), text: "Eighteen hours." };
    for (const over of [{ places: [at(SHOWN_CONFLICT), "w"] }, { places: ["w", at(SHOWN_CONFLICT)] }, { places: [at(SHOWN_CONFLICT), "o:0"] }, { places: [at(SHOWN_CONFLICT), "path:b1"] },
      { places: [at(SHOWN_CONFLICT), at(SHOWN)] }, { places: [at(SHOWN_CONFLICT)], picks: [pick] }, { places: ["w"], picks: [pick] }] as ReadonlyArray<Partial<AskParent>>) {
      const h = apiOver();
      const sent = await h.ask("w", over);
      expect([sent.statusCode, sent.json()], JSON.stringify(over)).toEqual([400, { error: "DIG_PICKS_ONE_PATH", message: "DIG_PICKS_ONE_PATH" }]);
      h.untouched();
      await h.api.close();
    }
  });

  it("the server's own name for it (op:<digest>) is taken from nobody, the owner and the right digest too, in a place or a pick, at Start and at the brief: refused before anything is read", async () => {
    const pick = (place: string) => ({ kind: "OWN_VIEW" as const, suggestion_id: null, place, text: "Eighteen hours." });
    const NEEDS = { error: "PUBLIC_DIG_NEEDS_A_PATH", message: "PUBLIC_DIG_NEEDS_A_PATH" };
    for (const setup of [{}, { holds: true }, { public: false }] as const) {
      const h = apiOver(setup);
      for (const body of [{ parent: { parent_run_id: RUN, places: [POINT], mode: "quick" } }, { parent: { parent_run_id: RUN, places: ["w"], mode: "quick", picks: [pick(POINT)] } },
        { parent: { parent_run_id: RUN, places: [POINT, "w"], mode: "quick" } }, { parent: { parent_run_id: RUN, places: [POINT], mode: "quick", keep_private: true } },
        { public_parent: { public_ref: PAGE_REF, places: [POINT], mode: "quick" } }, { public_parent: { public_ref: PAGE_REF, places: ["w"], mode: "quick", picks: [pick(POINT)] } },
        { public_parent: { public_ref: PAGE_REF, places: [POINT], mode: "quick", keep_private: true } }]) {
        const sent = await h.send(body);
        expect([sent.statusCode, sent.json()], JSON.stringify([setup, body])).toEqual([400, NEEDS]);
      }
      for (const body of [{ parent_run_id: RUN, place: POINT }, { public_ref: PAGE_REF, place: POINT }, { public_ref: PAGE_REF, place: POINT, keep_private: true }]) {
        const sent = await h.brief(body);
        expect([sent.statusCode, sent.json()], JSON.stringify([setup, body])).toEqual([400, NEEDS]);
      }
      h.untouched();
      expect(h.reads).toEqual([]);
      await h.api.close();
    }
  });
});

describe("anybody signed in digs an open point from the public page (Task 31f)", () => {
  const page = pageWith(PLACED);
  /** Somebody else's debate, unless said otherwise: no answer of their own to count. */
  const reader = (setup: Setup = {}) => apiOver({ own: null, page, ...setup });
  const press = (h: ReturnType<typeof apiOver>, place: string, over: Record<string, unknown> = {}) => h.send({ public_parent: { public_ref: PAGE_REF, places: [place], mode: "quick", ...over } });

  it("on every plan, a point of a path and one of none: a public dig on the page, as a dig on a card is; it works for the page, names nothing of anybody's notebook, and its text is judged as public", async () => {
    for (const plan of ["FREE", "PLUS"] as const) for (const [text, ref] of [[SHOWN, "b1"], [SHOWN_CONFLICT, POINT_REF]] as const) {
      const h = reader({ plan });
      const sent = await press(h, onPage(text));
      expect(sent.statusCode, sent.body).toBe(202);
      const held = ref === POINT_REF;
      expect(h.holds.map((one) => one.positionRefs), text).toEqual(held ? [[POINT_REF]] : []);
      expect(h.publicJoins, text).toEqual([expect.objectContaining(held ? { positionRefs: [POINT_REF] } : { positionRef: "b1" })]);
      expect(h.tails[0]![1], text).toEqual({ digLevel: 1, ...(held ? { runId: h.holds[0]!.runId } : {}), rootResult: true, onPage: true });
      expect(h.checked[0]![1]).toMatchObject({ textGoesPublic: true });
      expect([h.joins, h.links]).toEqual([[], []]);
      // No answer of anybody's own was read for it.
      expect(h.reads).not.toContain("answer");
      expect(h.submitted[0]!.public_parent!.places).toEqual([onPage(text)]);
      await h.api.close();
    }
  });

  it("the same place, two lists: from the author's own page it counts the author's, from the public page the page's; there the author digs publicly like anybody, also when their own page holds a private dig", async () => {
    expect([OPEN[3]!.text, PLACED.open[3]!.text]).toEqual([FINDING, LAST]);
    const h = apiOver({ page });
    expect((await h.ask("eg:first:3", { only_you: true })).statusCode).toBe(202);
    expect([h.publicJoins, h.joins.map((join) => join.places)]).toEqual([[], [["eg:first:3", "path:b2"]]]);
    await h.api.close();
    for (const holds of [false, true, "FAILS"] as const) {
      const own = apiOver({ page, holds });
      expect((await press(own, "eg:first:3")).statusCode, String(holds)).toBe(202);
      expect([own.joins, own.publicJoins]).toEqual([[], [expect.objectContaining({ positionRef: "b1" })]]);
      expect((await own.brief({ public_ref: PAGE_REF, place: "eg:first:3" })).statusCode).toBe(200);
      expect(own.seen[0]!.point.text).toBe(LAST);
      await own.api.close();
    }
  });

  it("out of date or made up: gone, at the brief as at Start; nothing is asked, held, started or charged", async () => {
    const older = "eg:c6000000-0000-4000-8000-000000000001:0";
    for (const [setup, place] of [[{}, "eg:first:2"], [{}, "eg:first:99"], [{}, older], [{}, "eg:first:01"], [{ page: pageWith() }, "eg:first:0"], [{ page: pageWith(null) }, "eg:first:0"],
      [{ page: pageWith({ harm: false, corrected: { answer: [SHOWN], details: [] } }) }, "eg:first:0"]] as ReadonlyArray<readonly [Setup, string]>) {
      const h = reader(setup);
      for (const sent of [await press(h, place), await h.brief({ public_ref: PAGE_REF, place })]) expect([sent.statusCode, sent.json()], JSON.stringify([Object.keys(setup), place])).toEqual([400, GONE]);
      h.untouched();
      await h.api.close();
    }
  });

  it("comes alone: with a pick, a second place or under a dig of the page it is refused; and nothing is put together from it", async () => {
    const pick = { kind: "OWN_VIEW" as const, suggestion_id: null, place: "eg:first:0", text: "Mine." };
    for (const [over, error] of [[{ picks: [pick] }, "DIG_PICKS_ONE_PATH"], [{ places: ["eg:first:0", "w"] }, "DIG_PICKS_ONE_PATH"], [{ places: ["w"], picks: [pick] }, "DIG_PICKS_ONE_PATH"],
      [{ dig_ref: "77777777-7777-4777-8777-777777777777" }, DIG_OPEN_POINT_GONE]] as const) {
      const h = reader();
      const sent = await press(h, "eg:first:0", over);
      expect([sent.statusCode, (sent.json() as { error: string }).error], JSON.stringify(over)).toEqual([400, error]);
      h.untouched();
      await h.api.close();
    }
  });

  it("somebody digs it already, before the press or in the same second: told so, and nothing of the dig is started or charged", async () => {
    for (const setup of [{ states: { [POINT_REF]: "DIGGING" } }, { hold: "DIGGING" }] as const satisfies readonly Setup[]) {
      const h = reader(setup);
      const sent = await press(h, onPage(SHOWN_CONFLICT));
      expect([sent.statusCode, sent.json()], JSON.stringify(setup)).toEqual([409, { error: "PUBLIC_DIG_CARD_DIGGING", message: "PUBLIC_DIG_CARD_DIGGING" }]);
      expect([h.submitted, h.publicJoins, h.joins, h.links]).toEqual([[], [], [], []]);
      await h.api.close();
    }
  });

  it("the brief is written from the page, signed for that place and page, and never vouches that nothing was typed, so the dig always has its check; on a card and a path it vouches as before", async () => {
    const slotsOf = async (h: ReturnType<typeof apiOver>, place: string) => {
      const sent = await h.brief({ public_ref: PAGE_REF, place });
      expect(sent.statusCode, sent.body).toBe(200);
      const answer = DigBriefResponseSchema.parse(sent.json());
      if (answer.source !== "AI" || answer.words_ref === undefined) throw new Error("a signed brief was expected");
      const bound = { ownerScope: `owner:${OWNER}`, parentRunId: RUN, place, publicationRef: PAGE_REF };
      expect(digBriefLineHashes(KEY, bound, answer.words_ref, new Date()), place).not.toBeNull();
      return digBriefSlotsOf(KEY, bound, answer.words_ref, new Date());
    };
    for (const [setup, text, point] of [[{}, SHOWN, { kind: "STILL_ARGUED", text: SHOWN, under: "PAGE-PATH-ONE." }], [{}, SHOWN_CONFLICT, { kind: "OPEN_POINT", text: SHOWN_CONFLICT, under: null }],
      [{ page: { ...pageWithItsPath(), end_game: PLACED } }, SHOWN_CONFLICT, { kind: "OPEN_POINT", text: SHOWN_CONFLICT, under: null }]] as const) {
      const h = reader(setup);
      expect(await slotsOf(h, onPage(text)), text).toBeNull();
      expect(h.seen[0]!.point).toMatchObject(point);
      for (const own of [FINDING, OWN_CONFLICT]) expect(JSON.stringify(h.seen)).not.toContain(own);
      await h.api.close();
    }
    const h = reader();
    for (const place of ["w", "o:0", "path:b1"]) expect(await slotsOf(h, place), place).not.toBeNull();
    await h.api.close();
  });

  it("kept private, on a paid plan: on their own copy, from the place of the page's list; a copy whose answer does not show the point says so, and Free is refused", async () => {
    const kept = async (h: ReturnType<typeof apiOver>, text: string) => [await press(h, onPage(text), { keep_private: true }), await h.brief({ public_ref: PAGE_REF, place: onPage(text), keep_private: true })] as const;
    const without = publicEndGame({ open: PUBLIC.open.filter((item) => item.text !== SHOWN && item.text !== SHOWN_CONFLICT) });
    for (const [text, ref] of [[SHOWN, "b1"], [SHOWN_CONFLICT, POINT_REF]] as const) {
      for (const copy of [undefined, { endGame: PUBLIC }] as const) {
        const h = reader(copy === undefined ? {} : { copy });
        const [asked, briefed] = await kept(h, text);
        expect([asked.statusCode, briefed.statusCode], `${asked.body} ${briefed.body}`).toEqual([202, 200]);
        expect(h.reserved).toEqual([expect.objectContaining({ publicationRef: PAGE_REF, parentRunId: RUN, positionRef: ref })]);
        expect([h.publicJoins, h.holds]).toEqual([[], []]);
        expect(h.tails[0]![1]).toMatchObject({ rootResult: true, onPage: true });
        expect(h.seen[0]!.point.text).toBe(text);
        await h.api.close();
      }
      for (const [setup, status, error] of [[{ copy: { endGame: without } }, 409, "KEEP_PRIVATE_PLACE_NEWER"], [{ plan: "FREE" }, 403, "KEEP_PRIVATE_NEEDS_PAID_PLAN"]] as const) {
        const h = reader(setup);
        for (const sent of await kept(h, text)) expect([sent.statusCode, (sent.json() as { error: string }).error], text).toEqual([status, error]);
        h.untouched();
        await h.api.close();
      }
    }
  });

  it("nobody signed in: refused as every dig of a page is, and nothing is read", async () => {
    const h = reader();
    const sent = await h.api.inject({ method: "POST", url: "/v1/asks/dig-brief", headers: { origin: TEST_APP_ORIGIN }, payload: { public_ref: PAGE_REF, place: "eg:first:0" } });
    expect(sent.statusCode).toBe((await h.api.inject({ method: "POST", url: "/v1/asks/dig-brief", headers: { origin: TEST_APP_ORIGIN }, payload: { public_ref: PAGE_REF, place: "w" } })).statusCode);
    expect(sent.statusCode).toBeGreaterThanOrEqual(400);
    h.untouched();
    expect(h.reads).toEqual([]);
    await h.api.close();
  });
});

describe("an open point of a person's own private copy (Task 31g)", () => {
  const VERSION = "77777777-7777-4777-8777-777777777777";
  const [ON_COPY, ON_COPY_CONFLICT] = ["On my copy: whether malt keeps it soft.", "On my copy: two digs disagree on the honey."] as const;
  /** The copy's own answer, a version of its own, as its page reads it: a point of a path, one of none, one settled. */
  const MINE = pageEndGame({ open: [{ text: ON_COPY_CONFLICT, mark: "STILL_OPEN", would_change: null, dig_place: `eg:${VERSION}:0`, dig_lands_on: publicAddedPathRefOf(publicOpenPointPlaceOf(ON_COPY_CONFLICT)) as `added:${string}` },
    { text: ON_COPY, mark: "NOT_CHECKED", would_change: null, dig_place: `eg:${VERSION}:1`, dig_lands_on: "b1" }, { text: SETTLED, mark: "SETTLED_LEFT_OUT", would_change: null }] });
  const mine = (index: number, version = VERSION) => `eg:${version}:${String(index)}`;
  const person = (setup: Setup = {}) => apiOver({ own: null, page: pageWith(PLACED), copy: { endGame: MINE }, ...setup });
  type Harness = ReturnType<typeof apiOver>;
  const kept = async (h: Harness, place: string, over: Record<string, unknown> = {}) => [
    await h.send({ public_parent: { public_ref: PAGE_REF, places: [place], mode: "quick", keep_private: true, ...over } }), await h.brief({ public_ref: PAGE_REF, place, keep_private: true })] as const;
  const readCopy = async (h: Harness, query: string) => (await h.api.inject({ method: "GET", url: `/v1/account/private-copies/${PAGE_REF}/debate${query}`, headers: HEADERS })).json() as { debate: PublicDebate };

  it("the copy's page says where a dig on each of its own open points starts, only to a page that knows such places; the list of copies never does", async () => {
    const h = person();
    expect((await readCopy(h, "?reads_points=1")).debate.end_game).toEqual(MINE);
    const older = await readCopy(h, "");
    expect(older.debate).toEqual(withoutOpenPlaces(pageWith(MINE)));
    expect(JSON.stringify([older, (await h.api.inject({ method: "GET", url: "/v1/account/private-copies", headers: HEADERS })).json()])).not.toMatch(/dig_place|dig_lands_on/u);
    await h.api.close();
  });

  it("dug from the copy's page: its words, its path and its name are the copy's, and nothing of it goes to the public page, holds anything there or is judged as public", async () => {
    for (const [index, text, ref] of [[0, ON_COPY_CONFLICT, publicAddedPathRefOf(publicOpenPointPlaceOf(ON_COPY_CONFLICT))], [1, ON_COPY, "b1"]] as const) {
      // Somebody digging, or having dug, the same name on the public page is nothing to a copy: nobody else digs there.
      const h = person({ states: { [ref!]: "DIGGING" } });
      const [asked, briefed] = await kept(h, mine(index));
      expect([asked.statusCode, briefed.statusCode], `${asked.body} ${briefed.body}`).toEqual([202, 200]);
      expect(asked.json()).toMatchObject({ on_private_copy: { private_copy: true } });
      expect(h.reserved).toEqual([expect.objectContaining({ publicationRef: PAGE_REF, parentRunId: RUN, positionRef: ref })]);
      expect([h.publicJoins, h.holds, h.joins]).toEqual([[], [], []]);
      expect(h.tails[0]![1]).toMatchObject({ rootResult: true, onPage: true });
      expect(h.checked[0]![1]).not.toMatchObject({ textGoesPublic: true });
      // The brief is written from the copy's own list, signed for that copy, and never vouches that nothing was typed.
      expect(h.seen[0]!.point.text).toBe(text);
      const answer = DigBriefResponseSchema.parse(briefed.json());
      if (answer.source !== "AI" || answer.words_ref === undefined) throw new Error("a signed brief was expected");
      const forCopy = { ownerScope: `owner:${OWNER}`, parentRunId: RUN, place: mine(index), publicationRef: PAGE_REF, copy: { copyId: COPY_ID, version: 1, restsOnSeq: 0, textRevision: 1 } } as never;
      expect(digBriefLineHashes(KEY, forCopy, answer.words_ref, new Date())).not.toBeNull();
      expect(digBriefSlotsOf(KEY, forCopy, answer.words_ref, new Date())).toBeNull();
      expect(digBriefLineHashes(KEY, { ownerScope: `owner:${OWNER}`, parentRunId: RUN, place: mine(index), publicationRef: PAGE_REF }, answer.words_ref, new Date())).toBeNull();
      await h.api.close();
    }
  });

  it("the version in the place says whose list it counts: the public page's own version counts the page's, and that point must stand on the copy too", async () => {
    const both = pageEndGame({ open: [...MINE.open.slice(0, 2), { text: SHOWN, mark: "STILL_OPEN", would_change: null, dig_place: mine(2), dig_lands_on: "b1" }] });
    const h = person({ copy: { endGame: both } });
    const [asked, briefed] = await kept(h, onPage(SHOWN));
    expect([asked.statusCode, briefed.statusCode], `${asked.body} ${briefed.body}`).toEqual([202, 200]);
    expect([h.reserved, h.seen[0]!.point.text]).toEqual([[expect.objectContaining({ positionRef: "b1" })], SHOWN]);
    await h.api.close();
    const without = person();
    for (const sent of await kept(without, onPage(SHOWN))) expect([sent.statusCode, (sent.json() as { error: string }).error]).toEqual([409, "KEEP_PRIVATE_PLACE_NEWER"]);
    without.untouched();
    await without.api.close();
  });

  it("the point's own path is on the copy already (an earlier dig of theirs): the next dig lands on that path", async () => {
    const ref = publicAddedPathRefOf(publicOpenPointPlaceOf(ON_COPY_CONFLICT))!;
    const base = pageWithItsPath();
    const h = person({ copyPage: { ...base, contributions: base.contributions!.map((one) => ({ ...one, position_ref: ref })), end_game: MINE } });
    expect((await kept(h, mine(0)))[0].statusCode).toBe(202);
    expect(h.reserved).toEqual([expect.objectContaining({ positionRef: ref })]);
    await h.api.close();
  });

  it("gone, settled, or of a version neither shows: out of date; beside anything else: refused; and nothing is asked, reserved, started or charged", async () => {
    for (const place of [mine(99), mine(2), mine(0, "88888888-8888-4888-8888-888888888888"), "eg:first:99"]) {
      const h = person();
      for (const sent of await kept(h, place)) expect([sent.statusCode, sent.json()], place).toEqual([400, GONE]);
      h.untouched();
      await h.api.close();
    }
    const h = person();
    for (const over of [{ dig_ref: COPY_DIG }, { places: [mine(0), "w"] }]) {
      const sent = await h.send({ public_parent: { public_ref: PAGE_REF, places: [mine(0)], mode: "quick", keep_private: true, ...over } });
      expect(sent.statusCode, JSON.stringify(over)).toBe(400);
    }
    h.untouched();
    await h.api.close();
  });

  it("without the box, from anybody without such a copy, on Free, and on a copy that cannot be read or is closed: never public instead, each with its own code", async () => {
    const h = person();
    expect((await h.send({ public_parent: { public_ref: PAGE_REF, places: [mine(0)], mode: "quick" } })).json()).toEqual(GONE);
    expect((await h.brief({ public_ref: PAGE_REF, place: mine(0) })).json()).toEqual(GONE);
    h.untouched();
    await h.api.close();
    for (const [setup, status, error] of [[{ copy: undefined }, 400, DIG_OPEN_POINT_GONE], [{ plan: "FREE" }, 403, "KEEP_PRIVATE_NEEDS_PAID_PLAN"],
      [{ copy: "UNREAD" }, 503, "PRIVATE_COPY_UNAVAILABLE"], [{ copyState: "UNDER_REVIEW" }, 409, "KEEP_PRIVATE_DEBATE_HIDDEN"]] as ReadonlyArray<readonly [Setup, number, string]>) {
      const one = person(setup);
      for (const sent of await kept(one, mine(0))) expect([sent.statusCode, (sent.json() as { error: string }).error], JSON.stringify(setup)).toEqual([status, error]);
      one.untouched();
      await one.api.close();
    }
  });

  it("changed on the public page since the copy was made: the reservation's own refusal, before any charge", async () => {
    const h = person({ reservation: "NEWER_THAN_COPY" });
    for (const sent of await kept(h, mine(0))) expect([sent.statusCode, (sent.json() as { error: string }).error]).toEqual([409, "KEEP_PRIVATE_PLACE_NEWER"]);
    expect([h.submitted, h.checked, h.seen, h.publicJoins]).toEqual([[], [], [], []]);
    await h.api.close();
  });
});

describe("the brief takes the same side", () => {
  const signed = async (h: ReturnType<typeof apiOver>, payload: Record<string, unknown>) => {
    const sent = await h.brief(payload);
    expect(sent.statusCode, sent.body).toBe(200);
    const answer = DigBriefResponseSchema.parse(sent.json());
    if (answer.source !== "AI" || answer.words_ref === undefined) throw new Error("a signed brief was expected");
    return answer.words_ref;
  };
  const binding = (place: string, publicationRef: string | null) => ({ ownerScope: `owner:${OWNER}`, parentRunId: RUN, place, publicationRef });

  it("a public point: the page's words alone, found by its text and not by its number there; signed for that place and that page, vouching for nothing typed", async () => {
    const h = apiOver();
    const ref = await signed(h, { parent_run_id: RUN, place: at(LAST) });
    // The last point is number 5 in the owner's list and number 3 in the page's.
    expect(h.seen[0]!.point).toMatchObject({ kind: "STILL_ARGUED", text: LAST, under: "PAGE-PATH-ONE." });
    expect(h.seen[0]!.beside).toMatchObject({ under: "PATH", other_points: [{ kind: "STILL_ARGUED", text: SHOWN }] });
    for (const own of [FINDING, OWN_CONFLICT]) expect(JSON.stringify(h.seen)).not.toContain(own);
    expect(digBriefLineHashes(KEY, binding(at(LAST), PAGE_REF), ref, new Date())).not.toBeNull();
    expect(digBriefLineHashes(KEY, binding(at(LAST), null), ref, new Date())).toBeNull();
    expect(digBriefSlotsOf(KEY, binding(at(LAST), PAGE_REF), ref, new Date())).toBeNull();
    await h.api.close();
  });

  it("a public point of no path: the page's own words, called what it is, under nothing; signed for its place on that page, vouching for nothing typed", async () => {
    const h = apiOver();
    const ref = await signed(h, { parent_run_id: RUN, place: at(SHOWN_CONFLICT) });
    expect(h.seen[0]!.point).toMatchObject({ kind: "OPEN_POINT", text: SHOWN_CONFLICT, under: null });
    for (const own of [FINDING, OWN_CONFLICT]) expect(JSON.stringify(h.seen)).not.toContain(own);
    expect(digBriefLineHashes(KEY, binding(at(SHOWN_CONFLICT), PAGE_REF), ref, new Date())).not.toBeNull();
    expect(digBriefSlotsOf(KEY, binding(at(SHOWN_CONFLICT), PAGE_REF), ref, new Date())).toBeNull();
    await h.api.close();
  });

  it("a point only they see: their own answer, signed for a private dig", async () => {
    for (const [setup, text] of [[{}, FINDING], [{ holds: true }, FINDING], [{ holds: true }, SHOWN]] as const) {
      const h = apiOver(setup);
      const ref = await signed(h, { parent_run_id: RUN, place: at(text) });
      expect(h.seen[0]!.point.text).toBe(text);
      expect(JSON.stringify(h.seen)).not.toContain("PAGE-");
      expect(digBriefLineHashes(KEY, binding(at(text), null), ref, new Date())).not.toBeNull();
      expect(digBriefLineHashes(KEY, binding(at(text), PAGE_REF), ref, new Date())).toBeNull();
      await h.api.close();
    }
  });

  it("every place whose dig goes public is prepared from the page, never from the owner's own answer; a path left out before Start keeps the own list", async () => {
    for (const [place, words] of [["path:b1", "PAGE-PATH-ONE."], ["w", "PAGE-CHANGE."], ["o:0", "PAGE-OBJECTION."]] as const) {
      const h = apiOver();
      const ref = await signed(h, { parent_run_id: RUN, place });
      expect(h.seen[0]!.point.text).toBe(words);
      expect(digBriefSlotsOf(KEY, binding(place, PAGE_REF), ref, new Date())).toBeNull();
      await h.api.close();
      // Stays private: the same place on a page that holds a private dig is prepared from their own answer, signed for no page.
      const mine = apiOver({ holds: true });
      const own = await signed(mine, { parent_run_id: RUN, place });
      expect(JSON.stringify(mine.seen)).not.toContain("PAGE-");
      expect(digBriefLineHashes(KEY, binding(place, null), own, new Date())).not.toBeNull();
      expect(digBriefLineHashes(KEY, binding(place, PAGE_REF), own, new Date())).toBeNull();
      await mine.api.close();
    }
    const own = answerWith();
    const more = { more_id: "more-kp07", title: "Yeast", question: "Which yeast?", is_new: false };
    const h = apiOver({ own: { ...own, branches: { ...own.branches!, more: [more] } } });
    await signed(h, { parent_run_id: RUN, place: "more-kp07" });
    expect(h.seen[0]!.point).toMatchObject({ kind: "LEFT_OUT_PATH", text: "Which yeast?" });
    await h.api.close();
  });

  it("a point that is there no more: refused as its dig would be; one whose side cannot be told now: an error, to be tried again; no AI asked", async () => {
    for (const [setup, place] of [[{}, "eg:first:99"], [{}, at(SETTLED)]] as const) {
      const h = apiOver(setup);
      const sent = await h.brief({ parent_run_id: RUN, place });
      expect([sent.statusCode, sent.json()], JSON.stringify([setup, place])).toEqual([400, GONE]);
      h.untouched();
      await h.api.close();
    }
    for (const setup of FOR_NOW) {
      const h = apiOver(setup);
      expect((await h.brief({ parent_run_id: RUN, place: at(SHOWN) })).statusCode, JSON.stringify(setup)).toBe(500);
      h.untouched();
      await h.api.close();
    }
    for (const [setup, status, body] of NEVER) {
      const h = apiOver(setup);
      const sent = await h.brief({ parent_run_id: RUN, place: at(SHOWN) });
      expect([sent.statusCode, sent.json()], JSON.stringify(setup)).toEqual([status, body]);
      h.untouched();
      await h.api.close();
    }
  });
});

describe("keep this dig private, on a point the public page shows", () => {
  const without = publicEndGame({ open: PUBLIC.open.filter((item) => item.text !== SHOWN) });
  const kept = (h: ReturnType<typeof apiOver>, text: string) => Promise.all([h.ask(at(text), { keep_private: true }), h.brief({ public_ref: PAGE_REF, place: at(text), keep_private: true })]);

  it("with no copy yet, or a copy whose own answer shows the point: started on the copy, briefed from it", async () => {
    // On the copy the point stands at another number, in a list of its own.
    for (const copy of [undefined, { endGame: publicEndGame({ open: [...PUBLIC.open].reverse() }) }] as const) {
      const h = apiOver(copy === undefined ? {} : { copy });
      const [asked, briefed] = await kept(h, SHOWN);
      expect([asked.statusCode, briefed.statusCode], `${asked.body} ${briefed.body}`).toEqual([202, 200]);
      expect(h.reserved).toEqual([expect.objectContaining({ publicationRef: PAGE_REF, parentRunId: RUN, positionRef: "b1" })]);
      expect(h.publicJoins).toEqual([]);
      expect(h.tails[0]![1]).toMatchObject({ rootResult: true, onPage: true });
      expect(h.tails[0]![1]).not.toHaveProperty("openPoint");
      expect(h.seen[0]!.point).toMatchObject({ text: SHOWN, under: "PAGE-PATH-ONE." });
      await h.api.close();
    }
  });

  it("a point of no path is kept on the copy under its own name, holds nothing of the page, and is briefed as what it is", async () => {
    const h = apiOver();
    const [asked, briefed] = await kept(h, SHOWN_CONFLICT);
    expect([asked.statusCode, briefed.statusCode], `${asked.body} ${briefed.body}`).toEqual([202, 200]);
    expect(h.reserved).toEqual([expect.objectContaining({ publicationRef: PAGE_REF, parentRunId: RUN, positionRef: POINT_REF })]);
    expect([h.holds, h.publicJoins, h.links]).toEqual([[], [], []]);
    expect(h.seen[0]!.point).toMatchObject({ kind: "OPEN_POINT", text: SHOWN_CONFLICT, under: null });
    await h.api.close();
  });

  it("a copy whose answer does not show it: the sentence made for that, nothing reserved; a copy that cannot be read: try again", async () => {
    for (const [copy, status, error] of [[{ endGame: without }, 409, "KEEP_PRIVATE_PLACE_NEWER"], [{ endGame: null }, 409, "KEEP_PRIVATE_PLACE_NEWER"]] as const) {
      const h = apiOver({ copy });
      for (const sent of await kept(h, SHOWN)) expect([sent.statusCode, (sent.json() as { error: string }).error]).toEqual([status, error]);
      h.untouched();
      await h.api.close();
    }
    const h = apiOver({ copy: "UNREAD" });
    const asked = await h.ask(at(SHOWN), { keep_private: true });
    expect([asked.statusCode, (asked.json() as { error: string }).error]).toEqual([503, "PRIVATE_COPY_UNAVAILABLE"]);
    h.untouched();
    await h.api.close();
  });

  it("on a page that holds a private dig the box has no place, nor on a point the page does not show, nor for anyone but the author: gone", async () => {
    for (const [setup, text] of [[{ holds: true }, SHOWN], [{ holds: true }, FINDING], [{}, FINDING], [{ own: null }, SHOWN]] as ReadonlyArray<readonly [Setup, string]>) {
      const h = apiOver(setup);
      for (const sent of await kept(h, text)) expect([sent.statusCode, sent.json()], JSON.stringify([setup, text])).toEqual([400, GONE]);
      h.untouched();
      await h.api.close();
    }
    const unknown = apiOver({ target: null });
    expect((await unknown.brief({ public_ref: PAGE_REF, place: at(SHOWN), keep_private: true })).json()).toEqual(GONE);
    await unknown.api.close();
  });

  it("the brief of a dig kept private, when the point's side cannot be told now: try again, never out of date; a page that can never be read: as any dig of it", async () => {
    const asked = async (setup: Setup) => {
      const h = apiOver(setup);
      const sent = await h.brief({ public_ref: PAGE_REF, place: at(SHOWN), keep_private: true });
      h.untouched();
      await h.api.close();
      return sent;
    };
    for (const setup of FOR_NOW) {
      const sent = await asked(setup);
      expect([sent.statusCode, sent.json()], JSON.stringify(setup)).toEqual([503, expect.objectContaining({ error: "PRIVATE_COPY_UNAVAILABLE" })]);
    }
    for (const [setup, status, body] of NEVER) {
      const sent = await asked(setup);
      expect([sent.statusCode, sent.json()], JSON.stringify(setup)).toEqual([status, body]);
    }
  });

  it("under one of their own digs of the copy, which has no answer of its own: gone, never a dig on the wrong path", async () => {
    const h = apiOver({ copy: { endGame: PUBLIC } });
    const sent = await h.brief({ parent_run_id: COPY_DIG, place: at(SHOWN) });
    expect([sent.statusCode, sent.json()]).toEqual([400, GONE]);
    h.untouched();
    await h.api.close();
  });
});

/* The review of the whole, 25 Dec 2026 (C-2). */
describe("the checks Start made for a press that lost", () => {
  it("are the site's own cost, recorded as it, when somebody else has the point or the page went away meanwhile; a press that starts its dig pays its own", async () => {
    for (const [hold, status, whose] of [["DIGGING", 409, "SITE"], ["NOT_PUBLIC", 404, "SITE"], ["HELD", 202, "PERSON"]] as const) {
      const counted: ("PERSON" | "SITE")[] = [];
      const h = apiOver({ hold, counted });
      const sent = await h.ask(at(SHOWN_CONFLICT));
      expect([sent.statusCode, h.checked.length, counted], hold).toEqual([status, 1, [whose]]);
      await h.api.close();
    }
  });
});
