import type { FastifyReply, FastifyRequest } from "fastify";
import type { PostgresRightNowStaffRepository, RightNowFacts } from "@debateai/db";
import type { RightNowPage } from "@debateai/contract";
import { rightNowPageOf, type RightNowLineUp } from "../right-now.js";
import { nextBucharestMidnight } from "../preview-budget-estimate.js";
import type { StaffAccessApplication, StaffAuthentication } from "./access.js";

/**
 * "RIGHT NOW", over HTTP (migration 0276): whether debates can start, how many wait, which company answers and how much of its day each
 * company's gate has used, from the counts the site writes once a minute.
 *
 * Who may read: any current member of the team, the Owner or not. The database's door decides, before anything is read and again at the
 * end. It needs no capability, because it holds counts, codes, shares and the names of companies and AIs: no person, no question, no
 * debate and no amount of money. Reading needs no unlock, as no read on the Team page does; every action it points to keeps its own rule.
 * It asks no gate and no company, so opening the page, or leaving it open, costs one read of the database.
 */
export class RightNowHttpError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}
export interface RightNowStaffService {
  repository: Pick<PostgresRightNowStaffRepository, "read">;
  lineUp: RightNowLineUp;
  clock?: () => Date;
}

type Route = (method: "GET" | "POST" | "DELETE", path: string, handler: (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>) => void;
const UNAVAILABLE = () => new RightNowHttpError(503, "STAFF_UNAVAILABLE");

export function registerRightNowRoutes(route: Route, service: () => RightNowStaffService | undefined, access: () => StaffAccessApplication,
  auth: (request: FastifyRequest) => StaffAuthentication): void {
  route("GET", "/v1/admin/right-now", async (request, reply): Promise<RightNowPage> => {
    reply.header("Cache-Control", "no-store");
    const authentication = auth(request);
    await access().assertCurrent(authentication);
    // Off the preview the site has no gate, so nothing counts and there is nothing to read.
    const value = service();
    if (value === undefined) throw new RightNowHttpError(404, "NOT_FOUND");
    const now = value.clock?.() ?? new Date();
    let facts: RightNowFacts;
    try {
      facts = await value.repository.read(authentication.context, authentication.baseSession.tokenHash, now);
    } catch (error) {
      // A read the database stopped at its time limit is the server's fault; every other failure stays the staff routes' own to name.
      if ((error as { code?: unknown } | null)?.code === "57014") throw UNAVAILABLE();
      throw error;
    }
    try {
      return rightNowPageOf(facts, value.lineUp, now, nextBucharestMidnight(now));
    } catch {
      // Counts that do not make a page (another release's words, say) are no page, never half of one.
      console.error("[RIGHT_NOW_PAGE_INVALID]");
      throw UNAVAILABLE();
    }
  });
}
