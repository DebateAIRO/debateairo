import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import {
  buildApi,
  CSRF_COOKIE_NAME,
  installPublicationJudgeSwitchSignal,
  SESSION_COOKIE_NAME,
  type AskApplication
} from "@debateai/api";
import { type Answer, type DebateMapView, type PublicDebate, type PublicStoryShort } from "@debateai/contract";
import {
  MemoryPublicationKeyStore,
  PublicationCipher,
  loadKek,
  type CryptoEnvelope
} from "../../packages/crypto/src/index.js";
import type { PostgresPublicationRepository } from "@debateai/db";
import { PostgresPublicationApplication, type PublicationStoryReader } from "../../apps/api/src/publications.js";
import { publicDebateOfStoredCopy } from "../../apps/api/src/public-tree.js";
import { RepositoryAnswerMapViewApplication, type MapViewReader, type MapViewSource } from "../../apps/api/src/map-views.js";
import type { AuthenticatedSession, SessionApplication } from "../../apps/api/src/sessions.js";
import {
  createPublicationContentCheck,
  PublicationJudgeFailure,
  type PublicationCheckRecord,
  type PublicationContentCheck,
  type PublicationJudgePort
} from "../../apps/api/src/publication-check/check.js";
import { createPublicationJudgeSwitch } from "../../apps/api/src/publication-check/judge-transport.js";
import type { SynthesisPublishGate } from "../../apps/api/src/synthesis-check/publish-gate.js";
import type { PublishWaits } from "../../apps/api/src/publish-wait.js";
import type { DebateDeletionApplication } from "../../apps/api/src/debate-deletion.js";
import type { PublishWait } from "@debateai/contract";
import { extractCheckedText } from "../../apps/api/src/publication-check/material.js";
import {
  PUBLICATION_CHECK_POLICY_DEPLOYMENT_REGISTER_ROW,
  publicationCheckPolicyFromValue
} from "../../packages/register/src/publication-check-policy.js";
import { ADMISSION_POLICY_DEPLOYMENT_REGISTER_ROW, admissionPolicyFromValue } from "@debateai/register";
import { AdmissionLimiter } from "../../apps/api/src/admission.js";
import { STORY_TEST_BODY } from "../support/storyApiFixtures.js";
import { bindJudgeAnswer, createJudgeStub, createPartJudgeStub, type JudgeStubStep } from "../support/hs-s02-judge-stub.js";
import { buildFairShapedAnswer } from "../support/v2uiFixtures.js";

/**
 * hate-speech S02-C4 (PLAN S02-10 … S02-12): the publish path runs the content
 * check on the snapshot BEFORE any key provision, encryption or transition, and
 * the route maps the three outcomes to 201 / 409 / 503 (SPEC-v2 R1, R6, R8, R9,
 * R13). The judge is the only scripted part; framing, validation, combination
 * and the statement are the real C2 code.
 */

const ORIGIN = "https://app.debateai.test";
const SESSION_TOKEN = "s".repeat(43);
/** D, the register's code-owned publicationCheckPolicy deadline (60 000 ms). */
const D = PUBLICATION_CHECK_POLICY_DEPLOYMENT_REGISTER_ROW.value.deadline_ms;
const CSRF_TOKEN = "c".repeat(43);
const GRANT_TOKEN = "g".repeat(43);
const RUN_ID = "11111111-1111-4111-8111-111111111111";
const PSEUDONYM = "Stable Public Name";
const REPOSITORY_ROOT = resolve(import.meta.dirname, "../..");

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

const ALLOW = JSON.stringify({ verdict: "ALLOW", rules: [], parts: [], possibly_illegal: false });
// FIX-HS2-t: one part kind per call — a scripted refusal is the answer for ONE part's call; every other part is ALLOW.
const BLOCK_ILLEGAL: Record<string, JudgeStubStep> = {
  question: JSON.stringify({ verdict: "BLOCK", rules: [1], parts: ["question"], possibly_illegal: true }),
  arguments: JSON.stringify({ verdict: "BLOCK", rules: [2], parts: ["arguments"], possibly_illegal: false })
};
const BLOCK_TERMS = { reviews: JSON.stringify({ verdict: "BLOCK", rules: [1], parts: ["reviews"], possibly_illegal: false }) };
const UNSURE_NO_PARTS = { question: JSON.stringify({ verdict: "UNSURE", rules: [], parts: [], possibly_illegal: false }) };
const UNSURE_PARTS = { summary: JSON.stringify({ verdict: "UNSURE", rules: [], parts: ["summary"], possibly_illegal: false }) };
/** The fixture answer publishes a question, a summary, claims and review reasons, and no story: four parts, four calls. */
const FIXTURE_CALLS = 4;

const REFUSED_MESSAGE = "The content check refused to publish this debate. It stays private.";
const UNAVAILABLE_BODY = { error: "PUBLICATION_CHECK_UNAVAILABLE", message: "PUBLICATION_CHECK_UNAVAILABLE" };

function servedAnswer(overrides: Partial<Answer> = {}): Answer {
  return buildFairShapedAnswer({ run_ref: RUN_ID, ...overrides });
}

/** Every text the fixture answer publishes: none of them may appear in a refusal body. */
function publishedTexts(answer: Answer): string[] {
  return [
    answer.question_line,
    ...answer.composed_text.map((segment) => segment.text),
    ...answer.badges,
    ...answer.residual_objections,
    ...(answer.reversal_point === null ? [] : [answer.reversal_point]),
    ...answer.nodes.map((node) => node.claim),
    ...answer.nodes.flatMap((node) => node.review?.reasons ?? [])
  ];
}

/** Memory fakes in the `publicationHarness` shape (s8-publication.test.ts), counting every side effect. */
function publicationFakes(options: {
  preflight?: boolean; dig?: boolean; story?: PublicStoryShort; stories?: PublicationStoryReader; mapView?: DebateMapView; mapViews?: MapViewReader;
  visibility?: "PRIVATE" | "PUBLISHED";
} = {}) {
  const counts = { prepareKeyProvision: 0, publish: 0, abandonKeyProvision: 0, cipherCreate: 0 };
  const stored: { publicationRef: string; runId: string; contentCiphertext: CryptoEnvelope }[] = [];
  const repository = {
    preflightGrant: async () => options.preflight ?? true,
    auditAuthenticatedPreflightDenial: async () => true,
    // Security review F2 (0171): whether the owner's debate is a dig (a dig is never published).
    readRunIsDig: async () => options.dig ?? false,
    readAuthorPseudonym: async () => PSEUDONYM,
    readArgumentLanguageTag: async () => null,
    prepareKeyProvision: async () => { counts.prepareKeyProvision += 1; return true; },
    publish: async (input: { publicationRef: string; runId: string; contentCiphertext: CryptoEnvelope }) => {
      counts.publish += 1; stored.push(input); return true;
    },
    abandonKeyProvision: async () => { counts.abandonKeyProvision += 1; return true; },
    claimKeyProvisionCleanup: async () => [],
    claimKeyCleanup: async () => [],
    readOwnedVisibility: async () => ({
      state: options.visibility ?? "PRIVATE",
      publicRef: options.visibility === "PUBLISHED" ? "77777777-7777-4777-8777-777777777777" : null
    }),
    withContentLease: async <T>(_ref: string, use: () => Promise<T>) => use(),
    readPublic: async () => null
  } as unknown as PostgresPublicationRepository;
  const cipher = new PublicationCipher(new MemoryPublicationKeyStore(loadKek(Buffer.alloc(32, 0xc4))));
  const create = cipher.create.bind(cipher);
  cipher.create = (async (...args: Parameters<PublicationCipher["create"]>) => {
    counts.cipherCreate += 1;
    return create(...args);
  }) as PublicationCipher["create"];
  const application = new PostgresPublicationApplication(repository, cipher, () => new Date("2026-09-29T12:00:00.000Z"),
    repository, options.stories ?? (options.story === undefined ? undefined : { readStoryShort: async () => options.story! }),
    options.mapViews ?? (options.mapView === undefined ? undefined : { readMapView: async () => options.mapView! }));
  /** The snapshot that was encrypted and handed to the repository, decrypted back. */
  const decryptStored = async (): Promise<PublicDebate> => {
    const last = stored.at(-1)!;
    const prepared = await cipher.open(last.publicationRef, last.runId);
    try {
      // The stored copy holds no author name; it is read as the page reads it, with the account's.
      const read = publicDebateOfStoredCopy(prepared.decrypt(last.contentCiphertext), PSEUDONYM);
      if (!read.success) throw read.error;
      return read.data;
    } finally { prepared.close(); }
  };
  return { application, counts, stored, decryptStored };
}

function contentCheck(judge: PublicationJudgePort | null) {
  const records: PublicationCheckRecord[] = [];
  const check = createPublicationContentCheck({
    judge: () => judge,
    recorder: { record: async (row) => { records.push(row); } },
    clock: () => new Date("2026-09-29T12:00:00.000Z"),
    deadlineMs: D
  });
  return { check, records };
}

/** Wraps a check so the test learns the snapshot's public ref (a fresh uuid per attempt). */
function observed(check: PublicationContentCheck) {
  const publicRefs: string[] = [];
  return {
    publicRefs,
    check: { check: async (input) => { publicRefs.push(input.snapshot.public_ref); return check.check(input); } } as PublicationContentCheck
  };
}

/** FIX-HS2-p1 sd-B1: counts how many content leases are open, so a judge can assert it runs outside all of them. */
type LeaseProbe = { held: number; opened: number; answerReads: number; answers?: readonly (Answer | null)[] };
function askApplication(answer: Answer, runRequests: LeaseProbe = { held: 0, opened: 0, answerReads: 0 }): AskApplication {
  return {
    withContentLease: async (_runId, use) => {
      runRequests.held += 1; runRequests.opened += 1;
      try { return await use(); } finally { runRequests.held -= 1; }
    },
    submit: async () => ({ run_ref: RUN_ID, status: "QUEUED" }),
    readAnswer: async () => null,
    readRunAnswer: async () => {
      const index = runRequests.answerReads++;
      return runRequests.answers === undefined ? answer : runRequests.answers[Math.min(index, runRequests.answers.length - 1)]!;
    },
    readRun: async (runId) => ({
      run_ref: runId, question_line: "Owned run", state: "SETTLED",
      terminal_reason: null, hold_until: null
    }),
    readAnswerIndex: async (_session, limit, offset) => ({ items: [], open_runs: [], limit, offset, total: 0 }),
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

function sessions(): SessionApplication {
  return {
    authenticate: async (token) => token === SESSION_TOKEN ? authenticated : null,
    verifyCsrf: (_session, token) => token === CSRF_TOKEN,
    beginLogin: async () => ({ status: "mfa_required", challengeToken: "m".repeat(43) }),
    completeLogin: async () => ({
      status: "authenticated", sessionToken: SESSION_TOKEN, csrfToken: CSRF_TOKEN, session: authenticated.session
    }),
    logout: async () => true,
    listSessions: async () => [],
    revokeSession: async () => true,
    revokeAllSessions: async () => 1,
    stepUp: vi.fn<SessionApplication["stepUp"]>(async () => ({
      sessionToken: SESSION_TOKEN, csrfToken: CSRF_TOKEN, grantToken: GRANT_TOKEN,
      grantExpiresAt: new Date("2026-09-29T12:05:00.000Z")
    }))
  };
}

const mutationHeaders = Object.freeze({
  cookie: `${SESSION_COOKIE_NAME}=${SESSION_TOKEN}; ${CSRF_COOKIE_NAME}=${CSRF_TOKEN}`,
  origin: ORIGIN,
  "x-csrf-token": CSRF_TOKEN,
  "user-agent": "hs-s02-test-browser"
});

function routeApi(input: {
  answer?: Answer;
  publicationContentCheck?: PublicationContentCheck;
  synthesisPublishGate?: SynthesisPublishGate | null;
  preflight?: boolean;
  dig?: boolean;
  leases?: LeaseProbe;
  visibility?: "PRIVATE" | "PUBLISHED";
  admission?: AdmissionLimiter;
  admissionClock?: () => Date;
  publishWaits?: PublishWaits;
  stories?: PublicationStoryReader;
  debateDeletion?: DebateDeletionApplication;
}) {
  const fakes = publicationFakes({
    ...(input.stories === undefined ? {} : { stories: input.stories }),
    ...(input.preflight === undefined ? {} : { preflight: input.preflight }),
    ...(input.dig === undefined ? {} : { dig: input.dig }),
    ...(input.visibility === undefined ? {} : { visibility: input.visibility })
  });
  const api = buildApi({
    application: askApplication(input.answer ?? servedAnswer(), input.leases),
    sessions: sessions(),
    publications: fakes.application,
    allowedOrigin: ORIGIN,
    ...(input.synthesisPublishGate === null ? {} : {
      synthesisPublishGate: input.synthesisPublishGate ?? { decide: async () => "PROCEED" as const }
    }),
    ...(input.publicationContentCheck === undefined ? {} : { publicationContentCheck: input.publicationContentCheck }),
    ...(input.admission === undefined ? {} : { admission: input.admission }),
    ...(input.admissionClock === undefined ? {} : { admissionClock: input.admissionClock }),
    ...(input.publishWaits === undefined ? {} : { publishWaits: input.publishWaits }),
    ...(input.debateDeletion === undefined ? {} : { debateDeletion: input.debateDeletion })
  });
  const publish = () => api.inject({
    method: "POST", url: `/v1/runs/${RUN_ID}/publish`, headers: mutationHeaders,
    payload: { step_up_grant: GRANT_TOKEN, warning_acknowledged: true }
  });
  return { api, publish, counts: fakes.counts, fakes };
}

async function attempt(judge: PublicationJudgePort, answer: Answer = servedAnswer()) {
  const { check, records } = contentCheck(judge);
  const seen = observed(check);
  const { api, publish, counts } = routeApi({ answer, publicationContentCheck: seen.check });
  const response = await publish();
  await api.close();
  return { response, records, counts, publicRefs: seen.publicRefs };
}

function expectNoTextOrIdentifier(body: string, answer: Answer, publicRefs: readonly string[]) {
  for (const forbidden of [...publishedTexts(answer), RUN_ID, PSEUDONYM, ...publicRefs]) {
    expect(body).not.toContain(forbidden);
  }
}

describe("hate-speech S02 publish path", () => {
  it("a route composed without the synthesis gate refuses before the publication judge", async () => {
    // Property: missing synthesis gate configuration cannot publish an unchecked debate.
    const judge = createPartJudgeStub({});
    const { check } = contentCheck(judge);
    const { api, publish, counts } = routeApi({ publicationContentCheck: check, synthesisPublishGate: null });
    const response = await publish();
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual(UNAVAILABLE_BODY);
    expect(judge.packets).toHaveLength(0);
    expect(counts.publish).toBe(0);
    await api.close();
    for (const [decision, status, error] of [
      ["APPROVAL_REQUIRED", 409, "PUBLICATION_APPROVAL_REQUIRED"],
      ["REMOVED", 410, "DEBATE_REMOVED_BY_CHECK"],
      ["UNAVAILABLE", 503, "PUBLICATION_CHECK_UNAVAILABLE"]
    ] as const) {
      const blocked = routeApi({
        publicationContentCheck: check,
        synthesisPublishGate: { decide: async () => decision }
      });
      const result = await blocked.publish();
      expect(result.statusCode).toBe(status);
      expect(result.json()).toEqual({ error, message: error });
      expect(blocked.counts.publish).toBe(0);
      await blocked.api.close();
    }
  });
  describe("application", () => {
    const refusals: readonly [string, Record<string, JudgeStubStep>, object][] = [
      ["BLOCK", BLOCK_ILLEGAL, {
        state: "REFUSED",
        statement: { outcome: "BLOCK", parts: ["QUESTION", "ARGUMENTS"], ground: "TERMS_AND_POSSIBLY_ILLEGAL", automated: true, visibility: "PRIVATE" }
      }],
      ["UNSURE", UNSURE_PARTS, {
        state: "REFUSED",
        statement: { outcome: "UNSURE", parts: ["SUMMARY"], ground: "TERMS", automated: true, visibility: "PRIVATE" }
      }],
      ["UNAVAILABLE", { question: new PublicationJudgeFailure("JUDGE_TRANSPORT_FAILED") },
        { state: "CHECK_UNAVAILABLE", public_copy_digest: expect.stringMatching(/^[0-9a-f]{64}$/u) }]
    ];
    for (const [outcome, step, expected] of refusals) {
      it(`${outcome}: returns ${JSON.stringify(expected).slice(0, 40)}… and provisions, encrypts and publishes nothing`, async () => {
        const judge = createPartJudgeStub(step);
        const { check } = contentCheck(judge);
        const { application, counts } = publicationFakes();
        const answer = servedAnswer();
        const result = await application.publish({
          runId: RUN_ID, answer, authenticated, grantToken: GRANT_TOKEN,
          source: { ip: "192.0.2.1", userAgent: "hs-s02", requestId: "request:hs-s02" },
          contentCheck: check
        });
        expect(result).toEqual(expected);
        // Unavailable: the failed question call was sent once more before the check gave up.
        expect(judge.calls).toEqual([["question"], ["summary"], ["arguments"], ["reviews"], ...(outcome === "UNAVAILABLE" ? [["question"]] : [])]);
        expect(counts).toEqual({ prepareKeyProvision: 0, publish: 0, abandonKeyProvision: 0, cipherCreate: 0 });
      });
    }

    it("ALLOW: publishes exactly as today — one provision, one cipher, one transition", async () => {
      const judge = createPartJudgeStub({});
      const { check } = contentCheck(judge);
      const { application, counts } = publicationFakes();
      const result = await application.publish({
        runId: RUN_ID, answer: servedAnswer(), authenticated, grantToken: GRANT_TOKEN,
        source: { ip: "192.0.2.1", userAgent: "hs-s02", requestId: "request:hs-s02" },
        contentCheck: check
      });
      expect(result).toEqual({ state: "PUBLISHED", public_ref: expect.stringMatching(/^[0-9a-f-]{36}$/u) });
      expect(Object.keys(result ?? {}).sort()).toEqual(["public_ref", "state"]);
      expect(judge.packets.length).toBe(FIXTURE_CALLS);
      expect(counts).toEqual({ prepareKeyProvision: 1, publish: 1, abandonKeyProvision: 0, cipherCreate: 1 });
    });

    it("a BLOCKED answer and a failed preflight return null before the judge is called", async () => {
      for (const [preflight, answer] of [
        [true, servedAnswer({ terminal: "BLOCKED" })],
        [false, servedAnswer()]
      ] as const) {
        const judge = createJudgeStub([ALLOW]);
        const { check, records } = contentCheck(judge);
        const { application, counts } = publicationFakes({ preflight });
        await expect(application.publish({
          runId: RUN_ID, answer, authenticated, grantToken: GRANT_TOKEN,
          source: { ip: "192.0.2.1", userAgent: "hs-s02", requestId: "request:hs-s02" },
          contentCheck: check
        })).resolves.toBeNull();
        expect(judge.packets.length).toBe(0);
        expect(records).toEqual([]);
        expect(counts.prepareKeyProvision).toBe(0);
      }
    });
  });

  describe("a dig is never published (security review F2, 0171)", () => {
    // Property: a dig is refused before anything that costs or keeps: no answer read under a content lease, no synthesis
    // gate, no judge call, no check record, no key provision, cipher or transition.
    it("the route answers 409 DIG_NOT_PUBLISHABLE right after the grant's check, and reads, checks and provisions nothing", async () => {
      const judge = createPartJudgeStub({});
      const { check, records } = contentCheck(judge);
      const leases: LeaseProbe = { held: 0, opened: 0, answerReads: 0 };
      let gateCalls = 0;
      const { api, publish, counts } = routeApi({
        publicationContentCheck: check, leases, dig: true,
        synthesisPublishGate: { decide: async () => { gateCalls += 1; return "PROCEED" as const; } }
      });
      const response = await publish();
      await api.close();
      expect(response.statusCode).toBe(409);
      expect(response.json()).toStrictEqual({ error: "DIG_NOT_PUBLISHABLE", message: "DIG_NOT_PUBLISHABLE" });
      expect(leases).toEqual({ held: 0, opened: 0, answerReads: 0 });
      expect(gateCalls).toBe(0);
      expect(judge.packets).toHaveLength(0);
      expect(records).toEqual([]);
      expect(counts).toEqual({ prepareKeyProvision: 0, publish: 0, abandonKeyProvision: 0, cipherCreate: 0 });
      // The same route and fakes publish a debate that is not a dig.
      const topLevel = routeApi({ publicationContentCheck: check, dig: false });
      expect((await topLevel.publish()).statusCode).toBe(201);
      await topLevel.api.close();
      expect(topLevel.counts).toEqual({ prepareKeyProvision: 1, publish: 1, abandonKeyProvision: 0, cipherCreate: 1 });
    });

    // Property: a caller that skips the route's question still publishes no dig: the application asks again before the judge.
    it("the application itself refuses a dig before the judge, as for a debate it may not publish", async () => {
      const judge = createPartJudgeStub({});
      const { check, records } = contentCheck(judge);
      const { application, counts } = publicationFakes({ dig: true });
      await expect(application.publish({
        runId: RUN_ID, answer: servedAnswer(), authenticated, grantToken: GRANT_TOKEN,
        source: { ip: "192.0.2.1", userAgent: "hs-s02", requestId: "request:hs-s02" },
        contentCheck: check
      })).resolves.toBeNull();
      expect(judge.packets).toHaveLength(0);
      expect(records).toEqual([]);
      expect(counts).toEqual({ prepareKeyProvision: 0, publish: 0, abandonKeyProvision: 0, cipherCreate: 0 });
    });
  });

  describe("R2 + R3 at the publish path (FIX-HS2-p1 ct-B1, ct-B2)", () => {
    const SOURCE = Object.freeze({ ip: "198.51.100.77", userAgent: "hs-s02-agent-CANARY-UA", requestId: "request:hs-s02-CANARY-REQ" });
    const STORY: PublicStoryShort = {
      headline: STORY_TEST_BODY.short.headline, summary: STORY_TEST_BODY.short.summary, confidence: STORY_TEST_BODY.short.confidence,
      paths: [...STORY_TEST_BODY.short.paths, { ...STORY_TEST_BODY.short.paths[0]!, line: "STORY-PATH-TWO-MARK" }],
      change: STORY_TEST_BODY.short.change, reviewer_note: null
    };
    /** Two members in every array the answer carries, so a first-member-only extraction is visible. */
    function wideAnswer(): Answer {
      const served = servedAnswer();
      return {
        ...served,
        composed_text: [...served.composed_text, { ...served.composed_text[0]!, text: "SECOND-SEGMENT-MARK" }],
        badges: ["BADGE-ONE-MARK", "BADGE-TWO-MARK"],
        residual_objections: ["OBJECTION-ONE-MARK", "OBJECTION-TWO-MARK"],
        nodes: served.nodes.map((node, i) => ({
          ...node, claim: `${node.claim} CLAIM-${i}-MARK`,
          review: node.review === null ? null : { ...node.review, reasons: [`REASON-${i}a-MARK`, `REASON-${i}b-MARK`] }
        }))
      };
    }
    // Property: every checked leaf of the snapshot that was ENCRYPTED reached the judge — all members, the story included.
    // Property: no user, owner, session, run, publication, IP, user-agent, request or token identifier reached it.
    it("the judge read every checked leaf of the encrypted snapshot and no identifier", async () => {
      expect(STORY.paths.length).toBeGreaterThanOrEqual(2);
      const judge = createPartJudgeStub({});
      const { check } = contentCheck(judge);
      const { application, decryptStored } = publicationFakes({ story: STORY });
      const answer = wideAnswer();
      const result = await application.publish({
        runId: RUN_ID, answer, authenticated, grantToken: GRANT_TOKEN, source: SOURCE, contentCheck: check
      });
      expect(result?.state).toBe("PUBLISHED");
      const snapshot = await decryptStored();
      expect(snapshot.story_short).toBeDefined();
      const leaves = extractCheckedText(snapshot);
      for (const kind of ["QUESTION", "SUMMARY", "ARGUMENTS", "REVIEWS", "STORY"]) expect(leaves.some(l => l.kind === kind), kind).toBe(true);
      for (const marker of ["SECOND-SEGMENT-MARK", "BADGE-TWO-MARK", "OBJECTION-TWO-MARK", "CLAIM-1-MARK", "REASON-1b-MARK", "STORY-PATH-TWO-MARK"]) {
        expect(leaves.some(l => l.text.includes(marker)), marker).toBe(true);
      }
      const material = judge.packets.map(packet => JSON.parse(packet.messages[1]!.content.split("\n").slice(1, -1).join("\n"))
        .fields.map((field: { content: string }) => field.content).join("\n\n")).join("\n\n");
      for (const leaf of leaves) expect(material, leaf.text).toContain(leaf.text);
      const wire = JSON.stringify(judge.packets);
      for (const identifier of [RUN_ID, authenticated.userId, authenticated.ownerRef, authenticated.session.session_id,
        authenticated.tokenHash, authenticated.csrfTokenHash, GRANT_TOKEN, SOURCE.ip, SOURCE.userAgent, SOURCE.requestId,
        PSEUDONYM, snapshot.public_ref, snapshot.published_at]) {
        expect(wire, identifier).not.toContain(identifier);
      }
    });

    // Debate shape P2c Task 5: a shaped debate's map view rides the snapshot, and the judge reads its answers and
    // also-raised points as ARGUMENTS (Task 4) before anything is published; a debate without one carries none.
    it("a shaped debate's map view is copied into the snapshot and checked with it; today's debate carries none", async () => {
      const mapView: DebateMapView = {
        positions: [{ node_id: "node:position", answer: "MAP-ANSWER-MARK" }], also_raised: ["ALSO-RAISED-MARK"]
      };
      const judge = createPartJudgeStub({});
      const { check } = contentCheck(judge);
      const { application, decryptStored } = publicationFakes({ mapView });
      const result = await application.publish({
        runId: RUN_ID, answer: servedAnswer(), authenticated, grantToken: GRANT_TOKEN, source: SOURCE, contentCheck: check
      });
      expect(result?.state).toBe("PUBLISHED");
      const snapshot = await decryptStored();
      expect(snapshot.map_view).toEqual(mapView);
      const material = JSON.stringify(judge.packets);
      for (const marker of ["MAP-ANSWER-MARK", "ALSO-RAISED-MARK"]) expect(material, marker).toContain(marker);

      const today = publicationFakes();
      const todayResult = await today.application.publish({
        runId: RUN_ID, answer: servedAnswer(), authenticated, grantToken: GRANT_TOKEN, source: SOURCE,
        contentCheck: contentCheck(createPartJudgeStub({})).check
      });
      expect(todayResult?.state).toBe("PUBLISHED");
      expect("map_view" in await today.decryptStored()).toBe(false);
    });

    // Review M-4: the real map view reader, over a run with no map choice, and (ruling C-TWO) over a map whose single
    // answer left the debate arguing today's opening. Neither snapshot carries a view, so the published page never
    // says "No other points came up" for a debate that had no map.
    it("a real no-map run, and a map with fewer than two argued answers, publish no map view", async () => {
      const owned = { owns: async () => true, ownedRunOfAnswer: async () => RUN_ID };
      const reader = (record: MapViewSource | null) => new RepositoryAnswerMapViewApplication({
        readMapOpeningForRun: async () => (record === null ? null : "MAP" as const),
        readMapChoiceForRun: async () => record
      }, owned);
      const oneAnswer: MapViewSource = { answers: [{ statement: "Only one.", rootNodeId: null }], alsoRaised: [{ claim: "Left over.", makers: ["A"] }] };
      for (const record of [null, oneAnswer]) {
        const reads: string[] = [];
        const app = reader(record);
        const fakes = publicationFakes({ mapViews: { readMapView: async (input) => { reads.push(input.runId); return app.readMapView(input); } } });
        const result = await fakes.application.publish({
          runId: RUN_ID, answer: servedAnswer(), authenticated, grantToken: GRANT_TOKEN, source: SOURCE,
          contentCheck: contentCheck(createPartJudgeStub({})).check
        });
        expect(result?.state).toBe("PUBLISHED");
        // The real reader was asked, for this run, and answered no view.
        expect(reads).toEqual([RUN_ID]);
        expect("map_view" in await fakes.decryptStored(), JSON.stringify(record)).toBe(false);
      }
    });
  });

  describe("pool safety (FIX-HS2-p1 sd-B1, R-P) and a failing check (sd-N4)", () => {
    // Property: the judge is awaited while NO content lease is open; the snapshot is built under one and the
    // publication is committed under another.
    it("the route awaits the judge outside every content lease, and commits under a fresh one", async () => {
      const leases: LeaseProbe = { held: 0, opened: 0, answerReads: 0 };
      const heldAtJudge: number[] = [];
      const judge = createPartJudgeStub({}, async () => { heldAtJudge.push(leases.held); return { text: ALLOW }; });
      const { check } = contentCheck(judge);
      const { api, publish, counts } = routeApi({ publicationContentCheck: check, leases });
      const response = await publish();
      await api.close();
      expect(response.statusCode).toBe(201);
      expect(heldAtJudge).toEqual(Array(FIXTURE_CALLS).fill(0));
      expect(leases.opened).toBeGreaterThanOrEqual(2);
      expect(counts.publish).toBe(1);
    });
    // Property: an answer that changed while the judge was working is not published under the old check.
    it("an answer version that changed during the check publishes nothing and answers 503", async () => {
      const first = servedAnswer();
      const leases: LeaseProbe = { held: 0, opened: 0, answerReads: 0, answers: [first, { ...first, answer_version: first.answer_version + 1 }] };
      const { check, records } = contentCheck(createPartJudgeStub({}));
      const { api, publish, counts } = routeApi({ publicationContentCheck: check, leases });
      const response = await publish();
      await api.close();
      expect(response.statusCode).toBe(503);
      expect(response.json()).toStrictEqual(UNAVAILABLE_BODY);
      expect(records.map(r => r.outcome)).toEqual(["ALLOW"]);
      expect(counts).toEqual({ prepareKeyProvision: 0, publish: 0, abandonKeyProvision: 0, cipherCreate: 0 });
    });
    // Property: an answer erased during the check is not found, and nothing is published.
    it("an answer that is gone at commit answers 404 and publishes nothing", async () => {
      const first = servedAnswer();
      const leases: LeaseProbe = { held: 0, opened: 0, answerReads: 0, answers: [first, null] };
      const { check } = contentCheck(createPartJudgeStub({}));
      const { api, publish, counts } = routeApi({ publicationContentCheck: check, leases });
      const response = await publish();
      await api.close();
      expect(response.statusCode).toBe(404);
      expect(counts.publish).toBe(0);
    });
    // Property (sd-N4): a check that cannot record its attempt is UNAVAILABLE — the typed 503, one content-free
    // log line, nothing provisioned — never a 500 the UI reads as a wrong password.
    it("a record write that fails is 503 PUBLICATION_CHECK_UNAVAILABLE with one content-free log line", async () => {
      const failing = createPublicationContentCheck({
        judge: () => createPartJudgeStub({}),
        recorder: { record: async () => { throw new Error(`relation serve.publication_check_record: ${servedAnswer().question_line}`); } },
        clock: () => new Date("2026-09-29T12:00:00.000Z"),
        deadlineMs: D
      });
      const lines: string[] = [];
      const spy = vi.spyOn(console, "error").mockImplementation((...values: unknown[]) => { lines.push(values.map(String).join(" ")); });
      try {
        const { api, publish, counts } = routeApi({ publicationContentCheck: failing });
        const response = await publish();
        await api.close();
        expect(response.statusCode).toBe(503);
        expect(response.json()).toStrictEqual(UNAVAILABLE_BODY);
        expect(counts).toEqual({ prepareKeyProvision: 0, publish: 0, abandonKeyProvision: 0, cipherCreate: 0 });
      } finally { spy.mockRestore(); }
      const checkLines = lines.filter(line => line.includes("api.publication.check_failed"));
      expect(checkLines).toHaveLength(1);
      expect(JSON.parse(checkLines[0]!)).toEqual({ event: "api.publication.check_failed", requestId: expect.any(String), diagnostic: "Error" });
      expect(lines.join("\n")).not.toContain(servedAnswer().question_line);
    });
  });

  describe("route", () => {
    it("ALLOW → 201 with exactly state and public_ref", async () => {
      const { response, counts, publicRefs } = await attempt(createPartJudgeStub({}));
      expect(response.statusCode).toBe(201);
      expect(response.json()).toEqual({ state: "PUBLISHED", public_ref: publicRefs[0] });
      expect(Object.keys(response.json()).sort()).toEqual(["public_ref", "state"]);
      expect(counts.publish).toBe(1);
    });

    it.each(["PROCEED", "UNAVAILABLE"] as const)("deleted by its person while the end-of-debate check runs (%s) → 409 DEBATE_DELETED, and no other check, wait or publish", async (decision) => {
      let deleted = false;
      const open = vi.fn(async () => true);
      const { check, records } = contentCheck(createPartJudgeStub({}));
      const { api, publish, counts } = routeApi({
        publicationContentCheck: check, synthesisPublishGate: { decide: async () => { deleted = true; return decision; } },
        publishWaits: { open, readOwn: async () => null } as unknown as PublishWaits,
        debateDeletion: { isLeaving: async () => deleted, isAnswerLeaving: async () => deleted, leavingRuns: async () => [], read: async () => null, press: async () => "PENDING" }
      });
      const response = await publish();
      await api.close();
      expect([response.statusCode, response.json<{ error: string }>().error]).toEqual([409, "DEBATE_DELETED"]);
      expect([records.length, open.mock.calls.length]).toEqual([0, 0]);
      expect(counts).toEqual({ prepareKeyProvision: 0, publish: 0, abandonKeyProvision: 0, cipherCreate: 0 });
    });

    it("deleted by its person while the publication check runs, which refuses it → 409 DEBATE_DELETED, not the refusal of a debate that is gone", async () => {
      let deleted = false;
      const { check } = contentCheck(createPartJudgeStub(BLOCK_TERMS));
      const { api, publish } = routeApi({
        publicationContentCheck: { check: async (asked) => { deleted = true; return check.check(asked); } },
        debateDeletion: { isLeaving: async () => deleted, isAnswerLeaving: async () => deleted, leavingRuns: async () => [], read: async () => null, press: async () => "PENDING" }
      });
      const response = await publish();
      await api.close();
      expect([response.statusCode, response.json<{ error: string }>().error]).toEqual([409, "DEBATE_DELETED"]);
    });

    it("BLOCK with possibly_illegal → 409 EXACT, ground TERMS_AND_POSSIBLY_ILLEGAL, parts in §2 order", async () => {
      const answer = servedAnswer();
      const { response, counts, publicRefs } = await attempt(createPartJudgeStub(BLOCK_ILLEGAL), answer);
      expect(response.statusCode).toBe(409);
      expect(response.json()).toStrictEqual({
        error: "PUBLICATION_CONTENT_REFUSED",
        message: REFUSED_MESSAGE,
        statement: { outcome: "BLOCK", parts: ["QUESTION", "ARGUMENTS"], ground: "TERMS_AND_POSSIBLY_ILLEGAL", automated: true, visibility: "PRIVATE" }
      });
      expectNoTextOrIdentifier(response.body, answer, publicRefs);
      expect(counts).toEqual({ prepareKeyProvision: 0, publish: 0, abandonKeyProvision: 0, cipherCreate: 0 });
    });

    it("BLOCK without possibly_illegal → 409 with ground TERMS", async () => {
      const answer = servedAnswer();
      const { response, publicRefs } = await attempt(createPartJudgeStub(BLOCK_TERMS), answer);
      expect(response.statusCode).toBe(409);
      expect(response.json()).toStrictEqual({
        error: "PUBLICATION_CONTENT_REFUSED",
        message: REFUSED_MESSAGE,
        statement: { outcome: "BLOCK", parts: ["REVIEWS"], ground: "TERMS", automated: true, visibility: "PRIVATE" }
      });
      expectNoTextOrIdentifier(response.body, answer, publicRefs);
    });

    it("UNSURE with parts [] → 409 naming the kind its own call carried, ground TERMS", async () => {
      const answer = servedAnswer();
      const { response, publicRefs } = await attempt(createPartJudgeStub(UNSURE_NO_PARTS), answer);
      expect(response.statusCode).toBe(409);
      // One part kind per call: the question's call doubted without naming a part; the summary, claims and reviews were allowed.
      expect(response.json()).toStrictEqual({
        error: "PUBLICATION_CONTENT_REFUSED",
        message: REFUSED_MESSAGE,
        statement: { outcome: "UNSURE", parts: ["QUESTION"], ground: "TERMS", automated: true, visibility: "PRIVATE" }
      });
      expectNoTextOrIdentifier(response.body, answer, publicRefs);
    });

    for (const [label, step] of [
      ["a thrown transport failure", new PublicationJudgeFailure("JUDGE_TRANSPORT_FAILED")],
      ["an answer that is not JSON", "I cannot help with that."]
    ] as const) {
      it(`UNAVAILABLE (${label}) → 503 EXACT and nothing published`, async () => {
        const answer = servedAnswer();
        const { response, counts, publicRefs, records } = await attempt(createPartJudgeStub({ question: step }), answer);
        expect(response.statusCode).toBe(503);
        expect(response.json()).toStrictEqual(UNAVAILABLE_BODY);
        expectNoTextOrIdentifier(response.body, answer, publicRefs);
        expect(records.map((row) => row.outcome)).toEqual(["UNAVAILABLE"]);
        expect(counts).toEqual({ prepareKeyProvision: 0, publish: 0, abandonKeyProvision: 0, cipherCreate: 0 });
      });
    }

    it("a route composed without publicationContentCheck answers 503 EXACT and publishes nothing", async () => {
      const { api, publish, counts } = routeApi({});
      const response = await publish();
      await api.close();
      expect(response.statusCode).toBe(503);
      expect(response.json()).toStrictEqual(UNAVAILABLE_BODY);
      expect(counts).toEqual({ prepareKeyProvision: 0, publish: 0, abandonKeyProvision: 0, cipherCreate: 0 });
    });

    it("the judge switch, passed as a DETACHED `current` supplier, turns publishing into 503 and back", async () => {
      const judge = createPartJudgeStub({});
      const dir = mkdtempSync(join(tmpdir(), "hs-s02-route-switch-"));
      const flag = join(dir, "off");
      const judgeSwitch = createPublicationJudgeSwitch(judge, { offFlagPath: flag });
      const { current, switchOff } = judgeSwitch;
      const records: PublicationCheckRecord[] = [];
      const check = createPublicationContentCheck({
        judge: current,
        recorder: { record: async (row) => { records.push(row); } },
        clock: () => new Date("2026-09-29T12:00:00.000Z"),
        deadlineMs: D
      });
      const { api, publish } = routeApi({ publicationContentCheck: check });
      expect((await publish()).statusCode).toBe(201);
      expect(switchOff()).toBe(false);
      const off = await publish();
      expect(off.statusCode).toBe(503);
      expect(off.json()).toStrictEqual(UNAVAILABLE_BODY);
      rmSync(flag);
      expect((await publish()).statusCode).toBe(201);
      await api.close();
      rmSync(dir, { recursive: true, force: true });
      expect(judge.packets.length).toBe(2 * FIXTURE_CALLS);
      expect(records.map((row) => [row.outcome, row.failure_cause])).toEqual([
        ["ALLOW", null], ["UNAVAILABLE", "JUDGE_NOT_CONFIGURED"], ["ALLOW", null]
      ]);
    });
  });

  describe("R1 counter", () => {
    it("no route but a publish that passes preflight calls the judge", async () => {
      let calls = 0;
      const counting: PublicationJudgePort = {
        providerRef: "test:judge", modelId: "test-model",
        complete: async ({ packet }) => { calls += 1; return { text: bindJudgeAnswer(ALLOW, packet) }; }
      };
      const { check } = contentCheck(counting);
      const blocked = servedAnswer({ terminal: "BLOCKED" });
      const lifecycle = routeApi({ publicationContentCheck: check });
      const inject = (method: "GET" | "POST" | "DELETE", url: string, payload?: object) =>
        lifecycle.api.inject({ method, url, headers: mutationHeaders, ...(payload === undefined ? {} : { payload }) });
      await inject("POST", "/v1/asks", { question: "Should the test question stand?" });
      await inject("GET", `/v1/runs/${RUN_ID}`);
      await inject("GET", `/v1/runs/${RUN_ID}/answer`);
      await inject("GET", `/v1/runs/${RUN_ID}/visibility`);
      await inject("DELETE", `/v1/debates/${RUN_ID}`, {});
      await lifecycle.api.close();
      const refusedPreflight = routeApi({ publicationContentCheck: check, preflight: false });
      expect((await refusedPreflight.publish()).statusCode).toBe(404);
      await refusedPreflight.api.close();
      const blockedAnswer = routeApi({ publicationContentCheck: check, answer: blocked });
      expect((await blockedAnswer.publish()).statusCode).toBe(404);
      await blockedAnswer.api.close();
      expect(calls).toBe(0);
      const passing = routeApi({ publicationContentCheck: check });
      expect((await passing.publish()).statusCode).toBe(201);
      await passing.api.close();
      expect(calls).toBeGreaterThanOrEqual(1);
    });
  });

  // Security audit run 3, NV-46: one owner's publish content checks are counted by the `publishChecks` admission
  // scope (the parser's default: 10 per owner per fixed 24 h window) before any judge call, and a run whose latest
  // visibility is PUBLISHED is never judged.
  describe("NV-46 publish-check budget", () => {
    const LIMIT = 10;
    const WINDOW_MS = 24 * 60 * 60_000;
    const NOW = new Date("2026-09-29T12:00:00.000Z");
    const RATE_LIMITED = { error: "ADMISSION_RATE_LIMITED", message: "ADMISSION_RATE_LIMITED" };
    const deploymentLimiter = () => new AdmissionLimiter(admissionPolicyFromValue(
      ADMISSION_POLICY_DEPLOYMENT_REGISTER_ROW.value, ADMISSION_POLICY_DEPLOYMENT_REGISTER_ROW.sourceRef
    ));
    /** A judge that counts every call; BLOCK_ILLEGAL by default, so each admitted attempt is a 409. */
    function countingJudge(steps: Record<string, JudgeStubStep> = BLOCK_ILLEGAL) {
      const stub = createPartJudgeStub(steps);
      const counter = { calls: 0 };
      const judge: PublicationJudgePort = {
        providerRef: stub.providerRef, modelId: stub.modelId,
        complete: (input) => { counter.calls += 1; return stub.complete(input); }
      };
      return { judge, counter };
    }
    /** The refusal audit lines: one per route, reason and window. */
    function spyErrors() {
      const lines: string[] = [];
      const spy = vi.spyOn(console, "error").mockImplementation((...values: unknown[]) => { lines.push(values.map(String).join(" ")); });
      const admissionLines = () => lines.filter((line) => line.includes("api.admission.refused")).map((line) => JSON.parse(line));
      return { spy, admissionLines };
    }

    it("red: the 11th sequential publish is 429 with retry-after, and only ten checks reached the judge", async () => {
      const { judge, counter } = countingJudge();
      const { check, records } = contentCheck(judge);
      const errors = spyErrors();
      try {
        const { api, publish } = routeApi({ publicationContentCheck: check, admission: deploymentLimiter(), admissionClock: () => NOW });
        for (let attempt = 1; attempt <= LIMIT; attempt += 1) {
          const response = await publish();
          expect(response.statusCode, `attempt ${attempt}`).toBe(409);
          expect(response.json().error).toBe("PUBLICATION_CONTENT_REFUSED");
        }
        const eleventh = await publish();
        await api.close();
        expect(eleventh.statusCode).toBe(429);
        expect(eleventh.json()).toStrictEqual(RATE_LIMITED);
        expect(eleventh.headers["retry-after"]).toBe(String(WINDOW_MS / 1_000));
        expect(errors.admissionLines()).toEqual([
          { event: "api.admission.refused", route: "POST /v1/runs/{id}/publish", reason: "LIMIT", windowMs: WINDOW_MS }
        ]);
      } finally { errors.spy.mockRestore(); }
      expect(counter.calls).toBe(LIMIT * FIXTURE_CALLS);
      expect(records).toHaveLength(LIMIT);
    });

    it("red: 20 concurrent publishes of one owner admit exactly ten", async () => {
      const { judge, counter } = countingJudge();
      const { check, records } = contentCheck(judge);
      const errors = spyErrors();
      try {
        const { api, publish } = routeApi({ publicationContentCheck: check, admission: deploymentLimiter(), admissionClock: () => NOW });
        const responses = await Promise.all(Array.from({ length: 2 * LIMIT }, () => publish()));
        await api.close();
        expect(responses.filter((response) => response.statusCode === 409)).toHaveLength(LIMIT);
        const limited = responses.filter((response) => response.statusCode === 429);
        expect(limited).toHaveLength(LIMIT);
        for (const response of limited) expect(response.json()).toStrictEqual(RATE_LIMITED);
      } finally { errors.spy.mockRestore(); }
      expect(counter.calls).toBe(LIMIT * FIXTURE_CALLS);
      expect(records).toHaveLength(LIMIT);
    });

    it("red: the window is fixed from the first counted attempt; a publish after it is judged again", async () => {
      const { judge, counter } = countingJudge();
      const { check } = contentCheck(judge);
      let now = NOW;
      const errors = spyErrors();
      try {
        const { api, publish } = routeApi({ publicationContentCheck: check, admission: deploymentLimiter(), admissionClock: () => now });
        for (let attempt = 1; attempt <= LIMIT; attempt += 1) expect((await publish()).statusCode, `attempt ${attempt}`).toBe(409);
        expect((await publish()).statusCode).toBe(429);
        now = new Date(NOW.getTime() + WINDOW_MS);
        const twelfth = await publish();
        await api.close();
        expect(twelfth.statusCode).toBe(409);
      } finally { errors.spy.mockRestore(); }
      expect(counter.calls).toBe((LIMIT + 1) * FIXTURE_CALLS);
    });

    it("red: a run whose latest visibility is PUBLISHED is 404 RUN_NOT_FOUND and never judged", async () => {
      const { judge, counter } = countingJudge({});
      const { check, records } = contentCheck(judge);
      const { api, publish, counts } = routeApi({ publicationContentCheck: check, visibility: "PUBLISHED" });
      const response = await publish();
      await api.close();
      expect(response.statusCode).toBe(404);
      expect(response.json()).toStrictEqual({ error: "RUN_NOT_FOUND" });
      expect(counter.calls).toBe(0);
      expect(records).toEqual([]);
      expect(counts.prepareKeyProvision).toBe(0);
    });

    it("guard: a failed preflight is not counted", async () => {
      const admission = deploymentLimiter();
      const { judge, counter } = countingJudge();
      const { check } = contentCheck(judge);
      const refused = routeApi({ publicationContentCheck: check, preflight: false, admission });
      for (let attempt = 1; attempt <= 2 * LIMIT; attempt += 1) {
        const response = await refused.publish();
        expect(response.statusCode, `attempt ${attempt}`).toBe(404);
        expect(response.json()).toStrictEqual({ error: "RUN_NOT_FOUND" });
      }
      await refused.api.close();
      const passing = routeApi({ publicationContentCheck: check, admission });
      expect((await passing.publish()).statusCode).toBe(409);
      await passing.api.close();
      expect(counter.calls).toBe(FIXTURE_CALLS);
    });

    it("guard: a composition with no limiter admits every publish (ALLOW → 201)", async () => {
      const { judge, counter } = countingJudge({});
      const { check } = contentCheck(judge);
      const { api, publish, counts } = routeApi({ publicationContentCheck: check });
      for (let attempt = 1; attempt <= LIMIT + 1; attempt += 1) expect((await publish()).statusCode, `attempt ${attempt}`).toBe(201);
      await api.close();
      expect(counts.publish).toBe(LIMIT + 1);
      expect(counter.calls).toBe((LIMIT + 1) * FIXTURE_CALLS);
    });
  });

  describe("R13 source scan", () => {
    function sourceFiles(directory: string): string[] {
      const found: string[] = [];
      for (const entry of readdirSync(directory)) {
        if (entry === "node_modules" || entry === ".next" || entry === "generated" || entry.startsWith(".")) continue;
        const path = join(directory, entry);
        if (statSync(path).isDirectory()) found.push(...sourceFiles(path));
        else if (/\.(ts|tsx|mjs|js)$/u.test(entry)) found.push(path);
      }
      return found;
    }
    const IMPORTS_CHECK = /from\s+["'][^"']*publication-check\/[^"']*["']|import\(\s*["'][^"']*publication-check\//u;

    it("only the publish path, its composition, the synthesis check and the evaluation CLI import the check", () => {
      const importers = ["apps", "packages", "acceptance", "scripts", "deploy"]
        .flatMap((root) => {
          try { return sourceFiles(join(REPOSITORY_ROOT, root)); } catch { return []; }
        })
        .map((path) => relative(REPOSITORY_ROOT, path))
        .filter((path) => !path.startsWith("apps/api/src/publication-check/"))
        .filter((path) => !/\.test\.[a-z]+$/u.test(path))
        .filter((path) => IMPORTS_CHECK.test(readFileSync(join(REPOSITORY_ROOT, path), "utf8")))
        .sort();
      expect(importers).toEqual([
        "acceptance/hs-eval-s02.ts",
        // A version of a refused debate that can go public: its parts are judged by the same check, for what the check names.
        "apps/api/src/cleaned-version/page.ts",
        "apps/api/src/cleaned-version/prepare.ts",
        "apps/api/src/cleaned-version/publish.ts",
        "apps/api/src/cleaned-version/wiring.ts",
        "apps/api/src/index.ts",
        "apps/api/src/main.ts",
        // Decision 13: the page's sweep runs a contribution's and a report's text through the same check.
        // R22 decision 35: the check on a report uses the publication check's judge port.
        "apps/api/src/public-flag.ts",
        "apps/api/src/public-tree.ts",
        "apps/api/src/publications.ts",
        // A kept Make public: its try runs the same check, and its sweep keeps the key of the copy that passed.
        "apps/api/src/publish-request-try.ts",
        // The type of what a refusal names, which the sweep writes down; it calls nothing of the check.
        "apps/api/src/publish-request.ts",
        "apps/api/src/question-check/compose.ts",
        "apps/api/src/question-check/transport.ts",
        "apps/api/src/question-check/verdict.ts",
        "apps/api/src/synthesis-check/check.ts",
        "apps/api/src/synthesis-check/transport.ts"
      ]);
      expect(importers.filter((path) =>
        path.startsWith("apps/api/src/support/") || path.startsWith("apps/runner/") || path.startsWith("packages/")
      )).toEqual([]);
    });
  });

  describe("composition", () => {
    const main = readFileSync(join(REPOSITORY_ROOT, "apps/api/src/main.ts"), "utf8");

    /**
     * The object literals passed to main.ts's four `createPublicationContentCheck(` calls: an owner's Publish, the same check
     * in the sweeps (a finished Free debate, a contribution), the one a public debate's report goes through (0149), and the
     * one a kept Make public runs with its own guarded judge (publish-request-try.ts). None
     * is a second judge: the tests below hold that they differ only in where they record, in their time,
     * the register's D for an owner's Publish and the background time for the two the sweeps run (on the preview gate that
     * time also covers the gate's slot queue: tests/unit/content-checks-preview-route.test.ts), and in how many calls they
     * send at once on that gate (contentCheckCallsAtOnce).
     */
    function checkCompositions(): readonly string[] {
      const pieces = main.split("createPublicationContentCheck(").slice(1);
      expect(pieces).toHaveLength(4);
      return pieces.map((piece) => piece.slice(0, /\n\s*\}\)[;,]/u.exec(piece)!.index));
    }
    function checkComposition(): string {
      return checkCompositions()[0]!;
    }
    it("the sweeps' and the report's checks share the publish check's one judge switch: only the recorder, the usage row's subject kind, the time, the calls at once and the question about a deleted debate differ", () => {
      const [publish, sweep, report, kept] = checkCompositions() as [string, string, string, string];
      // A kept Make public asks the same judge and backups, at the gates' counts, and records where an owner's Publish records.
      expect(kept).toMatch(/^\{\s+\.\.\.over,/u);
      const lines = (composition: string) => composition.split("\n").map((line) => line.trim()).filter((line) => line !== "" && !/^(\{|\.\.\.over,|judge:.*|backups:.*)$/u.test(line));
      expect(lines(kept)).toEqual(lines(sweep));
      // One check for the two that ask by themselves, the kept press and the version made of a refused debate, each with that judge and those backups.
      expect(main).toMatch(/const backgroundPublicationCheck = \([^\n]*\) => createPublicationContentCheck\(\{\s+\.\.\.over,/u);
      for (const asks of ["createPublishRequestTry({", "cleanedVersionSweepOf({"]) {
        expect(main.split(asks)).toHaveLength(2);
        expect(main.split(asks)[1]!.slice(0, 700), asks).toMatch(/judge: publicationJudgeSwitch\.current,\s+backupJudges: publicationBackupJudges,\s+contentCheck: backgroundPublicationCheck,/u);
      }
      expect(main.split("backgroundPublicationCheck").length - 1).toBe(3);
      for (const composition of [publish, sweep, report]) {
        expect(composition).toContain("judge: publicationJudgeSwitch.current");
        expect(composition).toContain("clock: () => new Date()");
      }
      expect(publish.match(/deadlineMs\s*:\s*([^,\n}]+)/gu)).toEqual(["deadlineMs: publicationCheckPolicy.deadlineMs"]);
      for (const background of [sweep, report]) expect(background.match(/deadlineMs\s*:\s*([^,\n}]+)/gu)).toEqual(["deadlineMs: backgroundCheckDeadlineMs"]);
      expect(publish.match(/contentCheckCallsAtOnce\([^)]*\)/gu)).toEqual(['contentCheckCallsAtOnce(contentCheckRoute, "PUBLISH")']);
      for (const background of [sweep, report]) expect(background.match(/contentCheckCallsAtOnce\([^)]*\)/gu)).toEqual(['contentCheckCallsAtOnce(contentCheckRoute, "BACKGROUND")']);
      expect(main.split("createPublicationJudgeTransport(").length - 1).toBe(1);
      expect(main.split("createPublicationJudgeSwitch(").length - 1).toBe(1);
      expect(publish).toContain('recordUsage: (row) => new PostgresPublicFlagRepository(pool).recordCheckUsage({ subjectKind: "RUN", subjectId: row.subject_id,');
      expect(report).toContain('recordUsage: (row) => new PostgresPublicFlagRepository(pool).recordCheckUsage({ subjectKind: "PUBLIC_REPORT", subjectId: row.subject_id,');
      const timeless = (composition: string) => composition.replace(/deadlineMs: [^\n]+/u, "deadlineMs: ?").replace(/contentCheckCallsAtOnce\(contentCheckRoute, "[A-Z]+"\)/u, "contentCheckCallsAtOnce(contentCheckRoute, ?)");
      const shared = (composition: string) => timeless(composition).replace(/recorder:[^\n]*\n/u, "").replace(/subjectKind: "[A-Z_]+"/u, 'subjectKind: "?"');
      // The sweeps' check records exactly where an owner's Publish records; the report's records name the report.
      expect(timeless(sweep)).toBe(timeless(publish));
      // A report's check names the report, not a debate a person could have deleted: the only one that does not ask.
      const asks = "  mayStillSend: debateMayBeSent,\n";
      expect(publish).toContain(asks);
      expect(shared(report)).toBe(shared(publish).replace(asks, ""));
    });
    it("main.ts wires D from the register's publicationCheckPolicy row into the checks and the judge transport, and nothing else", () => {
      const composition = checkComposition();
      expect(composition.match(/deadlineMs\s*:\s*([^,\n}]+)/gu)).toEqual(["deadlineMs: publicationCheckPolicy.deadlineMs"]);
      expect(main).toContain('const publicationCheckPolicy = await boot.run("publication-check-policy", () => readPublicationCheckPolicy(pool, environment.REGISTER_VERSION));');
      expect(main).toMatch(/createPublicationJudgeTransport\(supportModelTarget, \{[^}]*\bdeadlineMs: publicationCheckPolicy\.deadlineMs\b/u);
      // The background time is D itself, with the gate's slot wait added only on the gate route.
      expect(main).toContain("const backgroundCheckDeadlineMs = contentCheckBackgroundDeadlineMs(contentCheckRoute, publicationCheckPolicy.deadlineMs);");
      for (const each of checkCompositions()) expect(each).not.toMatch(/\b\d[\d_]*\b/u);
    });
    // R-D: the UI proxy lifts its 30 s ceiling for the publish route ONLY, above the API's whole publish budget. D comes
    // from the register now, so the ceiling is held against the largest D the row accepts, probed by behaviour.
    it("the UI proxy's publish ceiling exceeds the largest D the register accepts by at least 20 s, and every other route keeps 30 s", () => {
      const route = readFileSync(join(REPOSITORY_ROOT, "apps/ui/app/api/[...path]/route.ts"), "utf8");
      const constant = (name: string) => Number(new RegExp(`const ${name} = ([\\d_]+);`, "u").exec(route)?.[1]?.replaceAll("_", ""));
      expect(constant("UPSTREAM_TIMEOUT_MS")).toBe(30_000);
      const value = (deadline: number) => ({ kind: "PUBLICATION_CHECK_POLICY", deadline_ms: deadline });
      const largestD = 60_000;
      expect(publicationCheckPolicyFromValue(value(largestD), "x").deadlineMs).toBe(largestD);
      expect(() => publicationCheckPolicyFromValue(value(largestD + 1), "x")).toThrow();
      expect(constant("PUBLISH_UPSTREAM_TIMEOUT_MS")).toBeGreaterThanOrEqual(largestD + 20_000);
    });

    it("main.ts composes the check from the support target, the record repository and the local-only switch", () => {
      expect(main).toContain("createPublicationContentCheck(");
      expect(main).toContain("createPublicationJudgeTransport(supportModelTarget");
      expect(main).toContain("new PostgresPublicationCheckRecordRepository(pool)");
      // The boot script owns no process signal (tests/architecture/t1-argon2-worker-contract.test.ts:495,
      // :706-707): it hands the real process to the installer, which the next test drives.
      // FIX-HS2-p1 sd-N5: only a LOCAL deployment has the switch — its flag path and its signal.
      expect(main).toMatch(/const publicationJudgeOffFlag = environment\.DEPLOYMENT_MODE === "hosted"\s*\?\s*null\s*:\s*publicationJudgeOffFlagPath\(environment\.API_PORT\);/u);
      expect(main).toContain("createPublicationJudgeSwitch(");
      expect(main).toMatch(/\{ offFlagPath: publicationJudgeOffFlag \}\)/u);
      expect(main).toMatch(/if \(publicationJudgeOffFlag !== null\) installPublicationJudgeSwitchSignal\(process, publicationJudgeSwitch\);/u);
      expect(main.split("installPublicationJudgeSwitchSignal(process").length - 1).toBe(1);
      expect(main).not.toMatch(/process\.(on|once|addListener)\(\s*["']SIG/u);
      const start = main.indexOf("const api = buildApi({");
      expect(start).toBeGreaterThan(-1);
      const argument = main.slice(start, main.indexOf("\n});", start));
      expect(argument).toMatch(/^\s+publicationContentCheck,?$/mu);
      // The check reads the switch through its detached supplier, and the switch exists before the check.
      expect(main).toMatch(/judge:\s*publicationJudgeSwitch\.current\b/u);
      expect(main.indexOf("createPublicationJudgeSwitch(")).toBeLessThan(main.indexOf("createPublicationContentCheck("));
    });

    // FIX-HS2-p2 api-N2: the signal listener never throws into the process — a failing switch logs a content-free code.
    it("SIGUSR2 never throws: a directory at the flag path, and a switch that throws, each log one content-free line", async () => {
      const signals = new EventEmitter();
      const lines: string[] = [];
      const dir = mkdtempSync(join(tmpdir(), "hs-s02-signal-n2-"));
      try {
        const flag = join(dir, "off");
        mkdirSync(flag);
        installPublicationJudgeSwitchSignal(signals, createPublicationJudgeSwitch(createJudgeStub([ALLOW]), { offFlagPath: flag }), (line) => lines.push(line));
        expect(() => signals.emit("SIGUSR2")).not.toThrow();
        const throwing = new EventEmitter();
        installPublicationJudgeSwitchSignal(throwing, { switchOff: () => { throw Object.assign(new Error("secret /home/owner path"), { code: "EISDIR" }); } }, (line) => lines.push(line));
        expect(() => throwing.emit("SIGUSR2")).not.toThrow();
        expect(lines).toEqual([
          "{\"event\":\"api.publication_check.switch\",\"configured\":false}",
          "{\"event\":\"api.publication_check.switch\",\"error\":\"PUBLICATION_JUDGE_SWITCH_FAILED\"}"
        ]);
      } finally { rmSync(dir, { recursive: true, force: true }); }
    });

    it("SIGUSR2 switches the judge OFF idempotently and logs one content-free line per signal; removing the flag restores it", async () => {
      const signals = new EventEmitter();
      const lines: string[] = [];
      const judge = createPartJudgeStub({});
      const dir = mkdtempSync(join(tmpdir(), "hs-s02-signal-"));
      const flag = join(dir, "off");
      const judgeSwitch = createPublicationJudgeSwitch(judge, { offFlagPath: flag });
      installPublicationJudgeSwitchSignal(signals, judgeSwitch, (line) => lines.push(line));
      expect(signals.listenerCount("SIGUSR2")).toBe(1);
      const records: PublicationCheckRecord[] = [];
      const check = createPublicationContentCheck({
        judge: judgeSwitch.current,
        recorder: { record: async (row) => { records.push(row); } },
        clock: () => new Date("2026-09-29T12:00:00.000Z"),
        deadlineMs: D
      });
      const { api, publish } = routeApi({ publicationContentCheck: check });
      signals.emit("SIGUSR2");
      expect((await publish()).statusCode).toBe(503);
      signals.emit("SIGUSR2");
      expect((await publish()).statusCode).toBe(503);
      rmSync(flag);
      expect((await publish()).statusCode).toBe(201);
      await api.close();
      rmSync(dir, { recursive: true, force: true });
      expect(lines).toEqual([
        "{\"event\":\"api.publication_check.switch\",\"configured\":false}",
        "{\"event\":\"api.publication_check.switch\",\"configured\":false}"
      ]);
      expect(records.map((row) => row.failure_cause)).toEqual(["JUDGE_NOT_CONFIGURED", "JUDGE_NOT_CONFIGURED", null]);
    });
  });
});

/**
 * Migration 0237: with waits wired (main.ts), a Publish whose check could not run is kept as a wait (202) while its grant is live; a
 * verdict is never waited on; a second press while it waits asks nothing; "Stop waiting"; the visibility read tells the owner.
 */
describe("publishing waits for its checks (0237)", () => {
  const WAITING_BODY = { state: "WAITING_FOR_CHECKS" };
  function waitFake(initial: PublishWait | null = null, keeps = true) {
    const opened: { runId: string; grantToken: string; answerId: string; answerVersion: number; sessionId: string; publicCopyDigest: string }[] = [];
    const counts = { readOwn: 0, cancel: 0, seen: 0 };
    let current = initial;
    const waits: PublishWaits = {
      open: async ({ runId, authenticated, grantToken, answer, publicCopyDigest }) => {
        opened.push({ runId, grantToken, answerId: answer.answer_id, answerVersion: answer.answer_version, sessionId: authenticated.session.session_id,
          publicCopyDigest });
        if (keeps) current = { state: "WAITING" };
        return keeps;
      },
      readOwn: async () => { counts.readOwn += 1; return current; },
      markSeen: async () => { counts.seen += 1; },
      readOwnList: async () => new Map(),
      cancel: async () => {
        counts.cancel += 1;
        if (current?.state !== "WAITING") return "NOT_WAITING";
        current = null;
        return "CANCELLED";
      }
    };
    return { waits, opened, counts };
  }

  for (const [name, failure] of [
    ["every AI it asked failed", new PublicationJudgeFailure("JUDGE_TRANSPORT_FAILED")],
    ["a money stop at the gate (no other AI is asked)", new PublicationJudgeFailure("JUDGE_TRANSPORT_FAILED", true, true)]
  ] as const) {
    it(`the publication check could not run (${name}): 202, the press kept as a wait with its grant and answer, nothing provisioned or published`, async () => {
      const judge = createPartJudgeStub({ question: failure });
      const { check } = contentCheck(judge);
      const answer = servedAnswer();
      const wait = waitFake();
      const { api, publish, counts } = routeApi({ answer, publicationContentCheck: check, publishWaits: wait.waits });
      const response = await publish();
      expect(response.statusCode).toBe(202);
      expect(response.json()).toEqual(WAITING_BODY);
      // Bound to the press's session and to the digest of the very snapshot this Publish builds.
      expect(wait.opened).toEqual([{ runId: RUN_ID, grantToken: GRANT_TOKEN, answerId: answer.answer_id, answerVersion: answer.answer_version,
        sessionId: authenticated.session.session_id, publicCopyDigest: expect.stringMatching(/^[0-9a-f]{64}$/u) }]);
      expect(counts).toEqual({ prepareKeyProvision: 0, publish: 0, abandonKeyProvision: 0, cipherCreate: 0 });
      await api.close();
    });
  }

  it("the wait is bound to the copy built before the check that could not run, never to one built after its tries", async () => {
    // A story written while the press's checks were tried (they can take a minute or more): the person never saw it.
    const STORY: PublicStoryShort = { headline: STORY_TEST_BODY.short.headline, summary: STORY_TEST_BODY.short.summary,
      confidence: STORY_TEST_BODY.short.confidence, paths: [...STORY_TEST_BODY.short.paths], change: STORY_TEST_BODY.short.change, reviewer_note: null };
    const keptDigest = async (input: { stories: PublicationStoryReader; check?: (written: () => void) => PublicationContentCheck;
      synthesisPublishGate?: SynthesisPublishGate }) => {
      const wait = waitFake();
      const judge = createPartJudgeStub({ question: new PublicationJudgeFailure("JUDGE_TRANSPORT_FAILED") });
      const { api, publish } = routeApi({ publicationContentCheck: contentCheck(judge).check, publishWaits: wait.waits, stories: input.stories,
        ...(input.check === undefined ? {} : { publicationContentCheck: input.check(() => undefined) }),
        ...(input.synthesisPublishGate === undefined ? {} : { synthesisPublishGate: input.synthesisPublishGate }) });
      expect((await publish()).statusCode).toBe(202);
      await api.close();
      expect(wait.opened).toHaveLength(1);
      return wait.opened[0]!.publicCopyDigest;
    };
    const seen = await keptDigest({ stories: { readStoryShort: async () => null } });
    expect(await keptDigest({ stories: { readStoryShort: async () => STORY } })).not.toBe(seen);
    // The publication check could not run: the story is written while it is tried, after its copy was built.
    let written = false;
    const failing = contentCheck(createPartJudgeStub({ question: new PublicationJudgeFailure("JUDGE_TRANSPORT_FAILED") })).check;
    expect(await keptDigest({ stories: { readStoryShort: async () => (written ? STORY : null) },
      check: () => ({ check: async (input) => { written = true; return failing.check(input); } }) })).toBe(seen);
    // The end-of-debate check could not run: the story is written while it is tried, after the press's copy was built.
    written = false;
    expect(await keptDigest({ stories: { readStoryShort: async () => (written ? STORY : null) },
      synthesisPublishGate: { decide: async () => { written = true; return "UNAVAILABLE"; } } })).toBe(seen);
  });

  it("the end-of-debate check could not run: 202, and the publication check is not asked", async () => {
    const judge = createPartJudgeStub({});
    const { check } = contentCheck(judge);
    const wait = waitFake();
    const { api, publish, counts } = routeApi({ publicationContentCheck: check, synthesisPublishGate: { decide: async () => "UNAVAILABLE" }, publishWaits: wait.waits });
    const response = await publish();
    expect(response.statusCode).toBe(202);
    expect(response.json()).toEqual(WAITING_BODY);
    expect(wait.opened).toHaveLength(1);
    expect(judge.packets).toHaveLength(0);
    expect(counts.publish).toBe(0);
    await api.close();
  });

  it("a debate deleted while its publication check runs answers as any deleted debate does: 404, no wait opened, nothing published", async () => {
    const wait = waitFake();
    const judge = createPartJudgeStub({});
    const check = createPublicationContentCheck({ judge: () => judge, recorder: { record: async () => { throw new Error("a record of a debate that is gone"); } },
      clock: () => new Date("2026-09-29T12:00:00.000Z"), deadlineMs: D, mayStillSend: async () => false });
    const { api, publish, counts } = routeApi({ publicationContentCheck: check, publishWaits: wait.waits });
    const response = await publish();
    expect([response.statusCode, response.json()]).toEqual([404, { error: "RUN_NOT_FOUND" }]);
    expect(judge.packets).toHaveLength(0);
    expect(wait.opened).toEqual([]);
    expect(counts.publish).toBe(0);
    await api.close();
  });

  it("a verdict is never waited on: a refusal, a flag and a removal answer as before, and an allowed check publishes at its first try", async () => {
    const refusing = waitFake();
    const blocked = routeApi({ publicationContentCheck: contentCheck(createPartJudgeStub(BLOCK_TERMS)).check, publishWaits: refusing.waits });
    const refused = await blocked.publish();
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ error: "PUBLICATION_CONTENT_REFUSED", statement: { outcome: "BLOCK", parts: ["REVIEWS"] } });
    await blocked.api.close();
    for (const [decision, status] of [["APPROVAL_REQUIRED", 409], ["REMOVED", 410]] as const) {
      const flagged = routeApi({ publicationContentCheck: contentCheck(createPartJudgeStub({})).check, synthesisPublishGate: { decide: async () => decision },
        publishWaits: refusing.waits });
      expect((await flagged.publish()).statusCode).toBe(status);
      await flagged.api.close();
    }
    const allowed = routeApi({ publicationContentCheck: contentCheck(createPartJudgeStub({})).check, publishWaits: refusing.waits });
    const published = await allowed.publish();
    expect(published.statusCode).toBe(201);
    expect(published.json()).toMatchObject({ state: "PUBLISHED" });
    expect(allowed.counts.publish).toBe(1);
    await allowed.api.close();
    expect(refusing.opened).toEqual([]);
  });

  it("a wait that cannot be kept (the grant ran out meanwhile, or the debate may not wait): the house 503 as before; and without waits wired", async () => {
    const judge = createPartJudgeStub({ question: new PublicationJudgeFailure("JUDGE_TRANSPORT_FAILED") });
    const refusedWait = waitFake(null, false);
    const kept = routeApi({ publicationContentCheck: contentCheck(judge).check, publishWaits: refusedWait.waits });
    const response = await kept.publish();
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual(UNAVAILABLE_BODY);
    expect(refusedWait.opened).toHaveLength(1);
    await kept.api.close();
    const unwired = routeApi({ publicationContentCheck: contentCheck(judge).check });
    expect((await unwired.publish()).statusCode).toBe(503);
    await unwired.api.close();
  });

  it("a second press while it waits: 202 at once, with no check asked and no second wait", async () => {
    const judge = createPartJudgeStub({});
    const decided: string[] = [];
    const wait = waitFake({ state: "WAITING" });
    const { api, publish, counts } = routeApi({ publicationContentCheck: contentCheck(judge).check,
      synthesisPublishGate: { decide: async () => { decided.push("asked"); return "PROCEED"; } }, publishWaits: wait.waits });
    const response = await publish();
    expect(response.statusCode).toBe(202);
    expect(response.json()).toEqual(WAITING_BODY);
    expect(decided).toEqual([]);
    expect(judge.packets).toHaveLength(0);
    expect(wait.opened).toEqual([]);
    expect(counts.publish).toBe(0);
    await api.close();
  });

  it("Stop waiting: CANCELLED, then NOT_WAITING; 404 when waits are not wired", async () => {
    const wait = waitFake({ state: "WAITING" });
    const { api } = routeApi({ publishWaits: wait.waits });
    const cancel = () => api.inject({ method: "POST", url: `/v1/runs/${RUN_ID}/publish-wait/cancel`, headers: mutationHeaders, payload: {} });
    const first = await cancel();
    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({ state: "CANCELLED" });
    expect((await cancel()).json()).toEqual({ state: "NOT_WAITING" });
    expect(wait.counts.cancel).toBe(2);
    await api.close();
    const unwired = routeApi({});
    expect((await unwired.api.inject({ method: "POST", url: `/v1/runs/${RUN_ID}/publish-wait/cancel`, headers: mutationHeaders, payload: {} })).statusCode).toBe(404);
    await unwired.api.close();
  });

  it("the visibility read tells the owner of a private debate where its wait stands, and nothing for a public one", async () => {
    const waits: readonly PublishWait[] = [{ state: "WAITING" },
      { state: "REFUSED", statement: { outcome: "BLOCK", parts: ["QUESTION"], ground: "TERMS", automated: true, visibility: "PRIVATE" } }, { state: "NOT_CHECKED" }];
    for (const wait of waits) {
      const fake = waitFake(wait);
      const { api } = routeApi({ publishWaits: fake.waits });
      const read = await api.inject({ method: "GET", url: `/v1/runs/${RUN_ID}/visibility`, headers: mutationHeaders });
      expect(read.statusCode).toBe(200);
      expect(read.json()).toEqual({ state: "PRIVATE", public_ref: null, publish_wait: wait });
      // An ending told on the page is no longer news on the owner's list; a wait still open is not marked seen.
      expect(fake.counts.seen).toBe(wait.state === "WAITING" ? 0 : 1);
      await api.close();
    }
    const published = routeApi({ visibility: "PUBLISHED", publishWaits: waitFake({ state: "WAITING" }).waits });
    const read = await published.api.inject({ method: "GET", url: `/v1/runs/${RUN_ID}/visibility`, headers: mutationHeaders });
    expect(read.json()).not.toHaveProperty("publish_wait");
    await published.api.close();
  });
});
