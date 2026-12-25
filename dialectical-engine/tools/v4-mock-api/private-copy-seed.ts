/*
 * The mock's person's private copy of the first public page (public-seed.ts PUBLIC_REF), so the box, the copy's page, its mark, its Delete,
 * its digs' states and Try again can be clicked without a database. The five routes answer as the API's do (apps/api/src/index.ts, the
 * private copies), and POST /v1/asks answers a dig kept private as the API's Start does.
 *  - `/__mock/set?privatecopy=…` picks the scene (and starts it afresh): OFF (default: the site does not offer private copies, so every
 *    route answers 404 as an unknown route, exactly today's site), OFFERED (offered, no copy yet), FREE (the person is on the Free plan: not
 *    offered, no copy), ONE_DIG (a copy with one written dig on "Better service first"), UNDER_FINDING (that, and a second written dig under
 *    the path the first one found), UNDER_PUBLIC (one written, and one not finished under the path a public dig found, named by that
 *    public dig's reference), RUNNING (one written dig and one still running, on "Free fares only for those who need them"),
 *    NOT_FINISHED (one written, one that did not finish and can be tried again), CANNOT_RETRY (the same, but it cannot be tried again),
 *    STRAY (one written dig and one that could not join the copy), UNDER_REVIEW (the public debate under review: the copy is closed and
 *    no Delete is offered; a Delete sent anyway deletes nothing),
 *    TAKEN_DOWN (the public debate taken down: no text, Delete kept), DELETE_WAITS (one written dig; the Delete answers that a dig is
 *    still running, as the server does for a dig just starting), PAGE_REVIEWED (one written, one a team review stopped while it waited:
 *    HELD_COPY_PAGE_REVIEWED, Try again offered), PAGE_CLOSED (the same with HELD_COPY_PAGE_CLOSED, the debate open again), RETRY_UNAVAILABLE
 *    (as NOT_FINISHED, but Try again answers 503 PRIVATE_COPY_UNAVAILABLE: the page could not be read or sealed, nothing re-opened).
 *    After a team review of the public debate: REVIEW_CHANGED (the public debate changed after the digs were made: `changed_by_review`), REVIEW_HIDDEN
 *    (two digs hidden with what they changed: `hidden_by_review` 2), REVIEW_BOTH (both), CLOSED_DATED (closed for good with `closed_at`
 *    and `delete_on` 2027-01-31, a month's end), RETRY_HIDDEN (as NOT_FINISHED, but Try again answers HIDDEN_BY_REVIEW and the dig leaves the
 *    reads, counted as hidden). `privatecopylist=CLOSED_AND_CHANGED` lists a closed card with its deletion day and a card a review changed.
 *    In UNDER_REVIEW a Delete answers WAIT_REVIEW (409), as the server does for a page read just before the review began.
 *  - The seeded digs on the copy (not the stray) and every dig a kept-private Start makes are listed in GET /v1/answers with
 *    `private_copy_of` (the first public page) while the scene is not OFF, as the API lists them, so no list draws them as cards.
 *  - `/__mock/set?privatecopystart=…` picks what a kept-private Start gets once the scene allows it: ACCEPT (default: 202 with
 *    `on_private_copy`; the dig runs MOCK_RUN_SECONDS, then is written on the copy), NEEDS_PAID_PLAN, PLACE_NEWER, DEBATE_HIDDEN, TOO_DEEP,
 *    NOT_OFFERED, UNAVAILABLE (each refusal with its status and code), NOT_JOINED (202 with `private_copy_not_joined`, which the server no
 *    longer sends). The scene decides first, as the server does: OFF refuses NOT_OFFERED, FREE refuses NEEDS_PAID_PLAN, UNDER_REVIEW refuses
 *    DEBATE_HIDDEN.
 *  - A dig's brief inside the copy (POST /v1/asks/dig-brief with `keep_private`, or naming a copy dig's own debate) gets the same refusal
 *    the scene and `privatecopystart=` give Start (TAKEN_DOWN and CLOSED_DATED: 404; NOT_OFFERED and OFF: 400 as a malformed request), and
 *    otherwise the made-up brief of dig-brief.ts, by the `brief=` scene (`briefOf`).
 * A Delete takes a DELETE_PRIVATE_DEBATE grant for the copy's `delete_target`, as the API's; once deleted the scene has no copy. Every body
 * is the contract's and is checked before it is sent; server.ts checks `privateCopySamples` at its start.
 */
import { randomUUID } from "node:crypto";
import { exhaustive } from "@debateai/kernel";
import { publicAddedPathRefOf } from "../../packages/contract/src/web.js";
import { publicPageWithPlaces, publicPointAnswer } from "./end-game-seed.js";
import {
  AskAcceptedSchema, OwnPrivateCopySchema, PrivateCopyDebateSchema, PrivateCopyDeleteAnswerSchema, PrivateCopyListSchema, PrivateCopyOfferSchema, PrivateCopyPageSchema,
  PrivateCopyRetryAnswerSchema, PrivateCopyStartRefusedSchema, endGamePlainTexts, type EndGame, type PrivateCopyDigState
} from "../../packages/contract/src/index.js";
import { PUBLIC_REF, PUBLIC_REF_BIKES, PUBLIC_UPDATE_REF } from "./public-seed.js";

export const PRIVATE_COPY_SCENES = ["OFF", "OFFERED", "FREE", "ONE_DIG", "UNDER_FINDING", "UNDER_PUBLIC", "RUNNING", "NOT_FINISHED", "CANNOT_RETRY",
  "STRAY", "UNDER_REVIEW", "TAKEN_DOWN", "DELETE_WAITS", "PAGE_REVIEWED", "PAGE_CLOSED", "RETRY_UNAVAILABLE",
  "REVIEW_CHANGED", "REVIEW_HIDDEN", "REVIEW_BOTH", "CLOSED_DATED", "RETRY_HIDDEN", "OWN_ANSWER"] as const;
export type PrivateCopyScene = (typeof PRIVATE_COPY_SCENES)[number];
/**
 * What the person's list of private copies says (GET /v1/account/private-copies): AUTO (default: their one copy of the first public page as
 * the scene has it, or none), NONE, TWO (two copies), RUNNING (one with a dig being written), UNDER_REVIEW (one whose public debate is under
 * review, with no question), GONE (one with no copy left, only digs kept apart), MORE (two, and older ones), FAILED (503).
 */
export const PRIVATE_COPY_LISTS = ["AUTO", "NONE", "TWO", "RUNNING", "UNDER_REVIEW", "GONE", "MORE", "FAILED", "CLOSED_AND_CHANGED"] as const;
export type PrivateCopyListScene = (typeof PRIVATE_COPY_LISTS)[number];
export const PRIVATE_COPY_STARTS = ["ACCEPT", "NEEDS_PAID_PLAN", "PLACE_NEWER", "DEBATE_HIDDEN", "TOO_DEEP", "NOT_OFFERED", "UNAVAILABLE", "NOT_JOINED"] as const;
export type PrivateCopyStart = (typeof PRIVATE_COPY_STARTS)[number];

/** The seeded digs' own debates (made-up ids) and their rewrites' references on the copy. */
export const COPY_RUNS = Object.freeze({
  first: "f6100000-0000-4000-8000-000000000001", under: "f6100000-0000-4000-8000-000000000002", third: "f6100000-0000-4000-8000-000000000003",
  stray: "f6100000-0000-4000-8000-000000000004"
});
export const COPY_DIG_REFS = Object.freeze({ first: "f6200000-0000-4000-8000-000000000001", under: "f6200000-0000-4000-8000-000000000002" });
const AS_OF = "2026-12-03T09:00:00.000Z";
const ON = "2026-12-04";

/** `under_ref` absent: a dig above it the API's read cannot name (a public dig's row whose public reference is not known). */
type Dig = { run_ref: string; state: PrivateCopyDigState["state"]; code?: string; can_retry: boolean; position_ref: string; under_ref?: string | null;
  dig_ref?: string; writtenAt?: number; reopenedUntil?: number; view?: string };
/** What a team review did to the copy, as its reads carry it: digs hidden, the public debate changed after the digs, the day a closed copy is deleted. */
type Review = { hidden?: number; changed?: true; closedAt?: string; deleteOn?: string };
type Copy = { state: "OPEN" | "UNDER_REVIEW" | "TAKEN_DOWN"; digs: Dig[]; strays: string[]; contributions: Record<string, unknown>[]; review?: Review };
/** A closed copy's moments in the dated scenes: closed on 1 January, deleted on the last day of that month (a month's end, for the date). */
const CLOSED_AT = "2027-01-01T08:00:00.000Z";
const DELETE_ON = "2027-01-31";
/** The review facts as the reads carry them (absent members when there is nothing to say). */
function reviewFacts(review: Review | undefined): Record<string, unknown> {
  if (review === undefined) return {};
  return { ...(review.hidden === undefined || review.hidden === 0 ? {} : { hidden_by_review: review.hidden }),
    ...(review.changed === true ? { changed_by_review: true } : {}),
    ...(review.closedAt === undefined ? {} : { closed_at: review.closedAt }), ...(review.deleteOn === undefined ? {} : { delete_on: review.deleteOn }) };
}

/** The first dig's rewrite of "Better service first", and the path it found. */
const FIRST_ROW = Object.freeze({
  position_ref: "p-service", contributor: null, contributed_on: ON, fate: "HELD_UP", update_ref: COPY_DIG_REFS.first, own_rewrite: true, on_ref: null,
  line: "Better service first: held up, most of all for night buses, which win back drivers who work late.",
  summary: "A private dig looked at night buses. Where they ran every 15 minutes, late-shift workers left their cars.",
  what_changed: ["Night buses are now named as where better service wins the most drivers."],
  dig_paths: [{ position_ref: "p-night", line: "Night buses every 15 minutes win late-shift drivers: held up.", fate: "HELD_UP",
    points: ["Two cities saw late-shift car trips fall after night buses ran often."] }]
});
/** The second dig, under the path the first one found. */
const UNDER_ROW = Object.freeze({
  position_ref: "p-night", contributor: null, contributed_on: ON, fate: "PARTLY_HELD", update_ref: COPY_DIG_REFS.under, own_rewrite: true,
  on_ref: COPY_DIG_REFS.first,
  line: "Night buses every 15 minutes win late-shift drivers: partly held, as only cities with safe stops saw the change.",
  summary: "A private dig looked at the stops. Where stops were lit and staffed, more people took the night bus.",
  what_changed: ["Safe, lit stops are named as part of what makes night buses work."],
  dig_paths: [{ position_ref: "p-stops", line: "Lit, staffed stops bring night riders: held up.", fate: "HELD_UP", points: ["Riders said safety mattered more than the fare."] }]
});

/** The copy's own answer in the scene OWN_ANSWER, a version its first dig wrote: the thing asked for, with two open points no path of the copy holds. */
const OWN_END_GAME: EndGame = Object.freeze<EndGame>({
  asked_for: "a plan our city can follow", title: "Better service first, by night too",
  parts: [{ heading: "The first year", lines: [{ text: "Night buses every 15 minutes", state: "SETTLED", other: null, why: null, unargued_amount: false }] }],
  choices: [{ choice: "Service before free fares", why: "It wins back the most drivers." }],
  reasons: { why_this_version: "Late-shift workers left their cars.", stands_against: "Night drivers cost more.", what_next: "Try three lines this winter." },
  open: [{ text: "Whether the night buses need staffed stops", mark: "STILL_OPEN", would_change: null },
    { text: "What a night driver costs", mark: "NOT_CHECKED", would_change: null }],
  set_aside: [], checking_changed: null, builds_on: [], harm: false
});

const written = (run: string, position: string, under: string | null, ref: string): Dig =>
  ({ run_ref: run, state: "WRITTEN", can_retry: false, position_ref: position, under_ref: under, dig_ref: ref });

function copyOfScene(scene: PrivateCopyScene): Copy | null {
  const first = written(COPY_RUNS.first, "p-service", null, COPY_DIG_REFS.first);
  const open = (digs: Dig[], contributions: Record<string, unknown>[], strays: string[] = []): Copy => ({ state: "OPEN", digs, strays, contributions });
  switch (scene) {
    case "OFF": case "OFFERED": case "FREE": return null;
    case "ONE_DIG": case "DELETE_WAITS": case "OWN_ANSWER": return open([first], [FIRST_ROW]);
    case "UNDER_FINDING": return open([first, written(COPY_RUNS.under, "p-night", COPY_DIG_REFS.first, COPY_DIG_REFS.under)], [FIRST_ROW, UNDER_ROW]);
    // A dig under the path a public dig found ("Small towns…", under "Free fares for everyone"), not finished: named by that public dig's
    // reference, as the API names it, so the page shows it at its exact place.
    case "UNDER_PUBLIC": return open([first, { run_ref: COPY_RUNS.third, state: "NOT_WRITTEN", code: "HELD_COPY_DIG_GAVE_UP", can_retry: true,
      position_ref: "p-towns", under_ref: PUBLIC_UPDATE_REF }], [FIRST_ROW]);
    case "RUNNING": return open([first, { run_ref: COPY_RUNS.third, state: "RUNNING", can_retry: false, position_ref: "p-targeted", under_ref: null }], [FIRST_ROW]);
    case "NOT_FINISHED": case "RETRY_UNAVAILABLE": return open([first, { run_ref: COPY_RUNS.third, state: "NOT_WRITTEN", code: "HELD_COPY_DIG_GAVE_UP",
      can_retry: true, position_ref: "p-targeted", under_ref: null }], [FIRST_ROW]);
    // Ends the public debate caused (0265): a team review while the dig waited, or a close the debate is open again after; Try again offered.
    case "PAGE_REVIEWED": case "PAGE_CLOSED": return open([first, { run_ref: COPY_RUNS.third, state: "NOT_WRITTEN", code: `HELD_COPY_${scene}`,
      can_retry: true, position_ref: "p-targeted", under_ref: null }], [FIRST_ROW]);
    case "CANNOT_RETRY": return open([first, { run_ref: COPY_RUNS.third, state: "NOT_WRITTEN", code: "HELD_COPY_MATERIAL_MALFORMED", can_retry: false,
      position_ref: "p-targeted", under_ref: null }], [FIRST_ROW]);
    case "STRAY": return open([first], [FIRST_ROW], [COPY_RUNS.stray]);
    case "UNDER_REVIEW": return { state: "UNDER_REVIEW", digs: [first], strays: [], contributions: [FIRST_ROW] };
    case "TAKEN_DOWN": return { state: "TAKEN_DOWN", digs: [first], strays: [], contributions: [] };
    // After a team review of the public debate: it changed after the digs were made; two digs hidden with what they changed; both.
    case "REVIEW_CHANGED": return { ...open([first], [FIRST_ROW]), review: { changed: true } };
    case "REVIEW_HIDDEN": return { ...open([first], [FIRST_ROW]), review: { hidden: 2 } };
    case "REVIEW_BOTH": return { ...open([first], [FIRST_ROW]), review: { hidden: 2, changed: true } };
    // Closed for good, with the day the site deletes the copy.
    case "CLOSED_DATED": return { state: "TAKEN_DOWN", digs: [first], strays: [], contributions: [], review: { closedAt: CLOSED_AT, deleteOn: DELETE_ON } };
    // A dig that did not finish, which a review hid after the page was read: Try again answers HIDDEN_BY_REVIEW and the dig leaves the reads.
    case "RETRY_HIDDEN": return open([first, { run_ref: COPY_RUNS.third, state: "NOT_WRITTEN", code: "HELD_COPY_DIG_GAVE_UP", can_retry: true,
      position_ref: "p-targeted", under_ref: null }], [FIRST_ROW]);
    default: return exhaustive(scene);
  }
}

export type MockAnswer = Readonly<{ status: number; body: unknown; schema?: string }>;
const notFound: MockAnswer = Object.freeze({ status: 404, body: { error: "NOT_FOUND", message: "NOT_FOUND" } });
const refusedWith = (code: string): MockAnswer => ({ status: code === "KEEP_PRIVATE_NEEDS_PAID_PLAN" ? 403 : code === "KEEP_PRIVATE_PLACE_INVALID" ? 400
  : code === "PRIVATE_COPY_UNAVAILABLE" ? 503 : 409,
  body: { error: code, message: code }, schema: "PrivateCopyStartRefusedSchema" });

/** What Start is asked to keep private: the page's dig with the box ticked, or a dig under a place one of the copy's digs found. */
export type CopyStartAsk = Readonly<{ publicParent?: Readonly<{ public_ref: string; dig_ref?: string; places: readonly string[]; keep_private?: boolean;
  picks?: readonly Readonly<{ text: string; place?: string }>[] }>; parentRunId?: string; parentPlaces?: readonly string[]; parentPicks?: readonly Readonly<{ text: string }>[];
  /** The box ticked on the author's own map of their public debate (the server found the parent is the author's run of the first page). */
  authorKeepsPrivate?: true }>;

/** The place a dig lands on: a path's own reference, the path a card adds, or the point's own place. */
function positionOf(place: string | undefined): string {
  if (place === undefined) return "p-service";
  if (place.startsWith("path:")) return place.slice("path:".length);
  return publicAddedPathRefOf(place) ?? place;
}

/** The routes for the mock's life: the scene, what a kept-private Start gets, and the copy as the person changed it since. */
export function createPrivateCopyMock(input: Readonly<{ runSeconds: number; publicPage: () => Record<string, unknown> | undefined }>) {
  let scene: PrivateCopyScene = "OFF";
  let start: PrivateCopyStart = "ACCEPT";
  let listScene: PrivateCopyListScene = "AUTO";
  let copy: Copy | null = null;
  /** The digs kept-private Starts made on the copy (listed with `private_copy_of`, as the seeded ones). */
  const madeDigs = new Set<string>();
  const settle = (now: number): void => {
    for (const dig of copy?.digs ?? []) {
      if (dig.state === "RUNNING" && dig.writtenAt !== undefined && now >= dig.writtenAt) {
        const ref = randomUUID();
        dig.state = "WRITTEN";
        dig.dig_ref = ref;
        delete dig.writtenAt;
        copy!.contributions.push({ position_ref: dig.position_ref, contributor: null, contributed_on: new Date(now).toISOString().slice(0, 10), fate: "HELD_UP",
          update_ref: ref, own_rewrite: true, on_ref: dig.under_ref ?? null,
          line: "This path, as your private dig left it: held up.",
          summary: dig.view === undefined ? "A private dig looked at this path again." : `A private dig looked at this: ${dig.view}`,
          what_changed: ["Your private dig is now part of this path on your copy."],
          dig_paths: [{ position_ref: `p-${ref.slice(0, 8)}`, line: "A path your private dig found: held up.", fate: "HELD_UP", points: [] }] });
      }
      if (dig.reopenedUntil !== undefined && now >= dig.reopenedUntil) {
        delete dig.reopenedUntil;
        Object.assign(dig, { state: "WRITTEN", can_retry: false });
        delete dig.code;
      }
    }
  };
  const ownCopy = (): Record<string, unknown> | null => copy === null || copy.state === "TAKEN_DOWN" ? null
    : { private_copy: true, public_ref: PUBLIC_REF, as_of: AS_OF, state: copy.state, ...(copy.digs.length === 0 ? {} : { dig_count: copy.digs.length }),
      ...reviewFacts(copy.review) };
  const page = (now: number): Record<string, unknown> => {
    settle(now);
    const c = copy!;
    const placed = c.state === "OPEN";
    return { page_state: c.state, copy: ownCopy(),
      digs: c.digs.map((dig) => ({ run_ref: dig.run_ref, state: dig.reopenedUntil !== undefined ? "RUNNING" : dig.state,
        ...(dig.code === undefined || dig.reopenedUntil !== undefined ? {} : { code: dig.code }), can_retry: dig.can_retry && c.state === "OPEN" && dig.reopenedUntil === undefined,
        ...(placed ? { position_ref: dig.position_ref, ...(dig.under_ref === undefined ? {} : { under_ref: dig.under_ref }),
          ...(dig.dig_ref === undefined ? {} : { dig_ref: dig.dig_ref }) } : {}) })),
      strays: c.strays.map((run) => ({ run_ref: run })), waiting: false, delete_target: c.digs[0]?.run_ref ?? c.strays[0] ?? null,
      ...reviewFacts(c.review) };
  };
  /** The version of the copy's own answer; undefined: it shows the public page's. */
  const ownVersion = (): string | undefined => (scene === "OWN_ANSWER" ? COPY_DIG_REFS.first : undefined);
  /** An open point a kept dig, or its brief, names, on the copy's own list (the page's, while there is no copy); undefined: it names none. */
  const pointOf = (asked: Parameters<typeof publicPointAnswer>[1]) => publicPointAnswer((debate()?.debate as Record<string, unknown> | undefined) ?? input.publicPage() ?? {}, asked, [], ownVersion());
  const debate = (): Record<string, unknown> | null => {
    const base = input.publicPage();
    if (base === undefined || copy === null) return null;
    const own = copy.contributions.flatMap((row) => (typeof row.update_ref === "string" ? [row.update_ref] : []));
    const answer = scene !== "OWN_ANSWER" ? {} : { end_game: OWN_END_GAME, main_answer_update: { updated_at: "2026-12-04T08:20:00.000Z", segments: endGamePlainTexts(OWN_END_GAME).map((text) => ({ text })) } };
    // As the API: each open point says where a dig on it starts (server.ts takes that off for a page that does not say it knows such points).
    return { private_copy: ownCopy(), debate: publicPageWithPlaces({ ...base, ...answer, contributions: [...((base.contributions as typeof copy.contributions | undefined) ?? []), ...copy.contributions] }, ownVersion()),
      ...(own.length === 0 ? {} : { own_refs: own }) };
  };

  /** One entry of the list, made-up times, never a text of a copy. */
  const entry = (publicRef: string, extra: Record<string, unknown>): Record<string, unknown> => ({ public_ref: publicRef, page_state: "OPEN", copy: "LIVE",
    made_at: AS_OF, as_of: AS_OF, dig_count: 1, running: false, waiting: false, stray_count: 0, left_count: 0, last_activity_at: "2026-12-04T08:20:00.000Z", ...extra });
  const QUESTION_FIRST = "Should cities make public transport free?";
  const QUESTION_BIKES = "Should cities build more bike lanes?";
  function list(now: number): MockAnswer {
    const answer = (copies: Record<string, unknown>[], more = false): MockAnswer => ({ status: 200, body: { copies, more }, schema: "PrivateCopyListSchema" });
    switch (listScene) {
      case "AUTO": {
        if (copy === null) return answer([]);
        settle(now);
        const live = copy.state !== "TAKEN_DOWN";
        const { made_at: made, as_of: asOf, ...rest } = entry(PUBLIC_REF, { page_state: copy.state, copy: live ? "LIVE" : "GONE", dig_count: copy.digs.length,
          running: copy.digs.some((dig) => dig.state === "RUNNING" || dig.reopenedUntil !== undefined), stray_count: copy.strays.length,
          ...(copy.state === "OPEN" ? { question: QUESTION_FIRST } : {}), ...reviewFacts(copy.review) });
        // The moments only while the copy is there.
        return answer([live ? { ...rest, made_at: made, as_of: asOf } : rest]);
      }
      case "NONE": return answer([]);
      case "TWO": return answer([entry(PUBLIC_REF, { question: QUESTION_FIRST, dig_count: 2 }), entry(PUBLIC_REF_BIKES, { question: QUESTION_BIKES,
        last_activity_at: "2026-12-02T08:00:00.000Z" })]);
      case "RUNNING": return answer([entry(PUBLIC_REF, { question: QUESTION_FIRST, running: true })]);
      case "UNDER_REVIEW": return answer([entry(PUBLIC_REF, { page_state: "UNDER_REVIEW" })]);
      case "GONE": {
        const { made_at: _made, as_of: _as, ...gone } = entry(PUBLIC_REF, { copy: "GONE", dig_count: 0, stray_count: 1, question: QUESTION_FIRST });
        return answer([gone]);
      }
      case "MORE": return answer([entry(PUBLIC_REF, { question: QUESTION_FIRST }), entry(PUBLIC_REF_BIKES, { question: QUESTION_BIKES })], true);
      case "FAILED": return { status: 503, body: { error: "PRIVATE_COPY_UNAVAILABLE", message: "PRIVATE_COPY_UNAVAILABLE" } };
      // A closed card with the day it is deleted, and a card whose public debate a review changed after the digs.
      case "CLOSED_AND_CHANGED": {
        const { made_at: _made, as_of: _as, ...closed } = entry(PUBLIC_REF, { page_state: "TAKEN_DOWN", copy: "GONE", closed_at: CLOSED_AT, delete_on: DELETE_ON });
        return answer([closed, entry(PUBLIC_REF_BIKES, { question: QUESTION_BIKES, changed_by_review: true, last_activity_at: "2026-12-02T08:00:00.000Z" })]);
      }
      default: return exhaustive(listScene);
    }
  }

  function route(method: string, parts: readonly string[], body: unknown, takeGrant: (token: unknown, target: string) => boolean, now = Date.now()): MockAnswer | null {
    // parts: ["private-copy-offer"], ["private-copies"] or ["private-copies", id, ...rest]
    if (parts[0] === "private-copy-offer" && parts.length === 1 && method === "GET") {
      if (scene === "OFF") return notFound;
      return { status: 200, body: { offered: scene !== "FREE" }, schema: "PrivateCopyOfferSchema" };
    }
    if (parts[0] !== "private-copies") return null;
    if (scene === "OFF") return notFound;
    if (parts.length === 1 && method === "GET") return list(now);
    const ref = (parts[1] ?? "").toLowerCase();
    if (ref !== PUBLIC_REF || copy === null) return notFound;
    if (parts.length === 2 && method === "GET") return { status: 200, body: page(now), schema: "PrivateCopyPageSchema" };
    if (parts.length === 3 && parts[2] === "debate" && method === "GET") {
      settle(now);
      if (copy.state === "UNDER_REVIEW") return { status: 409, body: { error: "PRIVATE_COPY_UNDER_REVIEW", message: "PRIVATE_COPY_UNDER_REVIEW" } };
      const read = copy.state === "TAKEN_DOWN" ? null : debate();
      return read === null ? notFound : { status: 200, body: read, schema: "PrivateCopyDebateSchema" };
    }
    if (parts.length === 2 && method === "DELETE") {
      const target = page(now).delete_target as string | null;
      const grant = (body as { step_up_grant?: unknown } | null)?.step_up_grant;
      if (target === null) return { status: 404, body: { state: "NOT_FOUND", dig_count: 0 }, schema: "PrivateCopyDeleteAnswerSchema" };
      // During a team review nothing is deleted (the page offers no Delete then; one sent from a page read just before gets WAIT_REVIEW).
      if (copy.state === "UNDER_REVIEW") return { status: 409, body: { state: "WAIT_REVIEW", dig_count: 0 }, schema: "PrivateCopyDeleteAnswerSchema" };
      if (scene === "DELETE_WAITS" || copy.digs.some((dig) => dig.state === "RUNNING" || dig.reopenedUntil !== undefined)) {
        return { status: 409, body: { state: "WAIT_RUNNING", dig_count: 0 }, schema: "PrivateCopyDeleteAnswerSchema" };
      }
      if (!takeGrant(grant, target)) return { status: 409, body: { state: "NOT_CONFIRMED", dig_count: 0 }, schema: "PrivateCopyDeleteAnswerSchema" };
      const count = copy.digs.length + copy.strays.length;
      copy = null;
      return { status: 200, body: { state: "DELETED", dig_count: count }, schema: "PrivateCopyDeleteAnswerSchema" };
    }
    if (parts.length === 5 && parts[2] === "digs" && parts[4] === "retry" && method === "POST") {
      settle(now);
      const dig = copy.digs.find((one) => one.run_ref === (parts[3] ?? "").toLowerCase());
      if (dig === undefined) return notFound;
      const answer = (state: string): MockAnswer => ({ status: state === "REOPENED" ? 202 : 409, body: { state }, schema: "PrivateCopyRetryAnswerSchema" });
      if (copy.state !== "OPEN") return answer("HIDDEN");
      if (dig.state === "RUNNING" || dig.reopenedUntil !== undefined) return answer("NOT_ENDED");
      if (dig.state === "WRITTEN") return answer("WRITTEN");
      if (!dig.can_retry) return answer("NOT_REOPENABLE");
      // A review hid the dig after the page was read: it leaves the reads and is counted with the hidden ones.
      if (scene === "RETRY_HIDDEN") {
        copy.digs = copy.digs.filter((one) => one !== dig);
        copy.review = { ...copy.review, hidden: (copy.review?.hidden ?? 0) + 1 };
        return answer("HIDDEN_BY_REVIEW");
      }
      // The page could not be read or sealed again just now: nothing re-opened, nothing used up.
      if (scene === "RETRY_UNAVAILABLE") return refusedWith("PRIVATE_COPY_UNAVAILABLE");
      dig.reopenedUntil = now + input.runSeconds * 1000;
      return answer("REOPENED");
    }
    return notFound;
  }

  /**
   * A Start the mock must answer as a dig kept private, or null for any other ask: refused (status and body), or accepted with the fields
   * the 202 adds (`on_private_copy`, or the old `private_copy_not_joined`), the dig then running on the copy where it was dug.
   */
  function startOf(ask: CopyStartAsk, runRef: string, now = Date.now()):
    Readonly<{ kind: "REFUSED"; answer: MockAnswer }> | Readonly<{ kind: "ACCEPTED"; extra: Record<string, unknown> }> | null {
    const underCopyDig = ask.parentRunId === undefined ? null : copy?.digs.find((dig) => dig.run_ref === ask.parentRunId!.toLowerCase()) ?? null;
    const keep = ask.publicParent?.keep_private === true || ask.authorKeepsPrivate === true;
    if (!keep && underCopyDig === null) return null;
    if (scene === "OFF") return { kind: "REFUSED", answer: refusedWith("KEEP_PRIVATE_NOT_OFFERED") };
    if (scene === "FREE") return { kind: "REFUSED", answer: refusedWith("KEEP_PRIVATE_NEEDS_PAID_PLAN") };
    if (scene === "UNDER_REVIEW") return { kind: "REFUSED", answer: refusedWith("KEEP_PRIVATE_DEBATE_HIDDEN") };
    if (ask.publicParent?.keep_private === true && ask.publicParent.public_ref.toLowerCase() !== PUBLIC_REF) {
      return { kind: "REFUSED", answer: { status: 404, body: { error: "RUN_NOT_FOUND" } } };
    }
    switch (start) {
      case "ACCEPT": break;
      case "NOT_JOINED": return { kind: "ACCEPTED", extra: { private_copy_not_joined: true } };
      case "NEEDS_PAID_PLAN": case "PLACE_NEWER": case "DEBATE_HIDDEN": case "TOO_DEEP": case "NOT_OFFERED":
        return { kind: "REFUSED", answer: refusedWith(`KEEP_PRIVATE_${start}`) };
      case "UNAVAILABLE": return { kind: "REFUSED", answer: refusedWith("PRIVATE_COPY_UNAVAILABLE") };
      default: return exhaustive(start);
    }
    const point = ask.publicParent?.keep_private === true ? pointOf(ask.publicParent) : undefined;
    if (point !== undefined && "error" in point) return { kind: "REFUSED", answer: { status: point.status, body: { error: point.error, message: point.error } } };
    if (copy === null) copy = { state: "OPEN", digs: [], strays: [], contributions: [] };
    // The author's map names the debate's own places, as the public page does.
    const fromParent = underCopyDig !== null || ask.authorKeepsPrivate === true;
    const places = fromParent ? ask.parentPlaces ?? [] : ask.publicParent!.places;
    const picks = fromParent ? ask.parentPicks : ask.publicParent!.picks;
    // Under a public dig's path: named by that public dig's reference, as the API names it.
    const under = underCopyDig !== null ? { under_ref: underCopyDig.dig_ref ?? null } : { under_ref: ask.publicParent?.dig_ref ?? null };
    madeDigs.add(runRef);
    copy.digs.push({ run_ref: runRef, state: "RUNNING", can_retry: false, position_ref: positionOf(point === undefined ? places[0] : point.card), ...under, writtenAt: now + input.runSeconds * 1000,
      ...(picks?.[0] === undefined ? {} : { view: picks[0].text }) });
    return { kind: "ACCEPTED", extra: { on_private_copy: ownCopy() } };
  }

  /**
   * A dig's brief that names a place of the copy (`keep_private`, or a dig of one of the copy's digs by its own debate), answered as the
   * API's brief route answers it before any brief is written: the refusal (status and body) the scene and `privatecopystart=` give, as
   * Start would give them; null when the brief is written (the made-up brief of dig-brief.ts), or when the request is no copy's. With the
   * scene OFF the site does not offer private copies: a `keep_private` brief is malformed (400), as it always was, and a dig's own debate is
   * asked of as before.
   */
  function briefOf(body: unknown): MockAnswer | null {
    if (body === null || typeof body !== "object") return null;
    const asked = body as Readonly<{ keep_private?: unknown; public_ref?: unknown; parent_run_id?: unknown; place?: unknown; dig_ref?: string }>;
    const keep = asked.keep_private === true;
    const underCopyDig = typeof asked.parent_run_id === "string" && (copy?.digs.some((dig) => dig.run_ref === (asked.parent_run_id as string).toLowerCase()) ?? false);
    if (!keep && !underCopyDig) return null;
    if (scene === "OFF") return keep ? { status: 400, body: { error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" } } : null;
    if (scene === "FREE") return refusedWith("KEEP_PRIVATE_NEEDS_PAID_PLAN");
    if (scene === "UNDER_REVIEW") return refusedWith("KEEP_PRIVATE_DEBATE_HIDDEN");
    if (scene === "TAKEN_DOWN" || scene === "CLOSED_DATED" || (keep && String(asked.public_ref).toLowerCase() !== PUBLIC_REF)) {
      return { status: 404, body: { error: "RUN_NOT_FOUND" } };
    }
    switch (start) {
      case "ACCEPT": case "NOT_JOINED": {
        const point = keep && typeof asked.place === "string" ? pointOf({ places: [asked.place], dig_ref: asked.dig_ref }) : undefined;
        return point !== undefined && "error" in point ? { status: point.status, body: { error: point.error, message: point.error } } : null;
      }
      case "NEEDS_PAID_PLAN": case "PLACE_NEWER": case "DEBATE_HIDDEN": case "TOO_DEEP": return refusedWith(`KEEP_PRIVATE_${start}`);
      // The brief route has no "not offered" of its own: with the site's switch off its request is malformed.
      case "NOT_OFFERED": return keep ? { status: 400, body: { error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" } } : null;
      case "UNAVAILABLE": return refusedWith("PRIVATE_COPY_UNAVAILABLE");
      default: return exhaustive(start);
    }
  }

  return Object.freeze({
    route,
    startOf,
    briefOf,
    /** A new scene starts afresh: the copy as the scene seeds it. */
    setScene(next: PrivateCopyScene) { scene = next; copy = copyOfScene(next); },
    setStart(next: PrivateCopyStart) { start = next; },
    setList(next: PrivateCopyListScene) { listScene = next; },
    /**
     * The public debate a run of the person's runs list is a dig of their private copy of (GET /v1/answers `private_copy_of`), or null: the
     * copy's seeded digs (not the stray, which is a debate of its own) and the digs kept-private Starts made, while the site offers copies.
     */
    copyOfRun(runRef: string): string | null {
      if (scene === "OFF") return null;
      const run = runRef.toLowerCase();
      return run === COPY_RUNS.first || run === COPY_RUNS.under || run === COPY_RUNS.third || madeDigs.has(run) ? PUBLIC_REF : null;
    },
    state: () => ({ scene, start, list: listScene, digs: copy?.digs.map((dig) => ({ run_ref: dig.run_ref, state: dig.state })) ?? null, strays: copy?.strays.length ?? 0 })
  });
}

/** Every body the routes can send, each with the schema it must pass (server.ts checks them at its start, the unit test too). */
export function privateCopySamples(publicPage: Record<string, unknown>): readonly Readonly<{ label: string; schema: { safeParse(value: unknown): { success: boolean } }; body: unknown }>[] {
  const samples: Array<Readonly<{ label: string; schema: { safeParse(value: unknown): { success: boolean } }; body: unknown }>> = [];
  for (const scene of PRIVATE_COPY_SCENES) {
    const mock = createPrivateCopyMock({ runSeconds: 1, publicPage: () => publicPage });
    mock.setScene(scene);
    const grant = () => true;
    const offer = mock.route("GET", ["private-copy-offer"], null, grant);
    if (offer !== null && offer.status === 200) samples.push({ label: `GET /v1/account/private-copy-offer (${scene})`, schema: PrivateCopyOfferSchema, body: offer.body });
    const page = mock.route("GET", ["private-copies", PUBLIC_REF], null, grant);
    if (page !== null && page.status === 200) samples.push({ label: `GET /v1/account/private-copies/{id} (${scene})`, schema: PrivateCopyPageSchema, body: page.body });
    const debate = mock.route("GET", ["private-copies", PUBLIC_REF, "debate"], null, grant);
    if (debate !== null && debate.status === 200) samples.push({ label: `GET /v1/account/private-copies/{id}/debate (${scene})`, schema: PrivateCopyDebateSchema, body: debate.body });
    const retry = mock.route("POST", ["private-copies", PUBLIC_REF, "digs", COPY_RUNS.third, "retry"], null, grant);
    if (retry !== null && retry.status !== 404) {
      samples.push({ label: `POST …/retry (${scene})`, schema: retry.status === 503 ? PrivateCopyStartRefusedSchema : PrivateCopyRetryAnswerSchema, body: retry.body });
    }
    const deleted = mock.route("DELETE", ["private-copies", PUBLIC_REF], { step_up_grant: "x".repeat(43) }, grant);
    if (deleted !== null && deleted.schema !== undefined) samples.push({ label: `DELETE /v1/account/private-copies/{id} (${scene})`, schema: PrivateCopyDeleteAnswerSchema, body: deleted.body });
  }
  for (const listScene of PRIVATE_COPY_LISTS) {
    const mock = createPrivateCopyMock({ runSeconds: 1, publicPage: () => publicPage });
    mock.setScene("ONE_DIG");
    mock.setList(listScene);
    const listed = mock.route("GET", ["private-copies"], null, () => true);
    if (listed !== null && listed.status === 200) samples.push({ label: `GET /v1/account/private-copies (${listScene})`, schema: PrivateCopyListSchema, body: listed.body });
  }
  for (const start of PRIVATE_COPY_STARTS) {
    const mock = createPrivateCopyMock({ runSeconds: 1, publicPage: () => publicPage });
    mock.setScene("OFFERED");
    mock.setStart(start);
    const outcome = mock.startOf({ publicParent: { public_ref: PUBLIC_REF, places: ["path:p-fares"], keep_private: true } }, randomUUID());
    if (outcome?.kind === "REFUSED") samples.push({ label: `POST /v1/asks kept private (${start})`, schema: PrivateCopyStartRefusedSchema, body: outcome.answer.body });
    if (outcome?.kind === "ACCEPTED") {
      samples.push({ label: `POST /v1/asks kept private (${start})`, schema: AskAcceptedSchema, body: { run_ref: randomUUID(), status: "QUEUED", ...outcome.extra } });
      if (outcome.extra.on_private_copy !== undefined) samples.push({ label: `on_private_copy (${start})`, schema: OwnPrivateCopySchema, body: outcome.extra.on_private_copy });
    }
  }
  return samples;
}
