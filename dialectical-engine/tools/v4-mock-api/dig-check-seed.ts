/*
 * The one check on the mock's person's own dig of a public debate (migration 0250): GET and POST /v1/runs/{id}/dig-check, on the seeded
 * dig the check kept private (`c1000000-…-003`, opened at /debates/<id>), so the dig's page can be clicked without a database. Every other
 * run answers 404 RUN_NOT_FOUND, as the API answers a run that is not the person's dig on a public debate.
 *  - `/__mock/set?digcheck=…` picks what the GET says (and starts the scene afresh): REFUSED (default: a proposed version for two named
 *    texts, one of which the check offers to take out, and one web page it leaves out; three tries of the person's own left), NO_TRIES
 *    (the same after three refused versions of their own: only the proposed version as it is), REWRITES (the path moved since the dig, so
 *    a version is written again first, at the larger figure for both presses), WAITING (a version waits for room in the month), UNAVAILABLE
 *    (no AI could check), CHECKING (a version being checked), ON_THE_PAGE (a version allowed), CANNOT_SEND (a version kept that can no
 *    longer go on the page), OFF_TOPIC (refused as off the debate's subject, so nothing is proposed), OFF (404, the API without the check).
 *  - `/__mock/set?digchecksend=…` picks what a POST gets once it passes the route's own rules: ACCEPT (default: 202 CHECKING; the GET then
 *    says CHECKING for MOCK_DIG_CHECK_SECONDS, then ON_THE_PAGE), WAIT (202 WAITING_FOR_ROOM, and the GET says so), REFUSE_TEXT (400
 *    DIG_CHECK_VERSION_INVALID naming the first text sent in the person's own words, with NEW_DETAIL; a version with none is taken),
 *    NO_TRIES_LEFT (409 DIG_CHECK_NO_OWN_EDITS_LEFT), ALREADY_SENT (409 DIG_CHECK_VERSION_SENT), NOT_SEALED (409 DIG_CHECK_NOT_SEALED).
 *    The route's own rules come first, as the API's: a body outside the contract is 400 MALFORMED_REQUEST; a scene with nothing to send,
 *    or a round that is not the one after the newest refusal, 409 DIG_CHECK_NO_PROPOSAL; a text that was not named, or taken out where
 *    the page cannot do without it, 400 DIG_CHECK_VERSION_INVALID with no text named; own words longer than that text may be, 400 with
 *    TOO_LONG; own words (or a removal the check did not offer) with no tries left, 409 DIG_CHECK_NO_OWN_EDITS_LEFT.
 *  - A public dig started while `/__mock/set?publicdigcheck=NOTHING_NEW` is set (server.ts) answers the GET with
 *    `digCheckNothingNewReadOf`: it went on the page with nothing new to check, so its card's second stop reads "No check needed".
 * Shares are made-up basis points, multiples of eleven. Every body is the contract's and is checked before it is sent; server.ts checks
 * `digCheckSamples` at its start.
 */
import { exhaustive } from "@debateai/kernel";
import {
  DigCheckVersionAcceptedSchema, DigCheckVersionRefusedSchema, DigCheckVersionRequestSchema, OwnDigCheckSchema, type OwnDigCheck
} from "../../packages/contract/src/index.js";

/** The seeded dig the check kept private (server.ts SEEDED_CONTRIBUTION_DIGS). */
export const DIG_CHECK_RUN = "c1000000-0000-4000-8000-000000000003";

export const DIG_CHECK_SCENES = ["REFUSED", "NO_TRIES", "REWRITES", "WAITING", "UNAVAILABLE", "CHECKING", "ON_THE_PAGE", "CANNOT_SEND", "OFF_TOPIC", "OFF"] as const;
export type DigCheckScene = (typeof DIG_CHECK_SCENES)[number];
export const DIG_CHECK_SENDS = ["ACCEPT", "WAIT", "REFUSE_TEXT", "NO_TRIES_LEFT", "ALREADY_SENT", "NOT_SEALED"] as const;
export type DigCheckSend = (typeof DIG_CHECK_SENDS)[number];

const REFUSED_AT = "2026-10-29T08:14:00.000Z";
const LATER_AT = "2026-10-29T09:30:00.000Z";

/** The check's proposed version: the summary rewritten, a sentence of what changed offered out, one web page left out whole. */
const PROPOSAL: NonNullable<OwnDigCheck["proposal"]> = Object.freeze({
  texts: [
    { pointer: "summary", before: "The dig looked at small towns. Ana Pop, who drives the bus in Valea Mare, says it runs empty since fares went.",
      after: "The dig looked at small towns. A local bus driver says the bus runs emptier since fares went.", remove_offered: false, removable: false, max_chars: 4000 },
    { pointer: "what_changed/0", before: "Small towns are now covered, after a talk with the mayor of Valea Mare.", after: null, remove_offered: true, removable: true,
      max_chars: 1000 }
  ],
  drop_sources: [{ pointer: "dig_paths/0/sources/1", title: "Valea Mare bus timetable and driver rota", site: "valea-mare.example" }]
});

const refused = (round: number, reason: "PERSONAL" | "OFF_TOPIC" = "PERSONAL") => ({ round, verdict: "REFUSED" as const, reason, recorded_at: round === 1 ? REFUSED_AT : LATER_AT });

/** The GET's body for a scene, before any version the person sent through the mock. */
export function digCheckReadOf(scene: Exclude<DigCheckScene, "OFF">): OwnDigCheck {
  const shares = { recheck_month_basis_points: 121, offer_check_month_basis_points: 11, recheck_rewrites: false };
  switch (scene) {
    case "REFUSED":
      return { state: "KEPT_PRIVATE", round: 1, rounds: [refused(1)], proposal: PROPOSAL, may_send: true, own_edits_left: 3, ...shares };
    case "NO_TRIES":
      return { state: "KEPT_PRIVATE", round: 4, rounds: [refused(1), refused(2), refused(3), refused(4)], proposal: PROPOSAL, may_send: true, own_edits_left: 0,
        ...shares };
    case "REWRITES":
      return { state: "KEPT_PRIVATE", round: 1, rounds: [refused(1)], proposal: PROPOSAL, may_send: true, own_edits_left: 3,
        recheck_month_basis_points: 264, offer_check_month_basis_points: 264, recheck_rewrites: true };
    // The server's round is the one open: a version waiting for room has not opened one yet, so it is still the refusal's.
    case "WAITING":
      return { state: "WAITING_FOR_ROOM", round: 1, rounds: [refused(1)], proposal: null, may_send: false, own_edits_left: 2 };
    case "UNAVAILABLE":
      return { state: "UNAVAILABLE", round: 1, rounds: [], proposal: null, may_send: false, own_edits_left: 3 };
    case "CHECKING":
      return { state: "CHECKING", round: 2, rounds: [refused(1)], proposal: null, may_send: false, own_edits_left: 2 };
    case "ON_THE_PAGE":
      return { state: "ON_THE_PAGE", round: 2, rounds: [refused(1), { round: 2, verdict: "ALLOWED", reason: null, recorded_at: LATER_AT }], proposal: null,
        may_send: false, own_edits_left: 2 };
    case "CANNOT_SEND":
      return { state: "CANNOT_SEND", round: 2, rounds: [refused(1)], proposal: null, may_send: false, own_edits_left: 2 };
    case "OFF_TOPIC":
      return { state: "KEPT_PRIVATE", round: 1, rounds: [refused(1, "OFF_TOPIC")], proposal: null, may_send: false, own_edits_left: 3 };
    default:
      return exhaustive(scene);
  }
}

/**
 * The GET's body for a public dig that went on the page with nothing new to check (the server's NOTHING_NEW: the person typed nothing of
 * their own and the dig read no web page, so no AI checked it): CHECKING while the runner has not decided yet, then ON_THE_PAGE with that
 * one round. Nothing can be sent for it.
 */
export function digCheckNothingNewReadOf(decidedAt: string | null): OwnDigCheck {
  if (decidedAt === null) return { state: "CHECKING", round: 1, rounds: [], proposal: null, may_send: false, own_edits_left: 3 };
  return { state: "ON_THE_PAGE", round: 1, rounds: [{ round: 1, verdict: "NOTHING_NEW", reason: null, recorded_at: decidedAt }], proposal: null, may_send: false,
    own_edits_left: 3 };
}

/** What a POST answered: its status and body. */
export type MockAnswer = Readonly<{ status: number; body: Record<string, unknown> }>;

/** A version the person sent through the mock: its round, whether it waits, whether it held their own words, and when. */
type Sent = Readonly<{ round: number; waits: boolean; own: boolean; at: number }>;

/** The two routes for the mock's life: the scene and the POST's answer, and the version sent since the scene was set. */
export function createDigCheckMock(checkSeconds: number) {
  let scene: DigCheckScene = "REFUSED";
  let send: DigCheckSend = "ACCEPT";
  let sent: Sent | null = null;
  const answer = (status: number, error: string, extra: Record<string, unknown> = {}): MockAnswer => ({ status, body: { error, message: error, ...extra } });

  function read(runId: string, now = Date.now()): MockAnswer {
    if (runId.toLowerCase() !== DIG_CHECK_RUN || scene === "OFF") return { status: 404, body: { error: "RUN_NOT_FOUND" } };
    const base = digCheckReadOf(scene);
    if (sent === null) return { status: 200, body: base };
    const left = Math.max(0, base.own_edits_left - (sent.own ? 1 : 0));
    const after = { round: sent.round, rounds: base.rounds, proposal: null, may_send: false, own_edits_left: left };
    // A waiting version opens no round until its check starts: the read keeps the round it answered.
    if (sent.waits) return { status: 200, body: { ...after, round: base.round, state: "WAITING_FOR_ROOM" } };
    if (now < sent.at + checkSeconds * 1000) return { status: 200, body: { ...after, state: "CHECKING" } };
    return { status: 200, body: { ...after, state: "ON_THE_PAGE",
      rounds: [...base.rounds, { round: sent.round, verdict: sent.own ? "ALLOWED" : "OFFER_CHECKED", reason: null, recorded_at: new Date(sent.at + checkSeconds * 1000).toISOString() }] } };
  }

  function post(runId: string, body: unknown, now = Date.now()): MockAnswer {
    const parsed = DigCheckVersionRequestSchema.safeParse(body);
    if (!parsed.success) return answer(400, "MALFORMED_REQUEST");
    if (runId.toLowerCase() !== DIG_CHECK_RUN || scene === "OFF") return { status: 404, body: { error: "RUN_NOT_FOUND", message: "RUN_NOT_FOUND" } };
    const current = read(runId, now).body as OwnDigCheck;
    const proposal = current.proposal;
    const newest = current.rounds.at(-1)?.round ?? current.round;
    if (proposal === null || !current.may_send || parsed.data.round !== newest + 1) return answer(409, "DIG_CHECK_NO_PROPOSAL");
    const named = new Map(proposal.texts.map((text) => [text.pointer, text]));
    const remove = parsed.data.remove ?? [];
    let own = false;
    for (const entry of parsed.data.texts) {
      const text = named.get(entry.pointer);
      if (text === undefined || remove.includes(entry.pointer)) return answer(400, "DIG_CHECK_VERSION_INVALID");
      const words = entry.text.trim();
      if (words.length > text.max_chars) return answer(400, "DIG_CHECK_VERSION_INVALID", { pointer: entry.pointer, guard: "TOO_LONG" });
      if (words.length > 0 && words !== text.after) own = true;
    }
    for (const pointer of remove) {
      const text = named.get(pointer);
      if (text === undefined || !text.removable) return answer(400, "DIG_CHECK_VERSION_INVALID");
      if (!text.remove_offered) own = true;
    }
    if (own && current.own_edits_left < 1) return answer(409, "DIG_CHECK_NO_OWN_EDITS_LEFT");
    // Code's guards read only the person's own words: a version with none is never refused beside a text.
    const ownText = parsed.data.texts.find((entry) => entry.text.trim().length > 0 && entry.text.trim() !== named.get(entry.pointer)?.after);
    switch (send) {
      case "REFUSE_TEXT":
        if (ownText !== undefined) return answer(400, "DIG_CHECK_VERSION_INVALID", { pointer: ownText.pointer, guard: "NEW_DETAIL" });
        sent = { round: parsed.data.round, waits: false, own, at: now };
        return { status: 202, body: { state: "CHECKING", round: parsed.data.round } };
      case "NO_TRIES_LEFT": return answer(409, "DIG_CHECK_NO_OWN_EDITS_LEFT");
      case "ALREADY_SENT": return answer(409, "DIG_CHECK_VERSION_SENT");
      case "NOT_SEALED": return answer(409, "DIG_CHECK_NOT_SEALED");
      case "ACCEPT":
      case "WAIT":
        sent = { round: parsed.data.round, waits: send === "WAIT", own, at: now };
        return { status: 202, body: { state: send === "WAIT" ? "WAITING_FOR_ROOM" : "CHECKING", round: parsed.data.round } };
      default:
        return exhaustive(send);
    }
  }

  return Object.freeze({
    read,
    post,
    /** A new scene starts afresh: any version sent before is forgotten. */
    setScene(next: DigCheckScene) { scene = next; sent = null; },
    setSend(next: DigCheckSend) { send = next; },
    state: () => ({ scene, send, sent: sent === null ? null : { round: sent.round, waits: sent.waits, own_words: sent.own } })
  });
}

/** Every body the routes can send, each with the schema it must pass (server.ts checks them at its start, the unit test too). */
export function digCheckSamples(): readonly Readonly<{ label: string; schema: { safeParse(value: unknown): { success: boolean } }; body: unknown }>[] {
  const reads = DIG_CHECK_SCENES.filter((scene): scene is Exclude<DigCheckScene, "OFF"> => scene !== "OFF")
    .map((scene) => ({ label: `GET /v1/runs/{id}/dig-check (${scene})`, schema: OwnDigCheckSchema, body: digCheckReadOf(scene) }));
  return [
    ...reads,
    { label: "GET /v1/runs/{id}/dig-check (a public dig with nothing new, not decided yet)", schema: OwnDigCheckSchema, body: digCheckNothingNewReadOf(null) },
    { label: "GET /v1/runs/{id}/dig-check (a public dig with nothing new)", schema: OwnDigCheckSchema, body: digCheckNothingNewReadOf(LATER_AT) },
    { label: "POST /v1/runs/{id}/dig-check (202 CHECKING)", schema: DigCheckVersionAcceptedSchema, body: { state: "CHECKING", round: 2 } },
    { label: "POST /v1/runs/{id}/dig-check (202 WAITING_FOR_ROOM)", schema: DigCheckVersionAcceptedSchema, body: { state: "WAITING_FOR_ROOM", round: 2 } },
    { label: "POST /v1/runs/{id}/dig-check (400 a text refused)", schema: DigCheckVersionRefusedSchema,
      body: { error: "DIG_CHECK_VERSION_INVALID", message: "DIG_CHECK_VERSION_INVALID", pointer: "summary", guard: "NEW_DETAIL" } }
  ];
}
