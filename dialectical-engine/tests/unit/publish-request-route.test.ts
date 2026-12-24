/**
 * Make public at the door (apps/api/src/index.ts, publish-request.ts): the press is kept and answered at once, asks no AI, and says by name
 * what stands in its way, to the debate's owner alone. The store is a fake; the real one is in tests/integration/publish-requests-0296.test.ts.
 */
import { describe, expect, it } from "vitest";
import { buildApi, CSRF_COOKIE_NAME, SESSION_COOKIE_NAME, type AskApplication } from "@debateai/api";
import { AnswerIndexSchema, PublishRequestStateSchema, RunVisibilitySchema, type PublishRequestState, type PublishWait } from "@debateai/contract";
import type { PublishRequestPress } from "@debateai/db";
import { ADMISSION_POLICY_DEPLOYMENT_REGISTER_ROW, admissionPolicyFromValue } from "@debateai/register";
import { AdmissionLimiter } from "../../apps/api/src/admission.js";
import type { CleanedVersions } from "../../apps/api/src/cleaned-version/own.js";
import type { DebateDeletionApplication } from "../../apps/api/src/debate-deletion.js";
import type { PublicationApplication } from "../../apps/api/src/publications.js";
import type { PublishRequests } from "../../apps/api/src/publish-request.js";
import type { PublishWaits } from "../../apps/api/src/publish-wait.js";
import type { SessionApplication } from "../../apps/api/src/sessions.js";
import { buildFairShapedAnswer } from "../support/v2uiFixtures.js";

const ORIGIN = "https://app.debateai.test";
const [SESSION_TOKEN, CSRF_TOKEN, GRANT] = ["s".repeat(43), "c".repeat(43), "g".repeat(43)];
const RUN_ID = "11111111-1111-4111-8111-111111111111";
const PROPOSAL = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PUBLIC_REF = "77777777-7777-4777-8777-777777777777";
const authenticated = Object.freeze({
  session: Object.freeze({ asker_id: "owner:44444444-4444-4444-8444-444444444444", session_id: "55555555-5555-4555-8555-555555555555", caller_scope: "ASKER" as const,
    ownership_provenance: "server_session" as const, provisional_identity_model: false as const }),
  userId: "66666666-6666-4666-8666-666666666666", ownerRef: "44444444-4444-4444-8444-444444444444", tokenHash: "sha256:session", csrfTokenHash: "sha256:csrf", authKind: "cookie" as const
});
const headers = { cookie: `${SESSION_COOKIE_NAME}=${SESSION_TOKEN}; ${CSRF_COOKIE_NAME}=${CSRF_TOKEN}`, origin: ORIGIN, "x-csrf-token": CSRF_TOKEN };
const KEPT = { state: "WAITING_FOR_CHECKS" };

function site(input: Readonly<{
  /** The owner's own visibility read; null: not theirs. */
  visibility?: Record<string, unknown> | null; granted?: boolean; copy?: null | "UNREAD"; press?: PublishRequestPress; answer?: null; state?: PublishRequestState; wait?: PublishWait | null;
  admission?: AdmissionLimiter;
  /** The cleaned versions of this site: what a press is bound to (null: the version no longer stands), whether one waits for its owner, and an Error: they cannot be read. */
  versions?: Readonly<{ bound?: string | null; waits?: boolean | Error; shown?: Awaited<ReturnType<CleanedVersions["read"]>>; said?: "SAID" | "OUT_OF_DATE"; openIsFor?: string }>;
  /** Its person's Delete is found from the look after this many: 1, once the press is in; 2, once the answer is read too. */
  deletedAfter?: 1 | 2;
  /** What the owner's list is told of this debate by this release's store and by the one before. */
  marks?: readonly ["WAITING" | "NOT_PUBLISHED" | null, "WAITING" | "NOT_PUBLISHED" | null];
}> = {}) {
  const listed = (mark: "WAITING" | "NOT_PUBLISHED" | null | undefined) => async () => new Map(mark ? [[RUN_ID, mark]] : []);
  const did: string[] = [], bound: string[] = [], named: unknown[] = [];
  const cleanedVersions = input.versions === undefined ? undefined : {
    read: async () => input.versions!.shown ?? { state: "NONE" }, tookDetailsOut: async () => false, mayGoOnPage: async () => false,
    answer: async (_asker: unknown, press: { answer: string }) => { did.push(press.answer); return { state: input.versions!.said ?? "SAID" }; },
    pressedDigest: async (_asker: unknown, version: unknown, own: string) => { named.push(version); return input.versions!.bound === undefined ? own : input.versions!.bound; },
    openPressIsFor: async (_asker: unknown, version: string) => version === input.versions!.openIsFor,
    waiting: async (_owner: string, runIds: readonly string[]) => { if (input.versions!.waits instanceof Error) throw input.versions!.waits; return new Set(input.versions!.waits === true ? runIds : []); }
  } as CleanedVersions;
  const publications = {
    readOwnedVisibility: async () => input.visibility === undefined ? { state: "PRIVATE", public_ref: null, may_publish: true } : input.visibility,
    preflightGrant: async () => input.granted ?? true, isDig: async () => false,
    auditPreflightDenial: async () => { did.push("audited"); return true; },
    publicCopyOf: async () => { if (input.copy === "UNREAD") throw new Error("PUBLICATION_COPY_UNREAD"); return input.copy === null ? null : { digest: "d".repeat(64), pseudonym: "Quiet Otter" }; },
    publish: async () => { throw new Error("the press ran its checks inside its own request"); }
  } as unknown as PublicationApplication;
  const publishRequests: PublishRequests = {
    open: async ({ copy, grantToken }) => { did.push(`opened ${copy.pseudonym} ${grantToken === GRANT}`); bound.push(copy.digest); return input.press ?? "ASKED"; },
    readOwn: async () => input.state ?? { state: "NONE" }, markSeen: async () => { did.push("seen"); },
    readOwnList: listed(input.marks?.[0]), cancel: async () => { did.push("cancelled"); return input.state === undefined ? "NOT_OPEN" : "STOPPED"; }
  };
  const publishWaits = { readOwn: async () => input.wait ?? null, markSeen: async () => undefined, readOwnList: listed(input.marks?.[1]),
    cancel: async () => { did.push("wait cancelled"); return input.wait ? "CANCELLED" : "NOT_WAITING"; } } as unknown as PublishWaits;
  const application = { withContentLease: async (_run: string, use: () => Promise<unknown>) => use(),
    readAnswerIndex: async () => ({ items: [{ answer_id: "88888888-8888-4888-8888-888888888888", run_ref: RUN_ID, answer_version: 1, question_line: "Can it run?",
      verdict_state: null, abstention: null, serve_state: "COMPOSED", staleness_state: "FRESH", builds_on_previous: false, created_at_sequence: 5 }], open_runs: [], limit: 20, offset: 0, total: 1 }),
    readRunAnswer: async () => input.answer === null ? null : buildFairShapedAnswer({ run_ref: RUN_ID }) } as unknown as AskApplication;
  const sessions = { authenticate: async (token: string) => token === SESSION_TOKEN ? authenticated : null, verifyCsrf: (_session: unknown, token: string) => token === CSRF_TOKEN } as unknown as SessionApplication;
  let looks = 0;
  const debateDeletion = { isLeaving: async () => (looks += 1) > input.deletedAfter!, isAnswerLeaving: async () => false, leavingRuns: async () => [], read: async () => null } as unknown as DebateDeletionApplication;
  const api = buildApi({ application, sessions, ...(input.deletedAfter === undefined ? {} : { debateDeletion }), publications, publishRequests, publishWaits, ...(cleanedVersions === undefined ? {} : { cleanedVersions }), allowedOrigin: ORIGIN, ...(input.admission === undefined ? {} : { admission: input.admission }) });
  const press = (more: Record<string, unknown> = {}) => api.inject({ method: "POST", url: `/v1/runs/${RUN_ID}/publish`, headers, payload: { step_up_grant: GRANT, warning_acknowledged: true, ...more } });
  const say = (answer: string) => api.inject({ method: "POST", url: `/v1/runs/${RUN_ID}/cleaned-version/answer`, headers, payload: { proposal_id: PROPOSAL, answer } });
  const read = (what: "publish-request" | "visibility" | "cleaned-version") => api.inject({ method: "GET", url: `/v1/runs/${RUN_ID}/${what}`, headers });
  const stop = () => api.inject({ method: "POST", url: `/v1/runs/${RUN_ID}/publish-wait/cancel`, headers, payload: {} });
  const list = async () => AnswerIndexSchema.parse((await api.inject({ method: "GET", url: "/v1/answers?limit=20&offset=0", headers })).json()).items[0]!.publish_wait;
  return { api, press, read, stop, list, say, did, bound, named };
}

describe("pressing Make public", () => {
  it("is kept, bound to the copy and the pen name, and answered at once with no check run", async () => {
    const { press, did } = site();
    const answer = await press();
    expect([answer.statusCode, answer.json()]).toEqual([202, KEPT]);
    expect(did).toEqual(["opened Quiet Otter true"]);
  });

  it.each<readonly [string, Parameters<typeof site>[0], number, string | null, readonly string[]]>([
    ["the confirmation ran out", { granted: false }, 409, "CONFIRMATION_EXPIRED", ["audited"]],
    ["it ran out between the look and the press", { press: "CONFIRMATION_EXPIRED" }, 409, "CONFIRMATION_EXPIRED", ["opened Quiet Otter true"]],
    ["the debate is public already", { visibility: { state: "PUBLISHED", public_ref: PUBLIC_REF } }, 409, "ALREADY_PUBLIC", []],
    ["the debate is public, and the confirmation was spent on making it so", { visibility: { state: "PUBLISHED", public_ref: PUBLIC_REF }, granted: false }, 409, "ALREADY_PUBLIC", []],
    ["it went public between the look and the press", { press: "ALREADY_PUBLIC" }, 409, "ALREADY_PUBLIC", ["opened Quiet Otter true"]],
    ["it is somebody else's debate", { visibility: null, granted: false }, 404, "RUN_NOT_FOUND", ["audited"]],
    ["it is a dig", { visibility: { state: "PRIVATE", public_ref: null, dig: true } }, 409, "DIG_NOT_PUBLISHABLE", []],
    ["it is a dig, with a confirmation that is not good", { visibility: { state: "PRIVATE", public_ref: null, dig: true }, granted: false }, 404, "RUN_NOT_FOUND", ["audited"]],
    ["it has no answer to publish", { answer: null }, 404, "RUN_NOT_FOUND", []],
    ["there is no copy to make", { copy: null }, 404, "RUN_NOT_FOUND", []],
    ["the database says it is not one to publish", { press: "NOT_ALLOWED" }, 404, "RUN_NOT_FOUND", ["opened Quiet Otter true"]],
    ["its person deleted it meanwhile, and its answer is gone", { deletedAfter: 1 }, 409, "DEBATE_DELETED", []],
    ["its person deleted it meanwhile, and the database refuses it", { press: "NOT_ALLOWED", deletedAfter: 2 }, 409, "DEBATE_DELETED", ["opened Quiet Otter true"]],
    ["a request is open", { state: { state: "WITH_TEAM" } }, 202, null, []],
    ["a request is open and this is the same press again, its answer lost", { state: { state: "CHECKING" }, granted: false }, 202, null, []],
    ["the release before keeps a wait", { wait: { state: "WAITING" } }, 202, null, []],
    ["the last one ended", { state: { state: "ENDED", reason: "ANSWER_CHANGED" } }, 202, null, ["opened Quiet Otter true"]]
  ])("%s", async (_what, input, status, error, did) => {
    const world = site(input);
    const answer = await world.press();
    expect([answer.statusCode, error === null ? answer.json() : answer.json().error]).toEqual([status, error ?? KEPT]);
    expect(world.did).toEqual(did);
  });

  it("with a copy that cannot be read just then: nothing is kept and nothing is said to be over, so the page may send it again", async () => {
    const world = site({ copy: "UNREAD" });
    expect([(await world.press()).statusCode >= 500, world.did]).toEqual([true, []]);
  });

  it("counts only the presses it takes on, and says when the next one may come", async () => {
    const admission = new AdmissionLimiter(admissionPolicyFromValue(ADMISSION_POLICY_DEPLOYMENT_REGISTER_ROW.value, ADMISSION_POLICY_DEPLOYMENT_REGISTER_ROW.sourceRef));
    const waiting = site({ admission, state: { state: "CHECKING" } });
    for (let presses = 0; presses < 12; presses += 1) expect((await waiting.press()).statusCode).toBe(202);
    const world = site({ admission });
    const statuses: number[] = [];
    for (let presses = 0; presses < 11; presses += 1) statuses.push((await world.press()).statusCode);
    expect(statuses).toEqual([...Array<number>(10).fill(202), 429]);
    expect(Number((await world.press()).headers["retry-after"])).toBeGreaterThan(3_600);
  });
});

describe("where it stands", () => {
  it("is read by the owner, an ending no longer news once it was read; anyone else finds no debate", async () => {
    const waiting = site({ state: { state: "WAITING_FOR_AIS", next_try_at: "2026-12-23T10:04:00.000Z" } });
    const read = await waiting.read("publish-request");
    expect([read.statusCode, PublishRequestStateSchema.parse(read.json()), read.headers["cache-control"], waiting.did])
      .toEqual([200, { state: "WAITING_FOR_AIS", next_try_at: "2026-12-23T10:04:00.000Z" }, "no-store", []]);
    const ended = site({ state: { state: "ENDED", reason: "PASSKEY_REMOVED" } });
    expect((await ended.read("publish-request")).json()).toEqual({ state: "ENDED", reason: "PASSKEY_REMOVED" });
    expect(ended.did).toEqual(["seen"]);
    expect((await site({ visibility: null }).read("publish-request")).statusCode).toBe(404);
  });

  it("a page from before this read is told in the words it has, and an older wait still answers when nothing was asked since", async () => {
    const visibility = async (input: Parameters<typeof site>[0]) => RunVisibilitySchema.parse((await site(input).read("visibility")).json()).publish_wait;
    expect(await visibility({ state: { state: "CHECKING" } })).toEqual({ state: "WAITING" });
    expect(await visibility({ state: { state: "ENDED", reason: "ACCOUNT_CLOSING" }, wait: { state: "NOT_CHECKED" } })).toBeUndefined();
    expect(await visibility({ wait: { state: "NOT_CHECKED" } })).toEqual({ state: "NOT_CHECKED" });
    expect(await visibility({ state: { state: "ENDED", reason: "NOT_CHECKED" } })).toEqual({ state: "NOT_CHECKED" });
    // One the release before opened after ours ended is what happens now.
    expect(await visibility({ state: { state: "ENDED", reason: "ANSWER_CHANGED" }, wait: { state: "WAITING" } })).toEqual({ state: "WAITING" });
  });

  it("on the owner's list, one that is open wins over one that ended, whichever release kept them", async () => {
    for (const [marks, mark] of [[["NOT_PUBLISHED", "WAITING"], "WAITING"], [["WAITING", "NOT_PUBLISHED"], "WAITING"], [["NOT_PUBLISHED", null], "NOT_PUBLISHED"],
      [[null, "NOT_PUBLISHED"], "NOT_PUBLISHED"], [[null, null], undefined]] as const) expect(await site({ marks }).list()).toBe(mark);
  });

  it("is stopped by the one button, whichever release kept it, and both when both did", async () => {
    const both = ["cancelled", "wait cancelled"];
    for (const [kept, state] of [[{ state: { state: "CHECKING" } }, "CANCELLED"], [{ wait: { state: "WAITING" } }, "CANCELLED"],
      [{ state: { state: "CHECKING" }, wait: { state: "WAITING" } }, "CANCELLED"], [{}, "NOT_WAITING"]] as const) {
      const world = site(kept);
      expect([(await world.stop()).json(), world.did]).toEqual([{ state }, both]);
    }
  });
});

describe("a cleaned version", () => {
  const [OWN, CLEANED] = ["d".repeat(64), "e".repeat(64)];
  it("a press for it is bound to it, and one for a version that no longer stands is not kept: never taken as a press for the debate's own copy", async () => {
    const standing = site({ versions: { bound: CLEANED } });
    expect([(await standing.press({ cleaned_version: PROPOSAL })).statusCode, standing.named, standing.bound]).toEqual([202, [PROPOSAL], [CLEANED]]);
    const gone = site({ versions: { bound: null } });
    const refused = await gone.press({ cleaned_version: PROPOSAL });
    expect([refused.statusCode, refused.json().error, gone.did]).toEqual([409, "CLEANED_VERSION_CHANGED", []]);
    // A site that prepares none cannot hold one that stands.
    const none = site();
    expect([(await none.press({ cleaned_version: PROPOSAL })).statusCode, none.did]).toEqual([409, []]);
    const own = site({ versions: {} });
    expect([(await own.press({ cleaned_version: null })).statusCode, own.named, own.bound]).toEqual([202, [null], [OWN]]);
  });

  it("a press for it takes the place of an open one for anything else, and is never told that one is its own; an open one for it stays", async () => {
    const state = { state: "CHECKING" } as const;
    const other = site({ state, versions: { bound: CLEANED } });
    expect([(await other.press({ cleaned_version: PROPOSAL })).statusCode, other.did.slice(0, 2), other.bound]).toEqual([202, ["cancelled", "wait cancelled"], [CLEANED]]);
    const same = site({ state, versions: { bound: CLEANED, openIsFor: PROPOSAL } });
    expect([(await same.press({ cleaned_version: PROPOSAL })).statusCode, same.did, same.bound]).toEqual([202, [], []]);
    // One for a version that no longer stands stops nothing.
    const gone = site({ state, versions: { bound: null } });
    expect([(await gone.press({ cleaned_version: PROPOSAL })).statusCode, gone.did]).toEqual([409, []]);
    // One that names no version is answered by the open one, as before.
    const own = site({ state, versions: { bound: CLEANED } });
    expect([(await own.press()).statusCode, own.did]).toEqual([202, []]);
  });

  it("is read and answered by the debate's owner alone; keeping it private stops an open press first", async () => {
    const world = site({ versions: { shown: { state: "PREPARING" } } });
    const read = await world.read("cleaned-version");
    expect([read.statusCode, read.json(), read.headers["cache-control"]]).toEqual([200, { state: "PREPARING" }, "no-store"]);
    expect((await world.say("KEEP_IT_PRIVATE")).json()).toEqual({ state: "SAID" });
    expect((await world.say("PUBLISH_THIS_VERSION")).json()).toEqual({ state: "SAID" });
    expect(world.did).toEqual(["cancelled", "KEEP_IT_PRIVATE", "PUBLISH_THIS_VERSION"]);
    const theirs = site({ versions: {}, visibility: null });
    expect([(await theirs.read("cleaned-version")).statusCode, (await theirs.say("PUBLISH_THIS_VERSION")).statusCode, theirs.did]).toEqual([404, 404, []]);
    expect((await site().read("cleaned-version")).statusCode).toBe(404);
  });

  it("that waits for the owner's answer is marked so on their list, over the refusal before it; a press that is open wins, and a read that fails only leaves the mark out", async () => {
    for (const [waits, marks, mark] of [[true, ["NOT_PUBLISHED", null], "YOUR_ANSWER"], [true, ["WAITING", null], "WAITING"], [false, ["NOT_PUBLISHED", null], "NOT_PUBLISHED"],
      [new Error("away"), [null, null], undefined]] as const) expect(await site({ marks, versions: { waits } }).list()).toBe(mark);
  });
});
