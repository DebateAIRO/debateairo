import type { FastifyInstance, FastifyReply, FastifyRequest, RouteShorthandOptions } from "fastify";
import { ReplyReadingOffRequestSchema, ReplyReadingOnRequestSchema, ReplyReadingStateSchema, type ReplyReadingState } from "@debateai/contract";
import type { AuthSourceContext, PostgresReplyReadingRepository, ReplyReadingState as StoredReplyReadingState } from "@debateai/db";
import type { AuthenticatedSession, ConsumerSessionProducer } from "./sessions.js";

/**
 * SETTINGS' "HELP US FIX PROBLEMS" (migration 0235): the signed-in person's own consent that our team may read what the AIs replied
 * in one of their debates when something went wrong there, to find the fault. Off unless the person turns it on.
 *
 * The switch is offered only while the server's setting IMPROVE_READING_OFFERED is on. While it is off, GET answers
 * `{ offered: false }` without reading anything, and turning it on answers 409 REPLY_READING_NOT_OFFERED; the database refuses an
 * "on" too unless the API hands it the setting as on. Turning it off always works, whatever the setting, so a person can always
 * take their yes back. Turning it on needs the person's own written yes in the body (`allow_reading: true`), with the signed-in
 * session and its CSRF pair as every account POST: nothing else, and nobody else, can turn it on. Each change is admitted on the
 * account-security budget and written to the person's own audit trail by the database.
 *
 * Every answer is `cache-control: no-store`. The answer is the person's own switch and how many times our team read a reply of
 * their debates, with the last time; never what was read, who read it or why.
 */
export const REPLY_READING_ROUTES = Object.freeze([
  "GET /v1/account/reply-reading",
  "POST /v1/account/reply-reading/on",
  "POST /v1/account/reply-reading/off"
] as const);
export type ReplyReadingRoute = typeof REPLY_READING_ROUTES[number];

export interface ReplyReadingApplication {
  /** The server's setting IMPROVE_READING_OFFERED. */
  readonly offered: boolean;
  readonly repository: Pick<PostgresReplyReadingRepository, "read" | "switchOn" | "switchOff">;
  /** The account-security admission the other Settings switches use. */
  readonly sessions: Pick<ConsumerSessionProducer, "admit">;
}

export type ReplyReadingRouteDeps = Readonly<{
  routePolicy: (route: ReplyReadingRoute) => RouteShorthandOptions;
  credentialRoutePolicy: (route: ReplyReadingRoute) => RouteShorthandOptions;
  application: ReplyReadingApplication | undefined;
  /** The signed-in session (undefined: none), from the cookie, never from the body. */
  sessionOf(request: FastifyRequest): AuthenticatedSession | undefined;
  sourceFor(request: FastifyRequest): AuthSourceContext;
}>;

const REFUSED = (message: unknown): boolean => message === "REPLY_READING_NOT_OFFERED";

/** The database's state as the contract states it. */
export function replyReadingAnswerOf(state: StoredReplyReadingState): ReplyReadingState {
  return ReplyReadingStateSchema.parse({ offered: true, state: state.state, on_since: state.onSince, reads: state.reads, last_read_at: state.lastReadAt });
}

export function registerReplyReadingRoutes(api: FastifyInstance, deps: ReplyReadingRouteDeps): void {
  const session = (request: FastifyRequest) => {
    const current = deps.sessionOf(request);
    return current === undefined ? null : { userId: current.userId, sessionId: current.session.session_id, tokenHash: current.tokenHash };
  };
  const unavailable = (reply: FastifyReply) => reply.status(503).send({ error: "REPLY_READING_UNAVAILABLE", message: "REPLY_READING_UNAVAILABLE" });
  const notOffered = (reply: FastifyReply) => reply.status(409).send({ error: "REPLY_READING_NOT_OFFERED", message: "REPLY_READING_NOT_OFFERED" });
  const malformed = (reply: FastifyReply) => reply.status(400).send({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });

  api.get("/v1/account/reply-reading", deps.routePolicy("GET /v1/account/reply-reading"), async (request, reply) => {
    reply.header("cache-control", "no-store");
    const own = session(request);
    if (own === null) return reply.status(401).send({ error: "SESSION_REQUIRED" });
    const application = deps.application;
    if (application === undefined) return unavailable(reply);
    // Not offered: nothing is read, and the page shows nothing new.
    if (!application.offered) return reply.send(ReplyReadingStateSchema.parse({ offered: false }));
    return reply.send(replyReadingAnswerOf(await application.repository.read(own)));
  });

  api.post("/v1/account/reply-reading/on", deps.credentialRoutePolicy("POST /v1/account/reply-reading/on"), async (request, reply) => {
    reply.header("cache-control", "no-store");
    const own = session(request);
    if (own === null) return reply.status(401).send({ error: "SESSION_REQUIRED" });
    if (!ReplyReadingOnRequestSchema.safeParse(request.body).success) return malformed(reply);
    const application = deps.application;
    if (application === undefined) return unavailable(reply);
    if (!application.offered) return notOffered(reply);
    const source = deps.sourceFor(request);
    await application.sessions.admit("REPLY_READING_SWITCH", own.userId, source);
    try {
      return reply.send(replyReadingAnswerOf(await application.repository.switchOn(own, application.offered, source)));
    } catch (error) {
      if (REFUSED((error as { message?: unknown } | null)?.message)) return notOffered(reply);
      throw error;
    }
  });

  api.post("/v1/account/reply-reading/off", deps.credentialRoutePolicy("POST /v1/account/reply-reading/off"), async (request, reply) => {
    reply.header("cache-control", "no-store");
    const own = session(request);
    if (own === null) return reply.status(401).send({ error: "SESSION_REQUIRED" });
    if (!ReplyReadingOffRequestSchema.safeParse(request.body).success) return malformed(reply);
    const application = deps.application;
    if (application === undefined) return unavailable(reply);
    const source = deps.sourceFor(request);
    await application.sessions.admit("REPLY_READING_SWITCH", own.userId, source);
    const after = await application.repository.switchOff(own, source);
    // Off works whatever the server's setting; while the switch is not offered the answer says only that.
    return reply.send(application.offered ? replyReadingAnswerOf(after) : ReplyReadingStateSchema.parse({ offered: false }));
  });
}
