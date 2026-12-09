import { randomUUID } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import * as contract from "@debateai/contract";
import type { PostgresLateWorkStaffRepository } from "@debateai/db";
import type { StaffAccessApplication, StaffAuthentication } from "./access.js";
import type { StaffAlertIntentProducer } from "./alerts.js";

/**
 * LATE, NOT LOST, over HTTP (migration 0242). The AI problems tab's group "Stories and reports that did not finish": every story and
 * report whose writers all failed on our side that is still late, and those that changed in the last 1, 7 or 30 days, with the item's
 * ids, its tries, its last failure's code and whether the team's email went out; ids, codes, counts and times only, never the account,
 * the question or a reply. The calls of each try are the debate's own calls ("Every AI call"), opened from the item's run.
 *
 * Who may read, and who may press "Try again": the Owner, or a member the Owner gave "may read AI work" (0235) while the server offers
 * the reading, as the tab's other reads; the database's door decides, before anything is done and again at the end. A press starts one
 * more day of tries of the person's story, which waits for the team tools as 0235's opening of a reply does: each press that did
 * something is in the staff audit trail (0085's change event, GRANT, whose actor is the staff member who pressed, with the reason
 * SECURITY_RESPONSE and the reference "late-work:<item>") with the independent alert, and the list names who pressed last and when. Its
 * new calls are the person's only where the story's first write did not already pay for the step (apps/runner late-work.ts
 * `lateSiteShareOf`); the rest are the site's. A press while a try is queued or running, or the same operation again, does nothing
 * twice (ALREADY).
 */
export class LateWorkHttpError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}
export interface LateWorkStaffService {
  repository: Pick<PostgresLateWorkStaffRepository, "readList" | "press">;
  /** The server's setting IMPROVE_READING_OFFERED. */
  readingOffered: boolean;
}

type Route = (method: "GET" | "POST" | "DELETE", path: string, handler: (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>) => void;
function parsed<T>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } }, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new LateWorkHttpError(422, "STAFF_INPUT_INVALID");
  return result.data;
}
const UNAVAILABLE = () => new LateWorkHttpError(503, "STAFF_UNAVAILABLE");

export function registerLateWorkRoutes(route: Route, service: () => LateWorkStaffService | undefined, access: () => StaffAccessApplication,
  intents: () => Pick<StaffAlertIntentProducer, "mutation">, auth: (request: FastifyRequest) => StaffAuthentication, unlocked: () => Promise<boolean>): void {
  const present = (): LateWorkStaffService => {
    const value = service();
    if (value === undefined) throw new LateWorkHttpError(404, "NOT_FOUND");
    return value;
  };
  route("GET", "/v1/admin/late-work", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const query = parsed(contract.LateWorkQuerySchema, request.query ?? {});
    // A current staff session; whether it is the Owner's or a reader's is the database's door's to say.
    const authentication = auth(request);
    await access().assertCurrent(authentication);
    const value = present();
    let answer: unknown;
    try {
      answer = await value.repository.readList(authentication.context, authentication.baseSession.tokenHash, query.days, value.readingOffered);
    } catch (error) {
      // A read the database stopped at its time limit is the server's fault; every other failure stays the staff routes' own to name.
      if ((error as { code?: unknown } | null)?.code === "57014") throw UNAVAILABLE();
      throw error;
    }
    const page = contract.LateWorkPageSchema.safeParse(answer);
    if (!page.success) throw UNAVAILABLE();
    return page.data;
  });
  route("POST", "/v1/admin/late-work/:kind/:item/retry", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const { kind, item } = parsed(contract.LateWorkPressParamsSchema, request.params);
    const input = parsed(contract.LateWorkPressRequestSchema, request.body);
    // A current staff session; whether it may press (the Owner, or a member given "may read AI work" while the server offers the
    // reading, the list's own rule) is the database's to say, in the same transaction as the press and its audit row.
    const authentication = auth(request);
    await access().assertCurrent(authentication);
    const value = present();
    if (!await unlocked()) throw new LateWorkHttpError(503, "STAFF_ALERT_UNAVAILABLE");
    const operationId = input.operation_id ?? randomUUID();
    // The independent alert names who pressed: the staff member's own identity, never the Owner in a member's place.
    const alert = await intents().mutation({ event: "GRANT", operationId, keyUserId: authentication.context.userId, actorStaffId: authentication.context.staffId,
      subjectStaffId: authentication.context.staffId, reason: { code: "SECURITY_RESPONSE", ticketRef: `late-work:${item.toLowerCase()}` } });
    const pressed = await value.repository.press({ context: authentication.context, tokenHash: authentication.baseSession.tokenHash, kind, itemId: item,
      operationId, alert, offered: value.readingOffered });
    return contract.LateWorkPressResponseSchema.parse(pressed);
  });
}
