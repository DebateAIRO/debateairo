import type { FastifyReply, FastifyRequest } from "fastify";
import * as contract from "@debateai/contract";
import { buildAiProblemsPage, type AiProblemsSpanAnswer } from "@debateai/budget";
import type { PostgresAiProblemsRepository } from "@debateai/db";
import type { StaffAccessApplication, StaffAuthentication } from "./access.js";

/**
 * THE OWNER'S AI PROBLEMS, over HTTP (migration 0234). The Team page's "AI problems" tab: the AI calls of the last 1, 7 or 30 days
 * that were cut off at their output limit, refused by their step's own check or not answered by the vendor, and the backups asked;
 * by step, AI and kind with how each ended, the newest of them one by one, and the reports, first-debate stories and debates that
 * ended failed. Ids, codes, models, counts, amounts and times only, never what a person or a model wrote.
 *
 * Only the Owner: the route asks TEAM_GRANT and the owner designation before anything is read, and the database asks TEAM_GRANT
 * again. It only reads, so nothing is written to the staff audit and no alert is sent.
 */
export class AiProblemsHttpError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}
export interface AiProblemsStaffService {
  repository: Pick<PostgresAiProblemsRepository, "readSpan">;
}

type Route = (method: "GET" | "POST" | "DELETE", path: string, handler: (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>) => void;
const REFUSED = () => new AiProblemsHttpError(403, "STAFF_REQUEST_REFUSED");
const UNAVAILABLE = () => new AiProblemsHttpError(503, "STAFF_UNAVAILABLE");

export function registerAiProblemRoutes(route: Route, service: () => AiProblemsStaffService | undefined, access: () => StaffAccessApplication,
  auth: (request: FastifyRequest) => StaffAuthentication): void {
  /** The Owner and nobody else, before anything is read. */
  async function owner(request: FastifyRequest): Promise<StaffAuthentication> {
    const authentication = auth(request);
    await access().requireCapability(authentication, "TEAM_GRANT");
    if (authentication.context.designation !== "OWNER") throw REFUSED();
    return authentication;
  }
  route("GET", "/v1/admin/ai-problems", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const authentication = await owner(request);
    const query = contract.AiProblemsQuerySchema.safeParse(request.query ?? {});
    if (!query.success) throw new AiProblemsHttpError(422, "STAFF_INPUT_INVALID");
    const value = service();
    if (value === undefined) throw new AiProblemsHttpError(404, "NOT_FOUND");
    const { days } = query.data;
    let answer: unknown;
    try {
      answer = await value.repository.readSpan(authentication.context, authentication.baseSession.tokenHash, days);
    } catch (error) {
      // A read the database stopped at its time limit (SQLSTATE 57014) is the server's fault and is said as such, so the page can
      // keep what it already shows. Every other failure stays the staff routes' own to name.
      if ((error as { code?: unknown } | null)?.code === "57014") throw UNAVAILABLE();
      throw error;
    }
    // The database's answer arranged and held to the contract; an answer that does not fit is the server's fault, never shown half.
    let page: unknown;
    try { page = buildAiProblemsPage(answer as AiProblemsSpanAnswer, days); } catch { throw UNAVAILABLE(); }
    const checked = contract.AiProblemsPageSchema.safeParse(page);
    if (!checked.success) throw UNAVAILABLE();
    return checked.data;
  });
}
