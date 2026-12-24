import { describe, expect, it, vi } from "vitest";
import {
  buildApi,
  CSRF_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  type AskApplication
} from "@debateai/api";
import { createContractClient, type Answer, type PublicDebate } from "@debateai/contract";
import { AI_GENERATED_HEADER, AI_GENERATED_HEADER_VALUE } from "../../apps/api/src/ai-generated.js";
import type { PublicationApplication } from "../../apps/api/src/publications.js";
import { PostgresPublicationApplication, PublicDebateUnavailableError } from "../../apps/api/src/publications.js";
import type { PublicationCipher } from "../../packages/crypto/src/index.js";
import { PostgresPublicationRepository } from "../../packages/db/src/publication.js";
import type {
  AuthenticatedSession,
  SessionApplication
} from "../../apps/api/src/sessions.js";

const ORIGIN = "https://app.debateai.test";
const SESSION_TOKEN = "s".repeat(43);
const CSRF_TOKEN = "c".repeat(43);
const GRANT_TOKEN = "g".repeat(43);
const RUN_ID = "11111111-1111-4111-8111-111111111111";
const PUBLIC_REF = "22222222-2222-4222-8222-222222222222";
const MISSING_REF = "33333333-3333-4333-8333-333333333333";

const authenticated = Object.freeze({
  session: Object.freeze({
    asker_id: "owner:44444444-4444-4444-8444-444444444444",
    session_id: "55555555-5555-4555-8555-555555555555",
    caller_scope: "ASKER" as const,
    ownership_provenance: "server_session" as const,
    provisional_identity_model: false as const
  }),
  userId: "66666666-6666-4666-8666-666666666666",
  ownerRef: "44444444-4444-4444-8444-444444444444",
  tokenHash: "sha256:session",
  csrfTokenHash: "sha256:csrf",
  authKind: "cookie" as const
}) satisfies AuthenticatedSession;

const publicDebate: PublicDebate = {
  public_ref: PUBLIC_REF,
  author_pseudonym: "public-author",
  question: "What may be public?",
  published_at: "2026-08-24T00:00:00.000Z",
  answer: {
    terminal: "SERVED" as const,
    verdict: "SUPPORTED" as const,
    verdict_available: true,
    confidence_band: "moderate",
    summary_segments: [{ text: "Only the strict public summary." }],
    badges: [],
    residual_objections: [],
    reversal_point: "Contrary public evidence.",
    as_of: "2026-08-24T00:00:00.000Z"
  }
};

function answer(): Answer {
  return {
    answer_id: "answer:s8",
    answer_version: 1,
    run_ref: RUN_ID,
    question_line: "What may be public?",
    terminal: "SERVED",
    verdict_state: "SUPPORTED",
    verdict_unavailable: null,
    confidence_band: "moderate",
    band_ceiling: {
      label: "TEST_LAYER_CEILING",
      basis: { LOOKED_UP: 1, RAN: 0, REASONING: 0 },
      register_row_key: "wayOfKnowingCeiling",
      register_version: 1,
      source_ref: "test:S8",
      lift_path: "test:public"
    },
    answer_form: { kind: "EMPIRICAL" },
    serve_state: "COMPOSED",
    composed_text: [{
      segment_id: "segment:s8", text: "Only the strict public summary.",
      load_bearing: true, served_number_refs: []
    }],
    number_slots: [], abstention: null, shadow_suppressions: [], nodes: [], edges: [],
    badges: [], residual_objections: [], value_hinges: [], condition_marks: [],
    condition_mark_records: [], reversal_point: "Contrary public evidence.",
    builds_on_previous: { value: false, answer_ref: null }, memory_disclosure: null,
    risk_tier: "standard", tier_source: "ASKER", tier_provenance_ref: "test:S8",
    cost_envelope: {
      basis: { source_ref: "test:S8" }, state: "WITHIN",
      consumed_model_attempts: 1, protected_core: "NEVER_SKIPPABLE"
    },
    composition_budget_tier: "low", conformance_outcome: "PASS",
    ledger_digest_handle: "ledger:private", inspection_handle: "inspection:private",
    as_of: "2026-08-24T00:00:00.000Z", staleness_state: "FRESH",
    relevant_as_of: "2026-08-24T00:00:00.000Z"
  };
}

function application(): AskApplication {
  return {
    withContentLease: async (_runId,use) => use(),
    submit: async () => ({ run_ref: RUN_ID, status: "QUEUED" }),
    readAnswer: async () => null,
    readRunAnswer: async () => answer(),
    readRun: async (runId) => ({
      run_ref: runId, question_line: "Owned run", state: "SETTLED",
      terminal_reason: null, hold_until: null
    }),
    readAnswerIndex: async (_session, limit, offset) => ({
      items: [], open_runs: [], limit, offset, total: 0
    }),
    readInspection: async () => null,
    readLedgerDigest: async () => null,
    readNode: async () => null,
    recordInvestigation: async () => null,
    unlinkMemoryLink: async () => null,
    readDeployment: async () => ({
      register: { register_version: 1, rows: [] }, scorecards: [], model_ledger: [],
      fleet: { state: "UNAVAILABLE", reason: "NO_TYPED_FLEET_SOURCE" }
    }),
    events: async function* () {}
  };
}

function sessions(stepUp = vi.fn<SessionApplication["stepUp"]>(async () => ({
  sessionToken: SESSION_TOKEN,
  csrfToken: CSRF_TOKEN,
  grantToken: GRANT_TOKEN,
  grantExpiresAt: new Date("2026-08-24T00:05:00.000Z")
}))): SessionApplication {
  return {
    authenticate: async (token) => token === SESSION_TOKEN ? authenticated : null,
    verifyCsrf: (_session, token) => token === CSRF_TOKEN,
    beginLogin: async () => ({ status: "mfa_required", challengeToken: "m".repeat(43) }),
    completeLogin: async () => ({
      status: "authenticated", sessionToken: SESSION_TOKEN,
      csrfToken: CSRF_TOKEN, session: authenticated.session
    }),
    logout: async () => true,
    listSessions: async () => [],
    revokeSession: async () => true,
    revokeAllSessions: async () => 1,
    stepUp
  };
}

function publications(overrides: Partial<PublicationApplication> = {}): PublicationApplication {
  return {
    reconcileKeyCleanup: async () => 0,
    reconcileKeyProvisionCleanup: async () => 0,
    preflightGrant: async () => true,
    auditPreflightDenial: async () => true,
    readOwnedVisibility: async () => ({ state: "PRIVATE", public_ref: null }),
    publish: async () => ({ state: "PUBLISHED", public_ref: PUBLIC_REF }),
    readPublicDebate: async (publicationRef) => publicationRef === PUBLIC_REF ? publicDebate : null,
    list: async () => ({
      items: [{
        public_ref: PUBLIC_REF, author_pseudonym: publicDebate.author_pseudonym,
        question: publicDebate.question, published_at: publicDebate.published_at,
        verdict: publicDebate.answer.verdict, confidence_band: publicDebate.answer.confidence_band
      }],
      total: 1
    }),
    ...overrides
  };
}

const cookie = `${SESSION_COOKIE_NAME}=${SESSION_TOKEN}; ${CSRF_COOKIE_NAME}=${CSRF_TOKEN}`;
const mutationHeaders = Object.freeze({
  cookie,
  origin: ORIGIN,
  "x-csrf-token": CSRF_TOKEN,
  "user-agent": "s8-test-browser"
});

describe("S8 publication HTTP boundary", () => {
  it("serves only the strict public projection and gives every absent public ref the same face", async () => {
    const api = buildApi({ application: application(), publications: publications() });
    const visible = await api.inject({ method: "GET", url: `/v1/public/debates/${PUBLIC_REF}` });
    expect(visible.statusCode).toBe(200);
    expect(visible.json()).toEqual(publicDebate);
    const serialized = visible.body;
    for (const forbidden of ["owner_ref", "run_ref", "memory_disclosure", "inspection:private", "ledger:private"]) {
      expect(serialized).not.toContain(forbidden);
    }
    for (const ref of [MISSING_REF, "not-a-uuid"]) {
      const absent = await api.inject({ method: "GET", url: `/v1/public/debates/${ref}` });
      expect(absent.statusCode).toBe(404);
      expect(absent.json()).toEqual({ error: "DEBATE_NOT_FOUND" });
    }
    await api.close();
  });

  it("a debate that cannot be read for the moment: the API's own retryable 503 on both routes that show it, and the review is still asked", async () => {
    const unavailable = { readPublicDebate: async () => { throw new PublicDebateUnavailableError(); }, readOwnedVisibility: async () => ({ state: "PUBLISHED" as const, public_ref: PUBLIC_REF }) };
    const api = buildApi({ application: application(), sessions: sessions(), allowedOrigin: ORIGIN, publications: publications(unavailable) });
    for (const [url, headers] of [[`/v1/public/debates/${PUBLIC_REF}`, {}], [`/v1/runs/${RUN_ID}/public-changes`, { cookie, "user-agent": "s8-test-browser" }]] as const) {
      const reply = await api.inject({ method: "GET", url, headers });
      expect([reply.statusCode, reply.json(), reply.headers["retry-after"], reply.headers["cache-control"]], url)
        .toEqual([503, { error: "SERVICE_BUSY", message: "SERVICE_BUSY" }, "2", "no-store"]);
    }
    await api.close();
    const hidden = buildApi({ application: application(), publications: publications({ ...unavailable, isUnderReview: async () => true }) });
    expect((await hidden.inject({ method: "GET", url: `/v1/public/debates/${PUBLIC_REF}` })).json()).toEqual({ error: "DEBATE_UNDER_REVIEW" });
    await hidden.close();
  });

  it("whether a debate is hidden cannot be asked: the same 503 for every address that shows none, never 'not found'; one that is read needs no such question", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    let asked = 0;
    for (const isUnderReview of [async () => { asked += 1; throw new Error("unread"); }, () => { asked += 1; throw new TypeError("thrown before a promise"); }]) {
      const api = buildApi({ application: application(), publications: publications({ isUnderReview }) });
      const [one, other] = await Promise.all([MISSING_REF, "44444444-4444-4444-8444-444444444444"].map((ref) => api.inject({ method: "GET", url: `/v1/public/debates/${ref}` })));
      expect([one!.statusCode, one!.json(), one!.headers["retry-after"], one!.headers["cache-control"]]).toEqual([503, { error: "SERVICE_BUSY", message: "SERVICE_BUSY" }, "2", "no-store"]);
      expect(other!.body).toBe(one!.body);
      expect(asked).toBe(2);
      expect((await api.inject({ method: "GET", url: `/v1/public/debates/${PUBLIC_REF}` })).statusCode).toBe(200);
      expect(asked).toBe(2);
      asked = 0;
      await api.close();
    }
    expect(logged.mock.calls.map(([line]) => JSON.parse(String(line)) as { event: string }).filter((line) => line.event === "api.publication.review_unasked")).toHaveLength(4);
    logged.mockRestore();
  });

  it("serves the page's totals as the public read counted them, as counts only; a stray digest of the page's counts never reaches a reader", async () => {
    const totals = { ais: 6, calls: 240, searches: 20, pages: 55, digs: 2 };
    const counted = { ...publicDebate, calls: { paths: [], totals } };
    const api = buildApi({ application: application(), publications: publications({ readPublicDebate: async (ref) => ref === PUBLIC_REF ? counted : null }) });
    const visible = await api.inject({ method: "GET", url: `/v1/public/debates/${PUBLIC_REF}` });
    expect(visible.statusCode).toBe(200);
    expect(visible.json().calls).toEqual({ paths: [], totals });
    const stray = { ...publicDebate, calls: { paths: [], totals, maker_refs: ["0123456789abcdef0123456789abcdef"] } } as never;
    const leaking = buildApi({ application: application(), publications: publications({ readPublicDebate: async (ref) => ref === PUBLIC_REF ? stray : null }) });
    const refused = await leaking.inject({ method: "GET", url: `/v1/public/debates/${PUBLIC_REF}` });
    expect(refused.body).not.toContain("0123456789abcdef");
    expect(refused.statusCode).not.toBe(200);
    await api.close();
    await leaking.close();
  });

  it("serves a dig's own AI calls on its contribution, by kind and its total, as counts only", async () => {
    const calls = { total: 7, counts: [{ kind: "WEB" as const, calls: 2, retries: 0 }, { kind: "ARGUING" as const, calls: 4, retries: 1 }] };
    const contribution = { position_ref: "p-fares", contributor: "Quiet Heron", contributed_on: "2026-11-30", line: "A dig's line.", summary: "A dig's summary.",
      fate: "HELD_UP" as const, what_changed: ["It changed."], update_ref: "f2000000-0000-4000-8000-000000000001", own_rewrite: true, on_ref: null, dig_paths: [], calls };
    const withDig = { ...publicDebate, contributions: [contribution] };
    const api = buildApi({ application: application(), publications: publications({ readPublicDebate: async (ref) => ref === PUBLIC_REF ? withDig : null }) });
    const visible = await api.inject({ method: "GET", url: `/v1/public/debates/${PUBLIC_REF}` });
    expect(visible.statusCode).toBe(200);
    expect(visible.json().contributions[0].calls).toEqual(calls);
    await api.close();
  });

  it("adds the page's own upvote count to a public debate, read apart from the page (owner, 30 Nov 2026)", async () => {
    const asked: string[] = [];
    const api = buildApi({ application: application(), sessions: sessions(), allowedOrigin: ORIGIN, publications: publications({
      readVoteCount: async (publicationRef) => { asked.push(publicationRef); return 128; }
    }) });
    const anonymous = await api.inject({ method: "GET", url: `/v1/public/debates/${PUBLIC_REF}` });
    expect(anonymous.statusCode).toBe(200);
    expect(anonymous.json()).toEqual({ ...publicDebate, vote_count: 128 });
    const signedIn = await api.inject({ method: "GET", url: `/v1/public/debates/${PUBLIC_REF}`, headers: { cookie, "user-agent": "s8-test-browser" } });
    expect(signedIn.body).toBe(anonymous.body);
    expect(asked).toEqual([PUBLIC_REF, PUBLIC_REF]);
    // An absent page is not counted, and its answer is unchanged.
    const absent = await api.inject({ method: "GET", url: `/v1/public/debates/${MISSING_REF}` });
    expect([absent.statusCode, absent.json()]).toEqual([404, { error: "DEBATE_NOT_FOUND" }]);
    expect(asked).toHaveLength(2);
    await api.close();
  });

  it("serves the page without a count when the count cannot be read: a failure, a refusal, no count or a count that is not a whole number from zero", async () => {
    const answers: readonly (() => Promise<number | null>)[] = [
      async () => { throw new Error("count read failed"); },
      () => { throw new TypeError("thrown before a promise"); },
      async () => null,
      async () => -1,
      async () => 2.5,
      async () => Number.NaN
    ];
    for (const answer of answers) {
      const api = buildApi({ application: application(), publications: publications({ readVoteCount: answer }) });
      const visible = await api.inject({ method: "GET", url: `/v1/public/debates/${PUBLIC_REF}` });
      expect(visible.statusCode, String(answer)).toBe(200);
      expect(visible.json(), String(answer)).toEqual(publicDebate);
      expect("vote_count" in (visible.json() as object)).toBe(false);
      await api.close();
    }
  });

  it("serves vote_count on the list, the same body with and without a session", async () => {
    // A typed variable on purpose: an unknown member in a callback's returned literal is not a type error, in a typed variable it is.
    const item: Awaited<ReturnType<PublicationApplication["list"]>>["items"][number] = {
      public_ref: PUBLIC_REF, author_pseudonym: publicDebate.author_pseudonym, question: publicDebate.question,
      published_at: publicDebate.published_at, verdict: publicDebate.answer.verdict, confidence_band: publicDebate.answer.confidence_band, vote_count: 7
    };
    const api = buildApi({ application: application(), sessions: sessions(), allowedOrigin: ORIGIN,
      publications: publications({ list: async () => ({ items: [item], total: 1 }) }) });
    const anonymous = await api.inject({ method: "GET", url: "/v1/public/debates?limit=10&offset=0" });
    const signedIn = await api.inject({ method: "GET", url: "/v1/public/debates?limit=10&offset=0", headers: { cookie, "user-agent": "s8-test-browser" } });
    expect(anonymous.statusCode).toBe(200);
    expect((anonymous.json() as { items: { vote_count?: number }[] }).items[0]?.vote_count).toBe(7);
    expect(signedIn.body).toBe(anonymous.body);
    await api.close();
  });

  it("lists by language when asked (design of 11 Dec 2026): each code once, two or three letters or und, at most twelve; anything else is a 400", async () => {
    const asked: (readonly string[] | undefined)[] = [];
    const api = buildApi({ application: application(), publications: publications({ list: async (_limit, _offset, languages) => {
      asked.push(languages);
      return languages === undefined ? { items: [], total: 0 } : { items: [], total: 0, languages: [{ code: "ro", total: 2 }] };
    } }) });
    const plain = await api.inject({ method: "GET", url: "/v1/public/debates?limit=10&offset=0" });
    expect(plain.statusCode).toBe(200);
    expect("languages" in (plain.json() as object)).toBe(false);
    const byLanguage = await api.inject({ method: "GET", url: "/v1/public/debates?limit=10&offset=0&languages=ro,de,ro,und" });
    expect(byLanguage.statusCode).toBe(200);
    expect(byLanguage.json()).toEqual({ items: [], total: 0, languages: [{ code: "ro", total: 2 }] });
    expect(asked).toEqual([undefined, ["ro", "de", "und"]]);
    const twelve = "aa,ab,ac,ad,ae,af,ag,ah,ai,aj,ak,al";
    expect((await api.inject({ method: "GET", url: `/v1/public/debates?limit=10&offset=0&languages=${twelve}` })).statusCode).toBe(200);
    for (const bad of ["", "RO", "ro-RO", "r", "roma", "ro,,de", "ro;de", `${twelve},am`, "ro&languages=de"]) {
      const refused = await api.inject({ method: "GET", url: `/v1/public/debates?limit=10&offset=0&languages=${bad}` });
      expect(refused.statusCode, bad).toBe(400);
    }
    expect(asked).toHaveLength(3);
    await api.close();
  });

  it("marks the public debate reads as AI-generated, and never their refusals (EU AI Act Art. 50(2))", async () => {
    const api = buildApi({ application: application(), publications: publications() });
    const visible = await api.inject({ method: "GET", url: `/v1/public/debates/${PUBLIC_REF}` });
    expect(visible.statusCode).toBe(200);
    expect(visible.headers[AI_GENERATED_HEADER]).toBe(AI_GENERATED_HEADER_VALUE);
    const listed = await api.inject({ method: "GET", url: "/v1/public/debates?limit=10&offset=0" });
    expect(listed.statusCode).toBe(200);
    expect(listed.headers[AI_GENERATED_HEADER]).toBe(AI_GENERATED_HEADER_VALUE);
    const absent = await api.inject({ method: "GET", url: `/v1/public/debates/${MISSING_REF}` });
    expect(absent.statusCode).toBe(404);
    expect(absent.headers[AI_GENERATED_HEADER]).toBeUndefined();
    const malformed = await api.inject({ method: "GET", url: "/v1/public/debates?limit=0&offset=0" });
    expect(malformed.statusCode).toBe(400);
    expect(malformed.headers[AI_GENERATED_HEADER]).toBeUndefined();
    await api.close();
  });

  it("keeps publication private without exact CSRF and affirmative warning consent", async () => {
    const publish = vi.fn<PublicationApplication["publish"]>(async () => ({
      state: "PUBLISHED", public_ref: PUBLIC_REF
    }));
    const api = buildApi({
      application: application(), sessions: sessions(), publications: publications({ publish }),
      allowedOrigin: ORIGIN,
      synthesisPublishGate: { decide: async () => "PROCEED" }
    });
    const request = (headers: Record<string, string>, warning_acknowledged: boolean) => api.inject({
      method: "POST", url: `/v1/runs/${RUN_ID}/publish`, headers,
      payload: { step_up_grant: GRANT_TOKEN, warning_acknowledged }
    });
    expect((await request({ cookie, "user-agent": "s8-test-browser" }, true)).statusCode).toBe(403);
    expect((await request(mutationHeaders, false)).statusCode).toBe(400);
    expect(publish).not.toHaveBeenCalled();
    const accepted = await request(mutationHeaders, true);
    expect(accepted.statusCode).toBe(201);
    expect(accepted.json()).toEqual({ state: "PUBLISHED", public_ref: PUBLIC_REF });
    expect(publish).toHaveBeenCalledOnce();
    await api.close();
  });

  it("a security code that went out of date on the way is renewed by the page's own client: two sends, one publish", async () => {
    const RENEWED = "n".repeat(43);
    const publish = vi.fn<PublicationApplication["publish"]>(async () => ({ state: "PUBLISHED", public_ref: PUBLIC_REF }));
    const preflightGrant = vi.fn<PublicationApplication["preflightGrant"]>(async () => true);
    let current = CSRF_TOKEN;
    const api = buildApi({
      application: application(), sessions: { ...sessions(), verifyCsrf: (_session, token) => token === current },
      publications: publications({ publish, preflightGrant }), allowedOrigin: ORIGIN, synthesisPublishGate: { decide: async () => "PROCEED" }
    });
    const codes: (string | null)[] = [];
    const client = createContractClient(ORIGIN, (async (url: URL, init: RequestInit) => {
      const sent = new Headers(init.headers);
      codes.push(sent.get("x-csrf-token"));
      // Another tab's confirmation gives the session a new code while this send is on its way.
      current = RENEWED;
      const answered = await api.inject({
        method: "POST", url: url.pathname, payload: String(init.body),
        headers: { ...Object.fromEntries(sent.entries()), origin: ORIGIN, "user-agent": "s8-test-browser",
          cookie: `${SESSION_COOKIE_NAME}=${SESSION_TOKEN}; ${CSRF_COOKIE_NAME}=${current}` }
      });
      return new Response(answered.body, { status: answered.statusCode });
    }) as unknown as typeof fetch, { mode: "cookie", csrfToken: () => current });
    await expect(client.publishRun(RUN_ID, GRANT_TOKEN)).resolves.toEqual({ state: "PUBLISHED", public_ref: PUBLIC_REF });
    expect(codes).toEqual([CSRF_TOKEN, RENEWED]);
    expect(preflightGrant).toHaveBeenCalledOnce();
    expect(publish).toHaveBeenCalledOnce();
    await api.close();
  });

  it("a dig is never published: 409 DIG_NOT_PUBLISHABLE right after the grant's check, before the answer, the synthesis gate and publish (security review F2)", async () => {
    const publish = vi.fn<PublicationApplication["publish"]>(async () => ({ state: "PUBLISHED", public_ref: PUBLIC_REF }));
    const isDig = vi.fn<NonNullable<PublicationApplication["isDig"]>>(async () => true);
    const auditPreflightDenial = vi.fn<PublicationApplication["auditPreflightDenial"]>(async () => true);
    const decide = vi.fn(async () => "PROCEED" as const);
    const app = application();
    const readRunAnswer = vi.fn<AskApplication["readRunAnswer"]>(async () => answer());
    app.readRunAnswer = readRunAnswer;
    const api = buildApi({
      application: app, sessions: sessions(), publications: publications({ publish, isDig, auditPreflightDenial }),
      allowedOrigin: ORIGIN, synthesisPublishGate: { decide }
    });
    const response = await api.inject({
      method: "POST", url: `/v1/runs/${RUN_ID}/publish`, headers: mutationHeaders,
      payload: { step_up_grant: GRANT_TOKEN, warning_acknowledged: true }
    });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toStrictEqual({ error: "DIG_NOT_PUBLISHABLE", message: "DIG_NOT_PUBLISHABLE" });
    expect(isDig).toHaveBeenCalledExactlyOnceWith({ runId: RUN_ID, authenticated });
    expect(readRunAnswer).not.toHaveBeenCalled();
    expect(decide).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    expect(auditPreflightDenial).not.toHaveBeenCalled();
    await api.close();

    // A grant that is not live is still the audited 404, and nobody asks whether the debate is a dig.
    const deniedDig = vi.fn<NonNullable<PublicationApplication["isDig"]>>(async () => true);
    const denied = buildApi({
      application: application(), sessions: sessions(), allowedOrigin: ORIGIN, synthesisPublishGate: { decide },
      publications: publications({ preflightGrant: async () => false, isDig: deniedDig, auditPreflightDenial })
    });
    const refused = await denied.inject({
      method: "POST", url: `/v1/runs/${RUN_ID}/publish`, headers: mutationHeaders,
      payload: { step_up_grant: GRANT_TOKEN, warning_acknowledged: true }
    });
    expect(refused.statusCode).toBe(404);
    expect(refused.json()).toEqual({ error: "RUN_NOT_FOUND" });
    expect(auditPreflightDenial).toHaveBeenCalledOnce();
    expect(deniedDig).not.toHaveBeenCalled();
    await denied.close();

    // The same route publishes a debate that is not a dig.
    const notDig = buildApi({
      application: application(), sessions: sessions(), allowedOrigin: ORIGIN, synthesisPublishGate: { decide },
      publications: publications({ publish, isDig: async () => false })
    });
    const accepted = await notDig.inject({
      method: "POST", url: `/v1/runs/${RUN_ID}/publish`, headers: mutationHeaders,
      payload: { step_up_grant: GRANT_TOKEN, warning_acknowledged: true }
    });
    expect(accepted.statusCode).toBe(201);
    expect(publish).toHaveBeenCalledOnce();
    await notDig.close();
  });

  it("the visibility read tells the page a dig is one, and says nothing more for a debate that is not (security review F2)", async () => {
    for (const visibility of [
      { state: "PRIVATE", public_ref: null, dig: true },
      { state: "PRIVATE", public_ref: null },
      { state: "PRIVATE", public_ref: null, public_stage: "KEPT_PRIVATE" }
    ] as const) {
      const api = buildApi({
        application: application(), sessions: sessions(), allowedOrigin: ORIGIN,
        publications: publications({ readOwnedVisibility: async () => visibility })
      });
      const response = await api.inject({ method: "GET", url: `/v1/runs/${RUN_ID}/visibility`, headers: mutationHeaders });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toStrictEqual(visibility);
      await api.close();
    }
  });

  it("the visibility read says KEPT_PRIVATE only of the owner's private debate the database says the check refused; every other answer is as before", async () => {
    type VisibilityRow = Readonly<{ state: "PRIVATE" | "PUBLISHED"; publication_ref: string | null; dig: boolean; kept_private: boolean }>;
    const answers: VisibilityRow[] = [];
    const query = vi.fn(async (statement: string, _values: readonly unknown[]) => {
      // The repository's one visibility statement, which asks 0189's reader beside 0171's.
      if (statement.includes("identity.read_free_debate_refused_by_check($3,run.run_id)")) return { rows: answers.splice(0, 1) };
      throw new Error(`UNEXPECTED_QUERY:${statement}`);
    });
    const api = buildApi({
      application: application(), sessions: sessions(), allowedOrigin: ORIGIN,
      publications: new PostgresPublicationApplication(
        new PostgresPublicationRepository({ query } as never, {} as never),
        {} as unknown as PublicationCipher
      )
    });
    const read = async (headers: Readonly<Record<string, string>> = mutationHeaders) => {
      const response = await api.inject({ method: "GET", url: `/v1/runs/${RUN_ID}/visibility`, headers });
      return { status: response.statusCode, body: response.json() as unknown };
    };
    // The owner's private Free debate the check refused: the stage, asked for the session's own account.
    answers.push({ state: "PRIVATE", publication_ref: null, dig: false, kept_private: true });
    expect(await read()).toEqual({ status: 200, body: { state: "PRIVATE", public_ref: null, public_stage: "KEPT_PRIVATE" } });
    expect(query.mock.calls[0]![1]).toEqual([RUN_ID, authenticated.userId, authenticated.ownerRef]);
    // A private debate the reader says nothing of (still waiting, refused with no check, paid): exactly as before.
    answers.push({ state: "PRIVATE", publication_ref: null, dig: false, kept_private: false });
    expect(await read()).toEqual({ status: 200, body: { state: "PRIVATE", public_ref: null } });
    // A public debate is unchanged, whatever the flag says.
    answers.push({ state: "PUBLISHED", publication_ref: PUBLIC_REF, dig: false, kept_private: true });
    expect(await read()).toEqual({ status: 200, body: { state: "PUBLISHED", public_ref: PUBLIC_REF } });
    // Another account's debate: the statement finds no row for this owner, so the same 404 as before.
    expect(await read()).toEqual({ status: 404, body: { error: "RUN_NOT_FOUND" } });
    // Signed out: refused before anything is read.
    const asked = query.mock.calls.length;
    expect((await read({ origin: ORIGIN, "user-agent": "s8-test-browser" })).status).toBe(401);
    expect(query.mock.calls).toHaveLength(asked);
    await api.close();
  });

  it("has no Unpublish route: a signed-in owner's request is refused and nothing changes (owner decision 13)", async () => {
    const preflightGrant = vi.fn(async () => true);
    const api = buildApi({
      application: application(),
      sessions: sessions(),
      publications: publications({ preflightGrant }),
      allowedOrigin: ORIGIN
    });
    const response = await api.inject({
      method: "POST", url: `/v1/runs/${RUN_ID}/unpublish`, headers: mutationHeaders,
      payload: { step_up_grant: GRANT_TOKEN, copies_may_persist_acknowledged: true }
    });
    expect(response.statusCode).toBe(404);
    expect(preflightGrant).not.toHaveBeenCalled();
    await api.close();
  });

  it("audits authenticated invalid grants before private S6 reads, corpus key I/O, or audit KDF work", async () => {
    const privateS6Read = vi.fn<AskApplication["readRunAnswer"]>(async () => answer());
    const privateRunRead = vi.fn<AskApplication["readRun"]>(async (runId) => ({
      run_ref: runId, question_line: "Owned run", state: "SETTLED",
      terminal_reason: null, hold_until: null
    }));
    const app = application();
    app.readRunAnswer = privateS6Read;
    app.readRun = privateRunRead;
    const corpusKeyCreate = vi.fn();
    const corpusKeyDestroy = vi.fn();
    const auditIpKdf = vi.fn();
    const auditUserAgentKdf = vi.fn();
    const query = vi.fn(async (statement: string, values?: readonly unknown[]) => {
      if (statement.includes("identity.publication_grant_is_live")) {
        return { rows: [{ live: false }] };
      }
      if (statement.includes("identity.reserve_publication_event_refs")) {
        return { rows: [{
          reservation_id: "88888888-8888-4888-8888-888888888888",
          visibility_event_id: null,
          visibility_actor_ref: null,
          audit_id: "99999999-9999-4999-8999-999999999999",
          audit_actor_ref: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          audit_target_ref: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          denied_audit_id: null,
          denied_audit_actor_ref: null,
          denied_audit_target_ref: null
        }] };
      }
      if (statement.includes("FROM identity.\"user\" AS identity_user")) {
        return { rows: [{
          audit_token: "77777777-7777-4777-8777-777777777777",
          this_hash: null
        }] };
      }
      if (statement.includes("identity.audit_publication_preflight_denial")) {
        return { rows: [{ appended: true }], values };
      }
      throw new Error(`UNEXPECTED_QUERY:${statement}`);
    });
    const repository = new PostgresPublicationRepository(
      { query } as never,
      { hashSourceIp: auditIpKdf, hashUserAgent: auditUserAgentKdf } as never
    );
    const publication = new PostgresPublicationApplication(
      repository,
      { create: corpusKeyCreate, destroy: corpusKeyDestroy } as unknown as PublicationCipher
    );
    const api = buildApi({
      application: app,
      sessions: sessions(),
      publications: publication,
      allowedOrigin: ORIGIN
    });
    for (const attempt of [
      { label: "random", token: "r".repeat(43) },
      { label: "expired", token: "e".repeat(43) },
      { label: "wrong-action", token: "w".repeat(43) }
    ] as const) {
      const response = await api.inject({
        method: "POST", url: `/v1/runs/${RUN_ID}/publish`, headers: mutationHeaders,
        payload: { step_up_grant: attempt.token, warning_acknowledged: true }
      });
      expect(response.statusCode, attempt.label).toBe(404);
      expect(response.json()).toEqual({ error: "RUN_NOT_FOUND" });
    }
    expect(privateS6Read).not.toHaveBeenCalled();
    expect(privateRunRead).not.toHaveBeenCalled();
    expect(corpusKeyCreate).not.toHaveBeenCalled();
    expect(corpusKeyDestroy).not.toHaveBeenCalled();
    expect(auditIpKdf).not.toHaveBeenCalled();
    expect(auditUserAgentKdf).not.toHaveBeenCalled();
    const denialCalls = query.mock.calls.filter(([statement]) =>
      statement.includes("identity.audit_publication_preflight_denial")
    );
    expect(denialCalls).toHaveLength(3);
    for (const [, values] of denialCalls) {
      expect(values).toHaveLength(5);
      expect(JSON.stringify(values)).not.toContain(RUN_ID);
      expect(JSON.stringify(values)).not.toContain("s8-test-browser");
    }
    const unauthenticated = await api.inject({
      method: "POST", url: `/v1/runs/${RUN_ID}/publish`,
      headers: { origin: ORIGIN, "user-agent": "s8-test-browser" },
      payload: { step_up_grant: "u".repeat(43), warning_acknowledged: true }
    });
    expect(unauthenticated.statusCode).toBe(401);
    expect(query.mock.calls.filter(([statement]) =>
      statement.includes("identity.audit_publication_preflight_denial")
    )).toHaveLength(3);
    await api.close();
  });

  it("mints an action/target-bound grant after MFA without asking the publication layer about the target", async () => {
    const stepUp = vi.fn<SessionApplication["stepUp"]>(async () => ({
      sessionToken: SESSION_TOKEN, csrfToken: CSRF_TOKEN,
      grantToken: GRANT_TOKEN, grantExpiresAt: new Date("2026-08-24T00:05:00.000Z")
    }));
    const targetProbe = vi.fn<PublicationApplication["readOwnedVisibility"]>();
    const api = buildApi({
      application: application(), sessions: sessions(stepUp),
      publications: publications({ readOwnedVisibility: targetProbe }), allowedOrigin: ORIGIN
    });
    const response = await api.inject({
      method: "POST", url: "/v1/auth/step-up", headers: mutationHeaders,
      payload: {
        password: "correct horse battery staple", code: "123456",
        authorization: { action: "PUBLISH", target_run_id: MISSING_REF }
      }
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().step_up_grant).toMatchObject({
      token: GRANT_TOKEN, action: "PUBLISH", target_run_id: MISSING_REF
    });
    expect(stepUp).toHaveBeenCalledWith(expect.objectContaining({
      authorization: { action: "PUBLISH", targetRunId: MISSING_REF }
    }), expect.anything());
    expect(targetProbe).not.toHaveBeenCalled();
    await api.close();
  });
});
