// tests/unit/private-copy-dig-brief.test.ts
// A dig's brief inside the person's private copy of a public debate (POST /v1/asks/dig-brief with `keep_private`; apps/api/src/private-copy.ts):
// with the site's switch off the route is exactly as before; on, the place is checked as Start checks a dig kept private (each refusal with
// Start's code, nothing read by an AI), the brief is written from the copy's own text of the place (never the public page as it is now, never
// a dig a review hid), and it is signed for the copy: its candidates and lines vouch for a dig on that copy only, a public brief's never do,
// and it never carries the lines that vouch that nothing was typed. Then Start through POST /v1/asks: a dig on the live copy takes only the
// copy's brief, a public dig never takes it, and a dig that makes the copy takes the page's brief as before. Made-up words and ids.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApi, type AdmissionView, type AskApplication } from "@debateai/api";
import { DIG_OPEN_POINT_GONE, DigBriefResponseSchema, PublicDebateSchema, type AskRequest, type DigBriefCandidatePath, type PublicDebate, type StartPaths } from "@debateai/contract";
import type { DigBriefMaterial } from "@debateai/judgement";
import {
  BILLING_PLANS_DEPLOYMENT_REGISTER_ROW, billingPlansFromValue, debateShapePolicyStartValues, debateShapeStartStepStartValues,
  type DebateShapePolicy, type PlanId
} from "@debateai/register";
import type { AskBilling } from "../../apps/api/src/ask-billing.js";
import type { PrivateCopyDig, PrivateCopyPorts } from "../../apps/api/src/private-copy.js";
import { signBriefCandidatePaths, type AskStartHandOver } from "../../apps/api/src/start-paths-at-ask.js";
import { digBriefLinesOf } from "../../apps/api/src/question-check/typed-texts.js";
import { briefLineHash, digBriefLineHashes, digBriefSlotsOf, newStartStepKey, signDigBriefWords } from "../../apps/api/src/start-step/signing.js";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";
import { pageForDigOver } from "../support/page-for-dig.js";

/** The copy's own digs' receipt read (their one-company fact, apps/api private-copy.ts): no receipt here, so each reads as several companies. */
const NO_RECEIPT_POOL = { query: async () => ({ rows: [] }) } as never;

// Sealing and opening under a run's key are stand-ins: what is sealed is kept as it is, so the copy's own rows reach the page's reader.
vi.mock("@debateai/db", async (importOriginal) => {
  const real = await importOriginal<typeof import("@debateai/db")>();
  return { ...real,
    withRunContentLease: async (_pool: unknown, _runs: readonly string[], use: () => Promise<unknown>) => use(),
    encryptAttestedContentForRun: async (_pool: unknown, runId: string, carrier: string, id: string, content: unknown) =>
      ({ envelope: { sealed: { runId, carrier, id, content } }, attestation: Buffer.alloc(32, 7) }),
    decryptContentForRun: async (_pool: unknown, _runId: string, _carrier: string, _id: string, envelope: { sealed?: { content: unknown } }) => {
      if (envelope.sealed === undefined) throw new Error("WRONG_SEAL");
      return envelope.sealed.content;
    } };
});

const KEY = newStartStepKey();
const IDENTITY = testHttpIdentity("private-copy-dig-brief");
const OWNER = IDENTITY.authenticated.ownerRef;
const SCOPE = `owner:${OWNER}`;
const HEADERS = testSessionHeaders(IDENTITY, true);
const RUN_ID = "11111111-1111-4111-8111-111111111111";
const PUBLIC_REF = "33333333-3333-4333-8333-333333333333";
const PUBLIC_ROOT = "44444444-4444-4444-8444-444444444444";
const OWN_RUN = "55555555-5555-4555-8555-555555555555";
const COPY_ID = "66666666-6666-4666-8666-666666666666";
const OWN_ROW = "77777777-7777-4777-8777-777777777777";
const HIDDEN_RUN = "88888888-8888-4888-8888-888888888888";
const HIDDEN_ROW = "99999999-9999-4999-8999-999999999999";
const OTHER_COPY = "abababab-abab-4bab-8bab-abababababab";
const RESERVATION = "12121212-1212-4212-8212-121212121212";
const MADE_AT = "2026-12-10T09:00:00.000Z";
const PLANS = billingPlansFromValue(BILLING_PLANS_DEPLOYMENT_REGISTER_ROW.value, BILLING_PLANS_DEPLOYMENT_REGISTER_ROW.sourceRef);
const LINE = "Which risk of the second pier matters most, and what follows from it?";
const BRIEF = Object.freeze({
  goal_question: LINE,
  candidates: ["Winter storms close it", "The ferry company leaves", "The town cannot pay for repairs"],
  done_when: "Each risk has a likelihood with a reason.",
  already_found: [],
  questions: [{ text: "Which winters do you mean?", answers: ["The last ten", "The next ten"] }],
  needs_facts: false,
  note_for_debaters: "Weigh the three risks against each other.",
  note_per_candidate: "Argue how likely your path's risk is, and what would follow from it."
});

/** A page with the path pos-a at `line`, and the contributions given (a dig's own rewrite with the paths it found). */
const pageWith = (line: string, contributions: readonly unknown[] = []): PublicDebate => PublicDebateSchema.parse({ public_ref: PUBLIC_REF,
  author_pseudonym: "a-made-up-name", published_at: "2026-12-01T09:00:00.000Z", question: "Should the town build a second ferry pier?", language: "en",
  answer: { terminal: "COMPONENTS_ONLY", verdict: null, verdict_available: false, confidence_band: null, summary_segments: [{ text: "The first answer." }], badges: [],
    residual_objections: [], reversal_point: "none", as_of: "2026-12-01T09:00:00.000Z", nodes: [], edges: [], tree_included: false },
  story_short: { headline: "Headline.", summary: "Summary.", confidence: "Fairly sure.", reviewer_note: null, change: { text: "What would change it.", node_refs: [] },
    paths: [{ position_ref: "pos-a", fate: "HELD_UP", line, node_refs: [] }, { position_ref: "b1", fate: "FELL", line: "Another public line.", node_refs: [] }] },
  ...(contributions.length === 0 ? {} : { contributions }) });
const digRow = (updateRef: string, line: string, pathLine: string) => ({ position_ref: "pos-a", contributor: null, contributed_on: "2026-12-11", line,
  summary: "A summary.", fate: "HELD_UP", what_changed: [], update_ref: updateRef, own_rewrite: true, on_ref: null,
  dig_paths: [{ position_ref: "x1", line: pathLine, fate: "HELD_UP", points: [] }, { position_ref: "x2", line: "ANOTHER-OWN-DIG-PATH-LINE", fate: "HELD_UP", points: [] }] });
// The public page as it reads now: the path moved on after the copy was made, and a public dig a review later took off the copy's moment
// still shows there (the copy's read leaves it out).
const LIVE = pageWith("LIVE-PATH-LINE");
// The copy as its page reads it: the path as of the copy's moment, and the person's own private dig with the path it found.
const COPY_VIEW = pageWith("COPY-PATH-LINE", [digRow(OWN_ROW, "OWN-DIG-LINE", "OWN-DIG-PATH-LINE")]);

type Copy = NonNullable<Awaited<ReturnType<PrivateCopyPorts["copies"]["readOwnCopy"]>>>;
type Line = Copy["line"][number];
const ownLine = (runId: string, updateId: string): Line => ({ update_id: updateId, run_id: runId, parent_run_id: PUBLIC_ROOT, position_ref: "pos-a", kind: "DIG",
  climb_step: 0, attempt: 1, cause_kind: "DIG_SETTLED", cause_id: null, copy_version: 1, taken_at: MADE_AT, state: "READY", changed: true, based_on_kind: "PAGE",
  based_on_id: null, fate_before: "HELD_UP", fate_after: "HELD_UP", failure_code: null, writer_lineage: null, checker_lineage: null, rounds: 1, artifact_refs: null,
  recorded_at: MADE_AT, content: null });
const ownDig = (runId: string, hidden = false): Copy["digs"][number] => ({ dig_run_id: runId, dig_order: 1, parent_kind: "PUBLIC", parent_run_id: PUBLIC_ROOT,
  parent_update_id: null, parent_public_ref: null, position_ref: "pos-a", dig_level: 1, holds_private_text: false, copy_version: 1, joined_at: MADE_AT,
  finished: true, ...(hidden ? { hidden_by_review: true } : {}) });
// The copy as the database reads it for its owner: the dig a review hid is listed, but its rows are not in the line (0269's read_own_copy).
const COPY: Copy = { copy_id: COPY_ID, publication_ref: PUBLIC_REF, root_run_id: PUBLIC_ROOT, made_at: MADE_AT, rests_on_seq: 3, rests_on_update_id: null,
  rests_on_at: MADE_AT, version: 1, state: "OPEN", digs: [ownDig(OWN_RUN), ownDig(HIDDEN_RUN, true)], line: [ownLine(OWN_RUN, OWN_ROW)], answers: [] };

const POLICY_ON: DebateShapePolicy = { ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues() };
const VIEW: AdmissionView = Object.freeze({ registerVersion: 31, debateShapePolicy: POLICY_ON, modelScorecardInForce: false });

type Setup = Readonly<{ offered?: boolean; wired?: false; plan?: PlanId; hidden?: boolean; copy?: Copy | null; level?: number;
  /** What 0272's check answers for each parent run (ALLOWED unless named); "THROWS": the check fails. */
  check?: Readonly<Record<string, string>>; checkThrows?: true; copyReadThrows?: true;
  /** The page's text revision as the copy's dig reads it (4 unless said); null: it cannot be read. */
  revision?: number | null;
  /** The copy as each read of it answers, in turn (the last one from then on): a review landing between two reads. */
  copies?: readonly Copy[] }>;

function apiOver(setup: Setup = {}) {
  const seen: DigBriefMaterial[] = [];
  const checked: unknown[] = [];
  const submitted: unknown[][] = [];
  const released: string[] = [];
  const touched: string[] = [];
  const application = {
    submit: async (...args: unknown[]) => { submitted.push(args); return { run_ref: RUN_ID, status: "QUEUED" as const }; },
    readRunAnswer: async () => null
  } as unknown as AskApplication;
  const billing: AskBilling = Object.freeze({ plans: PLANS, coarseFit: {} as never, clock: () => new Date("2026-12-12T10:00:00.000Z"),
    entitlements: { current: async () => ({ planId: setup.plan ?? "PLUS", eventId: "3c1d5e7f-9a2b-4c6d-8e0f-1a3b5c7d9e2f" }) } });
  const copy = setup.copy === undefined ? setup.copies?.[0] ?? COPY : setup.copy;
  let copyReads = 0;
  const asOfAdded: unknown[] = [];
  const digs: Readonly<Record<string, PrivateCopyDig>> = Object.fromEntries((copy?.digs ?? []).map((dig) => [dig.dig_run_id, { owner_ref: OWNER,
    publication_ref: PUBLIC_REF, dig_level: dig.dig_level, state: copy!.state, deleted: false, hidden_by_review: dig.hidden_by_review === true }]));
  const watch = <F extends (...args: never[]) => unknown>(name: string, use: F): F => ((...args: Parameters<F>) => { touched.push(name); return use(...args); }) as F;
  const ports: PrivateCopyPorts = {
    offered: setup.offered ?? true, pool: NO_RECEIPT_POOL,
    digOfRun: watch("digOfRun", async (runId: string) => digs[runId.toLowerCase()] ?? null),
    copies: {
      reserveDig: watch("reserveDig", async () => ({ outcome: "RESERVED" as const, reservationId: RESERVATION, digLevel: 1 })),
      checkDig: watch("checkDig", async (input: Parameters<NonNullable<PrivateCopyPorts["copies"]["checkDig"]>>[0]) => {
        checked.push(input);
        if (setup.checkThrows === true) throw new Error("DOWN");
        const outcome = setup.check?.[input.parentRunId] ?? "ALLOWED";
        return { outcome: outcome as never, digLevel: outcome === "ALLOWED" ? 1 : null };
      }),
      joinReserved: watch("joinReserved", async () => ({ outcome: "JOINED" as const, copyId: COPY_ID, digOrder: 2, digLevel: 1, holdsPrivateText: true })),
      releaseReservation: watch("releaseReservation", async (_owner: string, id: string) => { released.push(id); return "RELEASED" as const; }),
      recordPicks: watch("recordPicks", async () => "RECORDED" as const),
      recordMaterial: watch("recordMaterial", async () => "RECORDED" as const),
      readOwnTextRevision: watch("readOwnTextRevision", async () => (setup.revision === undefined ? 4 : setup.revision)),
      readOwnCopy: watch("readOwnCopy", async () => {
        if (setup.copyReadThrows === true) throw new Error("DOWN");
        copyReads += 1;
        return setup.copies === undefined ? copy : setup.copies[Math.min(copyReads, setup.copies.length) - 1]!;
      }),
      readOwnPage: watch("readOwnPage", async () => null),
      reopenDig: watch("reopenDig", async () => "NOT_FOUND" as const),
      listOwnCopies: watch("listOwnCopies", async () => ({ copies: [], more: false }))
    },
    readPublicDebate: watch("readPublicDebate", async (ref: string) => (ref === PUBLIC_REF ? LIVE : null)),
    readPublicDebateAsOf: watch("readPublicDebateAsOf", async (ref: string, _asOf: unknown, added: unknown) => {
      asOfAdded.push(added);
      return ref === PUBLIC_REF ? COPY_VIEW : null;
    }),
    readPublicPageForDig: watch("readPublicPageForDig", pageForDigOver(() => ports)),
    isUnderReview: watch("isUnderReview", async () => setup.hidden === true)
  };
  const api = buildApi({
    application, sessions: { ...testSessionApplication([IDENTITY]), readSensitiveDataConsent: async () => "given" as const },
    allowedOrigin: TEST_APP_ORIGIN, askBilling: billing, startStepKey: KEY, admissionView: async () => VIEW,
    questionCheck: { check: async () => ({ outcome: "PASS" as const }) },
    digBrief: { read: async (_ownerRef: string, material: DigBriefMaterial) => { seen.push(material); return { source: "AI" as const, brief: BRIEF }; } },
    publicTree: {
      pool: {} as never,
      ownPage: { holdsPrivateDig: async () => false, standsSince: async () => null },
      tree: {
        readDigParent: async (ref: string, digRef: string | null) => (ref !== PUBLIC_REF || digRef !== null ? null
          : { root_run_id: PUBLIC_ROOT, parent_run_id: PUBLIC_ROOT, level: setup.level ?? 1, writing: false }),
        readTreeOfRun: async () => null,
        readCards: async () => ({ taken: new Map(), arriving: new Set(), joined: new Map() }),
        join: async () => ({ outcome: "NOT_PUBLIC" as const, digLevel: null })
      } as never,
      contributions: { recordFreeNotice: async () => "RECORDED", recordPicks: async () => "RECORDED" } as never,
      readPublicDebate: async (ref: string) => (ref === PUBLIC_REF ? LIVE : null)
    },
    ...(setup.wired === false ? {} : { privateCopy: ports })
  } as never);
  const brief = (payload: Readonly<Record<string, unknown>>) => api.inject({ method: "POST", url: "/v1/asks/dig-brief", headers: HEADERS, payload });
  const ask = (payload: AskRequest) => api.inject({ method: "POST", url: "/v1/asks", headers: HEADERS, payload });
  return { api, brief, ask, seen, checked, submitted, released, touched, asOfAdded };
}

const copyAt = (place: string, extra: Readonly<Record<string, unknown>> = {}) => ({ public_ref: PUBLIC_REF, place, keep_private: true, reads_words_ref: true, ...extra });
const words = (material: DigBriefMaterial | undefined): string => JSON.stringify(material ?? null);

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("the switch off: the route is exactly as before", () => {
  it.each([["not offered", { offered: false }], ["no copy ports at all", { wired: false as const }]])("%s: a request for a copy's place is malformed, as it always was, and nothing of a copy is read", async (_name, setup) => {
    const h = apiOver(setup);
    const response = await h.brief(copyAt("path:pos-a"));
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
    expect([h.seen, h.touched]).toEqual([[], []]);
    // A dig of the person's own dig of a copy is asked of their own debate, as before: the copy is not asked whether the run is one of its digs.
    await h.brief({ parent_run_id: OWN_RUN, place: "path:x1" });
    expect(h.touched).toEqual([]);
    // The public page's brief is unchanged.
    const page = DigBriefResponseSchema.parse((await h.brief({ public_ref: PUBLIC_REF, place: "path:pos-a", reads_words_ref: true })).json());
    expect(page.source).toBe("AI");
    expect(words(h.seen[0])).toContain("LIVE-PATH-LINE");
    await h.api.close();
  });
});

describe("a dig's brief inside the private copy", () => {
  it("is written from the copy's own text of the place, never the public page as it reads now, after the check Start's reservation makes", async () => {
    const h = apiOver();
    const response = await h.brief(copyAt("path:pos-a"));
    expect(response.statusCode, response.body).toBe(200);
    expect(DigBriefResponseSchema.parse(response.json()).source).toBe("AI");
    expect(h.seen).toHaveLength(1);
    // The path as the copy shows it: rewritten by the person's own private dig, which the public page never shows.
    expect(h.seen[0]!.point).toEqual({ kind: "PATH", text: "OWN-DIG-LINE", under: null });
    expect(words(h.seen[0])).not.toContain("LIVE-PATH-LINE");
    // The place was checked as Start's reservation checks it: the debate's own path, no public dig named.
    expect(h.checked).toEqual([{ ownerRef: OWNER, publicationRef: PUBLIC_REF, parentRunId: PUBLIC_ROOT, parentRef: null, positionRef: "pos-a" }]);
    // Nothing is reserved, started or charged for a brief.
    expect(h.touched).not.toContain("reserveDig");
    expect(h.submitted).toEqual([]);
    await h.api.close();
  });

  it("under one of the person's own digs (named by its row on the copy, or by its debate): written from what that dig found on the copy", async () => {
    for (const payload of [copyAt("path:x1", { dig_ref: OWN_ROW }), { parent_run_id: OWN_RUN, place: "path:x1", reads_words_ref: true }]) {
      const h = apiOver();
      const response = await h.brief(payload);
      expect(response.statusCode, response.body).toBe(200);
      expect(words(h.seen[0])).toContain("OWN-DIG-PATH-LINE");
      // Checked under that dig of the copy, as Start's reservation checks a dig under it.
      expect(h.checked).toEqual([{ ownerRef: OWNER, publicationRef: PUBLIC_REF, parentRunId: OWN_RUN, parentRef: null, positionRef: "x1" }]);
      await h.api.close();
    }
  });

  it("under one of the person's own digs no open point of the debate's answer is found (stage 2, Task 31b): out of date, nothing reserved, no AI asked", async () => {
    for (const payload of [copyAt("eg:first:0", { dig_ref: OWN_ROW }), { parent_run_id: OWN_RUN, place: "eg:first:0", reads_words_ref: true }]) {
      const h = apiOver();
      const response = await h.brief(payload);
      expect([response.statusCode, response.json()], JSON.stringify(payload)).toEqual([400, { error: DIG_OPEN_POINT_GONE, message: DIG_OPEN_POINT_GONE }]);
      expect([h.seen, h.submitted, h.touched.includes("reserveDig")]).toEqual([[], [], false]);
      await h.api.close();
    }
  });

  it("a dig a review hid: no brief under it, by its debate or by its row, and nothing of it reaches the AI elsewhere", async () => {
    const h = apiOver({ check: { [HIDDEN_RUN]: "HIDDEN_BY_REVIEW" } });
    const byRun = await h.brief({ parent_run_id: HIDDEN_RUN, place: "path:x1" });
    expect([byRun.statusCode, byRun.json()]).toEqual([404, { error: "RUN_NOT_FOUND" }]);
    // Its row is never one of the person's places on the copy; named anyway, it is no public dig either.
    const byRow = await h.brief(copyAt("path:x1", { dig_ref: HIDDEN_ROW }));
    expect(byRow.statusCode).toBe(404);
    expect(h.seen).toEqual([]);
    // Another place's brief reads the copy as its page does: the copy's read leaves out what the review hid, and so does the brief.
    expect((await h.brief(copyAt("path:pos-a"))).statusCode).toBe(200);
    expect(words(h.seen[0])).not.toContain(HIDDEN_ROW);
    expect(words(h.seen[0])).not.toContain("LIVE-PATH-LINE");
    await h.api.close();
  });

  it.each([
    ["not on a paid plan", { plan: "FREE" as const }, 403, "KEEP_PRIVATE_NEEDS_PAID_PLAN"],
    ["the debate hidden for a review", { hidden: true }, 409, "KEEP_PRIVATE_DEBATE_HIDDEN"],
    ["the copy closed for a review", { copy: { ...COPY, state: "UNDER_REVIEW" as const } }, 409, "KEEP_PRIVATE_DEBATE_HIDDEN"],
    ["the place changed on the page after the copy was made", { check: { [PUBLIC_ROOT]: "NEWER_THAN_COPY" } }, 409, "KEEP_PRIVATE_PLACE_NEWER"],
    ["too deep, by the copy's check", { check: { [PUBLIC_ROOT]: "TOO_DEEP" } }, 409, "KEEP_PRIVATE_TOO_DEEP"],
    ["too deep, by the page's own admission", { level: 11 }, 409, "KEEP_PRIVATE_TOO_DEEP"],
    ["a check that cannot be made", { checkThrows: true as const }, 503, "PRIVATE_COPY_UNAVAILABLE"],
    ["a copy that cannot be read", { copyReadThrows: true as const }, 503, "PRIVATE_COPY_UNAVAILABLE"]
  ])("%s: refused as Start would refuse that dig, and no AI is asked", async (_name, setup, status, code) => {
    const h = apiOver(setup);
    const response = await h.brief(copyAt("path:pos-a"));
    expect(response.statusCode, response.body).toBe(status);
    expect(response.json()).toEqual({ error: code, message: code });
    expect([h.seen, h.submitted]).toEqual([[], []]);
    await h.api.close();
  });

  it.each([["NOT_PUBLIC"], ["PARENT_UNKNOWN"], ["HIDDEN_BY_REVIEW"]])("the check answering %s: the closed 404, as Start answers it", async (outcome) => {
    const h = apiOver({ check: { [PUBLIC_ROOT]: outcome } });
    const response = await h.brief(copyAt("path:pos-a"));
    expect([response.statusCode, response.json()]).toEqual([404, { error: "RUN_NOT_FOUND" }]);
    expect(h.seen).toEqual([]);
    await h.api.close();
  });

  it("a copy closed for good: the closed 404, and nothing of it is read for the AI", async () => {
    const h = apiOver({ copy: { ...COPY, state: "TAKEN_DOWN" } });
    expect((await h.brief(copyAt("path:pos-a"))).statusCode).toBe(404);
    expect(h.touched).not.toContain("readPublicDebateAsOf");
    expect(h.seen).toEqual([]);
    await h.api.close();
  });

  it("with no copy yet: the dig would make one from the public page as it is now, so the brief is written from that page", async () => {
    const h = apiOver({ copy: null });
    expect((await h.brief(copyAt("path:pos-a"))).statusCode).toBe(200);
    expect(words(h.seen[0])).toContain("LIVE-PATH-LINE");
    expect(h.checked).toHaveLength(1);
    await h.api.close();
  });
});

describe("the order of the brief's reads: no copy text older than the revision it is signed with", () => {
  // A climb of one of her digs on the copy, sealed under its key; a review that lands after the first read of the copy hides that dig.
  const CLIMBER = "dededede-dede-4ede-8ede-dededededede";
  const CLIMB_ROW = "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd";
  const climb: Line = { ...ownLine(CLIMBER, CLIMB_ROW), kind: "CLIMB", climb_step: 1, position_ref: "b1",
    content: { sealed: { content: { text: { line: "SOON-HIDDEN-CLIMB", summary: "On the copy only.", fate: "HELD_UP" }, what_changed: [] } } } as never };
  const beforeReview: Copy = { ...COPY, digs: [ownDig(OWN_RUN), { ...ownDig(CLIMBER), dig_order: 2 }], line: [ownLine(OWN_RUN, OWN_ROW), climb] };
  // After the review, as 0269's read_own_copy answers: the dig listed as hidden, its rows left out.
  const afterReview: Copy = { ...beforeReview, digs: [ownDig(OWN_RUN), { ...ownDig(CLIMBER, true), dig_order: 2 }], line: [ownLine(OWN_RUN, OWN_ROW)] };

  it("reads the revision, then the copy again for the text: a review landing between the first read and the revision reaches no AI", async () => {
    const h = apiOver({ copies: [beforeReview, afterReview], revision: 5 });
    const response = await h.brief(copyAt("path:pos-a"));
    expect(response.statusCode, response.body).toBe(200);
    // The rows the page's reader was given come from the read after the revision: the hidden climb is not among them.
    expect(JSON.stringify(h.asOfAdded)).not.toContain("SOON-HIDDEN-CLIMB");
    const reads = h.touched.filter((name) => ["readOwnCopy", "readOwnTextRevision", "readPublicDebateAsOf"].includes(name));
    expect(reads).toEqual(["readOwnCopy", "readOwnTextRevision", "readOwnCopy", "readPublicDebateAsOf"]);
    // And the brief is signed with the revision that text was read after.
    const answer = DigBriefResponseSchema.parse(response.json());
    if (answer.source !== "AI" || answer.words_ref === undefined) throw new Error("a signed brief was expected");
    const binding = { ownerScope: SCOPE, parentRunId: PUBLIC_ROOT, place: "path:pos-a", publicationRef: PUBLIC_REF,
      copy: { copyId: COPY_ID, version: 1, restsOnSeq: 3, textRevision: 5 } };
    expect(digBriefLineHashes(KEY, binding, answer.words_ref, new Date())).not.toBeNull();
    await h.api.close();
  });

  it("with no review in between, the copy's own rows do reach the page's reader (the stand-in opens them)", async () => {
    const h = apiOver({ copies: [beforeReview] });
    expect((await h.brief(copyAt("path:pos-a"))).statusCode).toBe(200);
    expect(JSON.stringify(h.asOfAdded)).toContain("SOON-HIDDEN-CLIMB");
    await h.api.close();
  });

  it("the copy gone by the read after the revision (deleted meanwhile): the closed 404, no AI asked", async () => {
    const h = apiOver({ copies: [beforeReview, null as never] });
    const response = await h.brief(copyAt("path:pos-a"));
    expect(response.statusCode).toBe(404);
    expect(h.seen).toEqual([]);
    await h.api.close();
  });
});

describe("the copy's brief is signed for the copy", () => {
  const copyBinding = { copyId: COPY_ID, version: 1, restsOnSeq: 3, textRevision: 4 };
  const payloadOf = (ref: string): Record<string, unknown> => JSON.parse(Buffer.from(ref.split(".")[0]!, "base64url").toString("utf8")) as Record<string, unknown>;

  it("its lines vouch for a dig on this copy only, never for the public page or another copy, and never that nothing was typed", async () => {
    const h = apiOver();
    const answer = DigBriefResponseSchema.parse((await h.brief(copyAt("path:pos-a"))).json());
    await h.api.close();
    if (answer.source !== "AI" || answer.words_ref === undefined) throw new Error("a signed brief was expected");
    const binding = { ownerScope: SCOPE, parentRunId: PUBLIC_ROOT, place: "path:pos-a", publicationRef: PUBLIC_REF, copy: copyBinding };
    const now = new Date();
    expect(digBriefLineHashes(KEY, binding, answer.words_ref, now)).toEqual(new Set(digBriefLinesOf(BRIEF).map(briefLineHash)));
    const { copy: _copy, ...publicBinding } = binding;
    expect(digBriefLineHashes(KEY, publicBinding, answer.words_ref, now)).toBeNull();
    expect(digBriefLineHashes(KEY, { ...binding, copy: { ...copyBinding, copyId: OTHER_COPY } }, answer.words_ref, now)).toBeNull();
    expect(digBriefLineHashes(KEY, { ...binding, copy: { ...copyBinding, restsOnSeq: 4 } }, answer.words_ref, now)).toBeNull();
    expect(digBriefLineHashes(KEY, { ...binding, copy: { ...copyBinding, version: 2 } }, answer.words_ref, now)).toBeNull();
    // After a review changed what the copy shows (the page's text revision moved on), its lines vouch for nothing.
    expect(digBriefLineHashes(KEY, { ...binding, copy: { ...copyBinding, textRevision: 5 } }, answer.words_ref, now)).toBeNull();
    // No lines by their place ride it, and none would be read for a dig on a copy.
    expect(payloadOf(answer.words_ref)).not.toHaveProperty("s");
    expect(digBriefSlotsOf(KEY, binding, answer.words_ref, now)).toBeNull();
    expect(() => signDigBriefWords(KEY, binding, ["a line"], now, { goal: LINE, notes: [], answers: [], candidates: [], reviewed: false, pageMark: null })).toThrow("BRIEF_COPY_SLOTS");
  });

  it("the public page's brief vouches for no dig on the copy", async () => {
    const h = apiOver();
    const answer = DigBriefResponseSchema.parse((await h.brief({ public_ref: PUBLIC_REF, place: "path:pos-a", reads_words_ref: true })).json());
    await h.api.close();
    if (answer.source !== "AI" || answer.words_ref === undefined) throw new Error("a signed brief was expected");
    const binding = { ownerScope: SCOPE, parentRunId: PUBLIC_ROOT, place: "path:pos-a", publicationRef: PUBLIC_REF };
    expect(digBriefLineHashes(KEY, binding, answer.words_ref, new Date())).not.toBeNull();
    expect(digBriefLineHashes(KEY, { ...binding, copy: copyBinding }, answer.words_ref, new Date())).toBeNull();
    expect(digBriefSlotsOf(KEY, { ...binding, copy: copyBinding }, answer.words_ref, new Date())).toBeNull();
  });

  describe("Start takes a brief's candidates for the dig its brief was signed for, and only that dig", () => {
    const asPaths = (list: readonly DigBriefCandidatePath[]): StartPaths => ({ source: "DIG_PICKS", width: list.length, chosen_by: "PERSON",
      paths: list.map((path, at) => ({ title: path.title, question: path.question, members: [{ candidate_no: at + 1 }], combine_ref: path.ref })) });
    const startOf = (paths: StartPaths, keepPrivate: boolean): AskRequest => ({ question_line: LINE, risk_tier: "casual", tier_source: "ASKER",
      tier_provenance_ref: "asker:private-copy-brief", composition_budget_tier: "low", depth_params: { depth: 1 }, decision_scope: "a brief on a copy",
      as_of: "2026-12-12T00:00:00.000Z", steering_presets: [], plan_tier: "premium", steering_annotations: [],
      public_parent: { public_ref: PUBLIC_REF, places: ["path:pos-a"], mode: "quick", ...(keepPrivate ? { keep_private: true } : {}) }, start_paths: paths });
    const candidatesFrom = async (payload: Readonly<Record<string, unknown>>, setup: Setup = {}): Promise<readonly DigBriefCandidatePath[]> => {
      const h = apiOver(setup);
      const answer = DigBriefResponseSchema.parse((await h.brief(payload)).json());
      await h.api.close();
      if (answer.source !== "AI" || answer.candidate_paths === undefined) throw new Error("signed candidates were expected");
      return answer.candidate_paths;
    };

    it("a dig on the live copy, with the copy's brief: started, each candidate the AI's", async () => {
      const list = await candidatesFrom(copyAt("path:pos-a"));
      const h = apiOver();
      const response = await h.ask(startOf(asPaths(list), true));
      expect(response.statusCode, response.body).toBe(202);
      const handOver = h.submitted[0]![3] as AskStartHandOver;
      expect(handOver.verified!.paths.map((path) => [path.author, path.question])).toEqual(BRIEF.candidates.map((text) => ["AI_SUGGESTION", text]));
      await h.api.close();
    });

    it("a dig on the live copy, with the public page's brief: refused before anything starts, its reservation given back", async () => {
      const list = await candidatesFrom({ public_ref: PUBLIC_REF, place: "path:pos-a", reads_words_ref: true });
      const h = apiOver();
      const response = await h.ask(startOf(asPaths(list), true));
      expect([response.statusCode, response.json()]).toEqual([400, { error: "START_PATHS_INVALID", message: "START_PATHS_INVALID" }]);
      expect(h.submitted).toEqual([]);
      expect(h.released).toEqual([RESERVATION]);
      await h.api.close();
    });

    it("a public dig, with the copy's brief: refused before anything starts", async () => {
      const list = await candidatesFrom(copyAt("path:pos-a"));
      const h = apiOver();
      const response = await h.ask(startOf(asPaths(list), false));
      expect([response.statusCode, response.json()]).toEqual([400, { error: "START_PATHS_INVALID", message: "START_PATHS_INVALID" }]);
      expect(h.submitted).toEqual([]);
      await h.api.close();
    });

    it("another copy's brief (the person's earlier copy, deleted since): refused for a dig on the copy there is now", async () => {
      const list = await candidatesFrom(copyAt("path:pos-a"), { copy: { ...COPY, copy_id: OTHER_COPY } });
      const h = apiOver();
      expect((await h.ask(startOf(asPaths(list), true))).statusCode).toBe(400);
      expect(h.submitted).toEqual([]);
      await h.api.close();
    });

    it("with no live copy yet the dig makes one from the page as it is now: the page's brief stands, as before", async () => {
      for (const payload of [{ public_ref: PUBLIC_REF, place: "path:pos-a", reads_words_ref: true }, copyAt("path:pos-a")]) {
        const list = await candidatesFrom(payload, { copy: null });
        const h = apiOver({ copy: null });
        const response = await h.ask(startOf(asPaths(list), true));
        expect(response.statusCode, response.body).toBe(202);
        await h.api.close();
      }
    });

    it("a review changed what the copy shows after the brief was written: out of date, refused before anything starts; at the same revision it starts", async () => {
      const list = await candidatesFrom(copyAt("path:pos-a"), { revision: 4 });
      const later = apiOver({ revision: 5 });
      const stale = await later.ask(startOf(asPaths(list), true));
      expect([stale.statusCode, stale.json()]).toEqual([400, { error: "START_PATHS_INVALID", message: "START_PATHS_INVALID" }]);
      expect(later.submitted).toEqual([]);
      expect(later.released).toEqual([RESERVATION]);
      await later.api.close();
      const same = apiOver({ revision: 4 });
      expect((await same.ask(startOf(asPaths(list), true))).statusCode).toBe(202);
      await same.api.close();
    });

    it("the page's text revision that cannot be read: no brief is signed (503), and Start with a brief starts nothing (503)", async () => {
      const h = apiOver({ revision: null });
      const brief = await h.brief(copyAt("path:pos-a"));
      expect([brief.statusCode, brief.json()]).toEqual([503, { error: "PRIVATE_COPY_UNAVAILABLE", message: "PRIVATE_COPY_UNAVAILABLE" }]);
      expect(h.seen).toEqual([]);
      await h.api.close();
      const list = await candidatesFrom(copyAt("path:pos-a"));
      const start = apiOver({ revision: null });
      expect((await start.ask(startOf(asPaths(list), true))).statusCode).toBe(503);
      expect(start.submitted).toEqual([]);
      expect(start.released).toEqual([RESERVATION]);
      await start.api.close();
    });
  });

  describe("Start for a dig under one of her own digs of the copy, with a brief", () => {
    const asPaths = (list: readonly DigBriefCandidatePath[]): StartPaths => ({ source: "DIG_PICKS", width: list.length, chosen_by: "PERSON",
      paths: list.map((path, at) => ({ title: path.title, question: path.question, members: [{ candidate_no: at + 1 }], combine_ref: path.ref })) });
    // What the copy's page sends at Start for a place under her own private dig: a dig of that dig's own debate.
    const underOwn = (paths: StartPaths, runId = OWN_RUN): AskRequest => ({ question_line: LINE, risk_tier: "casual", tier_source: "ASKER",
      tier_provenance_ref: "asker:private-copy-brief", composition_budget_tier: "low", depth_params: { depth: 1 }, decision_scope: "a brief under her own dig",
      as_of: "2026-12-12T00:00:00.000Z", steering_presets: [], plan_tier: "premium", steering_annotations: [],
      parent: { parent_run_id: runId, places: ["path:x1"], mode: "quick" }, start_paths: paths });
    const candidatesFrom = async (payload: Readonly<Record<string, unknown>>): Promise<readonly DigBriefCandidatePath[]> => {
      const h = apiOver();
      const response = await h.brief(payload);
      await h.api.close();
      const answer = DigBriefResponseSchema.parse(response.json());
      if (answer.source !== "AI" || answer.candidate_paths === undefined) throw new Error(`signed candidates were expected: ${response.body}`);
      return answer.candidate_paths;
    };
    const started = async (start: AskRequest, status: number) => {
      const h = apiOver();
      const response = await h.ask(start);
      expect(response.statusCode, response.body).toBe(status);
      if (status !== 202) {
        expect(response.json()).toEqual({ error: "START_PATHS_INVALID", message: "START_PATHS_INVALID" });
        expect(h.submitted).toEqual([]);
        expect(h.released).toEqual([RESERVATION]);
      } else {
        const handOver = h.submitted[0]![3] as AskStartHandOver;
        expect(handOver.verified!.paths.map((path) => path.author)).toEqual(BRIEF.candidates.map(() => "AI_SUGGESTION"));
      }
      await h.api.close();
    };

    it("the copy's brief of that place, named by her dig's row: started", async () => {
      await started(underOwn(asPaths(await candidatesFrom(copyAt("path:x1", { dig_ref: OWN_ROW })))), 202);
    });

    it("the copy's brief asked by her dig's own debate, with upper-case ids, and started with upper-case ids: started", async () => {
      const list = await candidatesFrom({ parent_run_id: OWN_RUN.toUpperCase(), place: "path:x1", reads_words_ref: true });
      await started(underOwn(asPaths(list), OWN_RUN.toUpperCase()), 202);
    });

    it("a brief signed the old way, for her dig's own debate with no copy: refused before anything starts", async () => {
      await started(underOwn(asPaths(signBriefCandidatePaths(KEY, { ownerScope: SCOPE, parentRunId: OWN_RUN, place: "path:x1" }, BRIEF.candidates))), 400);
    });

    it("the copy's brief of another place under the same dig: refused before anything starts", async () => {
      await started(underOwn(asPaths(await candidatesFrom(copyAt("path:x2", { dig_ref: OWN_ROW })))), 400);
    });
  });
});

describe("a public debate the team keeps hidden for good (its copy closed for good, the review still holding the page)", () => {
  const closedForGood: Copy = { ...COPY, state: "TAKEN_DOWN", line: [] };

  it("a place under her own dig named by its debate: the closed 404, as Start answers it", async () => {
    const h = apiOver({ copy: closedForGood, hidden: true });
    const response = await h.brief({ parent_run_id: OWN_RUN, place: "path:x1" });
    expect([response.statusCode, response.json()]).toEqual([404, { error: "RUN_NOT_FOUND" }]);
    const start = await h.ask({ question_line: LINE, risk_tier: "casual", tier_source: "ASKER", tier_provenance_ref: "asker:private-copy-brief",
      composition_budget_tier: "low", depth_params: { depth: 1 }, decision_scope: "closed for good", as_of: "2026-12-12T00:00:00.000Z", steering_presets: [],
      plan_tier: "premium", steering_annotations: [], parent: { parent_run_id: OWN_RUN, places: ["path:x1"], mode: "quick" } });
    expect([start.statusCode, start.json()]).toEqual([404, { error: "RUN_NOT_FOUND" }]);
    expect(h.seen).toEqual([]);
    await h.api.close();
  });

  it("a place under her own dig named by its row: refused as the debate under review (409), as Start refuses a place it cannot tell from a public dig's", async () => {
    // Closed for good, the copy's read holds no rows, so the row cannot be told apart from a public dig's reference: the brief answers as
    // Start answers a dig kept private on the public page while the review holds it. Both refuse, and nothing is read or charged.
    const h = apiOver({ copy: closedForGood, hidden: true });
    const response = await h.brief(copyAt("path:x1", { dig_ref: OWN_ROW }));
    expect([response.statusCode, response.json()]).toEqual([409, { error: "KEEP_PRIVATE_DEBATE_HIDDEN", message: "KEEP_PRIVATE_DEBATE_HIDDEN" }]);
    expect(h.seen).toEqual([]);
    await h.api.close();
  });
});
