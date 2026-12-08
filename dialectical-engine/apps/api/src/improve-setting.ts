import type { FastifyInstance, FastifyReply, FastifyRequest, RouteShorthandOptions } from "fastify";
import { ImproveSettingRequestSchema, ImproveSettingSchema, type ImproveSetting } from "@debateai/contract";
import type { AuthSourceContext, ImproveSettingState, PostgresImproveSettingRepository } from "@debateai/db";
import type { AuthenticatedSession, ConsumerSessionProducer } from "./sessions.js";

/**
 * SETTINGS' "HELP US IMPROVE" (migration 0235): whether our team may look at how the AIs worked on the signed-in person's private
 * debates, to find faults and make the answers better. On unless the person turned it off; nobody turns it on for them, and it is
 * no yes they give: the Privacy Policy and this switch are how they are told.
 *
 * Only while the server's setting IMPROVE_READING_OFFERED is on. While it is off, GET answers `{ offered: false }`: nothing can be
 * opened by anyone, and Settings shows nothing. Turning it back on answers 409 IMPROVE_SETTING_NOT_OFFERED while the setting is off;
 * the database refuses an "on" too unless the API hands it the setting as on, and it is admitted on the account-security budget.
 * Turning it off always works, whatever the setting, and is never refused for a rate budget: the session, the CSRF pair and the
 * origin are the route's own. Each change is written to the person's own audit trail by the database.
 *
 * Every answer is `cache-control: no-store`: on or off, since when it is off, and whether Settings shows the switch; never whether,
 * when or by whom anything was looked at.
 */
export const IMPROVE_SETTING_ROUTES = Object.freeze([
  "GET /v1/account/help-improve",
  "POST /v1/account/help-improve/off",
  "POST /v1/account/help-improve/on"
] as const);
export type ImproveSettingRoute = typeof IMPROVE_SETTING_ROUTES[number];

export interface ImproveSettingApplication {
  /** The server's setting IMPROVE_READING_OFFERED. */
  readonly offered: boolean;
  readonly repository: Pick<PostgresImproveSettingRepository, "read" | "turnOff" | "turnOn">;
  /** The account-security admission the other Settings switches use. */
  readonly sessions: Pick<ConsumerSessionProducer, "admit">;
}

export type ImproveSettingRouteDeps = Readonly<{
  routePolicy: (route: ImproveSettingRoute) => RouteShorthandOptions;
  credentialRoutePolicy: (route: ImproveSettingRoute) => RouteShorthandOptions;
  application: ImproveSettingApplication | undefined;
  /** The signed-in session (undefined: none), from the cookie, never from the body. */
  sessionOf(request: FastifyRequest): AuthenticatedSession | undefined;
  sourceFor(request: FastifyRequest): AuthSourceContext;
}>;

const NOT_OFFERED = (message: unknown): boolean => message === "IMPROVE_SETTING_NOT_OFFERED";

/** The database's state as the contract states it; while the server does not offer the reading, nothing more than that. */
export function improveSettingAnswerOf(state: ImproveSettingState, offered = true): ImproveSetting {
  if (!offered) return ImproveSettingSchema.parse({ offered: false });
  return ImproveSettingSchema.parse({ offered: true, shown: state.shown, state: state.state, off_since: state.offSince });
}

export function registerImproveSettingRoutes(api: FastifyInstance, deps: ImproveSettingRouteDeps): void {
  const session = (request: FastifyRequest) => {
    const current = deps.sessionOf(request);
    return current === undefined ? null : { userId: current.userId, sessionId: current.session.session_id, tokenHash: current.tokenHash };
  };
  const unavailable = (reply: FastifyReply) => reply.status(503).send({ error: "IMPROVE_SETTING_UNAVAILABLE", message: "IMPROVE_SETTING_UNAVAILABLE" });
  const notOffered = (reply: FastifyReply) => reply.status(409).send({ error: "IMPROVE_SETTING_NOT_OFFERED", message: "IMPROVE_SETTING_NOT_OFFERED" });
  const malformed = (reply: FastifyReply) => reply.status(400).send({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });

  api.get("/v1/account/help-improve", deps.routePolicy("GET /v1/account/help-improve"), async (request, reply) => {
    reply.header("cache-control", "no-store");
    const own = session(request);
    if (own === null) return reply.status(401).send({ error: "SESSION_REQUIRED" });
    const application = deps.application;
    if (application === undefined) return unavailable(reply);
    // Not offered: nothing is asked of the database and the page shows nothing.
    if (!application.offered) return reply.send(improveSettingAnswerOf({ state: "on", offSince: null, shown: false }, false));
    return reply.send(improveSettingAnswerOf(await application.repository.read(own)));
  });

  api.post("/v1/account/help-improve/off", deps.credentialRoutePolicy("POST /v1/account/help-improve/off"), async (request, reply) => {
    reply.header("cache-control", "no-store");
    const own = session(request);
    if (own === null) return reply.status(401).send({ error: "SESSION_REQUIRED" });
    if (!ImproveSettingRequestSchema.safeParse(request.body).success) return malformed(reply);
    const application = deps.application;
    if (application === undefined) return unavailable(reply);
    // No rate budget: turning it off is never refused for one, and works whatever the server's setting.
    const after = await application.repository.turnOff(own, deps.sourceFor(request));
    return reply.send(improveSettingAnswerOf(after, application.offered));
  });

  api.post("/v1/account/help-improve/on", deps.credentialRoutePolicy("POST /v1/account/help-improve/on"), async (request, reply) => {
    reply.header("cache-control", "no-store");
    const own = session(request);
    if (own === null) return reply.status(401).send({ error: "SESSION_REQUIRED" });
    if (!ImproveSettingRequestSchema.safeParse(request.body).success) return malformed(reply);
    const application = deps.application;
    if (application === undefined) return unavailable(reply);
    if (!application.offered) return notOffered(reply);
    const source = deps.sourceFor(request);
    await application.sessions.admit("IMPROVE_SETTING_ON", own.userId, source);
    try {
      return reply.send(improveSettingAnswerOf(await application.repository.turnOn(own, application.offered, source)));
    } catch (error) {
      if (NOT_OFFERED((error as { message?: unknown } | null)?.message)) return notOffered(reply);
      throw error;
    }
  });
}
