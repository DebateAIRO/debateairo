// tests/unit/private-copy-list.test.ts
// The list of a person's private copies for "My questions" (0264; GET /v1/account/private-copies in apps/api/src/index.ts, its reading in
// apps/api/src/private-copy.ts): with the switch off it is an unknown route; its strict shape, newest first as the database gives it; the
// question only for a public debate anyone may read now, read by the public read, a few at a time and within the time limit, a line kept
// without it when the read fails or is late; "try again" when the list cannot be read. And the copy's rows hang under the public reference of
// a public dig's page row, never under the row's own id, which appears in no answer of the copy's routes. And a dig's "try again" asks who
// may ask, as a new question does. The stores are stand-ins.
import { afterEach, describe, expect, it, vi } from "vitest";
import { PrivateCopyListSchema, PublicDebateSchema, type PublicDebate } from "@debateai/contract";
import { buildApi, type AskApplication } from "@debateai/api";
import {
  PRIVATE_COPY_READ_LIMIT_MS, joinPrivateCopyAtStart, privateCopyRowsOf, type PrivateCopyPorts
} from "../../apps/api/src/private-copy.js";
import { parsePreviewProviderTestConfig } from "@debateai/providers";
import { mergedPublicDebate, type AddedPageUpdate } from "../../apps/api/src/public-tree.js";
import { PostgresHeldCopyRepository, type OwnHeldCopy, type OwnHeldCopyList, type OwnHeldCopyListEntry } from "../../packages/db/src/held-copy.js";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";
import { pageForDigOver } from "../support/page-for-dig.js";

// Sealing and opening under a run's key are stand-ins: what is sealed is kept as it is.
vi.mock("@debateai/db", async (importOriginal) => {
  const real = await importOriginal<typeof import("@debateai/db")>();
  return { ...real,
    withRunContentLease: async (_pool: unknown, _runs: readonly string[], use: () => Promise<unknown>) => use(),
    decryptContentForRun: async (_pool: unknown, runId: string, carrier: string, id: string, envelope: { sealed?: { runId: string; carrier: string; id: string; content: unknown } }) => {
      if (envelope.sealed?.runId !== runId || envelope.sealed.carrier !== carrier || envelope.sealed.id !== id) throw new Error("WRONG_SEAL");
      return envelope.sealed.content;
    } };
});

const IDENTITY = testHttpIdentity("private-copy-list");
const OWNER = IDENTITY.authenticated.ownerRef;
const HEADERS = testSessionHeaders(IDENTITY, true);
const OPEN_REF = "33333333-3333-4333-8333-333333333333";
const HIDDEN_REF = "34343434-3434-4434-8434-343434343434";
const GONE_REF = "35353535-3535-4535-8535-353535353535";
const PUBLIC_ROOT = "44444444-4444-4444-8444-444444444444";
const HELD_RUN = "55555555-5555-4555-8555-555555555555";
const COPY_ID = "66666666-6666-4666-8666-666666666666";
/** A public dig's page row: its own id (the server's) and its public reference (the only name the page shows), two different uuids. */
const ROW_OWN_ID = "77777777-7777-4777-8777-777777777777";
const ROW_PUBLIC_REF = "99999999-9999-4999-8999-999999999999";
const PUBLIC_DIG_RUN = "88888888-8888-4888-8888-888888888888";
const LINE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MADE_AT = "2026-12-10T09:00:00.000Z";
const QUESTION = "Should the town build a second ferry pier?";

const pageOf = (ref: string, contributions: readonly unknown[] = []): PublicDebate => PublicDebateSchema.parse({ public_ref: ref, author_pseudonym: "a-made-up-name",
  published_at: "2026-12-01T09:00:00.000Z", question: QUESTION,
  answer: { terminal: "COMPONENTS_ONLY", verdict: null, verdict_available: false, confidence_band: null, summary_segments: [{ text: "The first answer." }], badges: [],
    residual_objections: [], reversal_point: "none", as_of: "2026-12-01T09:00:00.000Z", nodes: [], edges: [], tree_included: false },
  ...(contributions.length === 0 ? {} : { contributions }) });
/** Someone else's public dig on path b1, shown on the page under its public reference, with the path x1 it found. */
const publicDig = { position_ref: "b1", contributor: null, contributed_on: "2026-12-09", line: "A public line.", summary: "A summary.", fate: "HELD_UP",
  what_changed: [], update_ref: ROW_PUBLIC_REF, own_rewrite: true, on_ref: null,
  dig_paths: [{ position_ref: "x1", line: "A path the dig found.", fate: "HELD_UP", points: [] }] };

/** As the database gives an entry: times in PostgreSQL's own JSON form. */
const entry = (extra: Partial<OwnHeldCopyListEntry>): OwnHeldCopyListEntry => ({ publication_ref: OPEN_REF, page_state: "OPEN", copy: "LIVE",
  made_at: "2026-12-10T09:00:00.123456+00:00", rests_on_at: "2026-12-10T08:59:00+00:00", dig_count: 2, running: false, waiting: false, stray_count: 0,
  left_count: 0, last_activity_at: "2026-12-12T10:00:00.5+00:00", ...extra });

/** The person's copy with one private dig under the path x1 the public dig found, its own rewrite on the copy. */
const copyWithPublicParent = (publicRef: string | null): OwnHeldCopy => ({ copy_id: COPY_ID, publication_ref: OPEN_REF, root_run_id: PUBLIC_ROOT, made_at: MADE_AT,
  rests_on_seq: 1, rests_on_update_id: ROW_OWN_ID, rests_on_at: MADE_AT, version: 1, state: "OPEN",
  digs: [{ dig_run_id: HELD_RUN, dig_order: 1, parent_kind: "PUBLIC", parent_run_id: PUBLIC_DIG_RUN, parent_update_id: ROW_OWN_ID, parent_public_ref: publicRef,
    position_ref: "x1", dig_level: 2, holds_private_text: false, copy_version: 1, joined_at: MADE_AT, finished: true }],
  line: [{ update_id: LINE_ID, run_id: HELD_RUN, parent_run_id: PUBLIC_DIG_RUN, position_ref: "x1", kind: "DIG", climb_step: 0, attempt: 1, cause_kind: "DIG_SETTLED",
    cause_id: null, copy_version: 1, taken_at: MADE_AT, state: "READY", changed: true, based_on_kind: "PAGE", based_on_id: null, fate_before: "SET_ASIDE",
    fate_after: "HELD_UP", failure_code: null, writer_lineage: {}, checker_lineage: {}, rounds: 1, artifact_refs: [], recorded_at: "2026-12-11T09:00:00.000Z",
    content: { sealed: { runId: HELD_RUN, carrier: "held_copy.line_update", id: LINE_ID,
      content: { text: { line: "PRIVATE-LINE under x1", summary: "On the copy only.", fate: "HELD_UP" }, what_changed: ["It held up."] } } } as never }],
  answers: [] });

/** The copy's own digs' receipt read (their one-company fact): no receipt here, so every dig reads as several companies. */
const NO_RECEIPT_POOL = { query: async () => ({ rows: [] }) } as never;

type Setup = Readonly<{
  offered?: boolean; list?: OwnHeldCopyList | "THROWS" | "NULL"; read?: (ref: string) => Promise<PublicDebate | null>; copy?: OwnHeldCopy | "THROWS";
  reopens?: true; whoMayAsk?: WhoMayAsk;
}>;
/** Who may ask on the site, as buildApi is told it; absent: no rule. */
type WhoMayAsk = Readonly<{ previewProviderTestConfig: typeof PREVIEW; previewTeamUserIds?: readonly string[]; previewAsksOpen?: true }>;
const MODELS = ["zai-org/GLM-5.3-Flash", "deepseek-ai/DeepSeek-V4.1-Flash-1017"];
const PREVIEW = parsePreviewProviderTestConfig(JSON.stringify({
  deployment: "v3-preview", free_model_ids: MODELS, premium_model_ids: MODELS, requested_thinking_level: "high",
  budget_socket: "/run/debateai-v3-preview/provider-budget.sock", scope_id: "fixture"
}))!;

function apiOver(setup: Setup = {}) {
  const calls: string[] = [];
  const reads: string[] = [];
  const ports = {
    offered: setup.offered ?? true, pool: NO_RECEIPT_POOL,
    digOfRun: async () => null,
    copies: {
      listOwnCopies: async (owner: string) => {
        calls.push(`listOwnCopies:${owner}`);
        if (setup.list === "THROWS") throw new Error("DOWN");
        if (setup.list === "NULL") return null;
        return setup.list ?? { copies: [], more: false };
      },
      readOwnCopy: async () => { calls.push("readOwnCopy");
        if (setup.copy === "THROWS") throw new Error("HELD_COPY_PARENT_REFS_UNREAD");
        return setup.copy ?? null; },
      readOwnPage: async () => { calls.push("readOwnPage");
        if (setup.copy === "THROWS") throw new Error("HELD_COPY_PARENT_REFS_UNREAD");
        return setup.copy === undefined ? null : { page_state: "OPEN" as const, copy: setup.copy, ends: [{ run_id: HELD_RUN, round: 0, ended: true, outcome: "WRITTEN" as const,
          failure_code: null, reopenable: false }], strays: [], reserved: false, delete_target: HELD_RUN }; },
      reserveDig: async () => { throw new Error("UNUSED"); }, joinReserved: async () => { throw new Error("UNUSED"); },
      releaseReservation: async () => "NOT_FOUND" as const, recordPicks: async () => "RECORDED" as const, recordMaterial: async () => "RECORDED" as const,
      reopenDig: async () => { calls.push("reopenDig"); return setup.reopens === true ? "REOPENED" as const : "NOT_FOUND" as const; }
    },
    readPublicDebate: async (ref: string) => { reads.push(ref); return setup.read === undefined ? pageOf(ref) : setup.read(ref); },
    // The page as of the copy's moment with the copy's rows on top, merged as the public read merges them.
    readPublicDebateAsOf: async (ref: string, _asOf: unknown, added: readonly AddedPageUpdate[]) =>
      mergedPublicDebate(pageOf(ref, [publicDig]), { updates: [], reports: [], open: () => null, added }),
    readPublicPageForDig: pageForDigOver(() => ports),
    isUnderReview: async () => false
  } as unknown as PrivateCopyPorts;
  const application = { submit: async () => { throw new Error("UNUSED"); }, readRunAnswer: async () => null } as unknown as AskApplication;
  const api = buildApi({ application, sessions: { ...testSessionApplication([IDENTITY]), readSensitiveDataConsent: async () => "given" as const },
    allowedOrigin: TEST_APP_ORIGIN, privateCopy: ports, ...setup.whoMayAsk } as never);
  const get = (url: string, headers: Record<string, string> = HEADERS) => api.inject({ method: "GET", url, headers });
  const retry = (headers: Record<string, string> = HEADERS) => api.inject({ method: "POST", url: `/v1/account/private-copies/${OPEN_REF}/digs/${HELD_RUN}/retry`, headers });
  return { api, get, retry, calls, reads };
}

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("GET /v1/account/private-copies with the switch off", () => {
  it("answers, status and body, as an unknown route does, signed in or not, and asks nothing", async () => {
    const h = apiOver({ offered: false, list: { copies: [entry({})], more: false } });
    for (const headers of [HEADERS, {}]) {
      const [answer, plain] = [await h.get("/v1/account/private-copies", headers), await h.get("/v1/account/no-such-copies", headers)];
      expect([answer.statusCode, answer.json()]).toEqual([plain.statusCode, plain.json()]);
      expect(answer.statusCode).toBe(404);
    }
    expect([h.calls, h.reads]).toEqual([[], []]);
  });
});

describe("POST /v1/account/private-copies/{id}/digs/{run_id}/retry while only the team may ask", () => {
  const copy = copyWithPublicParent(ROW_PUBLIC_REF);

  it("a person outside the team is refused as a new question is, before anything of the copy is read; signed out stays 401", async () => {
    const h = apiOver({ copy, reopens: true, whoMayAsk: { previewProviderTestConfig: PREVIEW, previewTeamUserIds: ["00000000-0000-4000-8000-000000000000"] } });
    const refused = await h.retry();
    expect([refused.statusCode, refused.json()]).toEqual([403, { error: "PREVIEW_TEAM_ONLY", message: "PREVIEW_TEAM_ONLY" }]);
    expect((await h.retry({})).statusCode).toBe(401);
    expect([h.calls, h.reads]).toEqual([[], []]);
    // Her copy stays hers to read.
    expect((await h.get(`/v1/account/private-copies/${OPEN_REF}`)).statusCode).toBe(200);
  });

  it("a team member's goes on; so does everybody's where asks are open, and where there is no such rule", async () => {
    for (const whoMayAsk of [{ previewProviderTestConfig: PREVIEW, previewTeamUserIds: [IDENTITY.authenticated.userId] },
      { previewProviderTestConfig: PREVIEW, previewAsksOpen: true as const }, undefined]) {
      const h = apiOver({ copy, reopens: true, ...(whoMayAsk === undefined ? {} : { whoMayAsk }) });
      const answer = await h.retry();
      expect([answer.statusCode, answer.json()]).toEqual([202, { state: "REOPENED" }]);
      expect(h.calls).toEqual(["readOwnPage", "reopenDig"]);
    }
  });
});

describe("GET /v1/account/private-copies", () => {
  it("lists the person's own lines in the database's order, strict, never stored by a proxy; the question only where anyone may read the debate now", async () => {
    const h = apiOver({ list: { copies: [entry({ running: true, waiting: true }), entry({ publication_ref: HIDDEN_REF, page_state: "UNDER_REVIEW" }),
      entry({ publication_ref: GONE_REF, page_state: "TAKEN_DOWN", copy: "GONE", made_at: null, rests_on_at: null, dig_count: 0, stray_count: 2, left_count: 1 })], more: true } });
    const answer = await h.get("/v1/account/private-copies");
    expect(answer.statusCode, answer.body).toBe(200);
    expect(answer.headers["cache-control"]).toBe("no-store");
    expect(PrivateCopyListSchema.parse(answer.json())).toEqual({ more: true, copies: [
      { public_ref: OPEN_REF, page_state: "OPEN", copy: "LIVE", made_at: "2026-12-10T09:00:00.123Z", as_of: "2026-12-10T08:59:00.000Z", dig_count: 2, running: true,
        waiting: true, stray_count: 0, left_count: 0, last_activity_at: "2026-12-12T10:00:00.500Z", question: QUESTION },
      { public_ref: HIDDEN_REF, page_state: "UNDER_REVIEW", copy: "LIVE", made_at: "2026-12-10T09:00:00.123Z", as_of: "2026-12-10T08:59:00.000Z", dig_count: 2,
        running: false, waiting: false, stray_count: 0, left_count: 0, last_activity_at: "2026-12-12T10:00:00.500Z" },
      { public_ref: GONE_REF, page_state: "TAKEN_DOWN", copy: "GONE", dig_count: 0, running: false, waiting: false, stray_count: 2, left_count: 1,
        last_activity_at: "2026-12-12T10:00:00.500Z" }] });
    // Only the debate anyone may read now is read, by the public read; the list is the signed-in person's own.
    expect(h.reads).toEqual([OPEN_REF]);
    expect(h.calls).toEqual([`listOwnCopies:${OWNER}`]);
  });

  it("an empty list is an empty list; a list that cannot be read, or that the database answers null for, is \"try again\", never an empty list", async () => {
    expect((await apiOver().get("/v1/account/private-copies")).json()).toEqual({ copies: [], more: false });
    for (const list of ["THROWS", "NULL"] as const) {
      const down = await apiOver({ list }).get("/v1/account/private-copies");
      expect([down.statusCode, down.json()], list).toEqual([503, { error: "PRIVATE_COPY_UNAVAILABLE", message: "PRIVATE_COPY_UNAVAILABLE" }]);
      expect(down.headers["cache-control"]).toBe("no-store");
    }
  });

  it("signed out: refused before anything is read", async () => {
    const h = apiOver({ list: { copies: [entry({})], more: false } });
    const answer = await h.get("/v1/account/private-copies", {});
    expect([answer.statusCode, answer.json()]).toEqual([401, { error: "SESSION_REQUIRED" }]);
    expect([h.calls, h.reads]).toEqual([[], []]);
  });

  it("a question whose read fails, finds no public page, or answers for another page leaves the line listed without it", async () => {
    const refs = ["01010101-0101-4101-8101-010101010101", "02020202-0202-4202-8202-020202020202", "03030303-0303-4303-8303-030303030303"];
    const h = apiOver({ list: { copies: refs.map((ref) => entry({ publication_ref: ref })), more: false },
      read: async (ref) => ref === refs[0] ? Promise.reject(new Error("DOWN")) : ref === refs[1] ? null : pageOf(OPEN_REF) });
    const answer = PrivateCopyListSchema.parse((await h.get("/v1/account/private-copies")).json());
    expect(answer.copies.map((line) => [line.public_ref, line.question])).toEqual(refs.map((ref) => [ref, undefined]));
  });

  it("reads at most four questions at once, and none after the time limit: a late one is left out and the answer still comes", async () => {
    vi.useFakeTimers();
    const refs = Array.from({ length: 9 }, (_, at) => `${String(at + 1).repeat(8)}-0000-4000-8000-000000000000`);
    let inFlight = 0;
    let most = 0;
    const h = apiOver({ list: { copies: refs.map((ref) => entry({ publication_ref: ref })), more: false },
      read: (ref) => {
        inFlight += 1;
        most = Math.max(most, inFlight);
        // The first answers at once; every other one never answers.
        return ref === refs[0] ? Promise.resolve(pageOf(ref)).finally(() => { inFlight -= 1; }) : new Promise<PublicDebate | null>(() => undefined);
      } });
    const pending = h.get("/v1/account/private-copies");
    await vi.advanceTimersByTimeAsync(PRIVATE_COPY_READ_LIMIT_MS + 10);
    const answer = PrivateCopyListSchema.parse((await pending).json());
    expect(most).toBeLessThanOrEqual(4);
    expect(answer.copies).toHaveLength(9);
    expect(answer.copies.filter((line) => line.question !== undefined).map((line) => line.public_ref)).toEqual([refs[0]]);
    // The readers stopped at the limit: the ones still waiting then were left, the rest never asked.
    expect(h.reads.length).toBeLessThan(refs.length);
  });

  it("starts no read once the limit has passed: slow reads, four at a time, are counted as they start", async () => {
    vi.useFakeTimers();
    const refs = Array.from({ length: 12 }, (_, at) => `${String((at % 9) + 1).repeat(8)}-0000-4000-8000-${String(at).padStart(12, "0")}`);
    const startedAt: number[] = [];
    const began = Date.now();
    // Each read answers after 3 s: four start at once, four more at 3 s, and none at 6 s, past the 5 s limit.
    const h = apiOver({ list: { copies: refs.map((ref) => entry({ publication_ref: ref })), more: false },
      read: (ref) => { startedAt.push(Date.now() - began); return new Promise<PublicDebate | null>((resolve) => { setTimeout(() => resolve(pageOf(ref)), 3_000); }); } });
    const pending = h.get("/v1/account/private-copies");
    await vi.advanceTimersByTimeAsync(PRIVATE_COPY_READ_LIMIT_MS + 10);
    const answer = PrivateCopyListSchema.parse((await pending).json());
    await vi.advanceTimersByTimeAsync(30_000);
    expect(startedAt).toEqual([0, 0, 0, 0, 3_000, 3_000, 3_000, 3_000]);
    expect(startedAt.every((at) => at < PRIVATE_COPY_READ_LIMIT_MS)).toBe(true);
    // The first four answered in time; the four started at 3 s were still reading at the limit, so their lines have no question.
    expect(answer.copies.map((line) => line.question !== undefined)).toEqual([true, true, true, true, false, false, false, false, false, false, false, false]);
  });
});

describe("a private dig under a public dig's place is drawn under that row's public reference, never its own id", () => {
  it("the copy's rows name the public reference as the place they hang under", async () => {
    const rows = await privateCopyRowsOf(NO_RECEIPT_POOL, copyWithPublicParent(ROW_PUBLIC_REF));
    expect(rows).toHaveLength(1);
    expect((rows[0]!.value as { on_ref: string | null }).on_ref).toBe(ROW_PUBLIC_REF);
    expect(JSON.stringify(rows)).not.toContain(ROW_OWN_ID);
  });

  it("a row whose page parent has no public reference is left out rather than hung under a name the page never shows", async () => {
    expect(await privateCopyRowsOf(NO_RECEIPT_POOL, copyWithPublicParent(null))).toEqual([]);
  });

  it("the copy's debate read draws the private rewrite under the public row's reference, and neither route's answer holds the row's own id", async () => {
    const h = apiOver({ copy: copyWithPublicParent(ROW_PUBLIC_REF) });
    const debate = await h.get(`/v1/account/private-copies/${OPEN_REF}/debate`);
    expect(debate.statusCode, debate.body).toBe(200);
    const drawn = (debate.json() as { debate: PublicDebate }).debate.contributions ?? [];
    expect(drawn.find((contribution) => contribution.line === "PRIVATE-LINE under x1")).toMatchObject({ on_ref: ROW_PUBLIC_REF, position_ref: "x1" });
    const page = await h.get(`/v1/account/private-copies/${OPEN_REF}`);
    expect(page.statusCode, page.body).toBe(200);
    for (const answer of [debate, page]) expect(answer.body).not.toContain(ROW_OWN_ID);
  });
});

describe("a copy whose parent references cannot be read is not served, and no material is built from it", () => {
  it("the owner's two reads of the copy answer \"try again\"", async () => {
    const h = apiOver({ copy: "THROWS" });
    for (const url of [`/v1/account/private-copies/${OPEN_REF}`, `/v1/account/private-copies/${OPEN_REF}/debate`]) {
      const answer = await h.get(url);
      expect([answer.statusCode, answer.json()], url).toEqual([503, { error: "PRIVATE_COPY_UNAVAILABLE", message: "PRIVATE_COPY_UNAVAILABLE" }]);
    }
  });

  it("at Start, after the join: no material is kept (the runner ends the copy's round with the material unread, which its owner may try again), the picks are kept, and the 202 says only that the dig is on the copy", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const done: string[] = [];
    const ports = { pool: {} as never,
      copies: {
        joinReserved: async () => { done.push("joinReserved"); return { outcome: "JOINED", copyId: COPY_ID, digOrder: 2, digLevel: 2, holdsPrivateText: true }; },
        readOwnCopy: async () => { done.push("readOwnCopy"); throw new Error("HELD_COPY_PARENT_REFS_UNREAD"); },
        recordMaterial: async () => { done.push("recordMaterial"); return "RECORDED"; },
        recordPicks: async () => { done.push("recordPicks"); return "RECORDED"; },
        releaseReservation: async () => { done.push("releaseReservation"); return "RELEASED"; }
      },
      readPublicDebate: async () => { done.push("readPublicDebate"); return pageOf(OPEN_REF); },
      readPublicDebateAsOf: async () => { done.push("readPublicDebateAsOf"); return pageOf(OPEN_REF); },
      readPublicPageForDig: async () => { done.push("readPublicPageForDig"); return { debate: pageOf(OPEN_REF), endGameBase: null }; }
    } as unknown as PrivateCopyPorts;
    const logged: string[] = [];
    const joined = await joinPrivateCopyAtStart(ports, { ownerRef: OWNER, childRunId: HELD_RUN, publicationRef: OPEN_REF, reservationId: COPY_ID, picks: [], kept: [],
      nothingTyped: false, now: new Date("2026-12-12T10:00:00.000Z"), log: (line) => { logged.push(line); } });
    expect(joined).toEqual({ outcome: "JOINED", copy: { private_copy: true, public_ref: OPEN_REF } });
    expect(done).toEqual(["joinReserved", "readOwnCopy", "recordPicks"]);
    expect(logged).toEqual([JSON.stringify({ kind: "DEBATEAI_PRIVATE_COPY_DIG", code: "PRIVATE_COPY_MATERIAL_FAILED" })]);
  });
});

describe("the repository adds each dig's parent public reference (0264's read_own_parent_refs)", () => {
  const stored = (parentUpdateId: string | null) => ({ ...copyWithPublicParent(null), digs: [{ ...copyWithPublicParent(null).digs[0]!, parent_update_id: parentUpdateId,
    parent_public_ref: undefined }] });
  const poolAnswering = (copy: unknown, refs: unknown) => {
    const asked: string[] = [];
    return { asked, pool: { query: async (sql: string) => {
      asked.push(sql);
      return { rows: [sql.includes("read_own_parent_refs") ? { refs } : { copy }] };
    } } as never };
  };

  it("from the database's own read, matched by dig, with null for a dig it does not name", async () => {
    const { pool, asked } = poolAnswering(stored(ROW_OWN_ID), [{ dig_run_id: HELD_RUN.toUpperCase(), parent_public_ref: ROW_PUBLIC_REF }]);
    expect((await new PostgresHeldCopyRepository(pool).readOwnCopy(OWNER, OPEN_REF))?.digs[0]?.parent_public_ref).toBe(ROW_PUBLIC_REF);
    expect(asked).toEqual(["SELECT held_copy.read_own_copy($1,$2) AS copy", "SELECT held_copy.read_own_parent_refs($1,$2) AS refs"]);
    const none = poolAnswering(stored(ROW_OWN_ID), []);
    expect((await new PostgresHeldCopyRepository(none.pool).readOwnCopy(OWNER, OPEN_REF))?.digs[0]?.parent_public_ref).toBeNull();
  });

  it("asked and answered null (the request no longer the person's): the copy is not served", async () => {
    const { pool } = poolAnswering(stored(ROW_OWN_ID), null);
    await expect(new PostgresHeldCopyRepository(pool).readOwnCopy(OWNER, OPEN_REF)).rejects.toThrow("HELD_COPY_PARENT_REFS_UNREAD");
    const page = { query: async (sql: string) => ({ rows: [sql.includes("read_own_parent_refs") ? { refs: null } : { page: { page_state: "OPEN", copy: stored(ROW_OWN_ID),
      ends: [], strays: [], reserved: false, delete_target: HELD_RUN } }] }) } as never;
    await expect(new PostgresHeldCopyRepository(page).readOwnPage(OWNER, OPEN_REF)).rejects.toThrow("HELD_COPY_PARENT_REFS_UNREAD");
  });

  it("not asked when no dig hangs under a public dig's row", async () => {
    const { pool, asked } = poolAnswering(stored(null), []);
    expect((await new PostgresHeldCopyRepository(pool).readOwnCopy(OWNER, OPEN_REF))?.digs[0]?.parent_public_ref).toBeNull();
    expect(asked).toEqual(["SELECT held_copy.read_own_copy($1,$2) AS copy"]);
  });
});
