import type { FastifyReply, FastifyRequest } from "fastify";
import * as contract from "@debateai/contract";
import type { PostgresTeamAlarmsStaffRepository, TeamAlarmsPage } from "@debateai/db";
import type { StaffAccessApplication, StaffAuthentication } from "./access.js";

/**
 * TEAM ALARMS, over HTTP (migration 0258). The AI problems tab's group "Team alarms": each time one of our own checks let paid work go
 * on in a softer way, as the runner and the API kept it beside its journal line, for today or the last 7, 30 or 90 UTC days, and the
 * alarms past a day's cap, counted. Codes, ids, whole numbers and yes or no only.
 *
 * Who may read: the late-work list's rule, the Owner, or a member the Owner gave "may read AI work" (0235) while the server offers the
 * reading; the database's door decides, before anything is read and again at the end, and leaves out of a member's list every fact that
 * is an amount of money. Reading needs no unlock.
 */
export class TeamAlarmsHttpError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}
export interface TeamAlarmsStaffService {
  repository: Pick<PostgresTeamAlarmsStaffRepository, "read">;
  /** The server's setting IMPROVE_READING_OFFERED. */
  readingOffered: boolean;
}

type Route = (method: "GET" | "POST" | "DELETE", path: string, handler: (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>) => void;
const UNAVAILABLE = () => new TeamAlarmsHttpError(503, "STAFF_UNAVAILABLE");

/** The page's shape of the door's answer. */
export function teamAlarmsTabOf(page: TeamAlarmsPage): contract.TeamAlarmsPage {
  return {
    alarms: page.alarms.map((alarm) => ({ at: alarm.at, alarm: alarm.alarm, run_id: alarm.runId, source: alarm.source, facts: { ...alarm.facts } })),
    counted: page.counted.map((counted) => ({ day: counted.day, alarm: counted.alarm, count: counted.count })),
    money: page.money
  };
}

export function registerTeamAlarmRoutes(route: Route, service: () => TeamAlarmsStaffService | undefined, access: () => StaffAccessApplication,
  auth: (request: FastifyRequest) => StaffAuthentication): void {
  route("GET", "/v1/admin/team-alarms", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const query = contract.TeamAlarmsQuerySchema.safeParse(request.query ?? {});
    if (!query.success) throw new TeamAlarmsHttpError(422, "STAFF_INPUT_INVALID");
    // A current staff session; whether it is the Owner's or a reader's is the database's door's to say.
    const authentication = auth(request);
    await access().assertCurrent(authentication);
    const value = service();
    if (value === undefined) throw new TeamAlarmsHttpError(404, "NOT_FOUND");
    let page: TeamAlarmsPage;
    try {
      page = await value.repository.read(authentication.context, authentication.baseSession.tokenHash, query.data.days, value.readingOffered);
    } catch (error) {
      // A read the database stopped at its time limit is the server's fault; every other failure stays the staff routes' own to name.
      if ((error as { code?: unknown } | null)?.code === "57014") throw UNAVAILABLE();
      throw error;
    }
    const answer = contract.TeamAlarmsPageSchema.safeParse(teamAlarmsTabOf(page));
    if (!answer.success) throw UNAVAILABLE();
    return answer.data;
  });
}
