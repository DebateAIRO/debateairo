import { randomUUID } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import * as contract from "@debateai/contract";
import type { CryptoEnvelope } from "@debateai/crypto";
import type { PostgresReplyReadRepository, ReplyReadRefusal } from "@debateai/db";
import type { StaffAccessApplication, StaffAuthentication } from "./access.js";
import type { StaffAlertIntentProducer } from "./alerts.js";

/**
 * "READ THIS REPLY" ON THE AI PROBLEMS TAB, over HTTP (migration 0235). The Owner opens one problem send's stored reply (a reply that
 * was refused by its step's check, cut off or failed) to find the fault: only for a person who turned on "Help us fix problems" in
 * Settings themselves, only while that switch is on, and only while the server offers it (IMPROVE_READING_OFFERED).
 *
 * In this order: the Owner (TEAM_GRANT and the owner designation, as "Try again"), the Owner's reason (one code of a fixed list,
 * never free text), the server's setting, the team tools (the independent alert, as "Try again", carrying the reading's reference);
 * then one database transaction checks the setting again, the problem send, that the call ran for the run's own owner (never a public
 * debate's report, which runs on someone else's run), the account, the person's switch at this moment and the debate, writes the
 * person's record and the staff audit row (the existing event of a change under TEAM_GRANT, reason SECURITY_RESPONSE, reference
 * `reply-read:<reply id>`), and only then hands back the sealed
 * reply. Only after that is the seal opened, under the debate's own key and its content lease (`openSealed`), and the database asked
 * every check again (`confirm`): a person who turned the switch off meanwhile is honoured and nothing is shown.
 *
 * The reply goes to the Owner's page and nowhere else: never logged, never cached (no-store), never written anywhere; a failure says
 * a code, never a word of it.
 */
export class ReplyReadHttpError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}
/** A reply opened under its debate's key: the text the AI sent, and the step's check's own words on why it refused it. */
export type OpenedReply = Readonly<{ rawText: string; parseErrorDetail: string | null }>;
export interface ReplyReadStaffService {
  /** The server's setting IMPROVE_READING_OFFERED. */
  readonly offered: boolean;
  readonly repository: Pick<PostgresReplyReadRepository, "open" | "confirm">;
  /**
   * Opens a sealed reply under its debate's own key, inside that debate's content lease. Null when the debate was erased or its key
   * is gone; any other failure throws.
   */
  openSealed(input: Readonly<{ runId: string; artifactId: string; sealed: CryptoEnvelope }>): Promise<OpenedReply | null>;
}

type Route = (method: "GET" | "POST" | "DELETE", path: string, handler: (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>) => void;
const REFUSED = () => new ReplyReadHttpError(403, "STAFF_REQUEST_REFUSED");
/** Each refusal's code; nothing was opened in any of them. */
export const REPLY_READ_REFUSAL_CODES: Readonly<Record<ReplyReadRefusal, contract.ReplyReadRefusalCode>> = Object.freeze({
  NOT_ALLOWED: "REPLY_READ_NOT_ALLOWED", NOT_OFFERED: "REPLY_READ_NOT_OFFERED", DEBATE_GONE: "REPLY_READ_DEBATE_GONE",
  NOT_A_PROBLEM: "REPLY_READ_NOT_A_PROBLEM", NOT_THEIRS: "REPLY_READ_NOT_THEIRS", ACCOUNT_CLOSED: "REPLY_READ_ACCOUNT_CLOSED"
});
/** The staff audit row's reference for one reading, which 0235's door writes and the independent alert carries. */
export const replyReadReference = (replyRef: string): string => `reply-read:${replyRef}`;
const refusal = (outcome: ReplyReadRefusal) => new ReplyReadHttpError(outcome === "NOT_A_PROBLEM" ? 404 : 409, REPLY_READ_REFUSAL_CODES[outcome]);
function parsed<T>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } }, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new ReplyReadHttpError(422, "STAFF_INPUT_INVALID");
  return result.data;
}

/** The debate was erased or its key is gone: the lease's refusal and the key store's (codes only, never content). */
export function sealedReplyGone(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === "PRIVATE_CONTENT_ERASED" || code === "RUN_CONTENT_KEY_UNRESOLVED";
}

/** What an opened seal must hold: the text the AI sent, and the refusal's detail or null. */
export function openedReplyOf(value: unknown): OpenedReply | null {
  const content = value as { rawText?: unknown; parseErrorDetail?: unknown } | null;
  if (content === null || typeof content !== "object" || typeof content.rawText !== "string") return null;
  const detail = content.parseErrorDetail ?? null;
  if (detail !== null && typeof detail !== "string") return null;
  return Object.freeze({ rawText: content.rawText, parseErrorDetail: detail });
}

export function registerReplyReadRoutes(route: Route, service: () => ReplyReadStaffService | undefined, access: () => StaffAccessApplication,
  intents: () => Pick<StaffAlertIntentProducer, "mutation">, auth: (request: FastifyRequest) => StaffAuthentication, unlocked: () => Promise<boolean>): void {
  /** The Owner and nobody else, before anything is read. */
  async function owner(request: FastifyRequest): Promise<StaffAuthentication> {
    const authentication = auth(request);
    await access().requireCapability(authentication, "TEAM_GRANT");
    if (authentication.context.designation !== "OWNER") throw REFUSED();
    return authentication;
  }
  route("POST", "/v1/admin/ai-problems/replies/:ref/read", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    reply.header("Pragma", "no-cache");
    const authentication = await owner(request);
    const { ref } = parsed(contract.ReplyReadParamsSchema, request.params);
    const { reason } = parsed(contract.ReplyReadRequestSchema, request.body);
    const value = service();
    if (value === undefined) throw new ReplyReadHttpError(404, "NOT_FOUND");
    // The server does not offer the switch: refused for everyone, before anything is asked of the database.
    if (!value.offered) throw refusal("NOT_OFFERED");
    if (!await unlocked()) throw new ReplyReadHttpError(503, "STAFF_ALERT_UNAVAILABLE");
    const { context } = authentication;
    const tokenHash = authentication.baseSession.tokenHash;
    // A new operation for every opening: each one is its own audit row and its own line in the person's count.
    const operationId = randomUUID();
    // The independent alert names the reading by the audit row's own reference, as a gate's re-open names its gate.
    const alert = await intents().mutation({ event: "GRANT", operationId, keyUserId: context.userId, actorStaffId: context.staffId,
      subjectStaffId: context.staffId, reason: { code: "SECURITY_RESPONSE", ticketRef: replyReadReference(ref.toLowerCase()) } });
    const opened = await value.repository.open({ context, tokenHash, artifactId: ref.toLowerCase(), reason, operationId, alert, offered: value.offered });
    if (opened.outcome !== "OPEN") throw refusal(opened.outcome);
    // Written down; only now is the seal opened.
    let content: OpenedReply | null;
    if (opened.sealed === null) content = openedReplyOf({ rawText: opened.plain, parseErrorDetail: null });
    else {
      try {
        content = await value.openSealed({ runId: opened.runId, artifactId: ref.toLowerCase(), sealed: opened.sealed });
      } catch (error) {
        if (!sealedReplyGone(error)) throw new ReplyReadHttpError(503, "STAFF_UNAVAILABLE");
        content = null;
      }
    }
    if (content === null) throw refusal("DEBATE_GONE");
    // Asked again after the opening: the person may have turned the switch off meanwhile, or closed the account.
    const confirmed = await value.repository.confirm({ context, tokenHash, operationId, offered: value.offered });
    if (confirmed !== "OPEN") throw refusal(confirmed);
    const answer = contract.ReplyReadResponseSchema.safeParse({ reply: content.rawText, refusal_detail: content.parseErrorDetail, parse_status: opened.parseStatus });
    if (!answer.success) throw new ReplyReadHttpError(503, "STAFF_UNAVAILABLE");
    return answer.data;
  });
}
