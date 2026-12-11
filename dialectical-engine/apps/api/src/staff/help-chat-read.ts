import { createHash, randomUUID } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import * as contract from "@debateai/contract";
import type { HelpChatSealedTurnRow, PostgresHelpChatReadRepository } from "@debateai/db";
import type { ActionBinding } from "@debateai/kernel";
import { parseCanonicalRegisterJson } from "@debateai/register";
import type { StaffAccessApplication, StaffAuthentication } from "./access.js";
import type { StaffAlertIntentProducer } from "./alerts.js";
import type { HelpChatOpenedTurn } from "../support/conversations.js";

/**
 * READING THE HELP CHAT'S SAVED CONVERSATIONS, over HTTP (migration 0252). The Team page's "Help chats": the Owner, or a team member
 * the Owner gave "may read help chats", lists the saved conversations (no words, no audit row) and opens one to see what the person
 * wrote and what the help chat showed them, to help that person.
 *
 * An opening, in this order: a current staff session (the database decides whether it is the Owner's or a reader's, and refuses
 * anyone else), the team tools (the independent alert, carrying the opening's reference); then one database transaction asks who may
 * read again, writes the staff audit row (the existing event GRANT, reason SECURITY_RESPONSE, reference `help-chat-read:<id>`), and
 * only then hands back the sealed turns and the conversation's wrapped key. Only after that are the turns opened, under the support
 * master key (`openTurns`), and the database asked again (`confirm`): a reader whose permission was taken back meanwhile, or a
 * conversation deleted meanwhile, is shown nothing.
 *
 * The conversation goes to the reader's page and nowhere else: never logged, never cached (no-store), never written anywhere; a
 * failure says a code, never a word of it.
 *
 * The Owner's list of who may read help chats, and the Owner's change of it: a gift or a taking back needs the Owner's fresh key
 * proof, made under the existing action TEAM_GRANT and bound to the change, the member and the operation
 * (`canonicalHelpChatReaderBinding`; the database computes the same digest again), with the team tools unlocked.
 */
export class HelpChatReadHttpError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}
export interface HelpChatReadStaffService {
  readonly repository: Pick<PostgresHelpChatReadRepository, "list" | "open" | "confirm" | "readReaders" | "change">;
  /** Opens a conversation's sealed turns under its wrapped key (hex) and the support master key; any failure throws. */
  openTurns(conversationId: string, wrappedKey: string, turns: readonly HelpChatSealedTurnRow[]): Promise<readonly HelpChatOpenedTurn[]>;
}
export type HelpChatReaderIntent = Extract<contract.StaffActionIntent, { action: "HELP_CHAT_READER_GIVE" | "HELP_CHAT_READER_TAKE_BACK" }>;
export const isHelpChatReaderIntent = (intent: { action: string }): intent is HelpChatReaderIntent =>
  intent.action === "HELP_CHAT_READER_GIVE" || intent.action === "HELP_CHAT_READER_TAKE_BACK";

type Route = (method: "GET" | "POST" | "DELETE", path: string, handler: (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>) => void;
const REFUSED = () => new HelpChatReadHttpError(403, "STAFF_REQUEST_REFUSED");
const UNAVAILABLE = () => new HelpChatReadHttpError(503, "STAFF_UNAVAILABLE");
/** The staff audit row's reference for one opening, which 0252's door writes and the independent alert carries. */
export const helpChatReadReference = (conversationId: string): string => `help-chat-read:${conversationId}`;
/** The staff audit row's reference for a change of who may read help chats. */
export const helpChatReaderReference = (intent: HelpChatReaderIntent["action"]): string =>
  intent === "HELP_CHAT_READER_GIVE" ? "help-chat-reader:give" : "help-chat-reader:take-back";
function parsed<T>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } }, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new HelpChatReadHttpError(422, "STAFF_INPUT_INVALID");
  return result.data;
}

/** The binding a change of who may read help chats is proved under: the same canonical body 0252's staff.help_chat_reader_body digests. */
export function canonicalHelpChatReaderBinding(intent: HelpChatReaderIntent): ActionBinding {
  const body = { action: "TEAM_GRANT", intent: intent.action, target_id: intent.target_staff_id, expected_revision: 0, operation_id: intent.operation_id };
  return { action: "TEAM_GRANT", targetId: intent.target_staff_id, expectedRevision: 0, operationId: intent.operation_id,
    bodySha256: createHash("sha256").update(parseCanonicalRegisterJson(Buffer.from(JSON.stringify(body)))).digest("hex") };
}

/** The database's own words for a change it would not make; anything else stays the staff routes' generic refusal. */
const READER_REFUSALS: Readonly<Record<string, readonly [number, string]>> = Object.freeze({
  HELP_CHAT_READER_ALREADY: [409, "HELP_CHAT_READER_ALREADY"], HELP_CHAT_READER_NOT_GIVEN: [409, "HELP_CHAT_READER_NOT_GIVEN"],
  STAFF_TARGET_INVALID: [404, "HELP_CHAT_READER_NOT_A_MEMBER"]
});

export function registerHelpChatReadRoutes(route: Route, service: () => HelpChatReadStaffService | undefined, access: () => StaffAccessApplication,
  intents: () => Pick<StaffAlertIntentProducer, "mutation">, auth: (request: FastifyRequest) => StaffAuthentication, unlocked: () => Promise<boolean>,
  actionAuthority: (request: FastifyRequest, intent: HelpChatReaderIntent) => Promise<{ authentication: StaffAuthentication; binding: ActionBinding }>): void {
  const present = (): HelpChatReadStaffService => {
    const value = service();
    if (value === undefined) throw new HelpChatReadHttpError(404, "NOT_FOUND");
    return value;
  };
  /** The Owner and nobody else, before anything is read. */
  async function owner(request: FastifyRequest): Promise<StaffAuthentication> {
    const authentication = auth(request);
    await access().requireCapability(authentication, "TEAM_GRANT");
    if (authentication.context.designation !== "OWNER") throw REFUSED();
    return authentication;
  }

  route("GET", "/v1/admin/help-chats", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    // A current staff session; whether it may read (the Owner or a reader) is the database's to say, before and after the read.
    const authentication = auth(request);
    await access().assertCurrent(authentication);
    const query = parsed(contract.HelpChatsQuerySchema, request.query ?? {});
    const value = present();
    let page;
    try {
      page = await value.repository.list({ context: authentication.context, tokenHash: authentication.baseSession.tokenHash,
        before: query.before ?? null, limit: query.limit, reference: query.reference ?? null });
    } catch (error) {
      const failure = error as { code?: unknown; message?: unknown } | null;
      if (failure?.code === "57014") throw UNAVAILABLE();
      if (failure?.code === "22023" && failure.message === "HELP_CHAT_INPUT_INVALID") throw new HelpChatReadHttpError(422, "STAFF_INPUT_INVALID");
      if (error instanceof TypeError) throw UNAVAILABLE();
      throw error;
    }
    const answer = contract.HelpChatsPageSchema.safeParse({
      conversations: page.conversations.map((row) => ({ id: row.id, reference: row.reference, started_at: row.startedAt,
        last_message_at: row.lastMessageAt, language: row.language, signed_in: row.signedIn, turns: row.turns })),
      next_before: page.nextBefore });
    if (!answer.success) throw UNAVAILABLE();
    return answer.data;
  });

  route("POST", "/v1/admin/help-chats/:id/read", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    reply.header("Pragma", "no-cache");
    // A current staff session; whether it may read (the Owner or a reader) is the database's to say, in the same transaction.
    const authentication = auth(request);
    await access().assertCurrent(authentication);
    const id = parsed(contract.HelpChatReadParamsSchema, request.params).id.toLowerCase();
    parsed(contract.HelpChatReadRequestSchema, request.body === undefined ? {} : request.body);
    const value = present();
    if (!await unlocked()) throw new HelpChatReadHttpError(503, "STAFF_ALERT_UNAVAILABLE");
    const { context } = authentication;
    const tokenHash = authentication.baseSession.tokenHash;
    // A new operation for every opening: each one is its own audit row.
    const operationId = randomUUID();
    // The independent alert names the opening by the audit row's own reference.
    const alert = await intents().mutation({ event: "GRANT", operationId, keyUserId: context.userId, actorStaffId: context.staffId,
      subjectStaffId: context.staffId, reason: { code: "SECURITY_RESPONSE", ticketRef: helpChatReadReference(id) } });
    let opened;
    try {
      opened = await value.repository.open({ context, tokenHash, conversationId: id, operationId, alert });
    } catch (error) {
      // An answer that does not fit is the server's fault; the database's own refusals stay the staff routes' to name.
      if (error instanceof TypeError) throw UNAVAILABLE();
      throw error;
    }
    if (opened.outcome === "NOT_FOUND") throw new HelpChatReadHttpError(404, "HELP_CHAT_READ_NOT_FOUND");
    // Written down; only now are the turns opened. A failure says nothing of what they hold.
    let turns: readonly HelpChatOpenedTurn[];
    try {
      turns = await value.openTurns(id, opened.wrappedKey, opened.turns);
    } catch {
      throw UNAVAILABLE();
    }
    // Asked again after the opening: the permission may have been taken back, or the conversation deleted, meanwhile.
    const confirmed = await value.repository.confirm({ context, tokenHash, conversationId: id, operationId }).catch((error: unknown) => {
      throw error instanceof TypeError ? UNAVAILABLE() : error;
    });
    if (confirmed === "GONE") throw new HelpChatReadHttpError(409, "HELP_CHAT_READ_GONE");
    if (confirmed === "EXPIRED") throw new HelpChatReadHttpError(409, "HELP_CHAT_READ_EXPIRED");
    const answer = contract.HelpChatReadResponseSchema.safeParse({ id: opened.id, reference: opened.reference, language: opened.language,
      signed_in: opened.signedIn, started_at: opened.startedAt, last_message_at: opened.lastMessageAt,
      turns: turns.map((turn) => ({ seq: turn.seq, role: turn.role, at: turn.at, outcome: turn.outcome, text: turn.text,
        sources: [...turn.sources], actions: [...turn.actions], link: turn.link })) });
    if (!answer.success) throw UNAVAILABLE();
    return answer.data;
  });

  route("GET", "/v1/admin/help-chats/readers", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const authentication = await owner(request);
    const members = await present().repository.readReaders(authentication.context, authentication.baseSession.tokenHash);
    const page = contract.HelpChatReadersPageSchema.safeParse({ members: members.map((member) => ({ staff_id: member.staffId, pseudonym: member.pseudonym, since: member.since })) });
    if (!page.success) throw UNAVAILABLE();
    return page.data;
  });

  async function change(request: FastifyRequest, reply: FastifyReply, action: HelpChatReaderIntent["action"]) {
    reply.header("Cache-Control", "no-store");
    const { staffId } = parsed(contract.HelpChatReaderParamsSchema, request.params);
    const input = parsed(contract.HelpChatReaderChangeRequestSchema, request.body);
    const intent: HelpChatReaderIntent = { action, target_staff_id: staffId.toLowerCase(), operation_id: input.operation_id };
    // The Owner and the team tools unlocked, before the proof is read (actionAuthority).
    const { authentication, binding } = await actionAuthority(request, intent);
    const proof = await access().readActionProof(authentication, input.proof_handle, binding);
    if (proof === null) throw REFUSED();
    const value = present();
    const alertIntent = await intents().mutation({ event: "GRANT", operationId: binding.operationId, keyUserId: authentication.context.userId,
      actorStaffId: authentication.context.staffId, subjectStaffId: intent.target_staff_id,
      reason: { code: "GRANT_CHANGE", ticketRef: helpChatReaderReference(action) } });
    let done;
    try {
      done = await value.repository.change({ actor: authentication.context, proof, intent: action, targetStaffId: intent.target_staff_id,
        operationId: binding.operationId, alertIntent });
    } catch (error) {
      const known = READER_REFUSALS[error instanceof Error ? error.message : ""];
      if (known !== undefined) throw new HelpChatReadHttpError(known[0], known[1]);
      throw error;
    }
    return { operation_id: done.operationId, outcome: done.outcome, recorded_at: done.recordedAt.toISOString() };
  }
  route("POST", "/v1/admin/help-chats/readers/:staffId", (request, reply) => change(request, reply, "HELP_CHAT_READER_GIVE"));
  route("DELETE", "/v1/admin/help-chats/readers/:staffId", (request, reply) => change(request, reply, "HELP_CHAT_READER_TAKE_BACK"));
}
