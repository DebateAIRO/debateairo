import { describe, expect, it, vi } from "vitest";
import { buildApi, type AskApplication } from "@debateai/api";
import {
  DIG_FREE_PICKS_MAX, DIG_LEVEL_MAX, DIG_PICKS_ONE_PATH, DigFreePicksMaxSchema, DigPicksOnePathSchema, DigTooDeepSchema,
  FREE_DIG_PICKS_MAX, openQuestionPickOf, type AskParent, type AskRequest, type DigLinkRecordRequest
} from "@debateai/contract";
import {
  admitDig, digPathIndexOf, digPicksOnOnePath, joinAtStart, type DigJoinOutcome, type DigJoinPort
} from "../../apps/api/src/dig-admission.js";
import type { AccountMemoryStore } from "../../apps/api/src/account-memory.js";
import type { AskRoomReader, RoomQuestion } from "../../apps/api/src/ask-room.js";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";

/**
 * Plan 2026-10-30 dig-model revision, task W3-2 — A DIG'S ADMISSION AND ITS LEVEL. A dig of a debate at level 9 is
 * level 10, the deepest, and is admitted; a dig of a level-10 debate would be level 11 and is refused 409 DIG_TOO_DEEP
 * before anything is charged (the question check, a paid site call, is never asked; nothing is submitted). Picks stay
 * on one path (owner Q-D1); Free combines at most 3. The dig's run is created with its own row (0171: what keeps it a
 * dig, never published, written by the statement that creates the run), then it joins its parent's investigation,
 * reopening it when it was closed. (The dig level is how many digs sit above a debate, never how far one debate's tree
 * grows.)
 */

const IDENTITY = testHttpIdentity("dig-admission-level");
const OWNER_REF = IDENTITY.authenticated.ownerRef;
const HEADERS = testSessionHeaders(IDENTITY, true);
const PARENT = "22222222-2222-4222-8222-222222222222";
const CHILD = "33333333-3333-4333-8333-333333333333";

const parentOf = (overrides: Partial<AskParent> = {}): AskParent => ({
  parent_run_id: PARENT, places: ["path:pos-a"], mode: "quick",
  picks: [{ kind: "OWN_VIEW", suggestion_id: null, place: "path:pos-a", text: "Rent in Munich eats most of the difference." }],
  ...overrides
});
const askOf = (parent: AskParent | undefined, planTier: "free" | "premium" = "premium") => ({
  question_line: "Should I move from Cluj to Munich as a nurse? Dig: rent in Munich.",
  risk_tier: "casual", tier_source: "ASKER", tier_provenance_ref: "asker-declaration:test",
  composition_budget_tier: "low", plan_tier: planTier, depth_params: { depth: 1 },
  decision_scope: "test-layer scope", as_of: "2026-10-31T00:00:00.000Z", steering_presets: [], steering_annotations: [],
  ...(parent === undefined ? {} : { parent })
});

/**
 * The account-memory store as the database answers (0131): a link asks both runs, as the join does, so it is NOT_OWNED whenever the join was. Every
 * method the route calls on it is named in `calls`, so a write the route makes after the submit shows (0171: a dig's own row is the run's creation's,
 * never the route's).
 */
function memoryOf(calls: string[], joinOutcome: DigJoinOutcome) {
  const links: Array<readonly [string, string, DigLinkRecordRequest]> = [];
  const accountMemory = new Proxy({}, {
    get: (_target, name) => async (...values: unknown[]) => {
      calls.push(`memory ${String(name)}`);
      if (name !== "recordDigLink") return null;
      links.push(values as unknown as readonly [string, string, DigLinkRecordRequest]);
      return joinOutcome === "NOT_OWNED" ? "NOT_OWNED" as const : "RECORDED" as const;
    }
  }) as unknown as AccountMemoryStore;
  return { accountMemory, links };
}

function apiWith(level: number | null, askRoom?: AskRoomReader, joinOutcome: DigJoinOutcome = "JOINED", rootResult?: boolean | Error) {
  const submitted: AskRequest[] = [];
  /** What each submit was handed after the ask (the hand-over, then what the route's admission read of a dig). */
  const tails: unknown[][] = [];
  const resultReads: string[] = [];
  const checked: string[] = [];
  const joins: Parameters<DigJoinPort["join"]>[0][] = [];
  const calls: string[] = [];
  const { accountMemory, links } = memoryOf(calls, joinOutcome);
  const application = {
    submit: async (ask: AskRequest, ...rest: unknown[]) => { submitted.push(ask); tails.push(rest.slice(2)); calls.push("submit");
      return { run_ref: CHILD, status: "QUEUED" as const }; }
  } as unknown as AskApplication;
  const api = buildApi({
    application, sessions: testSessionApplication([IDENTITY]), allowedOrigin: TEST_APP_ORIGIN, ...(askRoom === undefined ? {} : { askRoom }),
    questionCheck: { check: async (question: string) => { checked.push(question); return { outcome: "PASS" as const }; } },
    digModel: {
      readDigLevel: async (ownerRef: string, runId: string) => ownerRef === OWNER_REF && runId === PARENT ? level : null,
      readPause: async () => null, resume: async () => "NOT_OWNED" as const,
      ...(rootResult === undefined ? {} : { readDigRootHasEndGame: async (runId: string) => { resultReads.push(runId);
        if (rootResult instanceof Error) throw rootResult;
        return rootResult; } })
    },
    investigations: {
      join: async (input) => { joins.push(input); calls.push("join"); return { outcome: joinOutcome, investigationId: "inv-1", digLevel: (level ?? 0) + 1 }; },
      reopen: async () => { calls.push("reopen"); return "REOPENED" as const; }
    },
    accountMemory
  });
  return { api, submitted, checked, joins, links, calls, tails, resultReads };
}

/** A question the page itself shows as still open under its path. */
const OPEN_QUESTION = "Whether rents fall by spring.";

const PUBLIC_REF = "44444444-4444-4444-8444-444444444444";
const PUBLIC_ROOT = "55555555-5555-4555-8555-555555555555";
/** A dig the page shows, by its page reference, and its own run. */
const PAGE_DIG = "66666666-6666-4666-8666-666666666666";
const PAGE_DIG_RUN = "77777777-7777-4777-8777-777777777777";
/**
 * The debates that have an end game, for an API that reads it; `target`: which debate the page's first is cannot be read (FAILS), or is not
 * found (NONE); `treeFails`: on which page a debate stands cannot be read.
 */
type PageRoot = Readonly<{ has: readonly string[]; target?: "FAILS" | "NONE"; treeFails?: true }>;
/** The lines written when a dig's price could not read its root. */
const toldOf = (errors: { readonly mock: { readonly calls: readonly (readonly unknown[])[] } }): string[] =>
  errors.mock.calls.map((call) => String(call[0])).filter((line) => line.includes("api.dig.root_result_unread"));
const publicParentOf = () => ({ public_ref: PUBLIC_REF, places: ["path:pos-a"], mode: "quick" as const,
  picks: [{ kind: "OWN_VIEW" as const, suggestion_id: null, place: "path:pos-a", text: "Rent in Munich eats most of the difference." }] });
/**
 * A dig on a public debate, through the asks route: the page's public parent is admitted (it shows path pos-a, at level 1), and the public tree's
 * join answers `joined` (or throws, a store that failed). Only the public tree is wired, as for a stranger's dig.
 */
function publicApiWith(joined: string | Error, page?: PageRoot, ownPage?: "LEFT_OUT") {
  const calls: string[] = [];
  const submitted: AskRequest[] = [];
  const tails: unknown[][] = [];
  /** The debates asked whether they have an end game, and what the room was asked. */
  const rootsAsked: string[] = [];
  const asked: RoomQuestion[] = [];
  const { accountMemory } = memoryOf(calls, "JOINED");
  const application = {
    submit: async (ask: AskRequest, ...rest: unknown[]) => { submitted.push(ask); tails.push(rest.slice(2)); calls.push("submit");
      return { run_ref: CHILD, status: "QUEUED" as const }; }
  } as unknown as AskApplication;
  const api = buildApi({
    application, sessions: testSessionApplication([IDENTITY]), allowedOrigin: TEST_APP_ORIGIN, accountMemory,
    questionCheck: { check: async () => ({ outcome: "PASS" as const }) },
    publicTree: {
      pool: {} as never,
      tree: {
        readDigParent: async (publicationRef: string, digRef?: string | null) => publicationRef !== PUBLIC_REF ? null
          : (digRef ?? null) === null ? { parent_run_id: PUBLIC_ROOT, level: 1 } : digRef === PAGE_DIG ? { parent_run_id: PAGE_DIG_RUN, level: 2 } : null,
        readTreeOfRun: async (runId: string) => { if (page?.treeFails === true) throw new Error("test-layer: secret words");
          return runId === PUBLIC_ROOT ? { publication_ref: PUBLIC_REF, dig_update_id: null }
            : runId === PAGE_DIG_RUN ? { publication_ref: PUBLIC_REF, dig_update_id: PAGE_DIG } : null; },
        join: async () => { calls.push("publicJoin"); if (joined instanceof Error) throw joined; return { outcome: joined, digLevel: null }; }
      } as never,
      contributions: { recordPicks: async () => { calls.push("picks"); return "RECORDED"; } } as never,
      readPublicPageForDig: async () => ({ debate: {} as never, endGameBase: null }),
      readPublicDebate: async (publicationRef: string) => publicationRef === PUBLIC_REF
        ? { story_short: { paths: [{ position_ref: "pos-a", node_refs: [] }] },
            open_now: [{ kind: "STILL_OPEN", text: OPEN_QUESTION, would_settle: "Spring figures.", under: "pos-a", place: "open:pos-a" }],
            contributions: [{ update_ref: PAGE_DIG, dig_paths: [{ position_ref: "pos-a", points: [] }] }] } as never : null,
      ownPage: ownPage === "LEFT_OUT" ? undefined as never : { holdsPrivateDig: async () => false, standsSince: async () => null }
    },
    ...(page === undefined ? {} : {
      askRoom: { readRoom: async (question: RoomQuestion) => { asked.push(question);
        return Object.freeze({ room: "FITS" as const, scope: null, resetsAt: null, waitingRunRef: null, planId: null }); } },
      digModel: { readDigLevel: async () => 1, readPause: async () => null, resume: async () => "NOT_OWNED" as const,
        readDigRootHasEndGame: async (runId: string) => { rootsAsked.push(runId); return page.has.includes(runId); } },
      publicFlags: { repository: { open: async () => { throw new Error("no flag is raised here"); },
        readTarget: async (publicationRef: string) => { if (page.target === "FAILS") throw new Error("test-layer: secret words");
          return publicationRef === PUBLIC_REF && page.target !== "NONE" ? PUBLIC_ROOT : null; } } } as never
    })
  });
  return { api, submitted, calls, tails, rootsAsked, asked };
}

describe("the dig level at the asks route", () => {
  it("level 10 admitted: a dig of a level-9 debate is submitted and joins its parent's investigation", async () => {
    const { api, submitted, checked, joins } = apiWith(DIG_LEVEL_MAX - 1);
    const response = await api.inject({ method: "POST", url: "/v1/asks", headers: HEADERS, payload: askOf(parentOf()) });
    expect(response.statusCode).toBe(202);
    expect(submitted).toHaveLength(1);
    expect(checked).toHaveLength(1);
    expect(joins).toEqual([{ ownerRef: OWNER_REF, parentRunId: PARENT, childRunId: CHILD, places: ["path:pos-a"], mode: "quick" }]);
    await api.close();
  });

  // Security review F2 (0171): a dig is never published, and is known as one by its own row (identity.dig_run), which the statement that creates
  // its run writes (0123's writer, patched by 0171; the application marks the run a dig for an ask with a parent or a public parent). So the route
  // hands the submit the parent as it came and writes no dig row of its own after it: whatever the join then answers, NOT_OWNED among them (the
  // parent erased or no longer the account's between the admission and the join), the dig is a dig from its first statement. The join writes the
  // link when it takes; the server writes none.
  it("the route hands the submit the dig's parent, writes no dig row of its own after it, whatever the join answers, and no link", async () => {
    for (const outcome of ["JOINED", "ALREADY", "TOO_DEEP", "CONFLICT", "NOT_OWNED", "CLOSED"] as const) {
      const { api, submitted, links, calls } = apiWith(DIG_LEVEL_MAX - 1, undefined, outcome);
      const response = await api.inject({ method: "POST", url: "/v1/asks", headers: HEADERS, payload: askOf(parentOf()) });
      expect(response.statusCode, outcome).toBe(202);
      expect(submitted.map((ask) => ask.parent), outcome).toEqual([parentOf()]);
      expect(calls.slice(0, 2), outcome).toEqual(["submit", "join"]);
      expect(calls.filter((call) => call.startsWith("memory ")), outcome).toEqual([]);
      expect(links, outcome).toEqual([]);
      await api.close();
    }
  });

  // A public dig too: the submit is handed its public parent, and nothing is written for it before its public tree join, nor before the 202 that
  // says the join did not take (the page not public any more, its root made private, a race past level 10, a store that failed): that dig runs as
  // the person's own debate, and is a dig all the same by the row its run was created with.
  it("a public dig's submit is handed its public parent, and nothing is written for it before its public tree join, whatever the join answers", async () => {
    for (const joined of ["NOT_PUBLIC", "PARENT_PRIVATE", "TOO_DEEP", new Error("STORE_DOWN")] as const) {
      const label = joined instanceof Error ? joined.message : joined;
      const { api, submitted, calls } = publicApiWith(joined);
      const response = await api.inject({ method: "POST", url: "/v1/asks", headers: HEADERS,
        payload: { ...askOf(undefined), public_parent: publicParentOf() } });
      expect(response.statusCode, label).toBe(202);
      expect(response.json(), label).toEqual({ run_ref: CHILD, status: "QUEUED", public_dig_not_joined: true });
      expect(submitted.map((ask) => ask.public_parent), label).toEqual([publicParentOf()]);
      expect(calls.slice(0, 2), label).toEqual(["submit", "publicJoin"]);
      expect(calls.filter((call) => call.startsWith("memory ")), label).toEqual([]);
      await api.close();
    }
  });

  // Whether the author's own page holds a private dig decides whether a dig from it may go public. A composition that leaves that reader out must never mean "public".
  it("the reader of the author's own page left out: a dig from the person's own published debate starts nothing, and joins no public page", async () => {
    const wired = publicApiWith("JOINED");
    const left = publicApiWith("JOINED", undefined, "LEFT_OUT");
    const payload = askOf({ parent_run_id: PUBLIC_ROOT, places: ["path:pos-a"], mode: "quick" });
    expect((await wired.api.inject({ method: "POST", url: "/v1/asks", headers: HEADERS, payload })).statusCode).toBe(202);
    expect(wired.calls.slice(0, 2)).toEqual(["submit", "publicJoin"]);
    const refused = await left.api.inject({ method: "POST", url: "/v1/asks", headers: HEADERS, payload });
    expect([refused.statusCode, (refused.json() as { error: string }).error]).toEqual([503, "PRIVATE_COPY_UNAVAILABLE"]);
    expect([left.submitted, left.calls]).toEqual([[], []]);
    await Promise.all([wired.api.close(), left.api.close()]);
  });

  it("a debate dug from nothing is submitted with no parent and joins nothing", async () => {
    const { api, submitted, joins, calls } = apiWith(DIG_LEVEL_MAX - 1);
    expect((await api.inject({ method: "POST", url: "/v1/asks", headers: HEADERS, payload: askOf(undefined) })).statusCode).toBe(202);
    expect(submitted.map((ask) => [ask.parent, ask.public_parent])).toEqual([[undefined, undefined]]);
    expect([joins, calls]).toEqual([[], ["submit"]]);
    await api.close();
  });

  it("11 refused with nothing charged: 409 DIG_TOO_DEEP, no question check, nothing submitted, nothing joined", async () => {
    const { api, submitted, checked, joins, calls } = apiWith(DIG_LEVEL_MAX);
    const response = await api.inject({ method: "POST", url: "/v1/asks", headers: HEADERS, payload: askOf(parentOf()) });
    expect(response.statusCode).toBe(409);
    expect(DigTooDeepSchema.parse(response.json())).toEqual({ error: "DIG_TOO_DEEP", message: "DIG_TOO_DEEP", level_max: 10 });
    expect([submitted, checked, joins, calls]).toEqual([[], [], [], []]);
    await api.close();
  });

  it("another account's parent is the closed 404, before anything is charged", async () => {
    const { api, submitted, checked } = apiWith(null);
    const response = await api.inject({ method: "POST", url: "/v1/asks", headers: HEADERS, payload: askOf(parentOf()) });
    expect(response.statusCode).toBe(404);
    expect([submitted, checked]).toEqual([[], []]);
    await api.close();
  });

  // W3-8: each refusal has its own code (DIG_FREE_PICKS_MAX, DIG_PICKS_ONE_PATH), so the page can say which it was.
  it("Free combines at most 3 picks; picks from two paths are refused (Q-D1); both before anything is charged, each with its own code", async () => {
    const pick = (place: string) => ({ kind: "OWN_VIEW" as const, suggestion_id: null, place, text: "my view" });
    for (const [parent, tier, body] of [
      [parentOf({ places: [], picks: ["path:a", "path:a", "path:a", "path:a"].map(pick) }), "free",
        DigFreePicksMaxSchema.parse({ error: DIG_FREE_PICKS_MAX, message: DIG_FREE_PICKS_MAX, picks_max: FREE_DIG_PICKS_MAX })],
      [parentOf({ places: [], picks: [pick("path:a"), pick("path:b")] }), "premium",
        DigPicksOnePathSchema.parse({ error: DIG_PICKS_ONE_PATH, message: DIG_PICKS_ONE_PATH })]
    ] as const) {
      const { api, submitted, checked } = apiWith(1);
      const response = await api.inject({ method: "POST", url: "/v1/asks", headers: HEADERS, payload: askOf(parent, tier) });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual(body);
      expect([submitted, checked]).toEqual([[], []]);
      await api.close();
    }
  });

  it("the refusal codes are plain names, and Free's names its pick limit (3)", () => {
    expect([DIG_PICKS_ONE_PATH, DIG_FREE_PICKS_MAX, FREE_DIG_PICKS_MAX]).toEqual(["DIG_PICKS_ONE_PATH", "DIG_FREE_PICKS_MAX", 3]);
    expect(DigPicksOnePathSchema.safeParse({ error: DIG_PICKS_ONE_PATH, message: DIG_PICKS_ONE_PATH, picks_max: 3 }).success).toBe(false);
    expect(DigFreePicksMaxSchema.safeParse({ error: DIG_FREE_PICKS_MAX, message: DIG_FREE_PICKS_MAX, picks_max: 4 }).success).toBe(false);
  });

  it("the room read for a dig names the dig's own level, one below its parent's, so its share can count the climb", async () => {
    const asked: RoomQuestion[] = [];
    const { api } = apiWith(2, { readRoom: async (question) => { asked.push(question);
      return Object.freeze({ room: "FITS" as const, scope: null, resetsAt: null, waitingRunRef: null, planId: null }); } });
    const response = await api.inject({ method: "GET", headers: testSessionHeaders(IDENTITY),
      url: `/v1/asks/room?plan_tier=premium&composition_budget_tier=low&depth=1&dig_parent=${PARENT}&dig_mode=quick&dig_picks=1` });
    expect(response.statusCode).toBe(200);
    expect(asked[0]!.dig).toEqual({ parentRunId: PARENT, mode: "quick", picks: 1, level: 3 });
    await api.close();
  });

  // Intent first, part 3a (Task 8 review, fix 1): a dig of a debate that has a result rebuilds it after the dig, so the route reads, once the dig
  // is admitted, whether its debate has one, and hands that to the submit and to the room read (the expected figure then plans the rebuild).
  it("a dig of a debate that has a result: the submit and the room read are told so; without one, both are as before", async () => {
    const room = (asked: RoomQuestion[]): AskRoomReader => ({ readRoom: async (question) => { asked.push(question);
      return Object.freeze({ room: "FITS" as const, scope: null, resetsAt: null, waitingRunRef: null, planId: null }); } });
    const roomUrl = `/v1/asks/room?plan_tier=premium&composition_budget_tier=low&depth=1&dig_parent=${PARENT}&dig_mode=quick&dig_picks=1`;
    for (const has of [true, false] as const) {
      const ask = apiWith(2, undefined, "JOINED", has);
      expect((await ask.api.inject({ method: "POST", url: "/v1/asks", headers: HEADERS, payload: askOf(parentOf()) })).statusCode).toBe(202);
      expect(ask.tails[0]![1], String(has)).toEqual(has ? { digLevel: 3, rootResult: true } : { digLevel: 3 });
      expect(ask.resultReads).toEqual([PARENT]);
      await ask.api.close();
      const asked: RoomQuestion[] = [];
      const read = apiWith(2, room(asked), "JOINED", has);
      expect((await read.api.inject({ method: "GET", headers: testSessionHeaders(IDENTITY), url: roomUrl })).statusCode).toBe(200);
      expect(asked[0]!.dig, String(has)).toEqual({ parentRunId: PARENT, mode: "quick", picks: 1, level: 3, ...(has ? { rootResult: true } : {}) });
      await read.api.close();
    }
    // An API built without the reader hands none.
    const none = apiWith(2);
    expect((await none.api.inject({ method: "POST", url: "/v1/asks", headers: HEADERS, payload: askOf(parentOf()) })).statusCode).toBe(202);
    expect(none.tails[0]![1]).toEqual({ digLevel: 3 });
    await none.api.close();
  });

  // Integration step 1, fix A: whether the root has a result only feeds the price estimate, so a read that fails never fails the dig. It is
  // read as no result (today's estimate, no rebuild planned) and told once with a recorded code, no text.
  it("a failed read of whether the root has a result: the dig ask and the room read still answer, with today's no-rebuild figure", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failure = Object.assign(new Error("test-layer: the database is gone with secret words"), { code: "57P01" });
    const ask = apiWith(2, undefined, "JOINED", failure);
    expect((await ask.api.inject({ method: "POST", url: "/v1/asks", headers: HEADERS, payload: askOf(parentOf()) })).statusCode).toBe(202);
    expect(ask.submitted).toHaveLength(1);
    expect(ask.tails[0]![1]).toEqual({ digLevel: 3 });
    expect(ask.resultReads).toEqual([PARENT]);
    await ask.api.close();
    const asked: RoomQuestion[] = [];
    const read = apiWith(2, { readRoom: async (question) => { asked.push(question);
      return Object.freeze({ room: "FITS" as const, scope: null, resetsAt: null, waitingRunRef: null, planId: null }); } }, "JOINED", failure);
    const room = await read.api.inject({ method: "GET", headers: testSessionHeaders(IDENTITY),
      url: `/v1/asks/room?plan_tier=premium&composition_budget_tier=low&depth=1&dig_parent=${PARENT}&dig_mode=quick&dig_picks=1` });
    expect(room.statusCode).toBe(200);
    expect(asked[0]!.dig).toEqual({ parentRunId: PARENT, mode: "quick", picks: 1, level: 3 });
    await read.api.close();
    // Told once per failed read, by its code alone: no message text, no run id.
    const told = toldOf(errors);
    expect(told).toHaveLength(2);
    for (const line of told) {
      expect(JSON.parse(line)).toEqual({ event: "api.dig.root_result_unread", diagnostic: expect.any(String) });
      expect(line).not.toContain("secret");
      expect(line).not.toContain(PARENT);
    }
    errors.mockRestore();
  });

  // The end game, stage 1: a dig on public material may change the answer of the page's FIRST debate, so its figure is asked of that debate,
  // whatever the dig hangs under; the ask and the room read alike. A wrong "no" would price the dig too low.
  const roomOn = (place: string) => `/v1/asks/room?plan_tier=premium&composition_budget_tier=low&depth=1&${place}&dig_mode=quick&dig_picks=1`;
  const publicAsk = (under?: string) => ({ ...askOf(undefined), public_parent: { ...publicParentOf(), ...(under === undefined ? {} : { dig_ref: under }) } });

  it("a dig on a public page, on its first debate or under a dig it shows: priced by the page's first debate, by the ask and the room read alike", async () => {
    for (const [under, level] of [[undefined, 1], [PAGE_DIG, 2]] as const) {
      const ask = publicApiWith("JOINED", { has: [PUBLIC_ROOT] });
      const sent = await ask.api.inject({ method: "POST", url: "/v1/asks", headers: HEADERS, payload: publicAsk(under) });
      expect(sent.statusCode, sent.body).toBe(202);
      // And that it goes on a page: its run works for what the page was asked for (stage 2, Task 20).
      expect(ask.tails[0]![1]).toEqual({ digLevel: level, rootResult: true, onPage: true });
      expect(ask.rootsAsked).toEqual([PUBLIC_ROOT]);
      await ask.api.close();
      const read = publicApiWith("JOINED", { has: [PUBLIC_ROOT] });
      const room = await read.api.inject({ method: "GET", headers: testSessionHeaders(IDENTITY),
        url: roomOn(`dig_public_ref=${PUBLIC_REF}${under === undefined ? "" : `&dig_public_under=${under}`}`) });
      expect(room.statusCode, room.body).toBe(200);
      expect(read.asked.at(-1)!.dig).toEqual({ parentRunId: under === undefined ? PUBLIC_ROOT : PAGE_DIG_RUN, mode: "quick", picks: 1, level, rootResult: true });
      expect(read.rootsAsked).toEqual([PUBLIC_ROOT]);
      await read.api.close();
    }
  });

  it("a page whose first debate has none is priced as before, even under a dig that keeps an end game of its own", async () => {
    const ask = publicApiWith("JOINED", { has: [PAGE_DIG_RUN] });
    expect((await ask.api.inject({ method: "POST", url: "/v1/asks", headers: HEADERS, payload: publicAsk(PAGE_DIG) })).statusCode).toBe(202);
    expect(ask.tails[0]![1]).toEqual({ digLevel: 2 });
    expect(ask.rootsAsked).toEqual([PUBLIC_ROOT]);
    await ask.api.close();
    const read = publicApiWith("JOINED", { has: [PAGE_DIG_RUN] });
    expect((await read.api.inject({ method: "GET", headers: testSessionHeaders(IDENTITY), url: roomOn(`dig_public_ref=${PUBLIC_REF}&dig_public_under=${PAGE_DIG}`) })).statusCode).toBe(200);
    expect(read.asked.at(-1)!.dig).not.toHaveProperty("rootResult");
    await read.api.close();
  });

  it("a dig from the person's own map of material that is on a public page: the room read asks the page's first debate, as the ask does", async () => {
    const place = { parent_run_id: PAGE_DIG_RUN, places: ["path:pos-a"], mode: "quick" as const };
    const ask = publicApiWith("JOINED", { has: [PUBLIC_ROOT] });
    const sent = await ask.api.inject({ method: "POST", url: "/v1/asks", headers: HEADERS, payload: askOf(place) });
    expect(sent.statusCode, sent.body).toBe(202);
    // The author's own map names no page; the server found it, and says so.
    expect(ask.tails[0]![1]).toMatchObject({ rootResult: true, onPage: true });
    expect(ask.rootsAsked).toEqual([PUBLIC_ROOT]);
    await ask.api.close();
    const read = publicApiWith("JOINED", { has: [PUBLIC_ROOT] });
    expect((await read.api.inject({ method: "GET", headers: testSessionHeaders(IDENTITY), url: roomOn(`dig_parent=${PAGE_DIG_RUN}`) })).statusCode).toBe(200);
    expect(read.asked.at(-1)!.dig).toMatchObject({ parentRunId: PAGE_DIG_RUN, rootResult: true });
    expect(read.rootsAsked).toEqual([PUBLIC_ROOT]);
    await read.api.close();
  });

  // Lost here, the word would be stored as no: the run would then work for the author's own lines at once, also for a sentence staff took off the page.
  it("the published debate itself as the parent, a path's own words or an open question picked: the submit is told the dig goes on its page", async () => {
    const place: AskParent = { parent_run_id: PUBLIC_ROOT, places: ["path:pos-a"], mode: "quick" };
    const openQuestion = openQuestionPickOf({ place: "open:pos-a", text: OPEN_QUESTION })!;
    const picked: AskParent = { ...place, places: [openQuestion.place], picks: [openQuestion] };
    for (const [name, parent] of [["the whole path", place], ["an open question picked", picked]] as const) {
      const ask = publicApiWith("JOINED", { has: [PUBLIC_ROOT] });
      const sent = await ask.api.inject({ method: "POST", url: "/v1/asks", headers: HEADERS, payload: askOf(parent) });
      expect(sent.statusCode, `${name} ${sent.body}`).toBe(202);
      expect(ask.tails[0]![1], name).toEqual({ digLevel: 1, rootResult: true, onPage: true });
      expect(ask.calls, name).toContain("publicJoin");
      await ask.api.close();
    }
  });

  it("a page whose first debate cannot be read just now never fails the dig, and says so once with no words of the failure", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const ask = publicApiWith("JOINED", { has: [PUBLIC_ROOT], target: "FAILS" });
    expect((await ask.api.inject({ method: "POST", url: "/v1/asks", headers: HEADERS, payload: publicAsk() })).statusCode).toBe(202);
    expect(ask.tails[0]![1]).toEqual({ digLevel: 1 });
    await ask.api.close();
    const told = toldOf(errors);
    expect(told).toHaveLength(1);
    expect(told[0]).not.toContain("secret");
    expect(told[0]).not.toContain(PUBLIC_REF);
    errors.mockRestore();
  });

  it("a page just admitted whose first debate is not found: today's figure, by the ask and the room read alike, and each says so once, no id told", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const ask = publicApiWith("JOINED", { has: [PUBLIC_ROOT], target: "NONE" });
    expect((await ask.api.inject({ method: "POST", url: "/v1/asks", headers: HEADERS, payload: publicAsk() })).statusCode).toBe(202);
    expect(ask.tails[0]![1]).toEqual({ digLevel: 1 });
    expect(ask.rootsAsked).toEqual([]);
    await ask.api.close();
    const read = publicApiWith("JOINED", { has: [PUBLIC_ROOT], target: "NONE" });
    expect((await read.api.inject({ method: "GET", headers: testSessionHeaders(IDENTITY), url: roomOn(`dig_public_ref=${PUBLIC_REF}`) })).statusCode).toBe(200);
    expect(read.asked.at(-1)!.dig).not.toHaveProperty("rootResult");
    await read.api.close();
    expect(toldOf(errors).map((line) => JSON.parse(line) as unknown)).toEqual(Array.from({ length: 2 }, () =>
      ({ event: "api.dig.root_result_unread", diagnostic: "PAGE_FIRST_DEBATE_NOT_FOUND" })));
    errors.mockRestore();
  });

  it("where the parent stands cannot be read: the room read is priced by the parent's own debate, and says so once with no words of the failure", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const read = publicApiWith("JOINED", { has: [PAGE_DIG_RUN], treeFails: true });
    expect((await read.api.inject({ method: "GET", headers: testSessionHeaders(IDENTITY), url: roomOn(`dig_parent=${PAGE_DIG_RUN}`) })).statusCode).toBe(200);
    expect(read.asked.at(-1)!.dig).toMatchObject({ parentRunId: PAGE_DIG_RUN, rootResult: true });
    expect(read.rootsAsked).toEqual([PAGE_DIG_RUN]);
    await read.api.close();
    const told = toldOf(errors);
    expect(told.map((line) => JSON.parse(line) as unknown)).toEqual([{ event: "api.dig.root_result_unread", diagnostic: expect.any(String) }]);
    expect(told[0]).not.toContain("secret");
    expect(told[0]).not.toContain(PAGE_DIG_RUN);
    errors.mockRestore();
  });

  it("the room read for a dig is refused the same way at level 10", async () => {
    const { api } = apiWith(DIG_LEVEL_MAX);
    const response = await api.inject({ method: "GET", headers: testSessionHeaders(IDENTITY),
      url: `/v1/asks/room?plan_tier=premium&composition_budget_tier=low&depth=1&dig_parent=${PARENT}&dig_mode=quick&dig_picks=1` });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ error: "DIG_TOO_DEEP" });
    await api.close();
  });
});

describe("admitDig and the one-path rule (pure)", () => {
  const index = digPathIndexOf([
    { position_ref: "pos-a", node_refs: ["n1", "n2"] },
    { position_ref: "pos-b", node_refs: ["n3"] },
    { position_ref: "pos-a", node_refs: ["n2", "n4"] }
  ]);

  it("names a repeated position's later paths as the map does", () => {
    expect(index.map((path) => path.pathId)).toEqual(["pos-a", "pos-b", "pos-a#2"]);
  });

  it("places on one path pass; a point shared by two paths fits either; the question's places stand apart", () => {
    const parent = (places: string[]) => parentOf({ places, picks: undefined });
    expect(digPicksOnOnePath(parent(["path:pos-a", "p:n1"]), index)).toBe(true);
    expect(digPicksOnOnePath(parent(["p:n2", "path:pos-a#2"]), index)).toBe(true);
    expect(digPicksOnOnePath(parent(["p:n1", "p:n3"]), index)).toBe(false);
    expect(digPicksOnOnePath(parent(["o:0", "w"]), index)).toBe(true);
    expect(digPicksOnOnePath(parent(["o:0", "path:pos-b"]), index)).toBe(false);
    // Without a story every point hangs under the question.
    expect(digPicksOnOnePath(parent(["p:n1", "w"]), null)).toBe(true);
  });

  it("checks the parent's level only after Free's cap, and reads no story for a dig refused before it", async () => {
    const readPathIndex = vi.fn(async () => index);
    const ports = { readDigLevel: vi.fn(async () => DIG_LEVEL_MAX), readPathIndex };
    expect(await admitDig({ ownerRef: OWNER_REF, parent: parentOf(), free: false }, ports)).toEqual({ kind: "TOO_DEEP" });
    expect(readPathIndex).not.toHaveBeenCalled();
    expect(await admitDig({ ownerRef: OWNER_REF, parent: parentOf(), free: false },
      { readDigLevel: async () => DIG_LEVEL_MAX - 1, readPathIndex }))
      // W3-7: the admission names the path the dig's places share (its picks are kept on it).
      .toEqual({ kind: "ADMIT", parentLevel: DIG_LEVEL_MAX - 1, positionRef: "pos-a" });
  });
});

describe("joining at start", () => {
  it("a dig of a dig of a closed investigation reopens it, then joins", async () => {
    const calls: string[] = [];
    let closed = true;
    const port: DigJoinPort = {
      join: async (input) => {
        calls.push(`join ${input.parentRunId}`);
        return closed ? { outcome: "CLOSED", investigationId: "inv-1", digLevel: null }
          : { outcome: "JOINED", investigationId: "inv-1", digLevel: 2 };
      },
      reopen: async (_owner, investigationId) => { calls.push(`reopen ${investigationId}`); closed = false; return "REOPENED"; }
    };
    // The parent is itself a dig (level 1) of the investigation's first debate, closed by "Write my report".
    expect(await joinAtStart({ ownerRef: OWNER_REF, parent: parentOf(), childRunId: CHILD }, port)).toBe("JOINED");
    expect(calls).toEqual([`join ${PARENT}`, "reopen inv-1", `join ${PARENT}`]);
  });

  it("a join that does not take is logged by its code only and leaves the run as it is", async () => {
    const lines: string[] = [];
    const port: DigJoinPort = {
      join: async () => ({ outcome: "TOO_DEEP", investigationId: "inv-1", digLevel: null }),
      reopen: async () => "REOPENED"
    };
    expect(await joinAtStart({ ownerRef: OWNER_REF, parent: parentOf(), childRunId: CHILD }, port, (line) => lines.push(line))).toBe("TOO_DEEP");
    expect(lines).toEqual([JSON.stringify({ kind: "DEBATEAI_DIG_JOIN", code: "DIG_JOIN_TOO_DEEP" })]);
  });
});
