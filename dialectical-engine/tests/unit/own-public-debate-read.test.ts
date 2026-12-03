import { describe, expect, it } from "vitest";
import { buildApi, type AskApplication } from "@debateai/api";
import { OwnPublicDebateSchema, PublicDebateSchema } from "@debateai/contract";
import type { PostgresPublicationRepository } from "@debateai/db";
import { MemoryPublicationKeyStore, PublicationCipher, loadKek } from "../../packages/crypto/src/index.js";
import { PostgresPublicationApplication, type PublicationApplication } from "../../apps/api/src/publications.js";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";

/*
 * GET /v1/account/own-public-debates/{id}: whether a public debate is the signed-in person's own, so its public page can show them their
 * owner's controls. It answers for the session's person only: a page someone else owns, a page that does not exist, a page published again
 * under a newer reference and a malformed reference all give the same 200 with a null run id, so the read tells nobody who owns a page. A
 * caller with no session gets the same 401 whether or not the page exists. The public read itself stays the same body for everyone.
 */
const OWNER = testHttpIdentity("own-public-owner");
const OTHER = testHttpIdentity("own-public-other");
const MINE = "11111111-1111-4111-8111-111111111111";
const THEIRS = "22222222-2222-4222-8222-222222222222";
const MISSING = "33333333-3333-4333-8333-333333333333";
const OLD_REF = "44444444-4444-4444-8444-444444444444";
const MY_RUN = "a1111111-1111-4111-8111-111111111111";
const THEIR_RUN = "b2222222-2222-4222-8222-222222222222";
const MY_REPUBLISHED_RUN = "c3333333-3333-4333-8333-333333333333";
/** A page of the owner's that is not public now (its newest visibility is private), and one hidden for a review. */
const NOT_PUBLIC_NOW = "66666666-6666-4666-8666-666666666666";
const MY_PRIVATE_RUN = "d4444444-4444-4444-8444-444444444444";
const HELD = "77777777-7777-4777-8777-777777777777";
const MY_HELD_RUN = "e5555555-5555-4555-8555-555555555555";

/** The repository's two reads, as the database answers them: the snapshot's run by reference, and a run's visibility for its owner only. */
function repository(): PostgresPublicationRepository {
  const snapshots = new Map([[MINE, MY_RUN], [THEIRS, THEIR_RUN], [OLD_REF, MY_REPUBLISHED_RUN], [NOT_PUBLIC_NOW, MY_PRIVATE_RUN], [HELD, MY_HELD_RUN]]);
  const owned = new Map<string, Readonly<{ owner: string; publicRef: string; state?: "PRIVATE" }>>([
    // Taken off its page: private now, with the reference it had (a reader that kept it must still not call the page the owner's).
    [MY_PRIVATE_RUN, { owner: OWNER.authenticated.ownerRef, publicRef: NOT_PUBLIC_NOW, state: "PRIVATE" }],
    [MY_HELD_RUN, { owner: OWNER.authenticated.ownerRef, publicRef: HELD }],
    [MY_RUN, { owner: OWNER.authenticated.ownerRef, publicRef: MINE }],
    [THEIR_RUN, { owner: OTHER.authenticated.ownerRef, publicRef: THEIRS }],
    // Published again since: its newest reference is MINE's sibling, not OLD_REF.
    [MY_REPUBLISHED_RUN, { owner: OWNER.authenticated.ownerRef, publicRef: "55555555-5555-4555-8555-555555555555" }]
  ]);
  return {
    readPublic: async (ref: string) => {
      const runId = snapshots.get(ref);
      return runId === undefined ? null : { publicationRef: ref, runId, contentCiphertext: {}, createdAt: new Date(), authorPseudonym: "Someone" };
    },
    // core.run_is_owned_by: another person's run is no row at all.
    readOwnedVisibility: async (runId: string, _userId: string, ownerRef: string) => {
      const run = owned.get(runId);
      if (run === undefined || run.owner !== ownerRef) return null;
      return { state: run.state ?? "PUBLISHED", publicRef: run.publicRef, dig: false, keptPrivate: false };
    }
  } as unknown as PostgresPublicationRepository;
}

function publicationApplication(held = false): PostgresPublicationApplication {
  const cipher = new PublicationCipher(new MemoryPublicationKeyStore(loadKek(Buffer.alloc(32, 0xd7))));
  const store = repository();
  // The review's hold: HELD is hidden for a review.
  const page = { readUpdates: async () => [], readReports: async () => [], isHeld: async (ref: string) => ref === HELD };
  return new PostgresPublicationApplication(store, cipher, () => new Date("2026-12-03T00:00:00.000Z"), store, undefined, undefined, null, page, () => held);
}

const DEBATE = PublicDebateSchema.parse({
  public_ref: MINE, author_pseudonym: "Quiet Heron", question: "A made-up public question?", published_at: "2026-11-20T00:00:00.000Z",
  answer: { terminal: "SERVED", verdict: "SUPPORTED", verdict_available: true, confidence_band: "moderate", summary_segments: [{ text: "A made-up summary." }],
    badges: [], residual_objections: [], reversal_point: "A made-up turn.", as_of: "2026-11-20T00:00:00.000Z" }
});

function askApplication(): AskApplication {
  return {
    withContentLease: async (_runId, use) => use(),
    submit: async () => ({ run_ref: "run:test", status: "QUEUED" }),
    readAnswer: async () => null, readRunAnswer: async () => null, readRun: async () => null,
    readAnswerIndex: async (_session, limit, offset) => ({ items: [], open_runs: [], limit, offset, total: 0 }),
    readInspection: async () => null, readLedgerDigest: async () => null, readNode: async () => null,
    recordInvestigation: async () => null, unlinkMemoryLink: async () => null,
    readDeployment: async () => ({ register: { register_version: 1, rows: [] }, scorecards: [], model_ledger: [], fleet: { state: "UNAVAILABLE", reason: "NO_TYPED_FLEET_SOURCE" } }),
    events: async function* () {}
  };
}

function server() {
  const owned = publicationApplication();
  const publications = {
    readOwnedPublication: (input: Parameters<NonNullable<PublicationApplication["readOwnedPublication"]>>[0]) => owned.readOwnedPublication(input),
    readPublicDebate: async (ref: string) => (ref === MINE ? DEBATE : null),
    readVoteCount: async () => 3
  } as unknown as PublicationApplication;
  return buildApi({ application: askApplication(), sessions: testSessionApplication([OWNER, OTHER]), allowedOrigin: TEST_APP_ORIGIN, publications });
}

const own = (ref: string, who?: typeof OWNER) => ({ method: "GET" as const, url: `/v1/account/own-public-debates/${ref}`,
  ...(who === undefined ? {} : { headers: testSessionHeaders(who) }) });

describe("the owner's read of a public page", () => {
  it("names the owner's own run, and answers null alike for another person's page, a missing page and an older reference", async () => {
    const application = publicationApplication();
    await expect(application.readOwnedPublication({ publicationRef: MINE, authenticated: OWNER.authenticated })).resolves.toBe(MY_RUN);
    await expect(application.readOwnedPublication({ publicationRef: THEIRS, authenticated: OWNER.authenticated })).resolves.toBeNull();
    await expect(application.readOwnedPublication({ publicationRef: MISSING, authenticated: OWNER.authenticated })).resolves.toBeNull();
    await expect(application.readOwnedPublication({ publicationRef: OLD_REF, authenticated: OWNER.authenticated })).resolves.toBeNull();
    await expect(application.readOwnedPublication({ publicationRef: MINE, authenticated: OTHER.authenticated })).resolves.toBeNull();
    // The owner's own debates: one whose page is not public now (its newest visibility is private), one hidden for a review.
    await expect(application.readOwnedPublication({ publicationRef: NOT_PUBLIC_NOW, authenticated: OWNER.authenticated })).resolves.toBeNull();
    await expect(application.readOwnedPublication({ publicationRef: HELD, authenticated: OWNER.authenticated })).resolves.toBeNull();
    // While a restore holds the public reads, nobody owns any page.
    await expect(publicationApplication(true).readOwnedPublication({ publicationRef: MINE, authenticated: OWNER.authenticated })).resolves.toBeNull();
  });

  it("the route answers the same for a page that does not exist and a page someone else owns; with no session, the same 401 for both", async () => {
    const api = server();
    try {
      const mine = await api.inject(own(MINE, OWNER));
      expect(mine.statusCode).toBe(200);
      expect(OwnPublicDebateSchema.parse(mine.json())).toEqual({ run_id: MY_RUN });
      expect(mine.headers["cache-control"]).toBe("no-store");
      const answers = await Promise.all([own(THEIRS, OWNER), own(MISSING, OWNER), own(NOT_PUBLIC_NOW, OWNER), own(HELD, OWNER), own("not-a-reference", OWNER),
        own(MINE, OTHER)].map((call) => api.inject(call)));
      for (const answer of answers) {
        expect([answer.statusCode, answer.body, answer.headers["cache-control"]]).toEqual([200, JSON.stringify({ run_id: null }), "no-store"]);
      }
      const stranger = await Promise.all([own(MINE), own(MISSING)].map((call) => api.inject(call)));
      expect(stranger.map((answer) => [answer.statusCode, answer.body])).toEqual([[401, stranger[0]!.body], [401, stranger[0]!.body]]);
    } finally {
      await api.close();
    }
  });

  it("the public read's body is the same for its owner, another person and a stranger, and names no owner", async () => {
    const api = server();
    try {
      const reads = await Promise.all([OWNER, OTHER, undefined].map((who) => api.inject({ method: "GET", url: `/v1/public/debates/${MINE}`,
        ...(who === undefined ? {} : { headers: testSessionHeaders(who) }) })));
      expect(reads.map((read) => read.statusCode)).toEqual([200, 200, 200]);
      expect(new Set(reads.map((read) => read.body)).size).toBe(1);
      const body = reads[0]!.body;
      for (const secret of [MY_RUN, OWNER.authenticated.ownerRef, OWNER.authenticated.userId]) expect(body).not.toContain(secret);
      // The public shape has no member for who reads it or who owns it.
      expect(Object.keys(PublicDebateSchema.shape).filter((key) => /run_id|owner|viewer|own_|mine/u.test(key))).toEqual([]);
    } finally {
      await api.close();
    }
  });

  it("a read that fails answers as not the person's, with one journal line that names no person and no page", async () => {
    const errors: string[] = [];
    const spy = (await import("vitest")).vi.spyOn(console, "error").mockImplementation((line: unknown) => { errors.push(String(line)); });
    const publications = { readOwnedPublication: async () => { throw new Error(`database down ${MY_RUN}`); } } as unknown as PublicationApplication;
    const api = buildApi({ application: askApplication(), sessions: testSessionApplication([OWNER]), allowedOrigin: TEST_APP_ORIGIN, publications });
    try {
      const answer = await api.inject(own(MINE, OWNER));
      expect([answer.statusCode, answer.body]).toEqual([200, JSON.stringify({ run_id: null })]);
      expect(errors).toContain(JSON.stringify({ event: "api.own_public_debate.read_failed" }));
      for (const secret of [MINE, MY_RUN, OWNER.authenticated.ownerRef]) expect(errors.join("\n")).not.toContain(secret);
    } finally {
      spy.mockRestore();
      await api.close();
    }
  });
});
