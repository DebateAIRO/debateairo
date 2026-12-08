import { createHash, randomUUID } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import * as contract from "@debateai/contract";
import type { CryptoEnvelope } from "@debateai/crypto";
import type { AiWorkOpened, AiWorkReadRefusal, PostgresAiWorkReadRepository } from "@debateai/db";
import type { ActionBinding } from "@debateai/kernel";
import { parseCanonicalRegisterJson } from "@debateai/register";
import type { StaffAccessApplication, StaffAuthentication } from "./access.js";
import type { StaffAlertIntentProducer } from "./alerts.js";

/**
 * READING THE AIs' WORK, over HTTP (migration 0235). "Read this reply": the Owner, or a team member the Owner gave "may read AI
 * work", opens one stored AI reply, good or failed, with its technical facts, to find faults and make the answers better. Only while
 * the server offers it (IMPROVE_READING_OFFERED). The database decides which replies: a debate asked on Free that the publication
 * check did not keep private, and a public debate's report call, always; any other debate only while its person's "Help us improve"
 * is on.
 *
 * In this order: a current staff session (the database decides whether it is the Owner's or a reader's, and refuses anyone else), the
 * server's setting, the team tools (the independent alert, carrying the reading's reference); then one database transaction asks who
 * may read again, checks the setting again, that it is an AI's reply, the account, the debate and what allows the opening, writes
 * the opening's row and the staff audit row (the existing event of a change under TEAM_GRANT, reason SECURITY_RESPONSE, reference
 * `ai-work-read:<reply id>`), and only then hands back the sealed reply and its facts. Only after that is the seal opened, under the
 * debate's own key and its content lease (`openSealed`), and the database asked every check again (`confirm`): a person who turned
 * "Help us improve" off meanwhile is honoured and nothing is shown.
 *
 * The reply goes to the reader's page and nowhere else: never logged, never cached (no-store), never written anywhere; a failure
 * says a code, never a word of it.
 *
 * The Owner's list of who may read AI work, and the Owner's change of it: a gift or a taking back needs the Owner's fresh key proof,
 * made under the existing action TEAM_GRANT and bound to the change, the member and the operation (`canonicalAiWorkReaderBinding`;
 * the database computes the same digest again), with the team tools unlocked.
 */
export class AiWorkReadHttpError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}
/** A reply opened under its debate's key: the text the AI sent, and the step's check's own words on why it refused it. */
export type OpenedReply = Readonly<{ rawText: string; parseErrorDetail: string | null }>;
export interface AiWorkReadStaffService {
  /** The server's setting IMPROVE_READING_OFFERED. */
  readonly offered: boolean;
  readonly repository: Pick<PostgresAiWorkReadRepository, "open" | "confirm" | "readReaders" | "change">;
  /**
   * Opens a sealed reply under its debate's own key, inside that debate's content lease. Null when the debate was erased or its key
   * is gone; any other failure throws.
   */
  openSealed(input: Readonly<{ runId: string; artifactId: string; sealed: CryptoEnvelope }>): Promise<OpenedReply | null>;
}
export type AiWorkReaderIntent = Extract<contract.StaffActionIntent, { action: "AI_WORK_READER_GIVE" | "AI_WORK_READER_TAKE_BACK" }>;
export const isAiWorkReaderIntent = (intent: { action: string }): intent is AiWorkReaderIntent =>
  intent.action === "AI_WORK_READER_GIVE" || intent.action === "AI_WORK_READER_TAKE_BACK";

type Route = (method: "GET" | "POST" | "DELETE", path: string, handler: (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>) => void;
const REFUSED = () => new AiWorkReadHttpError(403, "STAFF_REQUEST_REFUSED");
/** Each refusal's code; nothing was opened in any of them. */
export const AI_WORK_READ_REFUSAL_CODES: Readonly<Record<AiWorkReadRefusal, contract.AiWorkReadRefusalCode>> = Object.freeze({
  NOT_OFFERED: "AI_WORK_READ_NOT_OFFERED", NOT_AI_WORK: "AI_WORK_READ_NOT_FOUND", ACCOUNT_CLOSED: "AI_WORK_READ_ACCOUNT_CLOSED",
  CHANGED_HANDS: "AI_WORK_READ_CHANGED_HANDS", DEBATE_GONE: "AI_WORK_READ_DEBATE_GONE", TURNED_OFF: "AI_WORK_READ_TURNED_OFF",
  EXPIRED: "AI_WORK_READ_EXPIRED"
});
/** The staff audit row's reference for one reading, which 0235's door writes and the independent alert carries. */
export const aiWorkReadReference = (replyRef: string): string => `ai-work-read:${replyRef}`;
/** The staff audit row's reference for a change of who may read AI work. */
export const aiWorkReaderReference = (intent: AiWorkReaderIntent["action"]): string =>
  intent === "AI_WORK_READER_GIVE" ? "ai-work-reader:give" : "ai-work-reader:take-back";
const refusal = (outcome: AiWorkReadRefusal) => new AiWorkReadHttpError(outcome === "NOT_AI_WORK" ? 404 : 409, AI_WORK_READ_REFUSAL_CODES[outcome]);
function parsed<T>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } }, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new AiWorkReadHttpError(422, "STAFF_INPUT_INVALID");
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

/** The facts as the page names them. */
function factsOf(opened: AiWorkOpened): contract.AiWorkReadResponse["facts"] {
  const { facts } = opened;
  return { site: facts.site, model: facts.model, outcome: facts.outcome, level: facts.level, started_at: facts.startedAt, finished_at: facts.finishedAt,
    parse_status: facts.parseStatus, failure_class: facts.failureClass, finish_reason: facts.finishReason, limit: facts.limit,
    thinking_tokens: facts.thinkingTokens, issues: facts.issues === null ? null : [...facts.issues] };
}

/** The binding a change of who may read AI work is proved under: the same canonical body 0235's staff.ai_work_reader_body digests. */
export function canonicalAiWorkReaderBinding(intent: AiWorkReaderIntent): ActionBinding {
  const body = { action: "TEAM_GRANT", intent: intent.action, target_id: intent.target_staff_id, expected_revision: 0, operation_id: intent.operation_id };
  return { action: "TEAM_GRANT", targetId: intent.target_staff_id, expectedRevision: 0, operationId: intent.operation_id,
    bodySha256: createHash("sha256").update(parseCanonicalRegisterJson(Buffer.from(JSON.stringify(body)))).digest("hex") };
}

/** The database's own words for a change it would not make; anything else stays the staff routes' generic refusal. */
const READER_REFUSALS: Readonly<Record<string, readonly [number, string]>> = Object.freeze({
  AI_WORK_READER_ALREADY: [409, "AI_WORK_READER_ALREADY"], AI_WORK_READER_NOT_GIVEN: [409, "AI_WORK_READER_NOT_GIVEN"],
  STAFF_TARGET_INVALID: [404, "AI_WORK_READER_NOT_A_MEMBER"]
});

export function registerAiWorkReadRoutes(route: Route, service: () => AiWorkReadStaffService | undefined, access: () => StaffAccessApplication,
  intents: () => Pick<StaffAlertIntentProducer, "mutation">, auth: (request: FastifyRequest) => StaffAuthentication, unlocked: () => Promise<boolean>,
  actionAuthority: (request: FastifyRequest, intent: AiWorkReaderIntent) => Promise<{ authentication: StaffAuthentication; binding: ActionBinding }>): void {
  const present = (): AiWorkReadStaffService => {
    const value = service();
    if (value === undefined) throw new AiWorkReadHttpError(404, "NOT_FOUND");
    return value;
  };
  /** The Owner and nobody else, before anything is read. */
  async function owner(request: FastifyRequest): Promise<StaffAuthentication> {
    const authentication = auth(request);
    await access().requireCapability(authentication, "TEAM_GRANT");
    if (authentication.context.designation !== "OWNER") throw REFUSED();
    return authentication;
  }

  route("POST", "/v1/admin/ai-work/:ref/read", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    reply.header("Pragma", "no-cache");
    // A current staff session; whether it may read (the Owner or a reader) is the database's to say, in the same transaction.
    const authentication = auth(request);
    await access().assertCurrent(authentication);
    const ref = parsed(contract.AiWorkReadParamsSchema, request.params).ref.toLowerCase();
    parsed(contract.AiWorkReadRequestSchema, request.body === undefined ? {} : request.body);
    const value = present();
    // The server does not offer the reading: refused for everyone, before anything is asked of the database.
    if (!value.offered) throw refusal("NOT_OFFERED");
    if (!await unlocked()) throw new AiWorkReadHttpError(503, "STAFF_ALERT_UNAVAILABLE");
    const { context } = authentication;
    const tokenHash = authentication.baseSession.tokenHash;
    // A new operation for every opening: each one is its own audit row.
    const operationId = randomUUID();
    // The independent alert names the reading by the audit row's own reference, as a gate's re-open names its gate.
    const alert = await intents().mutation({ event: "GRANT", operationId, keyUserId: context.userId, actorStaffId: context.staffId,
      subjectStaffId: context.staffId, reason: { code: "SECURITY_RESPONSE", ticketRef: aiWorkReadReference(ref) } });
    const opened = await value.repository.open({ context, tokenHash, artifactId: ref, operationId, alert, offered: value.offered });
    if (opened.outcome !== "OPEN") throw refusal(opened.outcome);
    // Written down; only now is the seal opened.
    let content: OpenedReply | null;
    if (opened.sealed === null) content = openedReplyOf({ rawText: opened.plain, parseErrorDetail: null });
    else {
      try {
        content = await value.openSealed({ runId: opened.runId, artifactId: ref, sealed: opened.sealed });
      } catch (error) {
        if (!sealedReplyGone(error)) throw new AiWorkReadHttpError(503, "STAFF_UNAVAILABLE");
        content = null;
      }
    }
    if (content === null) throw refusal("DEBATE_GONE");
    // Asked again after the opening: the person may have turned "Help us improve" off meanwhile, or closed the account.
    const confirmed = await value.repository.confirm({ context, tokenHash, operationId, offered: value.offered });
    if (confirmed !== "OPEN") throw refusal(confirmed);
    const answer = contract.AiWorkReadResponseSchema.safeParse({ reply: content.rawText, refusal_detail: content.parseErrorDetail,
      basis: opened.basis, facts: factsOf(opened) });
    if (!answer.success) throw new AiWorkReadHttpError(503, "STAFF_UNAVAILABLE");
    return answer.data;
  });

  route("GET", "/v1/admin/ai-work/readers", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const authentication = await owner(request);
    const members = await present().repository.readReaders(authentication.context, authentication.baseSession.tokenHash);
    const page = contract.AiWorkReadersPageSchema.safeParse({ members: members.map((member) => ({ staff_id: member.staffId, pseudonym: member.pseudonym, since: member.since })) });
    if (!page.success) throw new AiWorkReadHttpError(503, "STAFF_UNAVAILABLE");
    return page.data;
  });

  async function change(request: FastifyRequest, reply: FastifyReply, action: AiWorkReaderIntent["action"]) {
    reply.header("Cache-Control", "no-store");
    const { staffId } = parsed(contract.AiWorkReaderParamsSchema, request.params);
    const input = parsed(contract.AiWorkReaderChangeRequestSchema, request.body);
    const intent: AiWorkReaderIntent = { action, target_staff_id: staffId.toLowerCase(), operation_id: input.operation_id };
    // The Owner and the team tools unlocked, before the proof is read (actionAuthority).
    const { authentication, binding } = await actionAuthority(request, intent);
    const proof = await access().readActionProof(authentication, input.proof_handle, binding);
    if (proof === null) throw REFUSED();
    const value = present();
    const alertIntent = await intents().mutation({ event: "GRANT", operationId: binding.operationId, keyUserId: authentication.context.userId,
      actorStaffId: authentication.context.staffId, subjectStaffId: intent.target_staff_id,
      reason: { code: "GRANT_CHANGE", ticketRef: aiWorkReaderReference(action) } });
    let done;
    try {
      done = await value.repository.change({ actor: authentication.context, proof, intent: action, targetStaffId: intent.target_staff_id,
        operationId: binding.operationId, alertIntent });
    } catch (error) {
      const known = READER_REFUSALS[error instanceof Error ? error.message : ""];
      if (known !== undefined) throw new AiWorkReadHttpError(known[0], known[1]);
      throw error;
    }
    return { operation_id: done.operationId, outcome: done.outcome, recorded_at: done.recordedAt.toISOString() };
  }
  route("POST", "/v1/admin/ai-work/readers/:staffId", (request, reply) => change(request, reply, "AI_WORK_READER_GIVE"));
  route("DELETE", "/v1/admin/ai-work/readers/:staffId", (request, reply) => change(request, reply, "AI_WORK_READER_TAKE_BACK"));
}
