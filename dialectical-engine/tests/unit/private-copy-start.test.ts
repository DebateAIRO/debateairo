// tests/unit/private-copy-start.test.ts
// Start for a dig kept on the person's private copy of a public debate (0256; apps/api/src/private-copy.ts), through POST /v1/asks with
// its joins running: the server's switch (refused while off, never made public instead), a paid plan decided by the server, the debate
// hidden for a review, a level over the limit, a place newer than the copy, each decided once by 0262's reservation before the run is made and
// taken by the join after it (a place another person's public dig found included); a dig under a place the person's own private dig found is
// private whatever the page sends; a page that sends no box digs publicly exactly as before; a run that is a dig on a copy never joins the
// public tree; the before-Start check of a private dig is a private dig's, while Start's decision of what was typed is still made and kept;
// and a later dig on a copy is never kept as "nothing typed". The stores and the judge are stand-ins; sealing is a stand-in too.
import { afterEach, describe, expect, it, vi } from "vitest";
import { AskAcceptedSchema, PrivateCopyStartRefusedSchema, PublicDebateSchema, type AskRequest, type DigPick, type PublicDebate } from "@debateai/contract";
import { BILLING_PLANS_DEPLOYMENT_REGISTER_ROW, billingPlansFromValue, parseApiEnvironment, type PlanId } from "@debateai/register";
import { validApiEnvironmentFixture } from "../support/apiEnvironmentFixture.js";
import { buildApi, type AskApplication } from "@debateai/api";
import type { RoomQuestion } from "../../apps/api/src/ask-room.js";
import type { AskBilling } from "../../apps/api/src/ask-billing.js";
import type { AskQuestionCheck } from "../../apps/api/src/question-check/ask-gate.js";
import type { QuestionCheckOutcome } from "../../apps/api/src/question-check/contract.js";
import { PRIVATE_COPY_READ_LIMIT_MS, joinPrivateCopyAtStart, privateCopyDebateOf, privateCopyDelete, privateCopyPageOf, privateCopyPortsOf, privateCopyRetry, privateCopyRowsOf, type PrivateCopyDig, type PrivateCopyPorts } from "../../apps/api/src/private-copy.js";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";
import { HELD_COPY_MATERIAL_CARRIER } from "../../packages/db/src/held-copy.js";
import { publicOpenPointPlaceOf } from "@debateai/serve";
import { publicMaterialOf } from "../../apps/api/src/public-tree.js";
import { pageForDigOver } from "../support/page-for-dig.js";
import { publicEndGame } from "../support/public-end-game-fixture.js";

/** The copy's own digs' receipt read (their one-company fact, apps/api private-copy.ts): no receipt here, so each reads as several companies. */
const NO_RECEIPT_POOL = { query: async () => ({ rows: [] }) } as never;

// Sealing and opening under a run's key are stand-ins: what is sealed is kept as it is, so what each store is handed can be read.
vi.mock("@debateai/db", async (importOriginal) => {
  const real = await importOriginal<typeof import("@debateai/db")>();
  return { ...real,
    withRunContentLease: async (_pool: unknown, _runs: readonly string[], use: () => Promise<unknown>) => use(),
    encryptAttestedContentForRun: async (_pool: unknown, runId: string, carrier: string, id: string, content: unknown) =>
      ({ envelope: { sealed: { runId, carrier, id, content } }, attestation: Buffer.alloc(32, 7) }),
    decryptContentForRun: async (_pool: unknown, runId: string, carrier: string, id: string, envelope: { sealed?: { runId: string; carrier: string; id: string; content: unknown } }) => {
      if (envelope.sealed?.runId !== runId || envelope.sealed.carrier !== carrier || envelope.sealed.id !== id) throw new Error("WRONG_SEAL");
      return envelope.sealed.content;
    } };
});

const IDENTITY = testHttpIdentity("private-copy-start");
const OWNER = IDENTITY.authenticated.ownerRef;
const HEADERS = testSessionHeaders(IDENTITY, true);
const RUN_ID = "11111111-1111-4111-8111-111111111111";
const PUBLIC_REF = "33333333-3333-4333-8333-333333333333";
const PUBLIC_ROOT = "44444444-4444-4444-8444-444444444444";
const HELD_RUN = "55555555-5555-4555-8555-555555555555";
const COPY_ID = "66666666-6666-4666-8666-666666666666";
const PAGE_ROW = "77777777-7777-4777-8777-777777777777";
const LATER_ROW = "88888888-8888-4888-8888-888888888888";
const MADE_AT = "2026-12-10T09:00:00.000Z";
const PLANS = billingPlansFromValue(BILLING_PLANS_DEPLOYMENT_REGISTER_ROW.value, BILLING_PLANS_DEPLOYMENT_REGISTER_ROW.sourceRef);
const Q = "Should the town build a second ferry pier? Dig: the winters.";

const askOf = (extra: Partial<AskRequest>): AskRequest => ({ question_line: Q, risk_tier: "casual", tier_source: "ASKER",
  tier_provenance_ref: "asker:private-copy", composition_budget_tier: "low", depth_params: { depth: 1 }, decision_scope: "the private copy at Start",
  as_of: "2026-12-12T00:00:00.000Z", steering_presets: [], plan_tier: "premium", steering_annotations: [], reads_typed_texts: true, ...extra });
const view = (text: string, place = "path:pos-a"): DigPick => ({ kind: "OWN_VIEW", suggestion_id: null, place, text });
const publicParent = (extra: Readonly<Record<string, unknown>> = {}) => ({ public_ref: PUBLIC_REF, places: ["path:pos-a"], mode: "quick" as const,
  picks: [view("Winter storms close the crossing for days.")], ...extra });
const keepPrivate = (extra: Partial<AskRequest> = {}, parent: Readonly<Record<string, unknown>> = {}) => askOf({ public_parent: publicParent({ keep_private: true, ...parent }), ...extra });

/** A contribution the page shows on a path: its own page row (`update_ref`), and the paths its dig found. */
const shown = (positionRef: string, updateRef: string) => ({ position_ref: positionRef, contributor: null, contributed_on: "2026-12-09", line: "A line.",
  summary: "A summary.", fate: "HELD_UP", what_changed: [], update_ref: updateRef, own_rewrite: true, on_ref: null,
  dig_paths: [{ position_ref: "x1", line: "A path the dig found.", fate: "HELD_UP", points: [] }] });
const pageWith = (contributions: readonly unknown[] = []): PublicDebate => PublicDebateSchema.parse({ public_ref: PUBLIC_REF, author_pseudonym: "a-made-up-name",
  published_at: "2026-12-01T09:00:00.000Z", question: "Should the town build a second ferry pier?",
  answer: { terminal: "COMPONENTS_ONLY", verdict: null, verdict_available: false, confidence_band: null, summary_segments: [{ text: "The first answer." }], badges: [],
    residual_objections: [], reversal_point: "none", as_of: "2026-12-01T09:00:00.000Z", nodes: [], edges: [], tree_included: false },
  story_short: { headline: "Headline.", summary: "Summary.", confidence: "Fairly sure.", reviewer_note: null, change: { text: "What would change it.", node_refs: [] },
    paths: [{ position_ref: "pos-a", fate: "HELD_UP", line: "PUBLIC-PATH-LINE", node_refs: [] }, { position_ref: "b1", fate: "FELL", line: "Another public line.", node_refs: [] }] },
  ...(contributions.length === 0 ? {} : { contributions }) });

/** The same page with an end game, whose first open point is "The yolk count is still argued.". */
const withGame = (): PublicDebate => PublicDebateSchema.parse({ ...pageWith(), end_game: publicEndGame() });

type Copy = NonNullable<Awaited<ReturnType<PrivateCopyPorts["copies"]["readOwnCopy"]>>>;
const copyOf = (extra: Partial<Copy> = {}): Copy => ({ copy_id: COPY_ID, publication_ref: PUBLIC_REF, root_run_id: PUBLIC_ROOT, made_at: MADE_AT,
  rests_on_seq: 1, rests_on_update_id: PAGE_ROW, rests_on_at: MADE_AT, version: 1, state: "OPEN", digs: [], line: [], answers: [], ...extra });

type Setup = Readonly<{
  plan?: PlanId; offered?: boolean; wired?: false; hidden?: boolean; level?: number; copy?: Copy | null; now?: PublicDebate; then?: PublicDebate;
  join?: Readonly<{ outcome: string; digOrder?: number; holdsPrivateText?: boolean }>; digs?: Readonly<Record<string, PrivateCopyDig>>;
  digOfRunFails?: boolean; digModel?: Readonly<{ level: number | null; throws?: true; endGames?: readonly string[] }>; parentInPublicTree?: true; copyUnread?: true;
  /** The parent run sits in the public tree under this dig (its dig reference), not as the published debate itself. */
  parentUnderDig?: string;
  /** What 0262's reservation answers (RESERVED unless the copy is closed, or a place in `newer` is asked); "THROWS": its read fails. */
  reserve?: string; newer?: readonly string[]; joinThrowsOnce?: true; checkRefuses?: true;
  /** A throw after the reservation: from the question check, or from `submit` before any run is made. */
  checkThrows?: true; submitThrows?: true;
  /** Several cards may be linked into one dig of the page. */
  linkedCards?: true;
  /** The give-back fails with a code, or answers only after a while (the reply must wait for it). */
  releaseFails?: true; releaseSlow?: true;
}>;
const RESERVATION = "12121212-1212-4212-8212-121212121212";

function apiOver(setup: Setup = {}) {
  const calls: unknown[][] = [];
  const submitted: unknown[][] = [];
  const stored: Array<readonly [string, ...unknown[]]> = [];
  const questionCheck: AskQuestionCheck = {
    async check(...args: Parameters<AskQuestionCheck["check"]>): Promise<QuestionCheckOutcome> {
      calls.push(args);
      if (setup.checkThrows === true) throw new Error("QUESTION_CHECK_DOWN");
      return setup.checkRefuses === true ? { outcome: "REFUSE", kind: "made-up-subject", screen: "REFUSE", emergencyNumber: false } : { outcome: "PASS" };
    }
  };
  const application = {
    submit: async (...args: unknown[]) => {
      if (setup.submitThrows === true) throw new Error("SUBMIT_DOWN");
      submitted.push(args);
      return { run_ref: RUN_ID, status: "QUEUED" as const };
    },
    readRunAnswer: async () => null
  } as unknown as AskApplication;
  const billing: AskBilling = Object.freeze({ plans: PLANS, coarseFit: {} as never, clock: () => new Date("2026-12-12T10:00:00.000Z"),
    entitlements: { current: async () => ({ planId: setup.plan ?? "PLUS", eventId: "3c1d5e7f-9a2b-4c6d-8e0f-1a3b5c7d9e2f" }) } });
  let copy: Copy | null = setup.copy ?? null;
  let reserved: Parameters<PrivateCopyPorts["copies"]["reserveDig"]>[0] | null = null;
  // Every call the copy's ports get, by name: with the switch off there must be none.
  const touched: string[] = [];
  const watched = (ports: PrivateCopyPorts): PrivateCopyPorts => {
    const watch = <F extends (...args: never[]) => unknown>(name: string, use: F): F => ((...args: Parameters<F>) => { touched.push(name); return use(...args); }) as F;
    return { ...ports, digOfRun: watch("digOfRun", ports.digOfRun), readPublicDebate: watch("readPublicDebate", ports.readPublicDebate),
      readPublicDebateAsOf: watch("readPublicDebateAsOf", ports.readPublicDebateAsOf),
      readPublicPageForDig: watch("readPublicPageForDig", ports.readPublicPageForDig), isUnderReview: watch("isUnderReview", ports.isUnderReview),
      copies: { reserveDig: watch("reserveDig", ports.copies.reserveDig), joinReserved: watch("joinReserved", ports.copies.joinReserved),
        releaseReservation: watch("releaseReservation", ports.copies.releaseReservation),
        recordPicks: watch("recordPicks", ports.copies.recordPicks), recordMaterial: watch("recordMaterial", ports.copies.recordMaterial),
        readOwnTextRevision: watch("readOwnTextRevision", ports.copies.readOwnTextRevision),
        readOwnCopy: watch("readOwnCopy", ports.copies.readOwnCopy), readOwnPage: watch("readOwnPage", ports.copies.readOwnPage),
        reopenDig: watch("reopenDig", ports.copies.reopenDig), listOwnCopies: watch("listOwnCopies", ports.copies.listOwnCopies) } };
  };
  const ports: PrivateCopyPorts = {
    offered: setup.offered ?? true, pool: NO_RECEIPT_POOL,
    digOfRun: async (runId: string) => {
      stored.push(["digOfRun", runId]);
      if (setup.digOfRunFails === true) throw new Error("DOWN");
      return setup.digs?.[runId] ?? null;
    },
    copies: {
      reserveDig: async (input) => {
        stored.push(["reserveDig", input]);
        if (setup.reserve === "THROWS") throw new Error("DOWN");
        const outcome = setup.reserve ?? (copy !== null && copy.state !== "OPEN" ? "HIDDEN" : (setup.newer ?? []).includes(input.positionRef) ? "NEWER_THAN_COPY" : "RESERVED");
        reserved = input;
        return { outcome: outcome as never, reservationId: outcome === "RESERVED" ? RESERVATION : null, digLevel: outcome === "RESERVED" ? 1 : null };
      },
      joinReserved: async (owner, reservationId, digRunId) => {
        stored.push(["joinReserved", owner, reservationId, digRunId]);
        if (setup.joinThrowsOnce === true && named("joinReserved").length === 1) throw new Error("DOWN");
        const join = setup.join ?? { outcome: "JOINED", digOrder: copy === null ? 1 : copy.digs.length + 1 };
        const order = join.digOrder ?? 1;
        if (join.outcome === "JOINED" && copy === null) copy = copyOf({ rests_on_at: "2026-12-12T10:00:00.000Z" });
        if (join.outcome === "JOINED" && copy !== null && reserved !== null) copy = { ...copy, digs: [...copy.digs, { dig_run_id: digRunId, dig_order: order, parent_kind: "PUBLIC",
          parent_run_id: reserved.parentRunId, parent_update_id: null, parent_public_ref: null, position_ref: reserved.positionRef, dig_level: 1, holds_private_text: order > 1,
          copy_version: 1, joined_at: MADE_AT, finished: false }] };
        return { outcome: join.outcome as never, copyId: join.outcome === "JOINED" ? COPY_ID : null, digOrder: join.outcome === "JOINED" ? order : null,
          digLevel: 1, holdsPrivateText: join.outcome === "JOINED" ? (join.holdsPrivateText ?? order > 1) : null };
      },
      releaseReservation: async (owner, reservationId) => {
        if (setup.releaseFails === true) throw Object.assign(new Error("RELEASE_DOWN"), { code: "57P01" });
        if (setup.releaseSlow === true) await new Promise((resolve) => setTimeout(resolve, 50));
        stored.push(["releaseReservation", owner, reservationId]);
        return "RELEASED";
      },
      readOwnPage: async () => null,
      reopenDig: async () => "NOT_FOUND",
      listOwnCopies: async () => ({ copies: [], more: false }),
      recordPicks: async (owner, runId, picks, nothingTyped) => { stored.push(["recordPicks", runId, picks, nothingTyped]); return "RECORDED"; },
      recordMaterial: async (owner, materialId, runId, material, revision) => { stored.push(["recordMaterial", runId, material, revision]); return "RECORDED"; },
      readOwnTextRevision: async (owner, runId) => { stored.push(["readOwnTextRevision", runId]); return 4; },
      readOwnCopy: async () => setup.copyUnread === true ? null : copy
    },
    readPublicDebate: async (ref) => { stored.push(["readPublicDebate", ref]); return ref === PUBLIC_REF ? setup.now ?? pageWith() : null; },
    readPublicDebateAsOf: async (ref, asOf, added) => { stored.push(["readPublicDebateAsOf", ref, asOf, added]); return ref === PUBLIC_REF ? setup.then ?? setup.now ?? pageWith() : null; },
    readPublicPageForDig: pageForDigOver(() => ports),
    isUnderReview: async () => setup.hidden === true
  };
  const roomAsked: RoomQuestion[] = [];
  const api = buildApi({
    application, sessions: { ...testSessionApplication([IDENTITY]), readSensitiveDataConsent: async () => "given" as const },
    allowedOrigin: TEST_APP_ORIGIN, askBilling: billing, questionCheck,
    publicTree: {
      pool: {} as never,
      ownPage: { holdsPrivateDig: async () => false, standsSince: async () => null },
      tree: {
        readDigParent: async (ref: string) => ref === PUBLIC_REF ? { root_run_id: PUBLIC_ROOT, parent_run_id: PUBLIC_ROOT, level: setup.level ?? 1, writing: false } : null,
        readCards: async () => ({ taken: new Map(), arriving: new Set(), joined: new Map() }),
        readTreeOfRun: async (runId: string) => setup.parentInPublicTree === true && runId === HELD_RUN
          ? { publication_ref: PUBLIC_REF, dig_update_id: setup.parentUnderDig ?? null } : null,
        join: async (input: unknown) => { stored.push(["publicJoin", input]); return { outcome: "JOINED" as const, digLevel: 1 }; },
        recordMaterial: async (...args: unknown[]) => { stored.push(["publicMaterial", ...args]); return "RECORDED"; }
      } as never,
      contributions: { recordFreeNotice: async () => "RECORDED", recordPicks: async (...args: unknown[]) => { stored.push(["publicPicks", ...args]); return "RECORDED"; } } as never,
      readPublicDebate: async (ref: string) => ref === PUBLIC_REF ? setup.now ?? pageWith() : null,
      readPublicPageForDig: async (ref: string) => ref === PUBLIC_REF ? { debate: setup.now ?? pageWith(), endGameBase: null } : null
    },
    ...(setup.digModel === undefined ? {} : { digModel: { readDigLevel: async () => {
      if (setup.digModel!.throws === true) throw new Error("the run's level could not be read");
      return setup.digModel!.level;
    }, ...(setup.digModel.endGames === undefined ? {} : { readDigRootHasEndGame: async (runId: string) => { stored.push(["rootAsked", runId]);
      return setup.digModel!.endGames!.includes(runId); } }) },
    publicFlags: { repository: { readTarget: async (ref: string) => ref === PUBLIC_REF ? PUBLIC_ROOT : null } },
    ...(setup.digModel.endGames === undefined ? {} : { askRoom: { readRoom: async (question: RoomQuestion) => { roomAsked.push(question);
      return { room: "FITS", scope: null, resetsAt: null, waitingRunRef: null, planId: "PLUS" }; } } }) }),
    ...(setup.linkedCards === undefined ? {} : { linkedPublicCards: true }),
    ...(setup.wired === false ? {} : { privateCopy: watched(ports) })
  } as never);
  const post = (payload: AskRequest) => api.inject({ method: "POST", url: "/v1/asks", headers: HEADERS, payload });
  const roomRead = (parent: string) => api.inject({ method: "GET", headers: testSessionHeaders(IDENTITY),
    url: `/v1/asks/room?plan_tier=premium&composition_budget_tier=low&depth=1&dig_parent=${parent}&dig_mode=quick&dig_picks=1` });
  const named = (name: string) => stored.filter(([kind]) => kind === name).map(([, ...rest]) => rest);
  return { api, post, roomRead, roomAsked, calls, submitted, stored, named, touched };
}

afterEach(() => { vi.restoreAllMocks(); });

async function expectRefused(h: ReturnType<typeof apiOver>, payload: AskRequest, status: number, code: string): Promise<void> {
  const response = await h.post(payload);
  expect(response.statusCode, response.body).toBe(status);
  expect(response.json()).toEqual({ error: code, message: code });
  expect(PrivateCopyStartRefusedSchema.safeParse(response.json()).success).toBe(true);
  // Nothing was started, charged, judged or joined, and nothing went public instead.
  expect(h.submitted).toEqual([]);
  expect(h.calls).toEqual([]);
  expect([h.named("joinReserved"), h.named("publicJoin"), h.named("publicPicks"), h.named("recordPicks")]).toEqual([[], [], [], []]);
}

describe("a dig asked to be kept private on a public debate (keep_private)", () => {
  it("on a paid plan: joins the person's copy, nothing joins the page, the 202 says it is on their copy", async () => {
    const h = apiOver();
    const response = await h.post(keepPrivate());
    expect(response.statusCode, response.body).toBe(202);
    const body = AskAcceptedSchema.parse(response.json());
    expect(body).toEqual({ run_ref: RUN_ID, status: "QUEUED", on_private_copy: { private_copy: true, public_ref: PUBLIC_REF, as_of: "2026-12-12T10:00:00.000Z",
      state: "OPEN", dig_count: 1 } });
    expect(JSON.stringify(body)).not.toContain("public_dig");
    // Its place on the copy was reserved before the run was made, and the join took that reservation.
    expect(h.named("reserveDig")).toEqual([[{ ownerRef: OWNER, publicationRef: PUBLIC_REF, parentRunId: PUBLIC_ROOT, parentRef: null, positionRef: "pos-a", runId: expect.any(String) }]]);
    // The run is made with the very id the reservation names, so the reservation knows its run before the run exists.
    const reservedFor = (h.named("reserveDig")[0]![0] as { runId: string }).runId;
    expect(h.submitted[0]![4]).toEqual({ digLevel: 1, runId: reservedFor });
    expect(h.named("joinReserved")).toEqual([[OWNER, RESERVATION, RUN_ID]]);
    expect([h.named("publicJoin"), h.named("publicMaterial"), h.named("publicPicks")]).toEqual([[], [], []]);
    // The copy's first dig reads the public page as it is now, sealed under its own key in the copy's material.
    const [[runId, material]] = h.named("recordMaterial") as [[string, { envelope: { sealed: { runId: string; carrier: string; id: string; content: { publication_ref: string } } } }]];
    expect(runId).toBe(RUN_ID);
    expect(material.envelope.sealed).toMatchObject({ runId: RUN_ID, carrier: "held_copy.material", id: RUN_ID, content: { publication_ref: PUBLIC_REF } });
    expect(h.named("readPublicDebateAsOf")).toEqual([]);
    // The page's text revision is read first, then the page, and kept with the material.
    const kinds = h.stored.map(([kind]) => kind);
    expect(kinds.indexOf("readOwnTextRevision")).toBeGreaterThanOrEqual(0);
    expect(kinds.indexOf("readOwnTextRevision")).toBeLessThan(kinds.lastIndexOf("readPublicDebate"));
    expect(h.named("readOwnTextRevision")).toEqual([[RUN_ID]]);
    expect((h.named("recordMaterial")[0] as unknown[])[2]).toBe(4);
    await h.api.close();
  });

  it("several linked cards are not kept on a copy, which keeps one card of a dig: refused before anything is reserved, started or charged; one card is kept as before", async () => {
    const page = pageWith();
    const now = { ...page, answer: { ...page.answer, residual_objections: ["Winter storms close the pier."] } };
    const h = apiOver({ linkedCards: true, now });
    const refused = await h.post(keepPrivate({}, { places: ["w", "o:0"], picks: undefined }));
    expect([refused.statusCode, refused.json()]).toEqual([400, { error: "PUBLIC_DIG_NEEDS_A_PATH", message: "PUBLIC_DIG_NEEDS_A_PATH" }]);
    expect([h.submitted, h.calls, h.named("reserveDig"), h.named("publicJoin")]).toEqual([[], [], [], []]);
    expect((await h.post(keepPrivate({}, { places: ["w"], picks: undefined }))).statusCode).toBe(202);
    await h.api.close();
  });

  it("priced by the page's first debate: a dig kept on the copy, and one under a dig already on it, in the ask and in the room read", async () => {
    const digs = { [HELD_RUN]: { owner_ref: OWNER, publication_ref: PUBLIC_REF, state: "OPEN", deleted: false, dig_level: 2 } as unknown as PrivateCopyDig };
    for (const payload of [keepPrivate(), askOf({ parent: { parent_run_id: HELD_RUN, places: ["path:pos-a"], mode: "quick" } })]) {
      for (const [endGames, says] of [[[PUBLIC_ROOT], true], [[HELD_RUN], false]] as const) {
        const h = apiOver({ digs, digModel: { level: 0, endGames } });
        const response = await h.post(payload);
        expect(response.statusCode, response.body).toBe(202);
        expect("rootResult" in (h.submitted[0]![4] as object)).toBe(says);
        // A dig kept private on a page's copy works for that page's wish too.
        expect((h.submitted[0]![4] as { onPage?: true }).onPage).toBe(says ? true : undefined);
        expect(h.named("rootAsked")).toEqual([[PUBLIC_ROOT]]);
        await h.api.close();
      }
    }
    const read = apiOver({ digs, digModel: { level: 0, endGames: [PUBLIC_ROOT] } });
    expect((await read.roomRead(HELD_RUN)).statusCode).toBe(200);
    expect(read.roomAsked.at(-1)!.dig).toMatchObject({ parentRunId: HELD_RUN, rootResult: true });
    expect(read.named("rootAsked")).toEqual([[PUBLIC_ROOT]]);
    await read.api.close();
  });

  it("the 202 says only what the copy's read said: a copy that cannot be read gives no moment, state or count", async () => {
    const h = apiOver({ copyUnread: true });
    const response = await h.post(keepPrivate());
    expect(response.statusCode, response.body).toBe(202);
    expect(AskAcceptedSchema.parse(response.json())).toEqual({ run_ref: RUN_ID, status: "QUEUED", on_private_copy: { private_copy: true, public_ref: PUBLIC_REF } });
    await h.api.close();
  });

  it("judged as a private dig is before Start (no public-text subject, no typed texts), yet Start's decision of what was typed is kept", async () => {
    const h = apiOver();
    expect((await h.post(keepPrivate())).statusCode).toBe(202);
    // One argument: the check a private dig of one's own debate gets, never the public text's.
    expect(h.calls).toEqual([[Q]]);
    // The own view is the person's, kept as theirs, and the dig is not "nothing typed".
    const [[, picks, nothingTyped]] = h.named("recordPicks") as [[string, Array<{ author: string; kind: string; place: string }>, boolean]];
    expect(picks.map(({ author, kind, place }) => ({ author, kind, place }))).toEqual([{ author: "PERSON_OWN_VIEW", kind: "OWN_VIEW", place: "path:pos-a" }]);
    expect(nothingTyped).toBe(false);
    await h.api.close();
  });

  it("on the Free plan: refused with its code, never made public", async () => {
    const h = apiOver({ plan: "FREE" });
    await expectRefused(h, keepPrivate({ plan_tier: "free" }), 403, "KEEP_PRIVATE_NEEDS_PAID_PLAN");
    await h.api.close();
  });

  it("the plan is the server's: a Free person whose page says premium is refused too", async () => {
    const h = apiOver({ plan: "FREE" });
    await expectRefused(h, keepPrivate({ plan_tier: "premium" }), 403, "KEEP_PRIVATE_NEEDS_PAID_PLAN");
    await h.api.close();
  });

  it.each([["the switch is off", { offered: false }], ["the site has no private copies at all", { wired: false as const }]] as const)(
    "%s: refused, not ignored", async (_name, setup) => {
      const h = apiOver(setup);
      await expectRefused(h, keepPrivate(), 409, "KEEP_PRIVATE_NOT_OFFERED");
      await h.api.close();
    });

  it("the debate is hidden for a review: refused", async () => {
    const h = apiOver({ hidden: true });
    await expectRefused(h, keepPrivate(), 409, "KEEP_PRIVATE_DEBATE_HIDDEN");
    await h.api.close();
  });

  it("the person's copy is closed (its debate under review): refused", async () => {
    const h = apiOver({ copy: copyOf({ state: "UNDER_REVIEW" }) });
    await expectRefused(h, keepPrivate(), 409, "KEEP_PRIVATE_DEBATE_HIDDEN");
    await h.api.close();
  });

  it("the level is over the limit: refused with the copy's own code", async () => {
    const h = apiOver({ level: 11 });
    await expectRefused(h, keepPrivate(), 409, "KEEP_PRIVATE_TOO_DEEP");
    await h.api.close();
  });

  it("the place changed on the page after the copy's moment (the reservation says so): refused before the run is made; another place still may", async () => {
    const h = apiOver({ copy: copyOf({ digs: [] }), newer: ["pos-a"] });
    await expectRefused(h, keepPrivate(), 409, "KEEP_PRIVATE_PLACE_NEWER");
    // The database decides, once: the API's own reading of the page then and now is not asked.
    expect(h.named("readPublicDebateAsOf")).toEqual([]);
    const elsewhere = keepPrivate({}, { places: ["path:b1"], picks: [view("Ice on the ramp.", "path:b1")] });
    expect((await h.post(elsewhere)).statusCode).toBe(202);
    await h.api.close();
  });

  it("a place another person's public dig found: kept on the copy, the reservation naming that dig by the page's public reference", async () => {
    const h = apiOver({ now: pageWith([shown("b1", LATER_ROW)]) });
    const response = await h.post(keepPrivate({}, { dig_ref: LATER_ROW, places: ["path:x1"], picks: [view("x", "path:x1")] }));
    expect(response.statusCode, response.body).toBe(202);
    expect(response.json()).toMatchObject({ on_private_copy: { public_ref: PUBLIC_REF } });
    expect(h.named("reserveDig")).toEqual([[{ ownerRef: OWNER, publicationRef: PUBLIC_REF, parentRunId: PUBLIC_ROOT, parentRef: LATER_ROW, positionRef: "x1", runId: expect.any(String) }]]);
    expect([h.named("publicJoin"), h.named("publicPicks")]).toEqual([[], []]);
    await h.api.close();
  });

  it.each([
    ["the page closed meanwhile", "NOT_PUBLIC", 404, { error: "RUN_NOT_FOUND" }],
    ["the parent is not known", "PARENT_UNKNOWN", 404, { error: "RUN_NOT_FOUND" }],
    ["the debate hidden for a review", "HIDDEN", 409, { error: "KEEP_PRIVATE_DEBATE_HIDDEN", message: "KEEP_PRIVATE_DEBATE_HIDDEN" }],
    ["the level over the limit", "TOO_DEEP", 409, { error: "KEEP_PRIVATE_TOO_DEEP", message: "KEEP_PRIVATE_TOO_DEEP" }],
    ["too many digs waiting to join", "BUSY", 503, { error: "PRIVATE_COPY_UNAVAILABLE", message: "PRIVATE_COPY_UNAVAILABLE" }],
    ["the reservation's read failing", "THROWS", 503, { error: "PRIVATE_COPY_UNAVAILABLE", message: "PRIVATE_COPY_UNAVAILABLE" }]
  ] as const)("the reservation refuses (%s): answered before the run is made, nothing charged, nothing public", async (_name, reserve, status, body) => {
    const h = apiOver({ reserve });
    const response = await h.post(keepPrivate());
    expect([response.statusCode, response.json()]).toEqual([status, body]);
    expect([h.submitted, h.named("joinReserved"), h.named("publicJoin"), h.named("recordPicks")]).toEqual([[], [], [], []]);
    await h.api.close();
  });

  it("the copy gone between the reservation and the join: the run is kept as a stray of the page (its owner reads and deletes it), never public", async () => {
    const h = apiOver({ join: { outcome: "STRAYED" } });
    const response = await h.post(keepPrivate());
    expect(response.statusCode).toBe(202);
    expect(AskAcceptedSchema.parse(response.json())).toEqual({ run_ref: RUN_ID, status: "QUEUED", private_copy_not_joined: true });
    expect([h.named("publicJoin"), h.named("recordPicks"), h.named("recordMaterial")]).toEqual([[], [], []]);
    await h.api.close();
  });

  it("a Start refused after its reservation (the question check refused the dig): the reservation is given back at once, nothing started", async () => {
    const h = apiOver({ checkRefuses: true });
    const response = await h.post(keepPrivate());
    expect(response.statusCode).not.toBe(202);
    expect(h.named("reserveDig")).toHaveLength(1);
    expect(h.named("releaseReservation")).toEqual([[OWNER, RESERVATION]]);
    expect([h.submitted, h.named("joinReserved"), h.named("publicJoin")]).toEqual([[], [], []]);
    await h.api.close();
  });

  it.each([
    ["the question check throws", { checkThrows: true }],
    ["submit throws before any run is made", { submitThrows: true }]
  ] as const)("every way out after the reservation gives it back (%s)", async (_name, setup) => {
    const h = apiOver(setup);
    const response = await h.post(keepPrivate());
    expect(response.statusCode).not.toBe(202);
    expect(h.named("releaseReservation")).toEqual([[OWNER, RESERVATION]]);
    expect([h.submitted, h.named("joinReserved")]).toEqual([[], []]);
    await h.api.close();
  });

  it("the give-back is awaited before the reply, and one that fails is logged with its code", async () => {
    const slow = apiOver({ checkRefuses: true, releaseSlow: true });
    await slow.post(keepPrivate());
    // Recorded only once the slow give-back finished: the reply came after it.
    expect(slow.named("releaseReservation")).toEqual([[OWNER, RESERVATION]]);
    await slow.api.close();
    const lines: string[] = [];
    vi.spyOn(console, "error").mockImplementation((line: unknown) => { lines.push(String(line)); });
    const failing = apiOver({ checkRefuses: true, releaseFails: true });
    expect((await failing.post(keepPrivate())).statusCode).not.toBe(202);
    const logged = lines.map((line) => { try { return JSON.parse(line) as Record<string, unknown>; } catch { return {}; } })
      .find((line) => line.event === "api.private_copy.reservation_not_released");
    expect(logged).toMatchObject({ reservation_id: RESERVATION, code: "57P01" });
    await failing.api.close();
  });

  it("a join whose first ask fails is asked once more, with the same reservation", async () => {
    const h = apiOver({ joinThrowsOnce: true });
    const response = await h.post(keepPrivate());
    expect(response.statusCode).toBe(202);
    expect(response.json()).toMatchObject({ on_private_copy: { private_copy: true } });
    expect(h.named("joinReserved")).toEqual([[OWNER, RESERVATION, RUN_ID], [OWNER, RESERVATION, RUN_ID]]);
    await h.api.close();
  });

  it("a second dig reuses the copy and reads the page as of the copy's moment with the copy's own rows on top", async () => {
    const line = { update_id: "99999999-9999-4999-8999-999999999999", run_id: HELD_RUN, parent_run_id: PUBLIC_ROOT, position_ref: "b1", kind: "DIG" as const,
      climb_step: 0, attempt: 1, cause_kind: "DIG_SETTLED" as const, cause_id: null, copy_version: 1, taken_at: MADE_AT, state: "READY" as const, changed: true,
      based_on_kind: "PAGE" as const, based_on_id: null, fate_before: "SET_ASIDE", fate_after: "HELD_UP", failure_code: null, writer_lineage: {}, checker_lineage: {},
      rounds: 1, artifact_refs: [], recorded_at: "2026-12-10T10:00:00.000Z",
      content: { sealed: { runId: HELD_RUN, carrier: "held_copy.line_update", id: "99999999-9999-4999-8999-999999999999",
        content: { text: { line: "PRIVATE-FIRST-DIG-LINE", summary: "Its summary.", fate: "HELD_UP" }, what_changed: ["It held up."] } } } as never };
    const copy = copyOf({ digs: [{ dig_run_id: HELD_RUN, dig_order: 1, parent_kind: "PUBLIC", parent_run_id: PUBLIC_ROOT, parent_update_id: null, parent_public_ref: null, position_ref: "b1",
      dig_level: 1, holds_private_text: false, copy_version: 1, joined_at: MADE_AT, finished: true }], line: [line] });
    const h = apiOver({ copy });
    const response = await h.post(keepPrivate());
    expect(response.statusCode, response.body).toBe(202);
    expect(response.json()).toMatchObject({ on_private_copy: { dig_count: 2, as_of: MADE_AT } });
    const [[, asOf, added]] = h.named("readPublicDebateAsOf").slice(-1) as [[string, unknown, Array<{ update: Record<string, unknown>; value: Record<string, unknown> }>]];
    expect(asOf).toEqual({ seq: 1, at: MADE_AT });
    expect(added).toHaveLength(1);
    expect(added[0]!.update).toMatchObject({ update_seq: 2, update_id: line.update_id, kind: "PATH", position_ref: "b1", contributor: null });
    expect(added[0]!.value).toMatchObject({ line: "PRIVATE-FIRST-DIG-LINE", own_rewrite: true, on_ref: null });
    // A later dig holds private text: its picks are never kept as "nothing typed".
    expect((h.named("recordPicks")[0] as unknown[])[2]).toBe(false);
    await h.api.close();
  });
});

describe("a page that sends no box: the dig is public, exactly as before", () => {
  it.each([["no keep_private", {}], ["keep_private false", { keep_private: false }]] as const)("%s: today's public join, nothing of the copy", async (_name, extra) => {
    const h = apiOver();
    const response = await h.post(askOf({ public_parent: publicParent(extra) }));
    expect(response.statusCode, response.body).toBe(202);
    expect(response.json()).toEqual({ run_ref: RUN_ID, status: "QUEUED" });
    expect(h.named("publicJoin")).toHaveLength(1);
    expect([h.named("reserveDig"), h.named("joinReserved"), h.named("recordPicks"), h.named("recordMaterial"), h.named("readPublicDebateAsOf")]).toEqual([[], [], [], [], []]);
    // Judged as public text, as before.
    expect(h.calls[0]![1]).toMatchObject({ textGoesPublic: true });
    // The run was asked about before it joined: a dig on a copy never joins the public tree.
    expect(h.named("digOfRun")).toEqual([[RUN_ID]]);
    await h.api.close();
  });

  it("with the switch off: no call to the copy's ports at all, and every answer exactly as a site without copies gives it", async () => {
    const asks: readonly AskRequest[] = [askOf({ public_parent: publicParent() }), askOf({ public_parent: publicParent({ keep_private: false }) }),
      askOf({ parent: { parent_run_id: HELD_RUN, places: ["path:x1"], mode: "quick", picks: [view("A view.", "path:x1")] } }),
      askOf({ question_line: "Should the town build a second ferry pier?" })];
    // A run that would be on a copy changes nothing either: nothing is asked.
    for (const digs of [{}, { [RUN_ID]: { owner_ref: OWNER, publication_ref: PUBLIC_REF, dig_level: 1, state: "OPEN" as const, deleted: false },
      [HELD_RUN]: { owner_ref: OWNER, publication_ref: PUBLIC_REF, dig_level: 1, state: "OPEN" as const, deleted: false } }]) {
      for (const ask of asks) {
        const off = apiOver({ offered: false, digs });
        const none = apiOver({ wired: false });
        // The same clock for both, so the material each seals is the same to the millisecond.
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date("2026-12-12T10:00:00.000Z"));
        const a = await off.post(ask);
        vi.setSystemTime(new Date("2026-12-12T10:00:00.000Z"));
        const b = await none.post(ask);
        vi.useRealTimers();
        expect([a.statusCode, a.json()]).toEqual([b.statusCode, b.json()]);
        expect([off.submitted, off.calls, off.stored]).toEqual([none.submitted, none.calls, none.stored]);
        expect(off.touched).toEqual([]);
        await off.api.close();
        await none.api.close();
      }
    }
  });

  it("with the switch on, a parent in the public tree is not asked about (0256 never joins one to a copy); the new run is, before its join", async () => {
    const h = apiOver({ parentInPublicTree: true });
    await h.post(askOf({ parent: { parent_run_id: HELD_RUN, places: ["path:pos-a"], mode: "quick", picks: [view("A view.")] } }));
    expect(h.named("digOfRun")).toEqual([[RUN_ID]]);
    await h.api.close();
  });
});

describe("the author's own map of their own public debate: the same box (parent.keep_private)", () => {
  const authorParent = (extra: Readonly<Record<string, unknown>> = {}) => ({ parent_run_id: HELD_RUN, places: ["path:pos-a"], mode: "quick" as const,
    picks: [view("Winter storms close the crossing for days.")], ...extra });

  it("ticked on the author's own public debate: a dig of the author's copy, reserved under the public debate, nothing public", async () => {
    const h = apiOver({ parentInPublicTree: true, digModel: { level: 0 } });
    const response = await h.post(askOf({ parent: authorParent({ keep_private: true }) }));
    expect(response.statusCode, response.body).toBe(202);
    expect(AskAcceptedSchema.parse(response.json()).on_private_copy).toMatchObject({ private_copy: true, public_ref: PUBLIC_REF });
    expect(h.named("reserveDig")).toEqual([[{ ownerRef: OWNER, publicationRef: PUBLIC_REF, parentRunId: PUBLIC_ROOT, parentRef: null, positionRef: "pos-a", runId: expect.any(String) }]]);
    expect(h.named("joinReserved")).toEqual([[OWNER, RESERVATION, RUN_ID]]);
    expect([h.named("publicJoin"), h.named("publicMaterial"), h.named("publicPicks")]).toEqual([[], [], []]);
    await h.api.close();
  });

  it("ticked on the author's debate that has an answer to work for: the submit is told the dig is of a page, as for one ticked on the page itself", async () => {
    const h = apiOver({ parentInPublicTree: true, digModel: { level: 0, endGames: [PUBLIC_ROOT] } });
    const response = await h.post(askOf({ parent: authorParent({ keep_private: true }) }));
    expect(response.statusCode, response.body).toBe(202);
    expect(h.submitted[0]![4]).toMatchObject({ rootResult: true, onPage: true });
    expect(h.named("rootAsked")).toEqual([[PUBLIC_ROOT]]);
    await h.api.close();
  });

  it("ticked on the author's debate, every refusal of a kept-private Start applies unchanged, before anything is charged", async () => {
    await expectRefused(apiOver({ parentInPublicTree: true, digModel: { level: 0 }, plan: "FREE" }), askOf({ parent: authorParent({ keep_private: true }) }), 403,
      "KEEP_PRIVATE_NEEDS_PAID_PLAN");
    await expectRefused(apiOver({ parentInPublicTree: true, digModel: { level: 0 }, hidden: true }), askOf({ parent: authorParent({ keep_private: true }) }), 409,
      "KEEP_PRIVATE_DEBATE_HIDDEN");
    await expectRefused(apiOver({ parentInPublicTree: true, digModel: { level: 0 }, offered: false }), askOf({ parent: authorParent({ keep_private: true }) }), 409,
      "KEEP_PRIVATE_NOT_OFFERED");
  });

  it.each([
    ["on a debate that is not public", { digModel: { level: 0 } }],
    ["on a run that is not the person's own", { parentInPublicTree: true, digModel: { level: null } }],
    ["with no way to tell whose run it is", { parentInPublicTree: true }],
    ["on a dig in the public debate's tree (the person's own public dig), not the published debate itself",
      { parentInPublicTree: true, parentUnderDig: "f4100000-0000-4000-8000-000000000077", digModel: { level: 1 } }]
  ] as const)("ticked %s: refused with its own code (never MALFORMED_REQUEST, which the page sends again), nothing reserved, charged or joined",
    async (_name, setup) => {
    const h = apiOver(setup as Setup);
    const response = await h.post(askOf({ parent: authorParent({ keep_private: true }) }));
    expect(response.statusCode, response.body).toBe(400);
    expect(response.json()).toEqual({ error: "KEEP_PRIVATE_PLACE_INVALID", message: "KEEP_PRIVATE_PLACE_INVALID" });
    expect([h.submitted, h.calls, h.named("reserveDig"), h.named("joinReserved"), h.named("publicJoin")]).toEqual([[], [], [], [], []]);
    await h.api.close();
  });

  it("ticked beside a public page's parent: refused, the page's own keep_private is the only way there", async () => {
    const h = apiOver({ parentInPublicTree: true, digModel: { level: 0 } });
    const response = await h.post(askOf({ parent: authorParent({ keep_private: true }), public_parent: publicParent() }));
    expect(response.statusCode).toBe(400);
    expect(h.named("reserveDig")).toEqual([]);
    await h.api.close();
  });

  it("ticked, and whose run it is could not be read just now: try again (503), not a refusal; nothing reserved, charged or joined", async () => {
    const h = apiOver({ parentInPublicTree: true, digModel: { level: 0, throws: true } });
    const response = await h.post(askOf({ parent: authorParent({ keep_private: true }) }));
    expect(response.statusCode, response.body).toBe(503);
    expect(response.json()).toEqual({ error: "PRIVATE_COPY_UNAVAILABLE", message: "PRIVATE_COPY_UNAVAILABLE" });
    expect([h.submitted, h.calls, h.named("reserveDig"), h.named("joinReserved"), h.named("publicJoin")]).toEqual([[], [], [], [], []]);
    await h.api.close();
  });

  it("keep_private sent as false: exactly the request with no box (public, no copy asked)", async () => {
    const without = apiOver({ parentInPublicTree: true, digModel: { level: 0 } });
    const today = await without.post(askOf({ parent: authorParent() }));
    const h = apiOver({ parentInPublicTree: true, digModel: { level: 0 } });
    const response = await h.post(askOf({ parent: authorParent({ keep_private: false }) }));
    expect(response.statusCode, response.body).toBe(today.statusCode);
    expect(AskAcceptedSchema.parse(response.json()).on_private_copy).toBeUndefined();
    expect(h.named("reserveDig")).toEqual([]);
    expect(h.named("publicJoin")).toEqual(without.named("publicJoin").map((call) => call.map((one) => (typeof one === "string" && one === today.json().run_id
      ? response.json().run_id : one))));
    expect(h.named("publicJoin")).toHaveLength(1);
    await Promise.all([h.api.close(), without.api.close()]);
  });

  it("unticked: exactly today's dig from the author's map (public, no copy asked)", async () => {
    const h = apiOver({ parentInPublicTree: true, digModel: { level: 0 } });
    const response = await h.post(askOf({ parent: authorParent() }));
    expect(response.statusCode, response.body).toBe(202);
    expect(AskAcceptedSchema.parse(response.json()).on_private_copy).toBeUndefined();
    expect(h.named("reserveDig")).toEqual([]);
    expect(h.named("publicJoin")).toHaveLength(1);
    await h.api.close();
  });
});

describe("the hard requirement of 0256: a run that is a dig on a copy never joins the public tree", () => {
  const onCopy: PrivateCopyDig = { owner_ref: OWNER, publication_ref: PUBLIC_REF, dig_level: 1, state: "OPEN", deleted: false };

  it("a public Start whose run is already on a copy: no public join, no public picks, no public material; said plainly", async () => {
    const h = apiOver({ digs: { [RUN_ID]: onCopy } });
    const response = await h.post(askOf({ public_parent: publicParent() }));
    expect(response.statusCode).toBe(202);
    expect(response.json()).toEqual({ run_ref: RUN_ID, status: "QUEUED", public_dig_not_joined: true });
    expect([h.named("publicJoin"), h.named("publicPicks"), h.named("publicMaterial")]).toEqual([[], [], []]);
    await h.api.close();
  });

  it("a reader that fails refuses the public join too: unsure is never public", async () => {
    const h = apiOver({ digOfRunFails: true });
    const response = await h.post(askOf({ public_parent: publicParent() }));
    expect(response.json()).toEqual({ run_ref: RUN_ID, status: "QUEUED", public_dig_not_joined: true });
    expect(h.named("publicJoin")).toEqual([]);
    await h.api.close();
  });
});

describe("a dig under a place the person's own private dig found: private whatever the page sends", () => {
  const held: PrivateCopyDig = { owner_ref: OWNER, publication_ref: PUBLIC_REF, dig_level: 2, state: "OPEN", deleted: false };
  const underHeld = (extra: Partial<AskRequest> = {}) => askOf({ parent: { parent_run_id: HELD_RUN, places: ["path:x1"], mode: "quick",
    picks: [view("The night boat fills in summer.", "path:x1")] }, ...extra });

  it("joins the copy under that dig, one level deeper, with no box sent; nothing public", async () => {
    const h = apiOver({ digs: { [HELD_RUN]: held }, copy: copyOf({ digs: [] }) });
    const response = await h.post(underHeld());
    expect(response.statusCode, response.body).toBe(202);
    expect(response.json()).toMatchObject({ on_private_copy: { public_ref: PUBLIC_REF } });
    expect(h.named("reserveDig")).toEqual([[{ ownerRef: OWNER, publicationRef: PUBLIC_REF, parentRunId: HELD_RUN, parentRef: null, positionRef: "x1", runId: expect.any(String) }]]);
    expect(h.named("joinReserved")).toEqual([[OWNER, RESERVATION, RUN_ID]]);
    expect(h.named("publicJoin")).toEqual([]);
    expect(h.calls).toEqual([[Q]]);
    // Submitted at its level on the copy, with the run id its reservation names.
    expect(h.submitted[0]![4]).toEqual({ digLevel: 3, runId: (h.named("reserveDig")[0]![0] as { runId: string }).runId });
    expect((h.named("recordPicks")[0] as unknown[])[2]).toBe(false);
    await h.api.close();
  });

  it.each([
    // Someone else's run: the dig model would not find it either.
    ["someone else's private dig", { owner_ref: "99999999-0000-4000-8000-000000000000" }, null],
    // The person's own run: the dig model alone would admit it (level 0) and the new dig would read its answer.
    ["a dig of the person's deleted copy", { deleted: true }, 0],
    ["a dig of the person's copy whose page was taken down", { state: "TAKEN_DOWN" as const }, 0]
  ] as const)("%s as the parent, with the dig model on: refused as an unknown run, nothing starts", async (_name, change, level) => {
    const h = apiOver({ digModel: { level }, digs: { [HELD_RUN]: { ...held, ...change } } });
    const response = await h.post(underHeld());
    expect([response.statusCode, response.json()]).toEqual([404, { error: "RUN_NOT_FOUND" }]);
    expect([h.submitted, h.calls, h.named("reserveDig"), h.named("publicJoin")]).toEqual([[], [], [], []]);
    await h.api.close();
  });

  it.each([
    ["the plan is Free", { plan: "FREE" as const }, 403, "KEEP_PRIVATE_NEEDS_PAID_PLAN"],
    ["the copy is closed for a review", { digs: { [HELD_RUN]: { ...held, state: "UNDER_REVIEW" as const } } }, 409, "KEEP_PRIVATE_DEBATE_HIDDEN"],
    ["the level would pass the limit", { digs: { [HELD_RUN]: { ...held, dig_level: 10 } } }, 409, "KEEP_PRIVATE_TOO_DEEP"]
  ] as const)("%s: refused", async (_name, extra, status, code) => {
    const h = apiOver({ digs: { [HELD_RUN]: held }, ...extra });
    await expectRefused(h, underHeld(), status, code);
    await h.api.close();
  });

  it("a place under its main question has no path to land on: refused as a public dig's would be", async () => {
    const h = apiOver({ digs: { [HELD_RUN]: held } });
    const response = await h.post(askOf({ parent: { parent_run_id: HELD_RUN, places: ["o:0"], mode: "quick" } }));
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "PUBLIC_DIG_NEEDS_A_PATH", message: "PUBLIC_DIG_NEEDS_A_PATH" });
    expect(h.submitted).toEqual([]);
    await h.api.close();
  });

  it("unsure whether the parent is on the copy: nothing starts, with the contract's own code", async () => {
    const h = apiOver({ digOfRunFails: true });
    const response = await h.post(underHeld());
    expect([response.statusCode, response.json()]).toEqual([503, { error: "PRIVATE_COPY_UNAVAILABLE", message: "PRIVATE_COPY_UNAVAILABLE" }]);
    expect(PrivateCopyStartRefusedSchema.safeParse(response.json()).success).toBe(true);
    expect(h.submitted).toEqual([]);
    await h.api.close();
  });
});

describe("the join after Start: \"nothing typed\" is never kept for a dig that holds private text", () => {
  const ports = (recordPicks: PrivateCopyPorts["copies"]["recordPicks"], join: Readonly<{ digOrder: number; holdsPrivateText: boolean }>): PrivateCopyPorts => ({
    offered: true, pool: NO_RECEIPT_POOL, digOfRun: async () => null, isUnderReview: async () => false,
    readPublicDebate: async () => pageWith(), readPublicDebateAsOf: async () => pageWith(),
    readPublicPageForDig: async () => ({ debate: pageWith(), endGameBase: null }),
    copies: { reserveDig: async () => ({ outcome: "RESERVED", reservationId: RESERVATION, digLevel: 1 }),
      joinReserved: async () => ({ outcome: "JOINED", copyId: COPY_ID, digOrder: join.digOrder, digLevel: 1, holdsPrivateText: join.holdsPrivateText }),
      releaseReservation: async () => "RELEASED", recordPicks, recordMaterial: async () => "RECORDED", readOwnTextRevision: async () => 0, readOwnCopy: async () => copyOf(), readOwnPage: async () => null, reopenDig: async () => "NOT_FOUND",
      listOwnCopies: async () => ({ copies: [], more: false }) }
  });
  const input = { ownerRef: OWNER, childRunId: RUN_ID, publicationRef: PUBLIC_REF, reservationId: RESERVATION,
    picks: [], kept: [], nothingTyped: true, now: new Date("2026-12-12T10:00:00.000Z"), log: () => undefined };

  it("a card's text is taken from the page Start reads; a card that page no longer shows is left out, never sealed from the admission's read", async () => {
    const kept: unknown[] = [];
    const sealing = (page: PublicDebate): PrivateCopyPorts => ({ ...ports(async () => "RECORDED", { digOrder: 1, holdsPrivateText: false }),
      readPublicPageForDig: async () => ({ debate: page, endGameBase: null }),
      copies: { ...ports(async () => "RECORDED", { digOrder: 1, holdsPrivateText: false }).copies,
        recordMaterial: async (_owner, _id, _run, material) => { kept.push((material as unknown as { envelope: { sealed: { content: unknown } } }).envelope.sealed.content); return "RECORDED"; } } });
    const shown = PublicDebateSchema.parse({ ...pageWith(), answer: { ...pageWith().answer, residual_objections: ["The corrected objection."] } });
    await joinPrivateCopyAtStart(sealing(shown), { ...input, card: { place: "o:0", text: "The objection as admitted." } });
    // A whole review ran while Start ran: the page it reads shows no such objection.
    await joinPrivateCopyAtStart(sealing(pageWith()), { ...input, card: { place: "o:0", text: "The objection as admitted." } });
    expect(kept.map((material) => (material as { card?: unknown }).card)).toEqual([{ place: "o:0", text: "The corrected objection." }, undefined]);
  });

  it("an open point of the page's answer: of no path, its words are read again from that page and left out once it shows them no longer; of a path, they go in beside it only while it shows both (Task 31d)", async () => {
    const kept: Array<{ card?: unknown; open_point?: unknown }> = [];
    const well = ports(async () => "RECORDED", { digOrder: 1, holdsPrivateText: false });
    const over = (debate: PublicDebate): PrivateCopyPorts => ({ ...well, readPublicPageForDig: async () => ({ debate, endGameBase: null }),
      copies: { ...well.copies, recordMaterial: async (_owner, _id, _run, material) => { kept.push((material as unknown as { envelope: { sealed: { content: { card?: unknown } } } }).envelope.sealed.content); return "RECORDED"; } } });
    const text = "The yolk count is still argued.";
    const place = publicOpenPointPlaceOf(text);
    for (const debate of [withGame(), pageWith()]) {
      await joinPrivateCopyAtStart(over(debate), { ...input, card: { place, text } });
      await joinPrivateCopyAtStart(over(debate), { ...input, openPoint: { text, path_id: "pos-a" } });
    }
    await joinPrivateCopyAtStart(over(withGame()), { ...input, openPoint: { text, path_id: "a-path-it-does-not-show" } });
    expect(kept.map(({ card, open_point: point }) => [card, point])).toEqual([[{ place, text }, undefined], [undefined, { text, path_id: "pos-a" }], [undefined, undefined], [undefined, undefined], [undefined, undefined]]);
  });

  it("a page read that fails, for the copy's first dig and a later one: the dig is on the copy all the same, its picks kept, no material, and a code in the log", async () => {
    for (const digOrder of [1, 2]) {
      const kept: string[] = [];
      const lines: string[] = [];
      const well = ports(async () => { kept.push("picks"); return "RECORDED"; }, { digOrder, holdsPrivateText: false });
      const failing: PrivateCopyPorts = { ...well, readPublicPageForDig: async () => { throw Object.assign(new Error("test: the connection ended"), { code: "57P01" }); },
        copies: { ...well.copies, recordMaterial: async () => { kept.push("material"); return "RECORDED"; } } };
      expect((await joinPrivateCopyAtStart(failing, { ...input, log: (line: string) => { lines.push(line); } })).outcome).toBe("JOINED");
      expect(kept).toEqual(["picks"]);
      expect(lines.map((line) => JSON.parse(line) as unknown)).toEqual([{ kind: "DEBATEAI_PRIVATE_COPY_DIG", code: "PRIVATE_COPY_MATERIAL_FAILED" }]);
    }
  });

  it("the copy's first dig keeps Start's decision; a later one is kept as typed", async () => {
    const seen: boolean[] = [];
    const record: PrivateCopyPorts["copies"]["recordPicks"] = async (_owner, _run, _picks, nothingTyped) => { seen.push(nothingTyped); return "RECORDED"; };
    await joinPrivateCopyAtStart(ports(record, { digOrder: 1, holdsPrivateText: false }), input);
    await joinPrivateCopyAtStart(ports(record, { digOrder: 2, holdsPrivateText: true }), input);
    expect(seen).toEqual([true, false]);
  });

  it("0256's own refusal of \"nothing typed\" (the copy gained rows in between) is kept as typed, never a failure of the Start", async () => {
    const seen: boolean[] = [];
    const record: PrivateCopyPorts["copies"]["recordPicks"] = async (_owner, _run, _picks, nothingTyped) => {
      seen.push(nothingTyped);
      if (nothingTyped) throw Object.assign(new Error("HELD_COPY_NOTHING_TYPED_REFUSED"), { code: "22023" });
      return "RECORDED";
    };
    const joined = await joinPrivateCopyAtStart(ports(record, { digOrder: 1, holdsPrivateText: false }), input);
    expect(seen).toEqual([true, false]);
    expect(joined.outcome).toBe("JOINED");
  });
});

describe("the copy's rows as the page's own copies read", () => {
  it("a row that does not open, or does not read as a page copy, is left out; the newest answer comes last", async () => {
    const entry = (updateId: string, recordedAt: string, content: unknown) => ({ update_id: updateId, run_id: HELD_RUN, parent_run_id: PUBLIC_ROOT, position_ref: "b1",
      kind: "CLIMB" as const, climb_step: 1, attempt: 1, cause_kind: "PATH_UPDATE" as const, cause_id: null, copy_version: 1, taken_at: recordedAt, state: "READY" as const,
      changed: true, based_on_kind: "HELD" as const, based_on_id: null, fate_before: "HELD_UP", fate_after: "HELD_UP", failure_code: null, writer_lineage: {}, checker_lineage: {},
      rounds: 1, artifact_refs: [], recorded_at: recordedAt, content: { sealed: { runId: HELD_RUN, carrier: "held_copy.line_update", id: updateId, content } } as never });
    const good = { text: { line: "Climbed line.", summary: "S.", fate: "HELD_UP" }, what_changed: [] };
    const copy = copyOf({ line: [entry("a0000000-0000-4000-8000-000000000002", "2026-12-10T11:00:00.000Z", good),
      entry("a0000000-0000-4000-8000-000000000001", "2026-12-10T10:30:00.000Z", { not: "a row" }),
      { ...entry("a0000000-0000-4000-8000-000000000003", "2026-12-10T10:00:00.000Z", good), content: { sealed: { runId: "someone-else" } } as never }],
    answers: [{ update_id: "b0000000-0000-4000-8000-000000000001", run_id: HELD_RUN, answer_seq: 1, based_on_update_id: null, trigger_kind: "PATH_UPDATE",
      trigger_id: "a0000000-0000-4000-8000-000000000002", outcome: "READY", failure_code: null, copy_version: 1, recorded_at: "2026-12-10T12:00:00.000Z",
      content: { sealed: { runId: HELD_RUN, carrier: "held_copy.answer", id: "b0000000-0000-4000-8000-000000000001", content: { segments: ["The copy's answer."] } } } as never }] });
    const rows = await privateCopyRowsOf(NO_RECEIPT_POOL, copy);
    expect(rows.map((row) => [row.update.update_seq, row.update.kind, row.update.update_id])).toEqual([[2, "PATH", "a0000000-0000-4000-8000-000000000002"],
      [3, "MAIN_ANSWER", "b0000000-0000-4000-8000-000000000001"]]);
    expect(rows[0]!.value).toMatchObject({ line: "Climbed line.", own_rewrite: false });
    expect(rows[1]!.value).toMatchObject({ segments: ["The copy's answer."] });
  });
  it("the copy read as a debate names its own path rows (never its answer) so the page calls them the person's private digs", async () => {
    const good = { text: { line: "Climbed line.", summary: "S.", fate: "HELD_UP" }, what_changed: [] };
    const updateId = "a0000000-0000-4000-8000-000000000002";
    const copy = copyOf({ line: [{ update_id: updateId, run_id: HELD_RUN, parent_run_id: PUBLIC_ROOT, position_ref: "b1", kind: "CLIMB", climb_step: 1, attempt: 1,
      cause_kind: "PATH_UPDATE", cause_id: null, copy_version: 1, taken_at: "2026-12-10T11:00:00.000Z", state: "READY", changed: true, based_on_kind: "HELD",
      based_on_id: null, fate_before: "HELD_UP", fate_after: "HELD_UP", failure_code: null, writer_lineage: {}, checker_lineage: {}, rounds: 1, artifact_refs: [],
      recorded_at: "2026-12-10T11:00:00.000Z", content: { sealed: { runId: HELD_RUN, carrier: "held_copy.line_update", id: updateId, content: good } } as never }],
    answers: [{ update_id: "b0000000-0000-4000-8000-000000000001", run_id: HELD_RUN, answer_seq: 1, based_on_update_id: null, trigger_kind: "PATH_UPDATE",
      trigger_id: updateId, outcome: "READY", failure_code: null, copy_version: 1, recorded_at: "2026-12-10T12:00:00.000Z",
      content: { sealed: { runId: HELD_RUN, carrier: "held_copy.answer", id: "b0000000-0000-4000-8000-000000000001", content: { segments: ["A."] } } } as never }] });
    const ports = { pool: NO_RECEIPT_POOL, copies: { readOwnCopy: async () => copy }, readPublicDebateAsOf: async () => pageWith() } as unknown as PrivateCopyPorts;
    const read = await privateCopyDebateOf(ports, OWNER, PUBLIC_REF);
    expect(read).toMatchObject({ kind: "DEBATE", ownRefs: [updateId] });
  });
  it("a row and the answer of the person's one-company dig carry the mark, from one receipt read for the whole copy; a read that fails marks them too", async () => {
    const good = { text: { line: "Climbed line.", summary: "S.", fate: "HELD_UP" }, what_changed: [] };
    const updateId = "a0000000-0000-4000-8000-000000000002";
    const line = (id: string, at: string) => ({ update_id: id, run_id: HELD_RUN, parent_run_id: PUBLIC_ROOT, position_ref: "b1", kind: "CLIMB" as const, climb_step: 1,
      attempt: 1, cause_kind: "PATH_UPDATE" as const, cause_id: null, copy_version: 1, taken_at: at, state: "READY" as const, changed: true, based_on_kind: "HELD" as const,
      based_on_id: null, fate_before: "HELD_UP", fate_after: "HELD_UP", failure_code: null, writer_lineage: {}, checker_lineage: {}, rounds: 1, artifact_refs: [],
      recorded_at: at, content: { sealed: { runId: HELD_RUN, carrier: "held_copy.line_update", id, content: good } } as never });
    const copy = copyOf({ line: [line(updateId, "2026-12-10T11:00:00.000Z"), line("a0000000-0000-4000-8000-000000000003", "2026-12-10T11:30:00.000Z")],
      answers: [{ update_id: "b0000000-0000-4000-8000-000000000001", run_id: HELD_RUN, answer_seq: 1, based_on_update_id: null, trigger_kind: "PATH_UPDATE",
        trigger_id: updateId, outcome: "READY", failure_code: null, copy_version: 1, recorded_at: "2026-12-10T12:00:00.000Z",
        content: { sealed: { runId: HELD_RUN, carrier: "held_copy.answer", id: "b0000000-0000-4000-8000-000000000001", content: { segments: ["A."] } } } as never }] });
    const pool = (answer: () => Promise<{ rows: unknown[] }>) => {
      const asked: unknown[] = [];
      return { asked, pool: { query: async (sql: string, values: unknown[]) => { asked.push([sql, values]); return answer(); } } as never };
    };
    const one = pool(async () => ({ rows: [{ run_id: HELD_RUN }] }));
    const marked = await privateCopyRowsOf(one.pool, copy);
    expect(marked).toHaveLength(3);
    for (const row of marked) expect(row.value, row.update.kind).toMatchObject({ one_company: true });
    expect(one.asked[0]).toEqual([expect.stringContaining("one_company"), [[HELD_RUN]]]);
    // Beside that one read: whether the newest answer has an end game, once; it has none, so nothing more is asked.
    expect(one.asked.slice(1)).toEqual([[expect.stringContaining("read_path_result_parts"), [HELD_RUN, "endgame", "endgame:b0000000-0000-4000-8000-000000000001"]]]);
    // Several companies: no row says one company.
    for (const row of await privateCopyRowsOf(NO_RECEIPT_POOL, copy)) expect(row.value).not.toHaveProperty("one_company");
    // The read fails: the copy still reads, and its rows keep the one-company notes rather than drop them on a fact unread.
    for (const row of await privateCopyRowsOf(pool(async () => { throw new Error("down"); }).pool, copy)) expect(row.value).toMatchObject({ one_company: true });
  });
});

describe("the server's switch, PRIVATE_COPY_OFFERED", () => {
  it("is off unless set to true, and the composition root hands it to the copy's ports with the run reader on X43", async () => {
    expect(parseApiEnvironment(validApiEnvironmentFixture()).PRIVATE_COPY_OFFERED).toBe("false");
    expect(parseApiEnvironment({ ...validApiEnvironmentFixture(), PRIVATE_COPY_OFFERED: "true" }).PRIVATE_COPY_OFFERED).toBe("true");
    expect(() => parseApiEnvironment({ ...validApiEnvironmentFixture(), PRIVATE_COPY_OFFERED: "yes" })).toThrow();
    const { readFile } = await import("node:fs/promises");
    const main = await readFile(new URL("../../apps/api/src/main.ts", import.meta.url), "utf8");
    expect(main.match(/privateCopyPortsOf\(\{ offered: environment\.PRIVATE_COPY_OFFERED === "true", pool,\s+systemTarget: crossAccountPool\(pool, "X43"\)/gu)).toHaveLength(1);
  });
});

describe("the run reader's time limit", () => {
  it("a read that does not answer within the system login's own wait fails, so Start answers as for an unread copy", async () => {
    expect(PRIVATE_COPY_READ_LIMIT_MS).toBe(5_000);
    vi.useFakeTimers();
    try {
      const silent = { query: () => new Promise(() => undefined) } as never;
      const ports = privateCopyPortsOf({ offered: true, pool: silent, systemTarget: silent, readPublicDebate: async () => null,
        readPublicDebateAsOf: async () => null, readPublicPageForDig: async () => null, isUnderReview: async () => false });
      const read = ports.digOfRun(HELD_RUN);
      const settled = read.then(() => "ANSWERED", (error: Error) => error.message);
      await vi.advanceTimersByTimeAsync(PRIVATE_COPY_READ_LIMIT_MS - 1);
      let early: string | null = null;
      void settled.then((value) => { early = value; });
      await Promise.resolve();
      expect(early).toBeNull();
      await vi.advanceTimersByTimeAsync(1);
      expect(await settled).toBe("PRIVATE_COPY_READ_LIMIT");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a dig's \"try again\" keeps missing material before its re-open", () => {
  const unread = (reopenable: boolean) => ({ run_id: RUN_ID, round: 0, ended: true, outcome: "UNWRITTEN" as const, failure_code: "HELD_COPY_MATERIAL_UNREAD", reopenable });
  const portsAnswering = (reopen: string, order: string[], reopenable = true) => ({
    pool: {} as never,
    copies: { readOwnPage: async () => ({ page_state: "OPEN", copy: copyOf({ digs: [{ dig_run_id: RUN_ID, dig_order: 1, parent_kind: "PUBLIC", parent_run_id: PUBLIC_ROOT,
        parent_update_id: null, parent_public_ref: null, position_ref: "pos-a", dig_level: 1, holds_private_text: false, copy_version: 1, joined_at: MADE_AT, finished: true }] }),
        ends: [unread(reopenable)], strays: [], reserved: false, delete_target: RUN_ID }),
      reopenDig: async () => { order.push("reopenDig"); return reopen; },
      readOwnTextRevision: async () => { order.push("readOwnTextRevision"); return 0; },
      recordMaterial: async () => { order.push("recordMaterial"); return "RECORDED"; } },
    readPublicPageForDig: async () => { order.push("readPublicPageForDig"); return { debate: pageWith(), endGameBase: null }; }
  }) as unknown as PrivateCopyPorts;

  it.each(["RUNNING", "NO_MORE", "HIDDEN", "NOT_REOPENABLE"])("a round that may not be re-opened (%s): nothing is read or kept, the door answers", async (refused) => {
    const order: string[] = [];
    expect(await privateCopyRetry(portsAnswering(refused, order, false), { ownerRef: OWNER, publicationRef: PUBLIC_REF, runId: RUN_ID, now: new Date() }))
      .toEqual({ state: refused });
    expect(order).toEqual(["reopenDig"]);
  });

  it("the revision, then the page, then the material, then the re-open; a page that cannot be read re-opens nothing and answers \"try again in a moment\"", async () => {
    const order: string[] = [];
    expect(await privateCopyRetry(portsAnswering("REOPENED", order), { ownerRef: OWNER, publicationRef: PUBLIC_REF, runId: RUN_ID, now: new Date() }))
      .toEqual({ state: "REOPENED" });
    expect(order).toEqual(["readOwnTextRevision", "readPublicPageForDig", "recordMaterial", "reopenDig"]);
    const failing: string[] = [];
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const unreadPage = { ...portsAnswering("REOPENED", failing), readPublicPageForDig: async () => { failing.push("readPublicPageForDig"); return null; } } as PrivateCopyPorts;
    expect(await privateCopyRetry(unreadPage, { ownerRef: OWNER, publicationRef: PUBLIC_REF, runId: RUN_ID, now: new Date() })).toBe("UNAVAILABLE");
    expect(failing).toEqual(["readOwnTextRevision", "readPublicPageForDig"]);
    // A read that fails is the same as one that finds nothing.
    const thrown: string[] = [];
    const failedPage = { ...portsAnswering("REOPENED", thrown), readPublicPageForDig: async () => { thrown.push("readPublicPageForDig"); throw Object.assign(new Error("test: the connection ended"), { code: "57P01" }); } } as unknown as PrivateCopyPorts;
    expect(await privateCopyRetry(failedPage, { ownerRef: OWNER, publicationRef: PUBLIC_REF, runId: RUN_ID, now: new Date() })).toBe("UNAVAILABLE");
    expect(thrown).toEqual(["readOwnTextRevision", "readPublicPageForDig"]);
  });
});

describe("a dig's \"try again\" on an open point whose material was never kept (Task 31d)", () => {
  it("the point's words are read from the page, by the name in the path's reference; nobody else's list is asked, and a page that shows them no longer leaves them out", async () => {
    const text = "The yolk count is still argued.";
    const place = publicOpenPointPlaceOf(text);
    const asked: string[] = [];
    const cards: unknown[] = [];
    for (const debate of [withGame(), pageWith()]) {
      const ports = { pool: {} as never, readPublicPageForDig: async () => ({ debate, endGameBase: null }),
        copies: { readOwnPage: async () => ({ page_state: "OPEN", copy: copyOf({ digs: [{ dig_run_id: RUN_ID, dig_order: 1, parent_kind: "PUBLIC", parent_run_id: PUBLIC_ROOT, parent_update_id: null,
            parent_public_ref: null, position_ref: `added:${place}`, dig_level: 1, holds_private_text: false, copy_version: 1, joined_at: MADE_AT, finished: true }] }),
            ends: [{ run_id: RUN_ID, round: 0, ended: true, outcome: "UNWRITTEN", failure_code: "HELD_COPY_MATERIAL_UNREAD", reopenable: true }], strays: [], reserved: false, delete_target: RUN_ID }),
          reopenDig: async () => "REOPENED", readOwnTextRevision: async () => 0,
          recordMaterial: async (_owner: string, _id: string, _run: string, material: unknown) => { cards.push((material as { envelope: { sealed: { content: { card?: unknown } } } }).envelope.sealed.content.card); return "RECORDED"; } } } as unknown as PrivateCopyPorts;
      expect(await privateCopyRetry(ports, { ownerRef: OWNER, publicationRef: PUBLIC_REF, runId: RUN_ID, now: new Date(), leftOutText: async (_root, one) => { asked.push(one); return "Somebody's own list."; } })).toEqual({ state: "REOPENED" });
    }
    expect([cards, asked]).toEqual([[{ place, text }, undefined], []]);
  });
});

describe("a dig's \"try again\" after a review reads the page as it reads now (0265)", () => {
  const reviewedEnd = { run_id: RUN_ID, round: 0, ended: true, outcome: "UNWRITTEN" as const, failure_code: "HELD_COPY_PAGE_REVIEWED", reopenable: true };
  const portsAnswering = (order: string[], doors: Readonly<{ reviewed?: boolean; pageFails?: boolean }> | null) => ({
    pool: {} as never,
    copies: { readOwnPage: async () => ({ page_state: "OPEN", copy: copyOf({ digs: [{ dig_run_id: RUN_ID, dig_order: 1, parent_kind: "PUBLIC", parent_run_id: PUBLIC_ROOT,
        parent_update_id: null, parent_public_ref: null, position_ref: "pos-a", dig_level: 1, holds_private_text: false, copy_version: 1, joined_at: MADE_AT, finished: true }] }),
        ends: [reviewedEnd], strays: [], reserved: false, delete_target: RUN_ID }),
      reopenDig: async () => { order.push("reopenDig"); return "REOPENED"; },
      recordMaterial: async () => { order.push("recordMaterial"); return "RECORDED"; },
      ...(doors === null ? {} : {
        readOwnNewestMaterial: async () => { order.push("readOwnNewestMaterial"); return { material_id: RUN_ID, fresh: false, content: {} as never, reviewed: doors.reviewed === true }; },
        confirmMaterial: async () => { order.push("confirmMaterial"); return "CONFIRMED"; },
        recordFreshMaterial: async () => { order.push("recordFreshMaterial"); return "RECORDED"; } }) },
    readPublicPageForDig: async () => { order.push("readPublicPageForDig"); if (doors?.pageFails === true) throw new Error("page unread"); return { debate: pageWith(), endGameBase: null }; }
  }) as unknown as PrivateCopyPorts;
  const retry = (ports: PrivateCopyPorts) => privateCopyRetry(ports, { ownerRef: OWNER, publicationRef: PUBLIC_REF, runId: RUN_ID, now: new Date() });

  it("asks the database first: with no review since the dig's newest material, no page is read and the dig is re-opened", async () => {
    const order: string[] = [];
    expect(await retry(portsAnswering(order, { reviewed: false }))).toEqual({ state: "REOPENED" });
    expect(order).toEqual(["readOwnNewestMaterial", "reopenDig"]);
  });

  it("after a review, the page is read before the re-open; when it cannot be read or sealed, nothing is re-opened and the answer is UNAVAILABLE", async () => {
    const order: string[] = [];
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await retry(portsAnswering(order, { reviewed: true, pageFails: true }))).toBe("UNAVAILABLE");
    expect(order).toEqual(["readOwnNewestMaterial", "readPublicPageForDig"]);
    // A page read but material that cannot be opened (no key here) is the same: nothing re-opened, no retry used.
    const sealing: string[] = [];
    expect(await retry(portsAnswering(sealing, { reviewed: true }))).toBe("UNAVAILABLE");
    expect(sealing).not.toContain("reopenDig");
    // The caller's own log is told, where it hands one over: a code, never a text.
    const lines: string[] = [];
    expect(await privateCopyRetry(portsAnswering([], { reviewed: true, pageFails: true }), { ownerRef: OWNER, publicationRef: PUBLIC_REF, runId: RUN_ID, now: new Date(),
      log: (line) => { lines.push(line); } })).toBe("UNAVAILABLE");
    expect(lines.map((line) => JSON.parse(line) as unknown)).toEqual([{ kind: "DEBATEAI_PRIVATE_COPY_DIG", code: "PRIVATE_COPY_MATERIAL_FAILED" }]);
  });

  it("a dig on an open point after a review (Task 31d): words the page still shows are the words already paid for; words the team took out are in nothing its AIs read again", async () => {
    const text = "The yolk count is still argued.";
    const place = publicOpenPointPlaceOf(text);
    const retried = async (first: Readonly<{ card?: unknown; open_point?: unknown }>, now: PublicDebate, positionRef: string) => {
      const [order, fresh] = [[] as string[], [] as unknown[]];
      const base = portsAnswering(order, { reviewed: true });
      const dig = { dig_run_id: RUN_ID, dig_order: 1, parent_kind: "PUBLIC", parent_run_id: PUBLIC_ROOT, parent_update_id: null, parent_public_ref: null, position_ref: positionRef, dig_level: 1,
        holds_private_text: false, copy_version: 1, joined_at: MADE_AT, finished: true };
      const content = { sealed: { runId: RUN_ID, carrier: HELD_COPY_MATERIAL_CARRIER, id: RUN_ID, content: { ...publicMaterialOf(withGame(), { now: new Date(MADE_AT) }), ...first } } };
      const answer = await retry({ ...base, readPublicPageForDig: async () => ({ debate: now, endGameBase: null }),
        copies: { ...base.copies, readOwnPage: async () => ({ page_state: "OPEN", copy: copyOf({ digs: [dig] as never }), ends: [reviewedEnd], strays: [], reserved: false, delete_target: RUN_ID }),
          readOwnNewestMaterial: async () => ({ material_id: RUN_ID, fresh: false, content, reviewed: true, text_revision: 3 }),
          recordFreshMaterial: async (_owner: string, _id: string, _run: string, sealed: unknown) => { order.push("recordFreshMaterial"); fresh.push((sealed as { envelope: { sealed: { content: unknown } } }).envelope.sealed.content); return "RECORDED"; } } } as unknown as PrivateCopyPorts);
      expect(answer).toEqual({ state: "REOPENED" });
      return { order, fresh };
    };
    const [ofNoPath, ofPath] = [{ card: { place, text } }, { open_point: { text, path_id: "pos-a" } }];
    for (const [first, ref] of [[ofNoPath, `added:${place}`], [ofPath, "pos-a"]] as const) {
      expect(await retried(first, withGame(), ref)).toEqual({ order: ["confirmMaterial", "reopenDig"], fresh: [] });
      const after = await retried(first, pageWith(), ref);
      expect(after.order).toEqual(["recordFreshMaterial", "reopenDig"]);
      expect(after.fresh).toHaveLength(1);
      expect(JSON.stringify(after.fresh)).not.toContain(text);
    }
  });

  it("with no door for material after a review, only material never kept is kept, as before", async () => {
    const order: string[] = [];
    expect(await retry(portsAnswering(order, null))).toEqual({ state: "REOPENED" });
    expect(order).toEqual(["reopenDig"]);
  });
});

describe("the copy's Delete while its public debate is hidden for a review (0265)", () => {
  const input = { ownerRef: OWNER, userId: "4a3f6c2e-8b1d-4e7a-9c5f-2d8e6b4a1c3f", sessionId: "5b4e7d3f-9c2e-4f8b-8d6a-3e9f7c5b2d4a", publicationRef: PUBLIC_REF,
    grantToken: "g".repeat(43), source: { ip: "192.0.2.1", userAgent: "test", requestId: "request-1" } };
  const portsWith = (pageState: "OPEN" | "UNDER_REVIEW" | "TAKEN_DOWN", erased: string, asked: string[]) => ({
    copies: { readOwnPage: async () => ({ page_state: pageState, copy: copyOf({ state: pageState }), ends: [], strays: [], reserved: false, delete_target: RUN_ID }) },
    erase: async () => { asked.push("erase"); return erased; }
  }) as unknown as PrivateCopyPorts;

  it("answers WAIT_REVIEW before the confirmation is looked at, and passes the database's own refusal on as the same answer", async () => {
    const asked: string[] = [];
    expect(await privateCopyDelete(portsWith("UNDER_REVIEW", "PREPARED", asked), input)).toEqual({ state: "WAIT_REVIEW", dig_count: 0 });
    expect(asked).toEqual([]);
    expect(await privateCopyDelete(portsWith("OPEN", "UNDER_REVIEW", asked), input)).toEqual({ state: "WAIT_REVIEW", dig_count: 0 });
    expect(asked).toEqual(["erase"]);
    // A page closed for good is no longer under review: its copy may be deleted.
    expect(await privateCopyDelete(portsWith("TAKEN_DOWN", "CLEANED", asked), input)).toEqual({ state: "DELETED", dig_count: 0 });
  });
});

describe("the owner's read of a page taken down", () => {
  it("still answers the copy's state, its digs' states and the Delete's target, and no text of it", async () => {
    const ports = { copies: { readOwnPage: async () => ({ page_state: "TAKEN_DOWN", copy: copyOf({ state: "TAKEN_DOWN" }),
      ends: [{ run_id: RUN_ID, round: 0, ended: true, outcome: "UNWRITTEN", failure_code: "HELD_COPY_DIG_GAVE_UP", reopenable: true }], strays: [],
      reserved: false, delete_target: RUN_ID }) } } as unknown as PrivateCopyPorts;
    expect(await privateCopyPageOf(ports, OWNER, PUBLIC_REF)).toEqual({ page_state: "TAKEN_DOWN", copy: null,
      digs: [{ run_ref: RUN_ID, state: "NOT_WRITTEN", code: "HELD_COPY_DIG_GAVE_UP", can_retry: false }], strays: [], waiting: false, delete_target: RUN_ID });
  });
});

describe("the owner's read says where each dig sits on the open copy, by ids and places only", () => {
  const LINE_ROW = "99999999-9999-4999-8999-999999999999";
  const UNDER_RUN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const WAITING_RUN = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const ROW_PUBLIC_REF = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const digRow = (runId: string, extra: Record<string, unknown>) => ({ dig_run_id: runId, dig_order: 1, parent_kind: "PUBLIC", parent_run_id: PUBLIC_ROOT,
    parent_update_id: null, parent_public_ref: null, position_ref: "pos-a", dig_level: 1, holds_private_text: false, copy_version: 1, joined_at: MADE_AT,
    finished: true, ...extra }) as unknown as Copy["digs"][number];
  const lineRow = (runId: string, updateId: string, state: string) => ({ update_id: updateId, run_id: runId, parent_run_id: PUBLIC_ROOT, position_ref: "pos-a",
    kind: "DIG", climb_step: 0, attempt: 1, cause_kind: "DIG_SETTLED", cause_id: null, copy_version: 1, taken_at: MADE_AT, state, changed: true,
    based_on_kind: "PAGE", based_on_id: null, fate_before: null, fate_after: null, failure_code: null, writer_lineage: null, checker_lineage: null,
    rounds: 1, artifact_refs: [], recorded_at: MADE_AT, content: null }) as unknown as Copy["line"][number];
  const end = (runId: string, ended: boolean) => ({ run_id: runId, round: 0, ended, outcome: ended ? "WRITTEN" : null, failure_code: null, reopenable: false });
  const portsOf = (state: "OPEN" | "UNDER_REVIEW") => ({ copies: { readOwnPage: async () => ({ page_state: state,
    copy: copyOf({ state, digs: [digRow(RUN_ID, { parent_update_id: PAGE_ROW, parent_public_ref: ROW_PUBLIC_REF }), digRow(UNDER_RUN, { dig_order: 2, parent_kind: "HELD", parent_run_id: RUN_ID,
      position_ref: "x1", dig_level: 2 }), digRow(WAITING_RUN, { dig_order: 3, parent_kind: "HELD", parent_run_id: UNDER_RUN, position_ref: "y1", dig_level: 3 })],
    line: state === "OPEN" ? [lineRow(RUN_ID, LINE_ROW, "READY"), lineRow(UNDER_RUN, LATER_ROW, "WRITING")] : [] }),
    ends: [end(RUN_ID, true), end(UNDER_RUN, false), end(WAITING_RUN, false)], strays: [], reserved: false, delete_target: RUN_ID }) } }) as unknown as PrivateCopyPorts;

  it("a public dig's row is named by its public reference, never by its internal id; a private parent names its written rewrite", async () => {
    // The row's internal id and its public reference are two different ids in the copy's own rows: only the public one is sent.
    expect(ROW_PUBLIC_REF).not.toBe(PAGE_ROW);
    const page = await privateCopyPageOf(portsOf("OPEN"), OWNER, PUBLIC_REF);
    expect(JSON.stringify(page)).not.toContain(PAGE_ROW);
    expect(page!.digs).toEqual([
      { run_ref: RUN_ID, state: "WRITTEN", can_retry: false, position_ref: "pos-a", under_ref: ROW_PUBLIC_REF, dig_ref: LINE_ROW },
      { run_ref: UNDER_RUN, state: "RUNNING", can_retry: false, position_ref: "x1", under_ref: LINE_ROW },
      { run_ref: WAITING_RUN, state: "RUNNING", can_retry: false, position_ref: "y1" }
    ]);
  });

  it("a public dig's row whose public reference is not known: no dig above it is named, and the internal id is not sent", async () => {
    const ports = { copies: { readOwnPage: async () => ({ page_state: "OPEN", copy: copyOf({ digs: [digRow(RUN_ID, { parent_update_id: PAGE_ROW })], line: [] }),
      ends: [end(RUN_ID, false)], strays: [], reserved: false, delete_target: RUN_ID }) } } as unknown as PrivateCopyPorts;
    const page = await privateCopyPageOf(ports, OWNER, PUBLIC_REF);
    expect(page!.digs).toEqual([{ run_ref: RUN_ID, state: "RUNNING", can_retry: false, position_ref: "pos-a" }]);
    expect(JSON.stringify(page)).not.toContain(PAGE_ROW);
  });

  it("a dig on the debate's own path names no dig above it (null)", async () => {
    const ports = { copies: { readOwnPage: async () => ({ page_state: "OPEN", copy: copyOf({ digs: [digRow(RUN_ID, {})], line: [] }),
      ends: [end(RUN_ID, false)], strays: [], reserved: false, delete_target: RUN_ID }) } } as unknown as PrivateCopyPorts;
    expect((await privateCopyPageOf(ports, OWNER, PUBLIC_REF))!.digs).toEqual([{ run_ref: RUN_ID, state: "RUNNING", can_retry: false, position_ref: "pos-a", under_ref: null }]);
  });

  it("a copy closed for a review says no places", async () => {
    const page = await privateCopyPageOf(portsOf("UNDER_REVIEW"), OWNER, PUBLIC_REF);
    for (const dig of page!.digs) expect(Object.keys(dig).sort()).toEqual(["can_retry", "run_ref", "state"]);
  });
});
