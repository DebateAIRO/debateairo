import type { FastifyReply, FastifyRequest } from "fastify";
import * as contract from "@debateai/contract";
import { buildAiCallsPage, buildAiProblemsPage, type AiCallsAnswer, type AiProblemsSpanAnswer } from "@debateai/budget";
import type { LateWorkSiteShare, PostgresAiProblemsRepository } from "@debateai/db";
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
 * Beside it, EVERY AI CALL OF ONE DEBATE (migration 0236): the calls of one debate's tree, good or failed, in the order they
 * ended, 500 at a time, or its problem calls alone, each with its stored reply's id for "Read this reply". The AI cost tab's "One
 * debate" shows it to the Owner, and a row of this tab opens it for the Owner or a reader. Behind the same door rule, with the same
 * `reading` and `money`.
 *
 * The Owner, or a member the Owner gave "may read AI work" (0235) while the server offers the reading: the route asks for a current
 * staff session, and the database's door decides who, before anything is read and again at the end. It only reads, so nothing is written to the staff audit and no
 * alert is sent.
 */
export class AiProblemsHttpError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}
export interface AiProblemsStaffService {
  repository: Pick<PostgresAiProblemsRepository, "readSpan" | "readDebateCalls">;
  /** The server's setting IMPROVE_READING_OFFERED. */
  readingOffered: boolean;
  /** Late, not lost (0242): what the site took over on the debate's runs, the Owner's alone (only a page with money asks). Absent: none. */
  siteShare?: (context: StaffAuthentication["context"], tokenHash: string, runIds: readonly string[]) => Promise<LateWorkSiteShare>;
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

/**
 * One page of a debate's calls from the database's answer, as `arranged` treats a span: a reader's answer has no charge at all, and
 * the page is sent with every charge null.
 */
function arrangedCalls(answer: unknown, reading: boolean): unknown {
  const value = answer as Record<string, unknown> | null;
  if (value === null || typeof value !== "object" || typeof value.money !== "boolean") throw new TypeError("AI_CALLS_ANSWER_INVALID");
  const { money, ...page } = value;
  if (money) return { ...buildAiCallsPage(page as unknown as AiCallsAnswer), reading, money: true };
  const rows = Array.isArray(page.rows) ? page.rows as Array<Record<string, unknown>> : [];
  if (rows.some((row) => row !== null && typeof row === "object" && "charge_micros" in row)) throw new TypeError("AI_CALLS_ANSWER_INVALID");
  return { ...buildAiCallsPage({ ...page, rows: rows.map((row) => ({ ...row, charge_micros: null })) } as unknown as AiCallsAnswer), reading, money: false };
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
  route("GET", "/v1/admin/ai-calls/:ref", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const authentication = await member(request);
    const params = contract.AiCallsParamsSchema.safeParse(request.params ?? {});
    const query = contract.AiCallsQuerySchema.safeParse(request.query ?? {});
    if (!params.success || !query.success) throw new AiProblemsHttpError(422, "STAFF_INPUT_INVALID");
    const value = service();
    if (value === undefined) throw new AiProblemsHttpError(404, "NOT_FOUND");
    let answer: unknown;
    try {
      answer = await value.repository.readDebateCalls(authentication.context, authentication.baseSession.tokenHash, params.data.ref,
        query.data.after ?? null, query.data.only === "problems", value.readingOffered);
    } catch (error) {
      const failure = error as { code?: unknown; message?: unknown } | null;
      if (failure?.code === "57014") throw UNAVAILABLE();
      // A page's start that is no call of this debate (an edited address, or one kept from another debate): nothing was read.
      if (failure?.code === "22023" && failure.message === "DEBATE_AI_CALLS_INPUT_INVALID") throw new AiProblemsHttpError(422, "STAFF_INPUT_INVALID");
      throw error;
    }
    if (answer === null || answer === undefined) throw new AiProblemsHttpError(404, "NOT_FOUND");
    let page: unknown;
    try { page = arrangedCalls(answer, value.readingOffered); } catch { throw UNAVAILABLE(); }
    const checked = contract.AiCallsTabSchema.safeParse(page);
    if (!checked.success) throw UNAVAILABLE();
    // 0242: on the Owner's page (with money), what the site took over of these runs' charges; a read that fails leaves the page as it was.
    if (checked.data.money !== true || value.siteShare === undefined) return checked.data;
    const share = await value.siteShare(authentication.context, authentication.baseSession.tokenHash,
      checked.data.runs.map((run) => run.run_id).slice(0, 600)).catch(() => null);
    const withShare = share === null ? null : contract.AiCallsTabSchema.safeParse({ ...checked.data, site: share.site });
    return withShare?.success === true ? withShare.data : checked.data;
  });
}
