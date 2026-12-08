import type { FastifyReply, FastifyRequest } from "fastify";
import * as contract from "@debateai/contract";
import { buildAiProblemsPage, type AiProblemsSpanAnswer } from "@debateai/budget";
import type { PostgresAiProblemsRepository } from "@debateai/db";
import type { StaffAccessApplication, StaffAuthentication } from "./access.js";

/**
 * THE AI PROBLEMS, over HTTP (migration 0234). The Team page's "AI problems" tab: the AI calls of the last 1, 7 or 30 days that were
 * cut off at their output limit, refused by their step's own check or not answered by the vendor, and the backups asked; by step,
 * AI and kind with how each ended, the newest of them one by one, and the reports, first-debate stories and debates that ended
 * failed. Ids, codes, models, counts, amounts and times only, never what a person or a model wrote. `reading` says whether a row's
 * stored reply may be opened here ("Read this reply", 0235): the server's IMPROVE_READING_OFFERED. `money` says whether the page
 * carries the charges: only the Owner's does; the database leaves every charge out of a reader's answer, and the page is sent with
 * each charge null.
 *
 * The Owner, or a member the Owner gave "may read AI work" (0235) while the server offers the reading: the route asks for a current
 * staff session, and the database's door decides who, before anything is read and again at the end. It only reads, so nothing is written to the staff audit and no
 * alert is sent.
 */
export class AiProblemsHttpError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}
export interface AiProblemsStaffService {
  repository: Pick<PostgresAiProblemsRepository, "readSpan">;
  /** The server's setting IMPROVE_READING_OFFERED. */
  readingOffered: boolean;
}

/**
 * The page from the database's answer. A reader's answer has no charge at all (`money` false): it is arranged with nothing spent and
 * sent with every charge null, so no amount can reach a reader from here either.
 */
function arranged(answer: unknown, days: number, reading: boolean): unknown {
  const value = answer as Record<string, unknown> | null;
  if (value === null || typeof value !== "object" || typeof value.money !== "boolean") throw new TypeError("AI_PROBLEMS_ANSWER_INVALID");
  if (value.money) return { ...buildAiProblemsPage(value as unknown as AiProblemsSpanAnswer, days), reading, money: true };
  const rows = (key: string) => Array.isArray(value[key]) ? value[key] as Array<Record<string, unknown>> : [];
  if ([...rows("lines"), ...rows("latest")].some((row) => row !== null && typeof row === "object" && "charge_micros" in row)) {
    throw new TypeError("AI_PROBLEMS_ANSWER_INVALID");
  }
  const built = buildAiProblemsPage({ ...value, lines: rows("lines").map((line) => ({ ...line, charge_micros: 0 })),
    latest: rows("latest").map((row) => ({ ...row, charge_micros: null })) } as unknown as AiProblemsSpanAnswer, days);
  return { ...built, lines: built.lines.map((line) => ({ ...line, charge_micros: null })),
    latest: built.latest.map((row) => ({ ...row, charge_micros: null })), reading, money: false };
}

type Route = (method: "GET" | "POST" | "DELETE", path: string, handler: (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>) => void;
const UNAVAILABLE = () => new AiProblemsHttpError(503, "STAFF_UNAVAILABLE");

export function registerAiProblemRoutes(route: Route, service: () => AiProblemsStaffService | undefined, access: () => StaffAccessApplication,
  auth: (request: FastifyRequest) => StaffAuthentication): void {
  /** A current staff session; whether it is the Owner's or a reader's is the database's door's to say. */
  async function member(request: FastifyRequest): Promise<StaffAuthentication> {
    const authentication = auth(request);
    await access().assertCurrent(authentication);
    return authentication;
  }
  route("GET", "/v1/admin/ai-problems", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const authentication = await member(request);
    const query = contract.AiProblemsQuerySchema.safeParse(request.query ?? {});
    if (!query.success) throw new AiProblemsHttpError(422, "STAFF_INPUT_INVALID");
    const value = service();
    if (value === undefined) throw new AiProblemsHttpError(404, "NOT_FOUND");
    const { days } = query.data;
    let answer: unknown;
    try {
      answer = await value.repository.readSpan(authentication.context, authentication.baseSession.tokenHash, days, value.readingOffered);
    } catch (error) {
      // A read the database stopped at its time limit (SQLSTATE 57014) is the server's fault and is said as such, so the page can
      // keep what it already shows. Every other failure stays the staff routes' own to name.
      if ((error as { code?: unknown } | null)?.code === "57014") throw UNAVAILABLE();
      throw error;
    }
    // The database's answer arranged and held to the contract; an answer that does not fit is the server's fault, never shown half.
    let page: unknown;
    try { page = arranged(answer, days, value.readingOffered); } catch { throw UNAVAILABLE(); }
    const checked = contract.AiProblemsTabSchema.safeParse(page);
    if (!checked.success) throw UNAVAILABLE();
    return checked.data;
  });
}
