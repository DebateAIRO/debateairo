import type { FastifyReply, FastifyRequest } from "fastify";
import * as contract from "@debateai/contract";
import { buildAiCostDebate, buildAiCostPage, type AiCostDebateAnswer, type AiCostSpanAnswer } from "@debateai/budget";
import type { LateWorkSiteShare, PostgresAiCostRepository } from "@debateai/db";
import { previewModelRowForRef } from "@debateai/providers";
import type { StaffAccessApplication, StaffAuthentication } from "./access.js";

/**
 * THE OWNER'S AI COST, over HTTP. The Team page's "AI cost" tab: what the vendors were paid for AI calls and web searches,
 * as the spend ledger keeps it. One read covers a span of days (its debates with their whole cost, the charges outside
 * any debate, each vendor's months); another one debate, asked by the id of the debate, of a dig or of its public page; the
 * last what the debates of the last 30 days were expected to take before Start and what they took (0243's comparison).
 * Ids, codes, counts and amounts only, never what a person or a model wrote.
 *
 * Only the Owner: every route asks TEAM_GRANT and the owner designation before anything is read, and the database asks
 * TEAM_GRANT again. They only read, so nothing is written to the staff audit and no alert is sent.
 */
export class AiCostHttpError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}
export interface AiCostStaffService {
  repository: Pick<PostgresAiCostRepository, "readSpan" | "readDebate" | "readExpectedComparison">;
  /**
   * Late, not lost (0242): what the site took over on the debate's runs (0165's call waiver: a later try's call at a step its first write
   * already paid for, and a call a Continue bought again), the Owner's alone. Absent: the debate's page says nothing of it.
   */
  siteShare?: (context: StaffAuthentication["context"], tokenHash: string, runIds: readonly string[]) => Promise<LateWorkSiteShare>;
}

/** How many of a span's dearest debates the page lists: the contract's most. */
export const AI_COST_DEAREST_DEBATES = 50 as const;
/** The expected figures' comparison: the last 30 days, and how many of its debates are listed, newest first (the summary counts all). */
export const AI_COST_EXPECTED_DAYS = 30 as const;
export const AI_COST_EXPECTED_ROWS = 100 as const;

/** The spending gate a provider ref goes through, so its charges are added up under the vendor that bills them. */
export function aiCostGateOf(providerRef: string): string | undefined {
  return previewModelRowForRef(providerRef)?.provider;
}

type Route = (method: "GET" | "POST" | "DELETE", path: string, handler: (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>) => void;
function parsed<T>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } }, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new AiCostHttpError(422, "STAFF_INPUT_INVALID");
  return result.data;
}
const REFUSED = () => new AiCostHttpError(403, "STAFF_REQUEST_REFUSED");
const UNAVAILABLE = () => new AiCostHttpError(503, "STAFF_UNAVAILABLE");

/** The database's answer arranged and held to the contract; an answer that does not fit is the server's fault, never shown half. */
function shaped<T>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } }, build: () => unknown): T {
  let value: unknown;
  try { value = build(); } catch { throw UNAVAILABLE(); }
  const result = schema.safeParse(value);
  if (!result.success) throw UNAVAILABLE();
  return result.data;
}

/**
 * A read the database stopped at its time limit (SQLSTATE 57014) is the server's fault and is said as such, so the
 * page can keep what it already shows. Every other failure stays the staff routes' own to name.
 */
async function read<T>(work: () => Promise<T>): Promise<T> {
  try { return await work(); } catch (error) {
    if ((error as { code?: unknown } | null)?.code === "57014") throw UNAVAILABLE();
    throw error;
  }
}

export function registerAiCostRoutes(route: Route, service: () => AiCostStaffService | undefined, access: () => StaffAccessApplication,
  auth: (request: FastifyRequest) => StaffAuthentication): void {
  /** The Owner and nobody else, before anything is read. */
  async function owner(request: FastifyRequest): Promise<StaffAuthentication> {
    const authentication = auth(request);
    await access().requireCapability(authentication, "TEAM_GRANT");
    if (authentication.context.designation !== "OWNER") throw REFUSED();
    return authentication;
  }
  const present = (): AiCostStaffService => {
    const value = service();
    if (value === undefined) throw new AiCostHttpError(404, "NOT_FOUND");
    return value;
  };
  route("GET", "/v1/admin/ai-cost", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const authentication = await owner(request);
    const { days } = parsed(contract.AiCostQuerySchema, request.query ?? {});
    const repository = present().repository;
    const answer = await read(() => repository.readSpan(authentication.context, authentication.baseSession.tokenHash, days, AI_COST_DEAREST_DEBATES));
    return shaped(contract.AiCostPageSchema, () => buildAiCostPage(answer as AiCostSpanAnswer, days, aiCostGateOf));
  });
  route("GET", "/v1/admin/ai-cost/debate/:ref", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const authentication = await owner(request);
    const { ref } = parsed(contract.AiCostDebateParamsSchema, request.params);
    const repository = present().repository;
    const answer = await read(() => repository.readDebate(authentication.context, authentication.baseSession.tokenHash, ref));
    if (answer === null || answer === undefined) throw new AiCostHttpError(404, "NOT_FOUND");
    const debate = shaped(contract.AiCostDebateSchema, () => buildAiCostDebate(answer as AiCostDebateAnswer));
    // 0242: the site's share of the same money, in every sum above too; a read that fails leaves the page as it was.
    const runs = [...new Set([debate.root_run_id, ...debate.parts.map((part) => part.run_id)])].slice(0, 600);
    const share = await present().siteShare?.(authentication.context, authentication.baseSession.tokenHash, runs).catch(() => null) ?? null;
    return share === null ? debate : shaped(contract.AiCostDebateSchema, () => ({ ...debate, site: share.site }));
  });
  route("GET", "/v1/admin/ai-cost/expected", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const authentication = await owner(request);
    parsed(contract.AiCostExpectedQuerySchema, request.query ?? {});
    const repository = present().repository;
    const answer = await read(() => repository.readExpectedComparison(authentication.context, authentication.baseSession.tokenHash,
      AI_COST_EXPECTED_DAYS, AI_COST_EXPECTED_ROWS));
    return shaped(contract.AiCostExpectedSchema, () => answer);
  });
}
