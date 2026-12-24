import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { buildApi, type AskApplication } from "@debateai/api";
import { PublicDebateSchema, endGamePlainTexts, publicAdvicePieceOf, publicBranchesOf } from "@debateai/contract";
import { mergedPublicDebate, storedPublicCopyOf } from "../../apps/api/src/public-tree.js";
import { StaffAccessService, staffTokenHash } from "../../apps/api/src/staff/access.js";
import { canonicalPublicReviewBinding, groundFieldsOf } from "../../apps/api/src/staff/public-review.js";
import { canonicalPublicFlagBinding } from "../../apps/api/src/public-flag.js";
import { StaffAlertError } from "../../apps/api/src/staff/alerts.js";
import { seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";
import { branchFixture, branchesFixture } from "../support/branchesFixture.js";
import { publicEndGame } from "../support/public-end-game-fixture.js";
import { testHttpIdentity, testSessionApplication, testSessionHeaders, TEST_APP_ORIGIN } from "../support/httpSession.js";

/**
 * Decision 33 over HTTP: the routes with the real access service and fake data ports (the database's own refusals, and the real read of a hidden page:
 * public-tree-flow.test.ts).
 */
const account = testHttpIdentity("public-review-http");
const token = randomBytes(32).toString("base64url"), csrf = randomBytes(32).toString("base64url");
const application = {
  withContentLease: async (_id: string, use: () => unknown) => use(), submit: async () => ({ run_ref: "run:test", status: "QUEUED" }),
  readAnswer: async () => null, readRunAnswer: async () => null, readRun: async () => null,
  readAnswerIndex: async (_s: unknown, limit: number, offset: number) => ({ items: [], open_runs: [], limit, offset, total: 0 }),
  readInspection: async () => null, readLedgerDigest: async () => null, readNode: async () => null,
  recordInvestigation: async () => null, unlinkMemoryLink: async () => ({ memory_link_id: "memory:test", state: "UNLINKED" }),
  readDeployment: async () => ({ register: { register_version: 1, rows: [] }, scorecards: [], model_ledger: [], fleet: { state: "UNAVAILABLE", reason: "NO_TYPED_FLEET_SOURCE" } }),
  events: async function* () {}
} as unknown as AskApplication;
const headers = (mutation = false) => {
  const base = testSessionHeaders(account, mutation);
  return { ...base, cookie: `${base.cookie}; __Host-debateai-staff=${token}${mutation ? `; __Host-debateai-staff-csrf=${csrf}` : ""}`, ...(mutation ? { "x-staff-csrf-token": csrf } : {}) };
};
const REF = "11111111-1111-4111-8111-111111111111";
const RUN = "22222222-2222-4222-8222-222222222222";
const UPDATE = "33333333-3333-4333-8333-333333333333";
const envelope = (value: unknown) => ({ opened: value }) as never;
const SNAPSHOT = { question: "A made-up question?", public_ref: REF };
const material = { snapshot: { run_id: RUN, created_at: "2026-10-20T08:00:00.000Z", content: envelope(SNAPSHOT), latest_state: "PUBLISHED" }, hidden: false, revision: 3, digs: [],
  updates: [{ update_id: UPDATE, update_seq: 1, dig_run_id: RUN, kind: "PATH", position_ref: "p", recorded_at: "2026-10-21T08:00:00.000Z", content: envelope({ line: "A line.", fate: "HELD_UP" }), off: false, own_dig_removed: false }],
  reports: [], corrections: [], log: [] };
const STATE = { expectedRevision: 3, hidden: false };
let close: (() => Promise<unknown>) | undefined;
afterEach(async () => { await close?.(); close = undefined; });
function server(options: Readonly<{ allowed?: boolean; proof?: boolean; locked?: boolean; designation?: "OWNER" | "DELEGATED"; databaseSays?: string; page?: typeof material }> = {}) {
  const record = Object.freeze({ context: Object.freeze({ staffId: randomUUID(), userId: account.authenticated.userId, ordinarySessionId: account.authenticated.session.session_id,
    privilegeSessionId: randomUUID(), designation: options.designation ?? "OWNER", securityEpoch: 1, accountSecurityEpoch: 1, grantRevision: 1, capabilities: Object.freeze(["TEAM_READ"]) }),
    csrfTokenHash: staffTokenHash(csrf)!, expiresAt: new Date(Date.now() + 600_000) });
  const asked: string[] = [], bindings: unknown[] = [], calls: Record<string, unknown>[] = [], intents: Record<string, unknown>[] = [];
  const sessions = testSessionApplication([account]);
  const access = new StaffAccessService({
    readAuthentication: async () => record, readCurrentContext: async () => record,
    authorize: async (input: { capability: string }) => { asked.push(input.capability); return options.allowed !== false; },
    readActionProof: async (input: { binding: unknown }) => { bindings.push(input.binding); return options.proof === false ? null : { proofId: randomUUID(), binding: input.binding }; },
    readInvitationContext: async () => null, readOwnerPossessionContext: async () => null
  } as never, sessions);
  const write = (name: string) => async (input: Record<string, unknown>) => {
    calls.push({ name, ...input });
    if (options.databaseSays !== undefined) throw new Error(options.databaseSays);
    return { operationId: input.operationId, outcome: "COMPLETED", recordedAt: new Date("2026-11-02T00:00:00Z") };
  };
  const flags = { readQueue: async () => [{ flag_id: UPDATE, publication_ref: REF, run_id: RUN, reporter: "Quiet Heron", state: "QUEUED", verdict: null, reason: null, created_at: "2026-10-21T08:00:00.000Z", judged_at: null, dismissed_at: null, content: envelope({ where: "A place.", claim: "A claim." }), debate_hidden: false, outcome: null }],
    close: write("close") };
  const repository = { readCommand: async () => STATE, read: async () => options.page ?? material, list: async () => ({ hidden: [], log: [] }), act: write("act") };
  const cipher = { decrypt: (value: { opened: unknown }) => value.opened, encrypt: (value: unknown) => ({ sealed: value }) };
  const built = buildApi({ application, sessions, allowedOrigin: TEST_APP_ORIGIN, staffPolicyVersion: 2, staffAccess: access, staff: {
    access, sessions, repository: {} as never, webauthn: {
      beginAction: async (_c: unknown, binding: unknown) => { bindings.push(binding); return { challenge_handle: randomBytes(32).toString("base64url"), options: { challenge: randomBytes(32).toString("base64url"), rpId: "example.test", timeout: 300000, userVerification: "required", allowCredentials: [] } }; }
    } as never,
    intents: { mutation: async (input: Record<string, unknown>) => { intents.push(input); return { schema: "staff-alert-v1", event: input.event, operationId: input.operationId, envelope: {} }; } } as never,
    readiness: { readIndependentAlertReadiness: async () => options.locked === true ? "UNAVAILABLE" : "READY" },
    publicFlags: { repository: flags as never, withKey: async (_ref: string, _run: string, use: (c: never) => unknown) => use({ decrypt: (value: { opened: unknown }) => value.opened } as never) },
    publicReview: { repository: repository as never, withKey: async (_ref: string, _run: string, use: (c: never) => unknown) => use(cipher as never) }
  } as never });
  close = () => built.close();
  return { built, asked, bindings, calls, intents };
}
const handle = () => randomBytes(32).toString("base64url");
const proved = (change: Record<string, unknown> = {}) => ({ expected_revision: 3, operation_id: randomUUID(), grounds: [], source: null, flag_id: null, proof_handle: handle(), ...change });
const stepBody = (change: Record<string, unknown>) => proved({ step: "REPUBLISH", piece_kind: null, piece_id: null, pointer: null, text: null, facts: null, law: null, ...change });
/** 0157: what a removal, a hidden report, a correction and DECIDE must carry. */
const GROUNDED = { grounds: ["PERSONAL_DATA"], source: "OWN_INITIATIVE", flag_id: null, facts: "It names a private person and where they live." };
const NO_GROUND = { grounds: [], source: null, flag_id: null };
const post = (built: ReturnType<typeof server>["built"], path: string, payload: unknown) => built.inject({ method: "POST", url: `/v1/admin/public-review/${REF}/${path}`, headers: headers(true), payload: payload as never });

describe("reading", () => {
  it("the two accounts read the whole debate, no-store; anyone else a plain refusal and no data", async () => {
    const yes = server();
    const ok = await yes.built.inject({ method: "GET", url: `/v1/admin/public-review/${REF}`, headers: headers() });
    expect(ok.statusCode).toBe(200);
    expect(ok.headers["cache-control"]).toBe("no-store");
    expect(ok.json()).toMatchObject({ publication_ref: REF, revision: 3, question: SNAPSHOT.question, updates: [{ update_id: UPDATE, state: "ON_THE_PAGE", pieces: [{ pointer: "/line", original: "A line.", corrected: null }] }] });
    expect(JSON.stringify(ok.json().updates[0].pieces)).not.toContain("HELD_UP");
    expect(yes.asked).toContain("TEAM_LIMIT_SET");
    await close?.();
    const no = server({ allowed: false, designation: "DELEGATED" });
    for (const url of ["/v1/admin/public-review", `/v1/admin/public-review/${REF}`]) {
      const refused = await no.built.inject({ method: "GET", url, headers: headers() });
      expect(refused.statusCode).toBe(403);
      expect(refused.body).not.toContain("made-up");
    }
  });
  it("needs a signed-in staff session", async () => {
    const { built } = server();
    const anonymous = await built.inject({ method: "GET", url: `/v1/admin/public-review/${REF}` });
    expect([401, 403]).toContain(anonymous.statusCode);
  });
});

describe("the steps", () => {
  it("a hide: the passkey's binding names the debate, the action and the revision; a delegate and a missing proof are refused before anything", async () => {
    const yes = server();
    const body = proved();
    const ok = await post(yes.built, "hide", body);
    expect(ok.statusCode).toBe(200);
    expect(yes.calls[0]).toMatchObject({ name: "act", step: "HIDE", publicationRef: REF, expectedRevision: 3, operationId: body.operation_id, content: null });
    expect(yes.bindings[0]).toEqual(canonicalPublicReviewBinding({ action: "PUBLIC_REVIEW_HIDE", publication_ref: REF, expected_revision: 3, operation_id: body.operation_id, ...NO_GROUND }, STATE));
    expect(yes.intents[0]).toMatchObject({ event: "PUBLIC_REVIEW_CHANGED" });
    await close?.();
    const no = server({ allowed: false, designation: "DELEGATED" });
    expect((await post(no.built, "hide", proved())).statusCode).toBe(403);
    expect(no.calls).toEqual([]);
    await close?.();
    const noProof = server({ proof: false });
    expect((await post(noProof.built, "hide", proved())).statusCode).toBe(403);
    expect(noProof.calls).toEqual([]);
  });
  it("a page looking at another revision is stale before any ceremony", async () => {
    const yes = server();
    const stale = await post(yes.built, "hide", proved({ expected_revision: 2 }));
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error).toBe("PUBLIC_REVIEW_STALE");
    expect(yes.calls).toEqual([]);
  });
  it("team tools locked: the hide still works, with no alert; every other step waits, and so does its ceremony", async () => {
    const locked = server({ locked: true });
    expect((await post(locked.built, "hide", proved())).statusCode).toBe(200);
    expect(locked.calls[0]).toMatchObject({ step: "HIDE", alertIntent: null });
    expect(locked.intents).toEqual([]);
    const waits = await post(locked.built, "step", stepBody({}));
    expect(waits.statusCode).toBe(503);
    expect(waits.json().error).toBe("STAFF_ALERT_UNAVAILABLE");
    expect(locked.calls).toHaveLength(1);
    const ceremony = await locked.built.inject({ method: "POST", url: "/v1/admin/webauthn/action/options", headers: headers(true), payload: { intent: { action: "PUBLIC_REVIEW_STEP", publication_ref: REF, step: "REPUBLISH", piece_kind: null, piece_id: null, pointer: null, text_sha256: null, expected_revision: 3, operation_id: randomUUID(), ...NO_GROUND, facts_sha256: null, law: null } } });
    expect(ceremony.statusCode).toBe(503);
  });
  it("a correction binds the text's digest, never the words; only a string a person reads can be replaced; a proof for one piece differs from another's", async () => {
    const yes = server();
    const text = "A corrected question?";
    const ok = await post(yes.built, "step", stepBody({ ...GROUNDED, step: "CORRECT", piece_kind: "SNAPSHOT", piece_id: REF, pointer: "/question", text }));
    expect(ok.statusCode, ok.body).toBe(422); // The made-up snapshot is no whole public debate: it would not read after the change, so nothing is recorded.
    expect(yes.calls).toEqual([]);
    const row = await post(yes.built, "step", stepBody({ ...GROUNDED, step: "CORRECT", piece_kind: "UPDATE", piece_id: UPDATE, pointer: "/line", text }));
    expect(row.statusCode).toBe(200);
    const digest = createHash("sha256").update(text).digest("hex");
    expect(yes.calls[0]).toMatchObject({ step: "CORRECT", pieceKind: "UPDATE", pieceId: UPDATE, pointer: "/line", textSha256: digest, content: { sealed: { text } } });
    expect(JSON.stringify(yes.bindings.at(-1))).not.toContain(text);
    for (const pointer of ["/fate", "/nothing"]) {
      const not = await post(yes.built, "step", stepBody({ ...GROUNDED, step: "CORRECT", piece_kind: "UPDATE", piece_id: UPDATE, pointer, text }));
      expect(not.statusCode, pointer).toBe(404);
      expect(not.json().error).toBe("PUBLIC_REVIEW_PIECE_UNKNOWN");
    }
    const unknown = await post(yes.built, "step", stepBody({ ...GROUNDED, step: "CORRECT", piece_kind: "UPDATE", piece_id: randomUUID(), pointer: "/line", text }));
    expect(unknown.statusCode).toBe(404);
    expect(yes.calls).toHaveLength(1);
    const of = (piece: string) => canonicalPublicReviewBinding({ action: "PUBLIC_REVIEW_STEP", publication_ref: REF, step: "PUT_BACK", piece_kind: "UPDATE", piece_id: piece, pointer: null, text_sha256: null, expected_revision: 3, operation_id: RUN, ...NO_GROUND, facts_sha256: null, law: null }, STATE).bodySha256;
    expect(of(UPDATE)).not.toBe(of(RUN));
  });
  it("staff correct a path's summary on a public page, and visitors read the corrected one", async () => {
    const seeded = PublicDebateSchema.parse(seedPublicDebates()[0]);
    const { contributions: _c, main_answer_update: _m, reports: _r, story_short: _s, ...first } = seeded;
    const game = publicEndGame();
    const snapshot = PublicDebateSchema.parse({ ...first, public_ref: REF, answer: { ...first.answer, summary_segments: endGamePlainTexts(game).map((words) => ({ text: words })) },
      branches: publicBranchesOf(branchesFixture([branchFixture(1, { title: "Temperature" }), branchFixture(2)])) });
    const stored = storedPublicCopyOf(snapshot);
    const yes = server({ page: { ...material, snapshot: { ...material.snapshot, content: envelope(stored) }, updates: [] } });
    const [pointer, before, text] = ["/branches/paths/0/outcome/text/summary", snapshot.branches!.paths[0]!.outcome!.text!.summary, "Building takes ten years."];
    const read = await yes.built.inject({ method: "GET", url: `/v1/admin/public-review/${REF}`, headers: headers() });
    expect(read.json().snapshot).toContainEqual({ pointer, original: before, corrected: null });
    const correct = (at: string, words: string) => post(yes.built, "step", stepBody({ ...GROUNDED, step: "CORRECT", piece_kind: "SNAPSHOT", piece_id: REF, pointer: at, text: words }));
    const ok = await correct(pointer, text);
    expect(ok.statusCode, ok.body).toBe(200);
    expect(yes.calls).toEqual([expect.objectContaining({ step: "CORRECT", pieceKind: "SNAPSHOT", pointer, content: { sealed: { text } } })]);
    // What a path's marks and codes say stays out, and a correction too long for a path is refused; nothing more is recorded.
    for (const code of ["state", "trust", "text/fate"]) expect((await correct(`/branches/paths/0/outcome/${code}`, text)).statusCode, code).toBe(404);
    expect((await correct(pointer, "x".repeat(4_001))).statusCode).toBe(422);
    expect(yes.calls).toHaveLength(1);
    // The page as a visitor reads it, with that correction: the corrected words, and its answer as plain text, as after any correction.
    const page = (corrected: boolean) => mergedPublicDebate(snapshot, { updates: [], reports: [], open: (sealed) => sealed,
      pieces: new Map<string, unknown>([["first", { v: 1, end_game: game, settled: {}, notebook: { v: 1, entries: [], rests_on: [], written: null } }], ["advice", publicAdvicePieceOf(false)]]),
      ...(corrected ? { overlay: { changed: true, corrections: [{ piece_kind: "SNAPSHOT" as const, piece_key: REF, pointer, content: { text } as never }] } } : {}) });
    expect(page(false).end_game).toEqual(game);
    const shown = page(true);
    expect(shown.branches!.paths[0]!.outcome!.text).toEqual({ ...snapshot.branches!.paths[0]!.outcome!.text, summary: text });
    expect(shown.branches!.paths[1]).toEqual(snapshot.branches!.paths[1]);
    expect(JSON.stringify(shown.branches!.paths[0])).not.toContain(before);
    expect(shown).not.toHaveProperty("end_game");
  });
  it("gap 1 (DSA Art 17(3)): a removal names its ground, its source and its facts, or nothing is asked of the passkey; the facts are sealed and only their digest is bound", async () => {
    const yes = server();
    const bare = await post(yes.built, "step", stepBody({ step: "REMOVE_DIG", piece_kind: "DIG", piece_id: RUN }));
    expect(bare.statusCode).toBe(422);
    expect(bare.json().error).toBe("PUBLIC_REVIEW_GROUND_INVALID");
    for (const missing of [{ grounds: [] }, { source: null }, { facts: null }, { source: "REPORT_BUTTON" }, { flag_id: UPDATE }]) {
      expect((await post(yes.built, "step", stepBody({ ...GROUNDED, ...missing, step: "REMOVE_DIG", piece_kind: "DIG", piece_id: RUN }))).statusCode, JSON.stringify(missing)).toBe(422);
    }
    expect((await post(yes.built, "step", stepBody({ ...GROUNDED, step: "PUT_BACK", piece_kind: "UPDATE", piece_id: UPDATE }))).statusCode).toBe(422);
    expect(yes.bindings).toEqual([]);
    expect(yes.calls).toEqual([]);
    const ok = await post(yes.built, "step", stepBody({ ...GROUNDED, grounds: ["UNLAWFUL", "PERSONAL_DATA"], step: "REMOVE_DIG", piece_kind: "DIG", piece_id: RUN }));
    expect(ok.statusCode, ok.body).toBe(200);
    const digest = createHash("sha256").update(GROUNDED.facts).digest("hex");
    expect(yes.calls[0]).toMatchObject({ step: "REMOVE_DIG", ground: { grounds: "PERSONAL_DATA,UNLAWFUL", source: "OWN_INITIATIVE", flag_id: "", facts_sha256: digest }, facts: { sealed: { facts: GROUNDED.facts } } });
    expect(JSON.stringify(yes.bindings)).not.toContain(GROUNDED.facts);
    const other = canonicalPublicReviewBinding({ action: "PUBLIC_REVIEW_STEP", publication_ref: REF, step: "REMOVE_DIG", piece_kind: "DIG", piece_id: RUN, pointer: null, text_sha256: null, expected_revision: 3, operation_id: RUN,
      grounds: ["HATE_SPEECH"], source: "OWN_INITIATIVE", flag_id: null, facts_sha256: digest, law: null }, STATE).bodySha256;
    const same = canonicalPublicReviewBinding({ action: "PUBLIC_REVIEW_STEP", publication_ref: REF, step: "REMOVE_DIG", piece_kind: "DIG", piece_id: RUN, pointer: null, text_sha256: null, expected_revision: 3, operation_id: RUN,
      grounds: ["PERSONAL_DATA"], source: "OWN_INITIATIVE", flag_id: null, facts_sha256: digest, law: null }, STATE).bodySha256;
    expect(other).not.toBe(same);
  });
  it("0172, M7: a step on ILLEGAL names the law or nothing is asked of the passkey; the law is bound into the proof and passed to the database; a hide never waits for it", async () => {
    const yes = server();
    const LAW = "Legea nr. 8/1996, art. 139";
    const missing = await post(yes.built, "step", stepBody({ ...GROUNDED, grounds: ["ILLEGAL"], law: null, step: "REMOVE_DIG", piece_kind: "DIG", piece_id: RUN }));
    expect(missing.statusCode).toBe(422);
    expect(missing.json().error).toBe("MODERATION_GROUND_LAW_MISSING");
    for (const law of ["ab", "x".repeat(201)]) {
      const bad = await post(yes.built, "step", stepBody({ ...GROUNDED, grounds: ["ILLEGAL"], law, step: "REMOVE_DIG", piece_kind: "DIG", piece_id: RUN }));
      expect(bad.statusCode, law).toBe(422);
    }
    // A re-publish carries no law.
    expect((await post(yes.built, "step", stepBody({ law: LAW }))).statusCode).toBe(422);
    expect(yes.bindings).toEqual([]);
    expect(yes.calls).toEqual([]);
    const ok = await post(yes.built, "step", stepBody({ ...GROUNDED, grounds: ["ILLEGAL"], law: LAW, step: "REMOVE_DIG", piece_kind: "DIG", piece_id: RUN }));
    expect(ok.statusCode, ok.body).toBe(200);
    expect(yes.calls[0]).toMatchObject({ step: "REMOVE_DIG", ground: { grounds: "ILLEGAL", law: LAW } });
    const intent = { action: "PUBLIC_REVIEW_STEP" as const, publication_ref: REF, step: "REMOVE_DIG" as const, piece_kind: "DIG" as const, piece_id: RUN, pointer: null, text_sha256: null, expected_revision: 3,
      operation_id: RUN, grounds: ["ILLEGAL" as const], source: "OWN_INITIATIVE" as const, flag_id: null, facts_sha256: "a".repeat(64), law: LAW };
    expect(Object.keys(groundFieldsOf(intent))).toEqual(["grounds", "source", "flag_id", "facts_sha256", "law"]);
    expect(groundFieldsOf({ ...intent, law: null }).law).toBe("");
    expect(canonicalPublicReviewBinding(intent, STATE).bodySha256).not.toBe(canonicalPublicReviewBinding({ ...intent, law: "Legea nr. 8/1996, art. 140" }, STATE).bodySha256);
    // The database's own refusal passes through plainly.
    await close?.();
    const refused = server({ databaseSays: "MODERATION_GROUND_LAW_MISSING" });
    const said = await post(refused.built, "step", stepBody({ ...GROUNDED, grounds: ["ILLEGAL"], law: LAW, step: "REMOVE_DIG", piece_kind: "DIG", piece_id: RUN }));
    expect(said.statusCode).toBe(422);
    expect(said.json().error).toBe("MODERATION_GROUND_LAW_MISSING");
    // A hide on a suspected ILLEGAL carries no law and waits for none.
    await close?.();
    const locked = server({ locked: true });
    const hide = await post(locked.built, "hide", proved({ grounds: ["ILLEGAL"], source: "EMAIL_NOTICE" }));
    expect(hide.statusCode).toBe(200);
    expect(locked.calls[0]).toMatchObject({ step: "HIDE", ground: { grounds: "ILLEGAL", law: "" } });
  });
  it("gap 1: a hide may name a suspected ground and the report it came from, and never waits for them; DECIDE records the final ground of a debate kept hidden", async () => {
    const locked = server({ locked: true });
    const hide = await post(locked.built, "hide", proved({ grounds: ["PERSONAL_DATA"], source: "REPORT_BUTTON", flag_id: UPDATE }));
    expect(hide.statusCode).toBe(200);
    expect(locked.calls[0]).toMatchObject({ step: "HIDE", alertIntent: null, ground: { grounds: "PERSONAL_DATA", source: "REPORT_BUTTON", flag_id: UPDATE, facts_sha256: "" }, facts: null });
    await close?.();
    const yes = server();
    const decide = await post(yes.built, "step", stepBody({ ...GROUNDED, step: "DECIDE" }));
    expect(decide.statusCode, decide.body).toBe(200);
    expect(yes.calls[0]).toMatchObject({ step: "DECIDE", pieceKind: null, pieceId: null, ground: { grounds: "PERSONAL_DATA", source: "OWN_INITIATIVE" } });
    expect((await post(yes.built, "step", stepBody({ ...GROUNDED, step: "DECIDE", piece_kind: "DIG", piece_id: RUN }))).statusCode).toBe(422);
  });
  it("a body that does not fit its step is refused; the database's own words pass through plainly", async () => {
    const yes = server();
    expect((await post(yes.built, "step", stepBody({ ...GROUNDED, step: "CORRECT", piece_kind: "UPDATE", piece_id: UPDATE, pointer: "/line", text: null }))).statusCode).toBe(422);
    expect((await post(yes.built, "step", stepBody({ ...GROUNDED, step: "REMOVE_DIG", piece_kind: "DIG", piece_id: RUN, text: "words" }))).statusCode).toBe(422);
    expect((await post(yes.built, "step", stepBody({ ...GROUNDED, step: "REMOVE_DIG", piece_kind: null, piece_id: null }))).statusCode).toBe(422);
    await close?.();
    for (const [code, status] of [["PUBLIC_REVIEW_NOT_HIDDEN", 409], ["PUBLIC_REVIEW_ALREADY_HIDDEN", 409], ["PUBLIC_REVIEW_PIECE_UNKNOWN", 404], ["PUBLIC_REVIEW_NOT_PUBLIC", 404]] as const) {
      const says = server({ databaseSays: code });
      const answer = await post(says.built, "step", stepBody({ ...GROUNDED, step: "REMOVE_DIG", piece_kind: "DIG", piece_id: RUN }));
      expect(answer.statusCode, code).toBe(status);
      expect(answer.json().error).toBe(code);
      await close?.();
    }
    close = undefined;
  });
});

describe("the Report button's queue (decision 35)", () => {
  it("the two read it, no-store; anyone else a plain refusal and no name", async () => {
    const yes = server();
    const ok = await yes.built.inject({ method: "GET", url: "/v1/admin/public-reports", headers: headers() });
    expect(ok.statusCode).toBe(200);
    expect(ok.headers["cache-control"]).toBe("no-store");
    expect(ok.json().reports[0]).toMatchObject({ reporter: "Quiet Heron", where: "A place.", claim: "A claim." });
    await close?.();
    const no = server({ allowed: false, designation: "DELEGATED" });
    const refused = await no.built.inject({ method: "GET", url: "/v1/admin/public-reports", headers: headers() });
    expect(refused.statusCode).toBe(403);
    expect(refused.body).not.toContain("Quiet Heron");
  });
  it("a close (0157, D4) needs the passkey bound to that report and its outcome; a delegate is refused; locked tools make it wait", async () => {
    const dismiss = (built: ReturnType<typeof server>["built"], body: Record<string, unknown> = { outcome: "ACTED" }) => built.inject({ method: "POST", url: `/v1/admin/public-reports/${UPDATE}/dismiss`, headers: headers(true), payload: { operation_id: randomUUID(), proof_handle: handle(), ...body } });
    const yes = server();
    expect((await dismiss(yes.built)).statusCode).toBe(200);
    expect(yes.calls[0]).toMatchObject({ name: "close", flagId: UPDATE, outcome: "ACTED" });
    expect(yes.bindings[0]).toMatchObject({ action: "PUBLIC_REPORT_DISMISS", targetId: UPDATE });
    // The outcome is in the body the passkey signs: the same report closed the other way is another body.
    const other = (outcome: "ACTED" | "NO_BREACH") => canonicalPublicFlagBinding({ action: "PUBLIC_REPORT_DISMISS", flag_id: UPDATE, outcome, operation_id: UPDATE }).bodySha256;
    expect(other("ACTED")).not.toBe(other("NO_BREACH"));
    // A close with no outcome, or another word, is not a close.
    expect((await dismiss(yes.built, {})).statusCode).toBe(422);
    expect((await dismiss(yes.built, { outcome: "DISMISSED" })).statusCode).toBe(422);
    expect(yes.calls).toHaveLength(1);
    await close?.();
    const no = server({ allowed: false, designation: "DELEGATED" });
    expect((await dismiss(no.built)).statusCode).toBe(403);
    expect(no.calls).toEqual([]);
    await close?.();
    const noProof = server({ proof: false });
    expect((await dismiss(noProof.built)).statusCode).toBe(403);
    await close?.();
    const locked = server({ locked: true });
    expect((await dismiss(locked.built)).statusCode).toBe(503);
    expect(locked.calls).toEqual([]);
  });
});
